// DG-473 milestone 1 (stage 0): the illustration skill offers an object-figure family, chosen
// first, with a concept step and one plan message of three concepts before any file. The
// explanation and technical-assembly routes stay, and nothing teaches a capability Atlas cannot
// host yet (figure model, live figures; the line profile since DG-473 stage 1) or names an outside project.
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
    read(`${SKILL}/references/line-look.md`),
    plan,
  ].join("\n");
  assert.doesNotMatch(
    all,
    /figure model|live figure|turn and zoom|host contract/i,
  );
  assert.match(all, /do not promise motion|Do not promise motion/);
  assert.doesNotMatch(all, /\bspike\b/i);
});

// DG-473 milestone 2 (stage 1): the line profile is taught by name, with its tones, crease, plate,
// camera and audit rules, and an object figure is drawn in it.
test("the skill teaches the line profile and routes object figures to it", () => {
  const look = read(`${SKILL}/references/line-look.md`);
  assert.match(look, /atlas-line\/1/);
  for (const tone of ["ink-edge", "ink-mid", "ink-mark", "accent-side"])
    assert.match(look, new RegExp(tone), tone);
  assert.match(look, /crease/i);
  assert.match(look, /5:4 plate/);
  assert.match(look, /2:1/);
  assert.match(look, /## The audit refuses/);
  assert.match(look, /dense: true/);
  assert.match(skill, /references\/line-look\.md/);
  assert.match(skill, /themeProfile: "atlas-line\/1"/);
  assert.match(read(`${SKILL}/references/object-figures.md`), /line-look\.md/);
  assert.match(plan, /still in the line look/);
  assert.equal(
    look.replace(/^<!--[^\n]*-->\n\n/, ""),
    read(".claude/skills/atlas-illustration/references/line-look.md"),
    "the repository copy says the same",
  );
});
