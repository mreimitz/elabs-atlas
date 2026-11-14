/**
 * DG-96 T4 — sibling reorder of a tree under `layout: manual`: the text edit (block, flow and
 * string shorthand, comments, roots, a one-child list, refusals that leave the text alone, ids
 * never changing), the drop index from a drop position on real TB, LR and radial layouts, the auto
 * and read-only guards, and the switch-on leftovers (a drill mark is structure; its icon names the
 * kind). tests/tree-activation.mjs part (h) is the browser proof.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.window = {
  location: { hash: "#d/trees/reorder.yaml", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
};
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/tree-reorder-entry.ts"),
);
const catalog = m.bundledCatalog();
const compile = (text, files = new Map()) =>
  m.compileText(text, { catalog, files });
const read = (path) => readFile(join(root, path), "utf8");

/** Every node id of `text` in preorder, and the cross-link ids. */
function idsOf(text) {
  const tree = compile(text).ast.tree;
  return {
    nodes: tree.nodes.map((n) => n.id).sort(),
    cross: tree.cross.map((c) => c.id),
  };
}
/** The children of `parent` (`null`: the roots) in the text's order. */
function childrenOf(text, parent) {
  const tree = compile(text).ast.tree;
  const at =
    parent === null ? -1 : tree.nodes.findIndex((n) => n.id === parent);
  return tree.nodes.filter((n) => (n.parent ?? -1) === at).map((n) => n.id);
}
const ok = (result) => {
  assert.ok("text" in result, result.error);
  return result.text;
};

const BLOCK = [
  "# release breakdown",
  'diagram: "2"',
  "kind: tree",
  "title: Release",
  "layout: manual",
  "nodes:",
  "  - title: Ship # the root",
  "    children:",
  "      # build first",
  "      - title: Build",
  "        children: [Compile, 'Package: zip', \"Sign\"] # flow",
  "      - Test # a string entry",
  "      - id: publish",
  "        title: Publish",
  "        description: Out of the door.",
  "        # the docs go with it",
  "      - { title: Docs, icon: lucide/book-open }",
  "cross:",
  "  - test -> publish: gates",
  "story:",
  "  steps:",
  "    - { title: Build, targets: [build] }",
  "",
].join("\n");

// ── The text edit ────────────────────────────────────────────────────────────────────

test("block list: entries move whole with their comments, quotes and shorthand", () => {
  const text = ok(m.moveTreeNode(BLOCK, "publish", 0));
  assert.deepEqual(childrenOf(text, "ship"), [
    "publish",
    "build",
    "test",
    "docs",
  ]);
  assert.equal(
    text,
    [
      "# release breakdown",
      'diagram: "2"',
      "kind: tree",
      "title: Release",
      "layout: manual",
      "nodes:",
      "  - title: Ship # the root",
      "    children:",
      "      - id: publish",
      "        title: Publish",
      "        description: Out of the door.",
      "        # the docs go with it",
      "      # build first",
      "      - title: Build",
      "        children: [Compile, 'Package: zip', \"Sign\"] # flow",
      "      - Test # a string entry",
      "      - { title: Docs, icon: lucide/book-open }",
      "cross:",
      "  - test -> publish: gates",
      "story:",
      "  steps:",
      "    - { title: Build, targets: [build] }",
      "",
    ].join("\n"),
  );
  assert.deepEqual(idsOf(text), idsOf(BLOCK), "ids unchanged");
  assert.deepEqual(compile(text).issues, []);
});

test("flow list: the item texts trade slots, separators and quotes stay", () => {
  const text = ok(m.moveTreeNode(BLOCK, "sign", 0));
  assert.match(
    text,
    /^ {8}children: \["Sign", Compile, 'Package: zip'\] # flow$/m,
  );
  assert.deepEqual(childrenOf(text, "build"), [
    "sign",
    "compile",
    "package-zip",
  ]);
  assert.deepEqual(idsOf(text), idsOf(BLOCK));
  // Everything outside that list is byte-identical.
  assert.equal(
    text.replace(/^ {8}children: .*$/m, ""),
    BLOCK.replace(/^ {8}children: .*$/m, ""),
  );
});

test("roots reorder in the root nodes list; CRLF line endings are kept", () => {
  const forest = [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Alpha",
    "    children: [A1]",
    "  # beta's note",
    "  - Beta",
    "  - { title: Gamma }",
    "",
  ].join("\r\n");
  const text = ok(
    m.reorderTreeChildren(forest, null, ["gamma", "alpha", "beta"]),
  );
  assert.deepEqual(childrenOf(text, null), ["gamma", "alpha", "beta"]);
  assert.equal(
    text,
    [
      'diagram: "2"',
      "kind: tree",
      "layout: manual",
      "nodes:",
      "  - { title: Gamma }",
      "  - title: Alpha",
      "    children: [A1]",
      "  # beta's note",
      "  - Beta",
      "",
    ].join("\r\n"),
  );
  assert.ok(!/[^\r]\n/.test(text), "no bare LF");
});

test("a one-child list and the same place are no-ops; refusals leave the text alone", () => {
  const one = [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Root",
    "    children: [Only]",
    "",
  ].join("\n");
  assert.equal(ok(m.moveTreeNode(one, "only", 0)), one, "one child: unchanged");
  assert.equal(ok(m.moveTreeNode(BLOCK, "test", 1)), BLOCK, "same place");
  // T4b: `moveTreeNode` is a test helper now (the canvas writes whole orders); the refusals are
  // the dialect edit's own.
  const refused = [
    [
      m.reorderTreeChildren(one, "root", ["only", "only"]),
      /An id appears twice/,
    ],
    [
      m.reorderTreeChildren(BLOCK, "ship", ["build", "test", "publish"]),
      /every child once/,
    ],
    [
      m.reorderTreeChildren(BLOCK, "ship", ["build", "test"]),
      /every child once/,
    ],
    [
      m.reorderTreeChildren(BLOCK, "ship", ["build", "test", "test", "docs"]),
      /twice/,
    ],
    [
      m.reorderTreeChildren(BLOCK, "ship", [
        "build",
        "test",
        "publish",
        "compile",
      ]),
      /not a child/,
    ],
    [m.reorderTreeChildren(BLOCK, "nope", []), /not a node/],
    [
      m.reorderTreeChildren("diagram: '2'\nkind: process\n", null, []),
      /not a tree/,
    ],
    [
      m.reorderTreeChildren("nodes: [a", null, ["a"]),
      /not valid YAML|not a tree/,
    ],
  ];
  for (const [result, message] of refused) {
    assert.ok("error" in result, `refused: ${JSON.stringify(result)}`);
    assert.match(result.error, message);
  }
});

test("a list holding an entry the tree does not draw is not reordered", () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Root",
    "    children:",
    "      - { id: a, title: A }",
    "      - { id: b, title: B }",
    "      - 42.5e1000", // .inf: refused, not read as a node
    "",
  ].join("\n");
  const result = m.moveTreeNode(text, "b", 0);
  assert.ok("error" in result);
  assert.match(result.error, /valid before it can be reordered/);
});

test("ids never change: repeated titles get their old ids written down", () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Root",
    "    children:",
    "      - title: Sales",
    "        children: [Settings, Reports]",
    "      - title: Support",
    "        children:",
    "          - Settings # the second one",
    "          - { title: Settings, description: A third. }",
    "cross:",
    "  - settings-2 -> reports",
    "",
  ].join("\n");
  const before = compile(text).ast.tree.nodes.map((n) => [n.path, n.id]);
  assert.deepEqual(
    before.filter(([, id]) => id.startsWith("settings")).map(([, id]) => id),
    ["settings", "settings-2", "settings-3"],
  );
  const moved = ok(m.moveTreeNode(text, "support", 0));
  // The three Settings keep their ids, now written; nothing else gains an id.
  assert.match(
    moved,
    /^ {10}- \{ title: Settings, id: settings-2 \} # the second one$/m,
  );
  assert.match(
    moved,
    /^ {10}- \{ title: Settings, description: A third\., id: settings-3 \}$/m,
  );
  assert.match(
    moved,
    /^ {8}children: \[\{ title: Settings, id: settings \}, Reports\]$/m,
  );
  assert.doesNotMatch(moved, /id: (reports|sales|support|root)/);
  assert.deepEqual(idsOf(moved), idsOf(text));
  assert.deepEqual(childrenOf(moved, "root"), ["support", "sales"]);
  const after = compile(moved);
  assert.deepEqual(after.issues, []);
  assert.equal(after.ast.tree.cross[0].from, "settings-2");
  // A file without repeats gains nothing.
  assert.doesNotMatch(
    ok(m.moveTreeNode(BLOCK, "docs", 0)),
    /id: (build|test|docs)/,
  );
});

