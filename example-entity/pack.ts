// 엔티티 예시 애드온 패키저: buildAddon으로 BP·RP mcpack 두 개를 하나의 mcaddon으로 묶는다(결정적 출력).
// 사용: tsx --tsconfig site/tsconfig.build.json example-entity/pack.ts [출력 파일]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAddon, type BuiltAddon } from "json-ui-react";
import { buildVersion, SCRIPT_MODULES, stamp } from "../example/pack-addon.ts";
import { buildEntityAddonFiles } from "./build.ts";

export const ENTITY_ADDON_NAME = "json-ui-react-entity-examples";

export const ENTITY_BP = {
  name: "[json-ui-react]entity-examples-bp",
  description: "json-ui-react entity inventory host examples (menu lab, research, 2048, matchmaking). Use the launcher items from the creative inventory.",
  uuid: "a3040390-52f2-4dae-aca3-6aa34a552a46",
  moduleUuid: "ae1d8ddf-da05-48ef-831b-3496d72c54a8",
  scriptUuid: "269ead75-d6c0-40fc-9b1d-4e481787bbef",
};
export const ENTITY_RP = {
  name: "[json-ui-react]entity-examples-rp",
  description: "json-ui-react entity inventory host examples (resources)",
  uuid: "04c96346-aff2-45f8-a757-9e514f50652b",
  moduleUuid: "53071cf6-a58b-4234-897f-463a3c846ac1",
};

export function entityAddon(): BuiltAddon {
  const { bp, rp } = buildEntityAddonFiles();
  const v = buildVersion();
  return buildAddon({
    name: ENTITY_ADDON_NAME,
    version: v.version,
    bp: {
      ...stamp(ENTITY_BP, v),
      uuid: ENTITY_BP.uuid,
      moduleUuid: ENTITY_BP.moduleUuid,
      files: bp,
      script: { entry: "scripts/main.js", uuid: ENTITY_BP.scriptUuid, modules: SCRIPT_MODULES },
    },
    rp: { ...stamp(ENTITY_RP, v), uuid: ENTITY_RP.uuid, moduleUuid: ENTITY_RP.moduleUuid, files: rp },
  });
}

export function packEntityAddon(outFile: string): { bytes: number; entries: string[] } {
  const built = entityAddon();
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, built.mcaddon);
  return { bytes: built.mcaddon.length, entries: Object.keys(built.mcpacks) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] ?? "dist/json-ui-react-entity-examples.mcaddon";
  const r = packEntityAddon(out);
  console.log(`${out}: ${r.bytes}바이트, 항목 ${r.entries.join(", ")}`);
}
