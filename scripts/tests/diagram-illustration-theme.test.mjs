/**
 * DG-324 (owner decisions H9 to H12): diagrams and illustrations read their theme. Under the
 * corporate default every colour is what the assets wrote before (base fa19e6ada, frozen below,
 * because the assets no longer write them); a theme somebody chose recolours through the content
 * root's custom properties; and the host-theme rule decides which theme that is.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import YAML from "yaml";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import {
  SHIPPED_BASE,
  createDesignIndex,
  mergeThemeLayers,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";
import { brandProperty, emitThemeRoot } from "../../src/spec/theme-css.mjs";
import { drawingPalette } from "../../src/themes/drawing-palette.mjs";
import { BRAND_PROFILE } from "../../src/illustration/kit/file-palette.mjs";

// Through the namespace, not named imports: a tree without an export fails the tests that use it
// and not the whole file's load.
const {
  CONTENT_THEME,
  contentThemeKey,
  contentThemeRoot,
  deltaProperty,
  effectiveThemeOf,
  illustrationDelta,
  resolveContentTheme,
  validateResolvedContentTheme,
} = await import("../../src/themes/content-root.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const EVENT = YAML.parse(read("tests/fixtures/design/event.theme.yaml"));
/** `extends: corporate` resolved as the chain does: corporate's layer under event's. */
const eventEffective = () => {
  const index = createDesignIndex({
    themes: [
      {
        publicationId: "pub-corporate",
        createdAt: "2026-11-08T00:00:00Z",
        manifest: CORPORATE_THEME,
      },
      {
        publicationId: "pub-event",
        createdAt: "2026-11-08T00:00:01Z",
        manifest: EVENT,
      },
    ],
  });
  return resolveTheme({ kind: "diagram", data: { theme: "event" } }, index)
    .effective;
};
const ACCENT = { light: "#7B2D8E", dark: "#B784C6" };

test("under the default theme a brand asset and a printed drawing keep their own palettes", async () => {
  // The brand profile's seven colours are its screen tokens' values in the base theme, so they are
  // the active pack's (DG-462): the toolkit's own BRAND_LIGHT under the neutral pack, which
  // pack/neutral/checks/drawing-palette.test.mjs proves.
  const brandLight = drawingPalette({ profile: BRAND_PROFILE });
  const { resolveIllustrationTokens, resolvePrintTokens } = await load(
    "src/illustration/inline/tokens.ts",
  );
  const { printTokens } = await load("src/illustration/inline/print-tokens.ts");
  const { BRAND_PROFILE: profile, brandScreenTokens } = await load(
    "src/illustration/authoring/profiles-v1.mjs",
  );
  assert.equal(profile, BRAND_PROFILE);
  for (const design of ["plain", "whitepaper"])
    assert.deepEqual(resolvePrintTokens(design), printTokens(design));
  assert.deepEqual(resolvePrintTokens("plain", BRAND_PROFILE), brandLight);
  for (const dark of [false, true])
    assert.deepEqual(
      resolveIllustrationTokens(dark, BRAND_PROFILE),
      brandScreenTokens(dark),
    );
  // Naming the default changes neither, because it carries no departure to overlay.
  for (const scheme of ["light", "dark"])
    assert.deepEqual(illustrationDelta(scheme, CONTENT_THEME), {});
  assert.deepEqual(
    resolvePrintTokens("plain", BRAND_PROFILE, CONTENT_THEME),
    brandLight,
  );
});

test("the corporate root carries no departure, whatever names it, and draws on the bare key", async () => {
  for (const theme of [
    undefined,
    null,
    CORPORATE_THEME,
    { theme: "base" },
    7,
  ]) {
    for (const scheme of ["light", "dark"]) {
      const { style } = contentThemeRoot(scheme, theme);
      assert.deepEqual(
        Object.keys(style).filter((name) => name.startsWith("--atlas-delta-")),
        [],
      );
    }
    assert.equal(contentThemeKey(theme), "");
  }
  const { figureKey } = await load("src/managed/figures/figure-renderer.ts");
  const request = {
    part: { documentId: "d", revisionId: "r", publicationId: null },
    lens: "technical",
  };
  assert.equal(
    figureKey({ ...request, contentTheme: CORPORATE_THEME }, "light"),
    figureKey(request, "light"),
  );
  const event = figureKey(
    { ...request, contentTheme: eventEffective() },
    "light",
  );
  assert.notEqual(event, figureKey(request, "light"));
  assert.match(event, /\|t:event\./);
});

