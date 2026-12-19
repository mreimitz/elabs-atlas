// DG-321 D1 (RS-27 concept §3.5): the theme resolution chain content → design → theme → parent →
// base, its pins and the same-major follow rule, the key-by-key merge (light and dark apart,
// artwork by slug), all from already loaded records (src/spec/theme-resolution.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import {
  BASE_THEME,
  SHIPPED_BASE,
  contentLinks,
  createDesignIndex,
  mergeThemeLayers,
  resolveTheme,
  selectPackageVersion,
  selectPublication,
} from "../../src/spec/theme-resolution.mjs";
import { parseTheme } from "../../server/managed/theme.mjs";
import { roleTypefaces } from "../../src/spec/theme-typefaces.mjs";
import { dialectAliases } from "../../src/themes/base-theme-data.mjs";

const fixture = (name) =>
  readFileSync(
    new URL(`../../tests/fixtures/design/${name}`, import.meta.url),
    "utf8",
  );
const corporate = parse(fixture("corporate.theme.yaml"));
const event = parse(fixture("event.theme.yaml"));
const whitepaper = parse(fixture("whitepaper.document-design.yaml"));
const withVersion = (manifest, version, extra = {}) => ({
  ...structuredClone(manifest),
  version,
  ...extra,
});
let clock = 0;
const entry = (manifest, more = {}) => ({
  publicationId: `pub-${manifest.theme ?? manifest.template ?? manifest.design}-${manifest.version}`,
  createdAt: `2026-11-08T00:00:${String(clock++).padStart(2, "0")}Z`,
  manifest,
  ...more,
});
const base = (scheme, token) => SHIPPED_BASE.tokens[scheme][token];

test("the fixture themes are valid stored themes", () => {
  for (const name of ["corporate.theme.yaml", "event.theme.yaml"])
    assert.deepEqual(parseTheme(fixture(name)).diagnostics, [], name);
});

test("follow latest: a link nothing approved resolves to the highest readable version", () => {
  const index = createDesignIndex({
    themes: [
      entry(withVersion(corporate, "1.0.0")),
      entry(withVersion(corporate, "1.4.0")),
      entry(withVersion(corporate, "2.1.0")),
      entry(withVersion(corporate, "2.2.0"), { readable: false }),
    ],
  });
  const result = resolveTheme(
    { kind: "diagram", data: { theme: "corporate" } },
    index,
  );
  assert.deepEqual(
    result.chain.map((l) => [l.layer, l.name, l.version, l.rule]),
    [
      ["theme", "corporate", "2.1.0", "latest"],
      ["base", "base", "1.0.0", "base"],
    ],
  );
  assert.equal(result.theme.version, "2.1.0");
  assert.deepEqual(result.problems, []);
});

test("pin: a pinned version resolves exactly, and an unpublished pin falls back to base with a problem", () => {
  const index = createDesignIndex({
    themes: [
      entry(withVersion(corporate, "1.0.0")),
      entry(withVersion(corporate, "1.1.0")),
    ],
  });
  const design = {
    template: "deck",
    version: "1.0.0",
    theme: "corporate",
    "theme-version": "1.0.0",
  };
  const pinned = resolveTheme({ kind: "story-template", data: design }, index);
  assert.equal(pinned.chain[1].version, "1.0.0");
  assert.equal(pinned.chain[1].rule, "pin");
  const missing = resolveTheme(
    { kind: "story-template", data: { ...design, "theme-version": "1.9.0" } },
    index,
  );
  assert.equal(missing.theme.name, BASE_THEME);
  assert.deepEqual(
    missing.problems.map((p) => p.code),
    ["theme-version-not-found"],
  );
  assert.match(
    missing.problems[0].message,
    /Version 1\.9\.0 of the theme corporate/,
  );
});

test("same-major follow: a minor or patch reaches the follower at once, within the approved major", () => {
  const themes = [
    entry(withVersion(corporate, "1.0.0")),
    entry(withVersion(corporate, "1.2.0")),
  ];
  const design = { template: "deck", version: "1.0.0", theme: "corporate" };
  const subject = {
    kind: "story-template",
    data: design,
    approved: { theme: "1.0.0" },
  };
  const before = resolveTheme(subject, createDesignIndex({ themes }));
  assert.equal(before.chain[1].version, "1.2.0");
  assert.equal(before.chain[1].rule, "same-major");
  const after = resolveTheme(
    subject,
    createDesignIndex({
      themes: [...themes, entry(withVersion(corporate, "1.2.1"))],
    }),
  );
  assert.equal(
    after.chain[1].version,
    "1.2.1",
    "a new patch reaches the follower",
  );
});

test("a theme major is held back until a design accepts it", () => {
  const index = createDesignIndex({
    themes: [
      entry(withVersion(corporate, "1.0.0")),
      entry(withVersion(corporate, "1.3.0")),
      entry(withVersion(corporate, "2.0.0", { brand: { accent: "#123456" } })),
    ],
    storyDesigns: [
      entry(
        { template: "deck", version: "1.0.0", theme: "corporate" },
        {
          approved: { theme: "1.3.0" },
        },
      ),
    ],
  });
  const story = { kind: "story", data: { template: "deck" } };
  const held = resolveTheme(story, index);
  assert.deepEqual(
    held.chain.map((l) => [l.layer, l.name, l.version, l.rule, l.heldBack]),
    [
      ["design", "deck", "1.0.0", "latest", null],
      ["theme", "corporate", "1.3.0", "same-major", "2.0.0"],
      ["base", "base", "1.0.0", "base", null],
    ],
  );
  assert.equal(held.effective.light.roles["brand.accent"], "#009845");

  // The design owner publishes 1.1.0, approved against the new major: it now follows 2.x.
  const accepted = createDesignIndex({
    themes: [
      entry(withVersion(corporate, "1.3.0")),
      entry(withVersion(corporate, "2.0.0", { brand: { accent: "#123456" } })),
    ],
    storyDesigns: [
      entry(
        { template: "deck", version: "1.0.0", theme: "corporate" },
        { approved: { theme: "1.3.0" } },
      ),
      entry(
        { template: "deck", version: "1.1.0", theme: "corporate" },
        { approved: { theme: "2.0.0" } },
      ),
    ],
  });
  const taken = resolveTheme(story, accepted);
  assert.deepEqual(
    taken.chain.slice(0, 2).map((l) => [l.name, l.version, l.heldBack]),
    [
      ["deck", "1.1.0", null],
      ["corporate", "2.0.0", null],
    ],
  );
  assert.equal(taken.effective.light.roles["brand.accent"], "#123456");

  // A story approved on deck 1.x keeps following deck 1.x when deck 2.0.0 appears.
  const deckMajor = createDesignIndex({
    themes: [entry(withVersion(corporate, "1.3.0"))],
    storyDesigns: [
      entry({ template: "deck", version: "1.1.0", theme: "corporate" }),
      entry({ template: "deck", version: "2.0.0", theme: "corporate" }),
    ],
  });
  const approvedStory = resolveTheme(
    { ...story, approved: { design: "1.0.0" } },
    deckMajor,
  );
  assert.deepEqual(
    [approvedStory.design.version, approvedStory.chain[0].heldBack],
    ["1.1.0", "2.0.0"],
  );
});

