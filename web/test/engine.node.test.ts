// Node test for the wasm engine (Task 2): open a new collection, list its decks.
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const enginePath = fileURLToPath(new URL("../public/engine/anki-wasm.js", import.meta.url));

// Service/method indices hard-coded from the Python interface that the engine
// build generates ($ANKI_SRC/out/pylib/anki/_backend_generated.py, Anki 26.11):
//   open_collection -> self._run_command(3, 0, ...)
//   get_deck_names  -> self._run_command(7, 13, ...)
// Task 3 replaces these with a generated method map.
const OPEN_COLLECTION = [3, 0] as const;
const GET_DECK_NAMES = [7, 13] as const;
// i18n_resources, from web/src/engine/methods.json (Task 3's generated map).
const I18N_RESOURCES = [35, 2] as const;

// --- minimal protobuf helpers (enough for this test) ---

function varint(n: number): number[] {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}

function stringField(field: number, value: string): number[] {
  const bytes = [...new TextEncoder().encode(value)];
  return [(field << 3) | 2, ...varint(bytes.length), ...bytes];
}

function boolField(field: number, value: boolean): number[] {
  return value ? [(field << 3) | 0, 1] : [];
}

type Field = { field: number; wire: number; value: number | Uint8Array };

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0;
  let mul = 1;
  for (;;) {
    const b = buf[pos++];
    result += (b & 0x7f) * mul;
    if (b < 0x80) return [result, pos];
    mul *= 128;
  }
}

