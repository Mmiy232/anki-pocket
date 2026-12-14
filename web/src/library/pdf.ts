import { getDocument, GlobalWorkerOptions, Util, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { book, begin, commit, original, type Sheet, type Run } from "./store";
GlobalWorkerOptions.workerSrc = worker;

async function fingerprint(file: Blob) {
  const parts: number[] = [];
  for (let start = 0; start < file.size; start += 4194304) {
    const data = await file.slice(start, start + 4194304).arrayBuffer();
    parts.push(...new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
  }
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(parts))), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
async function extract(page: PDFPageProxy): Promise<Sheet> {
  const unit = page.getViewport({ scale: 1 });
  const view = page.getViewport({ scale: Math.min(1800 / unit.width, 2400 / unit.height, 3) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(view.width);
  canvas.height = Math.ceil(view.height);
  try {
    await page.render({ canvas, viewport: view }).promise;
    const runs: Run[] = [];
    for (const item of (await page.getTextContent()).items) {
      if (!("str" in item)) continue;
      const [a, b, c, d, x, y] = Util.transform(view.transform, item.transform);
      runs.push({
        text: item.str,
        x,
        y,
        size: Math.hypot(c, d),
        width: item.width * view.scale,
        angle: Math.atan2(b, a),
        dir: item.dir,
        eol: item.hasEOL,
      });
    }
    const preview = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("Page preview failed"))), "image/jpeg", 0.9),
    );
    return {
      preview,
      runs,
      width: canvas.width,
      height: canvas.height,
      text: runs.map((r) => r.text + (r.eol ? "\n" : "")).join(""),
    };
  } finally {
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}
export async function processLecture(input: File | string, folder: string, progress: (message: string) => void) {
  const id = typeof input === "string" ? input : await fingerprint(input);
  let info = await book(id);
  if (info && info.done === info.count) return info;
  const file = typeof input === "string" ? await original(id) : input;
  const url = URL.createObjectURL(file);
  const base = new URL(
    import.meta.env.BASE_URL + (import.meta.env.DEV ? "node_modules/pdfjs-dist/" : "pdf-resources/"),
    location.origin,
  ).href;
  const task = getDocument({
    url,
    wasmUrl: base + "wasm/",
    standardFontDataUrl: base + "standard_fonts/",
    iccUrl: base + "iccs/",
    useSystemFonts: true,
    disableAutoFetch: true,
    disableStream: true,
  });
  try {
    const pdf = await task.promise;
    if (!info) {
      info = {
        id,
        name: input instanceof File ? input.name : "Lecture",
        folder,
        count: pdf.numPages,
        done: 0,
        last: 1,
      };
      await begin(info, file);
    }
    for (let n = info.done + 1; n <= pdf.numPages; n++) {
      progress(info.name + " · " + n + " / " + pdf.numPages);
      const data = await extract(await pdf.getPage(n));
      info.done = n;
      await commit(info, data);
    }
    return info;
  } finally {
    await task.destroy();
    URL.revokeObjectURL(url);
  }
}
