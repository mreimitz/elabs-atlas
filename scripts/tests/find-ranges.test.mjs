/**
 * DG-484 step 6 (RS-38 contract 4 section 6a): the text ranges the destination marks. For a
 * root element and the question's folded words: every stretch of text whose folded form holds a
 * word, in document order, neighbours that only whitespace separates joined into one mark, text
 * in skipped parts (fields, the asset bar, scripts) left out. Nothing is written into the DOM.
 * On a detached DOM (jsdom).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { findRanges, hiddenInside, inTarget, landingIndex } = (
  await runnerImport(`${root}/src/shell/find-marks/ranges.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { findTargetOf } = (
  await runnerImport(`${root}/src/shell/find-marks/find-target.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function dom(html) {
  const { window } = new JSDOM(
    `<!doctype html><body><div id="root">${html}</div></body>`,
  );
  return window.document.getElementById("root");
}
const texts = (ranges) => ranges.map((range) => range.toString());

test("every occurrence, in document order, folded as the search folds", () => {
  const el = dom(
    "<h2>Disaster Recovery</h2><p>The standby takes over. <b>disaster</b> drills; RÉCOVERY time.</p>",
  );
  const ranges = findRanges(el, ["disaster", "recovery"]);
  assert.deepEqual(texts(ranges), [
    "Disaster Recovery",
    "disaster",
    "RÉCOVERY",
  ]);
  // Document order: each range starts at or after the previous one.
  for (let i = 1; i < ranges.length; i++)
    assert.ok(ranges[i - 1].compareBoundaryPoints(0, ranges[i]) <= 0);
});

test("neighbours separated only by whitespace join; other text keeps them apart", () => {
  const el = dom("<p>disaster   recovery, and disaster-recovery</p>");
  assert.deepEqual(texts(findRanges(el, ["disaster", "recovery"])), [
    "disaster   recovery",
    "disaster",
    "recovery",
  ]);
});

test("a word inside a longer word is found, as the search finds it", () => {
  const el = dom("<p>Only metadata leaves.</p>");
  assert.deepEqual(texts(findRanges(el, ["data"])), ["data"]);
});

test("fields, the asset bar, scripts and marked-off parts are skipped", () => {
  const el = dom(
    '<div data-asset-bar="">Gateway title</div><input value="gateway"><textarea>gateway</textarea>' +
      "<script>gateway()</script><style>.gateway{}</style><div data-find-skip>gateway</div>" +
      "<p>The gateway opens.</p>",
  );
  assert.deepEqual(texts(findRanges(el, ["gateway"])), ["gateway"]);
});

test("no words, or no match: no ranges; the DOM is left as it was", () => {
  const el = dom("<p>Text <em>here</em>.</p>");
  const before = el.innerHTML;
  assert.deepEqual(findRanges(el, []), []);
  assert.deepEqual(findRanges(el, ["absent"]), []);
  findRanges(el, ["here"]);
  assert.equal(el.innerHTML, before);
});

test("characters that fold to several, or none, map back to the right offsets", () => {
  // "é" is two code points under NFD and one in the text: the offsets map back.
  const el = dom("<p>Café crème and cafe</p>");
  assert.deepEqual(texts(findRanges(el, ["cafe"])), ["Café", "cafe"]);
  assert.deepEqual(texts(findRanges(el, ["creme"])), ["crème"]);
});

test("text under a part hidden with visibility, even where a child shows itself again, is not a finding", () => {
  // A diagram canvas keeps a second, hidden canvas (it measures nodes) whose nodes set
  // `visibility: visible` on themselves; nobody sees them, so their labels are not findings.
  const el = dom(
    '<p id="shown">The ledger</p><div style="visibility: hidden"><div style="visibility: visible"><span id="measured">The ledger</span></div></div>',
  );
  const ranges = findRanges(el, ["ledger"]);
  assert.equal(ranges.length, 2);
  const view = el.ownerDocument.defaultView;
  const cache = new Map();
  assert.deepEqual(
    ranges.map((range) => hiddenInside(range, el, view, cache)),
    [false, true],
  );
});

// DG-520: a story's slide draws its scene into an open shadow root (`slide-view.tsx`). Its
// text is part of the asset: marked at the host's place, in document order, with skipped parts
// still skipped, and a part hidden above the host still hides it.
test("text inside an open shadow root is found at its host's place, nested roots included", () => {
  const el = dom(
    '<p>ledger before</p><section id="host"><span>light ledger</span></section><p>ledger after</p>',
  );
  const host = el.querySelector("#host");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    '<h2>Shadow ledger</h2><input value="ledger"><div id="inner"></div>';
  const inner = shadow.getElementById("inner").attachShadow({ mode: "open" });
  inner.innerHTML = "<p>nested ledger</p>";
  const ranges = findRanges(el, ["ledger"]);
  assert.deepEqual(
    ranges.map((range) => range.startContainer.parentNode.textContent),
    [
      "ledger before",
      "Shadow ledger",
      "nested ledger",
      "light ledger",
      "ledger after",
    ],
  );
  assert.ok(ranges.every((range) => range.toString() === "ledger"));
});

test("a part hidden above a shadow host hides the text inside its shadow root", () => {
  const el = dom(
    '<div style="visibility: hidden"><section id="host"></section></div>',
  );
  el.querySelector("#host").attachShadow({ mode: "open" }).innerHTML =
    "<p>The ledger</p>";
  const ranges = findRanges(el, ["ledger"]);
  assert.equal(ranges.length, 1);
  const view = el.ownerDocument.defaultView;
  assert.equal(hiddenInside(ranges[0], el, view, new Map()), true);
});

// Contract 6a: "the first finding is the part the row shows". A route that names a target (a
// section, a focused element) lands on the first finding inside it, even with one above it in
// view; without a finding there, the first in view, else the first.
test("the landing prefers the first finding inside the route's target section", () => {
  const el = dom(
    "<h3>Intro</h3><p>Recovery first.</p>" +
      '<h3 id="target">Failover</h3><p>The plan.</p><h4>Steps</h4><p>recovery inside</p>' +
      "<h3>Later</h3><p>recovery after</p>",
  );
  const ranges = findRanges(el, ["recovery"]);
  assert.deepEqual(texts(ranges), ["Recovery", "recovery", "recovery"]);
  const heading = el.querySelector("#target");
  const target = { heading, root: el };
  assert.deepEqual(
    ranges.map((range) => inTarget(range, target)),
    [false, true, false],
    "a section runs to the next heading of its level or above, its subsections in it",
  );
  const allInView = () => true;
  assert.equal(landingIndex(ranges, target, allInView), 1);
  assert.equal(landingIndex(ranges, null, allInView), 0, "no target: in view");
  const empty = { heading: el.querySelector("h3:last-of-type"), root: el };
  assert.equal(
    landingIndex(
      findRanges(el, ["first"]),
      { heading: el.querySelector("#target"), root: el },
      allInView,
    ),
    0,
    "nothing in the target: the first in view",
  );
  assert.equal(landingIndex(ranges, empty, allInView), 2);
  assert.equal(
    landingIndex(ranges, null, (range) => range === ranges[2]),
    2,
    "no target: the first in view",
  );
  assert.equal(
    landingIndex(ranges, null, () => false),
    0,
  );
});

test("the landing prefers the first finding inside the focused element's drawn nodes", () => {
  const el = dom(
    '<div class="react-flow__node" data-id="gateway">Ledger client</div>' +
      '<div class="react-flow__node" data-id="ledger">The ledger</div>',
  );
  const ranges = findRanges(el, ["ledger"]);
  const target = { elements: [el.querySelector('[data-id="ledger"]')] };
  assert.equal(
    landingIndex(ranges, target, () => true),
    1,
  );
});

test("the route's target: a section's drawn heading, or a focused element's nodes", () => {
  const el = dom(
    '<h3 data-heading-line="1">Intro</h3><p>x</p><h3 data-heading-line="5">Failover</h3>' +
      '<div class="react-flow__node" data-id="api gw">API</div>',
  );
  const path = "atlas:managed:11111111-1111-4111-8111-111111111111";
  const text = "# Intro {#intro}\n\nx\n\n## Failover {#failover}\n";
  const section = findTargetOf(
    el,
    { kind: "doc", path, section: "failover" },
    { path, text },
  );
  assert.equal(section.heading, el.querySelector('[data-heading-line="5"]'));
  assert.equal(section.root, el);
  assert.equal(
    findTargetOf(el, { kind: "doc", path, section: "failover" }, null),
    null,
    "another document's text names no heading here",
  );
  assert.equal(
    findTargetOf(
      el,
      { kind: "doc", path, section: "failover" },
      { path: "atlas:managed:other", text },
    ),
    null,
  );
  assert.equal(
    findTargetOf(el, { kind: "doc", path, section: "absent" }, { path, text }),
    null,
  );
  const focus = findTargetOf(el, { kind: "doc", path, focus: "api gw" }, null);
  assert.deepEqual(focus.elements, [el.querySelector(".react-flow__node")]);
  assert.equal(
    findTargetOf(el, { kind: "doc", path, focus: "absent" }, null),
    null,
  );
  assert.equal(findTargetOf(el, { kind: "doc", path }, null), null);
});

// A text node holding none of the words is passed over before its per-character offset map is
// built: one fold for the whole node, not one per character.
test("a text node without any of the words is folded once, not per character", () => {
  const el = dom(`<p>${"x".repeat(500)}</p><p>gateway</p>`);
  const normalize = String.prototype.normalize;
  let calls = 0;
  String.prototype.normalize = function (...args) {
    calls++;
    return normalize.apply(this, args);
  };
  try {
    assert.deepEqual(texts(findRanges(el, ["gateway"])), ["gateway"]);
  } finally {
    String.prototype.normalize = normalize;
  }
  assert.ok(calls < 50, `folded ${calls} times`);
});
