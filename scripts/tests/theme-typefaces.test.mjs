import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  emitThemeRoot,
  emittedValueAllowed,
  themePropertyNames,
} from "../../src/spec/theme-css.mjs";
import {
  roleTypefaces,
  TYPEFACE_NAME,
  typefaceFaces,
  typefaceHashes,
} from "../../src/spec/theme-typefaces.mjs";
import {
  effectiveThemeOf,
  resolveContentTheme,
  validateResolvedContentTheme,
} from "../../src/themes/content-root.mjs";
import { sniffFontType } from "../../src/spec/theme-font-rules.mjs";
import { withStoredTypefaces } from "../../server/managed/theme-font-services.mjs";
import {
  renderReadScope,
  renderScopeAllowlist,
} from "../../server/managed/render-jobs.mjs";
import { baseCss } from "../../server/managed/story-stylesheet.mjs";
import { woff2Font } from "./helpers/theme-fonts.mjs";

// DG-549 part 2: a theme's own font files are drawn. A role whose family has files reads the
// family's private name (`--atlas-typeface-<role>`, then the base font), a theme without
// typefaces draws exactly as before, the server keeps only files it holds whole, and a story
// PDF's render grant may read those files and no other.

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const file = (hash, weight = 400, style = "normal") => ({
  file: `sha256:${hash}`,
  weight,
  style,
});
const themed = (extra = {}) =>
  effectiveThemeOf({
    theme: "acme",
    fonts: { display: "Acme Serif", body: "Acme Sans" },
    typefaces: {
      "Acme Sans": { files: [file(A), file(B, 700)] },
      "Acme Serif": { files: [file(C, 400, "italic")] },
    },
    ...extra,
  });
const typefaceProperties = (root) =>
  Object.fromEntries(
    ["light", "dark"].map((scheme) => [
      scheme,
      Object.fromEntries(
        Object.entries(root[scheme].properties).filter(([name]) =>
          name.startsWith("--atlas-typeface-"),
        ),
      ),
    ]),
  );

test("a role whose family has files reads the family's private name, then the base font", () => {
  const effective = themed();
  assert.deepEqual(roleTypefaces(effective), [
    ["display", `atlas-face-${C.slice(0, 16)}`],
    ["body", `atlas-face-${A.slice(0, 16)}`],
  ]);
  const root = emitThemeRoot(effective);
  const shown = typefaceProperties(root);
  for (const scheme of ["light", "dark"]) {
    assert.match(
      shown[scheme]["--atlas-typeface-body"],
      new RegExp(`^"atlas-face-${A.slice(0, 16)}", .*sans-serif$`),
    );
    assert.match(
      shown[scheme]["--atlas-typeface-display"],
      new RegExp(`^"atlas-face-${C.slice(0, 16)}", `),
    );
    assert.equal(root[scheme].rejected.length, 0);
  }
  assert.ok(themePropertyNames().has("--atlas-typeface-body"));
  assert.ok(themePropertyNames().has("--atlas-typeface-display"));
  // Every file under its private name, weight and style.
  assert.deepEqual(
    typefaceFaces(effective.typefaces).map((face) => [
      face.name,
      face.hash,
      face.weight,
      face.style,
    ]),
    [
      [`atlas-face-${A.slice(0, 16)}`, A, 400, "normal"],
      [`atlas-face-${A.slice(0, 16)}`, B, 700, "normal"],
      [`atlas-face-${C.slice(0, 16)}`, C, 400, "italic"],
    ],
  );
  assert.deepEqual(typefaceHashes(effective.typefaces), [A, B, C]);
  // A stored resolved theme carrying the property validates; a forged value does not.
  const resolved = resolveContentTheme(effective);
  assert.doesNotThrow(() => validateResolvedContentTheme(resolved));
  const body = resolved.light["--atlas-typeface-body"];
  assert.ok(emittedValueAllowed("--atlas-typeface-body", body, "light"));
  for (const forged of [
    `"atlas-face-${A.slice(0, 16)}"`,
    `"Acme Sans", sans-serif`,
    `"atlas-face-${A.slice(0, 16)}", url(x)`,
    `"atlas-face-${A.slice(0, 15)}", ${body.split(", ").slice(1).join(", ")}`,
  ])
    assert.equal(
      emittedValueAllowed("--atlas-typeface-body", forged, "light"),
      false,
      forged,
    );
  assert.throws(() =>
    validateResolvedContentTheme({
      ...resolved,
      light: {
        ...resolved.light,
        "--atlas-typeface-body": `"Acme Sans", sans-serif`,
      },
    }),
  );
});

