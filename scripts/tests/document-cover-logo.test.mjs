/**
 * DG-328 G: documents follow the published document design's logo and its logo zone.
 *
 * - The picture: the design's own logo (`overrides.logos.primary`) wins over the theme's
 *   `logos.primary`, which wins over the base lockup; a theme draft's logo is never read.
 * - The place: a logo zone's `rect` places the cover logo in the frame the document design
 *   editor and the art zones use: shares of the whole page box, the logo's centre at the rect's
 *   centre at the rect's width, painted on the page box (never clipped by the cover's content
 *   box). Without a rect the cover's markup is exactly what it was before this deliverable.
 * - The print path passes the logo to both covers, so the paged view and the PDF draw it.
 *
 * The print path itself (`print-document.tsx`, `print-view.tsx`) lays out in a browser: the walk
 * step `whitepaperWalk` reaches the cover.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { stringify } from "yaml";
import {
  SHIPPED_DOCUMENT_DESIGNS,
  WHITEPAPER_DOCUMENT_DESIGN,
} from "../../src/themes/corporate/document-designs.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// DG-462: what the tests below compare the cover with is the active pack's own, not a literal:
// the organization's name (`aria-label`, `alt`) is `M.organizationName`, and the pack's logo
// pieces are pinned in the two graphs: `M` has none and `P` names two, whichever pack is active.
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

const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-cover-logo-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [NO_PIECES_PLUGIN],
    },
  )
).module;
const ORGANIZATION = M.organizationName;
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The same module graph under an organization pack that names logo pieces for light and dark
 * grounds (`decorations.logo`), as a pack with its own logo does; the repository's test pack
 * names none (`M` is pinned to that), so `designLogoSrc` is null under `M`.
 */
const PACK_LIGHT = "/icons/design/acme-logo.svg";
const PACK_DARK = "/icons/design/acme-logo-dark.svg";
const P = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-cover-logo-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "pack-with-logo-pieces",
          enforce: "pre",
          load: (id) =>
            id.endsWith("/server/managed/release-design-files.mjs")
              ? [
                  'export const PACK_DESIGN_FILES = Object.freeze({ "acme-logo": "svg", "acme-logo-dark": "svg" });',
                  'export const PACK_DESIGN_LOGO = Object.freeze({ light: "acme-logo", dark: "acme-logo-dark" });',
                  'export const PACK_DESIGN_PACK_ID = "acme";',
                ].join("\n")
              : null,
        },
      ],
    },
  )
).module;

const clone = (value) => JSON.parse(JSON.stringify(value));
const fields = () =>
  M.coverFields({
    frontMatter: { title: "Logo", type: "Whitepaper" },
    name: "Logo",
    exportDate: new Date("2026-11-19T12:00:00Z"),
    timeZone: "UTC",
  });
const cover = (logo) =>
  renderToStaticMarkup(
    h(M.WhitepaperCover, { fields: fields(), ...(logo ? { logo } : {}) }),
  );
/** The shipped base's lockup, as the cover drew it before DG-328 G (`<CoverLogo />`). */
const LOCKUP = renderToStaticMarkup(h(M.BrandLogo, { className: "h-10" }));

/** The whitepaper with a logo override and/or a logo zone rect. */
function whitepaper({ override, rect, theme } = {}) {
  const manifest = clone(WHITEPAPER_DOCUMENT_DESIGN);
  if (override) manifest.overrides = { logos: { primary: override } };
  if (rect) {
    delete manifest.zones["cover-logo"].anchor;
    manifest.zones["cover-logo"].rect = rect;
  }
  if (theme) manifest.theme = theme;
  return manifest;
}

const FOLDER = "11111111-1111-4111-8111-111111111111";
const THEMES = "22222222-2222-4222-8222-222222222222";

/**
 * A client with the Design area's Themes and Document designs sections: each entry `{ id, kind,
 * publications: [{ id, manifest, createdAt }], draft }`, the last publication the current one.
 * Every call is logged; `getDocument` (a draft read) throws if it is ever called.
 */
