// DG-411 deliverable A: the acceptance story compiles with the shape the story page v2 target
// shows: 13 scenes (nine on the main line plus three detours plus one on no route), eight routes,
// three detours, one optional stop, and `full` as the default route.
// Run: node --test scripts/tests/story-v2-acceptance.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  ACCEPTANCE_PARTS,
  acceptanceSource,
} from "./helpers/story-v2-acceptance.mjs";

const ids = Object.fromEntries(
  ACCEPTANCE_PARTS.map(([name], i) => [
    name,
    `00000000-0000-4000-8000-00000000000${i + 1}`,
  ]),
);
const text = acceptanceSource(ids);
const { story, diagnostics } = compileStory(
  text,
  parsePresentation(text).slides,
);

test("the story compiles with no error", () => {
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const whole = compilePresentation(text, contract, undefined, {
    purpose: "save",
  });
  assert.deepEqual(
    whole.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
});

test("13 scenes of the kinds the target shows", () => {
  const kinds = Object.fromEntries(story.scenes.map((s) => [s.id, s.type]));
  assert.equal(story.scenes.length, 13);
  assert.deepEqual(kinds, {
    "s-s1": "slide",
    "s-s2": "slide",
    "s-s3": "diagram",
    "s-s4": "diagram",
    "s-s5": "slide",
    "s-s6": "demo",
    "s-s7": "document-excerpt",
    "s-s8": "slide",
    "s-s9": "slide",
    "s-d1": "diagram",
    "s-d2": "slide",
    "s-d3": "document-excerpt",
    "s-b1": "slide",
  });
});

test("eight routes, full is the default, only s-s7 is optional (on full)", () => {
  assert.equal(story.routes.length, 8);
  assert.deepEqual(
    story.routes.filter((r) => r.default).map((r) => r.id),
    ["full"],
  );
  const optional = story.routes.filter((r) => r.optional?.length);
  assert.deepEqual(
    optional.map((r) => [r.id, r.optional]),
    [["full", ["s-s7"]]],
  );
});

test("three detours: s-d1 and s-d2 from s-s4, s-d3 from s-s8", () => {
  const detours = story.connections
    .filter((c) => c.meaning === "explore")
    .map((c) => `${c.from}>${c.to}`);
  assert.deepEqual(detours, ["s-s4>s-d1", "s-s4>s-d2", "s-s8>s-d3"]);
});

test("s-b1 is on no route and no detour reaches it", () => {
  const stops = new Set(story.routes.flatMap((r) => r.stops));
  assert.equal(stops.has("s-b1"), false);
  assert.equal(
    story.connections.some((c) => c.to === "s-b1" || c.from === "s-b1"),
    false,
  );
  for (const id of ["s-d1", "s-d2", "s-d3"]) assert.equal(stops.has(id), false);
});

test("three sections as the target groups them, b1 outside", () => {
  assert.deepEqual(
    story.sections.map((s) => [s.title, [...s.scenes, ...(s.details ?? [])]]),
    [
      ["The problem", ["s-s1", "s-s2", "s-s3"]],
      ["The target", ["s-s4", "s-s5", "s-s6", "s-d1", "s-d2"]],
      ["The decision", ["s-s7", "s-s8", "s-s9", "s-d3"]],
    ],
  );
});
