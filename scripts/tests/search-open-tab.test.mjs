/**
 * DG-484 (RS-38 contract 4 section 6a): Open and Open tab in the search modal's model. Open tab
 * changes nothing of the modal's state but the list of assets it opened; the status text counts
 * the tabs this modal session opened; Open and "Copy link to this match" go to the shown part's
 * link with the question's words (`&find=`), a title hit to the document without them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}/src/shell/search-modal/model.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const part = (id, link) => ({
  type: "section",
  id,
  label: id,
  labelRanges: [],
  link,
});
const hit = (id, tier, parts = []) => ({
  id,
  title: `Title ${id}`,
  kind: "doc",
  folderId: null,
  source: "publication",
  titleMatch: tier <= 1,
  titleRanges: [],
  matches: [],
  tier,
  parts,
});

test("afterOpenTab leaves every field of the state but the opened list unchanged", () => {
  const state = {
    query: "disaster recovery",
    tab: "doc",
    titlesOnly: true,
    newestFirst: false,
    literal: false,
    selected: "hit:d1",
    parts: { "hit:d1": 1 },
    scrollTop: 312,
    opened: ["d0"],
  };
  const frozen = structuredClone(state);
  const next = model.afterOpenTab(state, hit("d1", 3), false);
  assert.deepEqual(state, frozen, "the state passed in is not changed");
  const { opened, ...rest } = next;
  const { opened: before, ...restBefore } = frozen;
  assert.deepEqual(rest, restBefore);
  assert.deepEqual(before, ["d0"]);
  assert.deepEqual(opened, ["d0", "d1"]);
  // An asset that already had a tab is not counted as opened by this session.
  assert.deepEqual(model.afterOpenTab(next, hit("d2", 3), true).opened, [
    "d0",
    "d1",
  ]);
  // Opening the same asset twice counts it once.
  assert.deepEqual(model.afterOpenTab(next, hit("d1", 3), false).opened, [
    "d0",
    "d1",
  ]);
});

test("the status after Open tab says whether a tab was added and how many this session opened", () => {
  assert.equal(model.openTabStatus(3, false), "Opened in a tab · 3 open");
  assert.equal(model.openTabStatus(2, true), "Already open in a tab · 2 open");
});

test("Open goes to the shown part with the question's words; a title hit to the document without", () => {
  const sections = hit("d1", 3, [
    part("overview", "#m/doc/d1&section=overview"),
    part("dr", "#m/doc/d1&section=dr"),
  ]);
  const words = ["disaster", "recovery"];
  assert.equal(
    model.findLinkOf(sections, 0, words),
    "#m/doc/d1&section=overview&find=disaster+recovery",
  );
  // The part picked in the outline.
  assert.equal(
    model.findLinkOf(sections, 1, words),
    "#m/doc/d1&section=dr&find=disaster+recovery",
  );
  // Tiers 0 and 1: the title matched, the asset opens at its top, nothing to land on.
  assert.equal(
    model.findLinkOf(hit("d2", 0, sections.parts), 0, words),
    "#m/doc/d2",
  );
  assert.equal(model.findLinkOf(hit("d2", 1), 0, words), "#m/doc/d2");
  // A story's slide keeps its story link.
  const story = hit("s1", 3, [part("intro", "#story/s1/intro")]);
  assert.equal(
    model.findLinkOf(story, 0, ["slide"]),
    "#story/s1/intro&find=slide",
  );
  // No words, no `find`.
  assert.equal(model.findLinkOf(sections, 0, []), "#m/doc/d1&section=overview");
});

test("the words marked at the destination are the question's, or the corrected question's", () => {
  assert.deepEqual(model.findQuestionWords("Disaster  Recovery", null), [
    "disaster",
    "recovery",
  ]);
  assert.deepEqual(
    model.findQuestionWords("soverign", {
      items: [],
      stage: "corrected",
      corrected: "sovereign",
    }),
    ["sovereign"],
  );
  assert.deepEqual(
    model.findQuestionWords("soverign", { items: [], stage: "exact" }),
    ["soverign"],
  );
  // Typed filters are not words of the text.
  assert.deepEqual(
    model.findQuestionWords("kind:story tag:security gateway", null),
    ["gateway"],
  );
});

test("the key row names Open tab after Enter for an asset row, and nowhere else", () => {
  const row = { type: "hit", key: "hit:d1", hit: hit("d1", 3) };
  const hints = model.withOpenTabHint(
    model.keyHints({ list: "answer", row, rows: 2 }),
    row,
  );
  const labels = hints.map((h) => h.label);
  const enter = hints.findIndex((h) => h.keys.join() === "↵");
  assert.deepEqual(hints[enter + 1], {
    keys: ["Shift", "↵"],
    label: "open tab",
  });
  assert.equal(labels.filter((l) => l === "open tab").length, 1);
  const action = {
    type: "action",
    key: "action:x",
    action: { id: "x", label: "X" },
  };
  const actionHints = model.keyHints({ list: "actions", row: action, rows: 1 });
  assert.deepEqual(model.withOpenTabHint(actionHints, action), actionHints);
  assert.deepEqual(model.withOpenTabHint([], undefined), []);
});

test("every Open that goes drops the asset's pending Open tab finding; a refused Open keeps it", () => {
  // An asset Open-tabbed earlier holds a pending finding for its first show. Opening it any
  // other way (a title hit, Cmd/Ctrl+Enter to edit, a recent row, a content hit) must not
  // apply that stale finding. An Open that does not go (unsaved edits refuse the move, or
  // "Replace your edits?" is still asked) leaves the asset as it was, pending finding and all.
  const calls = [];
  let goes = true;
  const deps = {
    forgetPending: (path) => calls.push(["forget", path]),
    openDocument: (path, mode) => {
      calls.push(["open", path, mode ?? null]);
      return goes;
    },
    goTo: (path, link, find) => {
      calls.push(["go", path, link, find]);
      return goes;
    },
  };
  const content = hit("a", 3, [part("s-a", "#m/doc/a&section=s-a")]);
  const cases = [
    [model.openPlanOf("p/a", hit("a", 1), 0, ["drill"], false), "open"],
    [model.openPlanOf("p/a", content, 0, ["drill"], true), "open"],
    [model.openPlanOf("p/a", null, 0, ["drill"], false), "open"],
    [model.openPlanOf("p/a", null, 0, ["drill"], true), "open"],
    [model.openPlanOf("p/a", content, 0, ["drill"], false), "go"],
  ];
  for (const [plan, kind] of cases) {
    goes = true;
    calls.length = 0;
    model.openWithPlan(plan, deps);
    assert.equal(calls[0][0], kind, JSON.stringify(plan));
    assert.deepEqual(calls[1], ["forget", "p/a"], JSON.stringify(plan));
    assert.equal(calls.length, 2);

    goes = false;
    calls.length = 0;
    model.openWithPlan(plan, deps);
    assert.equal(calls[0][0], kind, JSON.stringify(plan));
    assert.equal(
      calls.length,
      1,
      `refused, nothing forgotten: ${JSON.stringify(plan)}`,
    );
  }
  goes = true;
  calls.length = 0;
  model.openWithPlan(
    model.openPlanOf("p/a", content, 0, ["drill"], true),
    deps,
  );
  assert.deepEqual(calls[0], ["open", "p/a", "edit"]);
  calls.length = 0;
  model.openWithPlan(
    model.openPlanOf("p/a", content, 0, ["drill"], false),
    deps,
  );
  assert.deepEqual(calls[0], [
    "go",
    "p/a",
    "#m/doc/a&section=s-a&find=drill",
    ["drill"],
  ]);
});
