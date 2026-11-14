/**
 * DG-284 (RS-24 acceptance A03, A04 structural part): the pure pane solver at the specification's
 * widths, its 32 px hysteresis, and that a squeezed width is never the person's own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const solver = (
  await runnerImport(`${root}src/shell/workspace-layout.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { solveWorkspaceLayout: solve, dragLibrary, dragSplit } = solver;

const doc = (mode, support = null, extra = {}) => ({
  surface: "document",
  mode,
  support,
  libraryCollapsed: false,
  libraryWidth: 280,
  ...extra,
});
const diagram = (source, support = null) => ({
  surface: "diagram",
  source,
  support,
  libraryCollapsed: false,
  libraryWidth: 280,
});
/** Every docked width across the row, dividers included, adds up to the workspace. */
const total = (l) =>
  l.library.width +
  1 +
  l.primary.width +
  (l.second.state === "docked" ? 1 + l.second.width : 0) +
  (l.support.state === "docked" ? 1 + l.support.width : 0);

test("1718 Compare + Comments: library, two panes and comments all docked", () => {
  const l = solve(doc("compare", "comments"), 1718);
  assert.deepEqual(
    [l.library, l.primary.width, l.second, l.support.width],
    [
      { state: "expanded", width: 280 },
      558,
      { state: "docked", width: 557 },
      320,
    ],
  );
  assert.equal(total(l), 1718);
  assert.equal(l.notice, null);
});

test("1280 Compare: the library becomes the rail, both panes stay", () => {
  const l = solve(doc("compare"), 1280);
  assert.equal(l.library.state, "rail");
  assert.equal(l.library.width, 48);
  assert.deepEqual([l.primary.width, l.second.width], [615, 615]);
  assert.equal(total(l), 1280);
  assert.equal(l.effectiveMode, "compare");
});

test("1280 Compare + Comments: rail + editor + 320 comments, preview hidden with a notice", () => {
  const l = solve(doc("compare", "comments"), 1280);
  assert.equal(l.library.state, "rail");
  assert.equal(l.second.state, "alternate");
  assert.equal(l.support.width, 320, "comments keep 320, not compacted");
  assert.equal(l.primary.width, 1280 - 48 - 1 - 1 - 320);
  assert.equal(
    l.effectiveMode,
    "write",
    "the selector shows what is on screen",
  );
  assert.equal(l.notice, "preview-hidden-for-support");
  assert.equal(
    solver.layoutNotice(l),
    "Preview is hidden while comments are open.",
  );
  assert.equal(total(l), 1280);
  const closed = solve(doc("compare", null), 1280, l);
  assert.equal(
    closed.second.state,
    "docked",
    "closing comments restores Compare",
  );
});

test("1024 Compare: Write and Preview become alternates; no pane below 480", () => {
  const l = solve(doc("compare"), 1024);
  assert.equal(l.second.state, "alternate");
  assert.equal(l.primary.width, 1024 - 48 - 1);
  assert.equal(l.notice, null, "hidden for width, not for comments");
  const withComments = solve(doc("compare", "comments"), 1024);
  assert.ok(withComments.primary.width >= 480);
  assert.equal(withComments.support.state, "docked");
});

test("390: the phone arrangement, library and support as sheets", () => {
  const l = solve(doc("write", "comments"), 390);
  assert.equal(l.phone, true);
  assert.equal(l.library.state, "sheet");
  assert.equal(l.support.state, "sheet");
  assert.equal(l.primary.width, 390);
});

test("diagram Source: 1718 docked beside a 1076 canvas, 1280 rail + 360 + canvas, 1024 alternate", () => {
  const wide = solve(diagram(true), 1718);
  assert.deepEqual(
    [wide.library.width, wide.second.width, wide.primary.width],
    [280, 360, 1076],
  );
  const mid = solve(diagram(true), 1280);
  assert.equal(mid.library.state, "rail");
  assert.equal(mid.second.state, "docked", "no automatic hiding of Source");
  assert.equal(mid.primary.width, 1280 - 48 - 1 - 360 - 1);
  assert.ok(mid.primary.width >= 640);
  const narrow = solve(diagram(true), 1024);
  assert.equal(narrow.second.state, "alternate");
  assert.equal(narrow.notice, "source-alternate");
  assert.equal(narrow.primary.width, 1024 - 48 - 1);
  for (const l of [wide, mid, narrow])
    assert.equal(total(l), l === wide ? 1718 : l === mid ? 1280 : 1024);
});

