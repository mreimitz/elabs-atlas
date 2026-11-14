// DG-93 D1 — the `lane-grid` layout family: flex and grid distribution, align, padding, tile
// sizes, chevrons, arrows, the sheet fit, overrides, determinism, the geometry check, the family
// contract, and the proof that today's visual lens can be re-expressed as a lane-grid document.
import assert from "node:assert/strict";
import { layeredCorpus } from "./helpers/dialect-fixtures.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/lane-grid-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const K = m.LANE_GRID_METRICS;
const tw = m.visualTextWidth;

const region = (type, id, children = [], extra = {}) => ({
  item: "region",
  type,
  id,
  children,
  ...extra,
});
const tile = (id, label, extra = {}) => ({ item: "tile", id, label, ...extra });
const lay = (rootRegion, extra = {}) =>
  m.layoutLaneGrid({ root: rootRegion, ...extra });
const R = (layout, id) => layout.regions.find((r) => r.id === id);
const T = (layout, id) => layout.tiles.find((t) => t.id === id);
const A = (layout, id) => layout.arrows.find((a) => a.id === id);
const right = (r) => r.x + r.width;
const bottom = (r) => r.y + r.height;
const noIssues = (layout) =>
  assert.deepEqual(
    m.checkLaneGridGeometry(layout).map((i) => `${i.code}: ${i.message}`),
    [],
  );

// ── Distribution ─────────────────────────────────────────────────────────────────────

test("weights share the main axis in proportion, never below intrinsic size", () => {
  // Two equal chips weighted 1:3 are proportional at intrinsic size.
  const doc = region("row", "r", [
    tile("a", "Alpha", { size: "chip", weight: 1 }),
    tile("b", "Alpha", { size: "chip", weight: 3 }),
  ]);
  const l = lay(doc);
  const a = T(l, "a").rect;
  const b = T(l, "b").rect;
  assert.equal(b.width, a.width * 3);
  assert.equal(b.x, right(a) + 16, "row gap 16");
  // In a wider parent, a weighted column takes the free space; an unweighted one keeps its size.
  const wide = lay(
    region("stack", "s", [
      tile("banner", "A very long banner caption that sets the width", {
        size: "chip",
      }),
      region("row", "row", [
        tile("fixed", "Fixed", { size: "chip" }),
        tile("grow", "Grow", { size: "chip", weight: 1 }),
      ]),
    ]),
  );
  const row = R(wide, "row").content;
  const fixed = T(wide, "fixed").rect;
  const grow = T(wide, "grow").rect;
  assert.equal(fixed.width, K.CHIP_PAD_X * 2 + tw("Fixed"));
  assert.equal(right(grow), right(row), "weighted child fills to the end");
  assert.equal(T(wide, "banner").rect.width, R(wide, "s").rect.width - 0);
  // A child whose share would be smaller than its intrinsic size is frozen at intrinsic size.
  const frozen = lay(
    region("row", "r", [
      tile("big", "An extremely long chip label here", {
        size: "chip",
        weight: 1,
      }),
      tile("small", "S", { size: "chip", weight: 1 }),
    ]),
  );
  assert.equal(T(frozen, "big").rect.width, T(frozen, "small").rect.width);
  noIssues(l);
  noIssues(wide);
  noIssues(frozen);
});

test("grid: equal tracks, row-major wrapping, row height = tallest cell", () => {
  const cells = ["One", "Two", "Three", "Four", "Five"].map((label, i) =>
    tile(`c${i}`, label, { caption: i === 4 ? "A caption line" : undefined }),
  );
  const l = lay(region("grid", "g", cells, { columns: 3, gap: 10 }));
  const r = cells.map((c) => T(l, c.id).rect);
  assert.equal(r[0].y, r[1].y);
  assert.equal(r[1].y, r[2].y);
  assert.equal(r[3].y, r[4].y, "fourth wraps to row two");
  assert.ok(r[3].y > bottom(r[0]));
  assert.equal(r[3].x, r[0].x, "row two starts in track one");
  assert.equal(r[1].x - right(r[0]), 10);
  assert.equal(r[0].width, r[1].width);
  assert.equal(
    r[3].height,
    r[4].height,
    "stretch: row height is the tallest cell",
  );
  assert.ok(r[4].height > r[0].height, "caption makes row two taller");
  assert.equal(R(l, "g").gaps.length, 0, "grids have no flex gaps");
  noIssues(l);
});

test("align start / center / end / stretch on the cross axis", () => {
  for (const align of ["start", "center", "end", "stretch"]) {
    const l = lay(
      region(
        "row",
        "r",
        [
          tile("tall", "Tall", { size: "card", minHeight: 200 }),
          tile("t", "Short", { size: "card" }),
        ],
        { align },
      ),
    );
    const tall = T(l, "tall").rect;
    const t = T(l, "t").rect;
    const expected = {
      start: [tall.y, 56],
      center: [tall.y + Math.floor((200 - 56) / 2), 56],
      end: [tall.y + 200 - 56, 56],
      stretch: [tall.y, 200],
    }[align];
    assert.deepEqual([t.y, t.height], expected, align);
    noIssues(l);
  }
  // Chips never stretch; alignSelf overrides the region.
  const l = lay(
    region("row", "r", [
      tile("tall", "Tall", { size: "card", minHeight: 120 }),
      tile("chip", "Chip", { size: "chip" }),
      tile("end", "End", { size: "card", alignSelf: "end" }),
    ]),
  );
  assert.equal(T(l, "chip").rect.height, K.CHIP_H);
  assert.equal(bottom(T(l, "end").rect), bottom(T(l, "tall").rect));
});

test("nested padding, headers and insets", () => {
  const l = lay(
    region(
      "panel",
      "outer",
      [
        region("column", "inner", [tile("t", "Leaf", { size: "chip" })], {
          padding: { top: 5, right: 7, bottom: 9, left: 11 },
        }),
      ],
      { title: "Outer", padding: 20 },
    ),
  );
  const outer = R(l, "outer");
  const inner = R(l, "inner");
  const t = T(l, "t").rect;
  assert.deepEqual(outer.rect, {
    x: 0,
    y: 0,
    width: outer.rect.width,
    height: outer.rect.height,
  });
  assert.deepEqual(outer.header, {
    x: 0,
    y: 0,
    width: outer.rect.width,
    height: K.HEADER_H,
  });
  assert.deepEqual([outer.content.x, outer.content.y], [20, K.HEADER_H + 20]);
  assert.deepEqual([inner.rect.x, inner.rect.y], [20, K.HEADER_H + 20]);
  assert.equal(inner.header, null, "no title, no header");
  assert.deepEqual([t.x, t.y], [inner.rect.x + 11, inner.rect.y + 5]);
  assert.equal(bottom(outer.rect), bottom(inner.rect) + 20);
  assert.equal(bottom(inner.rect), bottom(t) + 9);
  assert.equal(
    right(inner.rect),
    right(t) + 7,
    "chips keep their width; column hugs it",
  );
  // A header wider than the content widens the region.
  const wide = lay(
    region("panel", "p", [tile("x", "x", { size: "chip" })], {
      title: "A much longer header title",
    }),
  );
  assert.equal(
    R(wide, "p").rect.width,
    Math.ceil(tw("A much longer header title") * K.HEADER_TEXT_SCALE) +
      K.HEADER_CHROME_X,
  );
  noIssues(l);
  noIssues(wide);
});

