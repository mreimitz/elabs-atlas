/**
 * DG-542 C1: copying part of a board onto another (src/spec/whiteboard-remap.mjs), the one module
 * the browser's Copy and Paste and the MCP `whiteboard` verb `copy` with a scope share. A clip of
 * a frame holding a group, a layout with a cell member and connectors in and out of it lands on a
 * board whose IDs collide with every one of them: new unique IDs, internal connectors, groups,
 * layout cells and steps rebound, the outside connector reported and its end freed, the geometry
 * moved by one exact offset.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CLIP_FORMAT,
  clipOf,
  isClip,
  pasteClip,
  rebindAssets,
} from "../../src/spec/whiteboard-remap.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const board = (lines, steps = []) =>
  [
    "whiteboard: 1",
    "title: Plan",
    "objects:",
    ...lines.map((line) => `  - ${line}`),
    ...(steps.length ? ["steps:", ...steps.map((line) => `  - ${line}`)] : []),
    "",
  ].join("\n");

const SOURCE = board(
  [
    "{ id: a, type: shape, shape: rect, box: { x: 20, y: 40, w: 100, h: 60 } }",
    "{ id: b, type: shape, shape: rect, box: { x: 200, y: 40, w: 100, h: 60 } }",
    "{ id: n1, type: sticky, box: { x: 20, y: 140, w: 100, h: 100 }, text: Hello }",
    "{ id: g1, type: group, members: [a, b] }",
    "{ id: l1, type: layout, layout: grid, box: { x: 200, y: 140, w: 216, h: 100 }, columns: [1, 1], rows: [1], cells: [{ id: l1c1, column: 1, row: 1, members: [n2] }, { id: l1c2, column: 2, row: 1, members: [] }] }",
    "{ id: n2, type: sticky, box: { x: 200, y: 140, w: 100, h: 100 }, text: Cell }",
    "{ id: ab, type: connector, from: { object: a, anchor: right }, to: { object: b, anchor: left } }",
    "{ id: tocell, type: connector, from: { object: n1, anchor: right }, to: { object: l1c2, anchor: left } }",
    "{ id: f1, type: frame, box: { x: 0, y: 0, w: 440, h: 260 }, members: [g1, n1, l1], title: Ingest }",
    "{ id: far, type: shape, shape: rect, box: { x: 800, y: 40, w: 100, h: 60 } }",
    "{ id: out, type: connector, from: { object: b, anchor: right }, to: { object: far, anchor: left } }",
  ],
  [
    "{ id: st1, title: The frame, view: { frame: f1 } }",
    "{ id: st2, title: Two shapes, view: { objects: [a, b] } }",
    "{ id: st3, title: Far away, view: { objects: [b, far] } }",
  ],
);

/** A target that already uses every source ID, so each copy must be renamed. */
const TARGET = board(
  [
    ...["a", "b", "n1", "g1", "n2", "ab", "tocell", "f1", "far", "out"].map(
      (id, index) =>
        `{ id: ${id}, type: sticky, box: { x: ${index * 120}, y: 900, w: 100, h: 100 } }`,
    ),
    "{ id: l1, type: shape, shape: rect, box: { x: 0, y: 1100, w: 50, h: 50 } }",
    "{ id: l1c1, type: shape, shape: rect, box: { x: 100, y: 1100, w: 50, h: 50 } }",
    "{ id: s1, type: shape, shape: rect, box: { x: 200, y: 1100, w: 50, h: 50 } }",
  ],
  [
    "{ id: st1, title: Own, view: { objects: [s1] } }",
    "{ id: st2, title: Own too, view: { objects: [s1] } }",
  ],
);

const read = (text) => {
  const { board: loaded, diagnostics } = loadWhiteboard(text);
  assert.deepEqual(diagnostics, []);
  return loaded;
};
const good = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};

test("C1: a frame's clip holds its members, its internal connectors and its steps, and names what stays behind", () => {
  const { clip, notes } = good(clipOf(SOURCE, ["f1"], { steps: true }));
  assert.equal(clip.format, CLIP_FORMAT);
  assert.equal(isClip(JSON.parse(JSON.stringify(clip))), true);
  assert.deepEqual(
    clip.objects.map((object) => object.id),
    ["a", "b", "n1", "g1", "l1", "n2", "ab", "tocell", "f1"],
  );
  assert.deepEqual(clip.bounds, { x: 0, y: 0, w: 440, h: 260 });
  assert.deepEqual(
    clip.steps.map((step) => step.id),
    ["st1", "st2"],
  );
  assert.deepEqual(
    notes.map((note) => [note.code, note.id]),
    [["connector-outside", "out"]],
  );
});

