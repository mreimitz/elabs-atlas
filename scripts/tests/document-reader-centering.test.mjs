import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cssFrame } from "./helpers/reader-frame-css.mjs";

const css = readFileSync(
  new URL("../../src/managed/document-web/web-grid.css", import.meta.url),
  "utf8",
);

test("prose and wide content stay centred in the available reader without empty rails or lanes", () => {
  for (const width of [
    320, 390, 648, 760, 959, 960, 1039, 1040, 1207, 1208, 1392, 1718, 2000,
  ]) {
    const frame = cssFrame(css, width);
    assert.ok(
      Math.abs((frame.textStart + frame.textEnd) / 2 - width / 2) <= 1,
      `${width}px: prose is centred in the reader`,
    );
    assert.ok(
      Math.abs((frame.wideStart + frame.wideEnd) / 2 - width / 2) <= 1,
      `${width}px: wide content shares the prose centre`,
    );
    assert.equal(
      frame.rail,
      false,
      `${width}px: navigation does not reserve a left column`,
    );
    assert.equal(frame.lane, false, `${width}px: no empty note lane`);
    assert.ok(frame.text <= 632 && frame.text >= Math.min(632, width - 40));
    assert.equal(frame.total, width, `${width}px: no horizontal overflow`);
  }
});
