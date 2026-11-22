// DG-93 D2c - reorderChildren / setWeight: text-preserving order and weight edits for a
// marketecture (authored lists, derived ids, refusals) and the scene they leave behind.
import assert from "node:assert/strict";
import {
  BASE_DIALECT_FIXTURES,
  layeredDialectFixtures,
} from "./helpers/dialect-fixtures.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const opts = { root, configFile: false, logLevel: "error" };
const load = async (path) =>
  (await runnerImport(join(root, path), opts)).module;
const edit = await load("src/spec/dialect/marketecture-edit.ts");
const m = await load("scripts/tests/fixtures/marketecture-entry.ts");
const { MK_ROOT_ID } = await load("src/spec/flow-spec/marketecture.ts");
const catalog = m.bundledCatalog();

const check = (text) => m.checkText(text, m.ICON_NAMES, { catalog });
const docOf = (text) => {
  const r = check(text);
  assert.ok(r.ast?.marketecture, "parses as a marketecture");
  return m.marketectureDocument(r.ast);
};
/** Every entry id in document order, by walking the lane-grid document. */
const idsOf = (text) => {
  const out = [];
  const walk = (item) => {
    out.push(item.id);
    if (item.item === "region") item.children.forEach(walk);
  };
  docOf(text).root.children.forEach(walk);
  return out;
};
const childIds = (text, regionId) => {
  let found;
  const walk = (item) => {
    if (item.id === regionId)
      found = item.children.filter((c) => !c.titleCell).map((c) => c.id); // DG-417
    if (item.item === "region") item.children.forEach(walk);
  };
  walk(docOf(text).root);
  return found;
};
/** The document with every children list sorted by id, and `weight` dropped. */
const canonical = (text, keepWeight = false) => {
  const walk = (item) => {
    const { weight, ...rest } = item;
    const base =
      keepWeight && weight !== undefined ? { ...rest, weight } : rest;
    return item.item === "region"
      ? {
          ...base,
          children: item.children
            .map(walk)
            .sort((a, b) => a.id.localeCompare(b.id)),
        }
      : base;
  };
  const doc = docOf(text);
  return { ...doc, root: walk(doc.root) };
};
const lines = (text) => text.split("\n");
const ok = (result) => {
  assert.ok("text" in result, `expected success, got ${result.error}`);
  return result.text;
};

const AUTHORED = `# header comment
diagram: "2"
kind: marketecture
title: Reorder me
regions:
  # the row
  - id: top
    type: row
    children:
      # first tile
      - id: a
        label: Alpha # trailing
        size: card
      - id: b
        label: Bravo
        weight: 2
      # third
      - { id: c, label: Charlie, weight: 1 }
  - id: bottom
    type: band
    children: [{ id: d, label: Delta }, { id: e, label: Echo }, { id: f, label: Foxtrot }]
arrows:
  - a -> c
`;

test("a block list reorders: entries keep their comments, nothing else moves", () => {
  const next = ok(edit.reorderChildren(AUTHORED, "top", ["c", "a", "b"]));
  assert.deepEqual(childIds(next, "top"), ["c", "a", "b"]);
  assert.equal(
    next,
    `# header comment
diagram: "2"
kind: marketecture
title: Reorder me
regions:
  # the row
  - id: top
    type: row
    children:
      # third
      - { id: c, label: Charlie, weight: 1 }
      # first tile
      - id: a
        label: Alpha # trailing
        size: card
      - id: b
        label: Bravo
        weight: 2
  - id: bottom
    type: band
    children: [{ id: d, label: Delta }, { id: e, label: Echo }, { id: f, label: Foxtrot }]
arrows:
  - a -> c
`,
  );
  assert.deepEqual(canonical(next, true), canonical(AUTHORED, true));
  // and back, byte for byte
  assert.equal(
    ok(edit.reorderChildren(next, "top", ["a", "b", "c"])),
    AUTHORED,
  );
});

test("a flow list reorders its item texts between the separators", () => {
  const next = ok(edit.reorderChildren(AUTHORED, "bottom", ["f", "d", "e"]));
  assert.ok(
    next.includes(
      "children: [{ id: f, label: Foxtrot }, { id: d, label: Delta }, { id: e, label: Echo }]",
    ),
  );
  assert.deepEqual(childIds(next, "bottom"), ["f", "d", "e"]);
  assert.equal(
    lines(next).filter((l, i) => l !== lines(AUTHORED)[i]).length,
    1,
  );
});

test("the top-level regions reorder under the root id", () => {
  const next = ok(
    edit.reorderChildren(AUTHORED, MK_ROOT_ID, ["bottom", "top"]),
  );
  assert.deepEqual(childIds(next, MK_ROOT_ID), ["bottom", "top"]);
  assert.ok(next.indexOf("id: bottom") < next.indexOf("id: top"));
  assert.ok(next.includes("# the row\n  - id: top"));
  assert.equal(
    ok(edit.reorderChildren(next, MK_ROOT_ID, ["top", "bottom"])),
    AUTHORED,
  );
});

