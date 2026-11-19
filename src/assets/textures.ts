import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic } from "../lint.ts";
import { diag } from "../rules/registry.ts";
import { blankImage, blit, decodePng, encodePng, isPng, type DecodedPng } from "./png.ts";

export type NinesliceSize = number | [number, number, number, number];

export interface NinesliceSidecar {
  base_size: [number, number];
  nineslice_size: NinesliceSize;
}

export interface ImageOptions {
  nineslice?: NinesliceSize;
}

export interface FlipbookOptions {
  fps: number;
  looping?: boolean;
  reversible?: boolean;
}

export interface FlipbookAnimation {
  anim_type: "flip_book";
  initial_uv: [0, 0];
  frame_count: number;
  frame_step: number;
  fps: number;
  looping?: boolean;
  reversible?: boolean;
}

export interface Flipbook {
  texture: string;
  uv_size: [number, number];
  animation: FlipbookAnimation;
}

export interface AtlasRegion {
  texture: string;
  uv: [number, number];
  uv_size: [number, number];
}

export interface AtlasOptions {
  maxWidth?: number;
  padding?: number;
}

export interface TextureSet {
  readonly dir: string;
  image(name: string, png: Uint8Array, opts?: ImageOptions): { texture: string };
  flipbook(name: string, frames: Uint8Array[], opts: FlipbookOptions): Flipbook;
  atlas(name: string, parts: Record<string, Uint8Array>, opts?: AtlasOptions): Record<string, AtlasRegion>;
  addDir(root: string): string[];
  files(): Record<string, Uint8Array>;
  readonly diagnostics: Diagnostic[];
}

const NAME = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;
const encodeJson = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v, null, 2) + "\n");

function checkNineslice(n: NinesliceSize, w: number, h: number, where: string): void {
  const [l, t, r, b] = typeof n === "number" ? [n, n, n, n] : n;
  if (![l, t, r, b].every((v) => Number.isInteger(v) && v >= 0)) throw new Error(`${where}: nineslice_size는 음이 아닌 정수여야 합니다`);
  if (l + r > w || t + b > h) throw new Error(`${where}: nineslice_size ${JSON.stringify(n)}가 그림 ${w}x${h}보다 큽니다`);
}

