/**
 * DG-260: the browser's reading and writing of a project file
 * (`src/managed/project/project-descriptor.ts`): the tolerant reading the page preview follows,
 * the Form's key writes that keep comments and order and never touch `contributors`, and the
 * slug derived from a name. Pure module only: no browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const project = (
  await runnerImport(`${root}src/managed/project/project-descriptor.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const A = "0b8e2c1a-4f5d-4b6e-8a7c-1d2e3f4a5b6c";
const B = "1c9f3d2b-5a6e-4c7f-9b8d-2e3f4a5b6c7d";
const C = "2d0a4e3c-6b7f-4d8a-8c9e-3f4a5b6c7d8e";
const OWNER = "3e1b5f4d-7c8a-4e9b-9d0f-4a5b6c7d8e9f";

const FULL = `# Atlas project
name: Atlas
slug: atlas
type: software   # what it is
stage: building
summary: Architecture diagrams from YAML.
image: ws/${A}
gallery:
  - ws/${B}
  - ws/${C}
  - ws/${B}
  - not-a-ref
owner: {subject: ${OWNER}}
contributors:
  - {subject: ${A}, since: 2026-10-01}
links:
  - {label: GitHub, url: https://github.com/x/y, kind: github}
  - {label: Odd, url: https://example.com, kind: nope}
tags: [presales, platform, 7]
attributes:
  team: Strategic Presales EMEA
  regions: [emea, apac]
  nested: {a: 1}
`;

test("readProjectDraft reads every key that reads well", () => {
  const draft = project.readProjectDraft(FULL);
  assert.equal(draft.problem, null);
  assert.equal(draft.name, "Atlas");
  assert.equal(draft.slug, "atlas");
  assert.equal(draft.type, "software");
  assert.equal(draft.stage, "building");
  assert.equal(draft.summary, "Architecture diagrams from YAML.");
  assert.equal(draft.image, A);
  assert.equal(draft.about, null);
  // Duplicates and non-references drop out of the preview's list.
  assert.deepEqual(draft.gallery, [B, C]);
  assert.equal(draft.owner, OWNER);
  assert.deepEqual(draft.contributors, [{ subject: A, since: "2026-10-01" }]);
  assert.deepEqual(draft.links, [
    { label: "GitHub", url: "https://github.com/x/y", kind: "github" },
    { label: "Odd", url: "https://example.com", kind: null },
  ]);
  assert.deepEqual(draft.tags, ["presales", "platform"]);
  assert.deepEqual(draft.attributes, [
    ["team", "Strategic Presales EMEA"],
    ["regions", ["emea", "apac"]],
  ]);
});

test("readProjectDraft answers an empty reading with the problem for broken text", () => {
  const broken = project.readProjectDraft("name: [unclosed");
  assert.notEqual(broken.problem, null);
  assert.equal(broken.name, "");
  const list = project.readProjectDraft("- a\n- b\n");
  assert.notEqual(list.problem, null);
  const unknown = project.readProjectDraft("name: X\ntype: robot\nstage: 3\n");
  assert.equal(unknown.problem, null);
  assert.equal(unknown.type, null);
  assert.equal(unknown.stage, null);
});

test("wsId and wsRef convert between references and ids", () => {
  assert.equal(project.wsId(`ws/${A}`), A);
  assert.equal(project.wsId(`ws/${A.toUpperCase()}`), A);
  assert.equal(project.wsId(`catalog/${A}`), null);
  assert.equal(project.wsId("ws/not-a-uuid-at-all-not-a-uuid-at-all"), null);
  assert.equal(project.wsId(42), null);
  assert.equal(project.wsRef(A), `ws/${A}`);
});

test("writeProjectKeys keeps comments, order and the keys it does not write", () => {
  const next = project.writeProjectKeys(FULL, {
    name: "Atlas 2",
    summary: "",
    gallery: [C, B],
  });
  assert.ok(next);
  assert.match(next, /^# Atlas project\n/);
  assert.match(next, /type: software +# what it is/);
  assert.match(next, /^name: Atlas 2$/m);
  assert.doesNotMatch(next, /summary:/);
  assert.match(next, new RegExp(`gallery:\\n  - ws/${C}\\n  - ws/${B}\\n`));
  // Untouched keys stay as written, contributors included.
  assert.match(next, /^contributors:$/m);
  const reread = project.readProjectDraft(next);
  assert.deepEqual(reread.contributors, [{ subject: A, since: "2026-10-01" }]);
  assert.equal(reread.name, "Atlas 2");
  assert.deepEqual(reread.gallery, [C, B]);
  assert.ok(next.indexOf("name:") < next.indexOf("slug:"));
});

test("writeProjectKeys puts a new key in the file's usual order and removes an empty one", () => {
  const base = `name: X\nslug: x\ntype: demo\nstage: planning\nowner: {subject: ${OWNER}}\n`;
  const withImage = project.writeProjectKeys(base, { image: A });
  assert.ok(withImage);
  const lines = withImage.split("\n");
  assert.equal(lines.indexOf(`image: ws/${A}`), 4);
  const withLinks = project.writeProjectKeys(withImage, {
    links: [{ label: "Site", url: "https://x.example", kind: null }],
    tags: ["a"],
  });
  assert.ok(withLinks);
  const draft = project.readProjectDraft(withLinks);
  assert.deepEqual(draft.links, [
    { label: "Site", url: "https://x.example", kind: null },
  ]);
  assert.deepEqual(draft.tags, ["a"]);
  assert.ok(withLinks.indexOf("owner:") < withLinks.indexOf("links:"));
  const cleared = project.writeProjectKeys(withLinks, {
    image: null,
    tags: [],
  });
  assert.ok(cleared);
  assert.doesNotMatch(cleared, /image:|tags:/);
  // A required key is never removed by an empty value.
  const blank = project.writeProjectKeys(base, { name: "" });
  assert.match(blank, /^name: ""$/m);
});

test("writeProjectKeys refuses text the Form cannot change and fills an empty file", () => {
  assert.equal(
    project.writeProjectKeys("name: [unclosed", { name: "X" }),
    null,
  );
  assert.equal(project.writeProjectKeys("- a\n", { name: "X" }), null);
  assert.equal(project.writeProjectKeys("", { name: "X" }), "name: X\n");
});

test("slugFromName derives a valid slug", () => {
  assert.equal(project.slugFromName("Atlas"), "atlas");
  assert.equal(
    project.slugFromName("  Demo: Village Roadshow story "),
    "demo-village-roadshow-story",
  );
  assert.equal(project.slugFromName("Über Café 2026!"), "uber-cafe-2026");
  assert.equal(
    project.slugFromName("--qixDecompositionTree--"),
    "qixdecompositiontree",
  );
  assert.equal(project.slugFromName("!!!"), "");
  const long = project.slugFromName(`${"a".repeat(63)} b c`);
  assert.equal(long, "a".repeat(63));
  assert.ok(project.PROJECT_SLUG.test(project.slugFromName("x".repeat(300))));
});

test("nameProblem and slugProblem name what the person fixes", () => {
  assert.equal(project.nameProblem("Atlas"), null);
  assert.equal(
    project.nameProblem("   "),
    project.PROJECT_FIELD_PROBLEMS.nameEmpty,
  );
  assert.equal(
    project.nameProblem("x".repeat(201)),
    project.PROJECT_FIELD_PROBLEMS.nameLong,
  );
  assert.equal(project.slugProblem("atlas-2"), null);
  assert.equal(
    project.slugProblem(""),
    project.PROJECT_FIELD_PROBLEMS.slugEmpty,
  );
  for (const bad of ["-atlas", "Atlas", "at las", "a".repeat(65)])
    assert.equal(
      project.slugProblem(bad),
      project.PROJECT_FIELD_PROBLEMS.slugShape,
    );
});

test("labels cover every type, stage and link kind", async () => {
  const guards = (
    await runnerImport(`${root}src/managed/guards.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
  assert.deepEqual(Object.keys(project.PROJECT_TYPE_LABELS), [
    ...guards.PROJECT_TYPES,
  ]);
  assert.deepEqual(Object.keys(project.PROJECT_STAGE_LABELS), [
    ...guards.PROJECT_STAGES,
  ]);
  assert.deepEqual(Object.keys(project.PROJECT_LINK_KIND_LABELS), [
    ...project.PROJECT_LINK_KINDS,
  ]);
});