test("CRLF line endings survive", () => {
  const crlf = AUTHORED.replace(/\n/g, "\r\n");
  const next = ok(edit.reorderChildren(crlf, "top", ["b", "c", "a"]));
  assert.ok(!/[^\r]\n/.test(next), "every line ending is still CRLF");
  assert.deepEqual(childIds(next, "top"), ["b", "c", "a"]);
});

const REPEATS = `diagram: "2"
kind: marketecture
regions:
  - id: row
    type: row
    children:
      - Sync
      - { label: Sync, size: card }
      - label: Sync
        caption: third
      - Other
arrows:
  - sync -> sync-2
`;

test("derived ids never change in a reorder: repeats get their old id written down", () => {
  const before = idsOf(REPEATS);
  assert.deepEqual(before, ["row", "sync", "sync-2", "sync-3", "other"]);
  const next = ok(
    edit.reorderChildren(REPEATS, "row", ["sync-3", "other", "sync", "sync-2"]),
  );
  assert.deepEqual(childIds(next, "row"), [
    "sync-3",
    "other",
    "sync",
    "sync-2",
  ]);
  // the same tile (by its words) still has the same id
  const doc = docOf(next);
  const byId = Object.fromEntries(
    doc.root.children[0].children.map((c) => [c.id, c]),
  );
  assert.equal(byId.sync.label, "Sync");
  assert.equal(byId["sync-2"].size, "card");
  assert.equal(byId["sync-3"].caption, "third");
  // the arrow still resolves
  assert.deepEqual(
    check(next).issues.map((i) => i.code),
    [],
  );
  assert.deepEqual(canonical(next), canonical(REPEATS));
});

test("a reorder with no repeats writes no id", () => {
  const plain = `diagram: "2"
kind: marketecture
regions:
  - type: row
    children:
      - First
      - { label: Second, size: card }
      - label: Third
`;
  const next = ok(
    edit.reorderChildren(plain, "row", ["third", "first", "second"]),
  );
  assert.equal(
    next,
    plain.replace(
      /( {6}- First\n)( {6}- \{ label: Second, size: card \}\n)( {6}- label: Third\n)/,
      "$3$1$2",
    ),
  );
  assert.ok(!/\bid:/.test(next));
});

test("a bare string tile that needs its id pinned becomes a mapping with the same label", () => {
  const next = ok(
    edit.reorderChildren(REPEATS, "row", ["other", "sync-2", "sync", "sync-3"]),
  );
  assert.match(next, /\{ label: Sync, id: sync \}/);
  assert.deepEqual(
    check(next).issues.map((i) => i.code),
    [],
  );
});

