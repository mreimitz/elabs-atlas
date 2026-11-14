/**
 * DG-137 D6a: the hosted MCP tools that save diagram or component YAML give id-less story steps
 * ids (`addStoryStepIds`) after the flow conversion and before the save, report the count as
 * `stepIds`, and never let the writer block or alter an otherwise valid save. No network, no DB.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { addStoryStepIds, storyStepIdsOf } = (
  await runnerImport(`${root}/src/spec/dialect/story-step-ids.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { flowFromDirectionText } = (
  await runnerImport(`${root}/src/spec/dialect/upgrade.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const ACTOR = { id: "actor" };
const DOC = "00000000-0000-4000-8000-000000000001";
const REV = "00000000-0000-4000-8000-000000000002";
const FOLDER = "00000000-0000-4000-8000-000000000003";

const STORY = `diagram: "1"
title: Story # keep
nodes:
  - { id: a, title: A }
  - { id: b, title: B }
story:
  steps:
    - title: First
      targets: [a]
    - title: Second
      targets: [b]
`;
const WITH_IDS = STORY.replace(
  "- title: First",
  "- title: First\n      id: st-aaa",
).replace("- title: Second", "- title: Second\n      id: st-bbb");
const NO_STORY = `diagram: "1"\ntitle: Plain\nnodes:\n  - { id: a, title: A }\n`;

const realEngine = () => ({
  flowFromDirectionText,
  addStoryStepIds,
  storyStepIdsOf,
});

function world({
  flow = flowAdapter({ loadEngine: realEngine }),
  documentKind = "diagram",
  head = STORY,
  composed,
} = {}) {
  const stored = [];
  const revisionReads = [];
  const writes = {
    saveRevision: async ({ input, dryRun }) => {
      if (!dryRun) stored.push(input.yaml);
      return {
        value: { id: "r1", yaml: input.yaml },
        etag: '"e1"',
        ...(dryRun ? { diagnostics: [] } : {}),
      };
    },
    createDocument: async ({ input, dryRun }) => {
      if (!dryRun) stored.push(input.yaml);
      return { value: { id: "d1", kind: input.kind }, etag: '"d"' };
    },
  };
  const reads = {
    getDocument: async () => ({
      value: { id: DOC, kind: documentKind, headRevisionId: REV },
    }),
    getRevision: async ({ revisionId }) => {
      revisionReads.push(revisionId);
      if (head instanceof Error) throw head;
      return { yaml: head, schemaVersion: "1" };
    },
  };
  const tools = createManagedTools({
    reads,
    writes,
    history: {},
    deletions: {},
    personal: {},
    proposals: {},
    moves: {},
    validation: {
      validate: async () => ({ valid: true, diagnostics: [] }),
      compile: async () => ({ ok: true, issues: [], diagram: null }),
      schema: async () => ({}),
      kinds: async () => ({ kinds: [] }),
      compose: async ({ text }) => ({
        text: composed ?? `${text}# composed\n`,
        warnings: [],
        hints: [],
      }),
    },
    catalog: {
      readAll: async () => ({
        entries: [
          {
            name: "aws/compute/lambda",
            vendor: "aws",
            label: "AWS Lambda",
            icon: "aws/lambda",
            aliases: [],
          },
        ],
      }),
    },
    components: {
      status: async () => ({ value: { id: "d1" } }),
      listing: { listDocuments: async () => ({ items: [] }) },
    },
    ...(flow ? { flow } : {}),
  });
  const run = (name, args) =>
    tools
      .find((t) => t.name === name)
      .run({ actor: ACTOR, args, requestId: "req", state: {} });
  return { tools, stored, run, revisionReads };
}
const writeArgs = (yaml, extra = {}) => ({
  documentId: DOC,
  etag: '"e0"',
  expectedRevisionId: REV,
  yaml,
  schemaVersion: "1",
  ...extra,
});
const composeArgs = { documentId: DOC, etag: '"e0"', expectedRevisionId: REV };
const withoutIdLines = (text) =>
  text
    .split("\n")
    .filter((line) => !/^\s+id: st-/.test(line))
    .join("\n");

test("diagram_write adds exactly one id line per id-less step, every other byte unchanged", async () => {
  const { run, stored } = world();
  const result = await run("diagram_write", writeArgs(STORY));
  assert.equal(result.stepIds, 2);
  assert.equal(
    stored[0].split("\n").filter((l) => /^\s+id: st-/.test(l)).length,
    2,
  );
  assert.equal(withoutIdLines(stored[0]), STORY);
  assert.equal(stored[0].length > STORY.length, true);
});

test("text with ids, or without a story, is stored byte for byte with no stepIds", async () => {
  const { run, stored } = world();
  for (const yaml of [WITH_IDS, NO_STORY]) {
    const result = await run("diagram_write", writeArgs(yaml));
    assert.equal(stored.at(-1), yaml);
    assert.equal(Object.hasOwn(result, "stepIds"), false);
  }
});

test("a dry run returns the text it would save, with the ids, and saves nothing", async () => {
  const { run, stored } = world();
  const result = await run("diagram_write", writeArgs(STORY, { dryRun: true }));
  assert.deepEqual(stored, []);
  assert.equal(result.dryRun, true);
  assert.equal(result.stepIds, 2);
});

test("diagram_create adds ids to a diagram and a component, never a catalog entry", async () => {
  const { run, stored } = world();
  const args = {
    folderId: FOLDER,
    title: "New",
    yaml: STORY,
    schemaVersion: "1",
  };
  const created = await run("diagram_create", args);
  assert.equal(created.stepIds, 2);
  assert.equal(withoutIdLines(stored[0]), STORY);
  await run("diagram_create", { ...args, kind: "component" });
  assert.equal(withoutIdLines(stored[1]), STORY);
  assert.notEqual(stored[1], STORY);
  await run("diagram_create", {
    ...args,
    kind: "catalog-entry",
    catalogSource: {},
  });
  assert.equal(stored[2], STORY);
});

test("a compose_* save adds ids to the composed text", async () => {
  const { run, stored } = world();
  for (const [name, extra] of [
    ["compose_set", { target: "", patch: { title: "X" } }],
    ["compose_add_nodes", { nodes: [{ id: "w" }] }],
    ["compose_add_flows", { flows: [{ from: "a", to: "b" }] }],
  ]) {
    const result = await run(name, { ...composeArgs, ...extra });
    assert.equal(result.stepIds, 2, name);
    assert.equal(withoutIdLines(stored.at(-1)), `${STORY}# composed\n`, name);
  }
});

test("component_create passes its text through the writer", async () => {
  const calls = [];
  const { run, stored } = world({
    flow: {
      fromDirection: async (yaml) => ({ changed: false, text: yaml }),
      addStepIds: async (yaml) => {
        calls.push(yaml);
        return { text: `${yaml}# ids\n`, added: 1 };
      },
    },
  });
  await run("component_create", {
    folderId: FOLDER,
    catalogRef: "catalog/aws/compute/lambda",
  });
  assert.equal(calls.length, 1);
  assert.equal(stored[0], `${calls[0]}# ids\n`);
});

test("a failing writer leaves the text unchanged and the save proceeds", async () => {
  for (const addStepIds of [
    async () => {
      throw new Error("boom");
    },
    async (yaml) => ({ text: yaml, added: 0 }),
  ]) {
    const { run, stored } = world({
      flow: {
        fromDirection: async (y) => ({ changed: false, text: y }),
        addStepIds,
      },
    });
    const result = await run("diagram_write", writeArgs(STORY));
    assert.equal(stored[0], STORY);
    assert.equal(Object.hasOwn(result, "stepIds"), false);
  }
  // The real adapter: an engine without the writer, or text that does not parse.
  const bare = world({
    flow: flowAdapter({ loadEngine: () => ({ flowFromDirectionText }) }),
  });
  await bare.run("diagram_write", writeArgs(STORY));
  assert.equal(bare.stored[0], STORY);
  const real = world();
  await real.run("diagram_write", writeArgs("diagram: [\n"));
  assert.equal(real.stored[0], "diagram: [\n");
});

test("the write tools say that story steps without an id get one", () => {
  const { tools } = world();
  for (const name of ["diagram_write", "diagram_create"])
    assert.match(
      tools.find((t) => t.name === name).description,
      /Story steps without an id get one on save/,
    );
  for (const name of ["compose_set", "compose_add_nodes", "compose_add_flows"])
    assert.match(
      tools.find((t) => t.name === name).description,
      /Story steps without an id get one on save/,
    );
});

test("diagram_write on a catalog entry stores the text unchanged and returns no stepIds", async () => {
  const { run, stored } = world({ documentKind: "catalog-entry" });
  const result = await run("diagram_write", writeArgs(STORY));
  assert.equal(stored[0], STORY);
  assert.equal(Object.hasOwn(result, "stepIds"), false);
});

// The saved head: its first step has the id `st-000`.
const HEAD = STORY.replace(
  "- title: First",
  "- title: First\n      id: st-000",
).replace("- title: Second", "- title: Second\n      id: st-bbb");
// The next text: the first step is gone and a new one, without an id, leads.
const NEXT = HEAD.replace(
  "    - title: First\n      id: st-000\n      targets: [a]\n",
  "    - title: Third\n      targets: [a]\n",
);
const stepIdsIn = (text) =>
  [...text.matchAll(/id: (st-[a-z0-9]+)/g)].map((match) => match[1]).sort();

test("a new step id is never one the head had, even when the random source draws it again", async (t) => {
  assert.deepEqual(stepIdsIn(NEXT), ["st-bbb"]);
  // Every draw is zeros, so the first id tried is st-000: the id the head's
  // first step had, which a reference elsewhere may still name.
  t.mock.method(globalThis.crypto, "getRandomValues", (array) => array.fill(0));
  const { run, stored } = world({ head: HEAD, composed: NEXT });
  assert.equal((await run("diagram_write", writeArgs(NEXT))).stepIds, 1);
  for (const [name, extra] of [
    ["compose_set", { target: "", patch: { title: "X" } }],
    ["compose_add_nodes", { nodes: [{ id: "w" }] }],
    ["compose_add_flows", { flows: [{ from: "a", to: "b" }] }],
  ])
    assert.equal(
      (await run(name, { ...composeArgs, ...extra })).stepIds,
      1,
      name,
    );
  assert.equal(stored.length, 4);
  for (const text of stored)
    assert.deepEqual(stepIdsIn(text), ["st-0000", "st-bbb"]);
});

test("diagram_write reads the revision it replaces only when a step needs an id", async () => {
  const quiet = world({ head: HEAD });
  await quiet.run("diagram_write", writeArgs(WITH_IDS));
  await quiet.run("diagram_write", writeArgs(NO_STORY));
  assert.deepEqual(quiet.revisionReads, []);
  const needed = world({ head: HEAD });
  await needed.run("diagram_write", writeArgs(NEXT));
  assert.deepEqual(needed.revisionReads, [REV]);
  // A head that cannot be read reserves nothing: the step still gets an id.
  const unreadable = world({ head: new Error("gone") });
  assert.equal(
    (await unreadable.run("diagram_write", writeArgs(NEXT))).stepIds,
    1,
  );
  assert.equal(stepIdsIn(unreadable.stored[0]).length, 2);
});
