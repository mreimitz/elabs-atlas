/**
 * DG-541: where a frame or layout of a board is shown (`src/whiteboard/part-uses.ts`), and what a
 * removal says about it. The question itself is proved in the browser by `whiteboardReviewWalk`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: { PART_USES_LABELS: labels, partUsesReader, placesOf, removalUses },
} = await runnerImport(`${root}src/whiteboard/part-uses.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

const entry = (documentId, title = documentId) => ({
  id: documentId,
  documentId,
  title,
  kind: "doc",
  latest: true,
  published: false,
});
const page = (items, nextCursor = null, unreadableCount = 0) => ({
  items,
  nextCursor,
  unreadableCount,
});
const reader = (answers) => ({
  known: () => null,
  async read(part) {
    const answer = answers[part];
    if (answer instanceof Error) throw answer;
    return answer ?? { readable: [], unreadable: 0 };
  },
});
const uses = (readable, unreadable = 0) => ({ readable, unreadable });

test("the pages of one part are added up, and asked for once at a time", async () => {
  const asked = [];
  let time = 0;
  const read = partUsesReader(
    async (part, cursor) => {
      asked.push([part, cursor]);
      return cursor === null
        ? page([entry("d1")], "next", 1)
        : page([entry("d2")], null, 2);
    },
    () => time,
  );
  assert.equal(read.known("frame:f1"), null);
  const [first, second] = await Promise.all([
    read.read("frame:f1"),
    read.read("frame:f1"),
  ]);
  assert.equal(first, second);
  assert.deepEqual(asked, [
    ["frame:f1", null],
    ["frame:f1", "next"],
  ]);
  assert.deepEqual(
    first.readable.map(({ documentId }) => documentId),
    ["d1", "d2"],
  );
  assert.equal(first.unreadable, 3);
  assert.equal(placesOf(first), 5);

  time = 29_000;
  await read.read("frame:f1");
  assert.equal(asked.length, 2, "a fresh answer is given again");
  time = 31_000;
  await read.read("frame:f1");
  assert.equal(asked.length, 4, "an old one is not");
  assert.equal(placesOf(read.known("frame:f1")), 5);
});

test("an endless list stops, and a failed request can be made again", async () => {
  let calls = 0;
  const endless = partUsesReader(async () => {
    calls++;
    return page([], "more");
  });
  await endless.read("frame:f1");
  assert.equal(calls, 5);

  let fail = true;
  const flaky = partUsesReader(async () => {
    if (fail) throw new Error("offline");
    return page([entry("d1")]);
  });
  await assert.rejects(flaky.read("frame:f1"), /offline/);
  fail = false;
  assert.equal(placesOf(await flaky.read("frame:f1")), 1);
});

test("a removal nobody else would notice asks nothing", async () => {
  assert.equal(
    await removalUses(reader({}), [{ type: "frame", id: "f1" }]),
    null,
  );
});

test("a removal names each document once and says what is shown", async () => {
  const answer = await removalUses(
    reader({
      "frame:f1": uses([entry("d1"), entry("d2")], 1),
      "layout:l1": uses([entry("d2")]),
    }),
    [
      { type: "frame", id: "f1" },
      { type: "layout", id: "l1" },
      { type: "frame", id: "f2" },
    ],
  );
  assert.deepEqual(
    answer.readable.map(({ documentId }) => documentId),
    ["d1", "d2"],
  );
  assert.equal(answer.unreadable, 1);
  assert.deepEqual(answer.shown, ["frame", "layout"]);
  assert.equal(answer.unknown, false);
  assert.equal(labels.title(answer.shown), "Delete what is shown elsewhere?");
  assert.equal(
    labels.warning(answer),
    "Some of these frames and layouts are shown in 3 places. They will show a missing-target note until they are updated.",
  );
});

test("the warning about one frame uses the words of the design", async () => {
  const two = await removalUses(
    reader({ "frame:f1": uses([entry("d1"), entry("d2")]) }),
    [{ type: "frame", id: "f1" }],
  );
  assert.equal(labels.title(two.shown), "Delete this frame?");
  assert.equal(
    labels.warning(two),
    "This frame is shown in 2 places. They will show a missing-target note until they are updated.",
  );
  const one = await removalUses(reader({ "layout:l1": uses([], 1) }), [
    { type: "layout", id: "l1" },
  ]);
  assert.equal(
    labels.warning(one),
    "This layout is shown in 1 place. It will show a missing-target note until it is updated.",
  );
});

test("a failed check is said, and an ended one asks nothing at all", async () => {
  const parts = [{ type: "frame", id: "f1" }];
  const failed = await removalUses(
    reader({ "frame:f1": new Error("offline") }),
    parts,
  );
  assert.equal(failed.unknown, true);
  assert.equal(placesOf(failed), 0);
  assert.equal(labels.title(failed.shown), "Delete anyway?");
  assert.match(labels.warning(failed), /could not check/);
  await assert.rejects(
    removalUses(
      reader({ "frame:f1": new DOMException("Aborted", "AbortError") }),
      parts,
    ),
    { name: "AbortError" },
  );
});