test("setWeight writes or updates only that weight", () => {
  const set = ok(edit.setWeight(AUTHORED, "b", 3.5));
  assert.equal(set, AUTHORED.replace("weight: 2", "weight: 3.5"));
  const flow = ok(edit.setWeight(AUTHORED, "c", 2));
  assert.equal(flow, AUTHORED.replace("weight: 1 }", "weight: 2 }"));
  const added = ok(edit.setWeight(AUTHORED, "a", 1.25));
  assert.equal(
    lines(added).filter((l, i) => l !== lines(AUTHORED)[i]).length >= 1,
    true,
  );
  assert.match(added, /label: Alpha # trailing/);
  const doc = docOf(added);
  assert.equal(
    doc.root.children[0].children.find((c) => c.id === "a").weight,
    1.25,
  );
  assert.deepEqual(canonical(added), canonical(AUTHORED));
  const flowAdded = ok(edit.setWeight(AUTHORED, "d", 1));
  assert.match(flowAdded, /\{ id: d, label: Delta, weight: 1 \}/);
});

test("setWeight on a bare string tile writes a mapping with the same label", () => {
  const next = ok(edit.setWeight(REPEATS, "other", 2));
  assert.match(next, /\{ label: Other, weight: 2 \}/);
  assert.deepEqual(idsOf(next), idsOf(REPEATS));
});

test("refusals leave the text alone", () => {
  const refuse = (result, pattern) => {
    assert.ok("error" in result, "refused");
    assert.match(result.error, pattern);
  };
  refuse(edit.reorderChildren(AUTHORED, "top", ["a", "b"]), /every child/);
  refuse(edit.reorderChildren(AUTHORED, "top", ["a", "a", "b"]), /twice/);
  refuse(
    edit.reorderChildren(AUTHORED, "top", ["a", "b", "zzz"]),
    /not in this region/,
  );
  refuse(edit.reorderChildren(AUTHORED, "nope", ["a"]), /not a region/);
  refuse(edit.reorderChildren("a: [", "top", ["a"]), /marketecture|YAML/);
  refuse(
    edit.reorderChildren('diagram: "2"\nkind: sequence\n', "top", []),
    /marketecture/,
  );
  refuse(edit.setWeight(AUTHORED, "b", -1), /at least 0/);
  refuse(edit.setWeight(AUTHORED, "b", Number.NaN), /at least 0/);
  refuse(edit.setWeight(AUTHORED, "zzz", 1), /not a region/);
  // an invalid entry in the list: refuse, never guess
  const broken = AUTHORED.replace(
    "      - id: b\n        label: Bravo",
    "      - id: b\n        label: Bravo\n        type: panel",
  );
  refuse(
    edit.reorderChildren(broken, "top", ["c", "a", "b"]),
    /not in this region|valid/,
  );
  // a no-op returns the same text
  assert.equal(
    ok(edit.reorderChildren(AUTHORED, "top", ["a", "b", "c"])),
    AUTHORED,
  );
  assert.equal(ok(edit.setWeight(AUTHORED, "b", 2)), AUTHORED);
});

test("the canvas edits: one text, with layout: manual when asked", () => {
  const fn = edit.reorderEdit("top", ["b", "a", "c"], true);
  const next = fn(AUTHORED);
  assert.match(next, /^layout: manual$/m);
  assert.deepEqual(childIds(next, "top"), ["b", "a", "c"]);
  assert.equal(edit.reorderEdit("top", ["zzz"], false)(AUTHORED), null);
  const w = edit.weightsEdit({ b: 1, c: 2 }, true)(AUTHORED);
  assert.match(w, /^layout: manual$/m);
  assert.match(w, /weight: 1\n/);
  assert.equal(edit.weightsEdit({ b: -1 }, false)(AUTHORED), null);
});

// ── Every fixture and starter ────────────────────────────────────────────────────────

const layered = layeredWorkspace();
const files = [
  ...readdirSync(layeredDialectFixtures())
    .filter((n) => /^valid-marketecture.*\.yaml$/.test(n))
    .map((n) => join(layeredDialectFixtures(), n)),
  ...readdirSync(join(layered, "starters/marketecture")).map((n) =>
    join(layered, "starters/marketecture", n),
  ),
];

/** The base files of the list above: five dialect fixtures (DG-417: three of them the deck's) and six kind starters. */
const baseFiles = [
  ...readdirSync(BASE_DIALECT_FIXTURES).filter((n) =>
    /^valid-marketecture.*\.yaml$/.test(n),
  ),
  ...readdirSync(join(root, "workspace/starters/marketecture")),
];

test("every fixture and starter: each list reversed, ids and scene unchanged but for order", () => {
  // The base files, all in the list; an organization pack may add its own (its checks count them).
  assert.equal(baseFiles.length, 11); // DG-417: three deck fixtures (RS-36 F1–F3)
  const names = files.map((f) => f.split("/").at(-1));
  for (const name of baseFiles) assert.ok(names.includes(name), name);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const label = file.replace(root, "");
    const doc = docOf(text);
    const regions = [];
    const walk = (item) => {
      if (item.item === "region") {
        regions.push(item);
        item.children.forEach(walk);
      }
    };
    walk(doc.root);
    for (const region of regions) {
      // DG-417: a title cell is drawn as the region's first cell but is its title, not a child.
      const ids = region.children.filter((c) => !c.titleCell).map((c) => c.id);
      if (ids.length < 2) continue;
      const order = [...ids].reverse();
      const result = edit.reorderChildren(
        text,
        region.id === doc.root.id ? MK_ROOT_ID : region.id,
        order,
      );
      assert.ok("text" in result, `${label} ${region.id}: ${result.error}`);
      const next = result.text;
      assert.deepEqual(
        childIds(next, region.id),
        order,
        `${label} ${region.id}: order`,
      );
      assert.deepEqual(
        [...idsOf(next)].sort(),
        [...idsOf(text)].sort(),
        `${label} ${region.id}: same ids`,
      );
      assert.deepEqual(
        canonical(next, true),
        canonical(text, true),
        `${label} ${region.id}: same scene but for order`,
      );
      assert.deepEqual(
        check(next).issues.map((i) => i.code),
        check(text).issues.map((i) => i.code),
        `${label} ${region.id}: same issues`,
      );
      // geometry stays clean
      const layout = m.layoutLaneGrid(docOf(next));
      assert.deepEqual(
        m.checkLaneGridGeometry(layout),
        m.checkLaneGridGeometry(m.layoutLaneGrid(doc)),
        `${label} ${region.id}: geometry`,
      );
      // and back again: the same order (an id pinned on the way stays, which is harmless)
      const back = edit.reorderChildren(
        next,
        region.id === doc.root.id ? MK_ROOT_ID : region.id,
        ids,
      );
      assert.ok("text" in back, `${label} ${region.id}: back`);
      assert.deepEqual(childIds(back.text, region.id), ids);
    }
  }
});

test("every fixture and starter: a weight change touches nothing else", () => {
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const label = file.replace(root, "");
    const doc = docOf(text);
    const first = (function find(item) {
      for (const child of item.children ?? []) {
        if (child.item === "region" || child.item === "tile") return child;
      }
      return undefined;
    })(doc.root);
    assert.ok(first, label);
    const result = edit.setWeight(text, first.id, 7);
    assert.ok("text" in result, `${label}: ${result.error}`);
    assert.deepEqual(
      canonical(result.text),
      canonical(text),
      `${label}: scene but for the weight`,
    );
    assert.deepEqual(idsOf(result.text), idsOf(text), `${label}: ids`);
  }
});