// ── Tiles ────────────────────────────────────────────────────────────────────────────

test("tile sizes: chip, tile, card with member rows, bullet; inline and above badges", () => {
  const l = lay(
    region(
      "column",
      "c",
      [
        tile("chip", "Chip", { size: "chip", icon: "x", badges: ["new"] }),
        tile("tile", "Icon tile", {
          size: "tile",
          icon: "x",
          caption: "Short caption",
        }),
        tile("card", "Capability", {
          size: "card",
          members: [
            { id: "m1", label: "First member" },
            { id: "m2", label: "Second member" },
          ],
          caption: "Owner not set",
          badges: ["ingest", "store"],
          badgePlacement: "above",
        }),
        tile("bullet", "A bullet line", { size: "bullet", caption: "Detail" }),
      ],
      { align: "start" },
    ),
  );
  const chip = T(l, "chip");
  assert.equal(chip.rect.height, K.CHIP_H);
  assert.equal(
    chip.rect.width,
    K.CHIP_PAD_X * 2 +
      K.CHIP_ICON +
      K.CHIP_ICON_GAP +
      tw("Chip") +
      K.CHIP_ICON_GAP +
      tw("new") +
      16,
  );
  assert.ok(chip.badges[0].rect.x > right(chip.label));
  const t = T(l, "tile");
  assert.equal(t.rect.height, 12 * 2 + 32 + 8 + 20 + 4 + 16);
  assert.equal(
    t.rect.width,
    Math.max(96, Math.min(176, tw("Short caption") + 24)),
  );
  assert.ok(t.icon && t.caption);
  const card = T(l, "card");
  // The lens's box height: header 32 + 2 rows x 28 + padding 24 + the unowned line 24.
  assert.equal(card.rect.height, 32 + 2 * 28 + 24 + 24);
  assert.equal(
    card.rect.width,
    Math.ceil(Math.max(192, Math.min(288, tw("Second member") + 56)) / 8) * 8,
  );
  assert.deepEqual(
    card.members.map((r) => r.id),
    ["m1", "m2"],
  );
  assert.equal(card.members[0].rect.y, card.rect.y + 12 + 32);
  assert.equal(card.members[1].rect.y, card.members[0].rect.y + 28);
  assert.equal(
    card.outer.height - card.rect.height,
    2 * 24 + 8,
    "above-badge clearance",
  );
  assert.ok(card.badges.every((b) => bottom(b.rect) <= card.rect.y));
  const bullet = T(l, "bullet");
  assert.equal(bullet.rect.height, 20 + 16 + 4);
  assert.equal(bullet.label.x, bullet.rect.x + K.BULLET_INDENT);
  noIssues(l);
});

test("long text wraps by the shared estimate; card width snaps to 8", () => {
  const long = "Ingestion and transformation services for many sources";
  const l = lay(
    region(
      "column",
      "c",
      [
        tile("t", long, { size: "tile" }),
        tile("b", `${long} ${long} ${long}`, { size: "bullet" }),
      ],
      { align: "start" },
    ),
  );
  const t = T(l, "t");
  assert.ok(t.lines.length > 1);
  assert.ok(t.lines.every((line) => tw(line.text) <= K.TILE_MAX_W - 24));
  assert.equal(
    T(l, "b").lines.length,
    m.wrapText(`${long} ${long} ${long}`, 320).length,
  );
  noIssues(l);
});

// ── Connectors, hub, slots ───────────────────────────────────────────────────────────

test("chevron row: one glyph centred in every gap, gaps at least 28", () => {
  const l = lay(
    region(
      "row",
      "steps",
      [
        region("panel", "analyze", [tile("a", "Analyze", { size: "bullet" })], {
          title: "Analyze",
        }),
        region("panel", "answer", [tile("b", "Answer", { size: "bullet" })], {
          title: "Answer",
        }),
        region("panel", "act", [tile("c", "Act", { size: "bullet" })], {
          title: "Act",
        }),
      ],
      { connector: "chevron", gap: 8 },
    ),
  );
  assert.equal(l.connectors.length, 2);
  const gaps = R(l, "steps").gaps;
  assert.ok(gaps.every((g) => g.rect.width >= K.CHEVRON_GAP_MIN));
  l.connectors.forEach((c, i) => {
    assert.deepEqual(c.between, [gaps[i].after, gaps[i].before]);
    assert.equal(c.points.length, 6);
    const tip = Math.max(...c.points.map((p) => p.x));
    assert.ok(tip <= right(gaps[i].rect) && c.rect.x >= gaps[i].rect.x);
    assert.equal(
      c.points[2].y,
      gaps[i].rect.y + Math.floor(gaps[i].rect.height / 2),
    );
  });
  noIssues(l);
});

test("hub: the middle child sits on the region's centre line", () => {
  const l = lay(
    region("hub", "h", [
      region("stack", "left", [tile("l1", "Left one", { size: "card" })]),
      tile("hub", "MCP", { size: "tile" }),
      region("stack", "right", [
        tile("r1", "A much wider right card", { size: "card" }),
        tile("r2", "Two", { size: "card" }),
      ]),
    ]),
  );
  const h = R(l, "h").rect;
  const hub = T(l, "hub").rect;
  assert.ok(Math.abs(hub.x + hub.width / 2 - (h.x + h.width / 2)) <= 1);
  assert.equal(
    hub.y,
    Math.floor((h.height - hub.height) / 2),
    "centred vertically",
  );
  noIssues(l);
});

test("slots align across columns of an alignSlots row; unused slots take no space", () => {
  const col = (id, children) =>
    region("column", id, children, { title: id, padding: 16, gap: 16 });
  const l = lay(
    region(
      "row",
      "lanes",
      [
        col("one", [
          tile("a0", "A0", { size: "card", slot: 0, minHeight: 120 }),
          tile("a2", "A2", { size: "card", slot: 2 }),
        ]),
        col("two", [
          tile("b0", "B0", { size: "card", slot: 0 }),
          tile("b1", "B1", { size: "card", slot: 1 }),
          tile("b2", "B2", {
            size: "card",
            slot: 2,
            badges: ["p"],
            badgePlacement: "above",
          }),
        ]),
      ],
      { alignSlots: true },
    ),
  );
  assert.equal(T(l, "b0").rect.y, T(l, "a0").rect.y);
  assert.equal(T(l, "b0").rect.height, 120, "slot 0 takes the tallest height");
  assert.equal(
    T(l, "a2").outer.y,
    T(l, "b2").outer.y,
    "slot 2 starts together",
  );
  assert.ok(
    T(l, "a2").rect.y > bottom(T(l, "a0").rect) + 16,
    "a1 slot left empty",
  );
  noIssues(l);
});

