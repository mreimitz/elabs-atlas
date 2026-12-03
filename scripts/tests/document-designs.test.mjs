/**
 * DG-166: document designs. The design choice (front matter `design:`, else the kind's export
 * style, else plain) and the diagnostic of an unknown design come from the shared registry
 * (`server/managed/document-kinds.mjs`); the design modules, the new cover fields, the running
 * boxes and the pure parts of the page handler (`designs/page-art.ts`) through the browser's
 * module graph (`helpers/document-designs-entry.ts`). The laid-out pages themselves run in a
 * browser: `document-print-probe.mjs` (run by hand).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  DOCUMENT_DESIGN_IDS,
  DOCUMENT_KINDS,
  EXPORT_STYLE_DESIGNS,
  designDiagnostic,
  documentDesignOf,
  frontMatterDiagnostics,
} from "../../server/managed/document-kinds.mjs";
import { organizationWebsite } from "../../server/managed/organization.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-designs-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

// The cover's logo component, through the same module graph.
const COVER = (
  await runnerImport(
    `${root}/src/managed/document-export/designs/cover-logo.tsx`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
// The active pack's web address as the cover writes it (host name without "www."), or none.
const WEBSITE = organizationWebsite();
const SITE = WEBSITE ? new URL(WEBSITE).hostname.replace(/^www\./, "") : null;

const DATE = new Date("2026-10-17T09:30:00Z");
const cover = (frontMatter, extra = {}) =>
  M.coverFields({
    frontMatter,
    name: "Saved Name",
    exportDate: DATE,
    timeZone: "UTC",
    ...extra,
  });

// ── The design choice ───────────────────────────────────────────────────────

test("design choice: the front matter's design, else the kind's export style's, else plain", () => {
  // The front matter wins over the kind.
  assert.equal(
    documentDesignOf({ kind: "research", design: "whitepaper" }),
    "whitepaper",
  );
  assert.equal(
    documentDesignOf({ kind: "product-description", design: "plain" }),
    "plain",
  );
  assert.equal(documentDesignOf({ design: "  whitepaper " }), "whitepaper");
  // The kind's export style: customer-brochure is the whitepaper, every other style plain.
  assert.equal(documentDesignOf({ kind: "product-description" }), "whitepaper");
  for (const kind of ["solution-design", "reference-architecture", "research"])
    assert.equal(documentDesignOf({ kind }), "plain", kind);
  // No kind, an unknown kind, no front matter: plain.
  for (const value of [{}, { kind: "nope" }, null, undefined, [], "text", 3])
    assert.equal(documentDesignOf(value), "plain", JSON.stringify(value));
  // A named publication is preserved until the renderer resolves its family.
  assert.equal(
    documentDesignOf({ kind: "product-description", design: "glossy" }),
    "glossy",
  );
  assert.equal(documentDesignOf({ design: "Whitepaper" }), "plain");
  assert.equal(documentDesignOf({ design: ["whitepaper"] }), "plain");
  // Only own properties count.
  assert.equal(
    documentDesignOf(Object.create({ design: "whitepaper" })),
    "plain",
  );
  // The browser reads the same choice.
  assert.equal(M.designOf({ kind: "product-description" }), "whitepaper");
  assert.equal(M.designOf(null), "plain");
});

test("design choice: every export style maps to a design; the mapping is documented", () => {
  assert.deepEqual(EXPORT_STYLE_DESIGNS, {
    "customer-cover": "plain",
    "customer-brochure": "whitepaper",
    "internal-reference": "plain",
    "internal-report": "plain",
  });
  for (const kind of DOCUMENT_KINDS)
    assert.ok(
      DOCUMENT_DESIGN_IDS.includes(EXPORT_STYLE_DESIGNS[kind.exportStyle]),
      kind.id,
    );
  assert.ok(Object.isFrozen(EXPORT_STYLE_DESIGNS));
  assert.ok(Object.isFrozen(DOCUMENT_DESIGN_IDS));
});

test("design diagnostic: an unknown design is an error on `design`, as a bad kind is", () => {
  for (const ok of [undefined, null, "", "plain", "whitepaper", " plain "])
    assert.equal(designDiagnostic(ok), null, JSON.stringify(ok));
  const unknown = designDiagnostic("glossy");
  assert.deepEqual(
    { ...unknown, message: undefined },
    {
      stage: "dialect",
      code: "not-in-enum",
      severity: "error",
      path: "design",
      message: undefined,
    },
  );
  assert.match(unknown.message, /`plain`/);
  assert.match(unknown.message, /`whitepaper`/);
  for (const wrong of [3, true, ["plain"], { name: "plain" }]) {
    const diagnostic = designDiagnostic(wrong);
    assert.equal(diagnostic.code, "wrong-field-type", JSON.stringify(wrong));
    assert.equal(diagnostic.path, "design");
    assert.equal(diagnostic.severity, "error");
  }
  // Reported with the kind's diagnostics, after them.
  assert.deepEqual(frontMatterDiagnostics({ design: "whitepaper" }), []);
  assert.deepEqual(
    frontMatterDiagnostics({ design: "glossy" }).map((d) => d.path),
    ["design"],
  );
  const both = frontMatterDiagnostics({ kind: "nope", design: "glossy" });
  assert.deepEqual(
    both.map((d) => [d.path, d.code]),
    [
      ["kind", "not-in-enum"],
      ["design", "not-in-enum"],
    ],
  );
  // A document without front matter has no diagnostics.
  assert.deepEqual(frontMatterDiagnostics(null), []);
});

test("family registry: the shipped designs plus the opt-in basic family, plain for anything else", () => {
  assert.deepEqual(
    Object.keys(M.DOCUMENT_DESIGNS).sort(),
    [...DOCUMENT_DESIGN_IDS, "basic"].sort(),
  );
  for (const id of DOCUMENT_DESIGN_IDS) {
    const design = M.DOCUMENT_DESIGNS[id];
    assert.equal(design.id, id);
    assert.equal(M.documentDesign(id), design);
    assert.equal(typeof design.label, "string");
    assert.equal(typeof design.Cover, "function");
  }
  for (const other of ["nope", "", null, undefined, "__proto__", "toString"])
    assert.equal(M.documentDesign(other), M.PLAIN_DESIGN, String(other));
});

// ── The cover fields ────────────────────────────────────────────────────────

test("cover fields: type, category and subtitle from the front matter, only when present", () => {
  const fields = cover({
    title: "Maximizing Data Value",
    type: " Whitepaper ",
    category: "Data quality and governance",
    subtitle: "Why trusted data decides AI",
  });
  assert.equal(fields.type, "Whitepaper");
  assert.equal(fields.category, "Data quality and governance");
  assert.equal(fields.subtitle, "Why trusted data decides AI");
  assert.equal(cover({ type: 2026 }).type, "2026");
  const bare = cover({ type: " ", category: "", subtitle: ["x"] });
  for (const key of ["type", "category", "subtitle"])
    assert.equal(Object.hasOwn(bare, key), false, key);
  assert.equal(Object.hasOwn(cover(null), "type"), false);
});

test("plain cover: unchanged, it shows none of the new fields", () => {
  const html = renderToStaticMarkup(
    h(M.PrintCover, {
      fields: cover({ type: "Whitepaper", category: "Cat", subtitle: "Sub" }),
    }),
  );
  assert.ok(!html.includes("Whitepaper"));
  assert.ok(!html.includes(">Cat<"));
  assert.ok(!html.includes(">Sub<"));
  assert.match(html, /data-slot="document-print-cover-fields"/);
  assert.equal(M.PLAIN_DESIGN.Cover, M.PrintCover);
});

test("whitepaper cover: label, eyebrow, title, subtitle, artwork marker, the organization's site", () => {
  const logo = "data:image/png;base64,iVBORw0KGgo=";
  const html = renderToStaticMarkup(
    h(M.WhitepaperCover, {
      fields: cover(
        {
          title: "Maximizing Data Value",
          type: "Whitepaper",
          category: "Data quality",
          subtitle: "Trusted data",
          customer: "Acme",
        },
        { customerLogo: logo },
      ),
    }),
  );
  assert.match(html, /data-slot="document-print-cover"/);
  // The cover's logo is what CoverLogo draws for the active pack (its own literal slot and
  // address are a pack check: pack/<id>/checks/document-designs.test.mjs).
  const logoMarkup = renderToStaticMarkup(h(COVER.CoverLogo));
  assert.match(logoMarkup, /data-slot="[a-z-]+"/);
  assert.ok(html.includes(logoMarkup), html);
  assert.match(html, /data-slot="document-print-type"[^>]*>Whitepaper</);
  assert.match(html, /data-slot="document-print-category"[^>]*>Data quality</);
  assert.match(
    html,
    /<h1 data-slot="document-print-title"[^>]*>Maximizing Data Value</,
  );
  assert.match(html, /data-slot="document-print-subtitle"[^>]*>Trusted data</);
  if (SITE)
    assert.ok(
      html.includes(`<p data-slot="document-print-cover-site">${SITE}</p>`),
      html,
    );
  else assert.doesNotMatch(html, /document-print-cover-site/);
  assert.match(html, /<img[^>]*data-slot="document-print-customer-logo"/);
  // The cover's artwork, by the design's placement rule.
  assert.match(
    html,
    /<span data-slot="atlas-decoration" data-src="design\/streak-light" data-at="right-middle" data-size="0.8" data-bleed="true" data-rule="0" aria-hidden="true"><\/span>/,
  );
  // No page number and no field list on the whitepaper cover.
  assert.doesNotMatch(html, /document-print-cover-fields/);
  // Without the optional fields, nothing of theirs is drawn.
  const bare = renderToStaticMarkup(
    h(M.WhitepaperCover, { fields: cover(null) }),
  );
  for (const slot of ["type", "category", "subtitle", "customer-logo"])
    assert.doesNotMatch(bare, new RegExp(`document-print-${slot}"`), slot);
  assert.match(bare, /data-slot="document-print-title"[^>]*>Saved Name</);
  // Brand tokens only: no colour literal in the cover.
  assert.doesNotMatch(html, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(|oklch\(/i);
});

// ── Running boxes and the page frame ────────────────────────────────────────

const atRule = (css, name) => {
  const start = css.indexOf(name);
  if (start < 0) return null;
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") depth -= 1;
    if (depth === 0) return css.slice(open + 1, i);
  }
  return null;
};

test("running boxes: plain keeps DG-141's header, mark and number; the cover has none", () => {
  const css = M.runningCss(M.PLAIN_DESIGN.running);
  const page = atRule(css, "@page {");
  assert.match(page, /@top-center\s*{\s*content: var\(--atlas-print-title\);/);
  assert.match(
    page,
    /@bottom-left\s*{\s*content: var\(--atlas-print-mark\);\s*font-size: 8.5pt;\s*font-weight: 600;/,
  );
  assert.match(
    page,
    /@bottom-center\s*{\s*content: var\(--atlas-page-label\);/,
  );
  assert.doesNotMatch(page, /border-top/);
  const first = atRule(css, "@page :first");
  for (const box of ["@top-center", "@bottom-left", "@bottom-center"])
    assert.match(first, new RegExp(`${box}\\s*{\\s*content: none;\\s*}`), box);
  assert.equal(M.PAGE_FRAME_CSS, M.pageFrameCss(M.PLAIN_DESIGN));
  assert.equal(M.runningCss([]), "");
});

test("running boxes: the whitepaper has no header and `title | n` bottom right above a hairline", () => {
  const css = M.runningCss(M.WHITEPAPER_DESIGN.running);
  const page = atRule(css, "@page {");
  assert.doesNotMatch(page, /@top-/);
  assert.doesNotMatch(page, /@bottom-center/);
  const right = atRule(page, "@bottom-right");
  assert.match(
    right,
    /content: var\(--atlas-print-title\) "\\a0\\a0\|\\a0\\a0" var\(--atlas-page-label\);/,
  );
  assert.match(right, /border-top: 0.5pt solid var\(--border\);/);
  assert.match(right, /vertical-align: top;/);
  const first = atRule(css, "@page :first");
  for (const box of ["@bottom-left", "@bottom-right"])
    assert.match(first, new RegExp(`${box}\\s*{\\s*content: none;\\s*}`), box);
  assert.equal(M.WHITEPAPER_DESIGN.contents, false);
  assert.equal(M.PLAIN_DESIGN.contents, true);
});

/** The selectors of `css` outside `@page`, comments removed. */
const selectorsOf = (css) => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...rules.matchAll(/([^{}]+)\{/g)]
    .map((m) => m[1].trim())
    .filter((selector) => !selector.startsWith("@"));
};