test("the as-approved view resolves exactly what approval recorded; the live view follows", () => {
  const index = createDesignIndex({
    themes: [
      entry(withVersion(corporate, "1.0.0")),
      entry(withVersion(corporate, "1.1.0", { brand: { accent: "#0A0A0A" } })),
    ],
  });
  const subject = {
    kind: "diagram",
    data: { theme: "corporate" },
    approved: { theme: "1.0.0" },
  };
  const live = resolveTheme(subject, index);
  const asApproved = resolveTheme(subject, index, { view: "as-approved" });
  assert.equal(live.theme.version, "1.1.0");
  assert.equal(asApproved.theme.version, "1.0.0");
  assert.equal(asApproved.chain[0].rule, "as-approved");
  assert.equal(live.effective.light.roles["brand.accent"], "#0A0A0A");
  assert.equal(asApproved.effective.light.roles["brand.accent"], "#009845");
});

test("as-approved story and document: the theme is the version the content's approval recorded", () => {
  const index = createDesignIndex({
    themes: [
      entry(withVersion(corporate, "1.0.0")),
      entry(withVersion(corporate, "1.1.0", { brand: { accent: "#0A0A0A" } })),
    ],
    storyDesigns: [
      entry(
        { template: "deck", version: "1.0.0", theme: "corporate" },
        { approved: { theme: "1.1.0" } },
      ),
    ],
    documentDesigns: [
      entry(withVersion(whitepaper, "1.0.0", { "theme-version": undefined }), {
        approved: { theme: "1.1.0" },
      }),
    ],
  });
  for (const data of [{ template: "deck" }, { design: "whitepaper" }]) {
    const subject = {
      kind: data.template ? "story" : "document",
      data,
      approved: { design: "1.0.0", theme: "1.0.0" },
    };
    const asApproved = resolveTheme(subject, index, { view: "as-approved" });
    assert.deepEqual(
      asApproved.chain.map((l) => [l.layer, l.version, l.rule]),
      [
        ["design", "1.0.0", "as-approved"],
        ["theme", "1.0.0", "as-approved"],
        ["base", SHIPPED_BASE.version, "base"],
      ],
      subject.kind,
    );
    assert.equal(asApproved.effective.light.roles["brand.accent"], "#009845");
    // The design's own record was approved on 1.1.0; live follows its major from there.
    const live = resolveTheme(subject, index);
    assert.deepEqual(
      [live.theme.version, live.chain[1].rule],
      ["1.1.0", "same-major"],
      subject.kind,
    );
  }
});

test("selectPublication: equal versions go to the oldest publication; unreadable and invalid versions are skipped", () => {
  const found = selectPublication([
    { publicationId: "b", version: "1.0.0", createdAt: "2" },
    { publicationId: "a", version: "1.0.0", createdAt: "3" },
    { publicationId: "c", version: "1.0.0", createdAt: "1" },
    { publicationId: "d", version: "9.0.0", createdAt: "0", readable: false },
    { publicationId: "e", version: "not-a-version", createdAt: "0" },
  ]);
  assert.equal(found.publication.publicationId, "c");
  assert.deepEqual(selectPublication([], { pin: "1.0.0" }), {
    publication: null,
    rule: "pin",
    heldBack: null,
  });
});

test("nearest layer wins key by key: event over corporate over base", () => {
  const index = createDesignIndex({
    themes: [entry(corporate), entry(event)],
  });
  const { effective, chain } = resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    index,
  );
  assert.deepEqual(
    chain.map((l) => [l.layer, l.name]),
    [
      ["theme", "event"],
      ["parent", "corporate"],
      ["base", "base"],
    ],
  );
  const { light, origin } = effective;
  assert.equal(effective.name, "event");
  assert.equal(light.roles["brand.accent"], "#7B2D8E", "event's own value");
  assert.equal(origin.light["brand.accent"], "theme:event");
  assert.equal(light.roles["brand.ink"], "#545659", "corporate's value");
  assert.equal(origin.light["brand.ink"], "theme:corporate");
  assert.equal(
    light.roles["brand.surface"],
    base("light", "--card"),
    "base's default",
  );
  assert.equal(Object.hasOwn(origin.light, "brand.surface"), false);
  // Defaults follow the nearest value of what they name.
  assert.equal(light.roles["slide.accent"], "#7B2D8E");
  assert.equal(light.roles["document.heading-2"], "#7B2D8E");
  assert.equal(light.roles["brand.ink-strong"], "#19416C");
  assert.equal(
    light.roles["diagram.ground"],
    "#0E2340",
    "corporate's diagram override",
  );
  assert.equal(light.roles["diagram.other"], "#1E4E78");
  // Fonts and logos have no scheme; a nearer layer that writes none keeps the parent's.
  assert.deepEqual(effective.fonts, {
    display: "Source Sans 3",
    body: "Source Sans 3",
  });
  assert.deepEqual(effective.logos, {
    primary: "logo-colour",
    inverse: "logo-white",
  });
});

test("nearest layer wins for a base token both themes set: event's --primary over corporate's", () => {
  const corporateTokens = withVersion(corporate, corporate.version, {
    tokens: {
      light: {
        "--primary": "oklch(0.4 0.1 150)",
        "--ring": "oklch(0.5 0.1 150)",
      },
      dark: { "--primary": "oklch(0.6 0.1 150)" },
    },
  });
  const index = createDesignIndex({
    themes: [entry(corporateTokens), entry(event)],
  });
  const { effective } = resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    index,
  );
  assert.equal(
    effective.light.tokens["--primary"],
    event.tokens.light["--primary"],
  );
  assert.equal(
    effective.dark.tokens["--primary"],
    event.tokens.dark["--primary"],
  );
  assert.equal(effective.origin.light["--primary"], "theme:event");
  // A token only the farther layer sets is still inherited from it.
  assert.equal(effective.light.tokens["--ring"], "oklch(0.5 0.1 150)");
  assert.equal(effective.origin.light["--ring"], "theme:corporate");
});