test('alignSlots "global": global rows, unused rows kept, an unslotted child pushes only its column', () => {
  // DG-93 D3: the visual lens's documented slot rules (docs/layout-composition.md).
  const col = (id, children) =>
    region("column", id, children, { padding: 0, gap: 10 });
  const doc = (alignSlots) =>
    region(
      "row",
      "lanes",
      [
        col("a", [
          tile("a0", "A0", { size: "card", slot: 0, minHeight: 60 }),
          tile("a2", "A2", { size: "card", slot: 2, minHeight: 60 }),
        ]),
        col("b", [tile("b1", "B1", { size: "card", slot: 1, minHeight: 100 })]),
        col("c", [
          tile("u", "U", { size: "card", minHeight: 200 }),
          tile("c1", "C1", { size: "card", slot: 1 }),
        ]),
      ],
      { alignSlots, gap: 20 },
    );
  const g = lay(doc("global"));
  // Rows: slot 0 = 60 tall at 0, slot 1 = 100 tall at 70, slot 2 at 70 + 100 + 10 = 180.
  assert.equal(T(g, "a0").rect.y, 0);
  assert.equal(
    T(g, "b1").rect.y,
    70,
    "the unslotted child in c does not push b",
  );
  assert.equal(T(g, "a2").rect.y, 180, "row 1 stays reserved in column a");
  assert.equal(T(g, "u").rect.y, 0);
  assert.equal(
    T(g, "c1").rect.y,
    210,
    "the unslotted child pushes its own column",
  );
  assert.equal(T(g, "c1").rect.height, 100, "slot 1 takes its tallest height");
  noIssues(g);
  // Aligned rows (marketecture) are unchanged: one start per slot, unused rows not kept.
  const a = lay(doc(true));
  assert.equal(T(a, "b1").rect.y, 210);
  assert.equal(T(a, "a2").rect.y, 70);
});

// ── Arrows ───────────────────────────────────────────────────────────────────────────

test("arrows: straight between facing sides, single-bend otherwise, label anchors", () => {
  const doc = {
    root: region(
      "row",
      "r",
      [
        region("column", "left", [
          tile("a", "Alpha", { size: "card" }),
          tile("d", "Delta", { size: "card", minHeight: 160 }),
        ]),
        region("column", "right", [
          tile("b", "Beta", { size: "card" }),
          tile("c", "Gamma", { size: "card" }),
        ]),
      ],
      { gap: 40 },
    ),
    arrows: [
      { id: "ab", from: "a", to: "b", label: "reads" },
      { id: "bc", from: "b", to: "c" },
    ],
  };
  const l = m.layoutLaneGrid(doc);
  const ab = A(l, "ab");
  assert.equal(ab.kind, "straight");
  assert.deepEqual([ab.fromSide, ab.toSide], ["right", "left"]);
  assert.equal(ab.points.length, 2);
  assert.equal(ab.points[0].x, right(T(l, "a").rect));
  assert.equal(ab.points[1].x, T(l, "b").rect.x);
  assert.equal(ab.points[0].y, ab.points[1].y);
  // The label sits mid-segment, inside the gap, which grew to fit it (min(192, text) + 32).
  const gap = R(l, "r").gaps[0].rect;
  assert.equal(gap.width, Math.max(40, tw("reads") + 32));
  assert.equal(ab.label.x, Math.floor((ab.points[0].x + ab.points[1].x) / 2));
  assert.ok(ab.label.rect.x >= gap.x && right(ab.label.rect) <= right(gap));
  assert.equal(
    ab.label.maxWidth,
    T(l, "b").rect.x - right(T(l, "a").rect) - 12,
    "the run spans the gap and both column paddings",
  );
  const bc = A(l, "bc");
  assert.equal(bc.kind, "straight");
  assert.deepEqual([bc.fromSide, bc.toSide], ["bottom", "top"]);
  assert.equal(bc.points[0].x, bc.points[1].x);
  noIssues(l);
  // No shared span: a single bend, horizontal first, into the target's top.
  const elbowDoc = {
    root: region(
      "row",
      "r",
      [
        region("column", "left", [tile("a", "Alpha", { size: "card" })]),
        region("column", "right", [
          region("stack", "spacer", [], { minHeight: 120 }),
          tile("c", "Gamma", { size: "card" }),
        ]),
      ],
      { gap: 40 },
    ),
    arrows: [{ id: "ac", from: "a", to: "c", route: "auto", label: "x" }],
  };
  const e = m.layoutLaneGrid(elbowDoc);
  const ac = A(e, "ac");
  assert.equal(ac.kind, "elbow");
  assert.equal(ac.points.length, 3, "single bend");
  const [p0, p1, p2] = ac.points;
  assert.ok(p0.y === p1.y && p1.x === p2.x, "horizontal then vertical");
  assert.equal(p0.x, right(T(e, "a").rect));
  assert.equal(p2.y, T(e, "c").rect.y, "enters the target's top");
  assert.equal(ac.label.y, p0.y, "label on the horizontal run");
  noIssues(e);
});

test("arrows: ports spread on a shared side; region ends; unroutable arrows are listed", () => {
  const l = m.layoutLaneGrid({
    root: region(
      "row",
      "r",
      [
        region("panel", "p", [
          tile("a", "Alpha", { size: "card", minHeight: 200 }),
        ]),
        region(
          "stack",
          "s",
          [
            tile("b", "Beta", { size: "card" }),
            tile("c", "Gamma", { size: "card" }),
          ],
          { gap: 40 },
        ),
      ],
      { gap: 64 },
    ),
    arrows: [
      { id: "1", from: "a", to: "b" },
      { id: "2", from: "a", to: "c" },
      { id: "3", from: "p", to: "s" },
      { id: "x", from: "p", to: "a" },
      { id: "y", from: "a", to: "nope" },
    ],
  });
  const ys = ["1", "2"].map((id) => A(l, id).points[0].y);
  assert.notEqual(ys[0], ys[1]);
  assert.equal(A(l, "3").points[0].x, right(R(l, "p").rect));
  assert.deepEqual(l.unrouted, ["x", "y"]);
  assert.deepEqual(
    m.checkLaneGridGeometry(l).map((i) => i.code),
    ["unrouted-arrow", "unrouted-arrow"],
  );
});

