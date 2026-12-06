/**
 * DG-568: a three-column grid gallery stands in one row on the document Web reader's 632 px
 * text track. Its three-column rule's container query must start at or below that width; from
 * 40rem (640 px) a three-tile gallery flowed two and one (walk, 2026-12-06).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(
  new URL("../../src/managed/blocks/whitepaper-blocks.css", import.meta.url),
  "utf8",
);
const TEXT_TRACK_PX = 632;
const REM_PX = 16;

/** Each `@container atlas-gallery (width >= Nrem) { … }` block with its minimum width in px. */
function galleryQueries(source) {
  const found = [];
  const head = /@container atlas-gallery \(width >= ([\d.]+)rem\) \{/g;
  for (let match; (match = head.exec(source));) {
    let depth = 1;
    let at = head.lastIndex;
    while (depth > 0 && at < source.length) {
      if (source[at] === "{") depth += 1;
      else if (source[at] === "}") depth -= 1;
      at += 1;
    }
    found.push({
      min: Number(match[1]) * REM_PX,
      body: source.slice(head.lastIndex, at - 1),
    });
  }
  return found;
}

test("the three-column grid gallery's rule applies on the 632 px text track", () => {
  const threeColumns = galleryQueries(css).filter(
    (one) =>
      /\[data-style="grid"\]\[data-columns="3"\]/.test(one.body) &&
      /repeat\(3,/.test(one.body),
  );
  assert.equal(threeColumns.length, 1, "one three-column grid rule");
  assert.ok(
    threeColumns[0].min <= TEXT_TRACK_PX,
    `three columns start at ${threeColumns[0].min} px, above the ${TEXT_TRACK_PX} px text track`,
  );
});

test("four columns keep their wider threshold (two rows of two on the text track)", () => {
  const fourColumns = galleryQueries(css).filter((one) =>
    /\[data-style="grid"\]\[data-columns="4"\]/.test(one.body),
  );
  assert.equal(fourColumns.length, 1);
  assert.equal(fourColumns[0].min, 40 * REM_PX);
});

test("the strip keeps its expanding panels on the 632 px text track (phone cards only below it)", () => {
  const phone =
    /@container atlas-gallery \(width < ([\d.]+)rem\) \{\s*\.atlas-gallery:not\(\[data-paper\]\)\[data-style="strip"\]/.exec(
      css,
    );
  assert.ok(phone, "the strip's phone query");
  assert.ok(
    Number(phone[1]) * REM_PX <= TEXT_TRACK_PX,
    `the strip stacks below ${Number(phone[1]) * REM_PX} px, at or above the ${TEXT_TRACK_PX} px text track`,
  );
});