function fakeClient(entries, { defaults = null } = {}) {
  const calls = [];
  const publication = (entry, one) => ({
    id: one.id,
    documentId: entry.id,
    number: entry.publications.indexOf(one) + 1,
    createdAt: one.createdAt,
    kind: entry.kind,
  });
  const snapshotOf = (one) => ({ root: { yaml: stringify(one.manifest) } });
  return {
    calls,
    getDocument: async () => {
      calls.push("getDocument");
      throw new Error("the cover logo must never read a draft");
    },
    getDesignArea: async () => {
      calls.push("getDesignArea");
      return {
        value: {
          defaults: defaults ?? undefined,
          children: {
            items: [
              { id: THEMES, slot: "design-themes" },
              { id: FOLDER, slot: "design-documents" },
            ],
            nextCursor: null,
          },
        },
      };
    },
    listLibrary: async ({ folderId }) => {
      calls.push(`listLibrary:${folderId}`);
      const kind = folderId === THEMES ? "theme" : "document-design";
      return {
        items: entries
          .filter((entry) => entry.kind === kind)
          .map((entry) => ({ id: entry.id, kind })),
        nextCursor: null,
      };
    },
    getPublishedDocument: async (id) => {
      calls.push(`getPublishedDocument:${id}`);
      const entry = entries.find((one) => one.id === id);
      const current = entry.publications.at(-1);
      return {
        document: { id },
        publication: publication(entry, current),
        snapshot: snapshotOf(current),
      };
    },
    listPublications: async (id) => {
      calls.push(`listPublications:${id}`);
      const entry = entries.find((one) => one.id === id);
      return {
        items: entry.publications.map((one) => publication(entry, one)),
        nextCursor: null,
      };
    },
    getPublicationSnapshot: async (id) => {
      calls.push(`getPublicationSnapshot:${id}`);
      for (const entry of entries)
        for (const one of entry.publications)
          if (one.id === id)
            return {
              publication: publication(entry, one),
              snapshot: snapshotOf(one),
            };
      throw new Error(`no publication ${id}`);
    },
  };
}

const designEntry = (manifest) => ({
  id: "doc-whitepaper",
  kind: "document-design",
  publications: [
    { id: "pub-wp-1", manifest, createdAt: "2026-11-19T00:00:00Z" },
  ],
});
const themeEntry = (id, manifests, draft = null) => ({
  id,
  kind: "theme",
  publications: manifests.map((manifest, index) => ({
    id: `${id}-pub-${index + 1}`,
    manifest,
    createdAt: `2026-11-1${index}T00:00:00Z`,
  })),
  draft,
});
const corporate = (version, logos) => ({
  theme: WHITEPAPER_DOCUMENT_DESIGN.theme,
  version,
  ...(logos ? { logos } : {}),
});

/** The published whitepaper's cover logo, read as the print path reads it. */
async function drawnLogo(entries, options) {
  const client = fakeClient(entries, options);
  const design = await M.loadPublishedDocumentDesign(client, "whitepaper");
  return { logo: await M.loadDocumentCoverMark(client, design), client };
}

// ── The picture ─────────────────────────────────────────────────────────────

test("picture: the design's own logo wins over the theme's logo", async () => {
  // Pure: the override first, whatever the theme says.
  const setting = M.coverLogoSetting(whitepaper({ override: "acme-wordmark" }));
  assert.deepEqual(setting, {
    role: "primary",
    rect: null,
    override: "acme-wordmark",
  });
  assert.deepEqual(M.coverLogoOf(setting, { primary: "theme-mark" }), {
    art: "acme-wordmark",
    rect: null,
  });

  // Through the publication reads: the theme carries a logo, the design overrides it.
  const { logo, client } = await drawnLogo([
    designEntry(whitepaper({ override: "acme-wordmark" })),
    themeEntry("theme-corporate", [
      corporate("1.0.0", { primary: "theme-mark" }),
    ]),
  ]);
  assert.deepEqual(logo, { art: "acme-wordmark", rect: null });
  // The design's own logo needs no theme read.
  assert.equal(client.calls.includes(`listLibrary:${THEMES}`), false);
  assert.equal(client.calls.includes("getDocument"), false);

  // What the cover draws: the override's picture, not the theme's, not the lockup.
  const markup = cover(logo);
  assert.match(
    markup,
    /<img data-slot="document-print-logo" data-logo="acme-wordmark" src="\/icons\/design\/acme-wordmark\.svg"/,
  );
  assert.doesNotMatch(markup, /theme-mark/);
  assert.equal(markup.includes(LOCKUP), false);
});