test("channel arrows reserve rows under the headers and route through the gaps", () => {
  const col = (id, children) =>
    region("column", id, children, {
      title: id,
      headerHeight: 44,
      padding: 16,
      gap: 16,
    });
  const l = m.layoutLaneGrid({
    root: region(
      "row",
      "lanes",
      [
        col("one", [tile("a", "Source", { size: "card" })]),
        col("two", [tile("mid", "Middle", { size: "card" })]),
        col("three", [tile("b", "Target", { size: "card" })]),
      ],
      { gap: 64 },
    ),
    arrows: [
      { id: "skip", from: "a", to: "b", route: "channel", label: "load" },
    ],
  });
  const lanes = R(l, "lanes");
  assert.deepEqual(lanes.channels, [lanes.content.y + 44 + K.CHANNEL_INSET]);
  assert.equal(
    T(l, "a").rect.y,
    44 + 16 + K.CHANNEL_ROW_H,
    "content pushed down one row",
  );
  const skip = A(l, "skip");
  assert.equal(skip.kind, "channel");
  assert.equal(skip.points.length, 6);
  assert.equal(skip.points[2].y, lanes.channels[0]);
  assert.equal(skip.points[1].x, right(lanes.gaps[0].rect) - K.TRACK_INSET);
  assert.equal(skip.points[3].x, right(lanes.gaps[1].rect) - K.TRACK_INSET);
  assert.equal(skip.label.y, lanes.channels[0], "label on the channel run");
  noIssues(l);
});

test("refine 1: a channel row clears an untitled sibling's content", () => {
  // Review repro: [titled column, untitled stack, titled column], one channel from 1 to 3.
  const l = m.layoutLaneGrid({
    root: region("row", "lanes", [
      region("column", "one", [tile("a", "Source", { size: "card" })], {
        title: "One",
      }),
      region("stack", "mid", [tile("b1", "Between", { size: "chip" })]),
      region("column", "three", [tile("b", "Target", { size: "card" })], {
        title: "Three",
      }),
    ]),
    arrows: [{ id: "x", from: "a", to: "b", route: "channel", label: "skip" }],
  });
  const lanes = R(l, "lanes");
  const channel = lanes.channels[0];
  const b1 = T(l, "b1").rect;
  assert.ok(
    b1.y >= channel + K.LABEL_H / 2,
    `b1 starts at ${b1.y}, below the channel row at ${channel} and its label`,
  );
  // Every child's content starts on the same line below the shared header and the rows.
  const tops = ["one", "mid", "three"].map((id) => R(l, id).content.y);
  assert.equal(
    tops[1],
    K.HEADER_H + K.CHANNEL_ROW_H,
    "untitled content below the rows",
  );
  assert.equal(
    tops[0],
    K.HEADER_H + 12 + K.CHANNEL_ROW_H,
    "titled: header + padding + rows",
  );
  noIssues(l);
});

test("refine 1: a slot starts at the same y in every column", () => {
  const col = (id, children, extra = {}) =>
    region("column", id, children, {
      title: id,
      padding: 16,
      gap: 16,
      ...extra,
    });
  // Review repro: column A = a long caption, then slot 1; column B = slot 0, then slot 1.
  const l = lay(
    region(
      "row",
      "lanes",
      [
        col("A", [
          {
            item: "caption",
            id: "cap",
            text: "A long caption that wraps over two lines because it is longer than the wrap width of three hundred and sixty",
          },
          tile("a1", "A1", { size: "chip", slot: 1 }),
        ]),
        col("B", [
          tile("b0", "B0", { size: "chip", slot: 0 }),
          tile("b1", "B1", { size: "chip", slot: 1 }),
        ]),
      ],
      { alignSlots: true },
    ),
  );
  assert.equal(T(l, "a1").outer.y, T(l, "b1").outer.y, "slot 1 aligned");
  noIssues(l);
  // A wider pinned gap in one column moves the slot in every column.
  const pinned = lay(
    region(
      "row",
      "lanes",
      [
        col(
          "A",
          [
            tile("a0", "A0", { size: "chip", slot: 0 }),
            tile("a1", "A1", { size: "chip", slot: 1 }),
          ],
          { gaps: [80] },
        ),
        col("B", [
          tile("b0", "B0", { size: "chip", slot: 0 }),
          tile("b1", "B1", { size: "chip", slot: 1 }),
        ]),
      ],
      { alignSlots: true },
    ),
  );
  assert.equal(T(pinned, "a1").outer.y, T(pinned, "b1").outer.y, "pinned gap");
  assert.equal(T(pinned, "a1").outer.y - bottom(T(pinned, "a0").outer), 80);
  noIssues(pinned);
});

// ── Sheet ────────────────────────────────────────────────────────────────────────────

test("16:9 sheet: fill stretches the root to the aspect; letterbox centres it", () => {
  const body = region("stack", "s", [
    region("band", "top", [tile("a", "Alpha", { size: "card", weight: 1 })], {
      title: "Top",
    }),
    region("band", "mid", [
      tile("b", "Beta"),
      tile("c", "Gamma", { weight: 1 }),
    ]),
  ]);
  const filled = lay(body, { sheet: { aspect: 16 / 9 } });
  const sheet = filled.sheet;
  assert.ok(Math.abs(sheet.rect.width / sheet.rect.height - 16 / 9) < 0.01);
  assert.equal(sheet.width, 1920);
  assert.equal(sheet.height, 1080);
  assert.deepEqual([sheet.rect.x, sheet.rect.y], [-32, -32]);
  assert.equal(
    filled.bounds.width,
    sheet.rect.width - 64,
    "root filled to the sheet",
  );
  assert.equal(
    right(T(filled, "c").rect),
    right(R(filled, "mid").content),
    "weights grow",
  );
  assert.equal(sheet.offset.x, 32 * sheet.scale);
  assert.ok(Math.abs(sheet.rect.width * sheet.scale - 1920) < 1e-9);
  noIssues(filled);
  const boxed = lay(body, {
    sheet: { aspect: 16 / 9, fill: false, width: 1600 },
  });
  const natural = lay(body);
  assert.deepEqual(boxed.bounds, natural.bounds, "letterbox keeps the layout");
  assert.ok(boxed.sheet.rect.x < -32, "centred horizontally");
  assert.equal(boxed.sheet.height, 900);
  noIssues(boxed);
});

