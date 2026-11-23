// DG-239 milestone 2: the illustration skill's dry run sends the plan message before any write.
// Checks both copies of the selection-and-plan reference (the canonical one served over MCP and
// the repository adapter's): the rule comes first, the template and the worked dry run list the
// same fields in the same order and end by asking for confirmation, nothing is written before the
// plan, and the build steps come only after the owner confirms. The dry run's fixture and build
// script must exist, so the worked example stays runnable.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const COPIES = [
  "mcp/skills/atlas-illustrations/references/selection-and-plan.md",
  ".claude/skills/atlas-illustration/references/selection-and-plan.md",
];
const FIXTURES = ".claude/skills/atlas-illustration/fixtures";

/** The plan message's fields, in order; the last line asks for confirmation. */
const FIELDS = [
  "Plan:",
  "Shows:",
  "Parts (",
  "Left out or folded because of the budget:",
  "Focus (the one accent):",
  "Motion:",
  "Output:",
];
const CONFIRM = "Confirm, or tell me what to change.";
/** Anything that writes or builds a file. */
const WRITES =
  /build-all\.mjs|`INPUTS`|\bcapture in\b|\bwrite (?:the|a) file\b/;

const section = (text, heading) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `section "${heading}" exists`);
  const next = text.indexOf("\n## ", start + 1);
  return text.slice(start, next < 0 ? undefined : next);
};
const fence = (text) => {
  const match = /```[a-z]*\n([\s\S]*?)```/.exec(text);
  assert.ok(match, "a fenced plan message");
  return {
    lines: match[1].trim().split("\n"),
    before: text.slice(0, match.index),
    after: text.slice(match.index + match[0].length),
  };
};
const fieldsOf = (lines) => {
  assert.equal(lines.at(-1), CONFIRM, "the plan ends by asking to confirm");
  return lines.slice(0, -1).map((line) => {
    const field = FIELDS.find((one) => line.startsWith(one));
    assert.ok(field, `"${line}" is a plan field`);
    return field;
  });
};

for (const file of COPIES) {
  const text = readFileSync(join(root, file), "utf8");

  test(`${file}: the plan rule comes before any step`, () => {
    const rule = text.indexOf("Run this before any file is written.");
    assert.ok(rule >= 0, "states the rule");
    assert.ok(
      rule < text.indexOf("\n## "),
      "the rule precedes the first section",
    );
  });

  test(`${file}: the template lists every field in order and asks to confirm`, () => {
    const { lines } = fence(section(text, "The plan message"));
    assert.deepEqual(fieldsOf(lines), FIELDS);
  });

  test(`${file}: the worked dry run sends the plan before any write`, () => {
    const dry = section(text, "Worked dry run");
    const { lines, before, after } = fence(dry);
    assert.match(before, /Plan message produced \(and nothing written\):/);
    assert.doesNotMatch(before, WRITES, "nothing is written before the plan");
    assert.deepEqual(
      fieldsOf(lines),
      FIELDS,
      "the plan has the template's fields",
    );
    const confirmed = after.indexOf("After the owner confirms:");
    assert.ok(confirmed >= 0, "the build waits for the owner's confirmation");
    const firstWrite = after.search(WRITES);
    assert.ok(firstWrite > confirmed, "every write follows the confirmation");
    // The dry run names a real fixture and a real build script.
    const fixture = /^Plan: [^(]+\((fixtures\/[\w-]+\.mjs)\)/.exec(
      lines[0],
    )?.[1];
    assert.ok(fixture, "the plan names its fixture");
    assert.ok(
      existsSync(join(root, ".claude/skills/atlas-illustration", fixture)),
      fixture,
    );
    assert.ok(
      existsSync(join(root, FIXTURES, "build-all.mjs")),
      "build-all.mjs exists",
    );
  });
}

test("both copies say the same thing", () => {
  const body = (file) =>
    readFileSync(join(root, file), "utf8")
      .replace(/^<!--[^\n]*-->\n\n/, "")
      .replace(/```text\n/g, "```\n");
  assert.equal(body(COPIES[0]), body(COPIES[1]));
});
