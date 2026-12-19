/**
 * DG-328: the document design editor and read screen draw a zone placed by `rect` where the paged
 * view puts it. A rect places the piece by its centre (`x + w/2`, `y + h/2`) at width `w`, the
 * piece keeping its own proportions (src/managed/document-export/designs/zones.ts
 * `zonePlacement`, then page-art.ts `decorationStyle`); `document-look.tsx` drew it from the
 * rect's corner with `h` as a height (DG-328 deliverable F review, NB1/NB2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
// DG-462: these tests draw a logo zone with no picture, so the lockup shows. Whether the active
// pack names logo pieces (`decorations.logo`) would change that, so the graph is pinned to a pack
// that names none, whichever pack is active (document-cover-logo.test.mjs covers pieces).
const NO_PIECES_PLUGIN = {
  name: "pack-without-logo-pieces",
  enforce: "pre",
  load: (id) =>
    id.endsWith("/server/managed/release-design-files.mjs")
      ? [
          "export const PACK_DESIGN_FILES = Object.freeze({});",
          "export const PACK_DESIGN_LOGO = Object.freeze({});",
          'export const PACK_DESIGN_PACK_ID = "no-pieces";',
        ].join("\n")
      : null,
};
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [NO_PIECES_PLUGIN],
    })
  ).module;
const Look = await load("src/design/document-look.tsx");
const Zones = await load("src/managed/document-export/designs/zones.ts");
const PageArt = await load("src/managed/document-export/designs/page-art.ts");
const Model = await load("src/design/document-design-model.ts");

const RECTS = [
  { x: 0.08, y: 0.06, w: 0.2, h: 0.05 },
  { x: 0.3, y: 0.2, w: 0.6, h: 0.5 },
  { x: -0.4, y: 0.7, w: 0.8, h: 0.9 },
  { x: 0.123457, y: 0.333333, w: 0.02, h: 0.01 },
];

/** The style of the zone `id` on the drawn page, as the browser would read it. */
function zoneStyleOf(look, page, id) {
  const html = renderToStaticMarkup(h(Look.DocumentPage, { look, page }));
  const { document } = new JSDOM(`<!doctype html><body>${html}</body>`).window;
  const zone = document.querySelector(`[data-document-zone="${id}"]`);
  assert.ok(zone, `zone ${id} is drawn`);
  return zone.style;
}

test("a rect zone's centre and width are the paged view's", () => {
  for (const rect of RECTS) {
    const placement = Zones.zonePlacement({
      content: { art: "streak-light" },
      on: "cover",
      rect,
    });
    assert.ok(placement);
    const model = Model.rectPlacement(rect);
    assert.equal(model.x, placement.x, JSON.stringify(rect));
    assert.equal(model.y, placement.y, JSON.stringify(rect));
    assert.equal(model.size, placement.size, JSON.stringify(rect));
  }
});

test("the drawn page places rect art and a rect logo by their centre", () => {
  for (const rect of RECTS) {
    const look = {
      family: "whitepaper",
      contents: true,
      zones: [
        {
          id: "cover-art",
          content: "art",
          piece: "streak-light",
          on: "cover",
          rect,
        },
        { id: "cover-logo", content: "logo", on: "cover", rect },
      ],
    };
    const placement = Zones.zonePlacement({
      content: { art: "streak-light" },
      on: "cover",
      rect,
    });
    const expected = PageArt.decorationStyle(placement);
    for (const id of ["cover-art", "cover-logo"]) {
      const style = zoneStyleOf(look, "cover", id);
      assert.equal(
        style.left,
        expected.left,
        `${id} left ${JSON.stringify(rect)}`,
      );
      assert.equal(
        style.top,
        expected.top,
        `${id} top ${JSON.stringify(rect)}`,
      );
      assert.equal(style.width, expected.width, `${id} width`);
      assert.equal(style.transform, "translate(-50%, -50%)", `${id} centred`);
      assert.equal(
        style.height,
        "",
        `${id}: the piece keeps its own proportions`,
      );
    }
  }
});

// This guards behaviour the rect fix left unchanged, so it passes with or without that fix.
test("an anchored zone still follows its anchor", () => {
  const look = {
    family: "whitepaper",
    contents: true,
    zones: [
      {
        id: "cover-art",
        content: "art",
        piece: "streak-light",
        on: "cover",
        anchor: "right-middle",
        size: 0.75,
        bleed: true,
      },
    ],
  };
  const expected = PageArt.decorationStyle({
    at: "right-middle",
    size: 0.75,
    bleed: true,
  });
  const style = zoneStyleOf(look, "cover", "cover-art");
  for (const [key, value] of Object.entries(expected))
    assert.equal(
      style.getPropertyValue(
        key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
      ),
      value,
      key,
    );
});

