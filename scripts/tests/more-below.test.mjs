/**
 * DG-329: a short scroller's edge. `moreBelow` says whether more is below it; `edgeInWords` (P28)
 * says where a list held to a room should end so the fade at its edge falls on a row's words,
 * never on a name or in the gap between rows. The rows are the slide kinds' as measured in the
 * browser harness at the widths where they wrap differently.
 * Run: node --test scripts/tests/more-below.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { moreBelow, edgeInWords, holdEdgeInWords } = (
  await runnerImport(`${root}/src/home/more-below.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** A row from its top: a 20 px name, then `lines` description lines of 18 px. */
const row = (top, lines) => ({
  bottom: top + 20 + 18 * lines,
  nameBottom: top + 20,
  lines: Array.from({ length: lines }, (_, index) => ({
    top: top + 20 + 18 * index,
    bottom: top + 38 + 18 * index,
  })),
});
const rows = (...shape) => {
  let top = 4;
  return shape.map((lines) => {
    const made = row(top, lines);
    top = made.bottom + 4;
    return made;
  });
};
const height = (list) => list.at(-1).bottom + 4;

test("more is below until the end, with a pixel of slack", () => {
  assert.equal(moreBelow(0, 100, 200), true);
  assert.equal(moreBelow(98, 100, 200), true);
  assert.equal(moreBelow(99, 100, 200), false);
  assert.equal(moreBelow(0, 100, 101), false);
});

test("a list that fits, or whose room already ends in words, keeps its room", () => {
  const wide = rows(1, 2, 1, 2);
  assert.equal(edgeInWords(240, wide, height(wide)), null);
  // 1280 px: the fourth name shows, its first line fades.
  assert.equal(edgeInWords(180, wide, height(wide)), 180);
  // A phone: the third row's first line fades.
  const phone = rows(2, 2, 2, 2);
  assert.equal(edgeInWords(160, phone, height(phone)), 160);
});

test("a room whose fade lands on a row's last line keeps the room (820 to 940 px, P33)", () => {
  const list = rows(2, 2, 2, 2);
  // The third row ends at 180, the room's edge; the fade's middle, 10 px up, is in the glyphs of
  // its last line, which fades, rather than the list ending mid-row 10 px short over whole words.
  assert.equal(list[2].bottom, 180);
  assert.equal(edgeInWords(180, list, height(list)), 180);
});

test("a room whose fade would fall in the leading under a line ends where it falls in the glyphs", () => {
  const list = rows(2, 2, 2, 2);
  // The third row's first line runs 144 to 162; a room of 170 puts the fade's middle at 160, in
  // the leading under that line's glyphs (their band is 148.5 to 157.5), so the list ends 2.5 px
  // short, the middle at the foot of the glyphs, mid-row.
  const line = list[2].lines[0];
  assert.deepEqual(line, { top: 144, bottom: 162 });
  const edge = edgeInWords(170, list, height(list));
  assert.equal(edge, 167.5);
  assert.equal(edge - 10, line.bottom - 18 / 4);
});

test("a room ending on a name, with no row to end in mid-row near it, ends in the words above (944 to 955 px)", () => {
  const list = rows(1, 2, 2, 2);
  // The fourth name stands at 166 to 186; ending mid-row would leave the list 30 px short, so the
  // third row's last line takes the fade in its glyphs, the edge at that row's foot.
  const edge = edgeInWords(180, list, height(list));
  assert.equal(edge, 162);
  assert.equal(edge, list[2].bottom);
  assert.ok(edge - 10 >= list[2].lines[1].top + 18 / 4);
});

test("a narrow window's one-line rows end in the last line above the name (405 to 585 px)", () => {
  const list = rows(1, 2, 1, 2);
  assert.equal(edgeInWords(160, list, height(list)), 144);
});

test("rows with no line to hold the fade keep the room", () => {
  const names = [{ bottom: 24, nameBottom: 24, lines: [] }, row(28, 0)];
  assert.equal(edgeInWords(20, names, 60), null);
});

/**
 * DG-329 P40: a body in a browser with no `checkVisibility` (Safari before 17.4; jsdom has none
 * either). jsdom has no layout, so each line's box is given: a text's line runs 18 px down from its
 * paragraph's `data-top`. The body's room is 100 px, its fade's middle at 90, between the lines at
 * 60 and 110; a fourth paragraph, at 85, would hold the middle were it drawn.
 */
