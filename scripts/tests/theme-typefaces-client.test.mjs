/**
 * DG-549 part 2: the page registers a theme's font files under their private names. In the
 * application they are read from the store; in a published file (offline) only the embedded
 * copies are used, and a file without one is never read from the network.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/theme-typefaces-client.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** A fresh copy of the client (its registry is per page). */
const load = async () =>
  (
    await runnerImport(`${root}src/design/theme-typefaces-client.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const A = "a".repeat(64);
const B = "b".repeat(64);
const typefaces = {
  "Acme Sans": {
    files: [
      { file: `sha256:${A}`, weight: 400, style: "normal" },
      { file: `sha256:${B}`, weight: 700, style: "normal" },
    ],
  },
};

/** A page with `document.fonts` and a `FontFace` that records what it was asked to read. */
function page() {
  const created = [];
  const added = [];
  globalThis.document = {
    fonts: { add: (font) => added.push(font), delete() {} },
  };
  globalThis.FontFace = class {
    constructor(family, source, descriptors) {
      Object.assign(this, { family, source, descriptors });
      created.push(this);
    }
    load() {
      return Promise.resolve(this);
    }
  };
  return { created, added };
}

test("the application reads each file from the store under the family's private name", async () => {
  const { created, added } = page();
  const client = await load();
  assert.deepEqual(await client.loadThemeTypefaces(typefaces), [true, true]);
  assert.deepEqual(
    created.map((font) => [font.family, font.source, font.descriptors.weight]),
    [
      [
        `atlas-face-${A.slice(0, 16)}`,
        `url("/api/v1/theme-fonts?font=sha256%3A${A}")`,
        "400",
      ],
      [
        `atlas-face-${A.slice(0, 16)}`,
        `url("/api/v1/theme-fonts?font=sha256%3A${B}")`,
        "700",
      ],
    ],
  );
  assert.equal(added.length, 2);
  // A second call reads nothing again.
  await client.loadThemeTypefaces(typefaces);
  assert.equal(created.length, 2);
});

test("a published file draws only its embedded copies and never reads the network", async () => {
  const { created } = page();
  const client = await load();
  const embedded = `data:font/woff2;base64,d09GMg==`;
  client.provideEmbeddedThemeFonts({ [A]: embedded });
  assert.deepEqual(await client.loadThemeTypefaces(typefaces), [true, false]);
  assert.deepEqual(
    created.map((font) => font.source),
    [`url(${JSON.stringify(embedded)})`],
  );
  assert.ok(created.every((font) => !font.source.includes("/api/")));
  assert.deepEqual(client.themeTypefaceFailures(), [
    { family: "Acme Sans", file: `sha256:${B}` },
  ]);
  // Without any embedded copy (a file published before fonts were embedded) nothing is read.
  const again = await load();
  const before = created.length;
  again.provideEmbeddedThemeFonts(null);
  assert.deepEqual(await again.loadThemeTypefaces(typefaces), [false, false]);
  assert.equal(created.length, before);
});
