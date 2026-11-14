// DG-121 B — the sheet intent, tile emphasis and span in the lane-grid engine (RS-09 sections
// 4.2, 4.3): a `16:9` sheet's slack goes into the bands and pillars instead of empty margins,
// authored weights, justify and sizes win, `hero`/`muted` set a tile's size, `span` takes
// several cells while neighbours keep aligned cells, the default intent comes from one constant
// (`LANE_GRID_DEFAULT_SHEET`, `16:9` since 121-C per the owner decision of 2026-10-10) that a
// caller can override, and a document without any of these fields and with the sheet held at
// `free` lays out exactly as before.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/lane-grid-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);

const region = (type, id, children = [], extra = {}) => ({
  item: "region",
  type,
  id,
  children,
  ...extra,
});
const tile = (id, label, extra = {}) => ({ item: "tile", id, label, ...extra });
const raw = (doc) => m.layoutLaneGrid(doc);
const planned = (doc, options) =>
  m.layoutLaneGrid(m.planLaneGrid(doc, options).document);
const R = (layout, id) => layout.regions.find((r) => r.id === id);
const T = (layout, id) => layout.tiles.find((t) => t.id === id);
const rules = (doc, id, options) =>
  (m.planLaneGrid(doc, options).trace[id] ?? []).map((e) => e.rule);
const entry = (doc, id, rule, options) =>
  m.planLaneGrid(doc, options).trace[id]?.find((e) => e.rule === rule);
const right = (r) => r.x + r.width;
const bottom = (r) => r.y + r.height;
const within = (actual, expected, tolerance) =>
  Math.abs(actual / expected - 1) <= tolerance;

/** A layer band over a row of three pillars of different lengths (no roles: the sheet alone). */
const slideDoc = (extra = {}, pillarExtra = [{}, {}, {}], rowExtra = {}) => ({
  root: region("stack", "slide", [
    region(
      "band",
      "experiences",
      [tile("web", "Web shop"), tile("app", "Mobile app"), tile("pos", "POS")],
      { title: "Experiences" },
    ),
    region(
      "row",
      "ops",
      [
        region(
          "column",
          "orders",
          [tile("o1", "Order capture"), tile("o2", "Fulfilment")],
          { title: "Orders", ...pillarExtra[0] },
        ),
        region(
          "column",
          "catalog",
          [tile("c1", "Products"), tile("c2", "Pricing"), tile("c3", "Search")],
          { title: "Catalog and pricing", ...pillarExtra[1] },
        ),
        region("column", "billing", [tile("b1", "Invoices")], {
          title: "Billing",
          ...pillarExtra[2],
        }),
      ],
      rowExtra,
    ),
    region(
      "band",
      "foundation",
      [tile("data", "Data platform"), tile("id", "Identity")],
      { title: "Foundation" },
    ),
  ]),
  ...extra,
});
const PILLARS = ["orders", "catalog", "billing"];
const widths = (layout) => PILLARS.map((id) => R(layout, id).rect.width);
const heights = (layout, ids) => ids.map((id) => R(layout, id).rect.height);

test("16:9: the sheet is 16:9 and the slack sits in the pillars, not a right margin", () => {
  const before = raw(slideDoc());
  const after = planned(slideDoc({ sheetIntent: "16:9" }));
  const row = R(after, "ops");
  console.log(
    `bounds ${before.bounds.width}x${before.bounds.height} -> ${after.bounds.width}x${after.bounds.height}; sheet ${after.sheet.rect.width}x${after.sheet.rect.height} (${(after.sheet.rect.width / after.sheet.rect.height).toFixed(4)}); pillar widths ${widths(before).join("/")} -> ${widths(after).join("/")}; row content ${R(before, "ops").content.width} -> ${row.content.width}`,
  );
  // The canvas (the sheet: drawing plus margin) is 16:9 within 2 %.
  assert.ok(
    within(after.sheet.rect.width / after.sheet.rect.height, 16 / 9, 0.02),
  );
  assert.equal(after.sheet.aspect, 16 / 9);
  // The drawing is narrower than 16:9, so the root grows in width.
  assert.ok(after.bounds.width > before.bounds.width);
  // The pillars took that width: the last pillar ends at the row's content edge.
  assert.equal(right(R(after, "billing").rect), right(row.content));
  // Today's Slide lens (a 16:9 fit, no slack) leaves that width empty right of the pillars.
  const today = raw({ ...slideDoc(), sheet: { aspect: 16 / 9 } });
  console.log(
    `today's 16:9 fit: pillar widths ${widths(today).join("/")}, empty right of the pillars ${right(R(today, "ops").content) - right(R(today, "billing").rect)} px`,
  );
  assert.equal(today.bounds.width, after.bounds.width);
  assert.deepEqual(widths(today), widths(before));
  // In proportion to their content: each pillar grows by the same factor (± rounding).
  const factor = widths(after).map((w, i) => w / widths(before)[i]);
  for (const f of factor)
    assert.ok(Math.abs(f - factor[0]) < 0.02, `${factor}`);
  // The bands span the full width (stretch), so nothing is left as a side margin.
  for (const id of ["experiences", "ops", "foundation"])
    assert.equal(R(after, id).rect.width, after.bounds.width);
  assert.match(
    entry(slideDoc({ sheetIntent: "16:9" }), "ops", "sheet.slack").detail,
    /leftover width on the 16:9 sheet goes to orders, catalog, billing/,
  );
});

