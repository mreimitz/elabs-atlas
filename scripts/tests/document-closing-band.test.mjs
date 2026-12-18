/**
 * DG-581: a document design decorates the closing band.
 *
 * - The conversion: a zone `on: closing` becomes a `closing` placement rule (art, or a logo that
 *   resolves its theme role as an `every` zone does); no other page's rules take it.
 * - The insertion (`insertClosingArt`): markers at the end of the body's last band, only when
 *   nothing printed follows it (B2); only the last band; through include wrappers; a split band
 *   keeps them in its last part, because they are the band's last children.
 * - The painting (B3): a closing band that also holds the author's own picture draws both as the
 *   band's own pictures, before its text, under it (`print.css`).
 * - The refusals (B5): page bounds on a closing zone, and a closing zone in a story design.
 *
 * The laid-out paged view and PDF are browser work: the walk reaches them (DG-581 log).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { parse } from "yaml";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";
import { validateTemplate } from "../../server/managed/story-template.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-closing-band-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const read = (path) => readFileSync(`${root}/${path}`, "utf8");

const CLOSING_ART = {
  content: { art: "streak-light" },
  on: "closing",
  anchor: "bottom-right",
  size: 0.4,
  bleed: true,
};
const closingRules = () =>
  M.zonePlacements({
    "cover-art": {
      content: { art: "swoosh" },
      on: "cover",
      anchor: "top-right",
    },
    "closing-art": CLOSING_ART,
  });

/** A print body holding `blocks` (HTML) in its prose, as the print view lays it out. */
function printBody(blocks) {
  const { document } = new JSDOM(
    `<!doctype html><body><div data-slot="document-print"><div data-slot="document-print-body"><div data-slot="documentation-prose">${blocks}</div></div></div></body>`,
  ).window;
  return document;
}
const markersIn = (element) =>
  Array.from(element.querySelectorAll('[data-slot="atlas-decoration"]'));
const BAND = (id, inner = "<h2>Talk to us</h2><p>We help.</p>") =>
  `<section id="${id}" data-print-bleed="band">${inner}</section>`;

// ── The conversion ──────────────────────────────────────────────────────────

test("B1: a closing zone becomes a closing rule that only the closing band takes", () => {
  assert.deepStrictEqual(M.zonePlacement(CLOSING_ART), {
    on: "closing",
    art: "design/streak-light",
    at: "bottom-right",
    size: 0.4,
    bleed: true,
  });
  const rules = closingRules();
  assert.deepEqual(
    M.closingPlacements(rules).map((art) => [art.art, art.at, art.rule]),
    [["design/streak-light", "bottom-right", 1]],
  );
  // No other page draws it: not the cover, not a chapter opener, not every page.
  assert.deepEqual(
    M.coverPlacements(rules).map((art) => art.art),
    ["design/swoosh"],
  );
  assert.deepEqual(M.chapterPlacements(2, rules), [[], []]);
  assert.deepEqual(M.everyPagePlacements(1, rules), []);
  assert.deepEqual(M.everyPagePlacements(7, rules), []);
});

test("B1: a closing logo zone resolves its theme role as an every zone does", () => {
  const logo = {
    content: { logo: "inverse" },
    on: "closing",
    anchor: "top-left",
  };
  assert.equal(
    M.zonePlacement(logo, { inverse: "logo-white" })?.art,
    "design/logo-white",
  );
  // A role the theme does not fill draws nothing.
  assert.equal(M.zonePlacement(logo, {}), null);
});

// ── The insertion ───────────────────────────────────────────────────────────

test("B1: the closing art goes to the end of the last band when the band ends the body", () => {
  const document = printBody(
    `<h1>Intro</h1><p>Body.</p>${BAND("closing")}<div data-slot="atlas-pagebreak"></div><p>  </p><span data-slot="atlas-decoration" data-src="design/swoosh"></span>`,
  );
  M.insertClosingArt(document.body, closingRules());
  const band = document.getElementById("closing");
  const markers = markersIn(band);
  assert.equal(markers.length, 1);
  assert.equal(markers[0].getAttribute("data-src"), "design/streak-light");
  assert.equal(markers[0].getAttribute("data-at"), "bottom-right");
  assert.equal(markers[0].getAttribute("data-rule"), "1");
  assert.equal(markers[0].getAttribute("aria-hidden"), "true");
  // Split band: the markers are the band's last children, so its last part holds them.
  assert.equal(band.lastElementChild, markers[0]);
});

test("B2: a band with text, a list, a table or a figure after it gets no closing art", () => {
  for (const after of [
    "<p>A last word.</p>",
    "Loose text",
    "<ul><li>One</li></ul>",
    "<table><tr><td></td></tr></table>",
    '<div data-slot="document-figure"><svg></svg></div>',
    "<figure><img src='x.png' alt=''></figure>",
    "<div data-card></div>",
  ]) {
    const document = printBody(`${BAND("closing")}${after}`);
    M.insertClosingArt(document.body, closingRules());
    assert.equal(markersIn(document.body).length, 0, after);
  }
});

