/**
 * DG-376 (RS-33 decisions D4 and D8): the Web presentation's dense blocks, tinted section, stat
 * callout and pull quote, read from the real renderer's markup (the whitepaper fixture plus a
 * long band, a rule-tone metrics block and a quote, through the body extensions and the Web
 * layout) with the real stylesheets applied in JSDOM. DG-568 (the reader's smaller scale, every
 * block on the text track): text in features and steps is 14/22, band and column text the body's
 * 15/24 (all were 16/26; before DG-376 the 14 px `text-body` role); a stat's number is 56 px over
 * a 17/26 sentence between two hairlines; a quote is 22/30 with its attribution at 13/18; a tinted
 * section has a 12 px radius, the page's body colour and a tint mixed from theme tokens only, and
 * every block in it on the text track.
 * It fails on the old styles, or if a selector no longer matches what the renderer draws.
 * Rendered pixels, contrast and the 480 px height are the browser walk's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { styledAt } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const read = (file) => readFileSync(`${root}${file}`, "utf8");
const BANDS_CSS = read("src/managed/document-web/web-bands.css");
const CSS = [
  ".text-body { font-size: 0.875rem; }",
  read("src/managed/blocks/whitepaper-blocks.css"),
  read("src/managed/document-web/web-grid.css"),
  BANDS_CSS,
].join("\n");
const CSS_GRID_AND_BANDS = [
  read("src/managed/document-web/web-grid.css"),
  BANDS_CSS,
].join("\n");
const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const TEXT = `${read("scripts/tests/fixtures/web-document-contract/05-tracks-whitepaper.md")}

:::band{tone=dark}
A long band with a paragraph. ${words(130)}
:::features{columns=2 layout=grid size=small}
:::feature{title="Inside"}
Feature text inside a tinted section.
:::
:::
:::

:::metrics{tone=rule}
value,label
56,a number with one sentence
:::

:::metrics{columns=4 tone=rule}
value,label
1,one
2,two
3,three
4,four
:::
`;

const entry = () => load("scripts/tests/helpers/web-bands-entry.ts");

async function page() {
  const { DocumentationMarkdown, bodyExtensionsOf, webLayoutExtension } =
    await entry();
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: TEXT,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(TEXT, null, { images: null }),
        webLayoutExtension(TEXT),
      ],
    }),
  );
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${CSS}</style></head><body><div data-slot="markdown-preview" data-presentation="web">${markup}</div></body></html>`,
  );
  const { document } = dom.window;
  return {
    markup: `<div data-slot="markdown-preview" data-presentation="web">${markup}</div>`,
    document,
    style: (element) => dom.window.getComputedStyle(element),
  };
}
const px = (rem) => `${parseFloat(rem) * 16}px`;

// DG-568 contract change: features and steps 14/22, columns and band text 15/24 (all were 16/26).
test("dense text in features and steps is 14/22; column and band text is the body's 15/24 (DG-568)", async () => {
  const { document, style } = await page();
  const dense = ':is([data-slot="atlas-features"], [data-slot="atlas-steps"])';
  for (const [slot, size, leading] of [
    ["atlas-columns", "15px", "24px"],
    ["atlas-features", "14px", "22px"],
    ["atlas-steps", "14px", "22px"],
    ["atlas-band", "15px", "24px"],
  ]) {
    const nodes = [
      ...document.querySelectorAll(
        `[data-slot="${slot}"] :is(p, li):not([data-slot="atlas-lead"] *)`,
      ),
    ].filter(
      (node) =>
        slot === "atlas-features" ||
        slot === "atlas-steps" ||
        !node.closest(dense),
    );
    assert.ok(nodes.length > 0, `${slot} holds text`);
    for (const node of nodes) {
      const s = style(node);
      assert.equal(px(s.fontSize), size, `${slot} ${node.tagName} size`);
      assert.equal(
        px(s.lineHeight),
        leading,
        `${slot} ${node.tagName} leading`,
      );
    }
  }
  const inBand = document.querySelectorAll(
    `[data-slot="atlas-band"] ${dense} p`,
  );
  assert.ok(inBand.length > 0, "a band holds features");
  for (const node of inBand)
    assert.equal(
      px(style(node).fontSize),
      "14px",
      "features in a band stay 14/22",
    );
});

test("a long band is a tinted section: 12 px radius, page ink, a tint from tokens", async () => {
  const { document, style } = await page();
  const tinted = [...document.querySelectorAll("[data-web-block]")].filter(
    (wrapper) => (wrapper.getAttribute("data-flags") ?? "").includes("long"),
  );
  assert.equal(tinted.length, 1, "exactly the long band is marked long");
  const band = tinted[0].querySelector(':scope > [data-slot="atlas-band"]');
  assert.ok(band, "the wrapper holds the band");
  assert.equal(band.getAttribute("data-form"), "tinted");
  assert.equal(style(band).color, "var(--foreground)", "the body colour");
  // The tint sits in the band's ::before, mixed from theme tokens only; no colour literal.
  assert.match(
    BANDS_CSS,
    /\[data-form="tinted"\]::before \{[^}]*border-radius: 0\.75rem;[^}]*background: color-mix\(\s*in oklab,\s*var\(--atlas-band-fill\) 10%,\s*var\(--background\)\s*\);/,
  );
  assert.doesNotMatch(
    BANDS_CSS,
    /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab)a?\(/i,
  );
  assert.doesNotMatch(
    BANDS_CSS,
    /atlas-web-ink|atlas-web-ground/,
    "no token re-capture",
  );
  const bands = [...document.querySelectorAll('[data-slot="atlas-band"]')];
  const others = bands.filter((b) => b !== band);
  assert.ok(others.length >= 2);
  for (const other of others)
    assert.notEqual(
      other.getAttribute("data-form"),
      "tinted",
      "short bands stay bands",
    );
});

test("a long band renders in the page's scheme: no dark scheme, its figures are not on the dark surface", async () => {
  const { document } = await page();
  const bands = [...document.querySelectorAll('[data-slot="atlas-band"]')];
  const tinted = bands.filter((b) => b.getAttribute("data-form") === "tinted");
  assert.equal(tinted.length, 1);
  for (const attribute of [
    "data-theme",
    "data-color-scheme",
    "data-print-bleed",
  ])
    assert.ok(!tinted[0].hasAttribute(attribute), `no ${attribute}`);
  assert.ok(!tinted[0].classList.contains("atlas-wp--on-dark"));
  for (const band of bands.filter((b) => b !== tinted[0]))
    assert.equal(band.getAttribute("data-color-scheme"), "dark", "short band");

  // The component itself: a figure inside reads its surface from the context.
  const { WhitepaperBlock, WebBandFormContext, useFigureDisplay } =
    await entry();
  const Probe = () =>
    h("i", { "data-surface": useFigureDisplay().surface ?? "" });
  const draw = (form) => {
    const band = h(
      WhitepaperBlock,
      { name: "band", attributes: { tone: "dark" } },
      h(Probe),
    );
    return renderToStaticMarkup(
      form ? h(WebBandFormContext.Provider, { value: form }, band) : band,
    );
  };
  assert.match(
    draw("tinted"),
    /data-surface=""/,
    "tinted: not the dark surface",
  );
  assert.doesNotMatch(draw("tinted"), /data-color-scheme/);
  // The Pages view, the PDF and the visual editor have no provider: the band is as before.
  assert.match(draw(null), /data-surface="dark"/);
  assert.match(draw(null), /data-color-scheme="dark"/);
  assert.match(draw("band"), /data-surface="dark"/);
});

// DG-568 contract change: the tinted section stands on the text track, a one-column grid with
// every block in it on that track (its wrapper and band were subgrids of the frame, its wide
// blocks on the wide track).
test("a tinted section stands on the text track, every block in it on that track (DG-568)", async () => {
  const { markup } = await page();
  const prose = (pane) => styledAt(CSS_GRID_AND_BANDS, pane, markup);
  for (const pane of [390, 700, 1100, 1392]) {
    const { document, style } = prose(pane);
    const wrapper = [...document.querySelectorAll("[data-web-block]")].find(
      (w) => (w.getAttribute("data-flags") ?? "").includes("long"),
    );
    assert.equal(wrapper.getAttribute("data-track"), "body", `${pane}px track`);
    assert.equal(
      style(wrapper).getPropertyValue("grid-column"),
      "body",
      `${pane}px wrapper on the text track`,
    );
    const band = wrapper.querySelector(':scope > [data-slot="atlas-band"]');
    const b = style(band);
    assert.equal(b.getPropertyValue("display"), "grid");
    assert.equal(
      b.getPropertyValue("grid-template-columns"),
      "minmax(0, 1fr)",
      `${pane}px band`,
    );
    // The text does not move in: no inline padding on the band.
    assert.match(b.getPropertyValue("padding"), /^2rem 0(px)? 2\.25rem$/);
    const text = band.querySelector(":scope > p");
    const features = band.querySelector(
      ':scope > [data-slot="atlas-features"]',
    );
    assert.ok(features, "the section holds a features block");
    for (const node of [text, features])
      assert.equal(
        style(node).getPropertyValue("grid-column"),
        "1 / -1",
        `${pane}px ${node.tagName} on the text track`,
      );
  }
});

test("the authored fixture is valid in the dialect (a stat is one record, no columns)", () => {
  // `metrics{columns=1}` is refused ("columns of metrics is 2, 3 or 4"); the test must not draw it.
  const added = TEXT.slice(TEXT.indexOf(":::band{tone=dark}\nA long band"));
  const errors = parseDocumentBody(added).diagnostics.filter(
    (d) => d.severity === "error",
  );
  assert.deepEqual(
    errors.map((d) => [d.code, added.slice(d.range[0], d.range[1])]),
    [],
  );
  assert.equal(
    parseDocumentBody(":::metrics{columns=1 tone=rule}\nvalue,label\n1,a\n:::")
      .diagnostics.length > 0,
    true,
    "columns=1 stays invalid, so the guard above can fail",
  );
});

// DG-568 contract change: the sentence is 17/26 (it was 20/28).
test("a stat callout: 56 px number, 17/26 sentence, two hairlines; a four-column strip keeps 56 px", async () => {
  const { document, style } = await page();
  const stats = [
    ...document.querySelectorAll(
      '[data-slot="atlas-metrics"][data-tone="rule"]',
    ),
  ];
  assert.equal(stats.length, 2, "a one-record stat and a four-column strip");
  assert.equal(stats[0].querySelectorAll("dl > div").length, 1);
  assert.equal(stats[1].querySelectorAll("dl > div").length, 4);
  for (const stat of stats) {
    for (const value of stat.querySelectorAll(".atlas-metric__value")) {
      assert.equal(px(style(value).fontSize), "56px");
      assert.equal(px(style(value).lineHeight), "56px");
    }
    for (const sentence of stat.querySelectorAll("dt")) {
      assert.equal(px(style(sentence).fontSize), "17px");
      assert.equal(px(style(sentence).lineHeight), "26px");
    }
  }
  assert.match(
    BANDS_CSS,
    /> dl \{\n {2}border-bottom: 1px solid/,
    "the bottom hairline joins the top one the block draws",
  );
});

// DG-568 contract change: 22/30 with its attribution at 13/18, 19/26 below 40rem (it was 26/36,
// 14/20 and 22/30).
test("a pull quote: 22/30 text, attribution 13/18 (DG-568)", async () => {
  const { document, style } = await page();
  const quote = document.querySelector('[data-slot="atlas-quote"]');
  const text = quote.querySelector(".atlas-quote__text");
  const para = text.querySelector("p");
  const by = quote.querySelector(".atlas-quote__by");
  for (const node of [text, para]) {
    assert.equal(px(style(node).fontSize), "22px");
    assert.equal(px(style(node).lineHeight), "30px");
  }
  assert.equal(px(style(by).fontSize), "13px");
  assert.equal(px(style(by).lineHeight), "18px");
  assert.ok(
    /@container atlas-web \(width < 40rem\) \{[^]*\.atlas-quote__text[^]*font-size: 1\.1875rem;\n {4}line-height: 1\.625rem;/.test(
      BANDS_CSS,
    ),
    "below 40rem the quote is 19/26",
  );
});