test("light and dark resolve apart: an override in dark only leaves light inherited", () => {
  const dusk = {
    theme: "dusk",
    version: "1.0.0",
    extends: "corporate",
    tokens: { dark: { "--primary": "oklch(0.7 0.1 200)" } },
    brand: { accent: { dark: "#33CC99" } },
  };
  assert.deepEqual(parseTheme(JSON.stringify(dusk)).diagnostics, []);
  const { effective } = resolveTheme(
    { kind: "diagram", data: { theme: "dusk" } },
    createDesignIndex({ themes: [entry(corporate), entry(dusk)] }),
  );
  assert.equal(effective.dark.roles["brand.accent"], "#33CC99");
  assert.equal(
    effective.light.roles["brand.accent"],
    "#009845",
    "light is corporate's",
  );
  assert.equal(effective.origin.light["brand.accent"], "theme:corporate");
  assert.equal(effective.dark.tokens["--primary"], "oklch(0.7 0.1 200)");
  assert.equal(effective.light.tokens["--primary"], base("light", "--primary"));
  assert.equal(Object.hasOwn(effective.origin.light, "--primary"), false);
  // A role nobody writes follows its base token per scheme.
  assert.equal(effective.light.roles["brand.rule"], base("light", "--rule"));
  assert.equal(effective.dark.roles["brand.rule"], base("dark", "--rule"));
  // corporate's illustration wash has a value per scheme.
  assert.equal(effective.light.roles["illustration.wash"], "#EEF2F1");
  assert.equal(effective.dark.roles["illustration.wash"], "#1C2A2E");
});

test("a base token a theme overrides reaches the roles that default to it, in that scheme only", () => {
  const { effective } = resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    createDesignIndex({
      themes: [
        entry(corporate),
        entry({
          ...event,
          brand: undefined,
          tokens: { light: { "--chart-2": "#ABCDEF" } },
        }),
      ],
    }),
  );
  assert.equal(effective.light.roles["brand.highlight"], "#ABCDEF");
  assert.equal(effective.light.roles["diagram.pill"], "#ABCDEF");
  assert.equal(
    effective.dark.roles["brand.highlight"],
    base("dark", "--chart-2"),
  );
});

test("artwork merges by slug: a nearer piece replaces its slug whole, other slugs are kept", () => {
  const festival = {
    theme: "festival",
    version: "1.0.0",
    extends: "corporate",
    artwork: {
      "streak-light": { image: `sha256:${"4".repeat(64)}`, family: "streak" },
      confetti: {
        image: `sha256:${"5".repeat(64)}`,
        family: "pattern",
        tone: "any",
      },
    },
  };
  assert.deepEqual(parseTheme(JSON.stringify(festival)).diagnostics, []);
  const { effective } = resolveTheme(
    { kind: "illustration", data: { theme: "festival" } },
    createDesignIndex({ themes: [entry(corporate), entry(festival)] }),
  );
  assert.deepEqual(Object.keys(effective.artwork).sort(), [
    "confetti",
    "logo-colour",
    "logo-white",
    "streak-light",
  ]);
  assert.deepEqual(
    effective.artwork["streak-light"],
    festival.artwork["streak-light"],
  );
  assert.equal(
    effective.artwork["streak-light"].anchor,
    undefined,
    "the whole piece, not a field merge",
  );
  assert.deepEqual(
    effective.artwork["logo-colour"],
    corporate.artwork["logo-colour"],
  );
  assert.equal(effective.origin.artwork.confetti, "theme:festival");
  assert.equal(effective.origin.artwork["logo-white"], "theme:corporate");
});

test("content → design → theme: a document design's overrides sit between the content and its theme", () => {
  const index = createDesignIndex({
    themes: [entry(corporate)],
    documentDesigns: [entry(whitepaper)],
  });
  const result = resolveTheme(
    {
      kind: "document",
      data: { design: "whitepaper" },
      overrides: { document: { bullet: "#445566" } },
    },
    index,
  );
  assert.deepEqual(
    result.chain.map((l) => [l.layer, l.name, l.rule]),
    [
      ["content", null, "own"],
      ["design", "whitepaper", "latest"],
      ["theme", "corporate", "pin"],
      ["base", "base", "base"],
    ],
  );
  const roles = result.effective.light.roles;
  assert.equal(roles["document.bullet"], "#445566", "content wins");
  assert.equal(roles["document.band"], "#0F2D4F", "the design's override");
  assert.equal(
    roles["document.heading-2"],
    "#009845",
    "the theme's accent by default",
  );
  assert.equal(
    result.effective.name,
    "corporate",
    "the content root names the theme",
  );
});

test("a story design contributes its tokens as slide roles over its theme", () => {
  const index = createDesignIndex({
    themes: [entry(corporate)],
    storyDesigns: [
      entry({
        template: "deck",
        version: "1.0.0",
        theme: "corporate",
        tokens: { accent: "#ABCDEF" },
        fonts: { family: "Inter", weights: { regular: 400, bold: 600 } },
      }),
    ],
  });
  const { effective } = resolveTheme(
    { kind: "story", data: { template: "deck" } },
    index,
  );
  assert.equal(effective.light.roles["slide.accent"], "#ABCDEF");
  assert.equal(
    effective.dark.roles["slide.accent"],
    "#ABCDEF",
    "a bare value sets both schemes",
  );
  assert.equal(
    effective.light.roles["brand.accent"],
    "#009845",
    "the brand role is untouched",
  );
  assert.equal(effective.light.roles["slide.ink"], "#545659");
  assert.deepEqual(effective.fonts, { display: "Inter", body: "Inter" });
});

// DG-600: a theme's own font files outrank a story design's family name.
const FACE = `sha256:${"a".repeat(64)}`;
const faced = (name, fonts, more = {}) => ({
  theme: name,
  version: "1.0.0",
  extends: "corporate",
  fonts,
  typefaces: {
    "Acme Sans": { files: [{ file: FACE, weight: 400, style: "normal" }] },
  },
  ...more,
});
const starterDeck = (theme, family = "Inter") => ({
  template: "deck",
  version: "1.0.0",
  theme,
  fonts: { family, weights: { regular: 400, bold: 600 } },
});
const storyOn = (themes, design) =>
  resolveTheme(
    { kind: "story", data: { template: "deck" } },
    createDesignIndex({
      themes: themes.map((t) => entry(t)),
      storyDesigns: [entry(design)],
    }),
  ).effective;

