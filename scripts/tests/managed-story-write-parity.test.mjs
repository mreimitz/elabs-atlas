/**
 * DG-227 (with DG-293 and DG-294): the hosted MCP story verb write runs operations through the
 * studio's one dispatch (src/spec/story-ops/dispatch.ts, reached through the content engine's
 * `flowAdapter().storyOperations`, as the managed server reaches it) and saves the result by
 * the same save as its text path. Every structure, scene and section fixture, and a studio
 * session mixing all three tables and the route operations, replayed as operations saves the
 * fixture's after text byte for byte, and exactly the save a text write of that after text
 * makes. A refused operation saves nothing. No network, no DB.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import corporate from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const { dispatchStoryOperations } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/dispatch.ts`,
);

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const actor = { id: ID(100) };
const requestId = ID(999);
const STORY = ID(10);
const TEAM = ID(4);
const HEAD = ID(20);
const WRITE = { documentId: STORY, etag: ETAG, expectedRevisionId: HEAD };

/** One story whose head revision holds `head`; every save is recorded and stored. */
function world(head) {
  const saves = [];
  const engine = [];
  const tools = createManagedTools({
    reads: {
      getDocument: async ({ documentId }) => {
        if (documentId !== STORY) throw new StoreError("not-found");
        return {
          value: {
            id: STORY,
            folderId: TEAM,
            title: "Story",
            kind: "story",
            visibility: "shared",
            headRevisionId: HEAD,
            publicationId: null,
            deletedAt: null,
          },
          etag: ETAG,
        };
      },
      getRevision: async ({ revisionId }) => ({ id: revisionId, yaml: head }),
      getFolder: async ({ folderId }) => {
        if (folderId !== TEAM) throw new StoreError("not-found");
        return { value: { id: TEAM, parentId: null } };
      },
    },
    writes: {
      saveRevision: async (call) => {
        saves.push(structuredClone(call));
        return call.dryRun
          ? { dryRun: true, valid: true, diagnostics: [] }
          : {
              value: { id: ID(21), documentId: STORY, yaml: call.input.yaml },
              etag: `"${"b".repeat(43)}"`,
            };
      },
    },
    stories: {
      contract: async ({ template, version }) => {
        if (template !== "corporate") throw new StoreError("not-found");
        return {
          template,
          version: version ?? "1.0.0",
          publicationId: ID(40),
          documentId: ID(41),
          contract: corporate,
        };
      },
      manifest: async () => ({ scenes: [], sections: [] }),
      createStory: async () => {
        throw new StoreError("not-found");
      },
    },
    // The managed server's own engine adapter, over the real dispatch (an engine always
    // carries the flow conversion, which story verb write never calls).
    flow: flowAdapter({
      loadEngine: () => ({
        flowFromDirectionText: () => {
          throw new Error("story verb write does not convert flows.");
        },
        dispatchStoryOperations: (text, operations) => {
          engine.push(operations.length);
          return dispatchStoryOperations(text, operations);
        },
      }),
    }),
  });
  const write = tools.find((tool) => tool.name === "story");
  const run = (args, state = {}) =>
    write.run({
      actor,
      args: { verb: "write", ...WRITE, ...args },
      requestId,
      state,
    });
  return { saves, engine, run };
}

/**
 * Replays `operations` over `before` through story verb write, then writes `after` as text, and
 * checks both saves are the same save of exactly `after`.
 */
async function replay(name, before, operations, expected, previews) {
  const viaOperations = world(before);
  const result = await viaOperations.run({ operations });
  assert.deepEqual(viaOperations.engine, [operations.length], name);
  const viaText = world(before);
  const written = await viaText.run({ text: expected });
  assert.equal(viaOperations.saves.length, 1, name);
  assert.equal(viaText.saves.length, 1, name);
  const [saved] = viaOperations.saves;
  assert.equal(saved.input.yaml, expected, `${name}: saved text`);
  assert.deepEqual(saved, viaText.saves[0], `${name}: the same save`);
  // The direct dispatch the studio runs gives the same text.
  const direct = dispatchStoryOperations(before, operations);
  assert.equal(direct.ok, true, name);
  assert.equal(direct.text, saved.input.yaml, `${name}: direct dispatch`);
  if (previews !== undefined)
    assert.deepEqual(result.previews, previews, `${name}: previews`);
  const { previews: _previews, ...rest } = result;
  assert.deepEqual(rest, written, `${name}: the same answer`);
}

