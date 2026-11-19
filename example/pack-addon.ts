// 예시 애드온 패키저: buildAddon으로 BP와 RP를 각각 mcpack으로 묶고 하나의 mcaddon으로 만든다.
// 사용: tsx example/pack-addon.ts [출력 파일]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAddon, readPackDir, type BuiltAddon, type PackFileMap } from "json-ui-react";
import { buildExampleRp } from "./build-rp.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ADDON_NAME = "json-ui-react-examples";

export const EXAMPLE_BP = {
  name: "json-ui-react Examples BP",
  description: "json-ui-react examples. Use the stick to open the example menu",
  uuid: "5b0c2f1e-7a3d-4e58-9c61-0d2f8a4b6e11",
  moduleUuid: "a1d4e7c2-3b96-4f08-8e5a-61c9b0d27f34",
  scriptUuid: "c83f5a90-12de-4b7c-a456-9e07d1b3c852",
};
export const EXAMPLE_RP = {
  name: "json-ui-react Examples RP",
  description: "json-ui-react example screens (JSON UI)",
  uuid: "7e2a9d46-b1c8-4035-9fa7-3d5e8c10b2a6",
  moduleUuid: "f4b7d0a3-96e1-4c2f-b8d5-2a71e3c94d08",
};
export const SCRIPT_MODULES = { "@minecraft/server": "2.0.0", "@minecraft/server-ui": "2.0.0" };

export interface BuildVersion {
  /** package.json의 version, 예: "0.1.0" */
  version: string;
  /** 커밋 짧은 해시. git이 없으면 "dev" */
  commit: string;
  /** 커밋 날짜(YYYY-MM-DD). git이 없으면 "" */
  date: string;
}

/**
 * 애드온에 찍을 버전 정보. 같은 커밋이면 같은 값이라 출력이 결정적이다.
 * 환경 변수 JUR_COMMIT, JUR_DATE로 덮어쓸 수 있다.
 */
export function buildVersion(): BuildVersion {
  const pkg = JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8")) as { version: string };
  const git = (args: string[]): string => {
    try {
      return execFileSync("git", args, { cwd: HERE, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  const commit = process.env.JUR_COMMIT ?? (git(["rev-parse", "--short=7", "HEAD"]) || "dev");
  const date = process.env.JUR_DATE ?? git(["log", "-1", "--format=%cs"]);
  return { version: pkg.version, commit, date };
}

/** "v0.1.0 · 3c40396 · 2026-11-14" 꼴의 표시 문자열 */
export function versionLabel(v: BuildVersion): string {
  return [`v${v.version}`, v.commit, v.date].filter(Boolean).join(" · ");
}

/** 게임의 팩 설정 화면은 버전 숫자를 보여 주지 않으므로 이름과 설명에 버전을 넣는다. */
export function stamp(p: { name: string; description: string }, v: BuildVersion): { name: string; description: string } {
  return { name: `${p.name} v${v.version}`, description: `${p.description}\n§7${versionLabel(v)}` };
}

export function exampleAddon(): BuiltAddon {
  const tmp = mkdtempSync(join(tmpdir(), "jur-addon-"));
  try {
    buildExampleRp(tmp);
    const v = buildVersion();
    const bp: PackFileMap = new Map([...readPackDir(join(HERE, "bp")), ...readPackDir(join(tmp, "bp"))]);
    const rp: PackFileMap = new Map([...readPackDir(join(HERE, "rp")), ...readPackDir(join(tmp, "rp"))]);
    const main = new TextDecoder().decode(bp.get("scripts/main.js")!).replaceAll("__JUR_VERSION__", versionLabel(v));
    bp.set("scripts/main.js", new TextEncoder().encode(main));
    return buildAddon({
      name: ADDON_NAME,
      version: v.version,
      bp: {
        ...stamp(EXAMPLE_BP, v),
        uuid: EXAMPLE_BP.uuid,
        moduleUuid: EXAMPLE_BP.moduleUuid,
        files: bp,
        script: { entry: "scripts/main.js", uuid: EXAMPLE_BP.scriptUuid, modules: SCRIPT_MODULES },
      },
      rp: { ...stamp(EXAMPLE_RP, v), uuid: EXAMPLE_RP.uuid, moduleUuid: EXAMPLE_RP.moduleUuid, files: rp },
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function packAddon(outFile: string): { bytes: number; entries: string[] } {
  const built = exampleAddon();
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, built.mcaddon);
  return { bytes: built.mcaddon.length, entries: Object.keys(built.mcpacks) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] ?? "dist/json-ui-react-examples.mcaddon";
  const r = packAddon(out);
  console.log(`${out}: ${r.bytes}바이트, 항목 ${r.entries.join(", ")}`);
}