test("16:9: a wide drawing gives its extra height to the bands and the pillar row", () => {
  const wide = (extra) => slideDoc(extra, [{}, {}, {}], {});
  const doc = wide({});
  doc.root.children[0].children = Array.from({ length: 12 }, (_, i) =>
    tile(`e${i}`, `Experience channel ${i + 1}`),
  );
  const before = raw(doc);
  const after = planned({ ...doc, sheetIntent: "16:9" });
  const ids = ["experiences", "ops", "foundation"];
  console.log(
    `wide bounds ${before.bounds.width}x${before.bounds.height} -> ${after.bounds.width}x${after.bounds.height}; band heights ${heights(before, ids).join("/")} -> ${heights(after, ids).join("/")}`,
  );
  assert.ok(
    within(after.sheet.rect.width / after.sheet.rect.height, 16 / 9, 0.02),
  );
  assert.equal(after.bounds.width, before.bounds.width);
  assert.ok(after.bounds.height > before.bounds.height);
  // No empty band under the last region: the foundation ends at the root's bottom.
  assert.equal(bottom(R(after, "foundation").rect), after.bounds.height);
  // Every region grew, in proportion to its content height.
  const factor = heights(after, ids).map((h, i) => h / heights(before, ids)[i]);
  for (const f of factor) {
    assert.ok(f > 1);
    assert.ok(Math.abs(f - factor[0]) < 0.03, `${factor}`);
  }
  assert.ok(
    rules({ ...doc, sheetIntent: "16:9" }, "slide").includes("sheet.slack"),
  );
});

test("4:3 fills a 4:3 sheet; free keeps the document as it is", () => {
  const four = planned(slideDoc({ sheetIntent: "4:3" }));
  assert.ok(
    within(four.sheet.rect.width / four.sheet.rect.height, 4 / 3, 0.02),
  );
  const free = slideDoc({ sheetIntent: "free" });
  assert.equal(m.planLaneGrid(free).document, free);
  assert.deepEqual(planned(free), raw(free));
});

test("authored weights, justify and weight 0 win over the sheet", () => {
  // Written weights 2:1:1: the row keeps them (traced kept), the sheet does not equalise.
  const weighted = slideDoc({ sheetIntent: "16:9" }, [
    { weight: 2 },
    { weight: 1 },
    { weight: 1 },
  ]);
  const w = widths(planned(weighted));
  assert.ok(Math.abs(w[0] - 2 * w[1]) <= 2, `${w}`);
  assert.ok(Math.abs(w[1] - w[2]) <= 1, `${w}`);
  assert.match(
    entry(weighted, "ops", "sheet.kept").detail,
    /its weights \(written or from a role\) share its width/,
  );
  // A written justify on the row: the pillars keep their intrinsic widths, centred.
  const centred = slideDoc({ sheetIntent: "16:9" }, undefined, {
    justify: "center",
  });
  const intrinsic = widths(raw(slideDoc()));
  assert.deepEqual(widths(planned(centred)), intrinsic);
  assert.ok(rules(centred, "ops").includes("sheet.kept"));
  // An aside with a written weight 0 keeps its width; its siblings take the slack.
  const aside = slideDoc({ sheetIntent: "16:9" }, [{}, {}, { weight: 0 }]);
  const a = planned(aside);
  assert.equal(R(a, "billing").rect.width, intrinsic[2]);
  assert.equal(right(R(a, "billing").rect), right(R(a, "ops").content));
  assert.match(
    entry(aside, "ops", "sheet.slack").detail,
    /billing keep weight 0/,
  );
  // A minWidth floor stays a floor: the pillar is never narrower than it.
  const floored = slideDoc({ sheetIntent: "16:9" }, [
    { minWidth: 500 },
    {},
    {},
  ]);
  assert.ok(R(planned(floored), "orders").rect.width >= 500);
});