test("16:9 sheet: maxScale caps the upscale and centres the filled drawing", () => {
  const body = region("stack", "s", [
    region("band", "only", [tile("a", "Alpha")], { title: "Only" }),
  ]);
  const free = lay(body, { sheet: { aspect: 16 / 9 } });
  assert.ok(
    free.sheet.scale > 1.5,
    `a tiny slide upscales (${free.sheet.scale})`,
  );
  const capped = lay(body, { sheet: { aspect: 16 / 9, maxScale: 1.5 } });
  const sheet = capped.sheet;
  assert.ok(sheet.scale <= 1.5 + 1e-9, `capped at 1.5 (${sheet.scale})`);
  assert.equal(sheet.rect.width, 1280);
  assert.ok(Math.abs(sheet.rect.width / sheet.rect.height - 16 / 9) < 0.01);
  assert.deepEqual(
    capped.bounds,
    free.bounds,
    "the drawing is laid out as uncapped",
  );
  const left = capped.bounds.x - sheet.rect.x;
  const rightGap = right(sheet.rect) - right(capped.bounds);
  assert.ok(Math.abs(left - rightGap) <= 1, "centred horizontally");
  const top = capped.bounds.y - sheet.rect.y;
  const bottomGap = sheet.rect.y + sheet.rect.height - bottom(capped.bounds);
  assert.ok(Math.abs(top - bottomGap) <= 1, "centred vertically");
  noIssues(capped);
  // A drawing that already scales down is untouched by the cap.
  const wide = region(
    "row",
    "w",
    Array.from({ length: 14 }, (_, i) => tile(`t${i}`, `Tile number ${i}`)),
  );
  assert.deepEqual(
    lay(wide, { sheet: { aspect: 16 / 9, maxScale: 1.5 } }).sheet,
    lay(wide, { sheet: { aspect: 16 / 9 } }).sheet,
  );
});

// ── Overrides, determinism ───────────────────────────────────────────────────────────

test("reorder and weight overrides change only order and widths", () => {
  const doc = {
    root: region("stack", "s", [
      tile("wide", "A long banner that sets the width of everything", {
        size: "chip",
      }),
      region("row", "row", [
        tile("a", "Alpha", { size: "chip", weight: 1 }),
        tile("b", "Beta", { size: "chip", weight: 1 }),
        tile("c", "Gamma", { size: "chip" }),
      ]),
    ]),
  };
  const before = m.layoutLaneGrid(doc);
  const after = m.layoutLaneGrid(doc, {
    overrides: { order: { row: ["c", "a"] }, weights: { b: 3 } },
  });
  assert.deepEqual(
    after.tiles.filter((t) => t.parent === "row").map((t) => t.id),
    ["c", "a", "b"],
  );
  for (const id of ["a", "b", "c"]) {
    const x = T(before, id).rect;
    const y = T(after, id).rect;
    assert.deepEqual([x.y, x.height], [y.y, y.height], `${id} keeps its row`);
  }
  assert.equal(T(after, "c").rect.width, T(before, "c").rect.width);
  assert.ok(T(after, "b").rect.width > T(before, "b").rect.width);
  assert.deepEqual(after.bounds, before.bounds);
  assert.deepEqual(T(after, "wide"), T(before, "wide"));
  // Overrides never move a child between regions and leave the input untouched.
  const moved = m.applyLaneGridOverrides(doc, { order: { s: ["a"] } });
  assert.deepEqual(
    moved.root.children.map((c) => c.id),
    ["wide", "row"],
  );
  assert.equal(doc.root.children[1].children[0].id, "a");
  noIssues(after);
});

const showcase = () => ({
  root: region("stack", "slide", [
    region(
      "panel",
      "foundation",
      [
        region(
          "row",
          "access",
          [
            region(
              "column",
              "analyze",
              [
                tile("a1", "Dashboards", { size: "bullet" }),
                tile("a2", "Reports", { size: "bullet" }),
              ],
              { title: "Analyze", weight: 1 },
            ),
            region(
              "column",
              "answer",
              [tile("b1", "Assistants", { size: "bullet" })],
              {
                title: "Answer",
                weight: 1,
              },
            ),
            region(
              "column",
              "act",
              [tile("c1", "Automations", { size: "bullet" })],
              {
                title: "Act",
                weight: 1,
              },
            ),
          ],
          { connector: "chevron" },
        ),
        {
          item: "caption",
          id: "cap",
          text: "Trusted data, governed end to end.",
        },
      ],
      { title: "AI foundation" },
    ),
    region(
      "grid",
      "caps",
      [
        tile("g1", "Ingest", { icon: "i" }),
        tile("g2", "Transform", { icon: "i" }),
        tile("g3", "Catalog", { icon: "i" }),
        tile("g4", "Govern", { icon: "i", badges: ["new"] }),
      ],
      { columns: 4 },
    ),
    { item: "badge", id: "badge", label: "Beta" },
  ]),
  arrows: [{ id: "f", from: "foundation", to: "caps", label: "feeds" }],
  sheet: { aspect: 16 / 9 },
});

test("deterministic: the same document gives byte-identical output", () => {
  const a = JSON.stringify(m.layoutLaneGrid(showcase()));
  const b = JSON.stringify(m.layoutLaneGrid(structuredClone(showcase())));
  assert.equal(a, b);
  assert.ok(
    JSON.parse(a).regions.every((r) =>
      Object.values(r.rect).every(Number.isInteger),
    ),
  );
  noIssues(m.layoutLaneGrid(showcase()));
});

// ── Geometry check ───────────────────────────────────────────────────────────────────

test("checkLaneGridGeometry catches each kind of broken geometry", () => {
  const base = () =>
    m.layoutLaneGrid({
      root: region(
        "row",
        "r",
        [
          region("panel", "p", [tile("a", "Alpha", { size: "card" })], {
            title: "P",
          }),
          region(
            "panel",
            "q",
            [
              tile("b", "Beta", { size: "card" }),
              tile("c", "Gamma", { size: "card" }),
            ],
            { title: "Q" },
          ),
        ],
        { gap: 80 },
      ),
      arrows: [{ id: "ab", from: "a", to: "b", label: "flow" }],
      sheet: { aspect: 16 / 9 },
    });
  noIssues(base());
  const codes = (mutate) => {
    const l = base();
    mutate(l);
    return [...new Set(m.checkLaneGridGeometry(l).map((i) => i.code))].sort();
  };
  assert.ok(
    codes((l) => (T(l, "c").outer.y = T(l, "b").outer.y)).includes(
      "sibling-overlap",
    ),
  );
  assert.ok(codes((l) => (T(l, "a").outer.x -= 40)).includes("escapes-parent"));
  assert.ok(
    codes((l) =>
      T(l, "b").members.push({
        id: "z",
        label: "z",
        rect: { x: -5, y: 0, width: 1, height: 1 },
      }),
    ).includes("escapes-parent"),
  );
  assert.ok(
    codes((l) => {
      const label = A(l, "ab").label;
      label.rect = { ...T(l, "c").rect };
    }).includes("label-overlap"),
  );
  assert.ok(
    codes((l) => {
      const c = T(l, "c").rect;
      A(l, "ab").points = [
        { x: c.x - 10, y: c.y + 5 },
        { x: right(c) + 10, y: c.y + 5 },
      ];
    }).includes("arrow-crosses-tile"),
  );
  assert.ok(
    codes((l) => {
      l.arrows.push({ ...A(l, "ab"), id: "dup", label: null });
    }).includes("arrow-overlap"),
  );
  assert.ok(
    codes((l) => {
      A(l, "ab").label.rect = { ...R(l, "q").header };
    }).includes("header-collision"),
  );
  assert.ok(codes((l) => (T(l, "a").outer.y = -500)).includes("outside-sheet"));
  assert.ok(codes((l) => (l.tiles[1].id = "a")).includes("duplicate-id"));
});