test("C1: a named connector reaching outside keeps that end as a free point where it was drawn", () => {
  const { clip, notes } = good(clipOf(SOURCE, ["b", "out"]));
  const out = clip.objects.find((object) => object.id === "out");
  assert.equal(out.from.object, "b");
  assert.deepEqual(out.to, { point: { x: 800, y: 70 } });
  assert.deepEqual(
    notes.map((note) => [note.code, note.id, note.end]),
    [
      ["connector-outside", "ab", undefined],
      ["unbound", "out", "to"],
    ],
  );
});

test("C1: the paste gives every object, cell and step a new ID and rebinds them, moved by one exact offset", () => {
  const { clip } = good(clipOf(SOURCE, ["f1"], { steps: true }));
  const result = good(
    pasteClip(TARGET, clip, { at: { x: 1000.5, y: 500 }, steps: true }),
  );
  const after = read(result.text);
  const before = read(TARGET);
  const used = new Set(before.objects.map((object) => object.id));
  const { copies } = result;
  // Every source ID collides, so every copy is renamed, and no two copies share an ID.
  for (const [old, now] of Object.entries(copies)) {
    assert.notEqual(old, now);
    assert.equal(used.has(now), false, `${now} collides`);
  }
  assert.equal(new Set(Object.values(copies)).size, Object.keys(copies).length);
  // What was on the target stays as it was, and the clip comes on top in its own order.
  assert.deepEqual(
    after.objects.slice(0, before.objects.length).map((object) => object.id),
    before.objects.map((object) => object.id),
  );
  const pasted = after.objects.slice(before.objects.length);
  assert.deepEqual(
    pasted.map((object) => object.id),
    ["a", "b", "n1", "g1", "l1", "n2", "ab", "tocell", "f1"].map(
      (id) => copies[id],
    ),
  );
  assert.deepEqual(
    result.ids,
    pasted.map((object) => object.id),
  );
  const get = (id) => after.objects.find((object) => object.id === copies[id]);
  // Containers, cells and connectors name the copies.
  assert.deepEqual(
    get("f1").members,
    ["g1", "n1", "l1"].map((id) => copies[id]),
  );
  assert.deepEqual(get("g1").members, [copies.a, copies.b]);
  assert.deepEqual(
    get("l1").cells.map((cell) => [cell.id, cell.members]),
    [
      [copies.l1c1, [copies.n2]],
      [copies.l1c2, []],
    ],
  );
  assert.equal(get("ab").from.object, copies.a);
  assert.equal(get("ab").to.object, copies.b);
  assert.equal(get("tocell").to.object, copies.l1c2);
  // The clip's box (0, 0, 440, 260) is centred on the point: one offset for every object.
  const dx = 1000.5 - 220;
  const dy = 500 - 130;
  assert.deepEqual(get("f1").box, { x: dx, y: dy, w: 440, h: 260 });
  assert.deepEqual(get("a").box, { x: 20 + dx, y: 40 + dy, w: 100, h: 60 });
  assert.deepEqual(get("n2").box, { x: 200 + dx, y: 140 + dy, w: 100, h: 100 });
  // The steps come after the board's own, showing the copies.
  assert.deepEqual(
    after.steps.map((step) => [step.id, step.title, step.view]),
    [
      ["st1", "Own", { objects: ["s1"] }],
      ["st2", "Own too", { objects: ["s1"] }],
      [copies.st1, "The frame", { frame: copies.f1 }],
      [copies.st2, "Two shapes", { objects: [copies.a, copies.b] }],
    ],
  );
});

test("C1: what the caller leaves out stays out; a connector bound to it is freed and a group too small dissolves", () => {
  const { clip } = good(clipOf(SOURCE, ["f1"]));
  const result = good(
    pasteClip(TARGET, clip, { leaveOut: { b: "restricted", n1: "picture" } }),
  );
  const after = read(result.text);
  const { copies } = result;
  const get = (id) => after.objects.find((object) => object.id === copies[id]);
  assert.equal(copies.b, undefined);
  assert.equal(copies.n1, undefined);
  // g1 held a and b: without b it dissolves, and the frame lists a in its place.
  assert.equal(copies.g1, undefined);
  assert.deepEqual(get("f1").members, [copies.a, copies.l1]);
  // ab and tocell lost an end each: free points where they were drawn.
  assert.deepEqual(get("ab").to, { point: { x: 200, y: 70 } });
  assert.deepEqual(get("tocell").from, { point: { x: 120, y: 190 } });
  assert.deepEqual(
    result.notes.map((note) => [note.code, note.id, note.reason ?? note.end]),
    [
      ["left-out", "b", "restricted"],
      ["left-out", "n1", "picture"],
      ["group-dissolved", "g1", undefined],
      ["unbound", "ab", "to"],
      ["unbound", "tocell", "from"],
    ],
  );
  // Without at, the copy stays where it was.
  assert.deepEqual(get("a").box, { x: 20, y: 40, w: 100, h: 60 });
});

