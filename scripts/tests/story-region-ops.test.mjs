// DG-365: the slide editor's region operations (src/spec/story-ops/region-ops.ts), addRegion and
// moveRegion, replayed against tests/fixtures/stories-rework/editor/ byte for byte, with their
// previews, the repeat refusal, the other refusals, and CRLF sources kept CRLF.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const { REGION_OPERATIONS, REGION_OPERATION_NAMES, addRegion, moveRegion } =
  await server.ssrLoadModule(`${root}src/spec/story-ops/region-ops.ts`);

const run = (text, operations) => {
  let current = text;
  const previews = [];
  for (const { op, ...args } of operations) {
    const result = REGION_OPERATIONS[op](current, args);
    if (!result.ok) return result;
    previews.push(result.preview);
    current = result.text;
  }
  return { ok: true, text: current, previews };
};

test("the table holds addRegion and moveRegion", () => {
  assert.deepEqual([...REGION_OPERATION_NAMES], ["addRegion", "moveRegion"]);
});

async function checkFixture(name) {
  const fixture = JSON.parse(
    await read(`tests/fixtures/stories-rework/editor/${name}.json`),
  );
  const before = await read(fixture.before);
  const expected = await read(fixture.after);
  const result = run(before, fixture.operations);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.text, expected);
  assert.deepEqual(result.previews, fixture.previews);
  const again = run(expected, fixture.operations);
  assert.equal(again.ok, false);
  assert.equal(again.reason, fixture.repeat);
}

test("fixture add-region: byte for byte, previews, repeat", () =>
  checkFixture("add-region"));
test("fixture move-region-default: byte for byte, previews, repeat", () =>
  checkFixture("move-region-default"));
test("fixture move-region-named: byte for byte, previews, repeat", () =>
  checkFixture("move-region-named"));

test("refusals: unknown slide, a heading, an empty body, a bad name, the same region", async () => {
  const base = await read("tests/fixtures/stories-rework/base.md");
  const cases = [
    [
      addRegion(base, { slideId: "s-none", region: "cta", body: "x" }),
      "unknown-id",
    ],
    [
      addRegion(base, { slideId: "s-next", region: "title", body: "x" }),
      "invalid-value",
    ],
    [
      addRegion(base, { slideId: "s-next", region: "contact", body: "  " }),
      "invalid-value",
    ],
    [
      addRegion(base, { slideId: "s-next", region: "Bad Name", body: "x" }),
      "invalid-value",
    ],
    [
      addRegion(base, { slideId: "s-next", region: "cta", body: "x" }),
      "duplicate-id",
    ],
    [
      moveRegion(base, { slideId: "s-next", from: "cta", to: "cta" }),
      "invalid-value",
    ],
    [
      moveRegion(base, { slideId: "s-security", from: "left", to: null }),
      "unknown-id",
    ],
  ];
  for (const [result, reason] of cases) {
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason, result.message);
  }
});

test("a body that would end the slide is refused, nothing written", async () => {
  const base = await read("tests/fixtures/stories-rework/base.md");
  const result = addRegion(base, {
    slideId: "s-next",
    region: "contact",
    body: "a\n---\nb",
  });
  assert.equal(result.ok, false);
});

test("CRLF stays CRLF", async () => {
  const base = (await read("tests/fixtures/stories-rework/base.md")).replace(
    /\n/g,
    "\r\n",
  );
  const added = addRegion(base, {
    slideId: "s-next",
    region: "contact",
    body: "pilot",
  });
  assert.equal(added.ok, true);
  assert.equal(added.text.replace(/\r\n/g, "").includes("\n"), false);
  const moved = moveRegion(base, {
    slideId: "s-overview",
    from: null,
    to: "left",
  });
  assert.equal(moved.ok, true);
  assert.equal(moved.text.replace(/\r\n/g, "").includes("\n"), false);
  const expected = (
    await read(
      "tests/fixtures/stories-rework/editor/move-region-default.after.md",
    )
  ).replace(/\n/g, "\r\n");
  assert.equal(moved.text, expected);
});
