import { deflateSync, inflateSync } from "node:zlib";
import { crc32 } from "../zip.ts";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface DecodedPng extends RgbaImage {
  colorType: number;
  bitDepth: number;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const VALID_DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && SIGNATURE.every((b, i) => bytes[i] === b);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function unfilter(raw: Uint8Array, height: number, stride: number, bpp: number): Uint8Array {
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    const prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[row + x - bpp]! : 0;
      const up = y > 0 ? out[prev + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? out[prev + x - bpp]! : 0;
      const v = raw[src + x]!;
      const f = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : type === 4 ? paeth(left, up, upLeft) : -1;
      if (f < 0) throw new Error(`PNG: 알 수 없는 필터 ${type}`);
      out[row + x] = (v + f) & 0xff;
    }
  }
  return out;
}

export function decodePng(bytes: Uint8Array): DecodedPng {
  if (!isPng(bytes)) throw new Error("PNG 서명이 아닙니다");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let palette: Uint8Array | undefined;
  let trns: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 8 <= bytes.length; ) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const body = bytes.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = view.getUint32(p + 8);
      height = view.getUint32(p + 12);
      bitDepth = body[8]!;
      colorType = body[9]!;
      if (body[12] !== 0) throw new Error("PNG: 인터레이스 PNG는 지원하지 않습니다");
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const channels = CHANNELS[colorType];
  if (!channels || !width || !height) throw new Error(`PNG: 지원하지 않는 색 형식(colorType ${colorType})`);
  if (!VALID_DEPTHS[colorType]!.includes(bitDepth)) throw new Error(`PNG: 지원하지 않는 비트 깊이 ${bitDepth}(colorType ${colorType})`);
  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const inflated = new Uint8Array(inflateSync(Buffer.concat(idat)));
  if (inflated.length < height * (stride + 1)) throw new Error("PNG: 이미지 데이터가 잘렸습니다");
  const pixels = unfilter(inflated, height, stride, Math.max(1, bitsPerPixel >> 3));
  const rawSample = (row: number, i: number): number => {
    if (bitDepth === 8) return pixels[row + i]!;
    if (bitDepth === 16) return (pixels[row + i * 2]! << 8) | pixels[row + i * 2 + 1]!;
    const bit = i * bitDepth;
    return (pixels[row + (bit >> 3)]! >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
  };
  const sample = (row: number, i: number): number => (bitDepth === 16 ? rawSample(row, i) >> 8 : rawSample(row, i));
  const key16 = (i: number): number => (trns![i * 2]! << 8) | trns![i * 2 + 1]!;
  const isKey = (row: number, x: number): boolean => {
    if (!trns) return false;
    if (colorType === 0) return trns.length >= 2 && rawSample(row, x) === key16(0);
    if (colorType === 2) return trns.length >= 6 && [0, 1, 2].every((c) => rawSample(row, x * 3 + c) === key16(c));
    return false;
  };
  const scale = bitDepth < 8 && colorType === 0 ? 255 / ((1 << bitDepth) - 1) : 1;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = (c: number): number => sample(row, x * channels + c);
      if (colorType === 3) {
        const i = s(0);
        if (!palette || i * 3 + 2 >= palette.length) throw new Error("PNG: 팔레트 색인이 범위를 벗어났습니다");
        data.set([palette[i * 3]!, palette[i * 3 + 1]!, palette[i * 3 + 2]!, trns && i < trns.length ? trns[i]! : 255], o);
      } else if (colorType === 0 || colorType === 4) {
        const g = Math.round(s(0) * scale);
        data.set([g, g, g, colorType === 4 ? s(1) : isKey(row, x) ? 0 : 255], o);
      } else {
        data.set([s(0), s(1), s(2), colorType === 6 ? s(3) : isKey(row, x) ? 0 : 255], o);
      }
    }
  }
  return { width, height, data, colorType, bitDepth };
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  v.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

export function encodePng(img: RgbaImage): Uint8Array {
  const { width, height, data } = img;
  if (data.length !== width * height * 4) throw new Error(`PNG: RGBA 데이터 길이가 ${width}x${height}와 맞지 않습니다`);
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const parts = [new Uint8Array(SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function blankImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function blit(dst: RgbaImage, src: RgbaImage, dx: number, dy: number): void {
  for (let y = 0; y < src.height; y++) {
    dst.data.set(src.data.subarray(y * src.width * 4, (y + 1) * src.width * 4), ((dy + y) * dst.width + dx) * 4);
  }
}