test("picture: the theme's logo wins over the base lockup; a theme without one keeps the lockup", async () => {
  const { logo, client } = await drawnLogo([
    designEntry(whitepaper()),
    themeEntry("theme-corporate", [
      corporate("1.0.0", { primary: "theme-mark" }),
    ]),
  ]);
  assert.deepEqual(logo, { art: "theme-mark", rect: null });
  assert.equal(client.calls.includes("getDocument"), false);
  const markup = cover(logo);
  assert.match(
    markup,
    /<img data-slot="document-print-logo" data-logo="theme-mark" src="\/icons\/design\/theme-mark\.svg"/,
  );
  assert.equal(markup.includes(LOCKUP), false);

  // A theme draft's logo is not read: only the published theme counts.
  const published = await drawnLogo([
    designEntry(whitepaper()),
    themeEntry("theme-corporate", [corporate("1.0.0")], {
      manifest: corporate("1.1.0", { primary: "draft-mark" }),
    }),
  ]);
  assert.deepEqual(published.logo, { art: null, rect: null });
  assert.ok(cover(published.logo).includes(LOCKUP));

  // A pinned theme version that is not the current one: that version's logo.
  const pinned = whitepaper();
  pinned["theme-version"] = "1.0.0";
  const old = await drawnLogo([
    designEntry(pinned),
    themeEntry("theme-corporate", [
      corporate("1.0.0", { primary: "old-mark" }),
      corporate("1.1.0", { primary: "new-mark" }),
    ]),
  ]);
  assert.equal(old.logo.art, "old-mark");

  // A design naming no theme takes the tenant's default theme's logo.
  const unnamed = whitepaper();
  delete unnamed.theme;
  const fallback = await drawnLogo(
    [
      designEntry(unnamed),
      themeEntry("theme-acme", [
        { theme: "acme", version: "2.0.0", logos: { primary: "acme-mark" } },
      ]),
    ],
    {
      defaults: {
        theme: "theme-acme",
        "story-template": null,
        "document-design": null,
      },
    },
  );
  assert.equal(fallback.logo.art, "acme-mark");

  // Pure: no theme logo (null, or the theme could not be read) is the lockup.
  const setting = M.coverLogoSetting(whitepaper());
  assert.deepEqual(
    M.coverLogoOf(setting, { primary: null }),
    M.DEFAULT_COVER_LOGO,
  );
  assert.deepEqual(M.coverLogoOf(setting, null), M.DEFAULT_COVER_LOGO);
  // No published design at all: the lockup in place.
  assert.deepEqual(
    await M.loadDocumentCoverMark(fakeClient([]), null),
    M.DEFAULT_COVER_LOGO,
  );
  // A logo that is not an artwork slug draws the lockup.
  assert.ok(
    renderToStaticMarkup(h(M.CoverLogo, { logo: "../x" })).includes(LOCKUP),
  );
});

// ── The place ───────────────────────────────────────────────────────────────

/**
 * Where the document design editor draws a rect zone on its sample page
 * (src/design/document-look.tsx `zoneStyle`, the logo zone included): `decorationStyle` of the
 * editor's own `rectPlacement` (src/design/document-design-model.ts), so a change on the
 * editor's side fails here.
 */
const editorFrame = (rect) =>
  M.decorationStyle({
    at: "top-left",
    bleed: false,
    ...M.rectPlacement(rect),
  });

/**
 * The whitepaper cover head's first child: the logo's placeholder, its page-art marker and the
 * base lockup it holds hidden for a picture that does not load (review 2026-11-20, G1).
 */
const HEAD =
  /<div data-slot="document-print-cover-head">(<span data-slot="document-print-logo-place"[^>]*>)(<span data-slot="atlas-decoration"[^>]*><\/span>)(<span data-logo-fallback="" hidden="">[\s\S]*?<\/span>)<\/span><span data-slot="document-print-type">/;

/**
 * The cover laid out on a Paged.js page and painted by the page handler (`paintPageArt`), as the
 * paged view and the PDF do: the cover sits in the page's content area, inside the page box.
 */
function paintedCover(markup, module = M, sources = undefined) {
  const { window } = new JSDOM("<!doctype html><body></body>");
  const { document } = window;
  document.body.innerHTML = `<div class="pagedjs_page"><div class="pagedjs_pagebox"><div class="pagedjs_area"><div class="pagedjs_page_content"><div data-slot="document-print" data-design="whitepaper">${markup}</div></div></div></div></div>`;
  const page = document.querySelector(".pagedjs_page");
  module.paintPageArt(page, [], sources);
  page.fail = (image) => image.dispatchEvent(new window.Event("error"));
  return page;
}

