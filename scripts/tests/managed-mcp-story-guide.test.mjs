import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  STORY_GUIDE,
  STORY_GUIDE_EXAMPLES,
  STORY_GUIDE_OPERATIONS,
  STORY_GUIDE_OPERATIONS_EXAMPLE,
} from "../../server/managed/mcp/story-guide.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { NEUTRAL_PACK } from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
/** The guard's words and every organization pack's id and names, lower case. */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of readdirSync(join(base, "pack"))) {
    const file = join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const word of [
      manifest.id,
      manifest.organization?.name,
      manifest.organization?.shortName,
    ])
      if (word) words.add(word.toLowerCase());
  }
  return [...words];
}
const organizationWordList = readOrganizationWords(root);
const organizationWords = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;
after(() => server.close());
const { DISPATCHED_OPERATIONS, dispatchStoryOperations } =
  await server.ssrLoadModule(`${root}src/spec/story-ops/dispatch.ts`);

const SKILL = "mcp/skills/atlas-stories/SKILL.md";
const guideText = JSON.stringify(STORY_GUIDE);
const skillText = await readFile(join(root, SKILL), "utf8");

/** The fenced `markdown` blocks of a skill text that are story sources. */
function storySources(text) {
  const out = [];
  const re = /```markdown\n([\s\S]*?)\n```/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (/^---\nkind: /.test(m[1])) out.push(`${m[1]}\n`);
  }
  return out;
}

async function files(dir) {
  const out = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true }))
    out.push(
      ...(entry.isDirectory()
        ? await files(`${dir}/${entry.name}`)
        : [`${dir}/${entry.name}`]),
    );
  return out;
}

const compiles = (text, label) => {
  const { diagnostics } = compilePresentation(text, contract);
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === "error"),
    [],
    label,
  );
  assert.deepEqual(diagnostics, [], `${label}: warnings`);
};

test("every example in the story guide compiles with no diagnostic", () => {
  assert.deepEqual(Object.keys(STORY_GUIDE_EXAMPLES).sort(), [
    "connections",
    "routes",
    "scenes",
    "sections",
    "slides",
  ]);
  for (const [name, text] of Object.entries(STORY_GUIDE_EXAMPLES))
    compiles(text, name);
  compiles(STORY_GUIDE.example, "example");
});