// ── The family ───────────────────────────────────────────────────────────────────────

test("laneGridFamily: reorder-only, no direction axis, the default for marketecture", () => {
  const f = m.laneGridFamily;
  assert.equal(f.id, "lane-grid");
  assert.equal(f.manual, "reorder");
  assert.deepEqual(f.axes, { direction: false });
  // DG-93 D2b1: registered by default for marketecture when the kind switched on.
  assert.equal(m.hasOwnFamily("marketecture"), true);
  assert.equal(m.familyFor("marketecture"), f);
});

test("laneGridFamily.layout attaches positions, data.geometry and data.route to the scene", async () => {
  const node = (id, laneGrid, parentId) => ({
    id,
    type: "mk",
    position: { x: 0, y: 0 },
    data: { laneGrid },
    ...(parentId ? { parentId } : {}),
  });
  const scene = {
    nodes: [
      node("root", { item: "region", type: "row", gap: 40 }),
      node("p", { item: "region", type: "panel", title: "Panel" }, "root"),
      node("a", { item: "tile", label: "Alpha", size: "card" }, "p"),
      node("b", { item: "tile", label: "Beta", size: "card" }, "root"),
      { id: "other", position: { x: 5, y: 5 }, data: {} },
    ],
    edges: [
      {
        id: "e",
        source: "a",
        target: "b",
        data: { laneGrid: { label: "reads" } },
      },
    ],
  };
  const result = await m.layoutWithFamily(
    m.laneGridFamily,
    scene,
    { direction: "LR", collapse: [] },
    () => undefined,
  );
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  const layout = m.layoutLaneGridScene(scene);
  const p = R(layout, "p");
  const a = T(layout, "a");
  assert.deepEqual(byId.get("p").position, { x: p.rect.x, y: p.rect.y });
  assert.deepEqual(
    byId.get("a").position,
    { x: a.outer.x - p.rect.x, y: a.outer.y - p.rect.y },
    "relative to parent",
  );
  assert.equal(byId.get("a").width, a.outer.width);
  assert.deepEqual(byId.get("a").data.geometry, a);
  assert.deepEqual(
    byId.get("other"),
    scene.nodes[4],
    "non lane-grid nodes pass through",
  );
  const edge = result.edges.find((e) => e.id === "e");
  assert.deepEqual(edge.data.route, A(layout, "e"));
  assert.equal(edge.data.route.label.text, "reads");
  assert.equal(result.engine, "none");
  noIssues(layout);
});

test("refine 1: under a foreign parent, positions stay relative to that parent", async () => {
  const node = (id, laneGrid, parentId) => ({
    id,
    position: { x: 0, y: 0 },
    data: { laneGrid },
    ...(parentId ? { parentId } : {}),
  });
  const scene = {
    nodes: [
      { id: "outer", position: { x: 10, y: 20 }, data: {} },
      { id: "frame", position: { x: 100, y: 50 }, data: {}, parentId: "outer" },
      node("root", { item: "region", type: "row", gap: 40 }, "frame"),
      node("a", { item: "tile", label: "Alpha", size: "card" }, "root"),
      node("b", { item: "tile", label: "Beta", size: "card" }, "root"),
    ],
    edges: [{ id: "e", source: "a", target: "b" }],
  };
  const result = await m.laneGridFamily.layout(scene, new Map(), {
    direction: "LR",
    collapse: [],
  });
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  const absolute = (id) => {
    let x = 0;
    let y = 0;
    for (
      let n = byId.get(id);
      n;
      n = n.parentId ? byId.get(n.parentId) : undefined
    ) {
      x += n.position.x;
      y += n.position.y;
    }
    return { x, y };
  };
  const layout = m.layoutLaneGridScene(scene);
  assert.deepEqual(
    absolute("root"),
    { x: 0, y: 0 },
    "drawn where the geometry says",
  );
  for (const id of ["a", "b"])
    assert.deepEqual(
      absolute(id),
      { x: T(layout, id).outer.x, y: T(layout, id).outer.y },
      id,
    );
  assert.equal(
    byId.get("root").parentId,
    "frame",
    "the foreign parent is kept",
  );
  assert.deepEqual(
    byId.get("frame"),
    scene.nodes[1],
    "foreign nodes untouched",
  );
  // Routes are in the same absolute space as the drawn nodes.
  const route = result.edges[0].data.route;
  assert.equal(route.points[0].x, absolute("a").x + T(layout, "a").rect.width);
});

// ── Lens re-expression proof ─────────────────────────────────────────────────────────

/**
 * Hand-map a derived `VisualLens` to a lane-grid document, as D3 will: a root `stack` holding
 * the control-plane `band` (if any) above a `row` of lane `column`s; capability boxes become
 * cards with member rows; process pills become above-badges; the unowned line a caption; the
 * lens's port room a `minHeight`; skip-lane flows `channel` arrows (they reserve the channel
 * rows). `exact`: the lane gaps are pinned to the lens's corridor widths and only the channel
 * arrows are passed (D3 keeps today's lens router, fed by lane-grid rects). Otherwise every other
 * flow is an `auto` arrow and the engine's own label reservation sizes the gaps.
 */