test("place: a logo zone's rect paints the logo on the page box, exactly where the editor draws it", async () => {
  // 20% wide, 5% high, its top-left at 60% across and 5% down: centre 70% across, 7.5% down.
  const rect = { x: 0.6, y: 0.05, w: 0.2, h: 0.05 };
  const { logo } = await drawnLogo([
    designEntry(whitepaper({ rect })),
    themeEntry("theme-corporate", [
      corporate("1.0.0", { primary: "theme-mark" }),
    ]),
  ]);
  assert.deepEqual(logo, { art: "theme-mark", rect });
  // On the cover: a page-art marker where the logo stood, in a placeholder of the family's logo
  // height (h-10) at no width, so the head keeps its height and the title its place (review
  // 2026-11-19, measured in Chromium: without it the head fell from 10.6 to 3.4 mm). The
  // placeholder names the organization, as the logo did.
  const markup = cover(logo);
  const [, place, marker, hidden] = markup.match(HEAD) ?? [];
  assert.equal(
    place,
    `<span data-slot="document-print-logo-place" role="img" aria-label="${ORGANIZATION}" class="block shrink-0 h-10">`,
    markup,
  );
  assert.equal(
    marker,
    '<span data-slot="atlas-decoration" data-src="design/theme-mark" data-at="top-left" data-size="0.2" data-bleed="false" data-x="0.7" data-y="0.075" data-logo="theme-mark" aria-hidden="true"></span>',
  );
  // The hidden stand-in is the family's lockup at the family's height, byte for byte.
  assert.equal(
    hidden,
    `<span data-logo-fallback="" hidden="">${LOCKUP}</span>`,
  );
  assert.match(markup, /<\/span><span data-slot="document-print-type">/);

  for (const placed of [
    rect,
    // Partly off the page's top-left corner, in the margins: still drawn there, not clipped.
    { x: -0.1, y: -0.02, w: 0.3, h: 0.06 },
  ]) {
    const page = paintedCover(cover({ art: "theme-mark", rect: placed }));
    // The cover's own art (the family's rules) is painted too; the logo is the one picture
    // painted without a rule.
    const painted = page.querySelectorAll(
      "img.atlas-page-art:not([data-rule])",
    );
    assert.equal(painted.length, 1);
    const [image] = painted;
    // On the whole page box, not inside the cover's clipped content box.
    assert.equal(image.parentElement.className, "pagedjs_pagebox");
    assert.equal(image.closest('[data-slot="document-print-cover"]'), null);
    assert.equal(image.getAttribute("src"), "/icons/design/theme-mark.svg");
    // The editor's frame, property by property.
    const frame = editorFrame(placed);
    for (const [name, value] of Object.entries(frame))
      assert.equal(image.style.getPropertyValue(name), value, name);
    assert.equal(image.style.getPropertyValue("right"), "");
    assert.equal(image.style.getPropertyValue("bottom"), "");
  }
  assert.deepEqual(editorFrame(rect), {
    left: "70%",
    top: "7.5%",
    width: "20%",
    transform: "translate(-50%, -50%)",
  });
  // The plain cover places it the same way, its head row held at the logo's height too.
  assert.match(
    renderToStaticMarkup(
      h(M.PrintCover, { fields: fields(), logo: { art: "theme-mark", rect } }),
    ),
    new RegExp(
      `<span data-slot="document-print-logo-place" role="img" aria-label="${escapeRegExp(ORGANIZATION)}" class="block shrink-0 h-10"><span data-slot="atlas-decoration" data-src="design/theme-mark" data-at="top-left" data-size="0\\.2" data-bleed="false" data-x="0\\.7" data-y="0\\.075"`,
    ),
  );
});

test("role: an inverse logo zone shows the inverse logo, the design's own before the theme's", async () => {
  const rect = { x: 0.1, y: 0.1, w: 0.2, h: 0.05 };
  const inverse = (manifest) => {
    manifest.zones["cover-logo"].content = { logo: "inverse" };
    return manifest;
  };
  const theme = themeEntry("theme-corporate", [
    corporate("1.0.0", { primary: "theme-mark", inverse: "theme-mark-dark" }),
  ]);
  const { logo } = await drawnLogo([
    designEntry(inverse(whitepaper({ rect }))),
    theme,
  ]);
  assert.deepEqual(logo, { art: "theme-mark-dark", rect, inverse: true });
  const own = inverse(whitepaper({ rect }));
  own.overrides = { logos: { inverse: "own-dark" } };
  assert.deepEqual((await drawnLogo([designEntry(own), theme])).logo, {
    art: "own-dark",
    rect,
    inverse: true,
  });
  // The cover paints the inverse picture; the primary role is unchanged.
  assert.match(cover(logo), /data-src="design\/theme-mark-dark"/);
  assert.deepEqual(
    (await drawnLogo([designEntry(whitepaper({ rect })), theme])).logo,
    { art: "theme-mark", rect },
  );
});

