// DG-589: rows read again never put an older value over an edit (src/managed/tables/table-read-guard.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { runnerImport } from "vite";

const { module } = await runnerImport(
  "/src/managed/tables/table-read-guard.ts",
);
const guard = () => {
  let asked = 0;
  const made = module.createReadGuard(() => (asked += 1));
  return { ...made, asked: () => asked };
};

test("an answer with no edit around it is taken", () => {
  const g = guard();
  const holds = g.begin();
  assert.equal(holds(), true);
  assert.equal(g.asked(), 0);
});

test("an edit made while the read runs: the rows are asked for once more", () => {
  const g = guard();
  const holds = g.begin();
  g.edited();
  assert.equal(holds(), false);
  assert.equal(g.asked(), 1);
});

test("a read asked for and answered during a write is not taken, and repeated when the write ends", () => {
  const g = guard();
  g.edited();
  g.saving(true);
  const holds = g.begin();
  assert.equal(holds(), false);
  assert.equal(g.asked(), 0, "not while the write is on its way");
  g.saving(false);
  assert.equal(g.asked(), 1);
  g.saving(true);
  g.saving(false);
  assert.equal(g.asked(), 1, "owed once");
});

test("a newer read takes over what was owed", () => {
  const g = guard();
  g.saving(true);
  assert.equal(g.begin()(), false);
  const next = g.begin();
  g.saving(false);
  assert.equal(g.asked(), 0);
  assert.equal(next(), true);
});
