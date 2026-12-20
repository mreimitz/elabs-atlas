// DG-608 (C7): the line a design draft's editor shows from the server's count
// (src/design/draft-impact-line.mjs), and the totals the count adds up (design-impact.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { draftImpactLine } from "../../src/design/draft-impact-line.mjs";
import { followerCounts } from "../../server/managed/design-impact.mjs";

const impact = (extra) => ({
  documentId: "00000000-0000-4000-8000-000000000000",
  published: true,
  valid: true,
  follows: 0,
  stays: 0,
  pinned: 0,
  complete: true,
  ...extra,
});

test("the line counts what follows and what is pinned, one or many", () => {
  assert.equal(
    draftImpactLine(impact({ follows: 2, pinned: 1 })),
    "Publishing this changes 2 assets that follow the latest version; 1 is pinned and stays.",
  );
  assert.equal(
    draftImpactLine(impact({ follows: 1, pinned: 3 })),
    "Publishing this changes 1 asset that follows the latest version; 3 are pinned and stay.",
  );
  assert.equal(
    draftImpactLine(impact({ follows: 4 })),
    "Publishing this changes 4 assets that follow the latest version.",
  );
  assert.equal(
    draftImpactLine(impact({ pinned: 1 })),
    "Publishing this changes no asset that follows the latest version; 1 is pinned and stays.",
  );
});

test("assets that stay on an older version are named, one or many (reviewer F3)", () => {
  assert.equal(
    draftImpactLine(impact({ follows: 2, stays: 3, pinned: 1 })),
    "Publishing this changes 2 assets that follow the latest version; 3 stay on their version; 1 is pinned and stays.",
  );
  assert.equal(
    draftImpactLine(impact({ stays: 1 })),
    "Publishing this changes no asset that follows the latest version; 1 stays on its version.",
  );
});

test("a count of only the newest of a kind says at least", () => {
  assert.equal(
    draftImpactLine(impact({ follows: 50, pinned: 2, complete: false })),
    "Publishing this changes at least 50 assets that follow the latest version; 2 are pinned and stay.",
  );
});

test("no line while nothing is known, moves or can be published", () => {
  assert.equal(draftImpactLine(null), null);
  assert.equal(draftImpactLine(undefined), null);
  assert.equal(draftImpactLine(impact({})), null);
  assert.equal(draftImpactLine(impact({ published: false, follows: 3 })), null);
  assert.equal(draftImpactLine(impact({ valid: false, follows: 3 })), null);
});

test("the totals add every group up, complete only when every group is", () => {
  assert.deepEqual(followerCounts(undefined), {
    follows: 0,
    stays: 0,
    pinned: 0,
    complete: true,
  });
  const group = (count, stays, pinned, complete = true) => ({
    count,
    stays,
    pinned,
    complete,
    samples: [],
  });
  assert.deepEqual(
    followerCounts({
      stories: group(2, 1, 1),
      documents: group(3, 0, 2, false),
      diagrams: group(0, 0, 0),
    }),
    { follows: 5, stays: 1, pinned: 3, complete: false },
  );
});
