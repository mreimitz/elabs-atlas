/**
 * DG-491: the pure parts of the new user's slots: Get set up (steps, progress, when the card
 * shows), the one "connect an assistant" target, See what good looks like (newest of each kind
 * from Examples) and Shared with you.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const facts = (over = {}) => ({
  signedIn: true,
  hasKey: false,
  ownsAsset: false,
  follows: false,
  hidden: false,
  ...over,
});

test("a fresh account has one of four steps done, and each fact ticks its own step", () => {
  assert.deepEqual(ui.setupProgress(facts()), { done: 1, total: 4 });
  const ticked = (over) =>
    ui
      .setupSteps(facts(over))
      .filter((s) => s.done)
      .map((s) => s.id);
  assert.deepEqual(ticked({}), ["signedIn"]);
  assert.deepEqual(ticked({ hasKey: true }), ["signedIn", "connect"]);
  assert.deepEqual(ticked({ ownsAsset: true }), ["signedIn", "firstAsset"]);
  assert.deepEqual(ticked({ follows: true }), ["signedIn", "follow"]);
  assert.deepEqual(ui.setupProgress(facts({ hasKey: true, follows: true })), {
    done: 3,
    total: 4,
  });
});

test("the steps read as state image 02 words them; only the connect step has a link, to the one target", () => {
  const steps = ui.setupSteps(facts());
  assert.deepEqual(
    steps.map((s) => s.label),
    [
      "Signed in with your company account",
      "Connect an assistant",
      "Create or import your first asset",
      "Follow a project or product",
    ],
  );
  assert.deepEqual(
    steps.filter((s) => s.link).map((s) => s.id),
    ["connect"],
  );
  assert.equal(steps[1].link.label, "Open connection settings");
  assert.equal(steps[1].link.href, ui.CONNECT_ASSISTANT_TARGET);
  // 491-C: both Connect links open Settings on the MCP tab, where the personal key is made.
  assert.equal(ui.CONNECT_ASSISTANT_TARGET, "#settings&tab=mcp");
});

test("the card is absent once all four are done or the person hid it, whatever else is true", () => {
  assert.equal(ui.setupVisible(null), false);
  assert.equal(ui.setupVisible(facts()), true);
  assert.equal(ui.setupVisible(facts({ hasKey: true })), true);
  const done = { hasKey: true, ownsAsset: true, follows: true };
  assert.equal(ui.setupVisible(facts(done)), false);
  assert.equal(ui.setupVisible(facts({ hidden: true })), false);
  assert.equal(ui.setupVisible(facts({ ...done, hidden: true })), false);
});

const folders = [
  { id: "pub", parentId: null, slot: "public-root" },
  { id: "ex", parentId: "pub", slot: "public-examples" },
  { id: "ex-sub", parentId: "ex", slot: null },
  { id: "assets", parentId: "pub", slot: "public-assets" },
];
const item = (id, kind, publishedAt, folderId = "ex") => ({
  id,
  kind,
  folderId,
  title: id,
  publishedAt,
  owner: { id: "o", displayName: "Owner" },
});

test("examples: the newest of each kind from Examples, in card order, a kind without one left out", () => {
  const picked = ui.pickExamples(
    [
      item("d-old", "diagram", "2026-01-01T00:00:00Z"),
      item("d-new", "diagram", "2026-03-01T00:00:00Z", "ex-sub"),
      item("story", "story", "2026-02-01T00:00:00Z"),
      item("doc", "doc", "2026-02-02T00:00:00Z"),
      item("elsewhere", "product", "2026-04-01T00:00:00Z", "assets"),
      item("comp", "component", "2026-04-01T00:00:00Z"),
    ],
    folders,
  );
  assert.deepEqual(
    picked.map((p) => p.id),
    ["d-new", "doc", "story"],
  );
});

test("examples: no example, or no Examples folder, gives an empty pick", () => {
  assert.deepEqual(ui.pickExamples([], folders), []);
  assert.deepEqual(
    ui.pickExamples(
      [item("d", "diagram", "2026-01-01T00:00:00Z")],
      [folders[0]],
    ),
    [],
  );
});

test("shared with you: new shares first, then the listing, once per document, three at most", () => {
  const since = [
    {
      kind: "folder-changes",
      target: { type: "folder", id: "f", title: "A folder" },
    },
    {
      kind: "document-shared",
      target: { type: "document", id: "b", title: "B" },
    },
  ];
  const shared = [
    { id: "a", title: "A", kind: "diagram" },
    { id: "b", title: "B", kind: "story" },
    { id: "c", title: "C", kind: "doc" },
    { id: "d", title: "D", kind: "doc" },
  ];
  assert.deepEqual(ui.sharedWithYouRows(since, shared), [
    { id: "b", title: "B", kind: "story" },
    { id: "a", title: "A", kind: "diagram" },
    { id: "c", title: "C", kind: "doc" },
  ]);
  assert.deepEqual(ui.sharedWithYouRows([], []), []);
});

test("a list slot with no rows is absent once its read answered; loading and failed still draw", () => {
  assert.equal(ui.absentWhenEmpty(true, 0), true);
  assert.equal(ui.absentWhenEmpty(true, 2), false);
  assert.equal(ui.absentWhenEmpty(false, 0), false);
});
