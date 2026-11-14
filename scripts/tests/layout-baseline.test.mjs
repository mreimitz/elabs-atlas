// DG-91 D2 — the layout snapshot that guards the LayoutFamily registry: every frozen corpus file
// and valid dialect fixture, laid out in both directions and both lenses with a deterministic
// node-size stub, hashes to the same value as the code that captured layout.json (main at
// 81d4e1c, before src/layout/families/ existed).
import assert from "node:assert/strict";
import { test, after } from "node:test";
import {
  diffSnapshots,
  flatten,
  layoutInputs,
  loadModules,
  main,
  readBaseline,
  snapshotAll,
} from "../layout-baseline.mjs";

/** The base's own corpus file (scripts/fixtures/kind-baseline/corpus/): there with every pack. */
const BASE_CORPUS = "corpus/examples/clickhouse-cloud-stack.yaml";

const modules = await loadModules();
after(() => modules.close());

test("every input, direction and lens lays out to the committed baseline", async () => {
  const expected = (await readBaseline()).files;
  const actual = await snapshotAll(modules);
  const lines = diffSnapshots(expected, actual);
  assert.deepEqual(
    lines,
    [],
    `${lines.join("\n")}\nIf intended: node scripts/layout-baseline.mjs --update`,
  );
  const inputs = Object.keys(actual);
  // Every input is laid out. The base's own corpus file and fixtures are always among them; how
  // many the active pack adds is that pack's check (pack/<id>/checks/layout-baseline-inputs).
  assert.deepEqual(
    inputs.sort(),
    (await layoutInputs()).map((i) => i.name).sort(),
  );
  assert.ok(inputs.includes(BASE_CORPUS));
  assert.ok(inputs.filter((n) => n.startsWith("fixtures/valid-")).length >= 10);
  // inputs x 2 directions x 2 lenses, none skipped
  assert.equal(flatten(actual).size, inputs.length * 4);
  assert.ok(![...flatten(actual).values()].some((r) => r.skipped));
});

test("the same layouts come out of the LayoutFamily registry", async () => {
  const expected = (await readBaseline()).files;
  const lines = diffSnapshots(expected, await snapshotAll(modules, "family"));
  assert.deepEqual(lines, [], lines.join("\n"));
});

test("the snapshot is deterministic and sensitive to a moved node", async () => {
  const first = await snapshotAll(modules);
  assert.deepEqual(diffSnapshots(first, await snapshotAll(modules)), []);
  const moved = structuredClone(first);
  moved[BASE_CORPUS].technical.LR.hash = "0".repeat(64);
  assert.deepEqual(diffSnapshots(first, moved), [
    `${BASE_CORPUS} · technical · LR: layout changed (same shape: a position, size, handle or route moved)`,
  ]);
});

test("the regenerate path refuses when CI is set", async () => {
  let said = "";
  const code = await main(["--update"], { CI: "true" }, (s) => (said += s));
  assert.equal(code, 2);
  assert.match(said, /Refusing to rewrite the layout baseline: CI is set/);
});
