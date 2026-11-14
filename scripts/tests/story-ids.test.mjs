import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { addStoryIds, storyIdsOf } from "../../server/managed/story-ids.mjs";
import { STORY_ID } from "../../server/managed/story-envelope.mjs";
import { stories, storyOf } from "./helpers/story-fixtures.mjs";

// DG-287 acceptance 7: saving a source whose scenes lack ids adds one `id` line per element and
// changes no other byte (RS-26 study 1: textual insertion, never a YAML round trip).
const read = (path) => readFile(path, "utf8");
const counter = () => {
  let n = 0;
  return (length) => (n++).toString(36).padStart(length, "0");
};

/** The lines of `after` that are not in `before`, when `after` is `before` plus whole lines. */
function addedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const added = [];
  let i = 0;
  for (const line of b) {
    if (i < a.length && line === a[i]) i++;
    else added.push(line);
  }
  assert.equal(i, a.length, "every line of the input is kept, in order");
  return added;
}

test("saving a source without ids adds one id line per element and changes no other byte", async () => {
  const before = await read(`${stories}save/scenes-without-ids.md`);
  const { text, added } = addStoryIds(before, { randomId: counter() });
  assert.equal(text, await read(`${stories}save/scenes-without-ids.saved.md`));
  const lines = addedLines(before, text);
  assert.equal(lines.length, added.length);
  assert.ok(lines.every((line) => /^ +id: [a-z]{2}-[0-9a-z]{3}$/.test(line)));
  assert.deepEqual(
    added.map((a) => a.kind),
    [
      "scene",
      "beat",
      "beat",
      "scene",
      "scene",
      "scene",
      "beat",
      "section",
      "connection",
      "connection",
      "route",
    ],
  );
  // One line per scene: the four scenes of the source.
  assert.equal(added.filter((a) => a.kind === "scene").length, 4);
  // Removing the new lines gives the input back exactly.
  const ids = new Set(added.map((a) => a.id));
  assert.equal(
    text
      .split("\n")
      .filter((line) => !ids.has(line.trim().replace(/^id: /, "")))
      .join("\n"),
    before,
  );
  // Every new id is in the compiled structure, and a second save adds nothing.
  const compiled = storyOf(text).story;
  const everyId = [
    ...compiled.scenes.flatMap((s) => [s.id, ...s.beats.map((b) => b.id)]),
    ...compiled.sections.map((s) => s.id),
    ...compiled.connections.map((c) => c.id),
    ...compiled.routes.map((r) => r.id),
  ];
  for (const id of ids) assert.ok(everyId.includes(id), id);
  assert.deepEqual(addStoryIds(text, { randomId: counter() }), {
    text,
    added: [],
  });
});

