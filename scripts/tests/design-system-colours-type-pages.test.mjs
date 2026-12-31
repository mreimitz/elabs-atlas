// DG-604: the Colours and Type pages and the overview's brand parts, rendered on the server from the
// parts the server module builds (server/managed/design-system-colours-type.mjs), so the pages are
// checked against real measurements, not hand-made numbers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { contrastRatio } from "../../src/spec/colour-contrast.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";
import {
  coloursPart,
  typePart,
} from "../../server/managed/design-system-colours-type.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const coloursPage = await load("system-colours-page.tsx");
const typePage = await load("system-type-page.tsx");
const brand = await load("system-overview-brand.tsx");
const model = await load("system-colours-type-model.ts");
const systemModel = await load("design-system-model.ts");
const kinds = await server.ssrLoadModule("/src/managed/asset-kinds.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const HASH = (digit) => `sha256:${digit.repeat(64)}`;
const base = mergeThemeLayers([]);
const corporate = mergeThemeLayers([
  {
    origin: "theme",
    layer: {
      brand: {
        surface: { light: "#ffffff", dark: "#1b2028" },
        "surface-alt": { light: "#f2f3f5", dark: "#232a33" },
        "surface-dark": { light: "#272e38", dark: "#11151a" },
        ink: { light: "#3d434b", dark: "#d9dde2" },
        "ink-strong": { light: "#1f2328", dark: "#f2f3f5" },
        "ink-inverse": "#ffffff",
        muted: { light: "#5f646a", dark: "#a3a9b1" },
        accent: { light: "#4f5a00", dark: "#b9cc4f" },
        "accent-2": "#1e6fa8",
        highlight: "#d0e268",
      },
      fonts: { display: "Source Sans 3", body: "Source Sans 3" },
      typefaces: {
        "Source Sans 3": {
          licence: "Open licence",
          files: [
            { file: HASH("a"), weight: 400, style: "normal" },
            { file: HASH("b"), weight: 600, style: "normal" },
          ],
        },
      },
    },
  },
]);
const usage = {
  total: 12,
  byKind: [
    { kind: "story", count: 5 },
    { kind: "document", count: 4 },
    { kind: "diagram", count: 3 },
  ],
};
const colours = coloursPart({
  effective: corporate,
  baseEffective: base,
  usage,
});
const type = typePart({
  effective: corporate,
  slides: {
    scale: { title: 44, subtitle: 24, body: 16 },
    fonts: { weights: { bold: 600, regular: 400 } },
  },
});

const html = (element) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, element));
const dom = (element) => new JSDOM(html(element)).window.document;

test("Colours page: roles grouped, light and dark side by side, HEX with a copy button each", () => {
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours,
    }),
  );
  const groups = [...doc.querySelectorAll("[data-colour-group]")].map((g) =>
    g.getAttribute("data-colour-group"),
  );
  assert.deepEqual(groups.slice(0, 3), ["surfaces", "text", "accents"]);
  const surface = doc.querySelector('[data-colour-role="brand.surface"]');
  assert.match(surface.textContent, /Pages and slide backgrounds/);
  const values = [...surface.querySelectorAll("[data-colour-value]")].map(
    (v) => v.textContent,
  );
  assert.deepEqual(values, ["#FFFFFF", "#1B2028"]);
  const copy = surface.querySelector('button[data-copy-value="#FFFFFF"]');
  assert.ok(copy, "a copy action for each value");
  assert.equal(copy.getAttribute("aria-label"), "Copy #FFFFFF");
  assert.equal(copy.textContent.trim(), "", "a bare icon button");
  assert.match(surface.textContent, /Background/, "a ground has no ratio");
  assert.equal(doc.body.textContent.includes("Overridden"), false);
  // The page's one accent is Edit in the bar (DG-604); the page itself draws none.
  assert.equal(doc.querySelectorAll(".bg-primary").length, 0);
});

