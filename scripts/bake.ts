import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bakeDecorations, type Decoration } from "../src/bake.ts";

const [specFile, outDir] = process.argv.slice(2);
if (!specFile || !outDir) {
  console.error("사용: npm run bake -- <spec.json> <RP 출력 폴더>");
  process.exit(2);
}
const spec = JSON.parse(readFileSync(specFile, "utf8")) as { dir: string; items: Decoration[] };
const tex = bakeDecorations(spec.dir, spec.items);
for (const [file, data] of Object.entries(tex.files())) {
  const p = join(outDir, file);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, data);
  console.log(`쓰기: ${p}`);
}
for (const d of tex.diagnostics) console.warn(`${d.level} ${d.rule} ${d.path}: ${d.message}`);
