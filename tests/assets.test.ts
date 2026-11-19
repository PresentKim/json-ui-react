import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createTextures, decodePng, encodePng, type RgbaImage } from "json-ui-react";
import { crc32 } from "../src/zip.ts";
import { buildAssetsExample } from "../examples/assets/build.ts";

const solid = (w: number, h: number, rgba: number[]): RgbaImage => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { width: w, height: h, data };
};
const png = (w: number, h: number, rgba = [255, 0, 0, 255]) => encodePng(solid(w, h, rgba));

function rawPng(w: number, h: number, colorType: number, bitDepth: number, rows: number[][], extra: [string, number[]][] = []): Uint8Array {
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(new Uint8Array(Buffer.concat([head.subarray(4), body]))));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  const raw = Buffer.from(rows.flatMap((r) => [0, ...r]));
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    ...extra.map(([t, b]) => chunk(t, Buffer.from(b))),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]));
}

const pixel = (img: RgbaImage, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe("png", () => {
  it("round-trips rgba", () => {
    const img = solid(3, 2, [10, 20, 30, 40]);
    const back = decodePng(encodePng(img));
    expect([back.width, back.height, back.colorType]).toEqual([3, 2, 6]);
    expect(back.data).toEqual(img.data);
  });

  it("decodes grayscale, palette with tRNS and 2-bit palette", () => {
    expect(pixel(decodePng(rawPng(1, 1, 0, 8, [[128]])), 0, 0)).toEqual([128, 128, 128, 255]);
    expect(pixel(decodePng(rawPng(1, 1, 4, 8, [[50, 60]])), 0, 0)).toEqual([50, 50, 50, 60]);
    const pal = decodePng(rawPng(4, 1, 3, 2, [[0b00011011]], [["PLTE", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]], ["tRNS", [0]]]));
    expect([0, 1, 2, 3].map((x) => pixel(pal, x, 0))).toEqual([[1, 2, 3, 0], [4, 5, 6, 255], [7, 8, 9, 255], [10, 11, 12, 255]]);
  });

  it("decodes every texture png in the repo", () => {
    const files = ["src/high/textures/button.png", "example-entity/assets/research/rp/textures/ui/ers/panel.png", "example-entity/assets/e2048/rp/textures/ui/e2048/board.png", "example/rp/pack_icon.png"];
    for (const f of files) {
      const img = decodePng(new Uint8Array(readFileSync(f)));
      expect(decodePng(encodePng(img)).data, f).toEqual(img.data);
    }
  });

  it("applies tRNS color keys to grayscale and rgb", () => {
    const gray = decodePng(rawPng(2, 1, 0, 8, [[7, 9]], [["tRNS", [0, 7]]]));
    expect([pixel(gray, 0, 0), pixel(gray, 1, 0)]).toEqual([[7, 7, 7, 0], [9, 9, 9, 255]]);
    const rgb = decodePng(rawPng(2, 1, 2, 8, [[1, 2, 3, 1, 2, 4]], [["tRNS", [0, 1, 0, 2, 0, 3]]]));
    expect([pixel(rgb, 0, 0)[3], pixel(rgb, 1, 0)[3]]).toEqual([0, 255]);
  });

  it("rejects non-png bytes, invalid depths and truncated data", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow(/서명/);
    expect(() => decodePng(rawPng(1, 1, 0, 3, [[0]]))).toThrow(/비트 깊이/);
    expect(() => decodePng(rawPng(4, 4, 6, 8, [[0, 0, 0, 0]]))).toThrow(/잘렸/);
  });
});

describe("assets example", () => {
  it("builds an rp-only addon with the textures and the ui file", () => {
    const built = buildAssetsExample();
    const files = [...built.packs.rp!.keys()].sort();
    expect(files).toEqual([
      "textures/ui/jura/icons.png",
      "textures/ui/jura/panel.json",
      "textures/ui/jura/panel.png",
      "textures/ui/jura/spinner.png",
      "ui/_ui_defs.json",
      "ui/jura.json",
    ]);
    const ui = JSON.parse(new TextDecoder().decode(built.packs.rp!.get("ui/jura.json")));
    expect(ui.spinner_anim.frame_step).toBe(16);
    expect(ui.demo.controls[0].spinner.uv).toBe("@jura.spinner_anim");
  });
});