test("Colours page: only a ground reads Background; another unmeasured role reads Not measured", () => {
  // A role the server could not pair with a ground is not a background: before the fix every
  // row without a contrast read "Background" (review of DG-604).
  const unpaired = structuredClone(colours);
  for (const family of unpaired.families)
    for (const group of family.groups)
      for (const row of group.rows)
        if (row.role === "brand.ink") {
          row.contrast = null;
          row.drawnOn = null;
        }
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours: unpaired,
    }),
  );
  const ink = doc.querySelector('[data-colour-role="brand.ink"]');
  assert.match(ink.textContent, /Not measured/);
  assert.doesNotMatch(ink.textContent, /Background/);
  const surface = doc.querySelector('[data-colour-role="brand.surface"]');
  assert.match(
    surface.textContent,
    /Background/,
    "a ground still reads Background",
  );
});

test("Colours page: OKLCH on request shows the server's OKLCH values", () => {
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours,
      defaultFormat: "oklch",
    }),
  );
  const ink = doc.querySelector('[data-colour-role="brand.ink"]');
  const row = colours.families[0].groups
    .flatMap((g) => g.rows)
    .find((r) => r.role === "brand.ink");
  assert.equal(
    ink.querySelector('[data-colour-value="light"]').textContent,
    row.light.oklch,
  );
});

test("Colours page: the chip shows the server's measure, the worse mode, and fails visibly", () => {
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours,
    }),
  );
  const ink = doc.querySelector(
    '[data-colour-role="brand.ink"] [data-contrast]',
  );
  assert.equal(ink.getAttribute("data-contrast"), "pass");
  const row = colours.families[0].groups
    .flatMap((g) => g.rows)
    .find((r) => r.role === "brand.ink");
  const worse = Math.min(row.contrast.light.ratio, row.contrast.dark.ratio);
  assert.match(
    ink.textContent,
    new RegExp(`${(Math.round(worse * 10) / 10).toFixed(1)}:1 AAA`),
  );
  const pale = coloursPart({
    effective: mergeThemeLayers([
      {
        origin: "t",
        layer: { brand: { surface: "#ffffff", muted: "#eeeeee" } },
      },
    ]),
    baseEffective: base,
  });
  const failing = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "s",
      systemLabel: "Pale",
      colours: pale,
    }),
  ).querySelector('[data-colour-role="brand.muted"] [data-contrast]');
  assert.equal(failing.getAttribute("data-contrast"), "fail");
  assert.match(failing.textContent, /needs 4\.5:1/);
});

test("Colours page: a large-text pair at about 5:1 reads AAA, the server's level", () => {
  const part = coloursPart({
    effective: mergeThemeLayers([
      {
        origin: "t",
        layer: {
          brand: { surface: "#ffffff" },
          document: { "heading-2": "#6e6e6e" },
        },
      },
    ]),
    baseEffective: base,
  });
  const row = part.families
    .flatMap((f) => f.groups.flatMap((g) => g.rows))
    .find((r) => r.role === "document.heading-2");
  assert.equal(row.contrast.kind, "large");
  assert.ok(
    row.contrast.light.ratio > 4.5 && row.contrast.light.ratio < 7,
    `about 5:1, got ${row.contrast.light.ratio}`,
  );
  assert.equal(row.contrast.level, "AAA");
  const chip = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "s",
      systemLabel: "Large",
      colours: {
        ...part,
        families: part.families.filter((f) => f.id === "document"),
      },
    }),
  ).querySelector('[data-colour-role="document.heading-2"] [data-contrast]');
  assert.equal(chip.getAttribute("data-contrast"), "pass");
  assert.match(
    chip.textContent,
    new RegExp(`^${model.ratioText(row.contrast.light.ratio)} AAA`),
  );
});

test("Colours page: used by links to usage; the pairs matrix has a cell per ink and ground", () => {
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours,
    }),
  );
  const used = doc.querySelector('[data-used-by="brand.surface"]');
  assert.equal(used.getAttribute("href"), "#m/design/sys-1/usage");
  assert.equal(used.textContent, "everywhere");
  const cells = doc.querySelectorAll("[data-contrast-matrix] [data-pair]");
  assert.equal(cells.length, colours.pairs.cells.length);
  const pale = doc.querySelector(
    '[data-pair="brand.highlight on brand.surface"]',
  );
  assert.equal(pale.getAttribute("data-passes"), "no");
});