test("DG-600: a starter story design's Inter yields to the theme's uploaded family, role by role", () => {
  const both = storyOn(
    [corporate, faced("acme", { display: "Acme Sans", body: "Acme Sans" })],
    starterDeck("acme"),
  );
  assert.deepEqual(both.fonts, { display: "Acme Sans", body: "Acme Sans" });
  assert.equal(both.origin.fonts.body, "theme:acme");
  assert.deepEqual(
    roleTypefaces(both),
    [
      ["display", `atlas-face-${"a".repeat(16)}`],
      ["body", `atlas-face-${"a".repeat(16)}`],
    ],
    "both roles draw the uploaded file",
  );
  // Only the role whose theme family has files moves; the other keeps the design's name.
  const bodyOnly = storyOn(
    [corporate, faced("acme", { display: "Inter v3", body: "Acme Sans" })],
    starterDeck("acme"),
  );
  assert.deepEqual(bodyOnly.fonts, { display: "Inter", body: "Acme Sans" });
  assert.equal(bodyOnly.origin.fonts.display, "design:deck");
});

test("DG-600: a design naming a family with files keeps it; without typefaces nothing moves", () => {
  // On purpose: the design names a family the theme holds files for.
  const chosen = storyOn(
    [
      corporate,
      faced(
        "acme",
        { display: "Acme Sans", body: "Acme Sans" },
        {
          typefaces: {
            "Acme Sans": {
              files: [{ file: FACE, weight: 400, style: "normal" }],
            },
            "Acme Serif": {
              files: [
                {
                  file: `sha256:${"b".repeat(64)}`,
                  weight: 400,
                  style: "normal",
                },
              ],
            },
          },
        },
      ),
    ],
    starterDeck("acme", "Acme Serif"),
  );
  assert.deepEqual(chosen.fonts, { display: "Acme Serif", body: "Acme Serif" });
  assert.equal(chosen.origin.fonts.body, "design:deck");
  // A theme whose family has no files: the design's name wins, as before.
  const named = storyOn(
    [corporate, { ...faced("acme", { body: "Brand Sans" }), typefaces: {} }],
    starterDeck("acme"),
  );
  assert.deepEqual(named.fonts, { display: "Inter", body: "Inter" });
  // Byte for byte: on a theme without typefaces the design layer's kind changes nothing.
  const layers = [
    {
      origin: "design:deck",
      kind: "story-template",
      layer: { fonts: { display: "Inter", body: "Inter" } },
    },
    { origin: "theme:corporate", layer: corporate },
  ];
  assert.equal(
    JSON.stringify(mergeThemeLayers(layers)),
    JSON.stringify(
      mergeThemeLayers(layers.map(({ kind: _kind, ...layer }) => layer)),
    ),
  );
});

test("DG-600: theme over theme is unchanged: a child theme's family wins over its parent's files", () => {
  const effective = storyOn(
    [
      corporate,
      faced("acme", { display: "Acme Sans", body: "Acme Sans" }),
      {
        theme: "acme-event",
        version: "1.0.0",
        extends: "acme",
        fonts: { body: "Inter" },
      },
    ],
    starterDeck("acme-event"),
  );
  // The nearest theme names Inter for body (no files): the design's Inter stays; display, which
  // only the parent writes with files, moves.
  assert.deepEqual(effective.fonts, { display: "Acme Sans", body: "Inter" });
  assert.equal(effective.origin.fonts.body, "design:deck");
});

test("an embedded diagram takes its host's theme; a standalone one its own, else the tenant default", () => {
  const index = createDesignIndex({
    themes: [entry(corporate), entry(event)],
    storyDesigns: [
      entry({ template: "deck", version: "1.0.0", theme: "event" }),
    ],
  });
  const host = resolveTheme(
    { kind: "story", data: { template: "deck" } },
    index,
  );
  const embedded = resolveTheme(
    { kind: "diagram", data: { theme: "corporate" }, embedded: true },
    index,
    { host },
  );
  assert.equal(embedded.effective, host.effective);
  assert.equal(embedded.chain[0].layer, "host");
  const standalone = resolveTheme(
    { kind: "diagram", data: { theme: "corporate" } },
    index,
    { host },
  );
  assert.equal(standalone.theme.name, "corporate");
  const unnamed = resolveTheme({ kind: "diagram", data: {} }, index, {
    defaultTheme: "corporate",
  });
  assert.equal(unnamed.theme.name, "corporate");
  assert.equal(
    resolveTheme({ kind: "diagram", data: {} }, index).theme.name,
    BASE_THEME,
  );
});

test("theme: base and each pack alias of base are the shipped base theme", () => {
  const index = createDesignIndex({ themes: [entry(corporate)] });
  const names = [
    ...Object.entries(dialectAliases.themes)
      .filter(([name, target]) => name !== "base" && target === "base")
      .map(([name]) => name),
    "base",
  ];
  for (const name of names) {
    const result = resolveTheme(
      { kind: "diagram", data: { theme: name } },
      index,
      {
        defaultTheme: "corporate",
      },
    );
    assert.deepEqual(
      result.chain.map((l) => l.layer),
      ["base"],
      name,
    );
    assert.equal(result.effective.name, BASE_THEME);
    assert.deepEqual(result.effective.origin.light, {});
    // DG-618: Base's accent is the text rung, as Corporate's; the lime primary stays a fill.
    assert.equal(
      result.effective.light.roles["brand.accent"],
      base("light", "--primary-text"),
    );
  }
});

test("a theme that resolves nothing is the application theme: every role is its default", () => {
  const effective = mergeThemeLayers([]);
  assert.equal(
    effective.light.roles["brand.surface-dark-deep"],
    base("light", "--sidebar"),
  );
  assert.equal(
    effective.dark.roles["illustration.paper"],
    base("dark", "--card"),
  );
  assert.equal(effective.logos.primary, null, "brand-ui's own lockup");
  assert.equal(effective.logos.inverse, null);
  assert.equal(
    effective.fonts.display,
    SHIPPED_BASE.atlas.light["--font-display"],
  );
  for (const scheme of ["light", "dark"])
    for (const [role, value] of Object.entries(effective[scheme].roles))
      assert.equal(typeof value, "string", `${scheme} ${role}`);
});

test("an unreadable theme falls back to its parent chain's end, base, with a problem; depth is bounded", () => {
  const missing = resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    createDesignIndex({ themes: [entry(event)] }),
  );
  assert.deepEqual(
    missing.chain.map((l) => l.name),
    ["event", "base"],
  );
  assert.deepEqual(
    missing.problems.map((p) => [p.code, p.link, p.name]),
    [["theme-not-found", "parent", "corporate"]],
  );
  assert.equal(missing.effective.light.roles["brand.accent"], "#7B2D8E");

  const deep = resolveTheme(
    { kind: "diagram", data: { theme: "night" } },
    createDesignIndex({
      themes: [
        entry(corporate),
        entry(event),
        entry({ theme: "night", version: "1.0.0", extends: "event" }),
      ],
    }),
  );
  assert.deepEqual(
    deep.chain.map((l) => l.name),
    ["night", "event", "base"],
  );
  assert.equal(deep.problems[0].code, "theme-too-deep");

  const loop = resolveTheme(
    { kind: "diagram", data: { theme: "a" } },
    createDesignIndex({
      themes: [entry({ theme: "a", version: "1.0.0", extends: "a" })],
    }),
  );
  assert.equal(loop.problems[0].code, "theme-too-deep");

  const noDesign = resolveTheme(
    { kind: "story", data: { template: "deck", "template-version": "1.0.0" } },
    createDesignIndex(),
    { defaultTheme: "corporate" },
  );
  assert.equal(noDesign.design, null);
  assert.deepEqual(
    noDesign.problems.map((p) => p.code),
    ["design-version-not-found", "theme-not-found"],
  );
});