test("B2: only the last band is the closing band, and one in an include at the end counts", () => {
  const document = printBody(`${BAND("first")}<p>Between.</p>${BAND("last")}`);
  M.insertClosingArt(document.body, closingRules());
  assert.equal(markersIn(document.getElementById("first")).length, 0);
  assert.equal(markersIn(document.getElementById("last")).length, 1);

  // A band inside an included document that ends the body; the wrappers print nothing after it.
  const included = printBody(
    `<p>Opening.</p><div data-slot="document-include"><div data-slot="documentation-prose"><p>Included.</p>${BAND("inner")}</div></div><div data-slot="atlas-pagebreak"></div>`,
  );
  M.insertClosingArt(included.body, closingRules());
  assert.equal(markersIn(included.getElementById("inner")).length, 1);

  // Text after the include, outside the band's own parent, still keeps the art off.
  const textAfter = printBody(
    `<div data-slot="document-include">${BAND("inner")}</div><p>After the include.</p>`,
  );
  M.insertClosingArt(textAfter.body, closingRules());
  assert.equal(markersIn(textAfter.body).length, 0);

  // A band nested in a band: the outer one is the closing band.
  const nested = printBody(
    `<section id="outer" data-print-bleed="band"><p>Outer.</p>${BAND("inner")}</section>`,
  );
  M.insertClosingArt(nested.body, closingRules());
  assert.equal(
    nested.getElementById("outer").lastElementChild.dataset.slot,
    "atlas-decoration",
  );
  assert.equal(markersIn(nested.getElementById("inner")).length, 0);
});

test("no closing rule, no body or no band: nothing is inserted", () => {
  const document = printBody(BAND("closing"));
  M.insertClosingArt(
    document.body,
    M.zonePlacements({
      "cover-art": { content: { art: "swoosh" }, on: "cover", anchor: "top" },
    }),
  );
  assert.equal(markersIn(document.body).length, 0);
  const noBand = printBody("<p>Only text.</p>");
  M.insertClosingArt(noBand.body, closingRules());
  assert.equal(markersIn(noBand.body).length, 0);
  const outside = new JSDOM(`<!doctype html><body>${BAND("closing")}</body>`)
    .window.document;
  M.insertClosingArt(outside.body, closingRules());
  assert.equal(markersIn(outside.body).length, 0);
});

// ── The painting ────────────────────────────────────────────────────────────

test("B3: a closing band holding the author's own picture draws both, under the band text", () => {
  const document = printBody(
    `<section id="closing" data-print-bleed="band"><span data-slot="atlas-decoration" data-src="design/swoosh" data-at="top-left" data-size="0.3" data-bleed="false" data-offset="40" aria-hidden="true"></span><h2>Talk to us</h2><p>We help.</p></section>`,
  );
  M.insertClosingArt(document.body, closingRules());
  // The laid-out page around the body, as Paged.js draws it.
  const page = document.createElement("div");
  page.className = "pagedjs_page";
  page.innerHTML =
    '<div class="pagedjs_pagebox"><div class="pagedjs_area"></div></div>';
  page
    .querySelector(".pagedjs_area")
    .append(document.querySelector('[data-slot="document-print"]'));
  document.body.append(page);
  M.paintPageArt(page);
  const band = document.getElementById("closing");
  const art = Array.from(band.querySelectorAll(":scope > img.atlas-band-art"));
  assert.equal(art.length, 2);
  const author = art.find((img) => img.getAttribute("data-offset") === "40");
  const closing = art.find((img) => img.getAttribute("data-rule") === "1");
  assert.ok(author, "the author's picture is drawn");
  assert.ok(closing, "the closing art is drawn, carrying its rule");
  assert.equal(closing.getAttribute("data-at"), "bottom-right");
  // Both pictures come before the band's text, and the frame puts them under it.
  const heading = band.querySelector("h2");
  for (const img of art)
    assert.ok(
      img.compareDocumentPosition(heading) & 4,
      `${img.outerHTML} precedes the text`,
    );
  const css = read("src/managed/document-export/print.css");
  assert.match(
    css,
    /\[data-print-bleed="band"\]\s*>\s*\.atlas-band-art\s*{[^}]*z-index:\s*-1;/,
  );
  assert.match(
    css,
    /\[data-print-bleed="band"\]\s*{[^}]*position:\s*relative;[^}]*isolation:\s*isolate;/,
  );
});

// ── The refusals ────────────────────────────────────────────────────────────

const whitepaper = () =>
  parse(read("tests/fixtures/design/whitepaper.document-design.yaml"));

test("B5: a document design takes on: closing, but no page bounds on it", () => {
  const design = whitepaper();
  design.zones["closing-art"] = { ...CLOSING_ART };
  assert.deepEqual(validateDocumentDesign(design), []);
  for (const bound of [{ "start-page": 2 }, { "end-page": 3 }]) {
    const bounded = whitepaper();
    bounded.zones["closing-art"] = { ...CLOSING_ART, ...bound };
    const problems = validateDocumentDesign(bounded);
    const refusal = problems.find(
      (problem) => problem.path === "/zones/closing-art/on",
    );
    assert.ok(refusal, JSON.stringify(problems));
    assert.equal(refusal.severity ?? "error", "error");
    assert.match(refusal.message, /Zone closing-art/);
    assert.match(refusal.message, /closing band is not a page/);
  }
});

test("B5: a story design refuses on: closing, naming the zone", () => {
  const story = parse(
    read("tests/fixtures/design/corporate.story-template.yaml"),
  );
  assert.deepEqual(
    validateTemplate(story).filter((d) => d.severity === "error"),
    [],
  );
  story.zones = {
    ...(story.zones ?? {}),
    "closing-art": {
      content: { art: "contrail-top" },
      on: "closing",
      anchor: "bottom-right",
    },
  };
  const errors = validateTemplate(story).filter((d) => d.severity === "error");
  const refusal = errors.find((d) => d.path === "/zones/closing-art/on");
  assert.ok(refusal, JSON.stringify(errors));
  assert.equal(refusal.code, "template-reference");
  assert.match(refusal.message, /Zone closing-art/);
  assert.match(refusal.message, /a closing band is a document rule/);
});