test("DG-619: a failing pair's ratio is itself readable on the card, in both schemes", async () => {
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours,
    }),
  );
  const ratio = doc.querySelector(
    '[data-pair][data-passes="no"] .tabular-nums',
  );
  const token = [...ratio.classList]
    .find((name) => name.startsWith("text-destructive"))
    ?.slice("text-".length);
  assert.ok(token, ratio.className);
  const pack = loadOrganizationPack({ root });
  const { schemes } = JSON.parse(
    await readFile(join(pack.directory, pack.manifest.theme.tokens), "utf8"),
  );
  for (const scheme of ["light", "dark"]) {
    const { tokens } = schemes[scheme];
    const measured = contrastRatio(tokens[`--${token}`], tokens["--card"]);
    assert.ok(measured >= 4.5, `${scheme}: ${token} on card is ${measured}`);
  }
});

test("Colours page: where colours come from names what differs from the base system", () => {
  const doc = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-1",
      systemLabel: "Corporate",
      colours,
    }),
  );
  const note = doc.querySelector("[data-base-note]").textContent;
  assert.match(
    note,
    new RegExp(
      `Corporate starts from Base and changes ${colours.base.changed} of ${colours.base.total} colours\\.`,
    ),
  );
  assert.match(note, /Unchanged: .*Link/);
  const self = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "base",
      systemLabel: "Base",
      colours: coloursPart({ effective: base, baseEffective: null }),
    }),
  ).querySelector("[data-base-note]").textContent;
  assert.match(self, /Base ships with Atlas/);
  // A base label that also appears elsewhere in the sentence links once, in its own place.
  const echo = dom(
    createElement(coloursPage.SystemColoursPage, {
      systemId: "sys-2",
      systemLabel: "Base Plus",
      colours: { ...colours, base: { ...colours.base, label: "Base" } },
    }),
  ).querySelector("[data-base-note]");
  const link = echo.querySelector("a");
  assert.equal(link.textContent, "Base");
  assert.equal(echo.querySelectorAll("a").length, 1);
  assert.match(
    echo.textContent,
    new RegExp(
      `Base Plus starts from Base and changes ${colours.base.changed} of ${colours.base.total} colours\\.`,
    ),
  );
  assert.deepEqual(
    [
      link.previousSibling?.textContent,
      link.nextSibling?.textContent.startsWith(" and changes"),
    ],
    ["Base Plus starts from ", true],
  );
});

test("Type page: specimens with weights, licence and a download; the scale per surface", () => {
  let downloaded = null;
  const doc = dom(
    createElement(typePage.SystemTypePage, {
      type,
      onDownload: (family) => (downloaded = family),
    }),
  );
  const heading = doc.querySelector('[data-type-family="heading"]');
  assert.match(heading.textContent, /Source Sans 3/);
  assert.equal(
    heading.querySelector("[data-type-weights]").textContent,
    "Regular 400 · SemiBold 600",
  );
  assert.match(
    heading.querySelector("[data-type-licence]").textContent,
    /Open licence, embedded in exports/,
  );
  const download = heading.querySelector("[data-type-download]");
  assert.equal(download.getAttribute("aria-label"), "Download Source Sans 3");
  assert.equal(downloaded, null);
  const steps = [...doc.querySelectorAll("[data-type-step]")];
  assert.equal(steps.length, type.scale.length);
  const surfaces = new Set(steps.map((s) => s.lastElementChild.textContent));
  assert.deepEqual([...surfaces].sort(), ["Diagrams", "Documents", "Slides"]);
  const title = doc.querySelector('[data-type-step="slide-title"]');
  assert.match(title.textContent, /Slide title/);
  assert.match(title.textContent, /44\/51 · 600/);
  const system = dom(
    createElement(typePage.SystemTypePage, {
      type: typePart({ effective: base }),
    }),
  );
  assert.equal(system.querySelector("[data-type-download]"), null);
  assert.match(
    system.querySelector("[data-type-licence]").textContent,
    /System font/,
  );
});