test("a draft theme resolves as it would publish: its own manifest is the nearest layer", () => {
  const draft = { ...structuredClone(event), brand: { accent: "#010203" } };
  const { chain, effective } = resolveTheme(
    { kind: "theme", data: draft },
    createDesignIndex({ themes: [entry(corporate), entry(event)] }),
  );
  assert.deepEqual(
    chain.map((l) => [l.layer, l.name, l.rule]),
    [
      ["theme", "event", "own"],
      ["parent", "corporate", "latest"],
      ["base", "base", "base"],
    ],
  );
  assert.equal(effective.light.roles["brand.accent"], "#010203");
});

test("resolution reads only the index: the index and its records are never changed", () => {
  const records = [entry(corporate), entry(event)];
  const before = structuredClone(records);
  const index = createDesignIndex({ themes: records });
  assert.equal(Object.isFrozen(index), true);
  for (let i = 0; i < 3; i++)
    resolveTheme({ kind: "diagram", data: { theme: "event" } }, index);
  assert.deepEqual(records, before);
});

test("contentLinks reads each kind's own field names", () => {
  assert.deepEqual(
    contentLinks("story", { template: "deck", "template-version": "1.2.0" }),
    {
      design: { kind: "story-template", name: "deck", pin: "1.2.0" },
      theme: null,
    },
  );
  assert.deepEqual(contentLinks("document", { design: "whitepaper" }).design, {
    kind: "document-design",
    name: "whitepaper",
    pin: null,
  });
  assert.deepEqual(contentLinks("diagram", { theme: "acme" }).theme, {
    name: "acme",
    pin: null,
  });
  assert.deepEqual(contentLinks("theme", { extends: "base" }).theme, {
    name: "base",
    pin: null,
  });
  assert.deepEqual(contentLinks("story", null), { design: null, theme: null });
});

// DG-547: the theme package layer (RS-41 build plan 2026-12-06 §5).
const packaged = () => {
  const themes = [
    entry(withVersion(corporate, "1.0.0")),
    entry(withVersion(corporate, "1.1.0", { brand: { accent: "#0A0A0A" } })),
    entry(withVersion(corporate, "2.0.0", { brand: { accent: "#123456" } })),
  ];
  const decks = [
    entry({ template: "deck", version: "1.0.0", theme: "corporate" }),
    entry(
      { template: "deck", version: "1.1.0", theme: "corporate" },
      { approved: { theme: "1.0.0" } },
    ),
    entry(
      { template: "deck", version: "2.0.0", theme: "corporate" },
      { approved: { theme: "2.0.0" } },
    ),
  ];
  const member = (kind, e) => ({
    kind,
    name: kind === "theme" ? e.manifest.theme : e.manifest.template,
    publicationId: e.publicationId,
    version: e.manifest.version,
  });
  let at = 0;
  const version = (v, deck, theme) => ({
    publicationId: `pkg-${v}`,
    createdAt: `2026-12-06T00:00:${String(at++).padStart(2, "0")}Z`,
    name: "corporate",
    version: v,
    members: [member("theme", theme), member("story-template", deck)],
  });
  return {
    themes,
    decks,
    packages: [
      // Backfill: the historic pair a pinned story held, then 1.0.0.
      version("1.0.0-pinned.1", decks[0], themes[0]),
      version("1.0.0", decks[1], themes[0]),
      // A theme minor, then a package major with the deck's new major and the theme's.
      version("1.1.0", decks[1], themes[1]),
      version("2.0.0", decks[2], themes[2]),
    ],
  };
};

test("theme packages: with no package, or none holding the design, resolution is exactly as before", () => {
  const { themes, decks, packages } = packaged();
  const legacy = createDesignIndex({ themes, storyDesigns: decks });
  const empty = createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: [],
  });
  const elsewhere = createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: packages.map((p) => ({
      ...p,
      members: p.members.filter((m) => m.kind === "theme"),
    })),
  });
  const subjects = [
    { kind: "story", data: { template: "deck" } },
    { kind: "story", data: { template: "deck", "template-version": "1.0.0" } },
    {
      kind: "story",
      data: { template: "deck" },
      approved: { design: "1.0.0" },
    },
    {
      kind: "story",
      data: { template: "deck" },
      approved: { design: "1.1.0", theme: "1.0.0" },
    },
    { kind: "diagram", data: { theme: "corporate" } },
    { kind: "theme", data: withVersion(corporate, "3.0.0") },
  ];
  for (const subject of subjects)
    for (const view of ["live", "as-approved"]) {
      const before = resolveTheme(subject, legacy, { view });
      assert.equal(before.package, undefined);
      assert.deepEqual(resolveTheme(subject, empty, { view }), before);
      assert.deepEqual(resolveTheme(subject, elsewhere, { view }), before);
    }
});

test("theme packages: a legacy design pin resolves to the package version that first froze it, theme included", () => {
  const { themes, decks, packages } = packaged();
  const index = createDesignIndex({ themes, storyDesigns: decks, packages });
  const pinned = {
    kind: "story",
    data: { template: "deck", "template-version": "1.0.0" },
  };
  // Without packages the pinned design still took theme updates (corporate 2.0.0, the highest).
  const legacy = resolveTheme(
    pinned,
    createDesignIndex({ themes, storyDesigns: decks }),
  );
  assert.equal(legacy.theme.version, "2.0.0");
  const through = resolveTheme(pinned, index);
  assert.deepEqual(through.package, {
    name: "corporate",
    version: "1.0.0-pinned.1",
    publicationId: "pkg-1.0.0-pinned.1",
    rule: "pin",
    heldBack: null,
  });
  assert.deepEqual(
    [through.design.version, through.theme.version],
    ["1.0.0", "1.0.0"],
  );
  assert.equal(through.effective.light.roles["brand.accent"], "#009845");
  // deck 1.1.0 is first frozen by 1.0.0, with corporate 1.0.0; 1.1.0's theme minor does not move it.
  const later = resolveTheme(
    {
      kind: "story",
      data: { template: "deck", "template-version": "1.1.0" },
    },
    index,
  );
  assert.deepEqual(
    [later.package.version, later.theme.version],
    ["1.0.0", "1.0.0"],
  );
});

