// DG-473 milestone 1 (stage 0): the illustration skill offers an object-figure family, chosen
// first, with a concept step and one plan message of three concepts before any file. The
// explanation and technical-assembly routes stay, and nothing teaches a capability Atlas cannot
// host yet (live figures; the line profile since DG-473 stage 1, the figure model since stage 2) or names an outside project.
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
    read(`${SKILL}/references/figure-model.md`),
    plan,
  ].join("\n");
  // DG-473 stage 2 teaches the figure model; stage 3 (turn, zoom, the assembly intro, the hero
  // response, styles, the host contract) stays untaught.
  assert.doesNotMatch(
    all,
    /live figure|turn and zoom|host contract|assembly intro|intro animation|hero response|\bzoom|figure styles?\b/i,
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

// DG-473 milestone 3 (stage 2): an object figure is written as an atlas-figure/1 model through
// MCP (validate, preview, save the model), the hero's move is a state, and the preview's named
// frames are part of verifying. The stage 1 sentences that sent a bespoke object to a checkout
// are gone; the recipe build is still described for what it is.
test("the skill teaches writing an object figure as a model through MCP, its states and the named frames", () => {
  const model = read(`${SKILL}/references/figure-model.md`);
  const look = read(`${SKILL}/references/line-look.md`);
  const hub = read(`${SKILL}/references/object-figures.md`);
  const hero = read(`${SKILL}/references/hero-and-one-move.md`);
  const table = read(`${SKILL}/references/assembly-table.md`);
  // Linked from the skill, the hub, the hero, the assembly table and the line look.
  for (const [name, text] of [
    ["SKILL.md", skill],
    ["object-figures.md", hub],
    ["hero-and-one-move.md", hero],
    ["assembly-table.md", table],
    ["line-look.md", look],
  ])
    assert.match(text, /figure-model\.md/, `${name} links the figure model`);
  // 1. The model's shape, field by field, and the plan mapped onto it.
  assert.match(model, /atlas-figure\/1/);
  assert.match(model, /schema `atlas-figure` version `1`/);
  for (const field of [
    "intro",
    "hero",
    "parts",
    "mounts: { on, from }",
    "solids",
    "tone",
    "states",
    "clock",
    "dense: true",
    "rrect",
    "circle",
    "polygon",
    "axis",
    "span",
    "crease",
    "marks",
    "repeat",
  ])
    assert.ok(model.includes(`\`${field}`), field);
  assert.match(model, /24 parts and 80 solids/);
  assert.match(model, /\| Mounts on +\| the part's `mounts\.on`/);
  assert.match(model, /\| Arrives from +\| the part's `mounts\.from`/);
  assert.match(
    model,
    /\| Its one move +\| the hero's `states`, and `on\.click`/,
  );
  // Validate first, then preview, then save the model as an illustration file; never the still.
  const order = [
    "1. **Validate.** Call `illustration_validate`",
    "2. **Preview.** Call `illustration_preview`",
    "3. **Save.**",
  ].map((step) => model.indexOf(step));
  assert.ok(
    order.every((i) => i >= 0),
    "the three steps are present",
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    "in order",
  );
  assert.match(model, /`bad-figure`/);
  assert.match(model, /figure\.parts\[2\]\.mounts\.on/);
  assert.match(model, /never send `input` and `figure` together/);
  assert.match(model, /Every refusal of the model is `bad-figure`/);
  assert.match(
    model,
    /is refused as `invalid-request` before any build starts/,
  );
  assert.match(
    model,
    /`diagram_create` \(`folderId`, `title`, `yaml`, `schemaVersion: "2"`\)/,
  );
  assert.match(model, /`diagram_create`/);
  assert.match(model, /never the still, never an SVG/);
  assert.match(model, /do not write an `svg` key/);
  assert.match(skill, /never write an `svg` beside the model/);
  // 2. States: what a state is, at most 4 per part, rest, and the click state.
  assert.match(model, /## States/);
  assert.match(model, /1 to 4 per part/);
  assert.match(
    model,
    /`rest` is the pose every part returns to; it is not a state name/,
  );
  assert.match(model, /The click state is the hero's move, finished/);
  assert.match(hero, /at most 4/);
  // On screen a hero with on.hover gets Atlas's hover lift, not its state's pose.
  const lift =
    /`on\.hover` gives the hero Atlas's small hover lift on screen, not its state's pose/;
  for (const [name, text] of [
    ["figure-model.md", model],
    ["SKILL.md", skill],
    ["object-figures.md", hub],
    ["hero-and-one-move.md", hero],
  ])
    assert.match(text, lift, `${name} says what hover does on screen`);
  // The figure model works through MCP alone: it is not in the checkout-only list.
  const checkout = skill.slice(
    skill.indexOf("## Repository checkout only"),
    skill.indexOf("## Construction and craft"),
  );
  assert.doesNotMatch(checkout, /figure-model\.md/);
  assert.match(hero, /click state/);
  // 3. The named frames and how verifying uses them, with omitted.
  for (const frame of ["assembly-25", "assembly-50", "assembly-75", "click"]) {
    assert.ok(model.includes(`| \`${frame}\``), `${frame} row`);
    assert.ok(hub.includes(`\`${frame}\``), `${frame} in verifying`);
    assert.ok(skill.includes(`\`${frame}\``), `${frame} in the skill`);
  }
  assert.match(model, /`omitted`/);
  assert.match(model, /reason beginning `size:`/);
  assert.match(model, /An omitted frame is not a refusal/);
  assert.match(hub, /Name every frame listed in `omitted` as not checked/);
  assert.match(skill, /the preview's named frames/);
  // 4. The stage 1 sentences that sent a bespoke object to a checkout are replaced; the recipe
  // build is still described.
  const all = [skill, look, hub, hero, table, model].join("\n");
  assert.doesNotMatch(all, /until hosted tools can build one/);
  assert.doesNotMatch(all, /repository-checkout build/);
  assert.doesNotMatch(
    all,
    /An object figure is a still: do not promise motion, hover or click poses\./,
  );
  assert.doesNotMatch(all, /Do not build hover or click poses/);
  assert.match(
    skill,
    /A bespoke object \(up to 24 parts and 80 solids[^)]*\) is modelled through MCP alone/,
  );
  assert.match(look, /\*\*Hosted, as a figure model\.\*\*/);
  assert.match(look, /\*\*Hosted, from recipes\.\*\*/);
  assert.match(look, /A recipe build offers the fixed recipes of the contract/);
  assert.match(
    skill,
    /For a recipe build, supply only the closed declarative `input` object/,
  );
  // The repository copies say the same.
  for (const file of [
    "figure-model.md",
    "line-look.md",
    "object-figures.md",
    "hero-and-one-move.md",
    "assembly-table.md",
  ])
    assert.equal(
      read(`${SKILL}/references/${file}`).replace(/^<!--[^\n]*-->\n\n/, ""),
      read(`.claude/skills/atlas-illustration/references/${file}`),
      `${file}: the repository copy says the same`,
    );
});