test("roles and the sheet together: role weights keep equal pillars, layers keep equal cells", () => {
  const roles = slideDoc({ sheetIntent: "16:9" }, [
    { role: "pillar" },
    { role: "pillar" },
    { role: "pillar" },
  ]);
  roles.root.children[0].role = "layer";
  const layout = planned(roles);
  const w = widths(layout);
  console.log(`roles + 16:9 pillar widths ${w.join("/")}`);
  assert.ok(Math.max(...w) - Math.min(...w) <= 1);
  assert.equal(
    right(R(layout, "billing").rect),
    right(R(layout, "ops").content),
  );
  assert.ok(rules(roles, "ops").includes("sheet.kept"));
  assert.ok(
    within(layout.sheet.rect.width / layout.sheet.rect.height, 16 / 9, 0.02),
  );
});

test("the default sheet: one constant (16:9), overridable per call, `free` opts out", () => {
  // Owner decision 2026-10-10 (DG-121 C): every marketecture fills 16:9 unless it opts out.
  assert.equal(m.LANE_GRID_DEFAULT_SHEET, "16:9");
  const doc = slideDoc();
  // The default fills 16:9 and is traced as the default.
  const filled = planned(doc);
  assert.ok(
    within(filled.sheet.rect.width / filled.sheet.rect.height, 16 / 9, 0.02),
  );
  assert.equal(
    right(R(filled, "billing").rect),
    right(R(filled, "ops").content),
  );
  assert.match(
    entry(doc, "slide", "sheet.default").detail,
    /sheet 16:9, the default/,
  );
  // A caller can still pass `free` as the default (the module untouched): the same object back.
  const freeDefault = { defaultSheet: "free" };
  assert.equal(m.planLaneGrid(doc, freeDefault).document, doc);
  assert.ok(rules(doc, "slide", freeDefault).includes("sheet.default"));
  // An authored `free` opts out of the 16:9 default.
  const optOut = slideDoc({ sheetIntent: "free" });
  assert.equal(m.planLaneGrid(optOut).document, optOut);
  assert.deepEqual(planned(optOut), raw(optOut));
  assert.match(
    entry(optOut, "slide", "sheet.authored").detail,
    /sheet free, as written/,
  );
  assert.equal(m.LANE_GRID_DEFAULT_SHEET, "16:9", "the module is not mutated");
});

test("the scene path carries the root's sheetIntent and the default option", () => {
  const node = (id, laneGrid, parentId) => ({
    id,
    position: { x: 0, y: 0 },
    data: { laneGrid },
    ...(parentId ? { parentId } : {}),
  });
  const scene = (intent) => ({
    nodes: [
      node("slide", {
        item: "region",
        type: "stack",
        ...(intent ? { sheetIntent: intent } : {}),
      }),
      node("ops", { item: "region", type: "row" }, "slide"),
      node("p1", { item: "region", type: "column", title: "One" }, "ops"),
      node("p2", { item: "region", type: "column", title: "Two two" }, "ops"),
      node("t1", { item: "tile", label: "Alpha" }, "p1"),
      node("t2", { item: "tile", label: "Beta" }, "p2"),
    ],
    edges: [],
  });
  assert.equal(m.laneGridDocumentFromScene(scene("16:9")).sheetIntent, "16:9");
  assert.equal(
    "sheetIntent" in m.laneGridDocumentFromScene(scene("16:9")).root,
    false,
  );
  // The default (16:9) fits a scene whose root writes no intent; `free` as the option or as
  // the root's intent keeps the natural bounds.
  assert.equal(m.layoutLaneGridScene(scene()).sheet.aspect, 16 / 9);
  assert.equal(
    m.layoutLaneGridScene(scene(), undefined, { defaultSheet: "free" }).sheet,
    null,
  );
  assert.equal(m.layoutLaneGridScene(scene("free")).sheet, null);
});