test("a title that reads differently inside { } is quoted when an id is written", () => {
  const text = [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Root",
    "    children:",
    "      - title: A",
    "        children:",
    "          - Plan, then build",
    "          - 2024",
    "      - title: B",
    "        children:",
    "          - Plan, then build",
    "          - '2024'",
    "",
  ].join("\n");
  const moved = ok(m.moveTreeNode(text, "b", 0));
  assert.deepEqual(idsOf(moved), idsOf(text));
  // A plain title with a comma is quoted inside { }; a quoted one and a number keep their text.
  assert.match(
    moved,
    /^ {10}- \{ title: "Plan, then build", id: plan-then-build-2 \}$/m,
  );
  assert.match(moved, /^ {10}- \{ title: '2024', id: node-2024-2 \}$/m);
  assert.match(
    moved,
    /^ {10}- \{ title: "Plan, then build", id: plan-then-build \}$/m,
  );
  assert.match(moved, /^ {10}- \{ title: 2024, id: node-2024 \}$/m);
  const titles = (t) => compile(t).ast.tree.nodes.map((n) => [n.id, n.title]);
  assert.deepEqual(
    new Map(titles(moved)),
    new Map(titles(text)),
    "every title reads the same",
  );
  assert.deepEqual(compile(moved).issues, []);
});

const SHIP = ["build", "test", "publish", "docs"];
const change = (order, was = SHIP) => ({ parent: "ship", was, order });
/** The canvas edit's result and, when refused, the reason it hands the canvas. */
function canvasEdit(text, c, switchOn) {
  let reason = null;
  const next = m.treeReorderEdit(c, switchOn, (why) => {
    reason = why;
  })(text, compile(text));
  return { next, reason };
}

test("the canvas edit: auto layout writes nothing unless the switch was confirmed", () => {
  const auto = BLOCK.replace("layout: manual\n", "");
  const want = ["publish", "build", "test", "docs"];
  const refused = canvasEdit(auto, change(want), false);
  assert.equal(refused.next, null, "auto: no write");
  assert.match(refused.reason, /Switch to manual layout/);
  const switched = canvasEdit(auto, change(want), true).next;
  assert.equal(
    switched,
    ok(m.moveTreeNode(BLOCK, "publish", 0)),
    "one edit: manual + order",
  );
  assert.equal(canvasEdit(BLOCK, change(want), false).next, switched);
  const same = canvasEdit(BLOCK, change(SHIP), false);
  assert.equal(same.next, null, "no empty undo step");
});

test("round 2: a gesture made on a stale drawing is refused, never applied to the new order", () => {
  // Siblings [build, test, publish, docs]. Alt+→ on test: [build, publish, test, docs].
  const first = canvasEdit(
    BLOCK,
    change(["build", "publish", "test", "docs"]),
    false,
  ).next;
  assert.ok(first);
  // Alt+← on test before the re-layout lands: the drawing still shows SHIP, so the gesture
  // would move test in front of build ([test, build, publish, docs]). The text moved on: refused.
  const stale = canvasEdit(
    first,
    change(["test", "build", "publish", "docs"]),
    false,
  );
  assert.equal(stale.next, null);
  assert.match(stale.reason, /order changed before this move/);
  // Made on the drawing of `first`, the same key moves test back: the original text.
  const fresh = canvasEdit(
    first,
    change(SHIP, ["build", "publish", "test", "docs"]),
    false,
  ).next;
  assert.equal(fresh, BLOCK);
  // The dialect edit says the same without the canvas.
  const result = m.reorderTreeChildren(first, "ship", SHIP, SHIP);
  assert.ok("error" in result && /order changed/.test(result.error));
});

test("round 2: a block or folded scalar keeps its line break when its id is written down", () => {
  for (const indicator of ["|", ">", "|-", ">+"]) {
    const text = [
      'diagram: "2"',
      "kind: tree",
      "layout: manual",
      "nodes:",
      "  - title: Root",
      "    children:",
      `      - ${indicator}`,
      "        S",
      "      - S",
      "      - X",
      "",
    ].join("\n");
    const ids = idsOf(text);
    const before = compile(text).ast.tree.nodes.map((n) => [n.id, n.title]);
    const moved = ok(m.moveTreeNode(text, "s-2", 0));
    assert.deepEqual(idsOf(moved), ids, indicator);
    assert.deepEqual(childrenOf(moved, "root"), ["s-2", "s", "x"], indicator);
    // Every entry still on its own line, and every title the same.
    assert.match(moved, /^ {6}- X$/m, indicator);
    assert.deepEqual(
      new Map(compile(moved).ast.tree.nodes.map((n) => [n.id, n.title])),
      new Map(before),
      indicator,
    );
    assert.deepEqual(compile(moved).issues, [], indicator);
  }
});

test("round 2: refusals say why (the canvas announces it); an empty root list is named", async () => {
  const aliased = [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Root",
    "    children:",
    "      - &a { title: A }",
    "      - B",
    "",
  ].join("\n");
  const anchored = canvasEdit(
    aliased,
    { parent: "root", was: ["a", "b"], order: ["b", "a"] },
    false,
  );
  // An anchored or tagged entry is not moved; the canvas hears why and says it.
  assert.deepEqual(anchored, {
    next: null,
    reason: "This list cannot be reordered in place.",
  });
  const tagged = aliased.replace("&a { title: A }", "!!map { title: A }");
  const tag = canvasEdit(
    tagged,
    { parent: "root", was: ["a", "b"], order: ["b", "a"] },
    false,
  );
  assert.deepEqual(tag, {
    next: null,
    reason: "This list cannot be reordered in place.",
  });
  // T4b: the canvas's announcement path, run: a refusal puts the generic sentence and then the
  // reason in the live region; a written change says where the card went (a new key each time).
  const applyTo = (text) => (edit) => edit(text, compile(text)) !== null;
  const swap = {
    parent: "root",
    was: ["a", "b"],
    order: ["b", "a"],
    text: "B moved to position 1 of 2, before A.",
  };
  const key = m.treeReorder.get().key;
  assert.equal(m.writeTreeChange(swap, false, applyTo(aliased)), false);
  assert.equal(
    m.treeReorder.get().text,
    "That change could not be written. This list cannot be reordered in place.",
  );
  assert.equal(m.treeReorder.get().key, key + 1);
  assert.equal(
    m.writeTreeChange(swap, false, applyTo(aliased.replace("&a ", ""))),
    true,
  );
  assert.equal(m.treeReorder.get().text, swap.text);
  assert.equal(m.treeReorder.get().key, key + 2);
  const empty = m.reorderTreeChildren(
    'diagram: "2"\nkind: tree\nlayout: manual\nnodes: []\n',
    null,
    [],
  );
  assert.ok("error" in empty);
  assert.equal(empty.error, "This tree has no root nodes.");
  assert.doesNotMatch(empty.error, /null/);
});

