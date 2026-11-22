/**
 * DG-284 (RS-24 §4, acceptance A02): the reading place kept between Web and Pages and across
 * tabs: taken from the first block reaching below the chrome, found again by its identity in the
 * other view, else the nearest heading before it, else the start (Overview).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { anchorAt, placeOf, landmarksOf, landmarkKey } = (
  await runnerImport(`${root}src/managed/reading-anchor.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const h = (key, top, height = 30) => ({ kind: "h", key, top, height });
const b = (key, top, height = 100) => ({ kind: "b", key, top, height });

test("the anchor is the first block reaching below the reading line, with how far into it", () => {
  const marks = [
    h("H1", -400),
    b("P1", -360, 200),
    h("H2", -120),
    b("P2", -80, 200),
  ];
  const anchor = anchorAt(marks, 20);
  assert.equal(anchor.blockKey, "P2");
  assert.equal(anchor.fractionalOffset, 0.5);
  assert.deepEqual(anchor.before, ["H2", "H1"]);
  assert.equal(anchor.headingId, "H2");
  assert.equal(anchorAt([], 20), null);
});

test("the same block in the other view comes back to the reading line at the same fraction", () => {
  const anchor = {
    blockKey: "P2",
    fractionalOffset: 0.25,
    before: ["H2", "H1"],
  };
  const pages = [
    h("H1", 900),
    b("P1", 1000, 400),
    h("H2", 1500),
    b("P2", 1600, 80),
  ];
  assert.deepEqual(placeOf(anchor, pages), { top: 1620, found: "block" });
});

test("a block that is gone falls back to the nearest heading before it, then to the start", () => {
  const anchor = {
    blockKey: "gone",
    fractionalOffset: 0.5,
    before: ["H2", "H1"],
  };
  assert.deepEqual(placeOf(anchor, [h("H1", 100), b("P1", 200)]), {
    top: 100,
    found: "heading",
  });
  assert.deepEqual(placeOf(anchor, [b("other", 0)]), {
    top: null,
    found: "overview",
  });
  // A paragraph that reads like a heading is not the heading.
  assert.equal(
    placeOf({ ...anchor, before: ["X"] }, [b("X", 40)]).found,
    "overview",
  );
});

test("drawn blocks are known by include, kind, first words and occurrence; chrome and continued fragments are not blocks", () => {
  const dom = new JSDOM(`<section id="s">
    <nav data-slot="web-section-menu"><h2>Menu</h2></nav>
    <h2 class="sr-only">Preview</h2>
    <h2>Getting   started</h2>
    <p>Same words</p>
    <ul><li><p>Item one</p></li></ul>
    <p>Same words</p>
    <div data-embed-offset="120"><h2>Getting started</h2><p>Same words</p></div>
    <p data-split-from="x">Same words continued</p>
    <p style="display:none"></p>
  </section>`);
  const { document } = dom.window;
  const scroller = document.getElementById("s");
  let y = 0;
  for (const element of scroller.querySelectorAll("*"))
    element.getBoundingClientRect = function () {
      const top = (y += 10);
      return {
        top,
        bottom: top + 10,
        height: 10,
        width: 100,
        left: 0,
        right: 100,
      };
    };
  scroller.getBoundingClientRect = () => ({
    top: 0,
    bottom: 800,
    height: 800,
    width: 100,
  });
  const keys = landmarksOf(scroller).map((mark) => mark.key);
  assert.deepEqual(keys, [
    landmarkKey(null, "h", "getting started", 0),
    landmarkKey(null, "b", "same words", 0),
    landmarkKey(null, "b", "item one", 0),
    landmarkKey(null, "b", "same words", 1),
    landmarkKey("120", "h", "getting started", 0),
    landmarkKey("120", "b", "same words", 0),
  ]);
});

test("DG-375: the outline rail's entries are chrome, never a reading place", () => {
  const dom = new JSDOM(`<section id="s">
    <div data-slot="web-outline"><nav><ol>
      <li><button>01 Getting started</button><ol><li><button>Details</button></li></ol></li>
    </ol><p>40% read · 3 min left</p></nav></div>
    <h2>Getting started</h2>
    <p>Words</p>
  </section>`);
  const scroller = dom.window.document.getElementById("s");
  let y = 0;
  for (const element of scroller.querySelectorAll("*"))
    element.getBoundingClientRect = function () {
      const top = (y += 10);
      return { top, bottom: top + 10, height: 10, width: 100 };
    };
  scroller.getBoundingClientRect = () => ({
    top: 0,
    bottom: 800,
    height: 800,
    width: 100,
  });
  assert.deepEqual(
    landmarksOf(scroller).map((mark) => mark.key),
    [
      landmarkKey(null, "h", "getting started", 0),
      landmarkKey(null, "b", "words", 0),
    ],
  );
});
