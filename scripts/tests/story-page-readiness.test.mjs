/**
 * DG-295 S2 (owner decision 2026-12-19): Check readiness on the story page. The sheet reads the
 * version the page reads, and a row offers only the fixes the page can apply: Source changed
 * opens its source and previews the story; a fix that changes the story opens the studio. The
 * walk step storyReadinessWalk proves the entry, the sheet and the reader's absence in the
 * hosted app.
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const page = await server.ssrLoadModule(
  "/src/story-player/page/story-page-readiness.tsx",
);

const SOURCE = "2b4d6f80-9a1c-4e3f-8b5d-7c9e1f2a3b4c";
const problem = (cls, extra = {}) => ({
  class: cls,
  cause: "c",
  stop: 1,
  position: 1,
  blocking: cls !== "source-changed",
  fix: "f",
  ...extra,
});

const run = (p) => {
  const called = [];
  const actions = page.storyPageActions(p, {
    preview: () => called.push("preview"),
    openStudio: () => called.push("studio"),
  });
  for (const action of actions) action.onSelect?.();
  return { actions, called };
};

test("Source changed opens its source in a new tab and previews the story", () => {
  const { actions, called } = run(
    problem("source-changed", { source: SOURCE }),
  );
  assert.deepEqual(
    actions.map((a) => [a.id, a.href ?? null]),
    [
      ["open-source", `#m/doc/${SOURCE}`],
      ["preview", null],
    ],
  );
  assert.deepEqual(called, ["preview"]);
});

test("a fix that changes the story opens the studio", () => {
  for (const cls of [
    "unavailable",
    "media-missing",
    "demo-unframeable",
    "unreachable",
    "over-budget",
    "unfinished",
  ]) {
    const { actions, called } = run(problem(cls, { sceneId: "s1" }));
    assert.deepEqual(
      actions.map((a) => [a.id, a.label]),
      [["open-studio", page.STORY_PAGE_READINESS_LABELS.openInStudio]],
      cls,
    );
    assert.deepEqual(called, ["studio"], cls);
  }
});

test("a Restricted row and a class the page does not know offer nothing", () => {
  assert.deepEqual(run(problem("restricted")).actions, []);
  assert.deepEqual(run(problem("added-later")).actions, []);
});

test("the sheet checks the version the page reads", () => {
  for (const view of [
    "publication-live",
    "publication-approved",
    "revision-live",
    "revision-pinned",
  ])
    assert.equal(page.asReadinessView(view), view);
  assert.equal(page.asReadinessView("something-else"), "publication-live");
});

test("the More menu entry has the studio button's name", () => {
  assert.equal(page.STORY_PAGE_READINESS_LABELS.item, "Check readiness");
});