test("picture: an artwork logo whose file does not load draws the lockup", async () => {
  const { window } = new JSDOM("<!doctype html><body></body>");
  const names = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"];
  const saved = Object.fromEntries(
    names.map((name) => [name, globalThis[name]]),
  );
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const host = window.document.createElement("div");
    window.document.body.append(host);
    const reactRoot = createRoot(host);
    act(() => reactRoot.render(h(M.CoverLogo, { logo: "theme-mark" })));
    const image = host.querySelector('img[data-slot="document-print-logo"]');
    assert.ok(image, host.innerHTML);
    act(() => image.dispatchEvent(new window.Event("error")));
    assert.equal(host.querySelector('[data-slot="document-print-logo"]'), null);
    // The lockup, at the family's height (the DOM serializes empty SVG children unlike SSR).
    const lockup = host.querySelector('[data-slot="brand-logo"]');
    assert.ok(lockup, host.innerHTML);
    assert.equal(host.children.length, 1);
    assert.equal(
      lockup.getAttribute("class"),
      LOCKUP.match(/class="([^"]+)"/)[1],
    );
    assert.equal(lockup.getAttribute("aria-label"), ORGANIZATION);
    act(() => reactRoot.unmount());
  } finally {
    for (const name of names)
      if (saved[name] === undefined) delete globalThis[name];
      else globalThis[name] = saved[name];
  }
});

test("place: a rect's stored size places the logo where the editor shows it: w above 1, h above 1, w 0 (review G2)", async () => {
  for (const rect of [
    // Wider than the page: centre 0.7 across, drawn at the page's width.
    { x: 0.1, y: 0.1, w: 1.2, h: 0.1 },
    // Taller than the page: centre 0.75 down.
    { x: 0.1, y: 0.05, w: 0.2, h: 1.4 },
    // No width: centred on its corner, drawn at the smallest width (5%).
    { x: 0.4, y: 0.1, w: 0, h: 0.1 },
  ]) {
    const label = JSON.stringify(rect);
    // The document reads the rect as stored, and places the logo at the editor's centre.
    assert.deepEqual(
      M.coverLogoSetting(whitepaper({ rect })).rect,
      rect,
      label,
    );
    const { logo } = await drawnLogo([
      designEntry(whitepaper({ rect })),
      themeEntry("theme-corporate", [
        corporate("1.0.0", { primary: "theme-mark" }),
      ]),
    ]);
    assert.deepEqual(logo, { art: "theme-mark", rect }, label);
    const editor = M.rectPlacement(rect);
    const marker = M.coverLogoMarker(logo.art, logo.rect);
    assert.equal(marker["data-x"], String(editor.x), `${label} x`);
    assert.equal(marker["data-y"], String(editor.y), `${label} y`);
    assert.equal(marker["data-size"], String(editor.size), `${label} size`);
    // Painted on the page box, property by property where the editor draws it.
    const [image] = paintedCover(cover(logo)).querySelectorAll(
      "img.atlas-page-art:not([data-rule])",
    );
    assert.ok(image, label);
    for (const [name, value] of Object.entries(editorFrame(rect)))
      assert.equal(
        image.style.getPropertyValue(name),
        value,
        `${label} ${name}`,
      );
  }
  // A negative size is still no rect: the family's place.
  assert.equal(
    M.coverLogoSetting(
      whitepaper({ rect: { x: 0.1, y: 0.1, w: -0.1, h: 0.1 } }),
    ).rect,
    null,
  );
});

test("picture: a placed logo whose file does not load draws the base lockup in the family's place, never an empty box (review G1)", () => {
  const rect = { x: 0.6, y: 0.05, w: 0.2, h: 0.05 };
  // This test pack names no logo piece: no fallback picture, so the lockup is next.
  const markup = cover({ art: "theme-mark", rect });
  assert.doesNotMatch(markup, /data-fallback=/);
  const page = paintedCover(markup);
  const place = page.querySelector('[data-slot="document-print-logo-place"]');
  const stand = place.querySelector("[data-logo-fallback]");
  assert.equal(
    stand.hasAttribute("hidden"),
    true,
    "hidden while the picture loads",
  );
  const [image] = page.querySelectorAll("img.atlas-page-art:not([data-rule])");
  assert.equal(image.getAttribute("src"), "/icons/design/theme-mark.svg");
  page.fail(image);
  assert.equal(image.isConnected, false, "no broken picture");
  assert.equal(stand.hasAttribute("hidden"), false, "the lockup shows");
  assert.equal(
    stand.querySelector('[data-slot="brand-logo"]')?.getAttribute("class"),
    LOCKUP.match(/class="([^"]+)"/)[1],
  );
  // The placeholder still names the organization, now over a drawn logo.
  assert.equal(place.getAttribute("role"), "img");
  assert.equal(place.getAttribute("aria-label"), ORGANIZATION);
});

