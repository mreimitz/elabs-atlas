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
      drawn.textStart,
      drawn.wideStart,
      `${expected.pane}px: one left edge`,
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
    // A block on the full track pads its text back to the wide track's edges.
    assert.equal(
      drawn.fullStart + drawn.padStart,
      drawn.wideStart,
      `${pane}px: pad start`,
    );
    assert.equal(
      drawn.fullEnd - drawn.padEnd,
      drawn.wideEnd,
      `${pane}px: pad end`,
    );
  }
});

test("the rail is a grid column and the grid has no uniform gap", () => {
  const drawn = styledAt(
    CSS,
    1392,
    '<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"></div></div>',
  );
  const prose = drawn.style(
    drawn.document.querySelector('[data-slot="documentation-prose"]'),
  );
  assert.match(
    prose.getPropertyValue("grid-template-columns").replace(/\s+/g, " "),
    /^\[rail-start\] 248px \[rail-end full-start\]/,
  );
  // JSDOM keeps the shorthand as written: the gap is 0 (spacing is by role).
  assert.equal(prose.getPropertyValue("gap"), "0");
  // The rail is never a margin or a padding on the prose (spike F4).
  for (const property of [
    "margin",
    "margin-left",
    "margin-inline",
    "margin-inline-start",
    "padding",
    "padding-left",
    "padding-inline",
    "padding-inline-start",
  ])
    assert.equal(prose.getPropertyValue(property), "", property);
});

test("a column block stacks below 640 px of its own width, and columns are exempt from R2", async () => {
  const markup =
    '<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><div data-web-block="columns#0" data-role="columns" data-track="wide"><div data-slot="atlas-columns" style="grid-template-columns: 1fr 1fr"><div data-slot="atlas-column"></div><div data-slot="atlas-column"></div></div></div></div></div>';
  const column = (width) => {
    const { document, style } = styledAt(CSS, 1392, markup, {
      "atlas-columns": width,
    });
    const block = style(document.querySelector('[data-web-block="columns#0"]'));
    // JSDOM keeps the shorthand as written.
    assert.equal(
      block.getPropertyValue("container"),
      "atlas-columns / inline-size",
    );
    return style(
      document.querySelector('[data-slot="atlas-column"]'),
    ).getPropertyValue("grid-column");
  };
  assert.equal(column(608), "1 / -1", "a 608 px column block stacks");
  assert.equal(column(639), "1 / -1");
  assert.notEqual(
    column(640),
    "1 / -1",
    "from 640 px its columns stand side by side",
  );
  assert.notEqual(column(928), "1 / -1");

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
  const columns = placements.find(
    (placement) => placement.block === "columns#0",
  );
  // The third breakout in a row: R2 fires, and the column block keeps the wide track.
  assert.equal(
    columns.track,
    "wide",
    "a third breakout in a row: columns keep the wide track",
  );
  assert.equal(columns.exempt, true);
  assert.ok(
    report.some(
      (entry) =>
        entry.block === "columns#0" && entry.rule === "R2" && entry.exempt,
    ),
  );
});