test("emphasis: hero takes the card size, muted the bullet size, a written size wins", () => {
  const doc = {
    root: region("band", "b", [
      tile("h", "Checkout", { emphasis: "hero" }),
      tile("n", "Cart", { emphasis: "normal" }),
      tile("mu", "Wishlist", { emphasis: "muted" }),
      tile("w", "Reviews", { emphasis: "hero", size: "chip" }),
    ]),
  };
  const before = raw(doc);
  const layout = planned(doc);
  console.log(
    `emphasis widths hero ${T(before, "h").rect.width} -> ${T(layout, "h").rect.width}, muted ${T(before, "mu").rect.width}x${T(before, "mu").rect.height} -> ${T(layout, "mu").rect.width}x${T(layout, "mu").rect.height}`,
  );
  assert.equal(T(layout, "h").size, "card");
  assert.ok(T(layout, "h").rect.width >= m.LANE_GRID_METRICS.CARD_MIN_W);
  assert.ok(T(layout, "h").rect.width > T(before, "h").rect.width);
  assert.equal(T(layout, "n").size, "tile");
  assert.equal(T(layout, "mu").size, "bullet");
  assert.equal(T(layout, "w").size, "chip");
  const detail = entry(doc, "b", "size.emphasis").detail;
  assert.match(detail, /h \(hero → card\), mu \(muted → bullet\)/);
  assert.match(detail, /a written size wins on w \(hero, size chip\)/);
  // The flag stays on the tile for the renderer.
  assert.equal(m.planLaneGrid(doc).document.root.children[0].emphasis, "hero");
  // `normal` alone changes nothing at all.
  const normal = {
    root: region("band", "b", [tile("n", "Cart", { emphasis: "normal" })]),
  };
  assert.equal(
    m.planLaneGrid(normal, { defaultSheet: "free" }).document,
    normal,
  );
});

test("span in a grid: the tile takes two tracks and the gap between them", () => {
  const doc = {
    root: region(
      "grid",
      "g",
      [
        tile("a", "Wide", { span: 2 }),
        tile("b", "B"),
        tile("c", "C"),
        tile("d", "D"),
        tile("e", "E", { span: 3 }),
      ],
      { columns: 3 },
    ),
  };
  const layout = planned(doc);
  const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(
    (id) => T(layout, id).rect,
  );
  const gap = m.LANE_GRID_REGION_DEFAULTS.grid.gap;
  // Row 0: a spans tracks 0-1, b sits in track 2; row 1: c, d; row 2: e spans all three.
  assert.equal(a.y, b.y);
  assert.equal(a.width, c.width + gap + d.width);
  assert.equal(b.x, d.x + d.width + gap);
  assert.equal(c.x, a.x);
  assert.ok(c.y > a.y);
  assert.ok(e.y > c.y);
  assert.equal(e.width, right(b) - a.x);
  assert.ok(rules(doc, "g").includes("span.authored"));
});

test("span in a band: equal cells, and the spanning tile lines up with a band of single cells", () => {
  const doc = {
    root: region("stack", "s", [
      region(
        "band",
        "top",
        [
          tile("t1", "One"),
          tile("t2", "Two"),
          tile("t3", "Three"),
          tile("t4", "Four"),
        ],
        { role: "layer" },
      ),
      region("band", "bottom", [
        tile("w", "Wide platform", { span: 2 }),
        tile("x", "X"),
        tile("y", "Y"),
      ]),
      // A two-tile layer where one spans two cells: three cells, not `justify: between`.
      region("band", "pair", [tile("p", "P", { span: 2 }), tile("q", "Q")], {
        role: "layer",
      }),
    ]),
  };
  const layout = planned(doc);
  const t = (id) => T(layout, id).rect;
  console.log(
    `span band: top cells ${["t1", "t2", "t3", "t4"].map((id) => t(id).width).join("/")}, bottom ${["w", "x", "y"].map((id) => t(id).width).join("/")}`,
  );
  assert.ok(Math.abs(t("w").x - t("t1").x) <= 1);
  assert.ok(Math.abs(right(t("w")) - right(t("t2"))) <= 1);
  assert.ok(Math.abs(t("x").x - t("t3").x) <= 1);
  assert.ok(Math.abs(right(t("y")) - right(t("t4"))) <= 1);
  assert.match(entry(doc, "bottom", "cells.span").detail, /w \(2\)/);
  assert.ok(rules(doc, "pair").includes("cells.role"));
  assert.ok(!rules(doc, "pair").includes("justify.role"));
  assert.ok(Math.abs(t("p").width - (2 * t("q").width + 16)) <= 1);
  // A written justify leaves no cells to span: the span is traced as having no effect.
  const justified = {
    root: region("band", "b", [tile("w", "W", { span: 2 }), tile("x", "X")], {
      justify: "between",
    }),
  };
  assert.match(entry(justified, "b", "span.authored").detail, /no effect/);
});

test("sheet free, no emphasis or span: the same document object and the same layout", () => {
  const doc = slideDoc({ sheetIntent: "free" });
  const plan = m.planLaneGrid(doc);
  assert.equal(plan.document, doc);
  assert.deepEqual(m.layoutLaneGrid(plan.document), raw(doc));
  // An explicit span of 1 is one cell: the layout matches the document without it.
  const one = slideDoc({ sheetIntent: "free" });
  one.root.children[0].children[0].span = 1;
  assert.deepEqual(planned(one), raw(slideDoc({ sheetIntent: "free" })));
});
