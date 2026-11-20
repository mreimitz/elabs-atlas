/**
 * DG-323 deliverable A: the corporate theme, the corporate story design and the document
 * designs as data. Every value the theme carries equals the literal today's assets draw with,
 * key by key and in both schemes; the global fallback stylesheet is the emitter's output; the
 * story design under the theme keeps its effective manifest; the document designs validate; a
 * front matter naming an unpublished design is refused.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import YAML from "yaml";
import {
  CORPORATE_THEME,
  CORPORATE_THEME_NAME,
  CORPORATE_THEME_VERSION,
} from "../../src/themes/corporate/corporate-theme.mjs";
import {
  DEFAULT_DOCUMENT_DESIGN,
  PLAIN_DOCUMENT_DESIGN,
  SHIPPED_DOCUMENT_DESIGNS,
  WHITEPAPER_DOCUMENT_DESIGN,
} from "../../src/themes/corporate/document-designs.mjs";
import {
  SHIPPED_BASE,
  createDesignIndex,
  designLayer,
  effectiveManifest,
  mergeThemeLayers,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";
import { brandProperty, emitThemeRoot } from "../../src/spec/theme-css.mjs";
import {
  CORPORATE_THEME_CSS_PATH,
  corporateThemeCss,
} from "../build-corporate-theme-css.mjs";
import { validateTheme } from "../../server/managed/theme.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";
import { checkDesignPublication } from "../../server/managed/design-versions.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";
import {
  DOCUMENT_DESIGN_IDS,
  designDiagnostic,
  frontMatterDiagnostics,
} from "../../server/managed/document-kinds.mjs";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const TEMPLATE_1_1_2 = YAML.parse(CORPORATE_1_1_2);

const effective = (layers = []) =>
  mergeThemeLayers(
    [
      {
        origin: "theme:corporate",
        layer: designLayer("theme", CORPORATE_THEME),
      },
      ...layers,
    ],
    SHIPPED_BASE,
    { name: CORPORATE_THEME_NAME, version: CORPORATE_THEME_VERSION },
  );

test("DG-323: the corporate theme is a valid theme 1.0.0 extending base, and the emitter rejects none of its values", () => {
  assert.equal(CORPORATE_THEME.theme, "corporate");
  assert.equal(CORPORATE_THEME.version, "1.0.0");
  assert.equal(CORPORATE_THEME.extends, "base");
  assert.deepEqual(validateTheme(structuredClone(CORPORATE_THEME)), []);
  const root = emitThemeRoot(effective());
  assert.equal(root.attributes["data-atlas-theme"], "corporate");
  assert.deepEqual(root.light.rejected, []);
  assert.deepEqual(root.dark.rejected, []);
  assert.ok(Object.isFrozen(CORPORATE_THEME.brand));
});

test("DG-357: the corporate theme's whitepaper and illustration roles are the active pack's content theme, emitted as written", async () => {
  // Through the namespace, as a tree without the export fails this test and not the file's load.
  const { illustrationRoles } =
    await import("../../src/themes/content-root.mjs");
  const props = emitThemeRoot(effective()).light.properties;
  const dark = emitThemeRoot(effective()).dark.properties;
  // whitepaper-blocks.css aliases: green = document heading-2, navy = document band,
  // teal = brand accent-2, teal-ink = brand accent-2-ink.
  const css = read("src/managed/blocks/whitepaper-blocks.css");
  assert.match(
    css,
    /--atlas-brand-green: var\(--atlas-brand-document-heading-2\);/,
  );
  assert.match(css, /--atlas-brand-navy: var\(--atlas-brand-document-band\);/);
  assert.match(css, /--atlas-brand-teal: var\(--atlas-brand-brand-accent-2\);/);
  assert.match(
    css,
    /--atlas-brand-teal-ink: var\(--atlas-brand-brand-accent-2-ink\);/,
  );
  for (const [group, role] of [
    ["document", "heading-2"],
    ["document", "heading-3"],
    ["document", "table-header"],
    ["document", "bullet"],
    ["document", "band"],
    ["brand", "accent-2"],
    ["brand", "accent-2-ink"],
  ]) {
    assert.equal(
      typeof CORPORATE_THEME[group][role],
      "string",
      `${group}.${role}`,
    );
    assert.equal(
      props[brandProperty(group, role)],
      CORPORATE_THEME[group][role],
      `${group}.${role}`,
    );
  }
  assert.deepEqual(Object.keys(CORPORATE_THEME.illustration).sort(), [
    "accent",
    "accent-2",
    "ink",
    "ink-faint",
    "paper",
    "shade",
    "wash",
  ]);
  for (const [role, value] of Object.entries(CORPORATE_THEME.illustration)) {
    assert.equal(illustrationRoles("light")[role], value.light, role);
    assert.equal(illustrationRoles("dark")[role], value.dark, role);
    assert.equal(props[brandProperty("illustration", role)], value.light, role);
    assert.equal(dark[brandProperty("illustration", role)], value.dark, role);
  }
});

test("DG-323: the corporate themes.css is exactly the emitter's light output for the corporate theme", () => {
  const css = read(CORPORATE_THEME_CSS_PATH);
  // The committed file is its generator's output, byte for byte (pnpm theme:corporate).
  assert.equal(css, corporateThemeCss());
  // The UI audit exempts raw colour only in a file named themes.css; the marker says why.
  assert.match(CORPORATE_THEME_CSS_PATH, /(^|\/)themes\.css$/);
  assert.match(css, /brand-ui-audit-allow: raw-hex/);
  const block = css.match(/:root \{\n([\s\S]*?)\n\}/)?.[1];
  assert.ok(block, "themes.css has one :root block");
  const declared = Object.fromEntries(
    block
      .split("\n")
      .map((line) => line.trim().replace(/;$/, ""))
      .filter(Boolean)
      .map((line) => {
        const at = line.indexOf(":");
        return [line.slice(0, at), line.slice(at + 1).trim()];
      }),
  );
  assert.deepEqual(declared, emitThemeRoot(effective()).light.properties);
  // The file is the active pack's own (its values rest on the pack's theme) and the last of
  // the pack's theme stylesheets, which src/index.css loads before every consumer.
  assert.match(CORPORATE_THEME_CSS_PATH, /^pack\/[^/]+\/theme\/themes\.css$/);
  const pack = JSON.parse(
    read(CORPORATE_THEME_CSS_PATH.replace(/theme\/themes\.css$/, "pack.json")),
  );
  assert.equal(pack.theme.css.at(-1), "theme/themes.css");
  const index = read("src/index.css");
  const styles = index.indexOf('@import "virtual:atlas-pack/styles";');
  assert.ok(styles !== -1);
  assert.ok(styles < index.indexOf('@import "./managed/blocks/'));
  assert.doesNotMatch(index, /themes\/corporate\/themes\.css/);
});

// DG-323 (the move to Design › Story designs): the file as shipped at 1.1.2 (frozen since DG-340) is 1.1.1 with only its
// version changed, a patch the republish appends in the story design's new home.
test("DG-323: the shipped story design 1.1.2 is 1.1.1 with only its version changed, a patch", () => {
  assert.equal(TEMPLATE_1_1_2.version, "1.1.2");
  const previous = { ...structuredClone(TEMPLATE_1_1_2), version: "1.1.1" };
  const check = checkDesignPublication(
    "story-template",
    previous,
    structuredClone(TEMPLATE_1_1_2),
  );
  assert.equal(check.ok, true, JSON.stringify(check.problems));
  assert.equal(check.declared, "patch");
});

test("DG-323: the shipped story design 1.1.2 names theme corporate and, resolved through it, keeps 1.1.0's effective manifest", () => {
  assert.equal(TEMPLATE_1_1_2.version, "1.1.2");
  assert.equal(TEMPLATE_1_1_2.theme, CORPORATE_THEME_NAME);
  // 1.1.0 as it shipped: the same file without the theme link.
  const { theme: _theme, ...rest } = structuredClone(TEMPLATE_1_1_2);
  const previousManifest = { ...rest, version: "1.1.0" };
  const index = createDesignIndex({
    themes: [
      {
        publicationId: "theme-corporate-1",
        createdAt: "2026-11-08T00:00:00.000Z",
        manifest: structuredClone(CORPORATE_THEME),
        approved: true,
        readable: true,
      },
    ],
  });
  const resolved = (manifest, defaultTheme) =>
    resolveTheme({ kind: "story-template", data: manifest }, index, {
      defaultTheme,
    });
  const before = resolved(previousManifest, null);
  const after = resolved(structuredClone(TEMPLATE_1_1_2), null);
  assert.equal(before.theme.name, "base");
  assert.equal(after.theme.name, CORPORATE_THEME_NAME);
  assert.deepEqual(after.problems, []);
  const previous = effectiveManifest(
    "story-template",
    previousManifest,
    before.effective,
  );
  const current = effectiveManifest(
    "story-template",
    structuredClone(TEMPLATE_1_1_2),
    after.effective,
  );
  for (const key of ["tokens", "fonts", "artwork"])
    assert.deepEqual(current[key], previous[key], key);
  assert.deepEqual(current.fixed?.logo, previous.fixed?.logo);
  // The same under the tenant's default theme: 1.1.0 then also reached corporate.
  const viaDefault = resolved(previousManifest, CORPORATE_THEME_NAME);
  assert.deepEqual(
    effectiveManifest("story-template", previousManifest, viaDefault.effective)
      .tokens,
    current.tokens,
  );
  const check = checkDesignPublication("story-template", previous, current);
  assert.equal(check.ok, true, JSON.stringify(check.problems));
  assert.equal(check.declared, "patch");
});

test("DG-323: the shipped document designs validate against document-design.v1 and match the families' placements", () => {
  const schema = JSON.parse(read("schema/document-design.v1.json"));
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(
    schema,
  );
  for (const design of SHIPPED_DOCUMENT_DESIGNS) {
    assert.equal(
      validate(structuredClone(design)),
      true,
      JSON.stringify(validate.errors),
    );
    assert.deepEqual(
      validateDocumentDesign(structuredClone(design)),
      [],
      design.design,
    );
    assert.equal(design.version, "1.0.0");
    assert.equal(design.theme, CORPORATE_THEME_NAME);
    assert.equal(design.family, design.design);
  }
  assert.equal(DEFAULT_DOCUMENT_DESIGN, "plain");
  assert.deepEqual(
    SHIPPED_DOCUMENT_DESIGNS.map((d) => d.design),
    [...DOCUMENT_DESIGN_IDS],
  );
  assert.equal(PLAIN_DOCUMENT_DESIGN.contents, true);
  assert.equal(WHITEPAPER_DOCUMENT_DESIGN.contents, false);
  // whitepaper.tsx WHITEPAPER_PLACEMENTS: the cover streak and the chapter data lines.
  const source = read("src/managed/document-export/designs/whitepaper.tsx");
  assert.match(
    source,
    /on: "cover",\s*art: "design\/streak-light",\s*at: "right-middle",\s*size: 0\.8,\s*bleed: true/,
  );
  assert.match(
    source,
    /on: "chapter",\s*art: "design\/data-lines",\s*at: "bottom-right",\s*size: 0\.45,\s*bleed: true,\s*every: 2,\s*alternate: true/,
  );
  assert.deepEqual(WHITEPAPER_DOCUMENT_DESIGN.zones["cover-art"], {
    content: { art: "streak-light" },
    on: "cover",
    anchor: "right-middle",
    size: 0.8,
    bleed: true,
  });
  assert.deepEqual(WHITEPAPER_DOCUMENT_DESIGN.zones["chapter-art"], {
    content: { art: "data-lines" },
    on: "chapter",
    anchor: "bottom-right",
    size: 0.45,
    bleed: true,
    every: 2,
    alternate: true,
  });
});

test("DG-323: the covers take the theme's logo through CoverLogo, not an organization's mark directly", () => {
  for (const family of ["plain", "whitepaper"]) {
    const source = read(`src/managed/document-export/designs/${family}.tsx`);
    // No logo component but CoverLogo: neither an organization's mark nor BrandLogo.
    assert.doesNotMatch(source, /\b(?!CoverLogo\b)\w*Logo\b/, family);
    // DG-328 G: the cover passes the published document design's logo, its place and its role
    // on to CoverLogo, so documents follow a moved or replaced logo.
    assert.match(
      source,
      /<CoverLogo\s+logo=\{logo\?\.art\}\s+rect=\{logo\?\.rect\}\s+inverse=\{logo\?\.inverse\}\s*\/>/,
      family,
    );
    assert.deepEqual(
      (family === "plain" ? PLAIN_DOCUMENT_DESIGN : WHITEPAPER_DOCUMENT_DESIGN)
        .zones["cover-logo"].content,
      { logo: "primary" },
    );
  }
});

test("DG-323: a front matter naming an unpublished document design is refused", () => {
  assert.equal(
    designDiagnostic("whitepaper"),
    null,
    "the shipped names without a list",
  );
  assert.equal(
    designDiagnostic("whitepaper", { published: ["plain", "whitepaper"] }),
    null,
  );
  const refused = designDiagnostic("whitepaper", { published: ["plain"] });
  assert.equal(refused?.code, "not-in-enum");
  assert.match(refused.message, /`plain`/);
  assert.doesNotMatch(refused.message, /whitepaper/);
  assert.equal(designDiagnostic("brochure")?.code, "not-in-enum");
  assert.match(
    designDiagnostic("plain", { published: [] }).message,
    /none is published yet/,
  );
  assert.deepEqual(
    frontMatterDiagnostics(
      { design: "whitepaper" },
      { published: ["plain"] },
    ).map((d) => [d.path, d.code]),
    [["design", "not-in-enum"]],
  );
  assert.deepEqual(frontMatterDiagnostics({ design: "whitepaper" }), []);
  assert.deepEqual(
    frontMatterDiagnostics(
      { design: "whitepaper" },
      { published: ["plain", "whitepaper"] },
    ),
    [],
  );
});
