import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createTextures, type NinesliceSize, type TextureSet } from "./assets/textures.ts";
import { decodePng } from "./assets/png.ts";

export const BAKE_MAX_SIZE = 256;

export interface Decoration {
  name: string;
  size: [number, number];
  html: string;
  css?: string;
  nineslice?: NinesliceSize;
}

export interface BakeOptions {
  browser?: string;
}

const KNOWN_BROWSERS: Record<string, string[]> = {
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
};
const PATH_NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];

export function findBrowser(): string | undefined {
  if (process.env.JUR_BROWSER) return process.env.JUR_BROWSER;
  const known = (KNOWN_BROWSERS[process.platform] ?? []).find((p) => existsSync(p));
  if (known) return known;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const name of PATH_NAMES) {
      const p = join(dir, name);
      if (dir && existsSync(p)) return p;
    }
  }
  return undefined;
}

export function decorationHtml(d: Decoration): string {
  const [w, h] = d.size;
  return [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">",
    "<style>",
    `html,body{margin:0;padding:0;background:transparent;overflow:hidden}#jur-bake{position:relative;width:${w}px;height:${h}px;overflow:hidden}`,
    d.css ?? "",
    "</style></head><body><div id=\"jur-bake\">",
    d.html,
    "</div></body></html>",
  ].join("");
}

function checkDecoration(d: Decoration): void {
  const [w, h] = d.size;
  if (![w, h].every((v) => Number.isInteger(v) && v > 0)) throw new Error(`${d.name}: size는 양의 정수 [폭, 높이]여야 합니다`);
  if (w > BAKE_MAX_SIZE || h > BAKE_MAX_SIZE) {
    throw new Error(`${d.name}: 장식 요소는 ${BAKE_MAX_SIZE}px 이하로만 굽습니다(${w}x${h}). 화면 전체는 JSON UI 컨트롤로 만드세요`);
  }
  if (/<script\b/i.test(d.html) || /<script\b/i.test(d.css ?? "")) throw new Error(`${d.name}: 장식 요소에는 script를 넣을 수 없습니다`);
}

export function bakeDecoration(d: Decoration, opts: BakeOptions = {}): Uint8Array {
  checkDecoration(d);
  const browser = opts.browser ?? findBrowser();
  if (!browser) throw new Error("Chrome, Edge, Chromium을 찾지 못했습니다. JUR_BROWSER에 실행 파일 경로를 주세요");
  const tmp = mkdtempSync(join(tmpdir(), "jur-bake-"));
  try {
    const page = join(tmp, "page.html");
    const out = join(tmp, "out.png");
    writeFileSync(page, decorationHtml(d));
    const r = spawnSync(browser, [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",      `--user-data-dir=${join(tmp, "profile")}`,
      "--force-device-scale-factor=1",
      "--default-background-color=00000000",
      `--window-size=${d.size[0]},${d.size[1]}`,
      `--screenshot=${out}`,
      pathToFileURL(page).href,
    ], { encoding: "utf8", timeout: 60_000 });
    if (!existsSync(out)) throw new Error(`${d.name}: 브라우저가 스크린샷을 만들지 못했습니다(종료 코드 ${r.status}): ${r.error?.message ?? r.stderr}`);
    const png = new Uint8Array(readFileSync(out));
    const img = decodePng(png);
    if (img.width !== d.size[0] || img.height !== d.size[1]) {
      throw new Error(`${d.name}: 구운 그림 크기 ${img.width}x${img.height}가 요청 ${d.size[0]}x${d.size[1]}와 다릅니다`);
    }
    return png;
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      console.warn(`임시 폴더를 지우지 못했습니다(브라우저가 아직 잡고 있음): ${tmp}`);
    }
  }
}

export function bakeDecorations(dir: string, items: Decoration[], opts: BakeOptions = {}): TextureSet {
  const tex = createTextures(dir);
  for (const d of items) tex.image(d.name, bakeDecoration(d, opts), d.nineslice === undefined ? {} : { nineslice: d.nineslice });
  return tex;
}