test("the support panel compacts to 288 before it leaves the docked row", () => {
  const l = solve(doc("write", "comments"), 768 + 160);
  // 928 - 48 - 1 - 1 - 320 = 558 fits at 320 on the rail.
  assert.equal(l.support.width, 320);
  const tight = solve(doc("write", "comments"), 870);
  // 870 - 48 - 1 - 1 - 320 = 500 < 540; at 288 it is 532 < 540; so a sheet.
  assert.equal(tight.support.state, "sheet");
  assert.deepEqual(tight.compactions, [
    "library-rail",
    "support-compact",
    "support-sheet",
  ]);
  const compact = solve(doc("write", "comments"), 890);
  // 890 - 48 - 1 - 1 - 288 = 552 fits; at 320 it is 520 does not.
  assert.equal(compact.support.state, "docked");
  assert.equal(compact.support.width, 288);
});

test("hysteresis: a step taken for width is undone only with 32 px spare", () => {
  // Compare on the rail needs 48 + 1 + 1 + 2 * 540 = 1130 px; the library expanded needs 1362.
  const narrow = solve(doc("compare"), 1361);
  assert.equal(narrow.library.state, "rail");
  const justFits = solve(doc("compare"), 1362, narrow);
  assert.equal(justFits.library.state, "rail", "within 32 px: stays the rail");
  const spare = solve(doc("compare"), 1394, narrow);
  assert.equal(spare.library.state, "expanded", "32 px spare: restored");
  assert.equal(
    solve(doc("compare"), 1362).library.state,
    "expanded",
    "no previous: fits as asked",
  );
  const shrinking = solve(doc("compare"), 1362, spare);
  assert.equal(
    shrinking.library.state,
    "expanded",
    "going narrower needs no margin",
  );
});

test("the solver never changes the request: a squeezed width is never the person's own", () => {
  const request = Object.freeze(
    doc("compare", "comments", { libraryWidth: 300 }),
  );
  for (const width of [1718, 1280, 1024, 390]) solve(request, width);
  assert.equal(request.libraryWidth, 300);
  const squeezed = solve(request, 1280);
  assert.equal(squeezed.library.width, 48);
  assert.equal(
    solve(request, 1718).library.width,
    300,
    "space back: the person's width",
  );
});

test("drags are the only way a width is stored; past the widest library opens nothing (GitHub #33)", () => {
  const request = doc("compare");
  assert.equal(dragLibrary(request, 100).libraryWidth, 240);
  assert.equal(dragLibrary(request, 300).libraryWidth, 300);
  assert.equal("openExplorer" in dragLibrary(request, 420), false);
  const layout = solve(request, 1718);
  const room = layout.primary.width + layout.second.width;
  const dragged = dragSplit(request, layout, 200);
  assert.equal(
    Math.round(dragged.split * room),
    480,
    "never below the 480 floor",
  );
  const after = solve(dragged, 1718);
  assert.ok(after.primary.width >= 480 && after.second.width >= 480);
});

test("the document row as measured: Compare docks at 540 + 1 + 540, with the solver's hysteresis and notice", () => {
  const { solveDocumentRow: row, layoutNotice } = solver;
  assert.equal(row(1081, null).second.state, "docked");
  const narrow = row(1080, null);
  assert.equal(narrow.second.state, "alternate");
  assert.equal(narrow.effectiveMode, "write");
  assert.equal(layoutNotice(narrow), null, "hidden for width alone: no notice");
  assert.equal(
    row(1100, null, narrow).second.state,
    "alternate",
    "back only with 32 px spare",
  );
  assert.equal(row(1113, null, narrow).second.state, "docked");
  // 1280 window, the 48 px rail, 320 comments: a 910 px row (1231 without comments).
  const comments = row(910, "comments");
  assert.equal(comments.second.state, "alternate");
  assert.equal(
    layoutNotice(comments),
    "Preview is hidden while comments are open.",
  );
  assert.equal(
    layoutNotice(row(910, "details")),
    "Preview is hidden while details are open.",
  );
  assert.equal(
    layoutNotice(row(500, "comments")),
    null,
    "no notice where closing the panel would not bring Compare back",
  );
});

test("a locked library is drawn as measured: never railed, its width taken as is", () => {
  const locked = doc("compare", null, {
    libraryWidth: 256,
    libraryLocked: true,
  });
  const at1280 = solve(locked, 1280);
  assert.equal(at1280.library.state, "expanded");
  assert.equal(at1280.library.width, 256, "the shell's own width, not clamped");
  assert.equal(at1280.second.state, "alternate", "the panes give way instead");
  assert.ok(!at1280.compactions.includes("library-rail"));
  const railed = solve({ ...locked, libraryCollapsed: true }, 1280);
  assert.equal(railed.library.width, 48);
  assert.equal(railed.second.state, "docked");
});
