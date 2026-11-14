// A pack check (docs/organization-pack.md, "Checks"), DG-357: with the neutral pack active the
// starter content's document templates are the base's two and this pack's whitepaper, and the
// whitepaper asks for the whitepaper document design. The core tests that round-trip every
// document template (scripts/tests/document-editor-round-trip.test.mjs,
// scripts/tests/preview-comments.test.mjs) read whatever the starter content holds; this check
// names what this pack makes it hold.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { layeredWorkspace } from "../../../scripts/tests/helpers/layered-workspace.mjs";

test("the document templates are the base's two and the neutral whitepaper", () => {
  const templates = join(layeredWorkspace(), "templates");
  assert.deepEqual(
    readdirSync(templates)
      .filter((file) => file.endsWith(".md") && !file.endsWith(".story.md"))
      .sort(),
    ["customer-story.md", "solution-design.md", "whitepaper.md"],
  );
  const whitepaper = readFileSync(join(templates, "whitepaper.md"), "utf8");
  assert.match(whitepaper, /^---\ndesign: whitepaper\n/);
  assert.match(whitepaper, /^:::lead$/m);
  assert.match(whitepaper, /^\[\^1\]: /m);
  assert.match(whitepaper, /^:::band\{tone="dark"\}$/m);
  // The neutral wording names no vendor and links nowhere.
  assert.doesNotMatch(whitepaper, /https?:\/\//);
});

test("the story designs the starter content holds are the neutral corporate design only", () => {
  assert.deepEqual(
    readdirSync(join(layeredWorkspace(), "templates")).filter((file) =>
      file.endsWith(".story-template.yaml"),
    ),
    ["corporate.story-template.yaml"],
  );
});
