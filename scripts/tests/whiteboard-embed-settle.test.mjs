// DG-540: a print waits for a placed board's previews (`whiteboard-settle.ts`): the picture must
// be drawn and no tile it shows may still load; a figure note is settled at once, a tile off the
// picture is not waited for, a tile that stays partial counts once it is quiet, and the wait is
// bounded and ends when the figure leaves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { boardDrawing, boardSettled } = (
  await runnerImport(`${root}src/managed/figures/whiteboard-settle.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.MutationObserver = dom.window.MutationObserver;
const { document } = dom.window;

const rect = (left, top, width, height) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

/** A figure with a drawn picture (400 by 200 at the origin) and tiles at the given places. */
function figure(tiles) {
  const element = document.createElement("figure");
  const picture = document.createElement("div");
  picture.setAttribute("data-slot", "board-crop-picture");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.getBoundingClientRect = () => rect(0, 0, 400, 200);
  for (const { state, at } of tiles) {
    const tile = document.createElementNS("http://www.w3.org/2000/svg", "g");
    tile.setAttribute("data-tile-state", state);
    tile.getBoundingClientRect = () => at;
    svg.append(tile);
  }
  picture.append(svg);
  element.append(picture);
  document.body.append(element);
  return element;
}

const inside = rect(10, 10, 100, 60);
const off = rect(900, 10, 100, 60);
const pending = Symbol("pending");
const race = (promise, ms = 30) =>
  Promise.race([
    promise.then(() => "settled"),
    new Promise((resolve) => setTimeout(() => resolve(pending), ms)),
  ]);

test("a board waits for its picture and for every tile it shows", () => {
  const empty = document.createElement("figure");
  assert.equal(boardDrawing(empty), "waiting");
  assert.equal(boardDrawing(figure([])), "settled");
  assert.equal(
    boardDrawing(figure([{ state: "loading", at: inside }])),
    "waiting",
  );
  assert.equal(
    boardDrawing(
      figure([
        { state: "loading", at: off },
        { state: "ready", at: inside },
      ]),
    ),
    "settled",
  );
  assert.equal(
    boardDrawing(
      figure([
        { state: "restricted", at: inside },
        { state: "error", at: inside },
      ]),
    ),
    "settled",
  );
  assert.equal(
    boardDrawing(figure([{ state: "partial", at: inside }])),
    "partial",
  );
  const note = document.createElement("figure");
  note.innerHTML = '<div data-slot="whiteboard-figure-note"></div>';
  assert.equal(boardDrawing(note), "settled");
});

test("the wait ends when the last shown tile has loaded", async () => {
  const element = figure([{ state: "loading", at: inside }]);
  const wait = boardSettled(element, { timeout: 5_000 });
  assert.equal(await race(wait), pending);
  element
    .querySelector("[data-tile-state]")
    .setAttribute("data-tile-state", "ready");
  assert.equal(await race(wait, 200), "settled");
});

test("a partial tile counts once quiet, a stuck one at the bound, a left one at once", async () => {
  const partial = boardSettled(figure([{ state: "partial", at: inside }]), {
    quiet: 40,
    timeout: 5_000,
  });
  assert.equal(await race(partial, 10), pending);
  assert.equal(await race(partial, 200), "settled");
  const stuck = boardSettled(figure([{ state: "loading", at: inside }]), {
    timeout: 40,
  });
  assert.equal(await race(stuck, 200), "settled");
  const away = new AbortController();
  const left = boardSettled(figure([{ state: "loading", at: inside }]), {
    timeout: 5_000,
    signal: away.signal,
  });
  away.abort();
  assert.equal(await race(left, 50), "settled");
});