test("round 2: the bar belongs to its document; a tree card's edit-mode sentence names Alt + arrow", () => {
  const rect = { x: 0, y: 0, width: 4, height: 40, rotate: 0 };
  const state = {
    guide: { doc: m.treeDocKey({ path: "a.yaml", loadCount: 3 }), rect },
    text: "",
    key: 0,
  };
  assert.equal(
    m.guideFor(state, m.treeDocKey({ path: "a.yaml", loadCount: 3 })),
    rect,
  );
  assert.equal(
    m.guideFor(state, m.treeDocKey({ path: "b.yaml", loadCount: 4 })),
    null,
  );
  assert.equal(
    m.guideFor(state, m.treeDocKey({ path: "a.yaml", loadCount: 4 })),
    null,
    "reloaded",
  );
  assert.equal(m.guideFor({ ...state, guide: null }, "a.yaml#3"), null);
  const lr = m.treeCardDescription(false, "LR");
  assert.match(
    lr,
    /Alt and the Up or Down arrow to move it one place among its siblings/,
  );
  assert.doesNotMatch(
    lr,
    /use the arrow keys to move it|Then use the arrow keys/,
  );
  assert.match(
    m.treeCardDescription(false, "TB"),
    /Alt and the Left or Right arrow/,
  );
  assert.match(m.treeCardDescription(true, "TB"), /Alt and an arrow key/);
});

// ── The drop index on real layouts ───────────────────────────────────────────────────

async function laidOut(text, variant, direction) {
  const compiled = compile(text);
  return m.layoutWithFamily(
    m.familyFor("tree"),
    { nodes: compiled.graph.nodes, edges: compiled.graph.edges },
    { direction, noteAnchors: {}, collapse: [], treeVariant: variant },
    m.measureProbe,
  );
}
const SHAPES = [
  ["tidy", "TB", "x"],
  ["tidy", "LR", "y"],
  ["radial", "TB", "angle"],
];
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

for (const [variant, direction, axis] of SHAPES)
  test(`drop index: ${variant} ${direction} along ${axis}`, async () => {
    const text = await read("workspace/starters/tree/decomposition.yaml");
    const { nodes } = await laidOut(text, variant, direction);
    for (const group of ["atlas-app", "shell", "editor"]) {
      const child = nodes.find((n) => n.data.parent === group);
      const siblings = m.treeSlots(nodes, child.id, direction);
      assert.equal(siblings.axis, axis);
      assert.equal(siblings.parent, group);
      const ids = siblings.slots.map((s) => s.id);
      assert.deepEqual(
        ids,
        childrenOf(text, group),
        "slots in the text's order",
      );
      // Sibling places run strictly along the axis.
      for (let i = 1; i < siblings.slots.length; i++)
        assert.ok(
          siblings.slots[i].at > siblings.slots[i - 1].at,
          `${group} ${i}`,
        );
      const first = siblings.slots[0];
      const last = siblings.slots.at(-1);
      // The first card dropped on sibling i's centre has not passed it yet (index i − 1); dropped
      // half-way between siblings i and i + 1 it lands at i.
      siblings.slots.forEach((slot, i) => {
        assert.equal(
          m.treeDropIndex(siblings, first.id, centre(slot.rect)),
          Math.max(0, i - 1),
          `${first.id} on ${slot.id}`,
        );
        const next = siblings.slots[i + 1];
        if (!next || i === 0) return;
        const a = centre(slot.rect);
        const b = centre(next.rect);
        assert.equal(
          m.treeDropIndex(siblings, first.id, {
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
          }),
          i,
          `${first.id} between ${slot.id} and ${next.id}`,
        );
      });
      // Past the last and before the first, through the drag clamp.
      const far = m.treeDragClamp(siblings, first.id, {
        x: last.rect.x + 5000 * (axis !== "y" ? 1 : 0),
        y: last.rect.y + 5000 * (axis === "y" ? 1 : 0),
      });
      if (axis !== "angle") {
        const index = m.treeDropIndex(siblings, first.id, {
          x: far.x + first.rect.width / 2,
          y: far.y + first.rect.height / 2,
        });
        assert.equal(index, siblings.slots.length - 1, "clamped past the last");
        // The clamp keeps the other coordinate: a card never leaves its band.
        if (axis === "x") assert.equal(far.y, first.rect.y);
        else assert.equal(far.x, first.rect.x);
        const back = m.treeDragClamp(siblings, last.id, {
          x: first.rect.x - 5000,
          y: first.rect.y - 5000,
        });
        assert.equal(
          m.treeDropIndex(siblings, last.id, {
            x: back.x + last.rect.width / 2,
            y: back.y + last.rect.height / 2,
          }),
          0,
          "clamped before the first",
        );
      } else {
        // Radial: the clamped card stays on its ring.
        const c = centre({ ...first.rect, x: far.x, y: far.y });
        const r = Math.hypot(c.x - siblings.center.x, c.y - siblings.center.y);
        assert.ok(Math.abs(r - siblings.radius) < 1e-6, `on its ring (${r})`);
      }
      // The guide stands between two cards (or past an end) and never on the moved one's place.
      const guide = m.treeGuide(siblings, first.id, 1);
      assert.ok(guide && guide.width > 0 && guide.height > 0);
      // The announcement names the place.
      const order = ids.filter((id) => id !== first.id);
      order.splice(1, 0, first.id);
      assert.match(
        m.treeMoveAnnouncement(siblings, order, first.id),
        new RegExp(`moved to position 2 of ${ids.length}, after `),
      );
    }
    // Roots: the single root is its own only sibling; nudges stop at the ends.
    const rootSlots = m.treeSlots(nodes, "atlas-app", direction);
    assert.deepEqual(
      rootSlots.slots.map((s) => s.id),
      ["atlas-app"],
    );
    assert.equal(m.treeNudge(rootSlots, "atlas-app", 1), null);
    const kids = m.treeSlots(nodes, "shell", direction);
    assert.equal(m.treeNudge(kids, kids.slots[0].id, -1), null);
    assert.equal(m.treeNudge(kids, kids.slots[0].id, 1), 1);
  });

test("drop index on a forest: the roots reorder among themselves", async () => {
  const text = await read(
    "src/spec/dialect/__fixtures__/valid-tree-forest.yaml",
  );
  for (const [variant, direction] of [
    ["tidy", "TB"],
    ["tidy", "LR"],
    ["radial", "TB"],
  ]) {
    const { nodes } = await laidOut(text, variant, direction);
    const roots = childrenOf(text, null);
    const siblings = m.treeSlots(nodes, roots[0], direction);
    assert.equal(siblings.parent, null);
    assert.deepEqual(
      siblings.slots.map((s) => s.id),
      roots,
    );
    // Dropped on the last root's centre it has not passed it; just past it, it is last.
    const last = siblings.slots.at(-1);
    assert.equal(
      m.treeDropIndex(siblings, roots[0], centre(last.rect)),
      roots.length - 2,
      `${variant} ${direction} on the last`,
    );
    const step = variant === "radial" ? 0 : 2;
    const past = centre(last.rect);
    if (variant === "radial") {
      // A few degrees further clockwise round the centre.
      const a =
        Math.atan2(past.y - siblings.center.y, past.x - siblings.center.x) +
        0.05;
      past.x = siblings.center.x + siblings.radius * Math.cos(a);
      past.y = siblings.center.y + siblings.radius * Math.sin(a);
    } else if (direction === "TB") past.x += step;
    else past.y += step;
    assert.equal(
      m.treeDropIndex(siblings, roots[0], past),
      roots.length - 1,
      `${variant} ${direction} past the last`,
    );
  }
});

// ── Guards and wiring ────────────────────────────────────────────────────────────────