test("the corporate theme is the default whichever way it arrives", () => {
  // As the server resolves it for a story on the corporate design, and as a snapshot stored it.
  const effective = structuredClone(effectiveThemeOf(CORPORATE_THEME));
  const stored = structuredClone(resolveContentTheme(CORPORATE_THEME));
  for (const theme of [effective, stored, structuredClone(CORPORATE_THEME)]) {
    assert.equal(resolveContentTheme(theme), resolveContentTheme(null));
    assert.equal(contentThemeKey(theme), "");
  }
});

test("brand.accent reaches the hero and the accent in the merge, so the server's root is what the browser paints", () => {
  const effective = eventEffective();
  const emitted = emitThemeRoot(effective);
  const resolved = resolveContentTheme(effective);
  for (const scheme of ["light", "dark"]) {
    const hero = brandProperty("diagram", "hero");
    const accent = brandProperty("illustration", "accent");
    // The server's effective theme and root.
    assert.equal(effective[scheme].roles["diagram.hero"], ACCENT[scheme]);
    assert.equal(
      effective[scheme].roles["illustration.accent"],
      ACCENT[scheme],
    );
    assert.equal(effective.origin[scheme]["diagram.hero"], "theme:event");
    assert.equal(emitted[scheme].properties[hero], ACCENT[scheme]);
    assert.equal(emitted[scheme].properties[accent], ACCENT[scheme]);
    // What a content root carries and the paint sites read.
    assert.equal(resolved[scheme][hero], ACCENT[scheme]);
    assert.equal(resolved[scheme][accent], ACCENT[scheme]);
    assert.equal(
      resolved[scheme][deltaProperty("diagram", "hero")],
      ACCENT[scheme],
    );
    assert.equal(
      resolved[scheme][deltaProperty("illustration", "accent")],
      ACCENT[scheme],
    );
    assert.deepEqual(illustrationDelta(scheme, effective), {
      accent: ACCENT[scheme],
    });
  }
});

test("a theme in the chain that writes the consumers beside a departing brand.accent keeps them, even at corporate's colours", () => {
  const index = createDesignIndex({
    themes: [
      {
        publicationId: "pub-corporate",
        createdAt: "2026-11-08T00:00:00Z",
        manifest: CORPORATE_THEME,
      },
      {
        publicationId: "pub-own",
        createdAt: "2026-11-08T00:00:01Z",
        manifest: {
          ...EVENT,
          diagram: { hero: "#007A38" },
          illustration: { accent: "#009845" },
        },
      },
    ],
  });
  const { effective } = resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    index,
  );
  const emitted = emitThemeRoot(effective);
  const resolved = resolveContentTheme(effective);
  for (const scheme of ["light", "dark"]) {
    assert.equal(effective[scheme].roles["brand.accent"], ACCENT[scheme]);
    assert.equal(effective[scheme].roles["diagram.hero"], "#007A38");
    assert.equal(effective[scheme].roles["illustration.accent"], "#009845");
    assert.equal(
      emitted[scheme].properties[brandProperty("diagram", "hero")],
      "#007A38",
    );
    assert.equal(
      emitted[scheme].properties[brandProperty("illustration", "accent")],
      "#009845",
    );
    // The paint sites read the delta, so a role kept at corporate's colour still needs one.
    assert.equal(
      resolved[scheme][deltaProperty("diagram", "hero")],
      "#007A38",
      `${scheme}: the hero the theme wrote is what paints, not var(--primary)`,
    );
    assert.equal(
      resolved[scheme][deltaProperty("illustration", "accent")],
      "#009845",
    );
  }
});

test("a consumer follows its source only where a nearer layer wrote the source than the consumer", () => {
  const merge = (...layers) =>
    mergeThemeLayers(
      layers.map((layer, at) => ({ origin: `theme:l${at}`, layer })),
      SHIPPED_BASE,
      { name: "l0", version: "1.0.0" },
    );
  const hero = "diagram.hero";
  const SOURCE = { brand: { accent: "#111111" } };
  const CONSUMER = { diagram: { hero: "#222222" } };
  // The source nearer: the consumer follows, and its origin is the source's layer.
  const nearer = merge(SOURCE, CONSUMER);
  assert.equal(nearer.light.roles[hero], "#111111");
  assert.equal(nearer.origin.light[hero], "theme:l0");
  // The consumer nearer, and both in one layer: the consumer stays.
  assert.equal(merge(CONSUMER, SOURCE).light.roles[hero], "#222222");
  assert.equal(merge({ ...SOURCE, ...CONSUMER }).light.roles[hero], "#222222");
  // Scheme by scheme: an accent written for dark alone leaves light where it was.
  const darkOnly = merge({ brand: { accent: { dark: "#111111" } } }, CONSUMER);
  assert.equal(darkOnly.dark.roles[hero], "#111111");
  assert.equal(darkOnly.light.roles[hero], "#222222");
  // Nobody wrote the source: nothing moves, and the default stays the default.
  const quiet = merge({ diagram: { ground: "#333333" } });
  assert.equal(quiet.origin.light[hero], undefined);
  // Corporate alone: one layer wrote both, its own colours stand and no root carries a delta.
  const corporate = effectiveThemeOf(CORPORATE_THEME);
  for (const scheme of ["light", "dark"]) {
    assert.equal(corporate[scheme].roles[hero], CORPORATE_THEME.diagram.hero);
    assert.equal(
      resolveContentTheme(corporate)[scheme][deltaProperty("diagram", "hero")],
      undefined,
    );
  }
});

