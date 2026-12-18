/**
 * DG-541: what a comparison of two versions of a board outlines (`src/whiteboard/compare/
 * board-marks.ts`), and bringing removed objects back with its Undo (`restore-selected.ts`). The
 * panes themselves: `whiteboard-compare-view.test.mjs`, and in a browser `whiteboardReviewWalk`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/whiteboard/compare/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { compareBoards, sharedHome } = await load("board-marks.ts");
const { RESTORE_SELECTED, restoreSelected, undoRestore } = await load(
  "restore-selected.ts",
);

const board = (objects, rest = []) =>
  ["whiteboard: 1", "title: Plan", "objects:"]
    .concat(
      objects.map((line) => `  - {${line}}`),
      rest,
      "",
    )
    .join("\n");
const shape = (id, x, y = 0) =>
  `id: ${id}, type: shape, shape: rect, box: {x: ${x}, y: ${y}, w: 100, h: 80}`;
const sticky = (id, x, y) =>
  `id: ${id}, type: sticky, box: {x: ${x}, y: ${y}, w: 120, h: 120}`;
const line = (id, from, to) =>
  `id: ${id}, type: connector, from: {object: ${from}, anchor: right}, to: {object: ${to}, anchor: left}`;

const GROUP = [
  shape("r1", 0),
  shape("r2", 200),
  shape("r3", 400),
  line("c1", "r1", "r2"),
  line("c2", "r2", "r3"),
  "id: g1, type: group, members: [r1, r2, r3, c1, c2]",
];
const KEPT = shape("r4", 0, 300);
const full = board([KEPT, ...GROUP]);
const without = board([KEPT]);
const later = board([KEPT, sticky("s1", 600, 300)]);

const idsOf = (text) => loadWhiteboard(text).board.objects.map((o) => o.id);

test("a group removed whole is one mark, at its old place", () => {
  const { marks, unplaced } = compareBoards(full, later);
  assert.deepEqual(
    marks.map(({ id, change, object }) => [id, change, object]),
    [
      ["g1", "removed", true],
      ["s1", "added", true],
    ],
  );
  assert.deepEqual(marks[0].before, { x: 0, y: 0, w: 500, h: 80 });
  assert.equal(marks[0].after, null);
  assert.equal(marks[1].before, null);
  assert.equal(unplaced, 0);
});

test("a moved object has both places; a removed member of a kept group is its own mark", () => {
  const { marks } = compareBoards(
    full,
    full
      .replace(
        "{x: 0, y: 300, w: 100, h: 80}",
        "{x: 50, y: 300, w: 100, h: 80}",
      )
      .replace("[r1, r2, r3, c1, c2]", "[r1, r2, c1]")
      .split("\n")
      .filter((row) => !/id: (r3|c2),/.test(row))
      .join("\n"),
  );
  const by = Object.fromEntries(marks.map((mark) => [mark.id, mark]));
  assert.equal(by.r4.change, "changed");
  assert.equal(by.r4.before.x, 0);
  assert.equal(by.r4.after.x, 50);
  assert.equal(by.r3.change, "removed");
  assert.equal(by.c2.change, "removed");
  assert.ok(marks.findIndex((m) => m.id === "r3") < marks.indexOf(by.r4));
});

test("a change without a place on the board is counted, not drawn; an area is drawn", () => {
  const { marks, unplaced } = compareBoards(
    without,
    board(
      [KEPT],
      [
        "areas:",
        "  - {id: a1, name: Scope, rect: {x: 0, y: 0, w: 300, h: 200}}",
        "steps:",
        "  - {id: p1, title: Start, view: {area: a1}}",
      ],
    ),
  );
  assert.deepEqual(
    marks.map((mark) => [mark.id, mark.change, mark.object]),
    [["a1", "added", false]],
  );
  assert.equal(unplaced, 1);
});

test("one camera fits both versions; an unreadable text has no picture", () => {
  const home = sharedHome(compareBoards(full, later));
  assert.ok(home.x <= 0 && home.y <= 0);
  assert.ok(home.x + home.w >= 720 && home.y + home.h >= 420);
  const broken = compareBoards("objects: 3", later);
  assert.equal(broken.left, null);
  assert.ok(broken.right);
  assert.equal(sharedHome(compareBoards("x", "y")), null);
});

/** A board on a server: `between` is saved by someone else just before the next save arrives. */
function server(text, { settled = true, between = [] } = {}) {
  const state = { text, number: 5, saves: [] };
  return {
    state,
    host: {
      settle: async () => settled,
      head: async () => ({
        revisionId: `rev-${state.number}`,
        text: state.text,
        schemaVersion: "v1",
        etag: `"${state.number}"`,
      }),
      async save(input, etag) {
        const other = between.shift();
        if (other instanceof Error) throw other;
        if (other) {
          state.text = other;
          state.number += 1;
        }
        if (etag !== `"${state.number}"`)
          throw Object.assign(new Error("moved"), { moved: true });
        state.text = input.yaml;
        state.number += 1;
        state.saves.push(input);
      },
      moved: (error) => error.moved === true,
    },
  };
}
const earlier = { revisionId: "rev-2", text: full };

