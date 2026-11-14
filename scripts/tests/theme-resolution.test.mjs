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
  selectPublication,
} from "../../src/spec/theme-resolution.mjs";
import { parseTheme } from "../../server/managed/theme.mjs";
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
    assert.equal(
      result.effective.light.roles["brand.accent"],
      base("light", "--primary"),
    );
  }
});

test("a theme that resolves nothing is the application theme: every role is its default", () => {
  const effective = mergeThemeLayers([]);
  assert.equal(
    effective.light.roles["brand.surface-dark-deep"],
    base("light", "--chart-5"),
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