test("cards leave draggable to the canvas; only an editable canvas wires the reorder", async () => {
  assert.equal("draggable" in m.TREE_NODE_DEFAULTS, false);
  const hook = await read("src/layout/use-manual-layout.ts");
  assert.match(hook, /useTreeReorder\(\s*kind === "tree" && writable/);
  assert.match(
    hook,
    /kind === "tree"\s*\?\s*\(treeReorder\.props as CanvasProps\)/,
  );
  const reorder = await read("src/layout/use-tree-reorder.ts");
  assert.match(
    reorder,
    /if \(!isManual\(\)\) \{\s*pending\.current = change;\s*layoutBridge\.ask\("first-drag"\)/,
  );
  const pane = await read("src/panes/canvas-pane.tsx");
  assert.match(pane, /<TreeReorderStatus \/>/);
  assert.match(pane, /<TreeReorderGuide \/>/);
  assert.match(pane, /const READ_ONLY_PROPS = \{\s*nodesDraggable: false/);
  for (const file of [
    "src/panes/live-view.tsx",
    "src/interaction/drill-down-view.tsx",
    "src/interaction/component-preview.tsx",
  ])
    assert.match(await read(file), /nodesDraggable=\{false\}/, file);
  const controls = await read("src/layout/layout-controls.tsx");
  assert.match(
    controls,
    /kind === "tree"\s*\?\s*LAYOUT_LABELS\.firstDragBodyTree/,
  );
});

test("the Create strip and the keyboard list say what ships", async () => {
  const source = await read("src/home/create-dialog.tsx");
  const block = /tree: \{[\s\S]*?facts: \[([\s\S]*?)\],/.exec(source)?.[1];
  assert.ok(block);
  assert.match(block, /"Reorder siblings under layout: manual"/);
  assert.doesNotMatch(source, /comes later|\(coming\)/);
  assert.match(await read("src/shell/keymap.ts"), /id: "tree-reorder"/);
  assert.match(
    await read("docs/keyboard.md"),
    /Move the focused tree card one place/,
  );
});

// ── Switch-on leftovers ──────────────────────────────────────────────────────────────

const DRILL = [
  'diagram: "2"',
  "kind: tree",
  "nodes:",
  "  - title: Root",
  "    children:",
  "      - { id: flow, title: Order flow, ref: ws/shop/order-flow }",
  "      - Other",
  "",
].join("\n");
const TARGET =
  'diagram: "2"\nkind: process\ntitle: Order flow\nsteps: [{ id: a }]\n';

test("a ws/ ref that starts or stops resolving is structure (the card is measured again)", () => {
  const missing = compile(DRILL, new Map([["shop/order-flow.yaml", null]]));
  const found = compile(
    DRILL,
    new Map([["shop/order-flow.yaml", { text: TARGET, mtime: 1 }]]),
  );
  assert.equal(
    m.drillRefOf(missing.graph.nodes.find((n) => n.id === "flow").data),
    undefined,
  );
  assert.ok(m.drillRefOf(found.graph.nodes.find((n) => n.id === "flow").data));
  assert.notEqual(m.structureKey(found), m.structureKey(missing));
  // The same resolution is the same key (a recompile with nothing new does not lay out again).
  assert.equal(
    m.structureKey(found),
    m.structureKey(
      compile(
        DRILL,
        new Map([["shop/order-flow.yaml", { text: TARGET, mtime: 2 }]]),
      ),
    ),
  );
});

test("the drill mark draws the document's icon, else its kind's own", () => {
  const kinds = Object.keys(m.DRILL_KIND_ICON);
  assert.deepEqual(kinds.sort(), [
    "architecture",
    "erd",
    "illustration", // DG-174
    "marketecture",
    "process",
    "sequence",
    "tree",
  ]);
  const icons = kinds.map((kind) => m.drillMarkIcon({ componentKind: kind }));
  assert.equal(new Set(icons).size, kinds.length, "one mark per kind");
  for (const icon of icons) {
    assert.match(icon, /^lucide\//);
    assert.ok(
      m.LUCIDE_NAMES.includes(icon.slice("lucide/".length)),
      `${icon} is drawn and embedded`,
    );
  }
  assert.equal(
    m.drillMarkIcon({ componentKind: "process" }),
    "lucide/workflow",
  );
  assert.equal(
    m.drillMarkIcon({ componentKind: "process", componentIcon: "aws/lambda" }),
    "aws/lambda",
  );
});

test("the marketecture reorder still writes the same text through the shared list edit", () => {
  const text = [
    'diagram: "2"',
    "kind: marketecture",
    "title: Pillars",
    "layout: manual",
    "regions:",
    "  - id: top",
    "    type: row",
    "    children:",
    "      # first",
    "      - Alpha",
    "      - { label: Beta }",
    "      - Gamma",
    "",
  ].join("\n");
  const result = m.reorderChildren(text, "top", ["gamma", "alpha", "beta"]);
  assert.ok("text" in result, result.error);
  assert.match(
    result.text,
    /children:\n {6}- Gamma\n {6}# first\n {6}- Alpha\n {6}- \{ label: Beta \}\n/,
  );
});

// ── DG-96 T4b ───────────────────────────────────────────────────────────────────────

/** A manual tree whose root holds `children` (YAML lines, indented under `children:`). */
const rootWith = (...children) =>
  [
    'diagram: "2"',
    "kind: tree",
    "layout: manual",
    "nodes:",
    "  - title: Root",
    "    children:",
    ...children.map((line) => `      ${line}`),
    "",
  ].join("\n");

test("T4b: a title ending in a no-break or em space keeps it when its id is written down", () => {
  for (const [first, second] of [
    ["S ", "S "],
    ["S ", "S "],
  ]) {
    const text = rootWith(`- ${first}`, `- ${second}`, "- X");
    const ids = idsOf(text);
    const titles = new Map(
      compile(text).ast.tree.nodes.map((n) => [n.id, n.title]),
    );
    assert.deepEqual(childrenOf(text, "root"), ["s", "s-2", "x"]);
    const moved = ok(m.reorderTreeChildren(text, "root", ["s-2", "s", "x"]));
    assert.deepEqual(idsOf(moved), ids, JSON.stringify(first));
    assert.deepEqual(childrenOf(moved, "root"), ["s-2", "s", "x"]);
    assert.deepEqual(
      new Map(compile(moved).ast.tree.nodes.map((n) => [n.id, n.title])),
      titles,
      "every title, its trailing space included",
    );
    assert.deepEqual(compile(moved).issues, []);
  }
});

test("T4b: a comment on a block or folded scalar's indicator line is kept", () => {
  for (const indicator of ["|", ">", "|-", ">+", "|2"]) {
    const text = rootWith(
      `- ${indicator} # keep me`,
      "  S",
      "- S # and me",
      "- X",
    );
    const ids = idsOf(text);
    const moved = ok(m.moveTreeNode(text, "s-2", 0));
    assert.deepEqual(idsOf(moved), ids, indicator);
    assert.deepEqual(childrenOf(moved, "root"), ["s-2", "s", "x"], indicator);
    assert.match(moved, /\} # keep me$/m, indicator);
    assert.equal(moved.match(/# keep me/g).length, 1, indicator);
    assert.match(moved, /# and me/, indicator);
    assert.match(moved, /^ {6}- X$/m, indicator);
    assert.deepEqual(compile(moved).issues, [], indicator);
  }
});

test("T4b: a list with a hidden repeat is refused for that reason, never as a stale drawing", () => {
  const text = rootWith(
    "- { id: a, title: A }",
    "- { id: b, title: B }",
    "- { id: a, title: A again }",
  );
  // The canvas draws a and b only, and names them as it drew them.
  const drawn = { parent: "root", was: ["a", "b"], order: ["b", "a"] };
  assert.deepEqual(canvasEdit(text, drawn, false), {
    next: null,
    reason: "An id appears twice.",
  });
  const direct = m.reorderTreeChildren(text, "root", ["b", "a"], ["a", "b"]);
  assert.equal(direct.error, "An id appears twice.");
  // An entry the tree cannot read: that reason, again before the drawing is compared.
  const invalid = rootWith(
    "- { id: a, title: A }",
    "- { id: b, title: B }",
    "- 42.5e1000",
  );
  assert.deepEqual(canvasEdit(invalid, drawn, false), {
    next: null,
    reason: "Every entry needs to be valid before it can be reordered.",
  });
  // A drawing that really is stale is still refused as one; a current one is written.
  const fine = rootWith("- { id: a, title: A }", "- { id: b, title: B }");
  assert.match(
    canvasEdit(fine, { ...drawn, was: ["b", "a"] }, false).reason,
    /order changed before this move/,
  );
  assert.ok(canvasEdit(fine, drawn, false).next);
});

test("T4c: a card cut short goes back to where the layout has it now, else where it began; nothing else moves", () => {
  const LIFT = 100;
  const start = {
    cards: new Map([
      ["a", { position: { x: 1, y: 2 }, zIndex: undefined }],
      ["b", { position: { x: 30, y: 40 }, zIndex: 2 }],
      ["d", { position: { x: 4, y: 4 }, zIndex: 3 }],
    ]),
  };
  const geometry = (x, y) => ({
    geometry: { rect: { x, y, width: 9, height: 9 } },
  });
  const live = [
    // Laid out again since the gesture began: where the layout has it now, unlifted.
    {
      id: "a",
      type: "tree/node",
      position: { x: 500, y: 600 },
      zIndex: LIFT,
      data: geometry(70, 80),
    },
    // Dragged before its first layout (no geometry): back where the gesture found it, unlifted.
    { id: "b", type: "tree/node", position: { x: 900, y: 1 }, zIndex: LIFT },
    // Its z-index changed by something else (not the lift): kept.
    {
      id: "d",
      type: "tree/node",
      position: { x: 7, y: 7 },
      zIndex: 5,
      data: { geometry: {} },
    },
    // Not in the gesture (a lifted z-index or a geometry of its own notwithstanding): untouched.
    {
      id: "c",
      type: "tree/node",
      position: { x: 5, y: 5 },
      zIndex: LIFT,
      data: geometry(0, 0),
    },
  ];
  const back = m.cardsPutBack(live, start);
  assert.notEqual(back, live, "something moved: a new array");
  assert.deepEqual(back[0].position, { x: 70, y: 80 });
  assert.equal(back[0].zIndex, undefined, "dropped from the lift");
  assert.deepEqual(back[1].position, { x: 30, y: 40 }, "no geometry: start");
  assert.equal(back[1].zIndex, 2, "no geometry: dropped from the lift");
  assert.deepEqual(back[2].position, { x: 4, y: 4 }, "no rect: start");
  assert.equal(back[2].zIndex, 5, "a z-index that is not the lift is kept");
  assert.equal(back[3], live[3], "not in the gesture: the same object");
  // The start position is copied, never shared with the live node.
  assert.notEqual(back[1].position, start.cards.get("b").position);
  // Nothing to move (put back a second time, the release after a cut): `live` itself.
  assert.equal(m.cardsPutBack(back, start), back, "no change: no new array");
  // A reload from disk keeps the canvas: the gesture's ids now name another kind's nodes, one
  // lifted and one with a box of its own. Neither is moved; `live` itself comes back.
  const reloaded = [
    {
      id: "a",
      type: "process/step",
      position: { x: 500, y: 600 },
      zIndex: LIFT,
      data: geometry(70, 80),
    },
    { id: "b", type: "arch/node", position: { x: 900, y: 1 }, zIndex: LIFT },
  ];
  assert.equal(m.cardsPutBack(reloaded, start), reloaded, "another kind");
  assert.deepEqual(reloaded[0].position, { x: 500, y: 600 });
  assert.equal(reloaded[1].zIndex, LIFT);
  // A gesture whose cards are all gone (another canvas): nothing touched, `live` itself.
  const other = [
    { id: "z", type: "tree/node", position: { x: 1, y: 1 }, zIndex: LIFT },
  ];
  assert.equal(m.cardsPutBack(other, start), other);
});

test("T4c: a rename or move of the file mid-drag still puts the card back and drops the lift", () => {
  const LIFT = 100;
  const saved = m.diagramStore.get();
  try {
    m.diagramStore.set({ path: "trees/a.yaml" });
    const before = m.treeDocKey(m.diagramStore.get());
    // The gesture began here (`begin`): Analytics at its laid-out place, lifted while it moves.
    const start = {
      cards: new Map([
        ["analytics", { position: { x: 10, y: 20 }, zIndex: undefined }],
      ]),
    };
    const live = [
      {
        id: "analytics",
        type: "tree/node",
        position: { x: 10, y: 380 },
        zIndex: LIFT,
        data: { geometry: { rect: { x: 10, y: 20, width: 90, height: 40 } } },
      },
      { id: "ai", type: "tree/node", position: { x: 10, y: 80 }, data: {} },
    ];
    // Renamed (the workspace moves the open file: `diagramStore.set({ path })`), then detached
    // (`path: null`), on the same canvas: no load, no new React Flow provider.
    for (const path of ["trees/renamed.yaml", null]) {
      m.diagramStore.set({ path });
      assert.notEqual(
        m.treeDocKey(m.diagramStore.get()),
        before,
        "the old document key would have refused this put-back",
      );
      const back = m.cardsPutBack(live, start);
      assert.deepEqual(back[0].position, { x: 10, y: 20 }, `${path}: back`);
      assert.equal(back[0].zIndex, undefined, `${path}: not left lifted`);
      assert.equal(back[1], live[1], `${path}: another card untouched`);
    }
    // The put-back reads no document at all: the live nodes and the gesture.
    assert.equal(m.cardsPutBack.length, 2);
  } finally {
    m.diagramStore.set(saved);
  }
});

test("T4b: the release listeners end on a release or cancel only, never a blur, and on demand", () => {
  /**
   * A window as far as listeners go: each listener is kept with its capture flag (a removal must
   * name the same one), and an event dispatched at `target` reaches the window's capture
   * listeners always and its bubble listeners only when it bubbles (`blur` and `focus` do not).
   */
  const fakeWindow = () => {
    const listeners = [];
    const win = {
      addEventListener(type, fn, capture = false) {
        if (
          !listeners.some(
            (l) => l.type === type && l.fn === fn && l.capture === capture,
          )
        )
          listeners.push({ type, fn, capture: Boolean(capture) });
      },
      removeEventListener(type, fn, capture = false) {
        const i = listeners.findIndex(
          (l) =>
            l.type === type && l.fn === fn && l.capture === Boolean(capture),
        );
        if (i >= 0) listeners.splice(i, 1);
      },
      dispatch(type, target = win, bubbles = true) {
        const event = { type, target };
        for (const l of [...listeners])
          if (l.type === type && (l.capture || target === win || bubbles))
            l.fn(event);
      },
      count: () => listeners.length,
      captures: () => listeners.every((l) => l.capture),
    };
    return win;
  };
  const card = { tagName: "DIV" };
  for (const [type, target] of [
    ["pointerup", card],
    ["pointercancel", card],
    ["mouseup", "window"],
    ["touchend", card],
    ["touchcancel", "window"],
  ]) {
    const win = fakeWindow();
    let calls = 0;
    m.watchRelease(win, () => (calls += 1));
    assert.equal(win.count(), 5, "five window events");
    assert.ok(win.captures(), "listened for in the capture phase");
    // Element and window blurs, focus moves and a hidden page end nothing (L making the pane
    // inert, Tab, Escape, the system taking focus): React Flow's drag goes on.
    win.dispatch("blur", card, false);
    win.dispatch("blur");
    win.dispatch("focusout", card);
    win.dispatch("visibilitychange");
    assert.equal(calls, 0, `${type}: a blur is not a release`);
    assert.equal(win.count(), 5);
    win.dispatch(type, target === "window" ? win : card);
    win.dispatch("mouseup");
    win.dispatch("pointerup", card);
    assert.equal(calls, 1, type);
    assert.equal(win.count(), 0, `${type}: nothing left behind`);
  }
  // The next gesture or unmount: gone without putting anything back.
  const win = fakeWindow();
  let calls = 0;
  const off = m.watchRelease(win, () => (calls += 1));
  off();
  off();
  win.dispatch("pointerup", card);
  assert.equal(calls, 0);
  assert.equal(win.count(), 0);
});

/**
 * A fake element: `tag`, `classes`, `attrs`, `parent`; `closest` walks up and matches the simple
 * selectors the card keys use (`tag`, `.class`, `[attr]`, `[attr=value]`, `a:not(b)`, a list).
 */
function fakeElement(tag, { classes = [], attrs = {}, parent = null } = {}) {
  const matchOne = (el, sel) => {
    const not = /^(.*):not\((.*)\)$/.exec(sel);
    if (not) return matchOne(el, not[1]) && !matchOne(el, not[2]);
    if (sel.startsWith(".")) return el.classes.has(sel.slice(1));
    const attr = /^\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]$/.exec(sel);
    if (attr)
      return attr[2] === undefined
        ? attr[1] in el.attrs
        : el.attrs[attr[1]] === attr[2];
    return el.tag === sel;
  };
  const el = {
    tag,
    classes: new Set(classes),
    attrs,
    parent,
    dataset: attrs["data-id"] === undefined ? {} : { id: attrs["data-id"] },
    classList: { contains: (name) => el.classes.has(name) },
    closest(selector) {
      const parts = selector.split(",").map((part) => part.trim());
      for (let at = el; at; at = at.parent)
        if (parts.some((part) => matchOne(at, part))) return at;
      return null;
    },
    contains(other) {
      for (let at = other; at; at = at.parent) if (at === el) return true;
      return false;
    },
  };
  return el;
}

test("T4c: Alt + arrow is claimed only in edit mode on a kind that reorders by key", () => {
  // The gate: edit mode and a kind with keyboard reorder (each kind's hook takes Alt + arrow).
  const reorders = m.DIAGRAM_KINDS.filter((kind) =>
    m.altArrowReorders(kind, true),
  );
  assert.deepEqual([...reorders].sort(), [
    "marketecture",
    "process",
    "sequence",
    "tree",
  ]);
  for (const kind of m.DIAGRAM_KINDS)
    assert.equal(m.altArrowReorders(kind, false), false, `${kind} read-only`);
  assert.equal(m.altArrowReorders("architecture", true), false);
  assert.equal(m.altArrowReorders("erd", true), false);

  const pane = fakeElement("div", { classes: ["react-flow__pane"] });
  const card = (id) =>
    fakeElement("div", {
      classes: ["react-flow__node"],
      attrs: { "data-id": id, tabindex: "0" },
      parent: pane,
    });
  const press = (key, mods, target) => {
    let prevented = false;
    const claimed = m.claimCardAltArrow({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      ...mods,
      target,
      preventDefault: () => (prevented = true),
    });
    assert.equal(claimed, prevented);
    return prevented;
  };
  // Where it is called (the gate holds): every Alt + arrow on a focused card, any axis, Shift too.
  const analytics = card("analytics");
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.equal(press(key, { altKey: true }, analytics), true, key);
    assert.equal(press(key, { altKey: true, shiftKey: true }, analytics), true);
  }
  assert.equal(press("ArrowLeft", {}, analytics), false, "a plain arrow");
  assert.equal(
    press("ArrowLeft", { altKey: true, ctrlKey: true }, analytics),
    false,
  );
  assert.equal(
    press("ArrowLeft", { altKey: true, metaKey: true }, analytics),
    false,
  );
  assert.equal(press("Enter", { altKey: true }, analytics), false);
  assert.equal(press("ArrowLeft", { altKey: true }, pane), false, "the pane");
  assert.equal(press("ArrowLeft", { altKey: true }, null), false);
  // Something plain inside the card (its title, an icon) is the card's.
  const title = fakeElement("span", { parent: analytics });
  assert.equal(m.cardOf(title), "analytics");
  assert.equal(press("ArrowDown", { altKey: true }, title), true);
  // The shell keymap's text-entry rule, and the widgets with their own Alt + ↑ / ↓, keep the key.
  const inside = [
    ["input", {}],
    ["textarea", {}],
    ["select", {}],
    ["div", { classes: ["monaco-editor"] }],
    ["div", { attrs: { contenteditable: "true" } }],
    ["div", { attrs: { contenteditable: "" } }],
    ["button", { attrs: { role: "combobox" } }],
    ["ul", { attrs: { role: "listbox" } }],
    ["div", { attrs: { role: "slider" } }],
    ["div", { attrs: { role: "menu" } }],
    ["div", { attrs: { role: "menuitem" } }],
    ["button", { attrs: { "aria-haspopup": "menu" } }],
    ["button", { attrs: { "aria-haspopup": "true" } }],
  ];
  for (const [tag, options] of inside) {
    const owner = fakeElement(tag, { ...options, parent: card("tile-1") });
    const leaf = fakeElement("span", { parent: owner });
    for (const target of [owner, leaf]) {
      assert.equal(m.cardOf(target), null, `${tag} ${JSON.stringify(options)}`);
      assert.equal(press("ArrowDown", { altKey: true }, target), false);
    }
  }
  // Not a text field or a widget: the card's.
  for (const [tag, options] of [
    ["div", { attrs: { contenteditable: "false" } }],
    ["button", { attrs: { "aria-haspopup": "false" } }],
    ["button", {}],
  ]) {
    const owner = fakeElement(tag, { ...options, parent: card("step-a") });
    assert.equal(
      m.cardOf(owner),
      "step-a",
      `${tag} ${JSON.stringify(options)}`,
    );
  }
  // A widget role on an ancestor of the canvas is not inside the card: the card keeps its key.
  const menuHost = fakeElement("div", { attrs: { role: "menu" } });
  const hosted = fakeElement("div", {
    classes: ["react-flow__node"],
    attrs: { "data-id": "p-0" },
    parent: fakeElement("div", { parent: menuHost }),
  });
  assert.equal(m.cardOf(fakeElement("span", { parent: hosted })), "p-0");
  // The keymap reads the same text-entry rule.
  assert.equal(
    m.TEXT_ENTRY,
    "input, textarea, select, [contenteditable]:not([contenteditable='false']), .monaco-editor",
  );
  // The tree hook's own reading still takes tree cards only.
  assert.equal(
    m.treeCardOf(analytics, () => "tree/node"),
    "analytics",
  );
  assert.equal(
    m.treeCardOf(analytics, () => "process/step"),
    null,
  );
});

test("T4c: the canvas pane's rule: claimed only where Alt + arrow reorders; a held key waits for the prompt", () => {
  const pane = fakeElement("div", { classes: ["react-flow__pane"] });
  const card = fakeElement("div", {
    classes: ["react-flow__node"],
    attrs: { "data-id": "analytics" },
    parent: pane,
  });
  const dialog = fakeElement("div", {
    classes: ["atlas-layout-prompt"],
    attrs: { role: "alertdialog", "data-slot": "confirm-dialog" },
  });
  const button = fakeElement("button", { parent: dialog });
  /** A keydown: whether it was prevented and stopped, and what the rule said. */
  const key = (target, mods = {}) => {
    const event = {
      key: "ArrowLeft",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      ...mods,
      target,
      prevented: false,
      stopped: false,
      preventDefault() {
        event.prevented = true;
      },
      stopPropagation() {
        event.stopped = true;
      },
    };
    return event;
  };
  const run = (state, target, mods) => {
    const event = key(target, mods);
    const said = m.canvasAltArrow(event, state);
    return { said, prevented: event.prevented, stopped: event.stopped };
  };
  // Every kind, edit mode and read-only, with and without a prompt waiting.
  for (const kind of m.DIAGRAM_KINDS)
    for (const editable of [true, false])
      for (const prompt of [false, true]) {
        const reorders = m.ALT_ARROW_REORDER_KINDS.has(kind) && editable;
        const label = `${kind} ${editable ? "edit" : "read-only"}${prompt ? " prompt" : ""}`;
        assert.equal(m.altArrowReorders(kind, editable), reorders, label);
        const state = { kind, editable, prompt };
        // A first press on a card: claimed where it reorders, never stopped (the kind decides).
        assert.deepEqual(
          run(state, card),
          reorders
            ? { said: "claimed", prevented: true, stopped: false }
            : { said: null, prevented: false, stopped: false },
          label,
        );
        // A held key's repeat on the card: held (claimed and stopped) only while a prompt waits.
        assert.deepEqual(
          run(state, card, { repeat: true }),
          !reorders
            ? { said: null, prevented: false, stopped: false }
            : prompt
              ? { said: "held", prevented: true, stopped: true }
              : { said: "claimed", prevented: true, stopped: false },
          `${label} repeat`,
        );
        // Not a card, or not Alt + arrow: never the canvas's.
        for (const [target, mods] of [
          [pane, {}],
          [card, { altKey: false }],
          [card, { ctrlKey: true }],
          [card, { metaKey: true }],
          [card, { key: "Enter" }],
          [fakeElement("input", { parent: card }), { repeat: true }],
        ])
          assert.deepEqual(
            run(state, target, mods),
            { said: null, prevented: false, stopped: false },
            `${label} ${JSON.stringify(mods)}`,
          );
      }
  // The layout prompt: a fresh Alt + ← or → (History Back, Forward) is claimed; Alt + ↑ / ↓ (they
  // scroll the dialog) and any repeat are not (a held key's repeats are `claimHeldAltArrow`'s).
  for (const target of [dialog, button])
    for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"])
      for (const repeat of [false, true]) {
        const event = key(target, { key: arrow, repeat });
        const claims =
          !repeat && (arrow === "ArrowLeft" || arrow === "ArrowRight");
        assert.equal(
          m.claimPromptAltArrow(event),
          claims,
          `${arrow} ${repeat}`,
        );
        assert.equal(event.prevented, claims);
        assert.equal(event.stopped, false, "preventDefault only");
      }
  for (const [target, mods] of [
    [button, { altKey: false }],
    [button, { key: "Enter" }],
    [button, { ctrlKey: true }],
    [button, { metaKey: true }],
    [card, {}],
    [pane, {}],
    [null, {}],
  ]) {
    const event = key(target, mods);
    assert.equal(m.claimPromptAltArrow(event), false, JSON.stringify(mods));
    assert.equal(event.prevented, false);
  }
  assert.equal(m.LAYOUT_PROMPT, ".atlas-layout-prompt");
  m.dropHeldAltArrow();
});

test("T4e: a held Alt + arrow is claimed only after the canvas claimed it: its repeats, until a fresh non-modifier press, its key-up or a blur", () => {
  const body = fakeElement("body");
  const workspace = fakeElement("div", {
    attrs: { id: "diagram-workspace", tabindex: "-1" },
    parent: body,
  });
  const pane = fakeElement("div", {
    classes: ["react-flow__pane"],
    parent: workspace,
  });
  const card = fakeElement("div", {
    classes: ["react-flow__node"],
    attrs: { "data-id": "analytics" },
    parent: pane,
  });
  const promptDialog = fakeElement("div", {
    classes: ["atlas-layout-prompt"],
    attrs: { role: "alertdialog", "data-slot": "confirm-dialog" },
    parent: body,
  });
  const promptButton = fakeElement("button", { parent: promptDialog });
  // Any other confirm dialog (move to trash, unsaved close, restore a version): no marker.
  const trashDialog = fakeElement("div", {
    attrs: { role: "alertdialog", "data-slot": "confirm-dialog" },
    parent: body,
  });
  const trashButton = fakeElement("button", { parent: trashDialog });
  const input = fakeElement("input", { parent: body });
  const down = (target, mods = {}) => {
    const event = {
      type: "keydown",
      key: "ArrowLeft",
      code: "ArrowLeft",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      ...mods,
      target,
      prevented: false,
      stopped: false,
      preventDefault() {
        event.prevented = true;
      },
      stopPropagation() {
        event.stopped = true;
      },
    };
    return event;
  };
  /**
   * One keydown as the page sees it: the window's capture listener first, then (on the canvas)
   * the canvas pane's own rule. Whether it was claimed (and only prevented).
   */
  const press = (target, mods, state = null) => {
    const event = down(target, mods);
    m.claimWindowAltArrow(event);
    if (state) m.canvasAltArrow(event, state);
    assert.equal(event.stopped, false, "preventDefault only");
    return event.prevented;
  };
  const repeat = (target, mods = {}) =>
    press(target, { repeat: true, ...mods });
  const edit = { kind: "tree", editable: true, prompt: false };
  const view = { kind: "tree", editable: false, prompt: false };
  const arrows = (key) => ({ key, code: key });
  m.dropHeldAltArrow();
  assert.equal(m.heldAltArrow(), null);

  // 1. A claimed first press (edit mode, a tree card), then repeats on the prompt as it closes, on
  //    <body>, the workspace and another dialog: every one claimed until the key-up.
  assert.equal(
    press(card, {}, edit),
    true,
    "the first press, claimed by the card",
  );
  assert.equal(m.heldAltArrow(), "ArrowLeft");
  for (const target of [card, promptButton, trashButton, body, workspace, null])
    assert.equal(repeat(target), true, `repeat on ${target?.tag ?? "nothing"}`);
  assert.equal(repeat(body, { shiftKey: true }), true, "Shift may join");
  // A modifier's own fresh keydown (Shift tapped, Alt lifted and pressed again) lets nothing go:
  // the arrow keeps repeating, and its repeats stay claimed.
  for (const mod of [
    { key: "Shift", code: "ShiftLeft", altKey: true, shiftKey: true },
    { key: "Alt", code: "AltLeft" },
  ]) {
    assert.equal(press(body, mod), false, `${mod.key} itself is not claimed`);
    assert.equal(m.heldAltArrow(), "ArrowLeft", `${mod.key} keeps the hold`);
    assert.equal(repeat(body), true, `a repeat after ${mod.key} is claimed`);
  }
  // Alt let go: a plain arrow is not History Back. Another arrow was never claimed.
  assert.equal(repeat(body, { altKey: false }), false);
  assert.equal(repeat(body, arrows("ArrowDown")), false);
  // Another key's key-up lets nothing go.
  m.releaseHeldAltArrow({ key: "Alt", code: "AltLeft" });
  m.releaseHeldAltArrow(arrows("ArrowRight"));
  assert.equal(repeat(body), true);

  // 2. Modifiers: Cmd + Option + arrow (Mac tab switching), Ctrl + Alt + arrow and AltGr + arrow
  //    (Ctrl + Alt as the browser reports it) are never claimed, even as the held key's repeats.
  for (const mods of [
    { metaKey: true },
    { ctrlKey: true },
    { ctrlKey: true, key: "ArrowLeft", code: "ArrowLeft" },
  ])
    assert.equal(repeat(body, mods), false, JSON.stringify(mods));
  assert.equal(m.heldAltArrow(), "ArrowLeft", "a repeat lets nothing go");

  // 3. After its key-up: not claimed, on <body> or the workspace, held or pressed again.
  m.releaseHeldAltArrow(arrows("ArrowLeft"));
  assert.equal(m.heldAltArrow(), null);
  for (const target of [body, workspace])
    for (const again of [false, true])
      assert.equal(press(target, { repeat: again }), false, target.tag);

  // 4. A key-up the platform swallows (a key released while Cmd is down on a Mac sends none, and
  //    the window keeps focus): the slot stays set, and the next fresh press of any key lets it
  //    go before anything reads it. Option + ↓ in a text field (caret), Option + ← on <body>
  //    (Back) and then held Option + ↓ on <body> (scrolling): none claimed.
  assert.equal(press(card, {}, edit), true);
  assert.equal(m.heldAltArrow(), "ArrowLeft");
  assert.equal(
    press(input, arrows("ArrowDown")),
    false,
    "Option + ↓ in a field",
  );
  assert.equal(m.heldAltArrow(), null, "the fresh press let the stuck key go");
  assert.equal(press(card, {}, edit), true);
  assert.equal(
    press(body, {}),
    false,
    "the same key, fresh: Option + ← on <body>",
  );
  assert.equal(m.heldAltArrow(), null);
  assert.equal(repeat(body), false, "and its repeats");
  assert.equal(press(card, {}, edit), true);
  assert.equal(
    press(body, { key: "Meta", code: "MetaLeft", altKey: false }),
    false,
  );
  // Cmd's own keydown is a modifier's: the hold stays, yet nothing with Cmd down is claimed, and
  // the next fresh press of any other key (the arrow included) lets the stuck key go.
  assert.equal(m.heldAltArrow(), "ArrowLeft", "a modifier keeps the hold");
  assert.equal(
    repeat(body, { metaKey: true }),
    false,
    "Cmd held: never claimed",
  );
  assert.equal(press(body, {}), false, "the arrow, fresh, on <body>");
  assert.equal(m.heldAltArrow(), null, "a fresh non-modifier lets it go");
  // A claimed fresh press holds again: its own repeats are claimed.
  assert.equal(press(card, {}, edit), true);
  assert.equal(repeat(body), true);

  // 5. A held key never claimed first is never claimed: view mode on a card, architecture in edit
  //    mode, then their repeats.
  for (const state of [view, { ...edit, kind: "architecture" }]) {
    assert.equal(press(card, {}, state), false, state.kind);
    assert.equal(m.heldAltArrow(), null);
    for (const target of [card, body, workspace])
      assert.equal(repeat(target), false);
  }

  // 6. Alt + ↓ held on <body> with no claim before it (Option + ↓ scrolling on a Mac): never.
  for (const again of [false, true, true, true])
    assert.equal(press(body, { ...arrows("ArrowDown"), repeat: again }), false);
  assert.equal(m.heldAltArrow(), null);

  // 7. Alt + arrow inside any other confirm dialog: not claimed, and nothing held after it.
  for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"])
    for (const target of [trashDialog, trashButton])
      assert.equal(press(target, arrows(arrow)), false, `${arrow} elsewhere`);
  assert.equal(m.heldAltArrow(), null);

  // 8. Inside the layout prompt, on architecture (no reorder: the canvas pane's rule says null):
  //    a fresh Alt + ← / → is claimed and held, its repeats elsewhere claimed until the key-up;
  //    Alt + ↑ / ↓ there are the browser's (they scroll the dialog), fresh or held.
  const architecture = { ...edit, kind: "architecture" };
  for (const arrow of ["ArrowLeft", "ArrowRight"]) {
    assert.equal(press(promptButton, arrows(arrow), architecture), true, arrow);
    assert.equal(m.heldAltArrow(), arrow);
    assert.equal(repeat(promptButton, arrows(arrow)), true);
    assert.equal(repeat(body, arrows(arrow)), true, "its repeat on <body>");
    m.releaseHeldAltArrow(arrows(arrow));
    assert.equal(repeat(body, arrows(arrow)), false);
  }
  for (const arrow of ["ArrowUp", "ArrowDown"]) {
    assert.equal(
      press(promptButton, arrows(arrow), architecture),
      false,
      arrow,
    );
    assert.equal(repeat(promptButton, arrows(arrow)), false);
    assert.equal(m.heldAltArrow(), null);
  }
  // A held key that began elsewhere and reaches the prompt: not claimed there either.
  assert.equal(press(body, {}), false);
  assert.equal(repeat(promptButton), false);
  // Ctrl or Cmd with it, or not an arrow: not the prompt's.
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { key: "Enter" }])
    assert.equal(press(promptButton, mods), false, JSON.stringify(mods));
  assert.equal(m.heldAltArrow(), null);

  // 9. The window's blur lets go of a held key (its key-up may never reach the page).
  assert.equal(press(promptButton, arrows("ArrowRight")), true);
  m.dropHeldAltArrow();
  assert.equal(repeat(body, arrows("ArrowRight")), false);

  // The listeners: one capture keydown, one capture key-up and the window's own blur, shared by
  // every mounted pane and removed with the last one, which lets go of a held key.
  const listeners = new Map();
  const win = {
    addEventListener(type, fn, capture) {
      assert.ok(!listeners.has(type), `one ${type} listener`);
      listeners.set(type, { fn, capture: capture === true });
    },
    removeEventListener(type, fn, capture) {
      assert.equal(listeners.get(type)?.fn, fn);
      assert.equal(listeners.get(type)?.capture, capture === true);
      listeners.delete(type);
    },
  };
  const stopFirst = m.listenForAltArrows(win);
  const stopSecond = m.listenForAltArrows(win);
  assert.deepEqual(
    [...listeners].map(([type, { capture }]) => [type, capture]),
    [
      ["keydown", true],
      ["keyup", true],
      ["blur", false],
    ],
  );
  const fire = (type, event) => listeners.get(type).fn(event);
  let event = down(card);
  fire("keydown", event);
  m.canvasAltArrow(event, edit);
  assert.equal(m.heldAltArrow(), "ArrowLeft");
  event = down(body, { repeat: true });
  fire("keydown", event);
  assert.equal(event.prevented, true, "the window listener claims the repeat");
  // An element's blur (it reaches the window only in capture): nothing let go.
  fire("blur", { type: "blur", target: card });
  assert.equal(m.heldAltArrow(), "ArrowLeft");
  fire("blur", { type: "blur", target: win });
  assert.equal(m.heldAltArrow(), null, "the window's blur lets go");
  m.claimCardAltArrow(down(card));
  fire("keyup", { type: "keyup", ...arrows("ArrowLeft") });
  assert.equal(m.heldAltArrow(), null, "the key-up lets go");
  event = down(body, { repeat: true });
  fire("keydown", event);
  assert.equal(event.prevented, false);
  // A fresh press through the listener lets a stuck key go.
  m.claimCardAltArrow(down(card));
  event = down(input, arrows("ArrowDown"));
  fire("keydown", event);
  assert.equal(event.prevented, false);
  assert.equal(m.heldAltArrow(), null);
  // Inside the layout prompt through the listener: claimed.
  event = down(promptButton);
  fire("keydown", event);
  assert.equal(event.prevented, true);
  stopFirst();
  stopFirst();
  assert.equal(listeners.size, 3, "still listening for the second pane");
  assert.equal(m.heldAltArrow(), "ArrowLeft");
  stopSecond();
  assert.equal(listeners.size, 0, "the last pane removes them");
  assert.equal(m.heldAltArrow(), null, "and lets go of a held key");
});

test("T4b: the canvas edit parses the text once, and refuses auto layout and bad text by name", async () => {
  // Every YAML parse goes through yaml's Parser (`parseDocument`); the lexer pass that compares
  // comments does not. The externalised `yaml` here is the module the edit loads.
  const { Parser } = await import("yaml");
  const parse = Parser.prototype.parse;
  let parses = 0;
  Parser.prototype.parse = function (...args) {
    parses += 1;
    return parse.apply(this, args);
  };
  try {
    const want = ["publish", "build", "test", "docs"];
    const written = m.treeReorderText(BLOCK, change(want), false);
    assert.ok("text" in written, written.error);
    // The text before (read once for the layout check and the reorder) and the result.
    assert.equal(parses, 2, "one parse of the text, one of the result");
    parses = 0;
    const auto = BLOCK.replace("layout: manual\n", "");
    assert.deepEqual(m.treeReorderText(auto, change(want), false), {
      error: "Switch to manual layout to reorder siblings.",
    });
    assert.equal(parses, 1, "auto layout: read once, nothing else");
    parses = 0;
    assert.deepEqual(m.treeReorderText("nodes: [a", change(SHIP), false), {
      error: "The text is not valid YAML.",
    });
    assert.deepEqual(
      m.treeReorderText(
        'diagram: "2"\nkind: process\nlayout: manual\n',
        change(SHIP),
        false,
      ),
      { error: "This file is not a tree." },
    );
    assert.equal(parses, 2);
  } finally {
    Parser.prototype.parse = parse;
  }
  // A view stands for its own text: the result is that text reordered.
  const view = m.readTree(BLOCK);
  assert.equal(
    ok(
      m.reorderTreeChildren(view, "ship", ["publish", "build", "test", "docs"]),
    ),
    ok(
      m.reorderTreeChildren(BLOCK, "ship", [
        "publish",
        "build",
        "test",
        "docs",
      ]),
    ),
  );
});