test("page frame: every design's CSS is scoped to its print root, holds no colour literal and no comma in parentheses", () => {
  for (const design of Object.values(M.DOCUMENT_DESIGNS)) {
    const frame = M.pageFrameCss(design);
    for (const selector of selectorsOf(frame))
      assert.doesNotMatch(selector, /\([^)]*,/, `${design.id}: ${selector}`);
    assert.ok(frame.startsWith(M.BASE_FRAME_CSS), design.id);
    const scope = `[data-slot="document-print"][data-design="${design.id}"]`;
    for (const selector of selectorsOf(design.css))
      for (const part of selector.split(","))
        assert.ok(
          part.trim().startsWith(scope) ||
            part
              .trim()
              .startsWith(`.pagedjs_page[data-atlas-design="${design.id}"]`),
          `${design.id}: ${part}`,
        );
    assert.doesNotMatch(
      design.css.replace(/\/\*[\s\S]*?\*\//g, ""),
      /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|\b(?:white|black)\b/i,
      design.id,
    );
  }
  assert.equal(M.PLAIN_DESIGN.css, "");
  assert.ok(M.WHITEPAPER_DESIGN.css.length > 0);
});

test("page frame: the shared frame carries the bleed and artwork rules for every design", () => {
  const base = M.BASE_FRAME_CSS;
  assert.match(
    base,
    /\[data-print-bleed="band"\]\s*{\s*background: var\(--atlas-band-fill\);\s*box-shadow:\s*-18mm 0 0 var\(--atlas-band-fill\),\s*18mm 0 0 var\(--atlas-band-fill\);/,
  );
  assert.match(
    base,
    /\[data-print-bleed="band"\]\[data-print-page="true"\]\s*{[^}]*break-before: page;[^}]*break-after: page;[^}]*min-height: 273mm;/,
  );
  for (const mark of [
    "data-atlas-band-top",
    "data-atlas-band-bottom",
    "data-atlas-band-page",
  ])
    assert.ok(base.includes(`.pagedjs_page[${mark}]`), mark);
  assert.match(base, /\.pagedjs_pagebox > \.pagedjs_area\s*{[^}]*z-index: 1;/);
  assert.match(
    base,
    /\.pagedjs_pagebox > \.atlas-page-art\s*{[^}]*z-index: 0;/,
  );
  assert.match(base, /@page\s*{\s*size: A4;\s*margin: 20mm 18mm 20mm 18mm;/);
});

test("palette: defined once in the design, every variable its CSS reads is defined", () => {
  const css = M.WHITEPAPER_DESIGN.css;
  const used = new Set(
    [...css.matchAll(/var\((--wp-[a-z-]+)\)/g)].map((m) => m[1]),
  );
  assert.ok(used.size > 0);
  for (const name of used)
    assert.ok(Object.hasOwn(M.WHITEPAPER_PALETTE, name), name);
  assert.deepEqual(M.designVariables(M.WHITEPAPER_DESIGN), {
    ...M.WHITEPAPER_PALETTE,
  });
  assert.deepEqual(M.designVariables(M.PLAIN_DESIGN), {});
  // Every entry is a token; the navy, which the theme has none for, is the blocks' one brand navy.
  const literals = Object.entries(M.WHITEPAPER_PALETTE).filter(
    ([, value]) => !value.startsWith("var(--"),
  );
  assert.deepEqual(literals, []);
  assert.equal(M.WHITEPAPER_PALETTE["--wp-navy"], "var(--atlas-brand-navy)");
});

// ── The page handler's pure parts ───────────────────────────────────────────

test("art source: design/<slug> is /icons/design/<slug>.svg; only images under /icons/", () => {
  assert.equal(
    M.resolveArtSource("design/streak-light"),
    "/icons/design/streak-light.svg",
  );
  assert.equal(
    M.resolveArtSource(" design/swoosh "),
    "/icons/design/swoosh.svg",
  );
  assert.equal(
    M.resolveArtSource("/icons/design/data-lines.svg"),
    "/icons/design/data-lines.svg",
  );
  assert.equal(
    M.resolveArtSource("/icons/acme/product.png"),
    "/icons/acme/product.png",
  );
  for (const refused of [
    "design/",
    "design/../x",
    "design/Streak",
    "design/a b",
    "design/x.svg",
    "https://evil.test/a.svg",
    "//evil.test/icons/a.svg",
    "/icons/../secret.svg",
    "/icons/design/a.js",
    "/assets/a.svg",
    "javascript:alert(1)",
    "data:image/svg+xml,<svg/>",
    "",
    null,
    undefined,
  ])
    assert.equal(M.resolveArtSource(refused), null, String(refused));
});

test("decoration markers: anchor, size 0.05 to 1 (default 0.5), bleed only when true", () => {
  assert.deepEqual(M.DECORATION_ANCHORS, [
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "left-middle",
    "right-middle",
    "top",
    "bottom",
    "behind-next",
  ]);
  assert.deepEqual(
    M.readDecoration({
      src: "design/swoosh",
      at: "behind-next",
      size: "0.7",
      bleed: "true",
    }),
    {
      src: "/icons/design/swoosh.svg",
      at: "behind-next",
      size: 0.7,
      bleed: true,
    },
  );
  const read = (size, bleed) =>
    M.readDecoration({ src: "design/swoosh", at: "top", size, bleed });
  assert.equal(read("2").size, 1);
  assert.equal(read("0").size, 0.05);
  assert.equal(read("-1").size, 0.05);
  assert.equal(read("big").size, 0.5);
  assert.equal(read(null).size, 0.5);
  assert.equal(read("0.3", "false").bleed, false);
  assert.equal(read("0.3", "yes").bleed, false);
  assert.equal(read("0.3", null).bleed, false);
  assert.equal(M.readDecoration({ src: "design/swoosh", at: "middle" }), null);
  assert.equal(M.readDecoration({ src: "design/swoosh" }), null);
  assert.equal(
    M.readDecoration({ src: "https://x.test/a.svg", at: "top" }),
    null,
  );
  assert.equal(M.decorationSize(0.25), 0.25);
});

test("decoration style: anchored in shares of the page box; bottom anchors stay above the footer", () => {
  const side = "8.571%"; // 18mm of 210mm
  const top = "6.734%"; // 20mm of 297mm
  const footer = "6.734%";
  const style = (at, bleed, size = 0.4) =>
    M.decorationStyle({ at, size, bleed });
  assert.deepEqual(style("top-left", false), { top, left: side, width: "40%" });
  assert.deepEqual(style("top-left", true), {
    top: "0%",
    left: "0%",
    width: "40%",
  });
  assert.deepEqual(style("top-right", true), {
    top: "0%",
    right: "0%",
    width: "40%",
  });
  assert.deepEqual(style("bottom-right", true), {
    bottom: footer,
    right: "0%",
    width: "40%",
  });
  assert.deepEqual(style("bottom-left", false), {
    bottom: footer,
    left: side,
    width: "40%",
  });
  assert.deepEqual(style("right-middle", true, 0.8), {
    top: "50%",
    right: "0%",
    width: "80%",
    transform: "translateY(-50%)",
  });
  assert.deepEqual(style("left-middle", false), {
    top: "50%",
    left: side,
    width: "40%",
    transform: "translateY(-50%)",
  });
  assert.deepEqual(style("top", false), {
    top,
    left: "50%",
    width: "40%",
    transform: "translateX(-50%)",
  });
  assert.deepEqual(style("bottom", true), {
    bottom: footer,
    left: "50%",
    width: "40%",
    transform: "translateX(-50%)",
  });
  // Behind the next figure: full page width, centred on it; the middle without one.
  assert.deepEqual(
    M.decorationStyle({ at: "behind-next", size: 0.3, bleed: false }, 0.62),
    {
      top: "62%",
      left: "0%",
      width: "100%",
      transform: "translateY(-50%)",
    },
  );
  assert.equal(
    M.decorationStyle({ at: "behind-next", size: 0.3, bleed: false }).top,
    "50%",
  );
  assert.equal(
    M.decorationStyle({ at: "behind-next", size: 0.3, bleed: false }, 4).top,
    "100%",
  );
  assert.deepEqual(M.PAGE_MM, { width: 210, height: 297 });
  assert.deepEqual(M.MARGIN_MM, { top: 20, side: 18, bottom: 20 });
});

test("band edges: top and bottom within 2px of the content area; a whole page fills all", () => {
  const edges = (bandTop, bandBottom, whole = false) =>
    M.bandEdges({ bandTop, bandBottom, areaTop: 100, areaBottom: 900, whole });
  assert.deepEqual(edges(100, 300), { top: true, bottom: false, all: false });
  assert.deepEqual(edges(101.5, 300), { top: true, bottom: false, all: false });
  assert.deepEqual(edges(102, 300), { top: false, bottom: false, all: false });
  assert.deepEqual(edges(500, 899), { top: false, bottom: true, all: false });
  assert.deepEqual(edges(500, 897), { top: false, bottom: false, all: false });
  assert.deepEqual(edges(100, 900), { top: true, bottom: true, all: false });
  assert.deepEqual(edges(300, 400, true), {
    top: true,
    bottom: true,
    all: true,
  });
});

test("placements: chapter art on every n-th opener, alternating sides; the cover's art", () => {
  const placed = M.chapterPlacements(5, M.WHITEPAPER_PLACEMENTS);
  assert.deepEqual(
    placed.map((list) => list.map((art) => `${art.art}@${art.at}`)),
    [
      ["design/data-lines@bottom-right"],
      [],
      ["design/data-lines@bottom-left"],
      [],
      ["design/data-lines@bottom-right"],
    ],
  );
  assert.equal(placed[0][0].bleed, true);
  assert.deepEqual(M.chapterPlacements(0, M.WHITEPAPER_PLACEMENTS), []);
  assert.deepEqual(M.chapterPlacements(2, []), [[], []]);
  // Every opener, a side without a mirror kept.
  assert.deepEqual(
    M.chapterPlacements(2, [
      {
        on: "chapter",
        art: "design/swoosh",
        at: "top",
        size: 3,
        bleed: false,
        alternate: true,
      },
    ]).map((list) => list.map((art) => [art.at, art.size])),
    [[["top", 1]], [["top", 1]]],
  );
  assert.deepEqual(M.coverPlacements(M.WHITEPAPER_PLACEMENTS), [
    {
      art: "design/streak-light",
      at: "right-middle",
      size: 0.8,
      bleed: true,
      rule: 0,
      mirrored: false,
    },
  ]);
  assert.deepEqual(M.coverPlacements(M.PLAIN_DESIGN.placements), []);
  assert.deepEqual(
    M.decorationMarker({
      art: "design/swoosh",
      at: "behind-next",
      size: 0.5,
      bleed: false,
    }),
    {
      "data-slot": "atlas-decoration",
      "data-src": "design/swoosh",
      "data-at": "behind-next",
      "data-size": "0.5",
      "data-bleed": "false",
      "aria-hidden": "true",
    },
  );
  // Every placement names art the page handler draws, at an anchor it knows.
  for (const design of Object.values(M.DOCUMENT_DESIGNS))
    for (const rule of design.placements) {
      assert.ok(M.resolveArtSource(rule.art), rule.art);
      assert.ok(M.DECORATION_ANCHORS.includes(rule.at), rule.at);
    }
});

test("numbered steps: an ordered list's items count from its start", () => {
  assert.equal(M.stepNumber(null, 0), 1);
  assert.equal(M.stepNumber(null, 4), 5);
  assert.equal(M.stepNumber("3", 1), 4);
  assert.equal(M.stepNumber("x", 0), 1);
});

// ── DG-179: page starts, bands on the page edge, footnote numbers ───────────────────────

const dom = (html) =>
  new JSDOM(`<!doctype html><body>${html}</body>`).window.document;

test("the block after a page break opens the page; artwork markers between them follow it", () => {
  const document = dom(
    `<article data-slot="document-print-body"><div data-slot="documentation-prose">
      <span data-slot="atlas-decoration" id="d0"></span>
      <h3 id="first">One</h3><p>text</p>
      <div data-slot="atlas-pagebreak" id="pb"></div>
      <span data-slot="atlas-decoration" id="d1"></span>
      <h3 id="second">Two</h3><p>more</p>
      <section data-print-bleed="band" data-print-page="true" id="page">whole page</section>
      <h3 id="third">Three</h3>
    </div></article>`,
  );
  M.markPageStarts(document.body);
  const start = (id) =>
    document.getElementById(id)?.getAttribute("data-atlas-page-start");
  assert.equal(start("first"), "first");
  assert.equal(start("second"), "break");
  assert.equal(start("third"), "break", "after a whole-page band");
  assert.equal(start("page"), null, "the band itself breaks before");
  assert.equal(
    document.getElementById("pb"),
    null,
    "the directive prints nothing",
  );
  assert.equal(
    document.getElementById("second").nextElementSibling.id,
    "d1",
    "the marker after the break moved after the block that opens the page",
  );
  assert.equal(document.getElementById("d0").nextElementSibling.id, "first");
  // The print stylesheet starts the marked blocks on the page edge without a sibling rule.
  assert.match(
    M.BASE_FRAME_CSS,
    /\[data-atlas-page-start="break"\]\s*{[^}]*break-before: page/,
  );
  assert.match(
    M.BASE_FRAME_CSS,
    /\[data-print-bleed="band"\]\[data-atlas-page-start\]\s*{[^}]*margin-top: 0/,
  );
  assert.doesNotMatch(
    M.BASE_FRAME_CSS,
    /\+ \[data-print-bleed/,
    "Paged.js drops sibling rules",
  );
});

test("DG-185: a whole included document opens a page; an included page break breaks the page", () => {
  const passage = (whole, inner) =>
    `<div data-slot="document-include"${whole ? " data-include-new-page" : ""}>
      <span data-slot="include-line"></span><div data-include-reveal><p id="card${inner.length}">card</p></div>
      <div data-slot="documentation-prose">${inner}</div>
    </div>`;
  const document = dom(
    `<article data-slot="document-print-body"><div data-slot="documentation-prose">
      <h3 id="host">Host</h3><p>text</p>
      ${passage(
        true,
        `<h4 id="title">Included</h4><p>a</p>
        <div data-slot="atlas-pagebreak" id="inner-pb"></div>
        <h5 id="after-break">After</h5>
        ${passage(false, '<h5 id="section">Section</h5>')}`,
      )}
      <p id="tail">tail</p>
    </div></article>`,
  );
  M.markPageStarts(document.body);
  const start = (id) =>
    document.getElementById(id)?.getAttribute("data-atlas-page-start");
  assert.equal(start("host"), "first");
  assert.equal(start("title"), "break", "the whole document's first block");
  assert.equal(start("after-break"), "break", "the included page break");
  assert.equal(document.getElementById("inner-pb"), null);
  assert.equal(start("section"), null, "a section stays in the flow");
  assert.equal(start("tail"), null);
  // A whole document that opens the text is on the first page, not after an empty one.
  const first = dom(
    `<article data-slot="document-print-body"><div data-slot="documentation-prose">
      ${passage(true, '<h1 id="only">Only</h1>')}
    </div></article>`,
  );
  M.markPageStarts(first.body);
  assert.equal(
    first.getElementById("only").getAttribute("data-atlas-page-start"),
    "first",
  );
});

test("a footnote call prints its note's own number; an empty note area takes no room", () => {
  const document = dom(
    `<div class="pagedjs_page"><div class="pagedjs_area" style="--pagedjs-footnotes-height: 17px">
      <p>text<a data-footnote-call="n1" data-ref="n1"></a></p>
      <div class="pagedjs_footnote_area"></div>
    </div></div>
    <span data-slot="document-footnote" data-ref="n1" data-footnote-number="3"></span>`,
  );
  const page = document.querySelector(".pagedjs_page");
  M.numberFootnoteCalls(page);
  assert.equal(
    document
      .querySelector("[data-footnote-call]")
      .getAttribute("data-footnote-number"),
    "3",
  );
  M.releaseEmptyFootnoteArea(page);
  assert.equal(
    document
      .querySelector(".pagedjs_area")
      .style.getPropertyValue("--pagedjs-footnotes-height"),
    "0px",
  );
  assert.match(
    M.BASE_FRAME_CSS,
    /\[data-footnote-call\]\[data-footnote-number\]::after\s*{[^}]*attr\(data-footnote-number\)/,
  );
});

// ── DG-252: the adaptive strip, measured on the laid-out page ───────────────────────────

/** A stand-in for the layout's measure: each element's height from its `data-h`. */
function measured(document) {
  for (const element of document.querySelectorAll("[data-h]")) {
    const height = Number(element.getAttribute("data-h"));
    element.getBoundingClientRect = () => ({
      height,
      width: 100,
      top: 0,
      left: 0,
      bottom: height,
      right: 100,
    });
  }
  return document;
}

test("DG-252: each adaptive gallery is numbered before layout; other print forms are not", () => {
  const document = dom(
    `<div role="group" data-slot="gallery" data-print-form="adaptive" id="a"></div>
     <div role="group" data-slot="gallery" data-print-form="sheet" id="s"></div>
     <div role="group" data-slot="gallery" data-print-form="adaptive" id="b"></div>`,
  );
  assert.equal(M.keyAdaptiveGalleries(document.body), 2);
  const key = (id) =>
    document.getElementById(id).getAttribute("data-gallery-key");
  assert.deepEqual([key("a"), key("s"), key("b")], ["0", null, "1"]);
});

test("DG-252: a page names the adaptive galleries whose panel is taller than 55% of its content height", () => {
  const document = measured(
    dom(
      `<div class="pagedjs_page"><div class="pagedjs_area" data-h="1000">
        <div role="group" data-print-form="adaptive" data-gallery-key="0">
          <figure data-slot="gallery-tile" data-h="300"></figure>
          <figure data-slot="gallery-tile" data-h="560"></figure>
        </div>
        <div role="group" data-print-form="adaptive" data-gallery-key="1">
          <figure data-slot="gallery-tile" data-h="300"></figure>
          <figure data-slot="gallery-tile" data-h="550"></figure>
        </div>
        <div role="group" data-print-form="adaptive">
          <figure data-slot="gallery-tile" data-h="900"></figure>
        </div>
        <div role="group" data-print-form="sequence" data-gallery-key="2">
          <figure data-slot="gallery-tile" data-h="900"></figure>
        </div>
      </div></div>`,
    ),
  );
  const page = document.querySelector(".pagedjs_page");
  // 560 of 1000 is past 55%; 550 is not; an unnumbered or non-adaptive gallery is not named.
  assert.deepEqual(M.tallAdaptiveGalleries(page), ["0"]);
});

// ── DG-255: the lines past a page's foot ───────────────────────────────────────────────

/**
 * The pilot's own numbers (the hidden print surface, A4 with 18mm sides): the page's text ends at
 * `right`, the next column starts at `right + gap` = -98138.28375, and its lines are drawn at
 * -98138.28125. Paged.js compares that left with the edge rounded (-98138) and finds nothing.
 */
const PAGE = { right: -99274.35375, bottom: 4414, gap: 1136.07 };
const COLUMN_ONE = -99931.96875;
const COLUMN_TWO = -98138.28125;

/** A laid-out page: lines per paragraph id, Paged.js's break offsets, kept-whole ids. */
function laidOut(html, { lines, breaks, kept = [] }) {
  const document = dom(`<div id="rendered">${html}</div>`);
  const asked = [];
  const probe = {
    lines: (text) => lines[text.parentElement.id] ?? [],
    textBreak(text, end, vEnd) {
      asked.push({ id: text.parentElement.id, end, vEnd });
      return breaks[text.parentElement.id];
    },
    keepsWhole: (element) => kept.includes(element.id),
  };
  return {
    document,
    rendered: document.getElementById("rendered"),
    probe,
    asked,
  };
}

const line = (left, top) => ({ left, top, width: 600 });
const STORY = `<div data-slot="documentation-prose">
  <p id="a">The first paragraph fits.</p>
  <p id="b">The second paragraph runs over the foot of the page.</p>
  <p id="c">The third paragraph is on the next page.</p>
</div>`;
const STORY_LINES = {
  a: [line(COLUMN_ONE, 3000)],
  b: [line(COLUMN_ONE, 4360), line(COLUMN_ONE, 4383), line(COLUMN_TWO, 3443)],
  c: [line(COLUMN_TWO, 3500)],
};

test("DG-255: Paged.js's own edge misses the next column's lines (the cause of the lost text)", () => {
  // `findOverflow` in Paged.js 0.4.3: `left >= Math.round(bounds.right + gap)`.
  assert.equal(COLUMN_TWO >= Math.round(PAGE.right + PAGE.gap), false);
});

test("DG-255: the overflow starts at the first line past the page's foot, mid-paragraph", () => {
  const { document, rendered, probe, asked } = laidOut(STORY, {
    lines: STORY_LINES,
    breaks: { b: 21, c: 0 },
  });
  const overflow = M.pageOverflow(undefined, rendered, PAGE, PAGE.gap, probe);
  const b = document.getElementById("b");
  assert.ok(overflow, "an overflow is found");
  assert.equal(overflow.startContainer, b.firstChild);
  assert.equal(overflow.startOffset, 21);
  // It runs to the end of the page, so the rest of the paragraph and what follows move on.
  assert.match(
    overflow.toString(),
    /^runs over the foot of the page\.[\s\S]*The third paragraph/,
  );
  // Paged.js's own word break, asked with the edge one pixel early and whole pixels.
  assert.deepEqual(asked, [
    { id: "b", end: Math.floor(PAGE.right + PAGE.gap - 1), vEnd: 4414 },
  ]);
});

test("DG-255: a later overflow found by Paged.js gives way; an earlier or equal one stands", () => {
  const { document, rendered, probe } = laidOut(STORY, {
    lines: STORY_LINES,
    breaks: { b: 21, c: 0 },
  });
  // Paged.js found the third paragraph (wholly in the next column) but not the second's tail.
  const later = document.createRange();
  later.setStartBefore(document.getElementById("c"));
  later.setEndAfter(rendered.lastChild);
  const found = M.pageOverflow(later, rendered, PAGE, PAGE.gap, probe);
  assert.equal(found?.startContainer, document.getElementById("b").firstChild);
  assert.equal(found?.startOffset, 21);
  // Found from the first paragraph on, or at the very same letter: Paged.js's overflow stands.
  const earlier = document.createRange();
  earlier.setStartBefore(document.getElementById("a"));
  earlier.setEndAfter(rendered.lastChild);
  assert.equal(
    M.pageOverflow(earlier, rendered, PAGE, PAGE.gap, probe),
    undefined,
  );
  const same = document.createRange();
  same.setStart(document.getElementById("b").firstChild, 21);
  same.setEndAfter(rendered.lastChild);
  assert.equal(
    M.pageOverflow(same, rendered, PAGE, PAGE.gap, probe),
    undefined,
  );
});

test("DG-255: nothing past the page, or only text kept whole, leaves Paged.js's answer", () => {
  const fits = laidOut(STORY, {
    lines: {
      a: [line(COLUMN_ONE, 3000)],
      b: [line(COLUMN_ONE, 3100)],
      c: [line(COLUMN_ONE, 3200)],
    },
    breaks: {},
  });
  assert.equal(
    M.pageOverflow(undefined, fits.rendered, PAGE, PAGE.gap, fits.probe),
    undefined,
  );
  assert.deepEqual(fits.asked, []);
  // A paragraph inside a kept-whole block (a card) is never cut; the next text starts the
  // overflow, before its first letter when the whole text is past the page.
  const kept = laidOut(
    `<div id="card"><p id="b">A card runs over.</p></div><p id="c">Next.</p>`,
    {
      lines: {
        b: [line(COLUMN_ONE, 4383), line(COLUMN_TWO, 3443)],
        c: [line(COLUMN_TWO, 3500)],
      },
      breaks: { b: 7, c: 0 },
      kept: ["card"],
    },
  );
  const overflow = M.pageOverflow(
    undefined,
    kept.rendered,
    PAGE,
    PAGE.gap,
    kept.probe,
  );
  const c = kept.document.getElementById("c");
  assert.equal(overflow?.startContainer, c);
  assert.equal(overflow?.startOffset, 0);
  assert.deepEqual(
    kept.asked.map((entry) => entry.id),
    ["c"],
  );
});

test("artwork inside a band sits in the band: its corners, its side bleed, the page's width share", () => {
  assert.deepEqual(
    M.bandArtStyle({ at: "top-right", size: 0.6, bleed: true }),
    {
      top: "0",
      right: "-18mm",
      width: "126mm",
    },
  );
  assert.deepEqual(
    M.bandArtStyle({ at: "bottom-left", size: 0.5, bleed: false }),
    {
      bottom: "0",
      left: "0",
      width: "105mm",
    },
  );
  assert.equal(
    M.bandArtStyle({ at: "behind-next", size: 1, bleed: false }).width,
    "auto",
  );
  assert.match(M.BASE_FRAME_CSS, /\.atlas-band-art\s*{[^}]*z-index: -1/);
});

test("paper prints white and keeps its colours: every page box is white, the bands print exact", () => {
  assert.match(
    M.BASE_FRAME_CSS,
    /\.pagedjs_pagebox\s*{[^}]*background: oklch\(1 0 0\)/,
  );
  assert.match(
    M.BASE_FRAME_CSS,
    /@media print\s*{\s*html,\s*body\s*{[^}]*background: oklch\(1 0 0\) !important/,
  );
  assert.match(
    M.BASE_FRAME_CSS,
    /\[data-print-bleed="band"\][^{]*{[^}]*print-color-adjust: exact/,
  );
  assert.match(
    M.BASE_FRAME_CSS,
    /\.pagedjs_page\[data-atlas-design="whitepaper"\]\[data-atlas-band-bottom\][^{]*{[^}]*visibility: hidden/,
  );
});

// ── DG-255: the contents entry of an FAQ question ───────────────────────────────────────

test("DG-255: an FAQ question's contents entry is its words, without the Q drawn before it", () => {
  const faq = renderToStaticMarkup(
    h(
      M.FaqBlock,
      { attributes: { style: "list" }, keys: ["sources"] },
      h(
        M.FaqItem,
        {
          item: { key: "sources", depth: 2 },
          question: "How many data sources feed the model?",
        },
        h("p", null, "Nearly fifty."),
      ),
    ),
  );
  // Drawn as `printDocument` draws it: on a surface hidden from screen readers.
  const document = dom(
    `<div aria-hidden="true"><article data-slot="document-print-body"><h3 id="questions">Questions</h3>${faq}</article></div>`,
  );
  // The question is drawn with its mark, which only the eye reads.
  assert.match(faq, /<span aria-hidden="true"[^>]*>Q<\/span>/);
  const body = document.querySelector('[data-slot="document-print-body"]');
  assert.deepEqual(
    M.printHeadings(body).map(({ level, text }) => ({ level, text })),
    [
      { level: 3, text: "Questions" },
      { level: 4, text: "How many data sources feed the model?" },
    ],
  );
});
