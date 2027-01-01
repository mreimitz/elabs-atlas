// DG-593: what collects `namesWritten` over the tables one approval writes. The approval itself
// (answer, repeat, read) is proved by the database case in managed-table-publishing.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  namesAnswer,
  noteNames,
} from "../../server/managed/review-preparation.mjs";

/** The answer after one attempt whose conversions answered `applied`, in turn. */
function attempt(applied) {
  const state = {};
  for (const one of applied) noteNames(state, one);
  return namesAnswer(state);
}

test("one converted table among several is enough, wherever it comes", () => {
  const yes = { namesWritten: true },
    no = { namesWritten: false };
  for (const applied of [
    [yes, no, no],
    [no, yes, no],
    [no, undefined, yes],
  ])
    assert.deepEqual(attempt(applied), { namesWritten: true });
});

test("with no table converted the answer has no such member", () => {
  for (const applied of [[], [undefined], [{ namesWritten: false }, {}]])
    assert.deepEqual(attempt(applied), {});
});
