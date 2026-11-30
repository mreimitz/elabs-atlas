// DG-473 milestone 1 (stage 0): the illustration skill offers an object-figure family, chosen
// first, with a concept step and one plan message of three concepts before any file. The
// explanation and technical-assembly routes stay, and nothing teaches a capability Atlas cannot
// host yet (line profile, figure model, live figures) or names an outside project.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = "mcp/skills/atlas-illustrations";
const read = (file) => readFileSync(join(root, file), "utf8");
const NEW_REFERENCES = [
  "object-figures.md",
  "choosing-the-object.md",
  "hero-and-one-move.md",
  "assembly-table.md",
];
const skill = read(`${SKILL}/SKILL.md`);
const plan = read(`${SKILL}/references/selection-and-plan.md`);

test("the skill chooses the family first and names all three", () => {
  const family = skill.indexOf("## Choose the family first");
  assert.ok(family >= 0, "has the family section");
  assert.ok(family < skill.indexOf("## Hosted path"), "it comes first");
  const text = skill.slice(family, skill.indexOf("## Hosted path"));
  for (const word of ["explanation", "technical assembly", "object figure"])
    assert.match(text, new RegExp(word, "i"), word);
  assert.match(text, /removing every word/);
  assert.match(text, /archetype/);
  assert.match(text, /unchanged/, "the old workflows are kept");
  assert.match(skill.split("\n")[2], /one-object figures/, "description");
});

test("an object figure sends one plan message with three concepts and no file", () => {
  assert.match(skill, /one plan message and no file/);
  assert.match(skill, /three concepts/);
  const start = plan.indexOf("## The object figure plan message");
  assert.ok(start >= 0, "has the object figure plan message");
  const lines = /```text\n([\s\S]*?)```/.exec(plan.slice(start))[1].split("\n");
  const at = (prefix) => lines.findIndex((l) => l.startsWith(prefix));
  const order = [
    "Plan: object figure.",
    "Beside:",
    "Concepts:",
    "Recommended:",
    "Parts (",
    "Metaphor:",
    "Output:",
    "Confirm, or tell me what to change.",
  ].map(at);
  assert.ok(
    order.every((i) => i >= 0),
    "every field is present",
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    "in order",
  );
  assert.equal(lines.filter((l) => /^\s+[123]\. /.test(l)).length, 3);
  assert.match(plan, /Drop any concept that needs a caption/);
  assert.ok(
    plan.indexOf("## Family first") < plan.indexOf("## Selection"),
    "family selection precedes the semantic pattern",
  );
});

test("the new references exist and the skill and the hub link them", () => {
  for (const file of NEW_REFERENCES) {
    assert.ok(existsSync(join(root, SKILL, "references", file)), file);
    assert.ok(
      existsSync(
        join(root, ".claude/skills/atlas-illustration/references", file),
      ),
      `${file} repository copy`,
    );
  }
  const hub = read(`${SKILL}/references/object-figures.md`);
  for (const file of NEW_REFERENCES.slice(1))
    assert.ok(hub.includes(`(${file})`), `hub links ${file}`);
  assert.match(hub, /8 to 12 solids/);
  assert.match(read(`${SKILL}/references/assembly-table.md`), /Mounts on/);
  assert.match(
    read(`${SKILL}/references/hero-and-one-move.md`),
    /exactly one hero/,
  );
});

test("the sentences the proposal changes now say the new thing", () => {
  assert.doesNotMatch(
    read(`${SKILL}/references/repository-authoring.md`),
    /Draw the subject directly, never as a metaphor\./,
  );
  assert.match(
    read(`${SKILL}/references/repository-authoring.md`),
    /For an explanation or an assembly, draw the subject directly/,
  );
  const assemblies = read(`${SKILL}/references/technical-assemblies.md`);
  assert.match(
    assemblies,
    /Do not turn every logical service into fictional hardware\./,
  );
  assert.match(assemblies, /place for a marked metaphor/);
  // DG-471: the line profile is hosted now, so the shaded rule names its two profiles.
  assert.match(
    skill,
    /In the shaded profiles \(`atlas-legacy\/1`, `atlas-brand\/1`\)/,
  );
});

test("the skill teaches nothing Atlas cannot host and names no outside source", () => {
  const all = [
    skill,
    ...NEW_REFERENCES.map((f) => read(`${SKILL}/references/${f}`)),
    plan,
  ].join("\n");
  assert.doesNotMatch(
    all,
    /line look|figure model|live figure|turn and zoom|host contract|crease option/i,
  );
  assert.match(all, /do not promise motion|Do not promise motion/);
  assert.doesNotMatch(all, /\bspike\b/i);
});
