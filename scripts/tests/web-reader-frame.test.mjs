/**
 * DG-372 (RS-33 contract 1, "the frame"): the reader's tracks are the fixtures' at every listed
 * width, and the stylesheet draws exactly what `resolveFrame` computes.
 *
 * - `resolveFrame` (`src/managed/document-web/reader-frame.ts`) equals every case of
 *   `tests/fixtures/document-reader/frame/tracks.cases.json`, and `FRAME` equals the frame of
 *   `tokens.json`.
 * - `web-grid.css`, applied for a container width (its container rules evaluated, its template
 *   sized by the grid's track sizing steps: `helpers/reader-frame-css.mjs`), draws the same edges
 *   as `resolveFrame` at the 16 fixture widths and at every width from 320 to 2000 px; its tracks
 *   always add up to the container (no sideways scroll); the margin track exists exactly when
 *   `hasLane` says; the rail column exactly when `hasRail` says.
 * - A column block narrower than 640 px of its own width stacks its columns; columns are exempt
 *   from R2 (`web-layout.ts`).
 *
 * JSDOM has no layout: drawn pixels at the acceptance widths are the hosted walk's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { cssFrame, styledAt } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const CSS = readFileSync(
  `${root}src/managed/document-web/web-grid.css`,
  "utf8",
);
const fixture = (name) =>
  JSON.parse(
    readFileSync(`${root}tests/fixtures/document-reader/frame/${name}`, "utf8"),
  );
const CASES = fixture("tracks.cases.json");
const TOKENS = fixture("tokens.json");
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const EDGES = [
  "pane",
  "rail",
  "lane",
  "textStart",
  "textEnd",
  "laneStart",
  "laneEnd",
  "wideStart",
  "wideEnd",
  "text",
  "laneWidth",
  "wide",
];
const edges = (frame) =>
  Object.fromEntries(EDGES.map((key) => [key, frame[key]]));

test("resolveFrame equals tracks.cases.json at every width, FRAME equals tokens.json", async () => {
  const { FRAME, resolveFrame } = await load(
    "src/managed/document-web/reader-frame.ts",
  );
  assert.deepEqual({ ...FRAME }, TOKENS.frame);
  assert.equal(CASES.length, 16);
  for (const expected of CASES)
    assert.deepEqual(
      resolveFrame(expected.pane),
      expected,
      `${expected.pane}px`,
    );
});

test("web-grid.css draws the fixtures' tracks at the 16 listed container widths", () => {
  for (const expected of CASES) {
    const drawn = cssFrame(CSS, expected.pane);
    assert.deepEqual(edges(drawn), expected, `${expected.pane}px`);
    // Body and wide share one start line; full never runs under the rail.
    assert.equal(
      drawn.textStart + drawn.textEnd,
      drawn.wideStart + drawn.wideEnd,
      `${expected.pane}px: one centre line`,
    );
    assert.equal(
      drawn.fullStart,
      drawn.rail ? TOKENS.frame.rail : 0,
      `${expected.pane}px: full`,
    );
    assert.equal(
      drawn.total,
      expected.pane,
      `${expected.pane}px: no sideways scroll`,
    );
  }
});

test("web-grid.css and resolveFrame agree at every width from 320 to 2000 px", async () => {
  const { resolveFrame, hasLane, hasRail } = await load(
    "src/managed/document-web/reader-frame.ts",
  );
  for (let pane = 320; pane <= 2000; pane += 1) {
    const drawn = cssFrame(CSS, pane);
    assert.deepEqual(edges(drawn), resolveFrame(pane), `${pane}px`);
    assert.equal(
      drawn.total,
      pane,
      `${pane}px: the tracks fill the container, no more`,
    );
    assert.equal(drawn.rail, hasRail(pane), `${pane}px: rail`);
    // The margin track exists exactly with the lane: a margin block takes it, else the body.
    assert.equal(
      drawn.marginColumn,
      hasLane(pane) ? "lane" : "body",
      `${pane}px: a margin block's column`,
    );
    // A block on the full track pads its text back to the text track's edges (DG-568 contract
    // change: it padded back to the wide track's edges; no block stands on the wide track now).
    assert.equal(
      drawn.fullStart + drawn.padStart,
      drawn.textStart,
      `${pane}px: pad start`,
    );
    assert.equal(
      drawn.fullEnd - drawn.padEnd,
      drawn.textEnd,
      `${pane}px: pad end`,
    );
  }
});

test("the reading grid reserves no navigation column and spacing stays role-based", () => {
  const drawn = cssFrame(CSS, 1392);
  assert.equal(drawn.rail, false);
  assert.equal(drawn.lane, false);
  assert.equal(drawn.text, 632);
  assert.equal(drawn.wide, 928);
  assert.equal(drawn.textStart + drawn.textEnd, 1392);
  assert.equal(drawn.wideStart + drawn.wideEnd, 1392);
  const { document, style } = styledAt(
    CSS,
    1392,
    '<div data-presentation="web"><div data-slot="documentation-prose" data-variant="document"></div></div>',
  );
  assert.equal(
    style(
      document.querySelector('[data-slot="documentation-prose"]'),
    ).getPropertyValue("gap"),
    "0",
  );
});

// DG-568 contract change: a column block stands on the text track, and whether its columns stack
// is judged per column (`columnsStack` sets `data-stacked`, web-reader-text-track.test.mjs), no
// longer by a 640 px container query on its own width that stacked every column block on the
// 632 px track; with no wide track there is no R2 exemption either.
test("a column block stands on the text track, stacks by its data-stacked mark, and R2 has nothing to exempt (DG-568)", async () => {
  const markup = (stacked) =>
    `<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><div data-web-block="columns#0" data-role="columns" data-track="body"><div data-slot="atlas-columns" data-stacked="${stacked}" style="grid-template-columns: 1fr 1fr"><div data-slot="atlas-column"></div><div data-slot="atlas-column"></div></div></div></div></div>`;
  const column = (stacked, pane = 1392) => {
    const { document, style } = styledAt(CSS, pane, markup(stacked));
    const block = style(document.querySelector('[data-web-block="columns#0"]'));
    assert.equal(block.getPropertyValue("grid-column"), "body");
    assert.equal(block.getPropertyValue("container"), "");
    return style(
      document.querySelector('[data-slot="atlas-column"]'),
    ).getPropertyValue("grid-column");
  };
  assert.equal(column("true"), "1 / -1", "a stacked grid stacks");
  assert.equal(column("true", 390), "1 / -1");
  assert.notEqual(column("false"), "1 / -1", "side by side on the text track");

  const { layoutWebBody } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const blocks = ["diagram", "image", "columns"].map((role, index) => ({
    id: `${role}#0`,
    role,
    offset: index * 10,
    attributes: {},
    facts: {},
    marks: [],
    children: [],
  }));
  const { placements, report } = layoutWebBody(blocks, { wide: true });
  assert.deepEqual(
    placements.map((p) => [p.block, p.track]),
    [
      ["diagram#0", "body"],
      ["image#0", "body"],
      ["columns#0", "body"],
    ],
  );
  assert.ok(!report.some((entry) => entry.rule === "R2"), "no breakout run");
  assert.ok(!placements.some((p) => "exempt" in p), "no exemption");
});