/** The base cases of `dir` and the active pack's (pack/<id>/checks/fixtures/story-ops/...). */
async function fixturesIn(dir) {
  return Promise.all(
    testFixtureEntries(dir)
      .filter(({ name }) => name.endsWith(".json"))
      .map(async ({ name, file }) => ({
        name: `${dir}${name}`,
        base: file.startsWith(join(root, dir)),
        ...JSON.parse(await readFile(file, "utf8")),
      })),
  );
}

test("every structure and scene fixture replayed through story verb write saves its after text, as the text path does", async () => {
  const fixtures = [
    ...(await fixturesIn("tests/fixtures/story-ops/")),
    ...(await fixturesIn("tests/fixtures/story-ops/scene-ops/")),
  ];
  // 36 base cases (43 before DG-351; 7 of them were the organization's pilot cases, now in the active
  // pack's checks/fixtures/story-ops/ and replayed here only under that pack); every base case
  // counts, so none may go missing.
  const base = fixtures.filter((fixture) => fixture.base).length;
  assert.ok(base >= 36, `${base} base fixtures`);
  for (const fixture of fixtures)
    await replay(
      fixture.name,
      await readTestFixture(fixture.before),
      fixture.operations,
      await readTestFixture(fixture.after),
      fixture.previews,
    );
});

test("every section fixture replayed through story verb write saves its after text, as the text path does", async () => {
  const fixtures = (
    await Promise.all(
      testFixtureEntries("tests/fixtures/stories/edits/")
        .filter(({ name }) =>
          /^section-operations(-[a-z0-9-]+)?\.json$/.test(name),
        )
        .map(async ({ file }) => JSON.parse(await readFile(file, "utf8"))),
    )
  ).flat();
  assert.ok(fixtures.length >= 5, `${fixtures.length} section fixtures`);
  for (const fixture of fixtures) {
    const operation = structuredClone(fixture.operation);
    if (fixture.sourceFile)
      operation.source.text = await readTestFixture(fixture.sourceFile);
    await replay(
      fixture.description,
      await readTestFixture(fixture.before),
      [operation],
      await readTestFixture(fixture.after),
      fixture.preview === undefined || fixture.preview === null
        ? []
        : [fixture.preview],
    );
  }
});

test("a studio session across the structure, scene, section and route operations saves byte-identical text", async () => {
  const session = JSON.parse(
    await read("tests/fixtures/story-sessions/studio-session.json"),
  );
  const names = new Set(session.operations.map((operation) => operation.op));
  for (const op of [
    "renameScene",
    "insertScene",
    "removeScene",
    "createConnection",
    "retargetConnection",
    "deleteConnection",
    "createRoute",
    "setDefaultRoute",
    "addStop",
    "moveStop",
    "setSceneNotes",
    "insertSection",
    "createSection",
    "insertSectionInstance",
    "mapSectionExit",
    "setSectionInput",
  ])
    assert.ok(names.has(op), `the session runs ${op}`);
  const before = await read(session.before);
  const expected = await read(session.after);
  await replay(
    "studio session",
    before,
    session.operations,
    expected,
    session.previews,
  );
  // The studio applies a session one command at a time: the same text.
  let stepwise = before;
  for (const operation of session.operations) {
    const step = dispatchStoryOperations(stepwise, [operation]);
    assert.equal(step.ok, true, operation.op);
    stepwise = step.text;
  }
  assert.equal(stepwise, expected);
});

test("a refused operation in a session saves nothing and names its index and reason", async () => {
  const session = JSON.parse(
    await read("tests/fixtures/story-sessions/studio-session.json"),
  );
  const { saves, run } = world(await read(session.before));
  const operations = [
    ...session.operations.slice(0, 3),
    { op: "setSceneNotes", id: "sc-no-such-scene", notes: "x" },
    ...session.operations.slice(3),
  ];
  const state = {};
  await assert.rejects(run({ operations }, state), {
    name: "ToolArgumentError",
  });
  assert.equal(state.diagnosis.operation.index, 3);
  assert.equal(state.diagnosis.operation.op, "setSceneNotes");
  assert.equal(state.diagnosis.operation.reason, "unknown-scene");
  assert.deepEqual(saves, []);
  // An unknown name is the dispatch's refusal too, never run.
  const unknown = {};
  await assert.rejects(run({ operations: [{ op: "toString" }] }, unknown), {
    name: "ToolArgumentError",
  });
  assert.equal(unknown.diagnosis.operation.reason, "unknown-operation");
  assert.deepEqual(saves, []);
});
