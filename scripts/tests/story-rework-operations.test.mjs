// RS-32 stories rework, operations contract §5: every fixture under
// tests/fixtures/stories-rework/operations/ (and every refusal under its refusals/) replays
// through the one dispatch the studio and MCP story verb write share (src/spec/story-ops/dispatch.ts),
// byte for byte, with its previews, its repeat behaviour and its new story diagnostics. The
// fixtures' `todayDiagnostics` recorded what the compiler said before the rework accepted its
// syntax; recomputed now, only the entries the contracts keep remain (L-003 for a detail scene
// created with an empty body, L-405 for a scene taken off every route: motion contract §7).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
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

const NEW_OPERATIONS = [
  "duplicateScene",
  "addDetailScene",
  "setSceneVisibility",
  "duplicateBlock",
  "setBuild",
  "setBuildOrder",
  "setTransition",
  "linkElement",
];
const DIR = "tests/fixtures/stories-rework/operations/";
// The design the fixtures were written against (scripts/spikes/rs32/fixtures/lib.mjs).
const parsed = parseTemplate(
  await readFile(
    join(
      root,
      "pack/neutral/workspace/templates/corporate.story-template.yaml",
    ),
    "utf8",
  ),
);
assert.ok(parsed.manifest, JSON.stringify(parsed.diagnostics));
const contract = contractFromManifest(parsed.manifest);
const compiled = (text) =>
  compilePresentation(text, contract, null, { purpose: "save" }).diagnostics ??
  [];
/** The fixture generator's line format: `severity code slide Lline: message`. */
const lines = (text) =>
  compiled(text).map(
    (d) =>
      `${d.severity} ${d.code} ${d.slide ?? ""} L${d.range?.line ?? d.line ?? "?"}: ${d.message}`,
  );
const key = (d) => `${d.code}|${d.slide}|${d.element}|${d.message}`;
const storyDiagnostics = (text) =>
  compiled(text).filter((d) => d.stage === "story" || d.code === "L-001");
function newCodes(before, after) {
  const old = new Set(storyDiagnostics(before).map(key));
  return storyDiagnostics(after)
    .filter((d) => !old.has(key(d)))
    .map((d) => d.code);
}
/** The diagnostics the contracts keep (see the header). */
const KEPT = /^\S+ (L-003|L-405) /;
/**
 * Open fixture/contract contradictions, recorded for the owner in planning/runs/2026-11-21.md:
 * build-set sets `exit: "shrink"`, but motion contract section 1 gives a design without `exits`
 * (the shipped corporate design) only `disappear`, so the compiler keeps this L-007.
 */
const CONTRADICTIONS = {
  "build-set.json": [
    "error L-007 s-overview L59: Exit effect shrink is not in the template's list.",
  ],
};

const load = async (dir) =>
  Promise.all(
    testFixtureEntries(dir)
      .filter(({ name }) => name.endsWith(".json"))
      .map(async ({ name, file }) => ({
        name,
        ...JSON.parse(await readFile(file, "utf8")),
      })),
  );
const fixtures = await load(DIR);
const refusals = await load(`${DIR}refusals/`);

test("the eight rework operations are dispatched and every one has a fixture", () => {
  for (const op of NEW_OPERATIONS)
    assert.ok(DISPATCHED_OPERATIONS.includes(op), op);
  const used = new Set(fixtures.flatMap((f) => f.operations.map((o) => o.op)));
  for (const op of NEW_OPERATIONS) assert.ok(used.has(op), op);
  assert.ok(fixtures.length >= 16, `${fixtures.length} fixtures`);
  assert.ok(refusals.length >= 11, `${refusals.length} refusals`);
});

test("every operation fixture replays through the dispatch to its after, byte for byte, with its previews", async () => {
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

test("every operation fixture adds exactly its new story diagnostics", async () => {
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const after = await readTestFixture(fixture.after);
    assert.notEqual(
      compileStory(after, parsePresentation(after).slides).story,
      null,
      fixture.name,
    );
    assert.deepEqual(
      newCodes(before, after),
      fixture.newStoryDiagnostics,
      fixture.name,
    );
  }
});

test("applying a fixture's last operation again writes nothing (no-op or its refusal)", async () => {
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

test("the compiler accepts the syntax the contracts add: recomputed todayDiagnostics keep only L-003 and L-405", async () => {
  for (const fixture of fixtures) {
    const after = await readTestFixture(fixture.after);
    assert.deepEqual(
      lines(after),
      [
        ...(fixture.todayDiagnostics ?? []).filter((line) => KEPT.test(line)),
        ...(CONTRADICTIONS[fixture.name] ?? []),
      ],
      fixture.name,
    );
  }
});

test("every refusal fixture is refused at its index with its reason, and nothing is written", async () => {
  for (const fixture of refusals) {
    const before = await readTestFixture(fixture.before);
    const result = dispatchStoryOperations(before, fixture.operations);
    assert.equal(result.ok, false, fixture.name);
    assert.equal(result.index, fixture.index, fixture.name);
    assert.equal(result.reason, fixture.reason, fixture.name);
    for (const part of fixture.messageIncludes ?? [])
      assert.ok(
        result.message.includes(part),
        `${fixture.name}: ${result.message}`,
      );
    assert.equal(result.text, undefined, fixture.name);
  }
});