test("theme packages: as approved, a legacy-pinned story approved before packages keeps its recorded theme", () => {
  const { themes, decks, packages } = packaged();
  // The backfill froze deck 1.0.0 with the theme the pinned story followed live (1.1.0), not
  // the one it was approved on (1.0.0).
  const followed = [
    {
      ...packages[0],
      members: [
        {
          ...packages[0].members[0],
          publicationId: themes[1].publicationId,
          version: "1.1.0",
        },
        packages[0].members[1],
      ],
    },
    ...packages.slice(1),
  ];
  const index = createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: followed,
  });
  const legacy = createDesignIndex({ themes, storyDesigns: decks });
  const pinned = {
    kind: "story",
    data: { template: "deck", "template-version": "1.0.0" },
    approved: { design: "1.0.0", theme: "1.0.0" },
  };
  const before = resolveTheme(pinned, legacy, { view: "as-approved" });
  assert.deepEqual(
    [before.design.version, before.theme.version],
    ["1.0.0", "1.0.0"],
  );
  assert.deepEqual(
    resolveTheme(pinned, index, { view: "as-approved" }),
    before,
  );
  // Live, the pin still freezes the whole package version that first froze deck 1.0.0.
  const live = resolveTheme(pinned, index);
  assert.deepEqual(
    [live.package?.version, live.theme.version],
    ["1.0.0-pinned.1", "1.1.0"],
  );
  // A story approved through a package (its approval records the package version beside the
  // design and theme it drew) as approved takes the recorded package version.
  const recorded = resolveTheme(
    {
      ...pinned,
      approved: {
        package: { name: "corporate", version: "1.1.0" },
        design: "1.1.0",
        theme: "1.1.0",
      },
    },
    index,
    { view: "as-approved" },
  );
  assert.deepEqual(
    [
      recorded.package?.version,
      recorded.design.version,
      recorded.theme.version,
    ],
    ["1.1.0", "1.1.0", "1.1.0"],
  );
});

test("theme packages: as approved, a legacy-pinned story with no approval record keeps the design's approved theme", () => {
  const { themes, decks, packages } = packaged();
  // deck 1.0.0 was approved on corporate 1.0.0; the backfill froze it with the theme its
  // pinned story followed live (1.1.0).
  const approvedDecks = [
    { ...decks[0], approved: { theme: "1.0.0" } },
    ...decks.slice(1),
  ];
  const followed = [
    {
      ...packages[0],
      members: [
        {
          ...packages[0].members[0],
          publicationId: themes[1].publicationId,
          version: "1.1.0",
        },
        packages[0].members[1],
      ],
    },
    ...packages.slice(1),
  ];
  const index = createDesignIndex({
    themes,
    storyDesigns: approvedDecks,
    packages: followed,
  });
  const legacy = createDesignIndex({ themes, storyDesigns: approvedDecks });
  const pinned = {
    kind: "story",
    data: { template: "deck", "template-version": "1.0.0" },
  };
  const before = resolveTheme(pinned, legacy, { view: "as-approved" });
  assert.deepEqual(
    [before.design.version, before.theme.version],
    ["1.0.0", "1.0.0"],
  );
  const after = resolveTheme(pinned, index, { view: "as-approved" });
  assert.equal(after.package, undefined);
  assert.deepEqual(after, before);
  // Live, the pin takes the package version that first froze deck 1.0.0, with its theme.
  assert.deepEqual(
    [
      resolveTheme(pinned, index).package?.version,
      resolveTheme(pinned, index).theme.version,
    ],
    ["1.0.0-pinned.1", "1.1.0"],
  );
});

test("theme packages: a package-version pin freezes design and theme; an unknown one falls back with a problem", () => {
  const { themes, decks, packages } = packaged();
  const index = createDesignIndex({ themes, storyDesigns: decks, packages });
  const at = resolveTheme(
    {
      kind: "story",
      data: { template: "deck", "package-version": "1.1.0" },
    },
    index,
  );
  assert.deepEqual(
    [at.package.version, at.design.version, at.theme.version, at.problems],
    ["1.1.0", "1.1.0", "1.1.0", []],
  );
  assert.equal(
    contentLinks("story", { template: "deck", "package-version": "1.1.0" })
      .design.packagePin,
    "1.1.0",
  );
  assert.equal(
    "packagePin" in contentLinks("story", { template: "deck" }).design,
    false,
  );
  const missing = resolveTheme(
    {
      kind: "story",
      data: { template: "deck", "package-version": "9.9.9" },
    },
    index,
  );
  assert.equal(missing.package, undefined);
  assert.deepEqual(
    missing.problems.map((p) => p.code),
    ["package-version-not-found"],
  );
  assert.equal(missing.design.version, "2.0.0");
});

test("theme packages: follow takes the highest release, never a historic pre-release; as-approved takes the recorded version", () => {
  const { themes, decks, packages } = packaged();
  const index = createDesignIndex({ themes, storyDesigns: decks, packages });
  const fresh = resolveTheme(
    { kind: "story", data: { template: "deck" } },
    index,
  );
  assert.deepEqual(
    [fresh.package.version, fresh.package.rule, fresh.design.version],
    ["2.0.0", "latest", "2.0.0"],
  );
  const onlyHistoric = createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: packages.slice(0, 1),
  });
  // No release holds the deck: the legacy path decides.
  assert.equal(
    resolveTheme({ kind: "story", data: { template: "deck" } }, onlyHistoric)
      .package,
    undefined,
  );
  const recorded = {
    kind: "story",
    data: { template: "deck" },
    approved: {
      design: "1.1.0",
      theme: "1.0.0",
      package: { name: "corporate", version: "1.0.0" },
    },
  };
  const asApproved = resolveTheme(recorded, index, { view: "as-approved" });
  assert.deepEqual(
    [
      asApproved.package.version,
      asApproved.design.version,
      asApproved.theme.version,
    ],
    ["1.0.0", "1.1.0", "1.0.0"],
  );
  const live = resolveTheme(recorded, index);
  assert.deepEqual(
    [live.package.version, live.package.rule, live.theme.version],
    ["1.1.0", "same-major", "1.1.0"],
  );
  // A package record of another package does not apply: the legacy record does.
  const other = resolveTheme(
    {
      ...recorded,
      approved: {
        ...recorded.approved,
        package: { name: "event", version: "1.0.0" },
      },
    },
    index,
    { view: "as-approved" },
  );
  assert.equal(other.package, undefined);
});

