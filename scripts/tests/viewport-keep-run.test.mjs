/**
 * DG-95 E5 refine 4 - the late re-layout's "keep the reader's view" belongs to one full-layout run
 * (claimLateRelayout, src/layout/viewport-keep.ts). The hook itself is not mountable in Node, so
 * the run bookkeeping is modelled here as use-diagram-layout.ts uses it: the full-layout run
 * claims and clears the pending record when it starts; a zone fold's apply never reads it (ERD
 * has no zones, so the browser script cannot trigger a fold).
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "src/layout/viewport-keep.ts"),
  { root, configFile: false, logLevel: "error" },
);

test("only the run for the scheduled key and source claims the late re-layout", () => {
  const pending = { key: 3, source: "A" };
  assert.equal(m.claimLateRelayout(pending, 3, "A"), true);
  assert.equal(m.claimLateRelayout(pending, 4, "A"), false, "another key");
  assert.equal(m.claimLateRelayout(pending, 3, "B"), false, "another source");
  assert.equal(m.claimLateRelayout(null, 3, "A"), false, "nothing scheduled");
});

test("a fold running when the fonts arrive does not consume the late run's decision", () => {
  const ref = { current: null };
  const log = [];
  // The fold's apply takes `late` as its argument (default false): it never touches `ref`.
  const applyRun = (name, late) => log.push([name, late]);
  ref.current = { key: 1, source: "S" }; // fonts arrive during a fold
  applyRun("fold", false);
  const late = m.claimLateRelayout(ref.current, 1, "S"); // the full run starts, claims, clears
  ref.current = null;
  applyRun("full", late);
  assert.deepEqual(log, [
    ["fold", false],
    ["full", true],
  ]);
  assert.equal(
    m.claimLateRelayout(ref.current, 1, "S"),
    false,
    "nothing lingers",
  );
});

test("a stale record is dropped by the next run for another key and cannot leak further", () => {
  const ref = { current: { key: 1, source: "S" } };
  const first = m.claimLateRelayout(ref.current, 2, "T");
  ref.current = null;
  assert.equal(first, false);
  assert.equal(m.claimLateRelayout(ref.current, 1, "S"), false);
});