test("a role a theme wrote itself stays its own, and an untouched source moves nothing", () => {
  const own = {
    ...EVENT,
    diagram: { hero: "#112233" },
    illustration: { accent: "#445566" },
  };
  const resolved = resolveContentTheme(own);
  assert.equal(resolved.light[deltaProperty("diagram", "hero")], "#112233");
  assert.equal(
    resolved.light[deltaProperty("illustration", "accent")],
    "#445566",
  );
  const quiet = eventEffective();
  const resolvedQuiet = resolveContentTheme(quiet);
  assert.equal(
    resolvedQuiet.light[deltaProperty("diagram", "other")],
    undefined,
  );
  assert.equal(
    resolvedQuiet.light[deltaProperty("diagram", "zone")],
    undefined,
  );
  assert.equal(
    resolvedQuiet.light[deltaProperty("illustration", "paper")],
    undefined,
  );
});

test("host-theme rule: embedded takes the host, standalone its own, else the front matter or the default", () => {
  const index = createDesignIndex({
    themes: [
      {
        publicationId: "pub-corporate",
        createdAt: "2026-11-08T00:00:00Z",
        manifest: CORPORATE_THEME,
      },
      {
        publicationId: "pub-event",
        createdAt: "2026-11-08T00:00:01Z",
        manifest: EVENT,
      },
    ],
    storyDesigns: [
      {
        publicationId: "pub-deck",
        createdAt: "2026-11-08T00:00:02Z",
        manifest: { template: "deck", version: "1.0.0", theme: "event" },
      },
    ],
    documentDesigns: [
      {
        publicationId: "pub-paper",
        createdAt: "2026-11-08T00:00:03Z",
        manifest: { design: "paper", version: "1.0.0", theme: "event" },
      },
    ],
  });
  const defaults = { defaultTheme: "corporate" };
  const painted = (subject, options = defaults) =>
    resolveContentTheme(resolveTheme(subject, index, options).effective);
  const accent = brandProperty("illustration", "accent");
  const hero = brandProperty("diagram", "hero");
  const host = resolveTheme(
    { kind: "story", data: { template: "deck" } },
    index,
    defaults,
  );
  assert.equal(host.theme.name, "event");

  for (const kind of ["diagram", "illustration"]) {
    // Embedded: the host's, even over a theme the drawing names itself.
    const embedded = painted(
      { kind, data: { theme: "corporate" }, embedded: true },
      { ...defaults, host },
    );
    assert.equal(embedded.name, "event");
    assert.equal(embedded.light[hero], ACCENT.light);
    assert.equal(embedded.dark[accent], ACCENT.dark);
    // Standing alone beside the same host: its own.
    const own = painted(
      { kind, data: { theme: "corporate" } },
      { ...defaults, host },
    );
    assert.equal(own.name, "corporate");
    assert.equal(own.light[hero], CORPORATE_THEME.diagram.hero);
    // Standing alone and naming a theme.
    assert.equal(painted({ kind, data: { theme: "event" } }).name, "event");
    // Standing alone and naming none: the default.
    const unnamed = painted({ kind, data: {} });
    assert.equal(unnamed.name, "corporate");
    assert.equal(
      unnamed.light[accent],
      CORPORATE_THEME.illustration.accent.light,
    );
  }
  // A document's front matter names its design, whose theme is what the document embeds takes.
  const documentHost = resolveTheme(
    { kind: "document", data: { design: "paper" } },
    index,
    defaults,
  );
  assert.equal(documentHost.theme.name, "event");
  assert.equal(
    painted(
      { kind: "diagram", data: {}, embedded: true },
      { ...defaults, host: documentHost },
    ).name,
    "event",
  );
  // Without a tenant default or a theme, the base: which a content root draws as corporate.
  const none = resolveTheme({ kind: "diagram", data: {} }, index);
  assert.equal(resolveContentTheme(none.effective).name, "corporate");
});

