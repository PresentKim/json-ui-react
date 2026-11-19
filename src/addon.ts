import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "./zip.ts";

export type PackVersion = [number, number, number];
export type AddonFiles = Map<string, string | Uint8Array> | Record<string, string | Uint8Array>;
export type PackFileMap = Map<string, Uint8Array>;

export interface AddonPackInput {
  name: string;
  description: string;
  files?: AddonFiles;
  uuid?: string;
  moduleUuid?: string;
}

export interface AddonScriptInput {
  entry: string;
  uuid?: string;
  modules?: Record<string, string>;
}

export interface AddonBpInput extends AddonPackInput {
  script?: AddonScriptInput;
}

export interface BuildAddonOptions {
  name: string;
  version: string | PackVersion;
  minEngineVersion?: PackVersion;
  uuidSeed?: string;
  bp?: AddonBpInput;
  rp?: AddonPackInput;
}

export interface AddonManifest {
  format_version: 2;
  header: { name: string; description: string; uuid: string; version: PackVersion; min_engine_version: PackVersion };
  modules: Record<string, unknown>[];
  dependencies?: Record<string, unknown>[];
}

export interface BuiltAddon {
  manifests: { bp?: AddonManifest; rp?: AddonManifest };
  packs: { bp?: PackFileMap; rp?: PackFileMap };
  mcpacks: Record<string, Uint8Array>;
  mcaddon: Uint8Array;
}

export const DEFAULT_MIN_ENGINE_VERSION: PackVersion = [1, 21, 90];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function addonUuid(seed: string, key: string): string {
  const h = createHash("sha256").update(`${seed}\0${key}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x40;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function parsePackVersion(v: string | PackVersion): PackVersion {
  if (Array.isArray(v)) {
    if (v.length !== 3 || !v.every((n) => Number.isInteger(n) && n >= 0)) throw new Error(`버전은 음이 아닌 정수 3개여야 합니다: ${JSON.stringify(v)}`);
    return [v[0], v[1], v[2]];
  }
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  if (!m) throw new Error(`버전 형식이 아닙니다(x.y.z): ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function readPackDir(root: string): PackFileMap {
  const out: PackFileMap = new Map();
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(p).isDirectory()) walk(p, r);
      else out.set(r, new Uint8Array(readFileSync(p)));
    }
  };
  walk(root, "");
  return out;
}

const encode = (s: string): Uint8Array => new TextEncoder().encode(s);

function checkPath(path: string, pack: string): void {
  if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").some((s) => s === "" || s === "." || s === "..")) {
    throw new Error(`${pack}: 팩 안 경로는 슬래시로 나눈 상대 경로여야 합니다: "${path}"`);
  }
  if (path === "manifest.json") throw new Error(`${pack}: manifest.json은 buildAddon이 만듭니다. files에서 빼세요`);
}

function toFileMap(files: AddonFiles | undefined, pack: string): PackFileMap {
  const out: PackFileMap = new Map();
  const entries = files instanceof Map ? [...files] : Object.entries(files ?? {});
  for (const [path, data] of entries) {
    checkPath(path, pack);
    out.set(path, typeof data === "string" ? encode(data) : data);
  }
  return out;
}

function header(p: AddonPackInput, uuid: string, version: PackVersion, minEngine: PackVersion): AddonManifest["header"] {
  return { name: p.name, description: p.description, uuid, version, min_engine_version: minEngine };
}

export function buildAddon(opts: BuildAddonOptions): BuiltAddon {
  if (!opts.bp && !opts.rp) throw new Error("buildAddon: bp와 rp 중 하나는 있어야 합니다");
  if (!/^[A-Za-z0-9._-]+$/.test(opts.name)) throw new Error(`buildAddon: name은 파일 이름으로 쓸 수 있는 영문, 숫자, ., _, - 만 씁니다: "${opts.name}"`);
  const version = parsePackVersion(opts.version);
  const minEngine = parsePackVersion(opts.minEngineVersion ?? DEFAULT_MIN_ENGINE_VERSION);
  const seed = opts.uuidSeed ?? opts.name;
  const uuid = (given: string | undefined, key: string): string => {
    if (given === undefined) return addonUuid(seed, key);
    if (!UUID_V4.test(given)) throw new Error(`UUID는 소문자 v4 형식이어야 합니다: ${given}`);
    return given;
  };
  const manifests: BuiltAddon["manifests"] = {};
  const packs: BuiltAddon["packs"] = {};

  if (opts.rp) {
    manifests.rp = {
      format_version: 2,
      header: header(opts.rp, uuid(opts.rp.uuid, "rp/header"), version, minEngine),
      modules: [{ type: "resources", uuid: uuid(opts.rp.moduleUuid, "rp/resources"), version }],
    };
    packs.rp = toFileMap(opts.rp.files, "rp");
  }

  if (opts.bp) {
    const files = toFileMap(opts.bp.files, "bp");
    const modules: Record<string, unknown>[] = [{ type: "data", uuid: uuid(opts.bp.moduleUuid, "bp/data"), version }];
    const dependencies: Record<string, unknown>[] = [];
    if (manifests.rp) dependencies.push({ uuid: manifests.rp.header.uuid, version });
    const script = opts.bp.script;
    if (script) {
      checkPath(script.entry, "bp");
      if (!files.has(script.entry)) throw new Error(`bp: 스크립트 진입 파일이 files에 없습니다: ${script.entry}`);
      modules.push({ type: "script", language: "javascript", uuid: uuid(script.uuid, "bp/script"), entry: script.entry, version });
      for (const [module_name, v] of Object.entries(script.modules ?? {})) dependencies.push({ module_name, version: v });
    }
    manifests.bp = {
      format_version: 2,
      header: header(opts.bp, uuid(opts.bp.uuid, "bp/header"), version, minEngine),
      modules,
      ...(dependencies.length ? { dependencies } : {}),
    };
    packs.bp = files;
  }

  const ids = [manifests.bp, manifests.rp].flatMap((m) => (m ? [m.header.uuid, ...m.modules.map((x) => x.uuid as string)] : []));
  if (new Set(ids).size !== ids.length) throw new Error(`헤더와 모듈 UUID는 BP·RP를 통틀어 모두 달라야 합니다: ${ids.join(", ")}`);

  const mcpacks: Record<string, Uint8Array> = {};
  for (const kind of ["bp", "rp"] as const) {
    const files = packs[kind];
    if (!files) continue;
    const all = new Map(files);
    all.set("manifest.json", encode(JSON.stringify(manifests[kind], null, 2) + "\n"));
    mcpacks[`${opts.name}_${kind}.mcpack`] = zipFiles(all);
  }
  const mcaddon = zipFiles(new Map(Object.entries(mcpacks)), { store: true });
  return { manifests, packs, mcpacks, mcaddon };
}