test("the guide's operations example applies and leaves a story that compiles", () => {
  const result = dispatchStoryOperations(
    STORY_GUIDE_EXAMPLES.routes,
    STORY_GUIDE_OPERATIONS_EXAMPLE,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.text, /\{#s-extra layout=title-content\}/);
  assert.match(result.text, /stops: \[s-open, s-middle, s-extra, s-end\]/);
  assert.match(result.text, /optional: \[s-middle, s-extra\]/);
  compiles(result.text, "after the operations");
});

test("the examples carry what the guide teaches", () => {
  const { scenes, connections, sections, routes } = STORY_GUIDE_EXAMPLES;
  for (const type of ["slide", "diagram", "demo", "video", "image"])
    assert.ok(scenes.includes(`type: ${type}`), type);
  for (const meaning of ["continue", "explore", "goto"])
    assert.ok(connections.includes(`meaning: ${meaning}`), meaning);
  assert.match(sections, /sections:\n {4}- id: se-/);
  assert.match(sections, /details: \[/);
  assert.match(routes, /title: Main\n {6}default: true/);
  assert.match(routes, /optional: \[/);
});

test("the guide names every dispatched operation and none outside them", () => {
  assert.deepEqual(
    Object.keys(STORY_GUIDE.operations).sort(),
    [...DISPATCHED_OPERATIONS].sort(),
  );
  // DG-371 adds setDuration (58 to 59).
  assert.equal(DISPATCHED_OPERATIONS.length, 59);
  for (const op of DISPATCHED_OPERATIONS) assert.ok(guideText.includes(op), op);
  for (const { op } of STORY_GUIDE_OPERATIONS_EXAMPLE)
    assert.ok(DISPATCHED_OPERATIONS.includes(op), op);
  // The skill names an operation, if at all, by a backticked camelCase name; every such name
  // is a dispatched operation or one of the argument and result fields it also mentions.
  const fields = new Set([
    "documentId",
    "expectedRevision",
    "expectedRevisionId",
    "revisionId",
    "savedTo",
    "templateDocumentId",
  ]);
  const camel = [...skillText.matchAll(/`([a-z]+[A-Z][A-Za-z]*)`/g)].map(
    (m) => m[1],
  );
  assert.ok(camel.length > 0);
  for (const name of camel)
    assert.ok(DISPATCHED_OPERATIONS.includes(name) || fields.has(name), name);
  const slideOps = DISPATCHED_OPERATIONS.slice(
    DISPATCHED_OPERATIONS.indexOf("insertSlide"),
    DISPATCHED_OPERATIONS.indexOf("duplicateScene"),
  );
  assert.equal(slideOps.length, 13);
  // RS-32 (contract 3.6.0): the scene structure and slide element tables follow the slide table.
  assert.deepEqual(
    DISPATCHED_OPERATIONS.slice(
      DISPATCHED_OPERATIONS.indexOf("duplicateScene"),
    ),
    [
      "duplicateScene",
      "addDetailScene",
      "setSceneVisibility",
      "duplicateBlock",
      "setBuild",
      "setBuildOrder",
      "setTransition",
      "linkElement",
      // DG-371 (contract 4.11.0): the element table's autoplay duration.
      "setDuration",
      // DG-365 (contract 3.7.0): the slide editor's region table closes the list.
      "addRegion",
      "moveRegion",
      // DG-368 (contract 3.8.0): the scene steps table follows.
      "setSceneBeats",
    ],
  );
  for (const name of ["addRegion", "moveRegion", "setSceneBeats"]) {
    assert.ok(STORY_GUIDE.operations[name].length > 80, name);
    assert.ok(skillText.includes(`\`${name}\``), `the skill names ${name}`);
  }
  assert.match(STORY_GUIDE.operations.addRegion, /duplicate-id/);
  assert.match(STORY_GUIDE.operations.moveRegion, /null for the default/);
  assert.match(
    STORY_GUIDE.operations.setSceneBeats,
    /add, rename, move or remove/,
  );
  assert.match(skillText, /start from its `starter` in verb `contract`/);
});

test("DG-411 (contract 3.13.0): the guide and the skill say insertScene takes an owned section instead of a route", () => {
  assert.match(
    STORY_GUIDE.operations.insertScene,
    /Or section \(an owned section id\) instead of route/,
  );
  assert.match(STORY_GUIDE.operations.insertScene, /L-501/);
  assert.match(STORY_GUIDE.operations.insertScene, /shared section is refused/);
  assert.match(STORY_GUIDE.operations.insertScene, /unknown-section/);
  const docs = readFileSync(
    new URL("../../docs/managed-mcp.md", import.meta.url),
    "utf8",
  );
  assert.match(docs, /an unknown section with `unknown-section`/);
  assert.match(skillText, /contract 3\.13\.0 adds `section` to `insertScene`/);
});

test("DG-382 (contract 3.15.0): the guide and the skills say what a client does without a renderer", () => {
  const step = STORY_GUIDE.steps.find((text) => text.startsWith("7. "));
  for (const [label, text] of [
    ["guide", step],
    ["skill", skillText],
    [
      "shared workflow",
      readFileSync(
        join(root, "mcp/skills/atlas/references/shared-workflow.md"),
        "utf8",
      ).replace(/\s+/g, " "),
    ],
  ]) {
    assert.match(text, /render-unavailable`? with `?retryable:? false/, label);
    assert.match(text, /verb `?validate`?/, label);
    assert.match(text, /L-004`?,? needs no renderer/, label);
    assert.match(text, /tell the person the slides were not seen/, label);
  }
  // A busy or unreachable renderer is still worth one more call.
  assert.match(step, /retryable is true .*call verb render again/);
});

test("DG-386 (contract 3.16.0): the guide, the skill and the docs document the stamp key", () => {
  assert.match(
    STORY_GUIDE.envelope.frontMatter,
    /stamp \(one line of at most 40 characters/,
  );
  assert.match(STORY_GUIDE.envelope.frontMatter, /none by default/);
  assert.match(STORY_GUIDE.operations.setFrontmatter, /stamp\? \(DG-386/);
  assert.match(skillText, /add the front matter key `stamp`/);
  assert.match(skillText, /only when the person asks for one/);
  const docs = readFileSync(join(root, "docs/managed-mcp.md"), "utf8");
  assert.match(
    docs,
    /`3\.16\.0` \(DG-386, owner decision 2026-11-23: no stamp by default\) adds the story front matter key `stamp`/,
  );
});

test("the guide says ungroupSection refuses a shared section and points to removeSection", () => {
  // Review R6: an MCP client learns the refusal before it is refused.
  assert.match(
    STORY_GUIDE.operations.ungroupSection,
    /Refused for a shared section \(take an instance out with removeSection\)/,
  );
});

test("the guide names the story facade's verbs of the authoring loop, and no removed story_* tool", () => {
  // DG-227 (contract 4.0.0): one story tool, its verb picks the operation.
  assert.match(guideText, /the story tool/);
  assert.ok(skillText.includes("The `story` tool"), "the skill names `story`");
  for (const verb of [
    "contract",
    "read",
    "create",
    "from-document",
    "validate",
    "write",
    "render",
  ]) {
    assert.ok(guideText.includes(`verb ${verb}`), verb);
    assert.ok(skillText.includes(`verb \`${verb}\``), verb);
  }
  assert.ok(guideText.includes("find"));
  for (const text of [guideText, skillText])
    assert.doesNotMatch(
      text,
      /\bstory_(contract|read|create|write|validate|render)\b/,
    );
  // DG-331: find is named as the tool (a backticked name in the skill, "with
  // find" in the guide), and the removed tool is named nowhere.
  assert.ok(skillText.includes("`find`"), "the skill names `find`");
  assert.match(guideText, /with find: kind/);
  for (const text of [guideText, skillText])
    assert.equal(text.includes("reference_search"), false);
});

test("every story source in the skill compiles with no diagnostic", () => {
  const sources = storySources(skillText);
  assert.ok(sources.length >= 1, "the skill carries a story source");
  for (const [i, text] of sources.entries()) compiles(text, `skill ${i}`);
});

// DG-333: moved from spec_guide to guide verb write.
test("guide offers kind story only with the story tools and returns the guide", async () => {
  const toolsWith = (options) =>
    new Map(createManagedTools(options).map((tool) => [tool.name, tool]));
  const plain = toolsWith({}).get("guide");
  assert.ok(!plain.inputSchema.properties.kind.enum.includes("story"));
  assert.doesNotMatch(
    plain.inputSchema.properties.kind.description,
    /\bstory\b/,
  );
  const guide = toolsWith({ stories: {} }).get("guide");
  assert.ok(guide.inputSchema.properties.kind.enum.includes("story"));
  assert.ok(!guide.inputSchema.properties.kind.enum.includes("presentation"));
  const value = await guide.run({
    actor: { id: "11111111-1111-4111-8111-111111111111" },
    state: {},
    args: { verb: "write", kind: "story" },
    requestId: "r-1",
  });
  assert.equal(value.kind, "story");
  assert.equal(value.example, STORY_GUIDE.example);
  // DG-343 (contract 5.20.0): the operations are a part of their own, and
  // the plain section names it in one line.
  assert.equal(value.operations, undefined);
  assert.equal(value.operationsExample, undefined);
  assert.match(
    value.parts,
    /guide \{verb: "write", kind: "story", part: "operations"\}/,
  );
  assert.ok(
    guide.inputSchema.properties.part.enum.includes("operations"),
    "part is offered with the story tools",
  );
  assert.equal(plain.inputSchema.properties.part, undefined);
  const part = await guide.run({
    actor: { id: "11111111-1111-4111-8111-111111111111" },
    state: {},
    args: { verb: "write", kind: "story", part: "operations" },
    requestId: "r-2",
  });
  assert.equal(part.part, "operations");
  assert.deepEqual(part.operations, STORY_GUIDE.operations);
  assert.deepEqual(part.operationsExample, STORY_GUIDE.operationsExample);
  assert.equal(part.steps, undefined);
  // Step 6 (save with operations) points at the part, not "below".
  const save = STORY_GUIDE.steps.find((text) => text.startsWith("6. "));
  assert.match(save, /part: "operations"/);
  assert.doesNotMatch(save, /names are below/);
});

test("guide part is refused with any kind but story", async () => {
  const guide = createManagedTools({ stories: {}, documents: {} }).find(
    (tool) => tool.name === "guide",
  );
  await assert.rejects(
    guide.run({
      actor: { id: "11111111-1111-4111-8111-111111111111" },
      state: {},
      args: { verb: "write", kind: "doc", part: "operations" },
      requestId: "r-3",
    }),
    (error) =>
      error.name === "ToolArgumentError" &&
      error.issues.includes('part: only with kind "story"'),
  );
});

test("the old tool names appear nowhere in the MCP server, the guide or the skill", async () => {
  const old = [
    "presentation_contract",
    "presentation_read",
    "presentation_create",
    "presentation_write",
    "presentation_validate",
    "presentation_render",
    "presentation_from_document",
    "spec_guide kind presentation",
    // DG-333: the guide facade replaced spec_guide.
    "spec_guide",
  ];
  const scanned = [...(await files("server/managed/mcp")), SKILL];
  for (const path of scanned) {
    const text = await readFile(join(root, path), "utf8");
    for (const name of old) assert.ok(!text.includes(name), `${path}: ${name}`);
  }
  for (const name of old) assert.ok(!guideText.includes(name), name);
});

test("the guide and the skill name no company and no colour", () => {
  for (const [label, text] of [
    ["guide", guideText],
    ["skill", skillText],
  ]) {
    assert.ok(!organizationWords.test(text.split("## House rules")[0]), label);
    assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(text), `${label}: a hex colour`);
  }
});

test("the guide documents the RS-32 motion contract: the transition order, the build keys, L-010 and L-413", () => {
  const text = [
    ...STORY_GUIDE.steps,
    ...Object.values(STORY_GUIDE_OPERATIONS),
  ].join("\n");
  // Section 2: the first one set wins, in this order.
  const order = [
    "the connection taken",
    "the scene entered",
    "defaults.transition",
    "motion.meaning",
    "stage.transition",
    "else fade",
  ];
  const at = order.map((phrase) => text.indexOf(phrase));
  for (const [i, phrase] of order.entries())
    assert.ok(at[i] >= 0, `the guide names ${phrase}`);
  assert.deepEqual(
    [...at].sort((a, b) => a - b),
    at,
    "the guide lists the transition places in the contract's order",
  );
  // Section 6: delay counts tenths of a second, and the build keys need an id.
  assert.match(STORY_GUIDE_OPERATIONS.setBuild, /tenths of a second/);
  assert.match(
    text,
    /Build keys \(reveal, only, animate, exit, speed, delay, easing\) and link= need an element id/,
  );
  // Sections 7 and 8.
  assert.match(text, /L-010 warns/);
  assert.match(text, /hidden is retired \(L-413\)/);
  assert.match(text, /verb contract sections: \["motion"\]/);
});
