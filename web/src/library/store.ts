export type Lecture = { id: string; name: string; folder: string; count: number; done: number; last: number };
export type Run = {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
  angle: number;
  dir: string;
  eol: boolean;
};
export type Sheet = { preview: Blob; width: number; height: number; runs: Run[]; text: string };
type Store = "books" | "pages" | "files" | "texts";
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("pocket-lectures", 1);
    request.onupgradeneeded = () => {
      for (const name of ["books", "pages", "files", "texts"]) request.result.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
async function read<T>(name: Store, key?: IDBValidKey): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const store = db.transaction(name).objectStore(name);
    const req = key === undefined ? store.getAll() : store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function write(entries: [Store, IDBValidKey, unknown][]) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      entries.map((e) => e[0]),
      "readwrite",
    );
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error("Cannot save lecture. Check free space."));
    for (const [store, key, value] of entries) tx.objectStore(store).put(value, key);
  });
}
export const books = () => read<Lecture[]>("books");
export const book = (id: string) => read<Lecture | undefined>("books", id);
export const sheet = (id: string, n: number) => read<Sheet>("pages", [id, n]);
export const original = (id: string) => read<Blob>("files", id);
export const remember = (b: Lecture) => write([["books", b.id, { ...b }]]);
export const begin = (b: Lecture, file: Blob) =>
  write([
    ["books", b.id, b],
    ["files", b.id, file],
  ]);
export const commit = (b: Lecture, page: Sheet) =>
  write([
    ["books", b.id, b],
    ["pages", [b.id, b.done], page],
    ["texts", [b.id, b.done], page.text],
  ]);
export async function find(b: Lecture, query: string) {
  const hits: number[] = [];
  for (let i = 1; i <= b.done; i++)
    if ((await read<string>("texts", [b.id, i])).toLowerCase().includes(query.toLowerCase())) hits.push(i);
  return hits;
}