test("C1: a picture copied into the target's own media is named by its new media ID", () => {
  const withImage = board([
    "{ id: im1, type: image, media: old-media, box: { x: 0, y: 0, w: 100, h: 100 } }",
  ]);
  const { clip } = good(clipOf(withImage, ["im1"]));
  const result = good(
    pasteClip(
      board(["{ id: x, type: sticky, box: { x: 0, y: 0, w: 10, h: 10 } }"]),
      clip,
      {
        media: { "old-media": "new-media" },
      },
    ),
  );
  const image = read(result.text).objects.find((o) => o.type === "image");
  assert.equal(image.media, "new-media");
});

test("C1: a paste refuses what is no clip, and a clip with nothing left", () => {
  assert.equal(pasteClip(TARGET, { objects: [] }).ok, false);
  const { clip } = good(clipOf(SOURCE, ["a"]));
  const refused = pasteClip(TARGET, clip, { leaveOut: { a: "restricted" } });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "bad-argument");
  assert.equal(clipOf(SOURCE, ["nope"]).reason, "not-found");
});

// DG-542 C2: a whole-board copy names its cloned charts by their new IDs and changes no other byte.
const OLD = "11111111-1111-4111-8111-111111111111";
const NEW = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

test("C2: rebinding swaps a placement's chart ID, quoted or not, and leaves every other byte as it was", () => {
  const text = [
    "# kept comment",
    "whiteboard: 1",
    "title: Plan",
    "objects:",
    `  - { id: p1, type: placement, asset: ${OLD}, box: { x: 0, y: 0, w: 10, h: 10 } }`,
    "  - id: p2",
    "    type: placement",
    `    asset: "${OLD}" # same chart twice`,
    "    box: { x: 20, y: 0, w: 10, h: 10 }",
    `  - { id: p3, type: placement, asset: '${OTHER}', box: { x: 40, y: 0, w: 10, h: 10 } }`,
    `  - { id: s1, type: sticky, text: "${OLD}", box: { x: 60, y: 0, w: 10, h: 10 } }`,
    "",
  ].join("\n");
  const result = rebindAssets(text, { [OLD]: NEW });
  assert.deepEqual(result.ids, ["p1", "p2"]);
  assert.equal(
    result.text,
    text
      .replaceAll(`asset: ${OLD}`, `asset: ${NEW}`)
      .replace(`asset: "${OLD}"`, `asset: "${NEW}"`),
  );
  assert.equal(result.text.length, text.length);
  // The sticky's text and the unmapped placement stay as written.
  assert.ok(result.text.includes(`text: "${OLD}"`));
  assert.ok(result.text.includes(`asset: '${OTHER}'`));
});

test("C2: rebinding answers the text unchanged when nothing is mapped, and null when it cannot swap exactly", () => {
  const plain = board([
    `{ id: p1, type: placement, asset: ${OLD}, box: { x: 0, y: 0, w: 10, h: 10 } }`,
  ]);
  assert.deepEqual(rebindAssets(plain, {}), { text: plain, ids: [] });
  assert.deepEqual(
    rebindAssets("whiteboard: 1\ntitle: Empty\n", { [OLD]: NEW }),
    {
      text: "whiteboard: 1\ntitle: Empty\n",
      ids: [],
    },
  );
  // Not YAML, objects not a list, a tagged scalar, a non-string target.
  assert.equal(rebindAssets("objects: [\n", { [OLD]: NEW }), null);
  assert.equal(
    rebindAssets("whiteboard: 1\nobjects: 3\n", { [OLD]: NEW }),
    null,
  );
  assert.equal(
    rebindAssets(
      board([
        `{ id: p1, type: placement, asset: !!str ${OLD}, box: { x: 0, y: 0, w: 10, h: 10 } }`,
      ]),
      { [OLD]: NEW },
    ),
    null,
  );
  assert.equal(rebindAssets(plain, { [OLD]: 7 }), null);
  // An escaped double-quoted ID is not written as its value: no exact swap.
  assert.equal(
    rebindAssets(
      board([
        `{ id: p1, type: placement, asset: "\\x31${OLD.slice(1)}", box: { x: 0, y: 0, w: 10, h: 10 } }`,
      ]),
      { [OLD]: NEW },
    ),
    null,
  );
});
