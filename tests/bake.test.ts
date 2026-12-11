import { describe, expect, it } from "vitest";
import { bakeDecoration, bakeDecorations, decorationHtml, findBrowser } from "../src/bake.ts";
import { decodePng } from "json-ui-react";

const badge = { name: "badge", size: [32, 16] as [number, number], html: "<div class=\"b\"></div>", css: ".b{position:absolute;inset:0;border-radius:6px;background:#c8641e}" };

describe("bake", () => {
  it("wraps the element in a fixed-size transparent page", () => {
    const html = decorationHtml(badge);
    expect(html).toContain("width:32px;height:16px");
    expect(html).toContain("background:transparent");
    expect(html).toContain(badge.css);
    expect(html).toContain("default-src 'none'");
  });

  it.skipIf(!findBrowser())("does not run inline event handlers", () => {
    const png = bakeDecoration({ name: "x", size: [32, 32], html: "<img src=\"data:,\" width=\"1\" height=\"1\" onerror=\"document.body.style.background='red'\">" });
    const { data } = decodePng(png);
    expect([...data.subarray(data.length - 4)]).toEqual([0, 0, 0, 0]);
  }, 60_000);

  it("refuses screen-sized elements and scripts before starting a browser", () => {
    expect(() => bakeDecoration({ ...badge, size: [1280, 720] }, { browser: "missing" })).toThrow(/256px/);
    expect(() => bakeDecoration({ ...badge, html: "<script>1</script>" }, { browser: "missing" })).toThrow(/script/);
    expect(() => bakeDecoration({ ...badge, size: [0, 4] }, { browser: "missing" })).toThrow(/양의 정수/);
  });

  it.skipIf(!findBrowser())("bakes a transparent png and a nineslice sidecar", () => {
    const tex = bakeDecorations("textures/ui/demo", [{ ...badge, nineslice: 6 }]);
    const files = tex.files();
    const img = decodePng(files["textures/ui/demo/badge.png"]!);
    expect([img.width, img.height, img.colorType]).toEqual([32, 16, 6]);
    expect(img.data[3]).toBe(0);
    expect(img.data[(8 * 32 + 16) * 4 + 3]).toBe(255);
    expect(JSON.parse(new TextDecoder().decode(files["textures/ui/demo/badge.json"]))).toEqual({ base_size: [32, 16], nineslice_size: 6 });
  }, 60_000);
});
