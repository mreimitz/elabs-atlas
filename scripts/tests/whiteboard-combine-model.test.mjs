/**
 * DG-567: the choices of "Combine with the published board"
 * (src/managed/whiteboard-combine/combine-model.ts) and the guard of its answers
 * (combine-guards.ts): every conflict needs a choice, "All …" leaves made choices unless pressed
 * again, each side reads its own board, and the exact answer shapes.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

let model;
let guards;
before(async () => {
  model = await load("src/managed/whiteboard-combine/combine-model.ts");
  guards = await load("src/managed/whiteboard-combine/combine-guards.ts");
});

const conflict = (id, over = {}) => ({
  id,
  item: "object",
  type: "sticky",
  kind: "both-changed",
  properties: ["text"],
  choice: null,
  ...over,
});
const A = conflict("n1");
const B = conflict("n2", { properties: ["geometry", "color"] });
const C = conflict("n3", { kind: "deleted-in-published", properties: [] });

const YOURS = `whiteboard: 1
title: Yours
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: Mine }
  - { id: n2, type: sticky, box: { x: 9, y: 0, w: 100, h: 80 }, color: blue, text: Two }
  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Kept by me }
`;
const PUBLISHED = `whiteboard: 1
title: Public
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: Theirs }
  - { id: n2, type: sticky, box: { x: 7, y: 0, w: 100, h: 80 }, color: red, text: Two }
`;

const UUID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const preview = (over = {}) => ({
  proposalId: UUID(1),
  outcome: "conflicts",
  conflicts: [A],
  notes: [],
  renamed: [],
  headRevisionId: UUID(2),
  basePublicationId: UUID(3),
  currentPublicationId: UUID(4),
  yours: YOURS,
  earlier: YOURS,
  published: PUBLISHED,
  ...over,
});

test("Combine waits for a choice on every conflict, and an invalid board never combines", () => {
  const p = preview({ conflicts: [A, B] });
  let state = model.NO_CHOICES;
  assert.equal(model.openCount(p.conflicts, state), 2);
  assert.equal(model.canCombine(p, state), false);
  state = model.choose(state, "n1", "yours");
  assert.equal(model.openCount(p.conflicts, state), 1);
  assert.equal(model.canCombine(p, state), false);
  state = model.choose(state, "n2", "published");
  assert.equal(model.canCombine(p, state), true);
  assert.deepEqual(model.resolutionsFor(p.conflicts, state), {
    n1: "yours",
    n2: "published",
  });
  assert.equal(
    model.canCombine(
      preview({ outcome: "invalid", conflicts: [], detail: "Bad" }),
      model.NO_CHOICES,
    ),
    false,
  );
  assert.equal(
    model.canCombine(preview({ outcome: "clean", conflicts: [] }), state),
    true,
  );
});

test("All yours / All published fill only open conflicts; the same button again sets every one", () => {
  const list = [A, B, C];
  let state = model.choose(model.NO_CHOICES, "n1", "published");
  state = model.keepAll(state, list, "yours");
  assert.deepEqual(state.choices, {
    n1: "published",
    n2: "yours",
    n3: "yours",
  });
  // The other button leaves made choices too.
  const other = model.keepAll(state, list, "published");
  assert.deepEqual(other.choices, state.choices);
  // The same button pressed again overrides every choice.
  const again = model.keepAll(state, list, "yours");
  assert.deepEqual(again.choices, { n1: "yours", n2: "yours", n3: "yours" });
  // A single choice in between ends the run: the next press leaves made choices again.
  const single = model.choose(again, "n2", "published");
  assert.equal(single.lastAll, null);
  assert.deepEqual(model.keepAll(single, list, "yours").choices, {
    n1: "yours",
    n2: "published",
    n3: "yours",
  });
});

test("only the listed conflicts' choices are sent", () => {
  const state = model.choose(
    model.choose(model.NO_CHOICES, "n1", "yours"),
    "gone",
    "published",
  );
  assert.deepEqual(model.resolutionsFor([A], state), { n1: "yours" });
});

test("each side reads its own board: text, other keys, geometry, a deletion", () => {
  const yours = model.readBoard(YOURS);
  const published = model.readBoard(PUBLISHED);
  assert.equal(model.sideText(A, "yours", yours), "Mine");
  assert.equal(model.sideText(A, "published", published), "Theirs");
  assert.equal(
    model.sideText(B, "yours", yours),
    "place and size · color: blue",
  );
  assert.equal(
    model.sideText(B, "published", published),
    "place and size · color: red",
  );
  assert.equal(model.sideText(C, "published", published), "Deleted");
  assert.equal(model.sideText(C, "yours", yours), "Kept by me");
  const title = conflict("board.title", {
    item: "board",
    type: null,
    properties: [],
  });
  assert.equal(model.sideText(title, "yours", yours), "Yours");
  assert.equal(model.conflictTitle(title), "Board title");
  assert.equal(model.conflictTitle(A), "Object “n1”");
  assert.equal(model.readBoard("whiteboard: [unclosed"), null);
  assert.equal(model.sideText(A, "yours", null), "");
});

test("a long text is shortened to one line", () => {
  const long = model.readBoard(
    `whiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 1, h: 1 }, text: "${"word ".repeat(60)}" }\n`,
  );
  const text = model.sideText(A, "yours", long);
  assert.equal(text.length, 140);
  assert.ok(text.endsWith("…"));
});

test("notes read as sentences", () => {
  assert.match(
    model.noteText({ code: "membership-published", id: "n1", container: "f1" }),
    /“n1” stays in “f1”/,
  );
  assert.match(
    model.noteText({ code: "unbound", id: "c1", end: "to" }),
    /“c1”/,
  );
});

test("the preview guard takes the exact answer and refuses an inconsistent one", () => {
  const p = guards.parseWhiteboardCombinePreview(preview());
  assert.equal(p.conflicts[0].id, "n1");
  assert.throws(() =>
    guards.parseWhiteboardCombinePreview(preview({ extra: 1 })),
  );
  assert.throws(() =>
    guards.parseWhiteboardCombinePreview(preview({ outcome: "clean" })),
  );
  assert.throws(() =>
    guards.parseWhiteboardCombinePreview(
      preview({ outcome: "invalid", conflicts: [] }),
    ),
  );
  assert.throws(() =>
    guards.parseWhiteboardCombinePreview(preview({ detail: "Bad" })),
  );
  assert.throws(() =>
    guards.parseWhiteboardCombinePreview(
      preview({ conflicts: [{ ...A, kind: "moved" }] }),
    ),
  );
});

test("the combination guard: a combination names both proposals, findings name none", () => {
  const findings = {
    proposalId: UUID(1),
    outcome: "conflicts",
    conflicts: [A],
    notes: [],
    renamed: [],
  };
  assert.equal(
    guards.parseWhiteboardCombination(findings).outcome,
    "conflicts",
  );
  assert.throws(() =>
    guards.parseWhiteboardCombination({
      ...findings,
      previousProposalId: UUID(1),
    }),
  );
  assert.throws(() =>
    guards.parseWhiteboardCombination({
      ...findings,
      outcome: "combined",
      conflicts: [],
    }),
  );
  assert.throws(() =>
    guards.parseWhiteboardCombination({
      ...findings,
      outcome: "invalid",
      conflicts: [],
    }),
  );
});