test("picture: a placed logo that does not load swaps in the pack's logo piece once; a failing fallback cannot loop (review G1)", () => {
  const rect = { x: 0.6, y: 0.05, w: 0.2, h: 0.05 };
  for (const [inverse, piece] of [
    [false, PACK_LIGHT],
    [true, PACK_DARK],
  ]) {
    const markup = renderToStaticMarkup(
      h(P.CoverLogo, { logo: "theme-mark", rect, inverse }),
    );
    // The marker names the pack's piece of the zone's role.
    assert.match(markup, new RegExp(`data-fallback="${piece}"`));
    const page = paintedCover(markup, P);
    const stand = page.querySelector("[data-logo-fallback]");
    const [image] = page.querySelectorAll("img.atlas-page-art");
    assert.equal(image.getAttribute("src"), "/icons/design/theme-mark.svg");
    page.fail(image);
    // The same picture, same place, the pack's piece now; the lockup stays hidden.
    assert.equal(image.isConnected, true, `${inverse}: swapped, not removed`);
    assert.equal(image.getAttribute("src"), piece);
    assert.equal(image.getAttribute("data-src"), piece);
    assert.equal(stand.hasAttribute("hidden"), true);
    // The fallback fails too: no second swap, the lockup shows in the family's place.
    page.fail(image);
    assert.equal(
      image.isConnected,
      false,
      `${inverse}: removed after one swap`,
    );
    assert.equal(image.getAttribute("src"), piece, "never swapped back");
    assert.equal(stand.hasAttribute("hidden"), false);
    // A further error (a late event) changes nothing and throws nothing.
    page.fail(image);
    assert.equal(page.querySelectorAll("img.atlas-page-art").length, 0);
  }
  // The lockup's own piece (no artwork logo) has nothing further to swap to: the lockup.
  const own = renderToStaticMarkup(h(P.CoverLogo, { logo: null, rect }));
  assert.doesNotMatch(own, /data-fallback=/);
  const page = paintedCover(own, P);
  const [image] = page.querySelectorAll("img.atlas-page-art");
  assert.equal(image.getAttribute("src"), PACK_LIGHT);
  page.fail(image);
  assert.equal(image.isConnected, false);
  assert.equal(
    page.querySelector("[data-logo-fallback]").hasAttribute("hidden"),
    false,
  );
  // A logo inside a band (the band's own art) follows the same rule.
  const banded = paintedCover(
    `<div data-print-bleed="band">${renderToStaticMarkup(h(P.CoverLogo, { logo: "theme-mark", rect }))}</div>`,
    P,
  );
  const [art] = banded.querySelectorAll("img.atlas-band-art");
  assert.ok(art, banded.innerHTML);
  banded.fail(art);
  assert.equal(art.getAttribute("src"), PACK_LIGHT);
  banded.fail(art);
  assert.equal(art.isConnected, false);
  assert.equal(
    banded.querySelector("[data-logo-fallback]").hasAttribute("hidden"),
    false,
  );
  // A decoration that is no logo is still just removed (no fallback, nothing shown).
  const plain = paintedCover(
    '<span data-slot="atlas-decoration" data-src="design/swoosh" data-at="top-left" data-size="0.3" data-bleed="false" data-fallback="/icons/design/acme-logo.svg"></span>',
    P,
  );
  const [decoration] = plain.querySelectorAll("img.atlas-page-art");
  plain.fail(decoration);
  assert.equal(decoration.isConnected, false);
});

test("DG-569: a failing cover logo's fallback is the document's own picture; one its theme retires shows the lockup", () => {
  const rect = { x: 0.6, y: 0.05, w: 0.2, h: 0.05 };
  const markup = renderToStaticMarkup(
    h(P.CoverLogo, { logo: "theme-mark", rect }),
  ).replace(/data-fallback="[^"]*"/, 'data-fallback="design/house-mark"');
  assert.match(markup, /data-fallback="design\/house-mark"/);
  const own = "/api/v1/theme-artwork?image=own";
  const page = paintedCover(markup, P, { "design/house-mark": own });
  const [image] = page.querySelectorAll("img.atlas-page-art");
  page.fail(image);
  assert.equal(image.getAttribute("src"), own);

  const retired = paintedCover(markup, P, { "design/house-mark": null });
  const [gone] = retired.querySelectorAll("img.atlas-page-art");
  retired.fail(gone);
  assert.equal(gone.isConnected, false);
  assert.equal(
    retired.querySelector("[data-logo-fallback]").hasAttribute("hidden"),
    false,
  );
});