test("theme packages: the member-major guard keeps legacy-approved content on its design major", () => {
  const { themes, decks, packages } = packaged();
  const index = createDesignIndex({ themes, storyDesigns: decks, packages });
  const held = resolveTheme(
    {
      kind: "story",
      data: { template: "deck" },
      approved: { design: "1.0.0" },
    },
    index,
  );
  assert.deepEqual(
    [held.package.version, held.design.version, held.chain[0].heldBack],
    ["1.1.0", "1.1.0", "2.0.0"],
  );
  // deck 1.1.0 was approved on corporate 1.x; following, the package's 1.x theme applies.
  assert.equal(held.theme.version, "1.1.0");
  // A package theme of another major than the design's approval holds is left to the legacy rule.
  const jumped = createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: [
      ...packages,
      {
        ...packages[2],
        publicationId: "pkg-1.2.0",
        createdAt: "2026-12-06T00:01:00Z",
        version: "1.2.0",
        members: [{ ...packages[3].members[0] }, { ...packages[2].members[1] }],
      },
    ],
  });
  const guarded = resolveTheme(
    {
      kind: "story",
      data: { template: "deck" },
      approved: { design: "1.0.0" },
    },
    jumped,
  );
  assert.deepEqual(
    [guarded.package.version, guarded.theme.version],
    ["1.2.0", "1.1.0"],
  );
});

// Lead 2026-12-07: a theme major reaches content only through a package major, and then it
// reaches every design in the package.
const packageIndex = (themes, decks, versions, extra = {}) => {
  let at = 0;
  return createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: versions.map(([version, deck, theme]) => ({
      publicationId: `pkg-${version}`,
      createdAt: `2026-12-07T00:00:${String(at++).padStart(2, "0")}Z`,
      name: "corporate",
      version,
      members: [
        {
          kind: "theme",
          name: "corporate",
          publicationId: theme.publicationId,
          version: theme.manifest.version,
        },
        {
          kind: "story-template",
          name: "deck",
          publicationId: deck.publicationId,
          version: deck.manifest.version,
        },
      ],
      ...extra,
    })),
  });
};
const deckStory = (approved) => ({
  kind: "story",
  data: { template: "deck" },
  ...(approved ? { approved } : {}),
});
const drawn = (subject, index, view = "live") => {
  const r = resolveTheme(subject, index, { view });
  return [r.package?.version, r.design.version, r.theme.version];
};

test("theme packages: before the package's first release, content that follows resolves as without packages", () => {
  const { themes, decks, packages } = packaged();
  const legacy = createDesignIndex({ themes, storyDesigns: decks });
  // A backfill that stopped after the history: only the version a pinned story needs.
  const part = createDesignIndex({
    themes,
    storyDesigns: decks,
    packages: packages.slice(0, 1),
  });
  for (const approved of [
    { design: "1.1.0", theme: "1.0.0" },
    { design: "1.0.0" },
    {},
  ])
    for (const view of ["live", "as-approved"]) {
      const subject = { kind: "story", data: { template: "deck" }, approved };
      assert.deepEqual(
        resolveTheme(subject, part, { view }),
        resolveTheme(subject, legacy, { view }),
      );
    }
});

test("theme packages: a pin freezes the theme too, so the theme's own link says pin", () => {
  const { themes, decks, packages } = packaged();
  const index = createDesignIndex({ themes, storyDesigns: decks, packages });
  const rules = (data) =>
    resolveTheme({ kind: "story", data: { template: "deck", ...data } }, index)
      .chain.filter((l) => l.layer !== "base")
      .map((l) => [l.layer, l.rule]);
  for (const data of [
    { "package-version": "1.0.0" },
    { "template-version": "1.0.0" },
  ])
    assert.deepEqual(rules(data), [
      ["design", "pin"],
      ["theme", "pin"],
    ]);
});

test("theme packages: a migrated design held on an older theme major stays held through the first package major", () => {
  const themes = [
    entry(withVersion(corporate, "1.4.0")),
    entry(withVersion(corporate, "2.0.0")),
  ];
  const decks = [
    entry(
      { template: "deck", version: "1.0.0", theme: "corporate" },
      { approved: { theme: "1.4.0" } },
    ),
    // Patched and approved again in package 1.0.1: its approval keeps theme 1.x.
    entry(
      { template: "deck", version: "1.0.1", theme: "corporate" },
      { approved: { theme: "1.4.0" } },
    ),
  ];
  const legacy = createDesignIndex({ themes, storyDesigns: decks.slice(0, 1) });
  const migrated = packageIndex(themes, decks.slice(0, 1), [
    ["1.0.0", decks[0], themes[1]],
  ]);
  const patched = packageIndex(themes, decks, [
    ["1.0.0", decks[0], themes[1]],
    ["1.0.1", decks[1], themes[1]],
  ]);
  const never = deckStory();
  const approved = deckStory({ design: "1.0.0", theme: "1.4.0" });
  const recorded = deckStory({
    design: "1.0.0",
    theme: "1.4.0",
    package: { name: "corporate", version: "1.0.0" },
  });
  for (const subject of [never, approved, recorded]) {
    assert.equal(resolveTheme(subject, legacy).theme.version, "1.4.0");
    assert.deepEqual(drawn(subject, migrated), ["1.0.0", "1.0.0", "1.4.0"]);
    assert.deepEqual(drawn(subject, patched), ["1.0.1", "1.0.1", "1.4.0"]);
    // As approved: the record, before and after the patch.
    assert.deepEqual(drawn(subject, migrated, "as-approved").slice(1), [
      "1.0.0",
      "1.4.0",
    ]);
  }
  for (const subject of [approved, recorded])
    assert.deepEqual(drawn(subject, patched, "as-approved").slice(1), [
      "1.0.0",
      "1.4.0",
    ]);
  // The design's own live view draws what new content on it draws.
  for (const [index, deck] of [
    [migrated, decks[0]],
    [patched, decks[1]],
  ])
    assert.equal(
      resolveTheme(
        {
          kind: "story-template",
          data: deck.manifest,
          publicationId: deck.publicationId,
          approved: { theme: "1.4.0" },
        },
        index,
      ).theme.version,
      "1.4.0",
    );
});

