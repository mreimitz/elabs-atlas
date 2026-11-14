/** DG-103: node --test scripts/tests/managed-starters.test.mjs */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { managedStarters, starterDocument } = (
  await runnerImport(`${root}/src/managed/bundled-starters.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("DG-103: hosted New diagram lists the shipped starters of every implemented kind, blank first", () => {
  const groups = managedStarters();
  assert.deepEqual(
    groups.map((g) => g.kind),
    [
      "architecture",
      "sequence",
      "marketecture",
      "process",
      "erd",
      "tree",
      "illustration",
    ],
  );
  for (const group of groups) {
    assert.equal(group.entries[0].id, "blank", group.kind);
    assert.ok(
      group.entries.every((e) => e.origin === "starter"),
      group.kind,
    );
  }
  const process = groups.find((g) => g.kind === "process");
  assert.ok(
    process.entries.some((e) => e.id === "approval" && e.label === "Approval"),
  );
});

test("DG-103: a starter document carries the title and its own dialect version", () => {
  const groups = managedStarters();
  const approval = groups
    .find((g) => g.kind === "process")
    .entries.find((e) => e.id === "approval");
  const doc = starterDocument(approval, "process", "Purchase flow");
  assert.equal(doc.schemaVersion, "2");
  assert.match(doc.yaml, /^title: "?Purchase flow"?$/m);
  assert.doesNotMatch(doc.yaml, /starter-label/);
  const blank = groups.find((g) => g.kind === "architecture").entries[0];
  assert.equal(starterDocument(blank, "architecture", "A").schemaVersion, "1");
});