test("a family without files, or a role whose family names no typeface, emits nothing", () => {
  const effective = effectiveThemeOf({
    theme: "acme",
    fonts: { body: "Acme Sans" },
    typefaces: { "Acme Serif": { files: [file(C)] } },
  });
  assert.deepEqual(roleTypefaces(effective), []);
  assert.deepEqual(typefaceProperties(emitThemeRoot(effective)), {
    light: {},
    dark: {},
  });
  assert.deepEqual(typefaceFaces({ Broken: { files: [{ file: "x" }] } }), []);
  assert.ok(TYPEFACE_NAME.test(`atlas-face-${A.slice(0, 16)}`));
});

test("a theme without typefaces gives the same root as before, byte for byte", () => {
  const plain = effectiveThemeOf({
    theme: "acme",
    fonts: { body: "Acme Sans" },
  });
  const root = emitThemeRoot(plain);
  assert.deepEqual(typefaceProperties(root), { light: {}, dark: {} });
  for (const scheme of ["light", "dark"])
    assert.doesNotMatch(root[scheme].style, /typeface/);
  assert.equal(resolveContentTheme(plain).typefaces, undefined);
  // The slide stylesheet still names the family first after the property's fallback: an unset
  // property draws the same stack as before.
  assert.match(
    baseCss({
      canvas: { width: 1920, height: 1080 },
      fonts: { family: "Acme Sans" },
    }),
    /font-family: var\(--atlas-typeface-body, "Acme Sans", sans-serif\), "Acme Sans", sans-serif;/,
  );
});

const fakeTx = (fonts) => ({
  themeFonts: {
    async known({ hashes }) {
      return new Map(
        hashes
          .filter((hash) => fonts.has(hash))
          .map((hash) => {
            const bytes = fonts.get(hash);
            return [
              hash,
              {
                mediaType: sniffFontType(bytes),
                byteLength: bytes.length,
                head: new Uint8Array(bytes.subarray(0, 64)),
              },
            ];
          }),
      );
    },
  },
});
const presented = (effective) => ({
  theme: { name: "acme" },
  problems: [],
  effective,
  root: emitThemeRoot(effective),
});

test("the server keeps only the files it holds whole; a family without one draws in the base font", async () => {
  const broken = Buffer.from(woff2Font("broken"));
  broken.writeUInt32BE(9999, 8);
  const tx = fakeTx(
    new Map([
      [A, woff2Font("held")],
      [C, broken],
    ]),
  );
  const answer = await withStoredTypefaces(tx, {
    tenantId: "t",
    presented: presented(themed()),
  });
  assert.deepEqual(Object.keys(answer.effective.typefaces), ["Acme Sans"]);
  assert.deepEqual(answer.effective.typefaces["Acme Sans"].files, [file(A)]);
  assert.equal(answer.effective.fonts.body, "Acme Sans");
  assert.notEqual(answer.effective.fonts.display, "Acme Serif");
  assert.deepEqual(typefaceHashes(answer.effective.typefaces), [A]);
  const shown = typefaceProperties(answer.root);
  assert.deepEqual(Object.keys(shown.light), ["--atlas-typeface-body"]);
  assert.equal(answer.theme.name, "acme", "the rest of the answer stays");
  // Nothing held: no typefaces at all, both roles on the base font.
  const none = await withStoredTypefaces(fakeTx(new Map()), {
    tenantId: "t",
    presented: presented(themed()),
  });
  assert.equal(none.effective.typefaces, undefined);
  assert.deepEqual(typefaceProperties(none.root), { light: {}, dark: {} });
  // A theme without typefaces is answered as it came, without a read.
  const plain = presented(effectiveThemeOf({ theme: "acme" }));
  assert.equal(
    await withStoredTypefaces({}, { tenantId: "t", presented: plain }),
    plain,
  );
  assert.equal(
    await withStoredTypefaces({}, { tenantId: "t", presented: null }),
    null,
  );
});

test("a story PDF's render scope reads the theme's font files and no other", () => {
  const story = randomUUID();
  const scope = renderReadScope({
    story,
    scenes: [],
    sections: [],
    themeFonts: [B, A, A],
  });
  assert.deepEqual(scope.fonts, [A, B]);
  const allow = renderScopeAllowlist(scope);
  for (const target of [
    `/api/v1/theme-fonts?font=sha256%3A${A}`,
    `/api/v1/theme-fonts?font=sha256:${B}`,
  ])
    assert.equal(allow.allows("GET", target), true, target);
  for (const target of [
    `/api/v1/theme-fonts?font=sha256%3A${C}`,
    `/api/v1/theme-fonts?font=sha256%3A${A}&x=1`,
    `/api/catalog/design-font/${A}.woff2`,
  ])
    assert.equal(allow.allows("GET", target), false, target);
  const without = renderReadScope({ story, scenes: [], sections: [] });
  assert.equal(without.fonts, undefined);
  assert.equal(
    renderReadScope({ story, scenes: [], sections: [], themeFonts: [] }).fonts,
    undefined,
    "an empty list is no scope key, so a story without fonts keeps its cache keys",
  );
});