describe("createTextures", () => {
  it("writes a nineslice sidecar with base_size from the png", () => {
    const t = createTextures("textures/ui/demo");
    expect(t.image("panel", png(16, 16), { nineslice: 4 })).toEqual({ texture: "textures/ui/demo/panel" });
    const side = JSON.parse(new TextDecoder().decode(t.files()["textures/ui/demo/panel.json"]));
    expect(side).toEqual({ base_size: [16, 16], nineslice_size: 4 });
    expect(t.diagnostics).toEqual([]);
  });

  it("warns on the array nineslice form and rejects slices larger than the image", () => {
    const t = createTextures("textures/ui/demo");
    t.image("a", png(16, 8), { nineslice: [2, 2, 2, 2] });
    expect(t.diagnostics.map((d) => [d.rule, d.level])).toEqual([["DBG-06", "warn"]]);
    expect(() => t.image("b", png(8, 8), { nineslice: 5 })).toThrow(/큽니다/);
  });

  it("keeps rgba bytes and rewrites grayscale as rgba", () => {
    const t = createTextures("textures/ui/demo");
    const rgba = png(2, 2);
    t.image("c", rgba);
    t.image("g", rawPng(1, 1, 0, 8, [[200]]));
    expect(t.files()["textures/ui/demo/c.png"]).toBe(rgba);
    expect(decodePng(t.files()["textures/ui/demo/g.png"]!).colorType).toBe(6);
    expect(t.diagnostics.map((d) => d.rule)).toEqual(["ANI-34"]);
  });

  it("builds a horizontal flip_book strip", () => {
    const t = createTextures("textures/ui/demo");
    const fb = t.flipbook("spin", [png(18, 30, [255, 0, 0, 255]), png(18, 30, [0, 255, 0, 255]), png(18, 30, [0, 0, 255, 255])], { fps: 10, looping: false });
    expect(fb.uv_size).toEqual([18, 30]);
    expect(fb.animation).toEqual({ anim_type: "flip_book", initial_uv: [0, 0], frame_count: 3, frame_step: 18, fps: 10, looping: false });
    const sheet = decodePng(t.files()["textures/ui/demo/spin.png"]!);
    expect([sheet.width, sheet.height]).toEqual([54, 30]);
    expect([pixel(sheet, 0, 0), pixel(sheet, 18, 0), pixel(sheet, 53, 29)]).toEqual([[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]]);
    expect(() => t.flipbook("bad", [png(4, 4), png(4, 5)], { fps: 1 })).toThrow(/크기/);
  });

  it("packs an atlas and returns source-pixel uv regions", () => {
    const t = createTextures("textures/ui/demo");
    const r = t.atlas("icons", { a: png(16, 16, [1, 1, 1, 255]), b: png(8, 8, [2, 2, 2, 255]), c: png(16, 12, [3, 3, 3, 255]) }, { maxWidth: 40 });
    expect(r.a).toEqual({ texture: "textures/ui/demo/icons", uv: [0, 0], uv_size: [16, 16] });
    expect(r.c).toEqual({ texture: "textures/ui/demo/icons", uv: [17, 0], uv_size: [16, 12] });
    expect(r.b).toEqual({ texture: "textures/ui/demo/icons", uv: [0, 17], uv_size: [8, 8] });
    const sheet = decodePng(t.files()["textures/ui/demo/icons.png"]!);
    expect(pixel(sheet, r.b.uv[0], r.b.uv[1])).toEqual([2, 2, 2, 255]);
    expect(() => t.atlas("bad", { a: png(1, 1) }, { padding: -1 })).toThrow(/padding/);
  });

  it("rejects names with extensions and duplicate files", () => {
    const t = createTextures("textures/ui/demo");
    expect(() => t.image("x.png", png(1, 1))).toThrow(/확장자/);
    t.image("x", png(1, 1));
    expect(() => t.image("x", png(1, 1))).toThrow(/겹칩니다/);
  });

  it("collects a folder and validates existing sidecars", () => {
    const t = createTextures("textures/ui/ers");
    const added = t.addDir("example-entity/assets/research/rp/textures/ui/ers");
    expect(added).toContain("textures/ui/ers/panel");
    expect(t.files()["textures/ui/ers/panel.json"]).toBeDefined();
    expect(t.diagnostics.every((d) => d.rule === "ANI-34")).toBe(true);

    const dir = mkdtempSync(join(tmpdir(), "jur-tex-"));
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "p.png"), png(8, 8));
    writeFileSync(join(dir, "sub", "p.json"), JSON.stringify({ base_size: [16, 16], nineslice_size: 6 }));
    const other = createTextures("textures/ui/t");
    other.addDir(dir);
    expect(other.diagnostics.map((d) => [d.rule, d.level])).toEqual([["ANI-04", "warn"]]);
    writeFileSync(join(dir, "sub", "p.json"), JSON.stringify({ base_size: [16], nineslice_size: 2 }));
    expect(() => createTextures("textures/ui/t").addDir(dir)).toThrow(/base_size/);
    writeFileSync(join(dir, "sub", "p.json"), JSON.stringify({ base_size: [8, 8], nineslice_size: 5 }));
    expect(() => createTextures("textures/ui/t").addDir(dir)).toThrow(/큽니다/);
  });
});