test("theme packages: a theme major that came with a package major reaches an unchanged design, and only content on that major", () => {
  const themes = [
    entry(withVersion(corporate, "1.4.0")),
    entry(withVersion(corporate, "2.0.0")),
  ];
  const deck = entry(
    { template: "deck", version: "1.0.0", theme: "corporate" },
    { approved: { theme: "1.4.0" } },
  );
  const before = packageIndex(
    themes.slice(0, 1),
    [deck],
    [["1.0.0", deck, themes[0]]],
  );
  const after = packageIndex(
    themes,
    [deck],
    [
      ["1.0.0", deck, themes[0]],
      ["2.0.0", deck, themes[1]],
    ],
  );
  assert.deepEqual(drawn(deckStory(), after), ["2.0.0", "1.0.0", "2.0.0"]);
  const recorded = deckStory({
    design: "1.0.0",
    theme: "1.4.0",
    package: { name: "corporate", version: "1.0.0" },
  });
  const approved = deckStory({ design: "1.0.0", theme: "1.4.0" });
  for (const subject of [recorded, approved]) {
    assert.deepEqual(drawn(subject, after), ["1.0.0", "1.0.0", "1.4.0"]);
    const live = resolveTheme(subject, after);
    assert.equal(live.package.heldBack, "2.0.0");
    // The design keeps its version: only the theme's layer names a newer one.
    assert.deepEqual(live.chain.map((l) => [l.kind, l.heldBack]).slice(0, 2), [
      ["story-template", null],
      ["theme", "2.0.0"],
    ]);
    assert.deepEqual(
      drawn(subject, after, "as-approved"),
      drawn(subject, before, "as-approved"),
    );
  }
  // Approved again on 2.0.0: the package's theme, live and as approved.
  const again = deckStory({
    design: "1.0.0",
    theme: "2.0.0",
    package: { name: "corporate", version: "2.0.0" },
  });
  assert.deepEqual(drawn(again, after), ["2.0.0", "1.0.0", "2.0.0"]);
  assert.deepEqual(drawn(again, after, "as-approved"), [
    "2.0.0",
    "1.0.0",
    "2.0.0",
  ]);
  assert.equal(resolveTheme(again, after).package.heldBack, null);
  // Pins are the same before and after.
  for (const pin of [
    { "package-version": "1.0.0" },
    { "template-version": "1.0.0" },
  ]) {
    const pinned = { kind: "story", data: { template: "deck", ...pin } };
    for (const view of ["live", "as-approved"])
      assert.deepEqual(
        resolveTheme(pinned, after, { view }),
        resolveTheme(pinned, before, { view }),
      );
  }
  // The design's own live view draws what new content on it draws.
  assert.equal(
    resolveTheme(
      {
        kind: "story-template",
        data: deck.manifest,
        publicationId: deck.publicationId,
        approved: { theme: "1.4.0" },
      },
      after,
    ).theme.version,
    "2.0.0",
  );
});

test("theme packages: legacy-approved content counts as on the first package major, also when its design changed by a patch", () => {
  const themes = [
    entry(withVersion(corporate, "1.4.0")),
    entry(withVersion(corporate, "2.0.0")),
  ];
  const decks = [
    entry(
      { template: "deck", version: "1.0.0", theme: "corporate" },
      { approved: { theme: "1.4.0" } },
    ),
    entry(
      { template: "deck", version: "1.0.1", theme: "corporate" },
      { approved: { theme: "2.0.0" } },
    ),
  ];
  const versions = [
    ["1.0.0", decks[0], themes[0]],
    ["2.0.0", decks[1], themes[1]],
  ];
  const index = packageIndex(themes, decks, versions);
  const approved = deckStory({ design: "1.0.0", theme: "1.4.0" });
  assert.deepEqual(drawn(approved, index), ["1.0.0", "1.0.0", "1.4.0"]);
  assert.equal(resolveTheme(approved, index).package.heldBack, "2.0.0");
  assert.deepEqual(drawn(approved, index, "as-approved").slice(1), [
    "1.0.0",
    "1.4.0",
  ]);
  // The store's entries say the first major themselves: an index that holds only later
  // versions still knows 2.0.0 is past it.
  const partial = packageIndex(themes, decks, versions.slice(1), {
    firstMajor: 1,
  });
  assert.equal(
    selectPackageVersion(
      partial,
      { kind: "story-template", name: "deck", pin: null },
      { design: "1.0.0" },
    ),
    null,
  );
});

test("theme packages: a package whose member numbers are above its own follows on the package's number", () => {
  const themes = [entry(withVersion(corporate, "1.4.0"))];
  const decks = ["2.1.0", "2.1.1"].map((version) =>
    entry(
      { template: "deck", version, theme: "corporate" },
      { approved: { theme: "1.4.0" } },
    ),
  );
  const index = packageIndex(themes, decks, [
    ["1.0.0", decks[0], themes[0]],
    ["1.0.1", decks[1], themes[0]],
  ]);
  for (const approved of [
    undefined,
    { design: "2.1.0", theme: "1.4.0" },
    {
      design: "2.1.0",
      theme: "1.4.0",
      package: { name: "corporate", version: "1.0.0" },
    },
  ])
    assert.deepEqual(drawn(deckStory(approved), index), [
      "1.0.1",
      "2.1.1",
      "1.4.0",
    ]);
});

test("DG-611: the folder step, own choice first, then the folder's system, then the default", async () => {
  const { FOLLOW, folderChoice, folderStep, followsFolder } = await import(
    "../../src/spec/theme-resolution.mjs"
  );
  const system = {
    name: "house-pack",
    members: [
      { kind: "theme", name: "zeta" },
      { kind: "theme", name: "alpha" },
      { kind: "story-template", name: "house-pack" },
      { kind: "story-template", name: "aaa" },
    ],
  };
  assert.equal(followsFolder("diagram", {}), true);
  assert.equal(followsFolder("diagram", { theme: FOLLOW }), true);
  assert.equal(followsFolder("diagram", { theme: " " }), true);
  assert.equal(followsFolder("diagram", { theme: "corporate" }), false);
  assert.equal(followsFolder("theme", {}), false);
  assert.equal(followsFolder("story-template", {}), false);
  // The member named like the package wins, else the first by name.
  assert.deepEqual(folderChoice("story", system), {
    key: "template",
    kind: "story-template",
    name: "house-pack",
  });
  assert.equal(folderChoice("diagram", system).name, "alpha");
  assert.equal(folderChoice("document", system), null);
  assert.deepEqual(folderStep("diagram", { theme: "own", x: 1 }, system), {
    step: "own",
    data: { theme: "own", x: 1 },
  });
  assert.deepEqual(folderStep("diagram", { theme: FOLLOW, x: 1 }, system), {
    step: "folder",
    data: { theme: "alpha", x: 1 },
  });
  assert.deepEqual(folderStep("document", { design: FOLLOW }, system), {
    step: "default",
    data: {},
  });
  assert.deepEqual(folderStep("story", {}, null), {
    step: "default",
    data: {},
  });
  // `follow` is never read as a design's name.
  assert.equal(contentLinks("diagram", { theme: FOLLOW }).theme, null);
  assert.equal(contentLinks("story", { template: FOLLOW }).design, null);
});