export function createTextures(dir: string): TextureSet {
  if (!NAME.test(dir)) throw new Error(`텍스처 폴더는 확장자 없는 RP 상대 경로여야 합니다: ${dir}`);
  const out = new Map<string, Uint8Array>();
  const diagnostics: Diagnostic[] = [];
  const pathOf = (name: string): string => {
    if (!NAME.test(name)) throw new Error(`텍스처 이름은 확장자 없이 영문, 숫자, _, -, / 만 씁니다: "${name}"`);
    return `${dir}/${name}`;
  };
  const put = (file: string, data: Uint8Array): void => {
    if (out.has(file)) throw new Error(`텍스처 파일이 겹칩니다: ${file}`);
    out.set(file, data);
  };
  const decode = (png: Uint8Array, where: string): DecodedPng => {
    if (!isPng(png)) throw new Error(`${where}: PNG가 아닙니다`);
    return decodePng(png);
  };
  const normalized = (png: Uint8Array, img: DecodedPng, where: string): Uint8Array => {
    if (img.colorType === 6 && img.bitDepth === 8) return png;
    if (img.colorType === 0 || img.colorType === 4) {
      diagnostics.push(diag("ANI-34", "info", where, "회색조 PNG는 반투명하게 그려지므로 RGBA로 다시 썼습니다"));
    }
    return encodePng(img);
  };
  const sidecar = (where: string, size: NinesliceSize, w: number, h: number): NinesliceSidecar => {
    checkNineslice(size, w, h, where);
    if (Array.isArray(size)) diagnostics.push(diag("DBG-06", "warn", where, "배열 꼴 nineslice_size는 공식 자료에 없고 동작하지 않는다는 보고가 있습니다. 숫자 하나를 권합니다"));
    return { base_size: [w, h], nineslice_size: size };
  };

  return {
    dir,
    diagnostics,
    image(name, png, opts = {}) {
      const texture = pathOf(name);
      const img = decode(png, texture);
      put(`${texture}.png`, normalized(png, img, texture));
      if (opts.nineslice !== undefined) put(`${texture}.json`, encodeJson(sidecar(texture, opts.nineslice, img.width, img.height)));
      return { texture };
    },
    flipbook(name, frames, opts) {
      const texture = pathOf(name);
      if (frames.length === 0) throw new Error(`${texture}: 프레임이 없습니다`);
      if (!(opts.fps > 0)) throw new Error(`${texture}: fps는 0보다 커야 합니다`);
      const imgs = frames.map((f, i) => decode(f, `${texture} 프레임 ${i}`));
      const { width: fw, height: fh } = imgs[0]!;
      imgs.forEach((im, i) => {
        if (im.width !== fw || im.height !== fh) throw new Error(`${texture}: 프레임 ${i} 크기 ${im.width}x${im.height}가 첫 프레임 ${fw}x${fh}와 다릅니다`);
      });
      const sheet = blankImage(fw * imgs.length, fh);
      imgs.forEach((im, i) => blit(sheet, im, i * fw, 0));
      put(`${texture}.png`, encodePng(sheet));
      const animation: FlipbookAnimation = { anim_type: "flip_book", initial_uv: [0, 0], frame_count: imgs.length, frame_step: fw, fps: opts.fps };
      if (opts.looping !== undefined) animation.looping = opts.looping;
      if (opts.reversible !== undefined) animation.reversible = opts.reversible;
      return { texture, uv_size: [fw, fh], animation };
    },
    atlas(name, parts, opts = {}) {
      const texture = pathOf(name);
      const padding = opts.padding ?? 1;
      if (!Number.isInteger(padding) || padding < 0) throw new Error(`${texture}: padding은 0 이상의 정수여야 합니다`);
      if (opts.maxWidth !== undefined && !(Number.isInteger(opts.maxWidth) && opts.maxWidth > 0)) throw new Error(`${texture}: maxWidth는 양의 정수여야 합니다`);
      const entries = Object.entries(parts).map(([k, png]) => ({ k, img: decode(png, `${texture} 조각 ${k}`) }));
      if (entries.length === 0) throw new Error(`${texture}: 조각이 없습니다`);
      const maxWidth = Math.max(opts.maxWidth ?? 256, ...entries.map((e) => e.img.width));
      const order = [...entries].sort((a, b) => b.img.height - a.img.height || (a.k < b.k ? -1 : 1));
      const placed: Record<string, [number, number]> = {};
      let x = 0;
      let y = 0;
      let shelf = 0;
      let width = 0;
      for (const { k, img } of order) {
        if (x > 0 && x + img.width > maxWidth) {
          y += shelf + padding;
          x = 0;
          shelf = 0;
        }
        placed[k] = [x, y];
        width = Math.max(width, x + img.width);
        shelf = Math.max(shelf, img.height);
        x += img.width + padding;
      }
      const sheet = blankImage(width, y + shelf);
      for (const { k, img } of entries) blit(sheet, img, placed[k]![0], placed[k]![1]);
      put(`${texture}.png`, encodePng(sheet));
      const regions: Record<string, AtlasRegion> = {};
      for (const { k, img } of entries) regions[k] = { texture, uv: placed[k]!, uv_size: [img.width, img.height] };
      return regions;
    },
    addDir(root) {
      const added: string[] = [];
      const walk = (abs: string, rel: string): void => {
        for (const entry of readdirSync(abs).sort()) {
          const p = join(abs, entry);
          const r = rel ? `${rel}/${entry}` : entry;
          if (statSync(p).isDirectory()) walk(p, r);
          else if (entry.endsWith(".png")) {
            const name = r.slice(0, -4);
            const texture = pathOf(name);
            const png = new Uint8Array(readFileSync(p));
            const img = decode(png, texture);
            put(`${texture}.png`, normalized(png, img, texture));
            const side = join(abs, `${entry.slice(0, -4)}.json`);
            let raw: string | undefined;
            try {
              raw = readFileSync(side, "utf8");
            } catch {
              raw = undefined;
            }
            if (raw !== undefined) {
              const json = JSON.parse(raw) as Partial<NinesliceSidecar>;
              if (json.nineslice_size !== undefined) {
                if (!Array.isArray(json.base_size) || json.base_size.length !== 2) throw new Error(`${texture}.json: base_size는 [폭, 높이] 두 값이어야 합니다`);
                const [bw, bh] = json.base_size;
                if (bw !== img.width || bh !== img.height) {
                  diagnostics.push(diag("ANI-04", "warn", `${texture}.json`, `base_size ${JSON.stringify(json.base_size)}가 그림 크기 ${img.width}x${img.height}와 다릅니다. 엔진은 그림 크기를 읽지 못하므로 보통 실제 크기를 씁니다`));
                }
                sidecar(texture, json.nineslice_size, bw, bh);
              }
              put(`${texture}.json`, new Uint8Array(readFileSync(side)));
            }
            added.push(texture);
          }
        }
      };
      walk(root, "");
      return added;
    },
    files() {
      const r: Record<string, Uint8Array> = {};
      for (const k of [...out.keys()].sort()) r[k] = out.get(k)!;
      return r;
    },
  };
}