test("overview hero: drawn in the system's own colours, owners with avatars, version and usage", () => {
  const props = {
    label: "Corporate",
    description: "The look for customer decks.",
    owners: [
      { id: "u1", name: "Ada Kim" },
      { id: "u2", name: "Lee Berg" },
    ],
    ownersLabel: "2 owners",
    published: "Version 1.4 · 17 Dec",
    usage: "Used by 12 assets",
    colours,
  };
  const hero = dom(createElement(brand.SystemHero, props)).querySelector(
    "[data-system-hero]",
  );
  assert.ok(hero.hasAttribute("data-hero-brand"));
  const title = hero.querySelector("h1");
  assert.equal(title.textContent, "Corporate");
  assert.ok(
    title.classList.contains("text-current"),
    "the title takes the hero's ink",
  );
  assert.equal(
    title.classList.contains("text-foreground"),
    false,
    "never the app's near-black ink on the brand ground",
  );
  assert.match(hero.getAttribute("style"), /background-color:\s*#272e38/i);
  assert.match(hero.getAttribute("style"), /color:\s*#ffffff/i);
  assert.match(hero.textContent, /The look for customer decks\./);
  assert.match(hero.textContent, /2 owners/);
  assert.match(hero.textContent, /Version 1\.4 · 17 Dec/);
  // A state is shown once: "Published" is the bar's chip, never a word or badge in the hero.
  assert.doesNotMatch(hero.textContent, /Published/);
  assert.equal(hero.querySelector('[data-slot="badge"]'), null);
  assert.match(hero.textContent, /Used by 12 assets/);
  assert.ok(hero.querySelector("[data-system-owners]"), "owners with avatars");
  const rowOf = (part, role) =>
    part.families
      .flatMap((f) => f.groups.flatMap((g) => g.rows))
      .find((r) => r.role === role);
  // Reason one: both colours have a hex, but the ink fails on the ground. (Base's own dark
  // ground passes since DG-618, so a pale ground under white ink stands in for it.)
  const paleColours = coloursPart({
    effective: mergeThemeLayers([
      {
        origin: "t",
        layer: {
          brand: { "surface-dark": "#eeeeee", "ink-inverse": "#ffffff" },
        },
      },
    ]),
    baseEffective: base,
  });
  const paleGround = rowOf(paleColours, "brand.surface-dark");
  const paleInk = rowOf(paleColours, "brand.ink-inverse");
  assert.ok(paleGround.light.hex && paleInk.light.hex, "both have a hex");
  assert.equal(paleInk.contrast.on, "brand.surface-dark");
  assert.equal(paleInk.contrast.light.passes, false, "the ink fails");
  const failing = dom(
    createElement(brand.SystemHero, { ...props, colours: paleColours }),
  ).querySelector("[data-system-hero]");
  assert.equal(
    failing.hasAttribute("data-hero-brand"),
    false,
    "an ink that fails on its ground falls back to the app's surface",
  );
  // Reason two: the ink passes wherever it is measured, but the ground has no hex.
  const mixed = coloursPart({
    effective: mergeThemeLayers([
      {
        origin: "t",
        layer: {
          brand: {
            "surface-dark": "color-mix(in srgb, #000000 80%, #ffffff)",
            "ink-inverse": "#ffffff",
          },
        },
      },
    ]),
    baseEffective: base,
  });
  assert.equal(rowOf(mixed, "brand.surface-dark").light.hex, null);
  assert.ok(rowOf(mixed, "brand.ink-inverse").light.hex);
  assert.equal(model.heroColours(mixed), null);
  const unmeasured = dom(
    createElement(brand.SystemHero, { ...props, colours: mixed }),
  ).querySelector("[data-system-hero]");
  assert.equal(
    unmeasured.hasAttribute("data-hero-brand"),
    false,
    "a ground without a hex falls back to the app's surface",
  );
  // The Colours page leaves a colour without a hex unset, never the raw color-mix text.
  const style =
    dom(
      createElement(coloursPage.SystemColoursPage, {
        systemId: "s",
        systemLabel: "Mixed",
        colours: mixed,
      }),
    )
      .querySelector('[data-surface="system-colours"]')
      .getAttribute("style") ?? "";
  assert.equal(style.includes("--system-colour-brand-surface-dark"), false);
  assert.equal(style.includes("color-mix"), false);
  assert.match(style, /--system-colour-brand-ink-inverse:\s*#ffffff/i);
});

test("overview Type block: heading and body families, a sample and a link to the Type page", () => {
  const block = dom(
    createElement(brand.SystemTypeBlock, {
      type,
      href: "#m/design/sys-1/type",
    }),
  );
  assert.match(
    block.querySelector('[data-type-sample="heading"]').getAttribute("style"),
    /Source Sans 3/,
  );
  assert.ok(block.querySelector('[data-type-sample="body"]'));
  assert.equal(
    block.querySelector("a").getAttribute("href"),
    "#m/design/sys-1/type",
  );
  assert.match(
    block.body.textContent,
    /Headings and text · Source Sans 3 600 \/ 400/,
  );
});

test("navigation icons: one per local navigation entry", () => {
  for (const item of systemModel.LOCAL_NAVIGATION) {
    assert.ok(brand.SYSTEM_PAGE_ICONS[item.id], item.id);
    const svg = dom(createElement(brand.SystemPageIcon, { page: item.id }));
    assert.ok(svg.querySelector(`[data-system-page-icon="${item.id}"]`));
  }
  assert.equal(
    Object.keys(brand.SYSTEM_PAGE_ICONS).length,
    systemModel.LOCAL_NAVIGATION.length,
  );
  // Slides, documents and diagrams take the app's own kind icons, so a kind looks the same.
  assert.equal(brand.SYSTEM_PAGE_ICONS.slides, kinds.kindIcon("story"));
  assert.equal(brand.SYSTEM_PAGE_ICONS.documents, kinds.kindIcon("doc"));
  assert.equal(brand.SYSTEM_PAGE_ICONS.diagrams, kinds.kindIcon("diagram"));
});

test("model words", () => {
  assert.equal(model.ratioText(10.04), "10.0:1");
  assert.equal(model.ratioText(null), "–");
  assert.equal(model.usedByText({ count: 1, everywhere: false }), "1 asset");
  assert.equal(model.usedByText({ count: 61, everywhere: false }), "61 assets");
  assert.equal(
    model.weightsText([
      { weight: 400, name: "Regular", style: "normal" },
      { weight: 400, name: "Regular", style: "italic" },
      { weight: 500, name: "Medium", style: "normal" },
    ]),
    "Regular 400 · Italic · Medium 500",
  );
  assert.equal(
    model.stepMetrics({ size: 34, leading: 37, unit: "pt", weight: 700 }),
    "34/37 pt · 700",
  );
  assert.deepEqual(model.baseNote("X", null), null);
  assert.deepEqual(
    model.baseNote("X", {
      id: "base",
      label: "Base",
      changed: 0,
      total: 16,
      unchanged: [],
    }),
    {
      before: "X starts from ",
      base: "Base",
      after: " and changes none of its 16 colours.",
      unchanged: null,
    },
  );
});

test("the client guard takes a font download only from the server's own font route", async () => {
  // Review of DG-604: a download link is used as an href, so a length check alone would let any
  // address through. Only `/api/v1/theme-fonts?font=sha256:…` passes.
  const guards = await server.ssrLoadModule("/src/managed/guards.ts");
  const withDownloads = type.families.find((f) => f.downloads.length > 0);
  assert.ok(withDownloads, "the fixture's corporate type has a font file");
  assert.deepEqual(guards.parseTypePart(type, "type"), type);
  for (const url of [
    "https://example.com/font.woff2",
    "javascript:alert(1)",
    `/api/v1/theme-fonts?font=${HASH("a")}&x=1`,
    `/api/v1/theme-fonts?font=${HASH("A")}`,
  ]) {
    const changed = structuredClone(type);
    changed.families.find((f) => f.downloads.length > 0).downloads[0].url = url;
    assert.throws(() => guards.parseTypePart(changed, "type"), Error, url);
  }
});
