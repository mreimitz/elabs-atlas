/**
 * Owner ruling 2026-11-22 ("Reader, back to edit"): in Edit, a route's Play opens the reader on
 * that route, and leaving the reader comes back to Edit. The hand-off between the two
 * (`src/story-player/page/story-edit-play.ts`) is taken once, keeps the route and the scene the
 * author had selected, lapses when the reader never opened, and forgets a record made under
 * another account.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
// One module graph, so the account the test sets is the one the hand-off reads.
const entry = "/@story-edit-play-test";
const { module: api } = await runnerImport(entry, {
  root,
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "story-edit-play-test",
      resolveId(id) {
        if (id === entry) return "\0" + entry;
      },
      load(id) {
        if (id === "\0" + entry)
          return [
            'export { setStorageAccount } from "/src/managed/account-storage.ts";',
            'export * from "/src/story-player/page/story-edit-play.ts";',
          ].join("\n");
      },
    },
  ],
});
const {
  setStorageAccount,
  dropEditPlay,
  holdEditReturn,
  peekEditReturn,
  playFromEdit,
  takeEditPlay,
  takeEditReturn,
  EDIT_PLAY_LIFETIME_MS,
} = api;

const place = (routeId, selection = null) => ({ routeId, selection });

test("Edit's Play hands its route to the reader once", () => {
  playFromEdit("story-a", place("r-short"));
  assert.equal(takeEditPlay("story-b"), null, "another story asked nothing");
  assert.deepEqual(takeEditPlay("story-a"), place("r-short"));
  assert.equal(takeEditPlay("story-a"), null, "taken once");
});

test("a Play whose save kept Edit asks nothing of the reader", () => {
  playFromEdit("story-a", place("r-main"));
  dropEditPlay("story-a");
  assert.equal(takeEditPlay("story-a"), null);
});

test("a Play whose reader never opened lapses, so a later reader visit does not play it", () => {
  playFromEdit("story-a", place("r-main"), 1_000);
  assert.deepEqual(
    takeEditPlay("story-a", 1_000 + EDIT_PLAY_LIFETIME_MS),
    place("r-main"),
    "still asked at the end of its lifetime",
  );
  playFromEdit("story-a", place("r-main"), 1_000);
  assert.equal(takeEditPlay("story-a", 1_001 + EDIT_PLAY_LIFETIME_MS), null);
  assert.equal(takeEditPlay("story-a", 1_000), null, "a lapsed record is gone");
});

test("the scene the author had selected goes to the reader and back to Edit", () => {
  const selected = place("r-short", { route: "r-short", key: "s-demo" });
  playFromEdit("story-a", selected);
  const played = takeEditPlay("story-a");
  assert.deepEqual(played, selected);
  holdEditReturn("story-a", played);
  assert.deepEqual(peekEditReturn("story-a"), selected, "peeking keeps it");
  assert.deepEqual(takeEditReturn("story-a"), selected);
  assert.equal(peekEditReturn("story-a"), null);
});

test("leaving the reader returns to Edit once, on the route it played", () => {
  holdEditReturn("story-a", place("r-short"));
  assert.deepEqual(takeEditReturn("story-a"), place("r-short"));
  assert.equal(takeEditReturn("story-a"), null, "taken once");
  // A new Play replaces a return Edit never showed.
  holdEditReturn("story-a", place("r-old"));
  playFromEdit("story-a", place("r-main"));
  assert.equal(takeEditReturn("story-a"), null);
  assert.deepEqual(takeEditPlay("story-a"), place("r-main"));
});

test("another account forgets the hand-off", () => {
  setStorageAccount({ tenantId: "t", id: "author" });
  playFromEdit("story-a", place("r-short"));
  holdEditReturn("story-b", place("r-main"));
  setStorageAccount({ tenantId: "t", id: "someone-else" });
  assert.equal(takeEditPlay("story-a"), null);
  assert.equal(takeEditReturn("story-b"), null);
  setStorageAccount(null);
});
