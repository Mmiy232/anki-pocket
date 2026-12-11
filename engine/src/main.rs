// Anki Pocket engine: Anki's rslib behind a tiny C ABI for wasm32-unknown-emscripten.
// License: GNU AGPL, version 3 or later.

use std::sync::Mutex;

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

/// Decodes a `BackendInit` protobuf and stores the backend.
/// Returns 1 on success, 0 on failure. If a backend already exists, returns 0
/// and leaves it untouched: it is never silently replaced.
#[no_mangle]
pub unsafe extern "C" fn ap_open(init_ptr: *const u8, init_len: usize) -> u32 {
    let mut slot = BACKEND.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_some() {
        return 0;
    }
    match init_backend(input_slice(init_ptr, init_len)) {
        Ok(backend) => {
            *slot = Some(backend);
            1
        }
        Err(_) => 0,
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

fn main() {}
