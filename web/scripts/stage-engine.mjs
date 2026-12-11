// Engine binaries are built in WSL (scripts/build-engine.sh -> web/public/engine/, git-ignored).
// CI cannot build them, so the committed copy lives in web/engine-dist/.
//   node scripts/stage-engine.mjs save   public/engine -> engine-dist   (after build-engine.sh)
//   node scripts/stage-engine.mjs stage  engine-dist   -> dist/engine   (after `vite build`)
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const mode = process.argv[2];
const [from, to] = mode === "save" ? ["public/engine", "engine-dist"] : mode === "stage" ? ["engine-dist", "dist/engine"] : [];
if (!from) {
  console.error("usage: stage-engine.mjs save|stage");
  process.exit(2);
}
if (!existsSync(web(from))) {
  console.error(`${from} missing`);
  process.exit(1);
}
mkdirSync(web(to), { recursive: true });
// (cpSync crashed node on this machine; files are flat, so copy them one by one.)
for (const name of readdirSync(web(from))) {
  copyFileSync(web(`${from}/${name}`), web(`${to}/${name}`));
}
console.log(`copied ${from} -> ${to}`);
