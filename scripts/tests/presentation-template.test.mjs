import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// The generic guard of the story template. The cases that need the organization's shipped
// manifest and pilot deck run as the pack's own check (pack/<id>/checks/presentation-template).
const root = fileURLToPath(new URL("../../", import.meta.url));

test("the template code, schema and tests name no company and no colour", async () => {
  const company = new RegExp(["q", "lik"].join(""), "i");
  const hex = /#[0-9a-f]{3,8}\b/i;
  for (const file of [
    "server/managed/story-template.mjs",
    "server/managed/story-template.d.mts",
    "server/managed/story-template-schema.mjs",
    "server/managed/story-template-shape.mjs",
    "server/managed/story-template-shape.d.mts",
    "schema/story-template.v1.json",
    "scripts/tests/presentation-template.test.mjs",
    "scripts/tests/helpers/presentation-fixtures.mjs",
  ]) {
    const text = await readFile(`${root}${file}`, "utf8");
    assert.doesNotMatch(text, company, file);
    assert.doesNotMatch(text, hex, file);
  }
});
