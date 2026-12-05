/**
 * DG-323 deliverable A3: the two host roots that draw content today carry their theme (RS-27
 * concept §3.2). The document print root (`print-view.tsx`, the Pages view and the PDF) and the
 * story stage (`slide-view.tsx`, the editor, Present, Explore and the story print) each carry
 * `data-atlas-theme` and the emitter's inline custom properties for the shipped corporate theme:
 * light on paper, the page's scheme on the stage. The values equal the global fallback
 * (the pack's `theme/themes.css`), so nothing draws differently. The seam (`src/themes/content-root.mjs`)
 * takes a theme document, the one place DG-324 passes the server-resolved theme.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/content-theme-root.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import {
  SHIPPED_BASE,
  designLayer,
  mergeThemeLayers,
} from "../../src/spec/theme-resolution.mjs";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { CORPORATE_THEME_CSS_PATH } from "../build-corporate-theme-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** The active pack's stored theme names, by scheme. */
const THEME_NAMES = loadOrganizationPack({ root }).manifest.theme.schemes;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// The app's theme stylesheets (the active pack's `theme.css`) give each theme its `color-scheme`,
// which is how the page's scheme is read. jsdom loads no app stylesheet and does not inherit
// `color-scheme`, so the rule is set here on the theme's element and its descendants.
const schemes = document.createElement("style");
schemes.textContent = ["light", "dark"]
  .map(
    (scheme) =>
      `[data-theme="${THEME_NAMES[scheme]}"], [data-theme="${THEME_NAMES[scheme]}"] * { color-scheme: ${scheme}; }`,
  )
  .join("\n");
document.head.append(schemes);

const noCss = {
  name: "content-theme-root-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0content-theme-root-css" : null),
  load: (id) =>
    id === "\0content-theme-root-css" ? "export default '';" : null,
};
const load = async (file, plugins = [noCss]) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins,
    })
  ).module;
const print = await load("scripts/tests/helpers/document-print-entry.ts", []);
const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

// Built from the emitter and resolver that exist without the seam, so the print-root and stage
// tests below stay conclusive (fail by assertion, not by import) when the seam is absent.
const emitted = emitThemeRoot(
  mergeThemeLayers(
    [
      {
        origin: `theme:${CORPORATE_THEME.theme}`,
        layer: designLayer("theme", CORPORATE_THEME),
      },
    ],
    SHIPPED_BASE,
    { name: CORPORATE_THEME.theme, version: CORPORATE_THEME.version },
  ),
);
/** The `:root` declarations of the global fallback stylesheet. */
const fallback = Object.fromEntries(
  readFileSync(`${root}${CORPORATE_THEME_CSS_PATH}`, "utf8")
    .match(/:root \{\n([\s\S]*?)\n\}/)[1]
    .split("\n")
    .map((line) => line.trim().replace(/;$/, ""))
    .filter(Boolean)
    .map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at), line.slice(at + 1).trim()];
    }),
);

test("the seam gives the corporate theme's name and the emitter's properties per scheme, equal to the fallback in light", async () => {
  const { CONTENT_THEME, contentThemeRoot } =
    await import("../../src/themes/content-root.mjs");
  assert.equal(CONTENT_THEME, CORPORATE_THEME);
  const light = contentThemeRoot("light");
  const dark = contentThemeRoot("dark");
  assert.equal(light["data-atlas-theme"], "corporate");
  assert.equal(dark["data-atlas-theme"], "corporate");
  assert.deepEqual({ ...light.style }, emitted.light.properties);
  assert.deepEqual({ ...dark.style }, emitted.dark.properties);
  assert.deepEqual({ ...light.style }, fallback);
  assert.ok(Object.keys(light.style).length > 50);
  // One result per theme document and scheme; a passed theme is the one emitted.
  assert.equal(contentThemeRoot("light"), light);
  assert.equal(contentThemeRoot("light", CORPORATE_THEME), light);
  const other = {
    theme: "other",
    version: "1.0.0",
    extends: "base",
    brand: { accent: "#123456" },
  };
  const theirs = contentThemeRoot("light", other);
  assert.equal(theirs["data-atlas-theme"], "other");
  assert.equal(theirs.style["--atlas-brand-brand-accent"], "#123456");
});

test("the document print root carries data-atlas-theme and the light properties of the corporate theme", () => {
  const html = renderToStaticMarkup(
    h(print.PrintView, {
      text: "# Title\n\nWords.\n",
      references: null,
      images: { kind: "document" },
      cover: print.coverFields({
        frontMatter: null,
        name: "n",
        exportDate: new Date("2026-11-08T09:00:00Z"),
      }),
      audience: "internal",
      contents: [],
    }),
  );
  const tag = html.match(/<div[^>]*data-slot="document-print"[^>]*>/)?.[0];
  assert.ok(tag, "the print root draws");
  assert.match(tag, /data-atlas-theme="corporate"/);
  const style = (tag.match(/style="([^"]*)"/)?.[1] ?? "").replaceAll(
    "&quot;",
    '"',
  );
  for (const [name, value] of Object.entries(emitted.light.properties))
    assert.ok(style.includes(`${name}:${value}`), `${name}: ${value}`);
});

test("a base-backed document design retains explicit sidebar overrides on its print root", async () => {
  const { contentThemeRoot } = await load("src/themes/content-root.mjs", []);
  const base = mergeThemeLayers([], SHIPPED_BASE, { name: "base" });
  assert.equal(
    contentThemeRoot("light", base),
    contentThemeRoot("light"),
    "an unmodified base retains the legacy fallback",
  );
  const design = mergeThemeLayers(
    [
      {
        origin: "design:example-print",
        layer: designLayer("document-design", {
          overrides: {
            document: {
              "sidebar-light-paper": "#eeeeee",
              "sidebar-dark-title": { light: "#ffffff", dark: "#cccccc" },
            },
          },
        }),
      },
    ],
    SHIPPED_BASE,
    { name: "base" },
  );
  assert.equal(
    contentThemeRoot("light", design).style[
      "--atlas-brand-document-sidebar-light-paper"
    ],
    "#eeeeee",
  );
  assert.equal(
    contentThemeRoot("light", design).style[
      "--atlas-brand-document-sidebar-dark-title"
    ],
    "#ffffff",
  );
  assert.equal(
    contentThemeRoot("dark", design).style[
      "--atlas-brand-document-sidebar-dark-title"
    ],
    "#cccccc",
  );
});

test("new base-backed sidebar roles preserve all previously rendered base properties", async () => {
  const { contentThemeRoot } = await load("src/themes/content-root.mjs", []);
  const before = contentThemeRoot("light").style;
  const design = mergeThemeLayers(
    [
      {
        origin: "design:example-sidebar",
        layer: { document: { "sidebar-light-paper": "#abcdef" } },
      },
    ],
    SHIPPED_BASE,
    { name: "base" },
  );
  const after = contentThemeRoot("light", design).style;
  for (const [property, value] of Object.entries(before))
    if (!property.startsWith("--atlas-brand-document-sidebar-"))
      assert.equal(after[property], value, property);
});