test("the study's branching fixture gets its 7 missing ids and keeps the owner's comment", async () => {
  const before = await read(`${stories}branching-two-routes.md`);
  const { text, added } = addStoryIds(before, { randomId: counter() });
  assert.equal(added.length, 7);
  assert.equal(addedLines(before, text).length, 7);
  assert.match(text, /# the owner's note: keep this comment\n/);
  assert.deepEqual(
    storyIdsOf(text).filter((id) => !storyIdsOf(before).includes(id)),
    added.map((a) => a.id),
  );
});

test("sources that already carry every id are left byte-identical", async () => {
  for (const name of [
    "minimal-mixed.md",
    "slides-only.md",
    "edits/base.md",
    "edits/reorder.md",
    "linked-section-host.md",
    "linked-section-library.md",
    "linked-section-cycle.md",
    "reuse-host.md",
    "reuse-governance-library.md",
    "reuse-platform-section.md",
    "concept-data-to-decisions.md",
  ]) {
    const text = await read(`${stories}${name}`);
    assert.deepEqual(addStoryIds(text), { text, added: [] }, name);
  }
});

test("an id goes after title, else label, else the last key, at the key indent", () => {
  const text = [
    "---",
    "story:",
    "  connections:",
    "    - from: s-a",
    "      to: s-b",
    "      label: Next",
    "      meaning: continue",
    "    - from: s-b",
    "      to: s-a",
    "      meaning: goto",
    "  routes:",
    "      - stops: [s-a]",
    "        title: Main",
    "        default: true",
    "---",
    "",
  ].join("\n");
  const { text: out } = addStoryIds(text, { randomId: counter() });
  assert.equal(
    out,
    [
      "---",
      "story:",
      "  connections:",
      "    - from: s-a",
      "      to: s-b",
      "      label: Next",
      "      id: cn-000",
      "      meaning: continue",
      "    - from: s-b",
      "      to: s-a",
      "      meaning: goto",
      "      id: cn-001",
      "  routes:",
      "      - stops: [s-a]",
      "        title: Main",
      "        id: rt-002",
      "        default: true",
      "---",
      "",
    ].join("\n"),
  );
});

test("a multi-line title, a trailing comment and a block scalar keep their bytes", () => {
  const text = [
    "---",
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      title: A long",
    "        folded title # note",
    "      explanation: |",
    "        line one",
    "",
    "        line three",
    "      ref: ws/d",
    "    - type: image",
    "      ref: ws/i",
    "      explanation: >",
    "        last value",
    "---",
    "",
  ].join("\n");
  const { text: out, added } = addStoryIds(text, { randomId: counter() });
  assert.equal(added.length, 2);
  assert.deepEqual(addedLines(text, out), [
    "      id: sc-000",
    "      id: sc-001",
  ]);
  const lines = out.split("\n");
  assert.equal(lines[6], "      id: sc-000");
  assert.equal(lines[16], "      id: sc-001");
});

test("a beat's line goes before its scene's when both follow the last beat", () => {
  const text = [
    "---",
    "story:",
    "  scenes:",
    "    - type: illustration",
    "      ref: ws/i",
    "      beats:",
    "        - focus: [a]",
    "---",
    "",
  ].join("\n");
  const { text: out } = addStoryIds(text, { randomId: counter() });
  assert.equal(
    out,
    [
      "---",
      "story:",
      "  scenes:",
      "    - type: illustration",
      "      ref: ws/i",
      "      beats:",
      "        - focus: [a]",
      "          id: bt-001",
      "      id: sc-000",
      "---",
      "",
    ].join("\n"),
  );
});

test("a flow element gets its id inside its braces; CRLF lines keep CRLF", () => {
  const flow =
    "---\nstory:\n  routes:\n    - { title: A, stops: [s-a] }\n---\n";
  assert.equal(
    addStoryIds(flow, { randomId: counter() }).text,
    "---\nstory:\n  routes:\n    - { title: A, stops: [s-a], id: rt-000 }\n---\n",
  );
  const crlf =
    "---\r\nstory:\r\n  routes:\r\n    - title: A\r\n      stops: [s-a]\r\n---\r\n";
  assert.equal(
    addStoryIds(crlf, { randomId: counter() }).text,
    "---\r\nstory:\r\n  routes:\r\n    - title: A\r\n      id: rt-000\r\n      stops: [s-a]\r\n---\r\n",
  );
  const bom = "﻿---\nstory:\n  routes:\n    - title: A\n---\n";
  assert.equal(
    addStoryIds(bom, { randomId: counter() }).text,
    "﻿---\nstory:\n  routes:\n    - title: A\n      id: rt-000\n---\n",
  );
});

test("present ids, slide scene entries, anchors and keep-chomping values are never touched", () => {
  const text = [
    "---",
    "story:",
    "  scenes:",
    "    - type: slide",
    "      id: s-a",
    "      explanation: x",
    "    - type: diagram",
    "      id: NOT valid",
    "      ref: ws/d",
    "    - &shared",
    "      type: image",
    "      ref: ws/i",
    "    - type: image",
    "      ref: ws/j",
    "      title: |+",
    "        kept",
    "",
    "  routes:",
    "    - title: A",
    "      stops: [s-a]",
    "---",
    "",
  ].join("\n");
  const { text: out, added } = addStoryIds(text, { randomId: counter() });
  assert.deepEqual(
    added.map((a) => [a.kind, a.line]),
    [["route", 19]],
  );
  assert.deepEqual(addedLines(text, out), ["      id: rt-000"]);
});

test("an envelope with an alias, a front matter that does not parse, or no envelope comes back unchanged", () => {
  for (const text of [
    "---\nx: &r { title: A }\nstory:\n  routes:\n    - *r\n    - title: B\n---\n",
    "---\nstory: [\n---\n",
    "---\ntitle: no envelope\n---\n\n--- \n# A\n",
    "# no front matter\n",
    "---\nstory: not a map\n---\n",
  ])
    assert.deepEqual(addStoryIds(text, { randomId: counter() }), {
      text,
      added: [],
    });
});

test("new ids avoid every id in the text and the reserved ones, and grow when crowded", () => {
  const text = [
    "---",
    "story:",
    "  scenes:",
    "    - type: image",
    "      id: sc-000",
    "      ref: ws/i",
    "    - type: image",
    "      ref: ws/j",
    "  routes:",
    "    - title: A",
    "      stops: [rt-000]",
    "---",
    "",
    "--- {#rt-001}",
    "",
  ].join("\n");
  // Every 3-character candidate is taken (sc-001 reserved, rt-001 a slide id): both grow to 4.
  const calls = [];
  const randomId = (length) => {
    calls.push(length);
    return "0".repeat(length - 1) + "1";
  };
  const { added } = addStoryIds(text, { randomId, reserved: ["sc-001"] });
  assert.deepEqual(
    added.map((a) => a.id),
    ["sc-0001", "rt-0001"],
  );
  assert.deepEqual(calls, [...Array(8).fill(3), 4, ...Array(8).fill(3), 4]);
  // An id the text names is avoided: sc-000 is taken, so a free candidate after it is used.
  const next = ["000", "002"];
  assert.deepEqual(
    addStoryIds(text, { randomId: () => next.shift() ?? "009" }).added.map(
      (a) => a.id,
    ),
    ["sc-002", "rt-009"],
  );
  for (const { id } of added) assert.match(id, STORY_ID);
});

test("the id pass refuses a randomId that breaks the id pattern", () => {
  const text = "---\nstory:\n  routes:\n    - title: A\n---\n";
  assert.throws(
    () => addStoryIds(text, { randomId: () => "ABC" }),
    /lower-case letters or digits/,
  );
});

test("the default id generator gives a prefix and three base36 characters", () => {
  const text =
    "---\nstory:\n  scenes:\n    - type: image\n      ref: ws/i\n---\n";
  const [{ id }] = addStoryIds(text).added;
  assert.match(id, /^sc-[a-z0-9]{3}$/);
});