// ── DG-328 G: the sample page's logo is the one the document draws ──────────

const CoverLogo = await load(
  "src/managed/document-export/designs/cover-logo.tsx",
);

/** The logo zone's picture on the drawn cover. */
function logoOf(look, logos) {
  const html = renderToStaticMarkup(
    h(Look.DocumentPage, { look, page: "cover", sample: true, logos }),
  );
  const { document } = new JSDOM(`<!doctype html><body>${html}</body>`).window;
  const zone = document.querySelector('[data-document-zone="cover-logo"]');
  assert.ok(zone, "the logo zone is drawn");
  return { zone, image: zone.querySelector("img") };
}

const logoLook = (zone) => ({
  family: "whitepaper",
  contents: true,
  zones: [
    {
      id: "cover-logo",
      content: "logo",
      piece: "primary",
      on: "cover",
      ...zone,
    },
  ],
});

test("the sample page draws the logo the document draws, a rect logo exactly at its rect", () => {
  // The zone's `primary` is a role, not a piece: the picture is the resolved logo's.
  for (const rect of RECTS) {
    const { zone, image } = logoOf(logoLook({ rect }), {
      primary: "acme-mark",
    });
    assert.ok(image, "a picture, not the stand-in tile");
    assert.equal(image.getAttribute("src"), "/icons/design/acme-mark.svg");
    // The box is the rect's place (the editor's `rectPlacement`, as the document paints it),
    // and the picture fills it: no clear-space shift.
    const expected = PageArt.decorationStyle({
      at: "top-left",
      bleed: false,
      ...Model.rectPlacement(rect),
    });
    for (const [key, value] of Object.entries(expected))
      assert.equal(zone.style.getPropertyValue(key), value, key);
    assert.equal(image.style.getPropertyValue("margin-left"), "");
  }
  // An inverse zone draws the inverse logo.
  const inverse = logoOf(logoLook({ piece: "inverse", rect: RECTS[0] }), {
    primary: "acme-mark",
    inverse: "acme-mark-dark",
  });
  assert.equal(
    inverse.image.getAttribute("src"),
    "/icons/design/acme-mark-dark.svg",
  );
  // Anchored (no rect), the logo keeps the sample's clear-space shift as before; without logos
  // a role is never drawn as a piece named `primary`.
  const anchored = logoOf(logoLook({ anchor: "top-left", size: 0.2 }), {
    primary: "acme-mark",
  });
  assert.equal(anchored.image.style.getPropertyValue("margin-left"), "-13.3%");
  const html = renderToStaticMarkup(
    h(Look.DocumentPage, { look: logoLook({ rect: RECTS[0] }), page: "cover" }),
  );
  assert.doesNotMatch(html, /design\/primary\./);
});

test("the editor and the document resolve the cover logo by one rule", async () => {
  const { readFileSync } = await import("node:fs");
  // The print path's rule (zones.ts `coverLogoOf`) is `coverLogoArt`.
  const setting = (override) => ({ role: "primary", rect: null, override });
  for (const [override, theme] of [
    ["own-mark", "theme-mark"],
    [null, "theme-mark"],
    [null, null],
    [null, "../x"],
  ])
    assert.equal(
      Zones.coverLogoOf(setting(override), { primary: theme }).art,
      CoverLogo.coverLogoArt(override, theme),
    );
  assert.equal(CoverLogo.coverLogoArt("own-mark", "theme-mark"), "own-mark");
  assert.equal(CoverLogo.coverLogoArt(null, "theme-mark"), "theme-mark");
  assert.equal(CoverLogo.coverLogoArt(undefined, undefined), null);
  // The editor hands the sample page that rule's result: the draft's logo, then the theme's.
  const editor = readFileSync(
    `${root}/src/design/document-design-editor.tsx`,
    "utf8",
  );
  assert.match(
    editor,
    /primary: coverLogoArt\(values\[LOGO_KEY\], themeLogo\("primary"\)\)/,
  );
  assert.match(editor, /<DocumentPage[^>]*logos=\{logos\}/);
  assert.match(editor, /<DocumentLookPreview[^>]*logos=\{logos\}/);
  assert.match(editor, /<PagesSection[^>]*logos=\{coverLogos\}/);
});