test("print wait: a logo that fails while the print waits is waited for again, through its fallback (review F2)", async () => {
  const rect = { x: 0.6, y: 0.05, w: 0.2, h: 0.05 };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
  /** The print's picture wait over a freshly painted cover, and whether it has ended yet. */
  const waiting = async () => {
    const page = paintedCover(
      renderToStaticMarkup(h(P.CoverLogo, { logo: "theme-mark", rect })),
      P,
    );
    const [image] = page.querySelectorAll("img.atlas-page-art");
    const wait = { page, image, ended: false };
    wait.done = P.imagesSettled(page).then(() => {
      wait.ended = true;
    });
    await tick();
    assert.equal(wait.ended, false, "the logo is still loading");
    return wait;
  };
  // The original logo fails once the wait has started: the pack's piece is swapped in, and the
  // wait goes on until that piece has loaded.
  const loads = await waiting();
  loads.page.fail(loads.image);
  assert.equal(loads.image.getAttribute("src"), PACK_LIGHT);
  await tick();
  assert.equal(loads.ended, false, "the fallback piece is waited for");
  loads.image.dispatchEvent(
    new loads.image.ownerDocument.defaultView.Event("load"),
  );
  assert.notEqual(await P.within(loads.done, 1_000), null);
  assert.equal(loads.ended, true);
  // The fallback fails too: the lockup shows, and the wait ends.
  const fails = await waiting();
  fails.page.fail(fails.image);
  await tick();
  assert.equal(fails.ended, false);
  fails.page.fail(fails.image);
  assert.equal(fails.image.isConnected, false);
  assert.equal(
    fails.page.querySelector("[data-logo-fallback]").hasAttribute("hidden"),
    false,
  );
  assert.notEqual(await P.within(fails.done, 1_000), null);
  // A logo with nothing to swap to is taken off at its first failure: the wait ends then.
  const page = paintedCover(
    renderToStaticMarkup(h(P.CoverLogo, { logo: null, rect })),
    P,
  );
  const [own] = page.querySelectorAll("img.atlas-page-art");
  const done = P.imagesSettled(page);
  await tick();
  page.fail(own);
  assert.equal(own.isConnected, false);
  assert.notEqual(await P.within(done, 1_000), null);
});

test("role: an unplaced inverse logo zone without artwork draws the pack's piece for dark grounds, as the editor's sample page does (review G4)", () => {
  // The document: the pack's dark piece in the family's place, not the light lockup.
  // (React's server render hoists a preload hint for a lone picture; it is not the cover's.)
  const markup = renderToStaticMarkup(
    h(P.CoverLogo, { inverse: true }),
  ).replace(/^<link rel="preload" as="image" href="[^"]*"\/>/, "");
  assert.equal(
    markup,
    `<img data-slot="document-print-logo" data-logo="lockup" src="${PACK_DARK}" alt="${ORGANIZATION}" class="block w-auto shrink-0 h-10"/>`,
  );
  // The editor's sample page draws the same picture for that zone, anchored and placed.
  for (const zone of [
    { anchor: "top-left", size: 0.2 },
    { rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 } },
  ]) {
    const html = renderToStaticMarkup(
      h(P.DocumentPage, {
        look: {
          family: "whitepaper",
          contents: true,
          zones: [
            {
              id: "cover-logo",
              content: "logo",
              piece: "inverse",
              on: "cover",
              ...zone,
            },
          ],
        },
        page: "cover",
        sample: true,
        logos: {},
      }),
    );
    assert.match(
      html,
      new RegExp(
        `data-document-zone="cover-logo"[^>]*><img alt="" src="${PACK_DARK}"`,
      ),
      JSON.stringify(zone),
    );
  }
  // And the placed document logo paints that piece too.
  assert.match(
    renderToStaticMarkup(
      h(P.CoverLogo, {
        rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
        inverse: true,
      }),
    ),
    new RegExp(`data-src="${PACK_DARK}"`),
  );
  // A primary zone without artwork keeps the base lockup, the markup as before.
  assert.equal(
    renderToStaticMarkup(h(P.CoverLogo, {})),
    renderToStaticMarkup(h(P.BrandLogo, { className: "h-10" })),
  );
  // An inverse artwork logo that does not load falls to the dark piece, then the lockup.
  const { window } = new JSDOM("<!doctype html><body></body>");
  const names = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"];
  const saved = Object.fromEntries(
    names.map((name) => [name, globalThis[name]]),
  );
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return (async () => {
    try {
      const { act } = await import("react");
      const { createRoot } = await import("react-dom/client");
      const host = window.document.createElement("div");
      window.document.body.append(host);
      const reactRoot = createRoot(host);
      act(() =>
        reactRoot.render(
          h(P.CoverLogo, { logo: "theme-mark-dark", inverse: true }),
        ),
      );
      const picture = () =>
        host.querySelector('img[data-slot="document-print-logo"]');
      assert.equal(
        picture().getAttribute("src"),
        "/icons/design/theme-mark-dark.svg",
      );
      act(() => picture().dispatchEvent(new window.Event("error")));
      assert.equal(picture().getAttribute("src"), PACK_DARK);
      assert.equal(picture().getAttribute("data-logo"), "lockup");
      act(() => picture().dispatchEvent(new window.Event("error")));
      assert.equal(picture(), null);
      assert.ok(host.querySelector('[data-slot="brand-logo"]'), host.innerHTML);
      act(() => reactRoot.unmount());
    } finally {
      for (const name of names)
        if (saved[name] === undefined) delete globalThis[name];
        else globalThis[name] = saved[name];
    }
  })();
});