test("a removed group comes back with its IDs beside what was added since, in one version", async () => {
  const { host, state } = server(later);
  const back = await restoreSelected(host, earlier, ["g1"]);
  assert.equal(back.ok, true);
  assert.deepEqual([...back.ids].sort(), ["c1", "c2", "g1", "r1", "r2", "r3"]);
  assert.deepEqual(idsOf(state.text).sort(), [
    "c1",
    "c2",
    "g1",
    "r1",
    "r2",
    "r3",
    "r4",
    "s1",
  ]);
  assert.equal(state.saves.length, 1);
  assert.deepEqual(state.saves[0].returnedFromRevisionIds, ["rev-2"]);
  assert.equal(state.saves[0].expectedRevisionId, "rev-5");
  assert.equal(state.saves[0].summary, RESTORE_SELECTED.summary(6));
});

test("someone else's save in between is kept, and a second one is an error", async () => {
  const other = board([KEPT, sticky("s1", 600, 300), sticky("s2", 800, 300)]);
  const one = server(later, { between: [other] });
  assert.equal((await restoreSelected(one.host, earlier, ["g1"])).ok, true);
  assert.ok(idsOf(one.state.text).includes("s2"));
  assert.ok(idsOf(one.state.text).includes("g1"));
  assert.equal(one.state.saves.length, 1);

  const two = server(later, { between: [other, later] });
  await assert.rejects(restoreSelected(two.host, earlier, ["g1"]), /moved/);
  assert.equal(two.state.saves.length, 0);

  const refused = server(later, { between: [new Error("no access")] });
  await assert.rejects(
    restoreSelected(refused.host, earlier, ["g1"]),
    /no access/,
  );
});

test("Undo takes the restored objects away and keeps what was done since", async () => {
  const { host, state } = server(later);
  const back = await restoreSelected(host, earlier, ["g1"]);
  state.text = state.text.replace(
    "objects:\n",
    `objects:\n  - {${sticky("s3", 900, 300)}}\n`,
  );
  const undone = await undoRestore(host, back.ids);
  assert.equal(undone.ok, true);
  assert.deepEqual(idsOf(state.text).sort(), ["r4", "s1", "s3"]);
  assert.equal(state.saves[1].returnedFromRevisionIds, undefined);
  assert.deepEqual(await undoRestore(host, back.ids), {
    ok: false,
    detail: RESTORE_SELECTED.gone,
  });
});

test("nothing is saved over unsaved edits, or when everything is still on the board", async () => {
  const unsaved = server(later, { settled: false });
  assert.deepEqual(await restoreSelected(unsaved.host, earlier, ["g1"]), {
    ok: false,
    detail: RESTORE_SELECTED.unsaved,
  });
  const there = server(full);
  const result = await restoreSelected(there.host, earlier, ["g1"]);
  assert.equal(result.ok, false);
  assert.ok(result.detail.length > 0);
  assert.equal(there.state.saves.length + unsaved.state.saves.length, 0);
});
