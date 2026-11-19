import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAddon, createPack, createTextures, encodePng, lintFiles, type BuiltAddon, type RgbaImage } from "json-ui-react";

function paint(w: number, h: number, color: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const img: RgbaImage = { width: w, height: h, data: new Uint8Array(w * h * 4) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data.set(color(x, y), (y * w + x) * 4);
  return encodePng(img);
}

const border = (w: number, h: number, edge: number) => (x: number, y: number): [number, number, number, number] =>
  x < edge || y < edge || x >= w - edge || y >= h - edge ? [60, 60, 70, 255] : [200, 200, 210, 255];

export function buildAssetsExample(): BuiltAddon {
  const tex = createTextures("textures/ui/jura");
  const panel = tex.image("panel", paint(16, 16, border(16, 16, 3)), { nineslice: 3 });
  const spinner = tex.flipbook(
    "spinner",
    Array.from({ length: 8 }, (_, i) => paint(16, 16, (x, y) => (Math.floor(Math.atan2(y - 7.5, x - 7.5) / (Math.PI / 4) + 4) % 8 === i ? [255, 210, 60, 255] : [0, 0, 0, 0]))),
    { fps: 10 },
  );
  const icons = tex.atlas("icons", {
    ok: paint(12, 12, () => [80, 200, 80, 255]),
    warn: paint(12, 12, () => [230, 190, 40, 255]),
    error: paint(12, 12, () => [220, 60, 60, 255]),
  });

  const pack = createPack();
  const n = pack.ns("jura", "ui/jura.json");
  const spin = n.define("spinner_anim", { ...spinner.animation });
  const icon = (k: keyof typeof icons) => ({ type: "image", texture: icons[k].texture, uv: icons[k].uv, uv_size: icons[k].uv_size, size: [12, 12] });
  n.define("demo", {
    type: "image",
    texture: panel.texture,
    size: [120, 40],
    controls: [
      { spinner: { type: "image", texture: spinner.texture, uv_size: spinner.uv_size, uv: `@${spin}`, disable_anim_fast_forward: true, size: [16, 16], anchor_from: "left_middle", anchor_to: "left_middle", offset: [6, 0] } },
      { ok: { ...icon("ok"), offset: [30, 0] } },
      { warn: { ...icon("warn"), offset: [46, 0] } },
      { error: { ...icon("error"), offset: [62, 0] } },
    ],
  });

  const ui = pack.files();
  const errors = lintFiles({ "ui/jura.json": pack.json("ui/jura.json") }).filter((d) => d.level === "error");
  if (errors.length) throw new Error(errors.map((d) => `${d.rule} ${d.path}: ${d.message}`).join("\n"));
  return buildAddon({
    name: "json-ui-react-assets-example",
    version: "1.0.0",
    rp: { name: "json-ui-react Assets Example RP", description: "nineslice, flip_book and atlas textures", files: { ...ui, ...tex.files() } },
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] ?? "dist/json-ui-react-assets-example.mcaddon";
  const built = buildAssetsExample();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, built.mcaddon);
  console.log(`${out}: ${built.mcaddon.length}바이트, 항목 ${Object.keys(built.mcpacks).join(", ")}`);
}