function textBody(hidden) {
  const { window } = new JSDOM(
    `<!doctype html><div id="body" style="width: 200px">
      <p data-top="0">One</p><p data-top="30">Two</p><p data-top="60">Three</p>
      ${hidden}
      <p data-top="110">Four</p>
    </div>`,
  );
  delete window.Element.prototype.checkVisibility;
  delete window.HTMLElement.prototype.checkVisibility;
  window.Range.prototype.getClientRects = function () {
    const top = Number(this.startContainer.parentElement.dataset.top);
    return [
      { top, bottom: top + 18, left: 0, right: 40, width: 40, height: 18 },
    ];
  };
  const body = window.document.getElementById("body");
  body.getBoundingClientRect = () => ({
    top: 0,
    bottom: 100,
    left: 0,
    right: 200,
    width: 200,
    height: 100,
  });
  Object.defineProperty(body, "clientHeight", { value: 100 });
  Object.defineProperty(body, "scrollHeight", { value: 130 });
  return { body, window };
}

test("P40: without checkVisibility the body's edge still lands on a drawn line, by its styles", () => {
  for (const hidden of [
    `<p data-top="85" style="visibility: hidden">Hidden</p>`,
    `<p data-top="85" style="opacity: 0">Clear</p>`,
    `<div style="display: none"><p data-top="85">Gone</p></div>`,
  ]) {
    const { body, window } = textBody(hidden);
    assert.equal(typeof body.checkVisibility, "undefined");
    assert.equal(typeof window.Element.prototype.checkVisibility, "undefined");
    assert.doesNotThrow(() => holdEdgeInWords(body, "text"), hidden);
    // The middle at the foot of the glyphs of "Three" (60 to 78): 78 - 18 / 4 + 10.
    assert.equal(body.style.maxHeight, "83.5px", hidden);
  }
  // Drawn, the paragraph at 85 holds the middle: the body keeps its room.
  const { body } = textBody(`<p data-top="85">Shown</p>`);
  holdEdgeInWords(body, "text");
  assert.equal(body.style.maxHeight, "");
});

/**
 * A browser's own `checkVisibility`, as far as this asks: with `opacityProperty` it answers no for a
 * zero opacity on the element or on any ancestor, up to the page's root.
 */
function giveCheckVisibility(window) {
  const clear = (element, opacity) => {
    if (!element) return true;
    const style = window.getComputedStyle(element);
    return (
      style.display !== "none" &&
      !(opacity && parseFloat(style.opacity) === 0) &&
      clear(element.parentElement, opacity)
    );
  };
  window.Element.prototype.checkVisibility = function (options = {}) {
    return (
      clear(this, options.opacityProperty) &&
      window.getComputedStyle(this).visibility !== "hidden"
    );
  };
}

test("a window still fading in has its body's edge set by the body's own lines", () => {
  for (const native of [true, false]) {
    const { body, window } = textBody(
      `<p data-top="85" style="opacity: 0">Clear</p>`,
    );
    if (native) giveCheckVisibility(window);
    // The window's first frame: its opening starts at opacity 0, around the body.
    window.document.body.style.opacity = "0";
    holdEdgeInWords(body, "text");
    // As when the window stands: "Three" holds the fade, and the clear line inside does not.
    assert.equal(body.style.maxHeight, "83.5px", `native ${native}`);
  }
});

test("a loading bar over the real thing, unseen, leaves the edge to the thing's own words", () => {
  // A 32 px bar from 80 to 112 holds the middle (90); the label it stands for, at 92, does not.
  const bar = (inside) => {
    const { body, window } = textBody(
      `${inside}<div data-slot="skeleton"></div></div>`,
    );
    window.document.querySelector(
      "[data-slot=skeleton]",
    ).getBoundingClientRect = () => ({
      top: 80,
      bottom: 112,
      left: 0,
      right: 160,
      width: 160,
      height: 32,
    });
    holdEdgeInWords(body, "text");
    return body.style.maxHeight;
  };
  const label = `<div style="visibility: hidden"><p data-top="92">Open</p></div>`;
  assert.equal(bar(`<div data-edge-stand-in>${label}`), "83.5px");
  // A bar that stands for no known words is itself the line.
  assert.equal(bar(`<div>`), "");
  assert.equal(bar(`<div data-edge-stand-in>`), "");
});
