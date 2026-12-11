// Renders scripts/icon.svg (the app icon, original artwork) to the PNGs the app links:
// public/icons/icon-192.png, icon-512.png (manifest) and apple-touch-icon.png (180, iOS).
// usage (from web/): node scripts/make-icons.mjs
// License: GNU AGPL, version 3 or later.
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const svg = readFileSync(new URL("icon.svg", import.meta.url), "utf8");
const out = new URL("../public/icons/", import.meta.url);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
try {
  for (const [name, size] of [
    ["icon-192.png", 192],
    ["icon-512.png", 512],
    ["apple-touch-icon.png", 180],
  ]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:#000}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    // Opaque PNG: iOS shows transparent icon pixels as black.
    await page.screenshot({ path: fileURLToPath(new URL(name, out)), omitBackground: false });
    await page.close();
    console.log(`${name} ${size}x${size}`);
  }
} finally {
  await browser.close();
}