test("a logo with no picture draws the base lockup at the print's size, not the Logo stand-in", () => {
  const PX = 100 / ((210 / 25.4) * 96);
  // Unplaced and placed, sample and bare (a card's page): the lockup, never the dashed tile.
  for (const sample of [true, false]) {
    const html = renderToStaticMarkup(
      h(Look.DocumentPage, {
        look: logoLook({ anchor: "top-left", size: 0.2 }),
        page: "cover",
        sample,
      }),
    );
    const { document } = new JSDOM(`<!doctype html><body>${html}</body>`)
      .window;
    const zone = document.querySelector('[data-document-zone="cover-logo"]');
    assert.ok(zone.querySelector('[data-slot="brand-logo"]'), "the lockup");
    assert.equal(zone.querySelector("[data-picture-fallback]"), null);
    assert.doesNotMatch(zone.textContent, /^Logo$/);
    // The print's `h-10` (40 px) as a share of the A4 page's width.
    const box = zone.querySelector("[data-document-lockup]");
    // The paper's ink, on always-white paper: neither the wrapper nor the lockup takes the
    // app theme's `text-foreground`.
    assert.ok(
      box.getAttribute("style").includes("color:var(--atlas-brand-ink)"),
    );
    const lockup = zone.querySelector('[data-slot="brand-logo"]');
    assert.match(
      lockup.getAttribute("class"),
      /text-\[color:var\(--atlas-brand-ink\)\]/,
    );
    assert.doesNotMatch(lockup.getAttribute("class"), /text-foreground/);
    assert.equal(
      box.getAttribute("style").includes(`height:${40 * PX}cqw`),
      true,
    );
  }
  // A rect logo keeps the rect's box: its height is `h` of the page's height.
  const rect = { x: 0.1, y: 0.1, w: 0.3, h: 0.05 };
  const html = renderToStaticMarkup(
    h(Look.DocumentPage, {
      look: logoLook({ rect }),
      page: "cover",
      sample: true,
    }),
  );
  assert.ok(html.includes(`height:${0.05 * (297 / 210) * 100}cqw`), html);
  assert.ok(html.includes('data-slot="brand-logo"'));
});

// ── DG-328 E2g: an unplaced lockup's zone hugs the lockup ──────────────────

test("an unplaced logo zone without a picture is as wide as its lockup, a placed one its rect", () => {
  const zones = (extra) => ({
    family: "whitepaper",
    contents: true,
    zones: [{ id: "cover-logo", content: "logo", on: "cover", ...extra }],
  });
  const html = renderToStaticMarkup(
    h(Look.DocumentPage, {
      look: zones({ anchor: "top-left" }),
      page: "cover",
    }),
  );
  assert.ok(html.includes("data-document-lockup"), "the lockup is drawn");
  const unplaced = zoneStyleOf(
    zones({ anchor: "top-left" }),
    "cover",
    "cover-logo",
  );
  assert.equal(
    unplaced.width,
    "max-content",
    "the zone takes the lockup's width",
  );
  assert.equal(
    unplaced.left,
    PageArt.decorationStyle({ at: "top-left", size: 0.2, bleed: false }).left,
  );
  const rect = { x: 0.1, y: 0.1, w: 0.3, h: 0.05 };
  const placed = zoneStyleOf(zones({ rect }), "cover", "cover-logo");
  assert.equal(
    placed.width,
    PageArt.decorationStyle(
      Zones.zonePlacement({ content: { art: "x" }, on: "cover", rect }),
    ).width,
  );
});

// DG-598 (M2, M3): the editor's sample closing page draws a dragged closing zone where it always
// did (its stored centre on the sample page, the frame the paged view maps onto the real band),
// and clips the closing art to the sample band, as the print clips it to the real one.
test("DG-598: the sample closing page keeps a dragged zone's place and clips closing art to the band", () => {
  const rect = { x: 0.45, y: 0.55, w: 0.3, h: 0.1 };
  const look = {
    family: "whitepaper",
    contents: true,
    zones: [
      {
        id: "closing-art",
        content: "art",
        piece: "streak-light",
        on: "closing",
        rect,
      },
    ],
  };
  const html = renderToStaticMarkup(
    h(Look.DocumentPage, { look, page: "closing" }),
  );
  const { document } = new JSDOM(`<!doctype html><body>${html}</body>`).window;
  const zone = document.querySelector('[data-document-zone="closing-art"]');
  assert.ok(zone, "the closing zone is drawn");
  const expected = PageArt.decorationStyle({
    at: "top-left",
    bleed: false,
    ...Model.rectPlacement(rect),
  });
  assert.equal(zone.style.left, expected.left);
  assert.equal(zone.style.top, expected.top);
  assert.equal(zone.style.width, expected.width);
  const clip = zone.closest("[data-closing-clip]");
  assert.ok(clip, "the closing art sits in the band's clip");
  assert.equal(
    clip.style.clipPath,
    `inset(${PageArt.CLOSING_SAMPLE_TOP * 100}% 0 ${Number(((20 / 297) * 100).toFixed(4))}% 0)`,
  );
  // The band's fill and text stay outside the clip.
  assert.equal(clip.querySelector("[data-closing-band]"), null);
});
