// DG-473 milestone 1 (stage 0): the illustration skill offers an object-figure family, chosen
// first, with a concept step and one plan message of three concepts before any file. The
// explanation and technical-assembly routes stay, and nothing names an outside project (the line
// profile since DG-473 stage 1, the figure model since stage 2, live figures since stage 3).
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
  "live-figures.md",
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

test("the skill names no outside source and no longer calls a figure model a still on screen", () => {
  const all = [
    skill,
    ...NEW_REFERENCES.map((f) => read(`${SKILL}/references/${f}`)),
    read(`${SKILL}/references/line-look.md`),
    read(`${SKILL}/references/figure-model.md`),
    plan,
  ].join("\n");
  // DG-473 stage 3 teaches the live figure DG-474 shipped: the stage 2 sentences that kept it a
  // still on screen are gone, and nothing promises the host-only turntable.
  assert.doesNotMatch(all, /do not promise motion/i);
  assert.doesNotMatch(
    all,
    /On screen (an object figure|the figure) is a still/,
  );
  assert.doesNotMatch(
    all,
    /say in the plan message that the figure is a still/,
  );
  assert.doesNotMatch(all, /turntable/i);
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
  assert.match(plan, /a live figure in the line look/);
  assert.match(plan, /image asset: a still in the line look/);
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
  // On the still a hero with on.hover gets only Atlas's hover lift; live, hover shows its state.
  const lift = /`on\.hover` gives (the hero|it) only Atlas's small hover lift/;
  for (const [name, text] of [
    ["figure-model.md", model],
    ["SKILL.md", skill],
    ["hero-and-one-move.md", hero],
  ])
    assert.match(text, lift, `${name} says what hover does on the still`);
  for (const [name, text] of [
    ["figure-model.md", model],
    ["hero-and-one-move.md", hero],
  ])
    assert.match(
      text,
      /hover shows (the hero's|its) `on\.hover` state/,
      `${name} says what hover does live`,
    );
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
    "selection-and-plan.md",
    "live-figures.md",
  ])
    assert.equal(
      read(`${SKILL}/references/${file}`).replace(/^<!--[^\n]*-->\n\n/, ""),
      read(`.claude/skills/atlas-illustration/references/${file}`),
      `${file}: the repository copy says the same`,
    );
});

// DG-473 milestone 4 (stage 3): the skill teaches the live figure DG-474 shipped (the intro, the
// hero's answer, turn and zoom, the keyboard walk, reduced motion), the five styles DG-476 shipped
// with the embed's override, and the host contract DG-475 shipped (a story step drives progress
// and state). The numbers it teaches are the runtime's own, read from its documentation.
test("the skill teaches live figures, their styles and what a host may drive", () => {
  const live = read(`${SKILL}/references/live-figures.md`);
  const model = read(`${SKILL}/references/figure-model.md`);
  const hero = read(`${SKILL}/references/hero-and-one-move.md`);
  const hub = read(`${SKILL}/references/object-figures.md`);
  const runtime = read("docs/illustration-runtime.md");
  for (const [name, text] of [
    ["SKILL.md", skill],
    ["figure-model.md", model],
    ["hero-and-one-move.md", hero],
    ["object-figures.md", hub],
  ])
    assert.match(
      text,
      /\(references\/live-figures\.md\)|\(live-figures\.md\)/,
      `${name} links it`,
    );
  // Where it is live and where it is a picture.
  for (const host of [
    /\| The illustration on the canvas +\| Live/,
    /\| A published page that shows it +\| Live/,
    /\| A story's illustration scene, playing +\| Live/,
    /\| A slide embed with `mode=live`, in Present +\| Live/,
    /\| A document embed +\| A picture/,
    /\| Print, a PDF, exported pictures[^|]*\| A picture/,
    /\| A browser without WebGL[^|]*\| The still/,
  ])
    assert.match(live, host);
  assert.match(
    live,
    /A recipe build has no model, so it stays a still everywhere/,
  );
  // The intro, the hero's answer, turn and zoom, keyboard and touch, reduced motion.
  assert.match(
    live,
    /plays the model's `intro` once: `stack`[^\n]*`draw`[^\n]*`none`/,
  );
  assert.match(live, /Hover shows the hero's `on\.hover` state/);
  assert.match(
    live,
    /leaving returns it to rest, and a click shows its `on\.click` state/,
  );
  assert.match(live, /`tween` \(a fixed 720 ms ease/);
  assert.match(live, /`spring`/);
  assert.match(live, /A click with `hold` returns/);
  assert.match(live, /an elevation of 15 to 60 degrees/);
  assert.match(live, /Zoom is 0\.8 to 2\.5 times/);
  assert.match(live, /springs back to its rest view/);
  assert.match(live, /The arrow keys walk the parts/);
  assert.match(live, /Enter or Space clicks it, and Escape ends the walk/);
  assert.match(live, /there is no intro, every state is reached at once/);
  // The numbers are the runtime's.
  assert.match(
    runtime,
    /within 40 degrees of that \(5 to 85\) and the elevation within 15 to 60/,
  );
  assert.match(runtime, /Zoom is 0\.8 to 2\.5 times/);
  assert.match(runtime, /`tween` \(720 ms/);
  assert.match(runtime, /About 2 s after the release/);
  // Styles: the file's display and the embed's override.
  for (const style of ["line", "accent", "dots", "pencil", "walls"]) {
    assert.ok(live.includes(`\`${style}\``), `live names ${style}`);
    assert.ok(model.includes(`\`${style}\``), `model names ${style}`);
  }
  assert.match(live, /figurestyle=dots/);
  assert.match(live, /figurehero=dark-line/);
  assert.match(model, /`figurestyle`, `figurehero`/);
  assert.match(skill, /`figurestyle`/);
  assert.match(
    model,
    /the style and the hero drawing are the file's `display`/,
  );
  assert.doesNotMatch(
    model,
    /the still always draws the hero in the accent line/,
  );
  // A story drives it; the page owns the words.
  assert.match(live, /`setSceneBeats` with `figure`/);
  assert.match(live, /`\{ progress \}` from 0 to 1/);
  assert.match(live, /`\{ state: \{ part, name \} \}`/);
  assert.match(live, /`name: null` is its rest pose/);
  assert.match(
    live,
    /While a story drives it the figure plays nothing of its own/,
  );
  assert.match(live, /The figure draws no button, caption or text/);
  // What not to promise, and the reduced-motion frame in verifying.
  const not = live.slice(
    live.indexOf("## What not to promise"),
    live.indexOf("## Verifying the motion"),
  );
  assert.ok(not.length > 0, "has the section");
  for (const word of [
    /free spin/,
    /loop, autoplay/,
    /sound/,
    /print/,
    /only `hold` is yours/,
  ])
    assert.match(not, word);
  assert.match(live, /The reduced-motion frame is the still itself/);
  assert.match(hub, /The reduced-motion frame is the still/);
  // The plan message names the style and the intro.
  assert.match(
    plan,
    /style <line \| accent \| dots \| pencil \| walls>, intro <stack \| draw \| none>/,
  );
  // The authoring package carries the new reference.
  assert.match(
    read("mcp/authoring-package.json"),
    /references\/live-figures\.md/,
  );
});