function decodeFields(buf: Uint8Array): Field[] {
  const fields: Field[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let key: number;
    [key, pos] = readVarint(buf, pos);
    const field = key >>> 3;
    const wire = key & 7;
    if (wire === 0) {
      let value: number;
      [value, pos] = readVarint(buf, pos);
      fields.push({ field, wire, value });
    } else if (wire === 2) {
      let len: number;
      [len, pos] = readVarint(buf, pos);
      fields.push({ field, wire, value: buf.subarray(pos, pos + len) });
      pos += len;
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
  }
  return fields;
}

function decodeString(fields: Field[], field: number): string {
  const f = fields.find((x) => x.field === field && x.wire === 2);
  return f ? new TextDecoder().decode(f.value as Uint8Array) : "";
}

// --- engine wrapper over the C ABI ---

interface EngineModule {
  _ap_open(ptr: number, len: number): number;
  _ap_command(service: number, method: number, inPtr: number, inLen: number, outPtrPtr: number, outLenPtr: number): number;
  _ap_free(ptr: number, len: number): void;
  _malloc(size: number): number;
  _free(ptr: number): void;
  HEAPU8: Uint8Array;
  HEAPU32: Uint32Array;
  FS: { mkdirTree?(path: string): void; mkdir(path: string): void };
}

function copyIn(m: EngineModule, bytes: number[] | Uint8Array): [number, number] {
  const len = bytes.length;
  const ptr = m._malloc(Math.max(len, 1));
  m.HEAPU8.set(bytes, ptr);
  return [ptr, len];
}

function command(m: EngineModule, [service, method]: readonly [number, number], input: number[]): { code: number; output: Uint8Array } {
  const [inPtr, inLen] = copyIn(m, input);
  const outPtrPtr = m._malloc(8);
  try {
    const code = m._ap_command(service, method, inPtr, inLen, outPtrPtr, outPtrPtr + 4);
    const outPtr = m.HEAPU32[outPtrPtr >>> 2];
    const outLen = m.HEAPU32[(outPtrPtr + 4) >>> 2];
    const output = m.HEAPU8.slice(outPtr, outPtr + outLen);
    m._ap_free(outPtr, outLen);
    return { code, output };
  } finally {
    m._free(inPtr);
    m._free(outPtrPtr);
  }
}

function errorMessage(output: Uint8Array): string {
  return decodeString(decodeFields(output), 1);
}

describe("anki wasm engine (node)", () => {
  it("opens a new collection and lists the Default deck", async () => {
    const { default: createAnkiEngine } = await import(/* @vite-ignore */ pathToFileURL(enginePath).href);
    const m: EngineModule = await createAnkiEngine();

    // BackendInit { preferred_langs: ["en"] }
    const [initPtr, initLen] = copyIn(m, stringField(1, "en"));
    expect(m._ap_open(initPtr, initLen)).toBe(1);
    m._free(initPtr);

    // rslib creates the collection file but not its parent folder.
    m.FS.mkdir("/tmp/t");

    // OpenCollectionRequest { collection_path, media_folder_path, media_db_path }
    const open = command(m, OPEN_COLLECTION, [
      ...stringField(1, "/tmp/t/collection.anki2"),
      ...stringField(2, "/tmp/t/collection.media"),
      ...stringField(3, "/tmp/t/collection.media.db2"),
    ]);
    expect(open.code, errorMessage(open.output)).toBe(0);

    // GetDeckNamesRequest { skip_empty_default: false, include_filtered: true }
    const names = command(m, GET_DECK_NAMES, [...boolField(1, false), ...boolField(2, true)]);
    expect(names.code, errorMessage(names.output)).toBe(0);

    // DeckNames { repeated DeckNameId entries = 1 { int64 id = 1; string name = 2 } }
    const deckNames = decodeFields(names.output)
      .filter((f) => f.field === 1)
      .map((f) => decodeString(decodeFields(f.value as Uint8Array), 2));
    expect(deckNames).toContain("Default");
  });

  it("refuses commands before ap_open and a second ap_open", async () => {
    const { default: createAnkiEngine } = await import(/* @vite-ignore */ pathToFileURL(enginePath).href);
    const m: EngineModule = await createAnkiEngine();

    // No backend yet: a distinct, decodable error.
    const early = command(m, GET_DECK_NAMES, []);
    expect(early.code).toBe(1);
    expect(errorMessage(early.output)).toBe("engine not open");

    const [initPtr, initLen] = copyIn(m, stringField(1, "en"));
    expect(m._ap_open(initPtr, initLen)).toBe(1);
    // A backend exists: ap_open refuses instead of replacing it.
    expect(m._ap_open(initPtr, initLen)).toBe(0);
    m._free(initPtr);

    // The first backend is still the one answering (and it has no collection open).
    const late = command(m, GET_DECK_NAMES, []);
    expect(late.code).toBe(1);
    expect(errorMessage(late.output)).toBe("CollectionNotOpen");
  });

  it("engine exposes English translations only", async () => {
    // A fresh engine per language: a module holds one backend, opened once.
    async function i18nResources(lang: string, modules: string[]): Promise<{ langs: string[]; resources: string[] }> {
      const { default: createAnkiEngine } = await import(/* @vite-ignore */ pathToFileURL(enginePath).href);
      const m: EngineModule = await createAnkiEngine();
      const [initPtr, initLen] = copyIn(m, stringField(1, lang));
      expect(m._ap_open(initPtr, initLen)).toBe(1);
      m._free(initPtr);
      // I18nResourcesRequest { repeated string modules = 1 } -> generic.Json { bytes json = 1 }
      const res = command(m, I18N_RESOURCES, modules.flatMap((name) => stringField(1, name)));
      expect(res.code, errorMessage(res.output)).toBe(0);
      return JSON.parse(decodeString(decodeFields(res.output), 1));
    }

    const en = await i18nResources("en", ["studying"]);
    // "en" maps to the English templates, which back every other language too.
    expect(en.langs).toEqual(["en", "en-US"]);
    expect(en.resources.join("")).toContain("studying-again = Again");

    // German is asked for but not bundled: English answers.
    const de = await i18nResources("de", ["studying"]);
    expect(de.langs).toEqual(["en-US"]);
    expect(de.resources.join("")).toContain("studying-again = Again");
    expect(de.resources.join("")).not.toContain("Nochmal");

    // English stays complete: every module, including the ones Anki's own
    // pages (deck options, statistics) ask for.
    const all = (await i18nResources("en", [])).resources.join("");
    for (const key of ["deck-config-", "statistics-", "scheduling-", "card-stats-", "qt-misc-"]) {
      expect(all).toContain(key);
    }
  });

  it("ap_open logs why it failed to stderr", async () => {
    const { default: createAnkiEngine } = await import(/* @vite-ignore */ pathToFileURL(enginePath).href);
    const stderr: string[] = [];
    const m: EngineModule = await createAnkiEngine({ printErr: (line: string) => stderr.push(line) });

    // Not a BackendInit message: field 1 says 5 bytes follow, there are none.
    const [badPtr, badLen] = copyIn(m, [0x0a, 0x05]);
    expect(m._ap_open(badPtr, badLen)).toBe(0);
    m._free(badPtr);
    expect(stderr.join("\n")).toContain("ap_open: couldn't decode init request");

    // The failure left nothing half-open: a good init still works.
    const [initPtr, initLen] = copyIn(m, stringField(1, "en"));
    expect(m._ap_open(initPtr, initLen)).toBe(1);
    m._free(initPtr);
  });
});
