/**
 * DG-476 M1: a document embed's override of a figure model's display
 * (`::diagram{figurestyle=… figurehero=…}`). The server grammar takes exactly the dialect's style
 * and hero words; the embed's attributes read them; a figure drawn with an override has its own
 * cache key; the override is laid over the file's own display in the copy the embed compiles
 * (the hero only beside line), and a text that is no figure model is left as it is.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import {
  FIGURE_HEROES,
  FIGURE_STYLES,
} from "../../src/illustration/figure/display.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  `${root}scripts/tests/helpers/figure-embed-display-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const D = "ws/00000000-0000-4000-8000-000000000001"; // a part reference is ws/<uuid>
const codes = (text) =>
  parseDocumentBody(text).diagnostics.map((d) => [
    d.code,
    text.slice(...d.range),
  ]);
const CRATE = readFileSync(
  `${root}src/illustration/figure/models/line-crate.figure.yaml`,
  "utf8",
);

test("the grammar takes each figure style and hero word, and nothing else", () => {
  for (const style of FIGURE_STYLES)
    assert.deepEqual(
      codes(`::diagram{ref="${D}" figurestyle="${style}"}\n`),
      [],
      style,
    );
  for (const hero of FIGURE_HEROES)
    assert.deepEqual(
      codes(`::diagram{ref="${D}" figurehero="${hero}"}\n`),
      [],
      hero,
    );
  const bad = `::diagram{ref="${D}" figurestyle="neon" figurehero="solid-accent"}\n`;
  assert.deepEqual(codes(bad), [
    ["not-in-enum", "neon"],
    ["not-in-enum", "solid-accent"],
  ]);
  // only a diagram embed draws a figure model
  assert.deepEqual(
    codes(`::story{ref="${D}" figurestyle="dots"}\n`).map(([c]) => c),
    ["unknown-prop"],
  );
});

test("the embed's attributes read the override, and drop a word the dialect has not", () => {
  const attrs = (a) => m.figureAttributes({ attributes: { ref: D, ...a } });
  const both = attrs({ figurestyle: "walls", figurehero: "dark-line" });
  assert.equal(both.figureStyle, "walls");
  assert.equal(both.figureHero, "dark-line");
  const odd = attrs({ figurestyle: "neon", figurehero: "x" });
  assert.equal(odd.figureStyle, undefined);
  assert.equal(odd.figureHero, undefined);
});

test("a figure drawn with an override has its own cache key; without one the key is as before", () => {
  const part = {
    documentId: "00000000-0000-4000-8000-000000000201",
    revisionId: "00000000-0000-4000-8000-000000000203",
  };
  const plain = m.figureKey({ part, lens: "technical" }, "light");
  assert.equal(
    m.figureKey({ part, lens: "technical", display: {} }, "light"),
    plain,
  );
  const dots = m.figureKey(
    { part, lens: "technical", display: { style: "dots" } },
    "light",
  );
  assert.equal(dots, `${plain}|d:dots/`);
  const dark = m.figureKey(
    { part, lens: "technical", display: { style: "line", hero: "dark-line" } },
    "light",
  );
  assert.equal(dark, `${plain}|d:line/dark-line`);
});

test("the override is laid over the file's display in the compiled copy only", () => {
  assert.equal(m.withFigureDisplay(CRATE, undefined), CRATE);
  assert.equal(m.withFigureDisplay(CRATE, {}), CRATE);
  const accent = parse(m.withFigureDisplay(CRATE, { style: "accent" }));
  assert.deepEqual(
    accent.display,
    { style: "accent" },
    "the hero only beside line",
  );
  assert.deepEqual(
    accent.figure,
    parse(CRATE).figure,
    "the model is unchanged",
  );
  const own = `${CRATE}display: { style: dots, hero: dark-line }\n`;
  assert.deepEqual(parse(m.withFigureDisplay(own, { style: "line" })).display, {
    style: "line",
    hero: "dark-line",
  });
  const diagram = `diagram: "1"\ntitle: Shop\nnodes:\n  - { id: figure, title: Figure }\n`;
  assert.equal(m.withFigureDisplay(diagram, { style: "dots" }), diagram);
});