function lensToLaneGrid(lens, { exact }) {
  const processComposition = lens.composition === "process";
  const controls = lens.boxes.filter(
    (b) => b.controlPlane && !processComposition,
  );
  const isData = (b) => !controls.includes(b);
  const dataLanes = lens.lanes.filter((lane) =>
    lens.boxes.some((b) => b.lane === lane.id && isData(b)),
  );
  const card = (box, data) => {
    const sole =
      !box.aside &&
      box.members.length === 1 &&
      box.members[0]?.title === box.title;
    const rows =
      box.summary || sole
        ? []
        : box.members.map((x) => ({ id: x.id, label: x.title }));
    const incident = lens.flows.filter(
      (f) => f.from === box.id || f.to === box.id,
    );
    const portRoom =
      data && incident.some((f) => f.label || f.process)
        ? 24 + (incident.length + 1) * 32
        : 0;
    const emptyRow =
      !box.summary && !sole && box.members.length === 0 ? 32 + 28 + 24 : 0;
    const minHeight = Math.max(portRoom, emptyRow);
    return {
      item: "tile",
      id: box.id,
      size: "card",
      label: box.title,
      members: rows,
      ...(box.owner === "unowned" ? { caption: "Outside boundary" } : {}),
      ...(box.processes?.length
        ? { badges: [...box.processes], badgePlacement: "above" }
        : {}),
      ...(data && box.slot !== undefined ? { slot: box.slot } : {}),
      ...(processComposition ? { minWidth: 168 } : {}),
      ...(minHeight ? { minHeight } : {}),
    };
  };
  const { tracks } = m.visualGutterTracks(lens);
  const flowById = new Map(lens.flows.map((f) => [f.id, f]));
  const gutter = (laneId) => {
    const ids = tracks.get(laneId) ?? [];
    return (
      Math.max(
        m.LANE_GAP,
        ...ids.map((id) =>
          m.flowGutter(flowById.get(id).label, flowById.get(id).process),
        ),
      ) +
      ids.length * 8
    );
  };
  const last = dataLanes.at(-1);
  const columns = dataLanes.map((lane) => ({
    item: "region",
    type: "column",
    id: lane.id,
    title: lane.title,
    headerHeight: 44,
    // Visual headings have their own measured typography, independent of marketecture.
    headerWidth: tw(lane.title) + 64,
    padding: 16,
    gap: 16,
    minWidth: tw(lane.title) + 64,
    children: lens.boxes
      .filter((b) => b.lane === lane.id && isData(b))
      .map((b, i) => ({ b, i }))
      .sort((x, y) => (x.b.slot ?? 0) - (y.b.slot ?? 0) || x.i - y.i)
      .map(({ b }) => card(b, true)),
  }));
  const lanesRow = {
    item: "region",
    type: "row",
    id: "@lanes",
    gap: m.LANE_GAP,
    alignSlots: true,
    ...(exact
      ? {
          gaps: dataLanes.slice(0, -1).map((lane) => gutter(lane.id)),
          padding: {
            right:
              last && (tracks.get(last.id)?.length ?? 0) > 0
                ? gutter(last.id)
                : 0,
          },
        }
      : {}),
    children: columns,
  };
  const titles = [
    ...new Set(
      controls
        .map((b) => lens.lanes.find((l) => l.id === b.lane)?.title)
        .filter(Boolean),
    ),
  ];
  const band = controls.length
    ? [
        {
          item: "region",
          type: "band",
          id: "@control-plane",
          title: titles.length === 1 ? titles[0] : "Control plane",
          headerHeight: 44,
          padding: 16,
          gap: m.LANE_GAP,
          align: "start",
          children: controls.map((b) => card(b, false)),
        },
      ]
    : [];
  const skip = new Set(m.skipLaneFlowIds(lens));
  const controlIds = new Set(controls.map((b) => b.id));
  return {
    root: {
      item: "region",
      type: "stack",
      id: "@lens",
      gap: controls.length ? m.controlPlaneGap(lens) : 0,
      children: [...band, lanesRow],
    },
    arrows: lens.flows
      .filter((f) => !controlIds.has(f.from) && !controlIds.has(f.to))
      .filter((f) => !exact || skip.has(f.id))
      .map((f) => ({
        id: f.id,
        from: f.from,
        to: f.to,
        ...(f.label || f.process
          ? { label: [f.process, f.label].filter(Boolean).join(": ") }
          : {}),
        route: skip.has(f.id) ? "channel" : "auto",
      })),
  };
}

/** Today's `VisualLayout` shape, rebuilt from lane-grid geometry: what D3's router would read. */
function visualLayoutFrom(layout, lens) {
  const band = R(layout, "@control-plane");
  const row = R(layout, "@lanes");
  const columns = layout.regions.filter((r) => r.parent === "@lanes");
  const laneOf = new Map(lens.lanes.map((l) => [l.id, l]));
  const tilesOf = (id) =>
    layout.tiles
      .filter((t) => t.parent === id)
      .sort((a, b) => a.index - b.index);
  const boxOf = new Map(lens.boxes.map((b) => [b.id, b]));
  const last = columns.at(-1);
  const trailing = last
    ? row.rect.x + row.rect.width - (last.rect.x + last.rect.width)
    : 0;
  const gutters = Object.fromEntries(
    columns.map((c, i) => [
      c.id,
      row.gaps[i]?.rect.width ?? (trailing || lensGutter(lens, c.id)),
    ]),
  );
  return {
    lanes: [
      ...(band
        ? [
            {
              lane: {
                id: "@control-plane",
                role: "vendor-cloud",
                title: band.title,
              },
              rect: band.rect,
            },
          ]
        : []),
      ...columns.map((c) => ({ lane: laneOf.get(c.id), rect: c.rect })),
    ],
    boxes: [
      ...columns.flatMap((c) => tilesOf(c.id)),
      ...(band ? tilesOf(band.id) : []),
    ].map((t) => ({ box: boxOf.get(t.id), rect: t.rect })),
    bounds: layout.bounds,
    dataTop: row.rect.y,
    gutters,
  };
}

/** The lens's corridor width after a lane (`laneGutters` in lens-routes.ts; D3 keeps it with the router). */
function lensGutter(lens, laneId) {
  const { tracks } = m.visualGutterTracks(lens);
  const ids = tracks.get(laneId) ?? [];
  const flows = new Map(lens.flows.map((f) => [f.id, f]));
  return (
    Math.max(
      m.LANE_GAP,
      ...ids.map((id) =>
        m.flowGutter(flows.get(id).label, flows.get(id).process),
      ),
    ) +
    ids.length * 8
  );
}

const corpus = layeredCorpus();
async function lensOf(path) {
  const text = await readFile(join(corpus, path), "utf8");
  const { ast } = m.checkText(text, m.ICON_NAMES);
  return m.resolveVisual(ast, {}).lens;
}

// The same proof on the pack's own corpus documents is a pack check
// (pack/<id>/checks/lane-grid.test.mjs); the core runs it on the base corpus's example.
const PROOF = ["examples/clickhouse-cloud-stack.yaml"];