test("a published file's theme is a closed shape: no other property, no way out of a declaration", () => {
  const good = structuredClone(resolveContentTheme(eventEffective()));
  validateResolvedContentTheme(good);
  const planted = (patch) => ({
    ...structuredClone(good),
    ...patch,
  });
  for (const bad of [
    planted({ extra: 1 }),
    planted({ name: "Not a name" }),
    planted({ light: { "--anything": "red" } }),
    planted({ light: { "background-image": "url(x)" } }),
    planted({ dark: { "--primary": "red; background: url(https://x/)" } }),
    planted({ dark: { "--primary": "url(https://x/)" } }),
    planted({ dark: { "--primary": "red}</style>" } }),
  ])
    assert.throws(
      () => validateResolvedContentTheme(bad),
      /Invalid published content theme/,
    );
  // A value is held to what the emitter writes, on every kind of property a root carries: these
  // leave no declaration, and a browser would still act on them.
  const HOSTILE = [
    'image-set("https://evil.example/x.png" 1x)',
    'src("https://evil.example/x.png")',
    "/* c",
    '"unterminated',
    "red !important",
    "red",
    "",
    "var(--x) !important",
    "rgb(1 2 3) url(x)",
    '"Inter", url(x)',
    'Inter"',
    "Inter",
  ];
  for (const name of [
    "--primary",
    "--atlas-brand-brand-accent",
    deltaProperty("diagram", "hero"),
    "--atlas-brand-fonts-display",
  ])
    for (const scheme of ["light", "dark"])
      for (const text of HOSTILE) {
        assert.throws(
          () =>
            validateResolvedContentTheme(
              planted({ [scheme]: { ...good[scheme], [name]: text } }),
            ),
          /Invalid published content theme/,
          `${scheme} ${name}: ${text}`,
        );
      }
  // What the emitter does write stays readable: both shipped themes, whole, and a chosen family.
  validateResolvedContentTheme(
    structuredClone(resolveContentTheme(CONTENT_THEME)),
  );
  validateResolvedContentTheme(
    planted({
      light: {
        ...good.light,
        "--atlas-brand-fonts-display": '"Source Sans 3"',
      },
    }),
  );
  // What is planted never reaches a root: an unreadable theme is the default.
  assert.equal(
    resolveContentTheme(planted({ light: { "--anything": "red" } })).name,
    "corporate",
  );
});

test("the following paint keeps its tokens under the default, and flow lines read no role", async () => {
  const { marketecturePaint } = await load(
    "src/nodes/marketecture/marketecture-data.ts",
  );
  const paint = marketecturePaint(null);
  // The role each themed slot reads first, so a chosen theme reaches it; a flow line reads none.
  assert.equal(
    paint["--mk-region-accent"],
    "var(--atlas-delta-diagram-hero, var(--primary))",
  );
  assert.equal(
    paint["--mk-badge"],
    "var(--atlas-delta-diagram-pill, var(--secondary))",
  );
  assert.equal(paint["--mk-chevron"], "var(--muted-foreground)");
  const unwrap = (value) =>
    /^var\(--atlas-delta-diagram-[a-z-]+, (.*)\)$/.exec(value)?.[1] ?? value;
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(paint).map(([name, value]) => [name, unwrap(value)]),
    ),
    {
      "--mk-region": "var(--card)",
      "--mk-region-muted":
        "light-dark(var(--surface-muted), color-mix(in oklab, var(--card) 85%, var(--foreground)))",
      "--mk-region-border":
        "color-mix(in oklab, var(--border) 80%, var(--foreground))",
      "--mk-region-title": "var(--foreground)",
      "--mk-region-accent": "var(--primary)",
      "--mk-tile":
        "light-dark(var(--card), color-mix(in oklab, var(--card) 92%, var(--foreground)))",
      "--mk-tile-text": "var(--card-foreground)",
      "--mk-tile-muted": "var(--muted-foreground)",
      "--mk-tile-border": "var(--border)",
      "--mk-mark": "var(--foreground)",
      "--mk-mark-ground": "transparent",
      "--mk-badge": "var(--secondary)",
      "--mk-badge-text": "var(--secondary-foreground)",
      "--mk-badge-border": "var(--border)",
      "--mk-caption": "var(--muted-foreground)",
      "--mk-chevron": "var(--muted-foreground)",
      "--mk-sheet": "var(--background)",
      "--mk-sheet-border": "var(--border)",
      "--mk-arrow": "var(--muted-foreground)",
      "--mk-label": "var(--background)",
    },
  );
  for (const name of ["--mk-arrow", "--mk-label", "--mk-chevron"])
    assert.equal(paint[name].includes("--atlas-delta-"), false, name);
});
