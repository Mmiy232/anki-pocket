// Anki Pocket engine: Anki's rslib behind a tiny C ABI for wasm32-unknown-emscripten.
// License: GNU AGPL, version 3 or later.

use std::ffi::c_char;
use std::ffi::c_void;
use std::ffi::CStr;
use std::sync::Mutex;
use std::sync::OnceLock;

use anki::backend::init_backend;
use anki::backend::Backend;

/// The one backend instance of this module (one per Worker).
static BACKEND: Mutex<Option<Backend>> = Mutex::new(None);

/// # Safety
/// `ptr` must point to `len` readable bytes (or `len` must be 0).
unsafe fn input_slice<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if len == 0 || ptr.is_null() {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    }
}

/// Hands `bytes` to the caller; the caller releases them with `ap_free`.
unsafe fn write_output(bytes: Vec<u8>, out_ptr: *mut *mut u8, out_len: *mut usize) {
    let boxed = bytes.into_boxed_slice();
    let len = boxed.len();
    let ptr = Box::into_raw(boxed) as *mut u8;
    if !out_ptr.is_null() {
        *out_ptr = ptr;
    }
    if !out_len.is_null() {
        *out_len = len;
    }
}

/// Threads of rayon's global pool (rslib's FSRS code runs on it).
///
/// Every thread here is a Web Worker from Emscripten's fixed pool (`PTHREAD_POOL_SIZE`
/// in .cargo/config.toml, which counts these). By default rayon starts one thread per
/// CPU core (navigator.hardwareConcurrency): more than the pool holds. A thread that
/// finds the pool empty needs a new Worker, and that Worker cannot start while the
/// engine's thread is blocked in a command waiting for it: the engine hangs.
const RAYON_THREADS: usize = 2;

/// The outcome of building rayon's global pool (see `ap_open`).
static RAYON_POOL: OnceLock<Result<(), String>> = OnceLock::new();

/// Decodes a `BackendInit` protobuf and stores the backend.
/// Returns 1 on success, 0 on failure. If a backend already exists, returns 0
/// and leaves it untouched: it is never silently replaced. Failures are logged
/// to stderr (the browser console).
#[no_mangle]
pub unsafe extern "C" fn ap_open(init_ptr: *const u8, init_len: usize) -> u32 {
    let mut slot = BACKEND.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_some() {
        eprintln!("ap_open: the engine is already open");
        return 0;
    }
    // Start rayon's global pool now, with a fixed size, while the Worker pool is
    // full. Once per module: rayon cannot build its global pool twice.
    let rayon_pool = RAYON_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(RAYON_THREADS)
            .build_global()
            .map_err(|e| e.to_string())
    });
    if let Err(e) = rayon_pool {
        eprintln!("ap_open: rayon thread pool: {e}");
        return 0;
    }
    match init_backend(input_slice(init_ptr, init_len)) {
        Ok(backend) => {
            *slot = Some(backend);
            1
        }
        Err(e) => {
            eprintln!("ap_open: {e}");
            0
        }
    }
}

/// `BackendError { string message = 1; ... }` with only the message set
/// (kind = 0, the proto default, is omitted from the wire).
fn engine_not_open_error() -> Vec<u8> {
    const MESSAGE: &[u8] = b"engine not open";
    let mut bytes = Vec::with_capacity(2 + MESSAGE.len());
    bytes.push(0x0a); // field 1, wire type 2
    bytes.push(MESSAGE.len() as u8);
    bytes.extend_from_slice(MESSAGE);
    bytes
}

/// Runs one backend service method.
/// Returns 0 = ok (output = response bytes), 1 = backend error (output = encoded
/// `BackendError` protobuf). If `ap_open` has not succeeded, returns 1 with an
/// encoded `BackendError` whose message is "engine not open".
#[no_mangle]
pub unsafe extern "C" fn ap_command(
    service: u32,
    method: u32,
    in_ptr: *const u8,
    in_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> u32 {
    // Clone the handle (an Arc) so the global lock is not held while the
    // command runs.
    let backend = BACKEND.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let Some(backend) = backend else {
        write_output(engine_not_open_error(), out_ptr, out_len);
        return 1;
    };
    let (code, bytes) =
        match backend.run_service_method(service, method, input_slice(in_ptr, in_len)) {
            Ok(bytes) => (0, bytes),
            Err(bytes) => (1, bytes),
        };
    write_output(bytes, out_ptr, out_len);
    code
}

/// Frees an output buffer returned by `ap_command`.
#[no_mangle]
pub unsafe extern "C" fn ap_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}

// WASMFS (emscripten/wasmfs.h). `backend_t` is an opaque pointer.
extern "C" {
    fn wasmfs_create_opfs_backend() -> *mut c_void;
    fn wasmfs_create_directory(path: *const c_char, mode: u32, backend: *mut c_void) -> i32;
}

/// Where the OPFS root appears in the engine's file system.
const OPFS_MOUNT: &CStr = c"/anki";

/// Set once `/anki` is mounted; later calls are no-ops.
static OPFS_MOUNTED: Mutex<bool> = Mutex::new(false);

/// Mounts the origin private file system (OPFS) root at `/anki`, so files rslib
/// writes there (the collection, its WAL, the media folder) persist in the browser.
/// `/anki/collection.anki2` is the file `collection.anki2` in the OPFS root.
///
/// Returns 0 when `/anki` is mounted (also when an earlier call mounted it),
/// 1 when the OPFS backend could not be created, otherwise the errno from
/// creating the mount point.
///
/// Threads: the OPFS backend starts its own pthread and proxies every OPFS call
/// to it, blocking the caller until that call finishes. So this (and every later
/// file access under /anki) must not run on the browser's main thread; the engine
/// runs it on its Web Worker. The worker is the module's main runtime thread and
/// `PTHREAD_POOL_SIZE` workers are preloaded, so starting that thread does not
/// wait on the worker's own event loop.
#[no_mangle]
pub extern "C" fn ap_mount_opfs() -> u32 {
    let mut mounted = OPFS_MOUNTED.lock().unwrap_or_else(|e| e.into_inner());
    if *mounted {
        return 0;
    }
    // SAFETY: plain WASMFS calls; the path is a NUL-terminated static string.
    let err = unsafe {
        let backend = wasmfs_create_opfs_backend();
        if backend.is_null() {
            return 1;
        }
        wasmfs_create_directory(OPFS_MOUNT.as_ptr(), 0o777, backend)
    };
    if err != 0 {
        return err.unsigned_abs();
    }
    *mounted = true;
    0
}

fn main() {}