for (const path of PROOF) {
  test(`lens re-expression: ${path} keeps the lens structure on lane-grid`, async (t) => {
    const lens = await lensOf(path);
    const today = m.layoutVisualLens(lens);
    assert.deepEqual(m.visualGeometryIssues(lens), [], "today's lens is clean");
    for (const exact of [true, false]) {
      const layout = m.layoutLaneGrid(lensToLaneGrid(lens, { exact }));
      // Same lanes in the same order (the control plane first when present).
      const lanes = layout.regions
        .filter((r) => r.parent === "@lanes")
        .map((r) => r.id);
      const todayData = today.lanes.filter(
        (l) => l.lane.id !== "@control-plane",
      );
      assert.deepEqual(
        lanes,
        todayData.map((l) => l.lane.id),
      );
      const band = R(layout, "@control-plane");
      const todayBand = today.lanes.find((l) => l.lane.id === "@control-plane");
      assert.equal(
        Boolean(band),
        Boolean(todayBand),
        "control-plane band present iff today",
      );
      if (band) assert.equal(band.title, todayBand.lane.title);
      // Same boxes per lane, in order, with the same member rows.
      for (const lane of [
        ...todayData.map((l) => l.lane.id),
        ...(band ? ["@control-plane"] : []),
      ]) {
        const todayBoxes = today.boxes
          .filter((b) =>
            lane === "@control-plane"
              ? b.box.controlPlane
              : b.box.lane === lane && !b.box.controlPlane,
          )
          .sort((a, b) =>
            lane === "@control-plane"
              ? a.rect.x - b.rect.x
              : a.rect.y - b.rect.y,
          )
          .map((b) => b.box.id);
        const mine = layout.tiles
          .filter((x) => x.parent === lane)
          .sort((a, b) => a.index - b.index)
          .map((x) => x.id);
        assert.deepEqual(mine, todayBoxes, `boxes of ${lane}`);
      }
      for (const { box } of today.boxes) {
        const sole =
          !box.aside &&
          box.members.length === 1 &&
          box.members[0]?.title === box.title;
        const rows = box.summary || sole ? [] : box.members.map((x) => x.id);
        assert.deepEqual(
          T(layout, box.id).members.map((x) => x.id),
          rows,
          `members of ${box.id}`,
        );
      }
      const issues = m.checkLaneGridGeometry(layout);
      const arrowIssue = (i) =>
        i.code.startsWith("arrow-") || i.code === "label-overlap";
      assert.deepEqual(
        issues
          .filter((i) => exact || !arrowIssue(i))
          .map((i) => `${i.code}: ${i.message}`),
        [],
        `zero lane-grid geometry issues (${exact ? "exact: boxes and channel arrows" : "generic: boxes"})`,
      );
      // Numbers: lanes and boxes against the lens layout (lane-layout.ts until DG-93 D3).
      const diffs = [];
      for (const { lane, rect } of today.lanes) {
        const mine = R(layout, lane.id).rect;
        for (const key of ["x", "y", "width", "height"])
          if (mine[key] !== rect[key])
            diffs.push(`${lane.id}.${key} ${rect[key]}→${mine[key]}`);
      }
      for (const { box, rect } of today.boxes) {
        const mine = T(layout, box.id).rect;
        for (const key of ["x", "y", "width", "height"])
          if (mine[key] !== rect[key])
            diffs.push(`${box.id}.${key} ${rect[key]}→${mine[key]}`);
      }
      const bounds = layout.bounds;
      if (exact) {
        assert.deepEqual(
          diffs,
          [],
          "exact mapping reproduces every lane and box rect",
        );
        assert.deepEqual(
          [bounds.width, bounds.height],
          [today.bounds.width, today.bounds.height],
        );
        // Today's lens router, fed the lane-grid rects, draws exactly today's graph.
        const fed = visualLayoutFrom(layout, lens);
        assert.deepEqual(
          fed,
          today,
          "VisualLayout rebuilt from lane-grid geometry",
        );
        assert.deepEqual(
          m.buildVisualGraph(lens, fed),
          m.buildVisualGraph(lens, today),
        );
      } else {
        const gaps = R(layout, "@lanes").gaps.map((g) => g.rect.width);
        const todayGaps = todayData
          .slice(0, -1)
          .map((l, i) => todayData[i + 1].rect.x - l.rect.x - l.rect.width);
        const arrowIssues = issues.filter(arrowIssue);
        t.diagnostic(
          `${path} generic: gaps today ${todayGaps.join(",")} -> lane-grid ${gaps.join(",")}; bounds ${today.bounds.width}x${today.bounds.height} -> ${bounds.width}x${bounds.height}; ${diffs.length} differing coordinates (${diffs.join("; ")}); lane-grid arrow issues ${arrowIssues.length} (${[...new Set(arrowIssues.map((i) => i.code))].join(", ")})`,
        );
        // Lane widths and box sizes never depend on the gaps: only positions move (and the lane
        // heights and band width that follow from them).
        const boxIds = new Set(today.boxes.map(({ box }) => box.id));
        const sizeChange = (d) => {
          const [, id, key] = d.match(/^(.*)\.(x|y|width|height) /);
          if (key === "x" || key === "y") return false;
          if (boxIds.has(id)) return true;
          return key === "width" && id !== "@control-plane";
        };
        assert.deepEqual(
          diffs.filter(sizeChange),
          [],
          "box sizes and lane widths equal",
        );
      }
    }
  });
}

test("whole-layer arrows attach to the shared heading gutter instead of the middle child", () => {
  const layers = ["upper", "lower"].map((id) =>
    region(
      "band",
      id,
      [
        tile(`${id}-a`, "One"),
        tile(`${id}-b`, "Two"),
        tile(`${id}-c`, "Three"),
      ],
      { title: id },
    ),
  );
  const layout = lay(region("stack", "root", layers), {
    arrows: [{ id: "enables", from: "lower", to: "upper", label: "Enables" }],
  });
  const route = A(layout, "enables");
  assert(
    route.label.rect.x >=
      R(layout, "lower").rect.x + K.HEADER_CHROME_X + K.PORT_INSET,
    "the label clears the leading story-marker strip",
  );
  assert.equal(route.points[0].y, R(layout, "lower").rect.y);
  assert.equal(route.points.at(-1).y, bottom(R(layout, "upper").rect));
  assert(route.points[0].x < T(layout, "lower-b").rect.x);
  noIssues(layout);
});

test("a connection to a frameless layer visibly spans every child", () => {
  const layout = lay(
    region("stack", "root", [
      region(
        "row",
        "operations",
        [tile("a", "Sell"), tile("b", "Fulfill"), tile("c", "Improve")],
        { title: "Operations" },
      ),
      region("band", "foundation", [tile("d", "Foundation")]),
    ]),
    {
      arrows: [
        {
          id: "enable",
          from: "foundation",
          to: "operations",
          label: "Enables",
        },
      ],
    },
  );
  const arrow = A(layout, "enable");
  const boundary = R(layout, "operations").rect;
  assert.equal(arrow.toScope[0].x, boundary.x);
  assert.equal(arrow.toScope.at(-1).x, right(boundary));
  assert(
    arrow.toScope[1].y > bottom(boundary),
    "scope is outside all child frames",
  );
  assert.equal(
    arrow.points.at(-1).y,
    arrow.toScope[1].y,
    "arrow meets whole-layer bracket",
  );
  assert(
    arrow.label.rect.y >= arrow.toScope[1].y,
    "label clears scope boundary",
  );
  noIssues(layout);
});
