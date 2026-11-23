// DG-365 (RS-32 slide editor): every fixture under tests/fixtures/stories-rework/editor/ replays
// through the one dispatch the studio and MCP story verb write share
// (src/spec/story-ops/dispatch.ts), byte for byte, with its previews and its repeat refusal: the
// same checks story-rework-operations.test.mjs makes for operations/*.json.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const {
  DISPATCHED_OPERATIONS,
  dispatchStoryOperation,
  dispatchStoryOperations,
} = await server.ssrLoadModule(`${root}src/spec/story-ops/dispatch.ts`);

const fixtures = await Promise.all(
  testFixtureEntries("tests/fixtures/stories-rework/editor/")
    .filter(({ name }) => name.endsWith(".json"))
    .map(async ({ name, file }) => ({
      name,
      ...JSON.parse(await readFile(file, "utf8")),
    })),
);

test("both region operations are dispatched and every one has a fixture", () => {
  for (const op of ["addRegion", "moveRegion"])
    assert.ok(DISPATCHED_OPERATIONS.includes(op), op);
  const used = new Set(fixtures.flatMap((f) => f.operations.map((o) => o.op)));
  assert.ok(used.has("addRegion") && used.has("moveRegion"));
  assert.ok(fixtures.length >= 3, `${fixtures.length} fixtures`);
});

test("every editor fixture replays through the dispatch to its after, byte for byte, with its previews", async () => {
  assert.ok(fixtures.length >= 3, `${fixtures.length} fixtures`);
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const result = dispatchStoryOperations(before, fixture.operations);
    assert.equal(result.ok, true, `${fixture.name}: ${result.message}`);
    assert.equal(
      result.text,
      await readTestFixture(fixture.after),
      fixture.name,
    );
    assert.deepEqual(result.previews, fixture.previews, fixture.name);
    assert.equal(before, await readTestFixture(fixture.before), fixture.name);
  }
});

test("applying an editor fixture's last operation again writes nothing (no-op or its refusal)", async () => {
  assert.ok(fixtures.length >= 3, `${fixtures.length} fixtures`);
  for (const fixture of fixtures) {
    const after = await readTestFixture(fixture.after);
    const again = dispatchStoryOperation(after, fixture.operations.at(-1));
    if (fixture.repeat === "no-op") {
      assert.equal(again.ok, true, fixture.name);
      assert.equal(again.text, after, fixture.name);
    } else {
      assert.equal(again.ok, false, fixture.name);
      assert.equal(again.reason, fixture.repeat, fixture.name);
    }
  }
});
