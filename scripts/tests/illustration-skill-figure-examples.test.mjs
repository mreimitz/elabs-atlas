// DG-473 milestone 3 (stage 2): every figure example the canonical illustration skill shows is a
// valid illustration file. Each YAML block in the skill and its references whose file has a root
// `figure` is checked as the dialect checks a saved file (`checkText`: normalize, validate,
// compile) with zero issues, and built as the hosted figure tools build it (`buildFigure`, the
// path managed-illustration-figure.test.mjs proves equal to the dialect's still) with no
// diagnostic, all four named frames and nothing omitted, and its still passes both audits with
// zero findings. The derived still draws only the
// model's parts, with no floor grid, plinth or background: the claim the line look reference
// makes about the plate.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { buildFigure } from "../../src/illustration/figure/build.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import { FRAME_NAMES } from "../../src/illustration/figure/frames.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = "mcp/skills/atlas-illustrations";
const M = (
  await runnerImport(
    `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const files = [
  `${SKILL}/SKILL.md`,
  ...readdirSync(join(root, SKILL, "references"))
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => `${SKILL}/references/${f}`),
];
/** Every fenced YAML block of the skill whose document has a root `figure`. */
const examples = files.flatMap((file) =>
  [
    ...readFileSync(join(root, file), "utf8").matchAll(
      /^```ya?ml\n([\s\S]*?)^```$/gm,
    ),
  ]
    .map((m, i) => ({ name: `${file} block ${i + 1}`, text: m[1] }))
    .filter(({ text }) => /^figure:/m.test(text)),
);

test("the skill shows at least one figure example, in the figure model reference", () => {
  assert.ok(
    examples.some(({ name }) =>
      name.startsWith(`${SKILL}/references/figure-model.md`),
    ),
    examples.map((e) => e.name).join(", ") || "no figure example",
  );
});

test("every figure example in the skill is a valid illustration file, built with all four named frames", () => {
  assert.ok(examples.length > 0);
  for (const { name, text } of examples) {
    const doc = parse(text);
    assert.equal(doc.diagram, "2", `${name}: diagram "2"`);
    assert.equal(doc.kind, "illustration", `${name}: kind illustration`);
    for (const body of ["elements", "arrows", "scene", "svg"])
      assert.ok(!(body in doc), `${name}: no ${body} beside figure`);
    const checked = M.checkText(text, M.ICON_NAMES);
    assert.deepEqual(checked.issues, [], name);
    const built = buildFigure({ figure: doc.figure, title: doc.title });
    assert.equal(built.ok, true, name);
    assert.deepEqual(built.diagnostics, [], name);
    assert.equal(
      built.svg,
      checked.spec.nodes[0].data.svg,
      `${name}: the hosted build's still is the dialect's`,
    );
    assert.deepEqual(Object.keys(built.frames), [...FRAME_NAMES], name);
    assert.deepEqual(built.omitted, [], name);
    // Every model part is documented in the file's parts.
    for (const part of doc.figure.parts)
      assert.ok(doc.parts?.[part.id]?.title, `${name}: ${part.id} has a title`);
  }
});

test("a figure example's still draws only the model's parts: no floor grid, no plinth, no background", () => {
  assert.ok(examples.length > 0);
  for (const { name, text } of examples) {
    const doc = parse(text);
    const { svg } = buildFigure({ figure: doc.figure, title: doc.title });
    const drawn = new Set(
      [...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]),
    );
    assert.deepEqual(
      [...drawn].sort(),
      doc.figure.parts.map((p) => p.id).sort(),
      `${name}: one drawn part per model part, and nothing else`,
    );
    assert.doesNotMatch(svg, /data-role="decor"/, `${name}: no decor layer`);
    assert.doesNotMatch(
      svg,
      /grid|plinth|floor/i,
      `${name}: no grid or plinth`,
    );
    assert.doesNotMatch(svg, /<rect\b/, `${name}: no background rectangle`);
  }
});

// As illustration-figure-derive.test.mjs audits the round-trip models: the still of every skill
// example passes the native audit and the skill kit's audit with zero findings.
test("every figure example's still passes both audits with zero findings", async () => {
  assert.ok(examples.length > 0);
  const messages = (findings) =>
    findings.map((f) => `${f.rule} ${f.part}: ${f.message}`);
  for (const { name, text } of examples) {
    const doc = parse(text);
    const { svg, sidecar } = buildFigure({
      figure: doc.figure,
      title: doc.title,
    });
    assert.deepEqual(
      messages(auditIllustration(svg, { meta: sidecar }).findings),
      [],
      `${name}: audit-v1 finds nothing`,
    );
    assert.deepEqual(
      messages((await audit(svg, { meta: sidecar })).findings),
      [],
      `${name}: the skill kit audit finds nothing`,
    );
  }
});