test("place: no rect keeps the cover's markup byte for byte; nothing to paint keeps the family's place", () => {
  const before = cover();
  assert.ok(
    before.includes(
      `<div data-slot="document-print-cover-head">${LOCKUP}<span`,
    ),
  );
  assert.equal(cover(M.DEFAULT_COVER_LOGO), before);
  assert.doesNotMatch(before, /data-logo=/);
  // The paged page holds no logo art then.
  assert.equal(
    paintedCover(before).querySelectorAll("img.atlas-page-art:not([data-rule])")
      .length,
    0,
  );
  const plainBefore = renderToStaticMarkup(
    h(M.PrintCover, { fields: fields() }),
  );
  assert.equal(
    renderToStaticMarkup(
      h(M.PrintCover, { fields: fields(), logo: M.DEFAULT_COVER_LOGO }),
    ),
    plainBefore,
  );
  assert.ok(plainBefore.includes(LOCKUP));
  // Each shipped design's own setting (an anchored logo zone, no override) changes nothing.
  for (const stored of SHIPPED_DOCUMENT_DESIGNS) {
    const setting = M.coverLogoSetting(clone(stored));
    assert.deepEqual(setting, { role: "primary", rect: null, override: null });
    assert.equal(cover(M.coverLogoOf(setting, { primary: null })), before);
  }
  // A rect with no picture to paint (this test pack names no logo piece for the lockup; a slug
  // that is not one) keeps the logo in the family's place rather than drawing nothing.
  const rect = { x: 0.6, y: 0.05, w: 0.2, h: 0.05 };
  assert.equal(M.coverLogoMarker("../x", rect), null);
  assert.equal(cover({ art: null, rect }), before);
});

test("print path: the paged view and the PDF pass the published cover logo to the cover", () => {
  const read = (path) =>
    readFileSync(`${root}/src/managed/document-export/${path}`, "utf8");
  const printDocument = read("print-document.tsx");
  assert.match(
    printDocument,
    /publishedDocumentDesign\(\s*designOf\(frontMatter, tenantDefault\?\.value \?\? null\),\s*frontMatter,\s*approval,?\s*\)/,
  );
  assert.match(
    printDocument,
    /loadPrintDesign\(managedClient\(\), name, frontMatter, approval\)/,
  );
  // DG-552: a design handed in (one not published yet) is drawn instead of the document's own.
  assert.match(
    printDocument,
    /const design =\s*input\.design \?\?\s*\(await readDesign\(frontMatter, left, signal, input\.approval \?\? null\)\);/,
  );
  const loader = read("load-print-design.ts");
  assert.match(
    loader,
    /loadDocumentDesign\(\s*client,\s*name,\s*frontMatter,\s*approval,?\s*\)/,
  );
  assert.match(loader, /loadDesignTheme\(client, published\)/);
  assert.match(loader, /return printDesignOf\(name, published, theme\);/);
  assert.match(
    loader,
    /logo: design\s*\? coverLogoOf\(design\.logo, theme\?\.logos \?\? null\)\s*: DEFAULT_COVER_LOGO/,
  );
  assert.match(read("print-view.tsx"), /logo=\{design\.logo\}/);
  for (const family of ["plain", "whitepaper"])
    assert.match(
      read(`designs/${family}.tsx`),
      /<CoverLogo\s+logo=\{logo\?\.art\}\s+rect=\{logo\?\.rect\}\s+inverse=\{logo\?\.inverse\}\s*\/>/,
      family,
    );
});
