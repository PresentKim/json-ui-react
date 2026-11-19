import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { addonUuid, buildAddon, parsePackVersion, zipFiles } from "json-ui-react";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const base = () => ({
  name: "demo",
  version: "1.2.3",
  bp: { name: "Demo BP", description: "bp", files: { "scripts/main.js": "export {};\n" }, script: { entry: "scripts/main.js", modules: { "@minecraft/server": "2.0.0" } } },
  rp: { name: "Demo RP", description: "rp", files: { "ui/_ui_defs.json": "{}\n" } },
});

describe("buildAddon", () => {
  it("derives distinct v4 uuids from the seed", () => {
    const { manifests } = buildAddon(base());
    const ids = [manifests.bp!, manifests.rp!].flatMap((m) => [m.header.uuid, ...m.modules.map((x) => x.uuid as string)]);
    for (const id of ids) expect(id).toMatch(V4);
    expect(new Set(ids).size).toBe(5);
    expect(addonUuid("demo", "rp/header")).toBe(manifests.rp!.header.uuid);
    expect(buildAddon({ ...base(), uuidSeed: "other" }).manifests.rp!.header.uuid).not.toBe(manifests.rp!.header.uuid);
  });

  it("makes the bp depend on the rp and the script modules", () => {
    const { manifests } = buildAddon(base());
    expect(manifests.bp!.dependencies).toEqual([
      { uuid: manifests.rp!.header.uuid, version: [1, 2, 3] },
      { module_name: "@minecraft/server", version: "2.0.0" },
    ]);
    expect(manifests.bp!.modules.map((m) => m.type)).toEqual(["data", "script"]);
    expect(manifests.rp!.header.min_engine_version).toEqual([1, 21, 90]);
  });

  it("zips each pack with manifest.json at the root of the mcpack", () => {
    const built = buildAddon(base());
    const outer = unzipSync(built.mcaddon);
    expect(Object.keys(outer).sort()).toEqual(["demo_bp.mcpack", "demo_rp.mcpack"]);
    const rp = unzipSync(outer["demo_rp.mcpack"]!);
    expect(Object.keys(rp).sort()).toEqual(["manifest.json", "ui/_ui_defs.json"]);
    expect(JSON.parse(strFromU8(rp["manifest.json"]!))).toEqual(built.manifests.rp);
  });

  it("is byte-deterministic", () => {
    expect(Buffer.compare(Buffer.from(buildAddon(base()).mcaddon), Buffer.from(buildAddon(base()).mcaddon))).toBe(0);
  });

  it("builds an rp-only addon", () => {
    const { manifests, mcpacks } = buildAddon({ name: "solo", version: [0, 1, 0], rp: base().rp });
    expect(manifests.bp).toBeUndefined();
    expect(Object.keys(mcpacks)).toEqual(["solo_rp.mcpack"]);
  });

  it("rejects bad input", () => {
    const b = base();
    expect(() => buildAddon({ name: "x", version: "1.0.0" })).toThrow(/bp와 rp/);
    expect(() => buildAddon({ ...b, name: "a/b" })).toThrow(/파일 이름/);
    expect(() => buildAddon({ ...b, rp: { ...b.rp, files: { "manifest.json": "{}" } } })).toThrow(/manifest\.json/);
    expect(() => buildAddon({ ...b, rp: { ...b.rp, files: { "../x.json": "{}" } } })).toThrow(/상대 경로/);
    expect(() => buildAddon({ ...b, rp: { ...b.rp, files: { "a\\b.json": "{}" } } })).toThrow(/상대 경로/);
    expect(() => buildAddon({ ...b, bp: { ...b.bp, files: {} } })).toThrow(/진입 파일/);
    expect(() => buildAddon({ ...b, rp: { ...b.rp, uuid: "NOT-A-UUID" } })).toThrow(/v4/);
    const dup = addonUuid("demo", "bp/header");
    expect(() => buildAddon({ ...b, rp: { ...b.rp, uuid: dup } })).toThrow(/모두 달라야/);
    expect(() => parsePackVersion("1.2")).toThrow(/x\.y\.z/);
  });
});

describe("zipFiles", () => {
  it("round-trips through a standard unzip", () => {
    const big = new TextEncoder().encode("a".repeat(5000));
    const out = unzipSync(zipFiles(new Map([["b/c.txt", big], ["a.bin", new Uint8Array([1, 2, 3])]])));
    expect(Object.keys(out)).toEqual(["a.bin", "b/c.txt"]);
    expect(out["b/c.txt"]).toEqual(big);
  });
});
