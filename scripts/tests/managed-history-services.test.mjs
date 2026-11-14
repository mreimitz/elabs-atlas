import { test } from "node:test";
import assert from "node:assert/strict";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";
test("raw authoring compare does not need renderer/artifact/model assembly for invalid text", () => {
  const before = "\ufeffx: [\r\n# exact  ",
    after = "\ufeffx: [\r\n# changed  \0";
  const result = compareExactTexts({ before, after });
  assert.equal(result.semanticStatus, "unavailable");
  assert.match(result.exactYamlDiff, /No newline at end of file/);
  assert.equal(result.changes[0].path, "$");
  assert.deepEqual(compareExactTexts({ before, after: before }), {
    exactYamlDiff: "",
    changes: [],
    semanticStatus: "unavailable",
  });
});
test("authoring compare exceeds old4096 bound without truncation, keeps neutral labels/CRLF/BOM and rejects overflow", () => {
  const before = "\ufeff# " + "x".repeat(5000) + "  \r\n",
    after = "\ufeff# " + "y".repeat(5000) + "  \r\n";
  const result = compareExactTexts({ before, after });
  assert.ok(result.exactYamlDiff.length > 10000);
  assert.ok(
    result.exactYamlDiff.startsWith("--- before.yaml\n+++ after.yaml\n"),
  );
  assert.ok(result.exactYamlDiff.includes(before));
  assert.ok(result.exactYamlDiff.includes(after));
  assert.throws(
    () =>
      compareExactTexts({
        before: "#" + "x".repeat(1999999),
        after: "#" + "y".repeat(1999999),
      }),
    (e) => e.code === "read-budget-exceeded",
  );
});
