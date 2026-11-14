// DG-95 E2 — the `erd` layout family: the 20-table fixture in every detail mode and both
// directions with zero geometry issues, per-end port assignment, the star arrangement, stress on
// 40 tables, determinism with a recorded time, readability at fit-to-screen, card measurement
// and "…" fitting, attachment, and the family object.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  erdScene,
  fortyTables,
  sixDimensionStar,
  twentyTables,
} from "./fixtures/erd-scenes.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// ssrLoadModule, not runnerImport: the family loads elkjs lazily (a dynamic import at layout
// time), which needs a module runner that stays open.
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/erd-layout-entry.ts"),
);
const K = m.ERD_METRICS;
const DETAILS = ["columns", "keys", "names"];
const DIRECTIONS = ["LR", "TB"];

const lay = (scene, options) => m.layoutErd(scene.nodes, scene.edges, options);
const issues = (erd, scene, severity) =>
  m
    .checkErdGeometry(erd, scene)
    .filter((i) => !severity || i.severity === severity)
    .map((i) => `${i.code} ${i.id}: ${i.message}`);
const entityData = (scene, id) => scene.nodes.find((n) => n.id === id).data;

/**
 * Refine 2 residuals, reported and NOT accepted: shared runs (`route-overlap`, an error) that the
 * nudge pass cannot yet separate on the 40-table fixture. Every other issue there must be zero,
 * and these counts may only go down (the layout is deterministic, so they are exact today).
 * Unchanged by refine 3.
 */
const KNOWN_OVERLAPS = {
  "stress columns": 4,
  "stress keys": 0,
  "stress names": 3,
  "LR columns": 0,
  "LR keys": 0,
  "LR names": 0,
  "TB columns": 1,
  "TB keys": 0,
  "TB names": 1,
};
/** The 40-table check: no issue but known shared runs; returns their count. */
const fortyCheck = (erd, key) => {
  const all = m.checkErdGeometry(erd, fortyTables);
  assert.deepEqual(
    all
      .filter((i) => i.code !== "route-overlap")
      .map((i) => `${i.code} ${i.id}: ${i.message}`),
    [],
    key,
  );
  const overlaps = all.filter((i) => i.code === "route-overlap").length;
  assert.ok(
    overlaps <= KNOWN_OVERLAPS[key],
    `${key}: ${overlaps} shared runs, known ${KNOWN_OVERLAPS[key]}`,
  );
  return overlaps;
};

// ── 20 tables: zero issues, every detail mode, both directions ──────────────────────

for (const direction of DIRECTIONS) {
  for (const detail of DETAILS) {
    test(`20 tables, layered ${direction}, ${detail}: zero geometry issues`, async () => {
      const { erd } = await lay(twentyTables, { direction, detail });
      assert.equal(erd.entities.length, 20);
      assert.equal(erd.relations.length, twentyTables.edges.length);
      assert.equal(erd.schemas.length, 3);
      assert.deepEqual(issues(erd, twentyTables), []);
    });
  }
}

// ── Port assignment per end, per detail mode ─────────────────────────────────────────

for (const detail of DETAILS) {
  test(`port assignment (${detail}): row middle when shown, header middle otherwise`, async () => {
    for (const direction of DIRECTIONS) {
      const { erd } = await lay(twentyTables, { direction, detail });
      const cards = new Map(erd.entities.map((e) => [e.id, e]));
      // Ends sharing one anchor on one side: spread in relation order, source before target.
      const groups = new Map();
      for (const edge of twentyTables.edges) {
        const route = erd.relations.find((r) => r.id === edge.id);
        for (const [end, entity, side, anchor] of [
          [0, edge.source, route.sourceSide, route.sourceAnchor],
          [1, edge.target, route.targetSide, route.targetAnchor],
        ]) {
          const key = m.anchorKey(entity, side, anchor);
          const group = groups.get(key) ?? { anchor, ends: [] };
          group.ends.push(`${edge.id}:${end}`);
          groups.set(key, group);
        }
      }
      const spread = new Map();
      for (const { anchor, ends } of groups.values()) {
        const offsets = m.anchorSpread(ends.length, anchor);
        assert.ok(
          offsets.every(
            (o) =>
              Math.abs(o) <=
              (anchor.kind === "row" ? K.rowHeight : K.headerHeight) / 2 - 2,
          ),
          "spread stays inside the anchor's band",
        );
        ends.forEach((e, k) => spread.set(e, offsets[k]));
      }
      let rows = 0;
      let headers = 0;
      for (const edge of twentyTables.edges) {
        const route = erd.relations.find((r) => r.id === edge.id);
        const ends = [
          [
            edge.source,
            edge.data.fromColumn,
            route.sourceAnchor,
            route.sourceSide,
            route.points[0],
          ],
          [
            edge.target,
            edge.data.toColumn,
            route.targetAnchor,
            route.targetSide,
            route.points.at(-1),
          ],
        ];
        for (const [
          index,
          [entity, column, anchor, side, point],
        ] of ends.entries()) {
          const offset = spread.get(`${edge.id}:${index}`);
          const card = cards.get(entity);
          const col = entityData(twentyTables, entity).columns.find(
            (c) => c.name === column,
          );
          const shown = col !== undefined && m.columnShown(col, detail);
          const x =
            side === "right" ? card.rect.x + card.rect.width : card.rect.x;
          assert.equal(
            point.x,
            x,
            `${edge.id}: ${entity} end on the ${side} border`,
          );
          if (shown) {
            assert.deepEqual(
              anchor,
              { kind: "row", column },
              `${edge.id}: row anchor`,
            );
            const row = card.rows.find((r) => r.column === column);
            assert.ok(row, `${edge.id}: row ${column} is drawn`);
            const middle = row.rect.y + K.rowHeight / 2;
            assert.equal(point.y, middle + offset, `${edge.id}: row middle`);
            rows += 1;
          } else {
            assert.deepEqual(
              anchor,
              { kind: "header" },
              `${edge.id}: header anchor`,
            );
            const middle = card.header.y + K.headerHeight / 2;
            assert.equal(point.y, middle + offset, `${edge.id}: header middle`);
            headers += 1;
          }
        }
      }
      // Every column-level end is a row anchor except in names detail.
      if (detail === "names") assert.equal(rows, 0);
      else
        assert.equal(
          headers,
          3,
          "the bare-entity ends: view → customers (1), order_items → syn_1 (2)",
        );
    }
  });
}

test("keys detail shows pk, fk and linked columns only, with a footer for the rest", async () => {
  const { erd } = await lay(twentyTables, { detail: "keys" });
  const orders = erd.entities.find((e) => e.id === "orders");
  assert.deepEqual(
    orders.rows.map((r) => r.column),
    ["id", "customer_id"],
  );
  assert.equal(orders.footer.text.text, "+ 4 more columns");
  // syn_1's columns are neither keys nor linked: no rows, every column hidden.
  const syn = erd.entities.find((e) => e.id === "syn_1");
  assert.deepEqual(syn.rows, []);
  const names = (await lay(twentyTables, { detail: "names" })).erd;
  assert.equal(
    names.entities.find((e) => e.id === "orders").footer.text.text,
    "6 columns",
  );
  assert.ok(names.entities.every((e) => e.rows.length === 0));
});

test("switching detail re-lays out: heights change, every relation stays attached", async () => {
  const heights = {};
  for (const detail of DETAILS) {
    const { erd } = await lay(twentyTables, { detail });
    heights[detail] = erd.entities.find((e) => e.id === "orders").rect.height;
    assert.equal(erd.relations.length, twentyTables.edges.length);
    assert.deepEqual(
      issues(erd, twentyTables).filter((i) =>
        /endpoint|anchor|missing/.test(i),
      ),
      [],
    );
  }
  assert.ok(
    heights.columns > heights.keys && heights.keys > heights.names,
    JSON.stringify(heights),
  );
  assert.equal(heights.names, K.accentHeight + K.headerHeight + K.footerHeight);
});

test("self relation: one side, a C loop with its label beside it", async () => {
  for (const detail of DETAILS) {
    const { erd } = await lay(twentyTables, { detail });
    const loop = erd.relations.find(
      (r) => r.id === "employees.manager_id->employees.id",
    );
    assert.equal(loop.sourceSide, loop.targetSide);
    assert.ok(loop.points.length >= 4);
    assert.ok(loop.label, "the loop keeps its label");
  }
});

test("two relations between one pair keep separate rows and labels", async () => {
  const { erd } = await lay(twentyTables, { detail: "columns" });
  const origin = erd.relations.find(
    (r) => r.id === "shipments.origin_store_id->stores.id",
  );
  const dest = erd.relations.find(
    (r) => r.id === "shipments.dest_store_id->stores.id",
  );
  assert.notEqual(origin.points[0].y, dest.points[0].y);
  assert.equal(origin.label.text, "origin");
  assert.equal(dest.label.text, "destination");
  assert.ok(!m.rectsOverlap(origin.label.box, dest.label.box));
});

// ── Star ─────────────────────────────────────────────────────────────────────────────

test("star: the centre card sits at the rings' centre, its neighbours on ring 1, no overlaps", async () => {
  for (const [label, options, expected] of [
    [
      "authored centre",
      { arrangement: "star", center: "fact_sales" },
      "fact_sales",
    ],
    ["most relations", { arrangement: "star" }, undefined],
  ]) {
    const { erd } = await lay(twentyTables, { ...options, detail: "keys" });
    const room = m.buildErdModel(twentyTables, { detail: "keys" }).loopRoom;
    const foot = (e) => ({
      x: e.rect.x + (e.rect.width + (room.get(e.id) ?? 0)) / 2,
      y: e.rect.y + e.rect.height / 2,
    });
    const degree = (id) =>
      twentyTables.edges.filter((e) => e.source === id || e.target === id)
        .length;
    const center = expected ?? erd.center;
    if (!expected) {
      const best = Math.max(...erd.entities.map((e) => degree(e.id)));
      assert.equal(degree(center), best, `${label}: highest degree`);
      assert.equal(
        center,
        "products",
        "products has five relations, orders four",
      );
    }
    assert.equal(erd.center, center, label);
    assert.deepEqual(erd.schemas, [], "star draws no schema frames");
    const c = foot(erd.entities.find((e) => e.id === center));
    const neighbours = new Set(
      twentyTables.edges
        .filter(
          (e) =>
            e.source !== e.target &&
            (e.source === center || e.target === center),
        )
        .map((e) => (e.source === center ? e.target : e.source)),
    );
    const distances = erd.entities
      .filter((e) => neighbours.has(e.id))
      .map((e) => Math.hypot(foot(e).x - c.x, foot(e).y - c.y));
    const ring1 = distances[0];
    for (const d of distances)
      assert.ok(
        Math.abs(d - ring1) <= 1.5,
        `${label}: ring 1 ${d} vs ${ring1}`,
      );
    for (const e of erd.entities) {
      if (e.id === center || neighbours.has(e.id)) continue;
      const d = Math.hypot(foot(e).x - c.x, foot(e).y - c.y);
      assert.ok(
        d >= 2 * ring1 - 1.5,
        `${label}: ${e.id} lies beyond ring 1 (${d} vs ${ring1})`,
      );
    }
    const errors = issues(erd, twentyTables, "error");
    assert.deepEqual(errors, [], label);
    console.log(
      `# star (${label}): centre ${center}, ${neighbours.size} on ring 1 at r = ${Math.round(ring1)} px, ` +
        `${m.checkErdGeometry(erd, twentyTables).length} issues`,
    );
  }
});

// ── Stress on 40 tables ──────────────────────────────────────────────────────────────

test("stress on 40 tables: zero overlaps, zero route-contract issues", async () => {
  assert.equal(
    fortyTables.nodes.filter((n) => n.type === "erd/entity").length,
    40,
  );
  for (const detail of DETAILS) {
    const t0 = performance.now();
    const { erd } = await lay(fortyTables, { arrangement: "stress", detail });
    const ms = Math.round(performance.now() - t0);
    const overlaps = fortyCheck(erd, `stress ${detail}`);
    console.log(
      `# stress 40 tables (${detail}): ${ms} ms, 0 issues but ${overlaps} route-overlap`,
    );
  }
});

// ── Determinism and time ─────────────────────────────────────────────────────────────

test("determinism: two runs are deep-equal; the 20-table layered time is recorded", async () => {
  for (const options of [
    { direction: "LR", detail: "columns" },
    { direction: "TB", detail: "keys" },
    { arrangement: "stress" },
    { arrangement: "star" },
  ]) {
    const a = await lay(twentyTables, options);
    const b = await lay(twentyTables, options);
    assert.deepEqual(a, b, JSON.stringify(options));
  }
  const times = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    await lay(twentyTables, { direction: "LR", detail: "columns" });
    times.push(performance.now() - t0);
  }
  times.sort((x, y) => x - y);
  console.log(
    `# 20-table layered LR columns: median ${Math.round(times[2])} ms (min ${Math.round(times[0])}, max ${Math.round(times[4])}) over 5 runs`,
  );
});

// ── Readability at fit-to-screen ─────────────────────────────────────────────────────

test("readability: footLength and endStub on screen at fit-to-screen into 1440×900", async () => {
  // React Flow fitView: zoom = min(w / (bw × (1 + 2p)), h / (bh × (1 + 2p))), p = 0.1, ≤ maxZoom 1.
  const fit = (size) =>
    Math.min(1, 1440 / (size.width * 1.2), 900 / (size.height * 1.2));
  for (const direction of DIRECTIONS) {
    for (const detail of DETAILS) {
      const { erd } = await lay(twentyTables, { direction, detail });
      const zoom = fit(erd.size);
      console.log(
        `# fit ${direction} ${detail}: size ${erd.size.width}×${erd.size.height}, zoom ${zoom.toFixed(3)}, ` +
          `footLength ${(K.footLength * zoom).toFixed(1)} px (drawn ${Math.min(Math.max(K.footLength * zoom, K.markMinScreen), K.endStub * zoom).toFixed(1)} px), endStub ${(K.endStub * zoom).toFixed(1)} px, ` +
          `row text ${(K.rowFontSize * zoom).toFixed(1)} px`,
      );
      assert.ok(zoom > 0 && zoom <= 1);
    }
  }
});

// ── Cards and fitting ────────────────────────────────────────────────────────────────

test("cards: width clamped, long text shortened with an ellipsis inside the card", async () => {
  const { erd } = await lay(twentyTables, { detail: "columns" });
  for (const e of erd.entities) {
    assert.ok(e.rect.width >= K.minWidth && e.rect.width <= K.maxWidth, e.id);
  }
  const payments = erd.entities.find((e) => e.id === "payments");
  const long = payments.rows.find((r) => r.column.startsWith("card_last"));
  assert.ok(long.name.text.endsWith("…"), long.name.text);
  assert.ok(long.pii, "pii glyph box");
  assert.ok(long.name.box.x + long.name.box.width <= long.pii.x);
  const inventory = erd.entities.find((e) => e.id === "inventory");
  const typed = inventory.rows.find((r) => r.column === "reorder_level");
  assert.ok(typed.type.text.endsWith("…"), typed.type.text);
  const crm = erd.schemas.find((s) => s.id === "crm");
  assert.ok(crm.title.box.width <= crm.rect.width - 24);
  const fact = erd.entities.find((e) => e.id === "fact_sales");
  assert.match(fact.subtitle.text, /9\.8M rows · fact/);
  const syn = erd.entities.find((e) => e.id === "syn_1");
  assert.deepEqual(
    syn.hints.map((h) => h.hint),
    ["synthetic-key"],
  );
  const fitted = m.fitText(
    m.estimateErdMeasure,
    "name",
    "a_very_long_column_name_indeed",
    60,
  );
  assert.ok(fitted.width <= 60 && fitted.text.endsWith("…"));
});

// ── Attachment and the family ────────────────────────────────────────────────────────

test("attachment: nodes get position, size and geometry; relations get the route", async () => {
  const { erd, nodes, edges } = await lay(twentyTables, { detail: "keys" });
  const schema = nodes.find((n) => n.id === "sales");
  assert.equal(schema.zIndex, -1);
  assert.deepEqual(schema.position, {
    x: schema.data.geometry.rect.x,
    y: schema.data.geometry.rect.y,
  });
  const orders = nodes.find((n) => n.id === "orders");
  assert.equal(orders.width, orders.data.geometry.rect.width);
  assert.equal(orders.data.order, 0);
  const edge = edges.find((e) => e.id === "orders.customer_id->customers.id");
  assert.deepEqual(
    edge.data.route.points,
    erd.relations.find((r) => r.id === edge.id).points,
  );
  assert.equal(edge.data.fromCardinality, "many");
});

test("family: id, manual none, direction axis; layout reads direction and the erd bag", async () => {
  assert.equal(m.erdFamily.id, "erd");
  assert.equal(m.erdFamily.manual, "none");
  assert.deepEqual(m.erdFamily.axes, { direction: true });
  const sizes = m.erdFamily.measure(twentyTables, () => undefined);
  assert.ok(sizes.size > 0, "measure records text widths");
  const result = await m.layoutWithFamily(
    m.erdFamily,
    twentyTables,
    {
      direction: "TB",
      noteAnchors: {},
      collapse: [],
      erd: { detail: "names" },
    },
    () => undefined,
  );
  assert.equal(result.engine, "elk");
  assert.equal(result.erd.direction, "TB");
  assert.equal(result.erd.detail, "names");
  assert.equal(result.erd.arrangement, "layered");
  assert.deepEqual(issues(result.erd, twentyTables), []);
});

// ── The check catches what it promises (deliberately broken layouts) ────────────────

test("checkErdGeometry reports each broken rule", async () => {
  const { erd } = await lay(twentyTables, {
    direction: "LR",
    detail: "columns",
  });
  const codes = (mutate) => {
    const copy = structuredClone(erd);
    mutate(copy);
    return new Set(m.checkErdGeometry(copy, twentyTables).map((i) => i.code));
  };
  const card = (l, id) => l.entities.find((e) => e.id === id);
  const rel = (l, id) => l.relations.find((r) => r.id === id);
  const simple = "orders.customer_id->customers.id";
  const cases = [
    [
      "card-overlap",
      (l) => (card(l, "suppliers").rect = { ...card(l, "inventory").rect }),
    ],
    [
      "card-outside-schema",
      (l) => {
        const c = card(l, "orders").rect;
        c.x = card(l, "fact_sales").rect.x;
        c.y = card(l, "fact_sales").rect.y;
      },
    ],
    ["schema-overlap", (l) => (l.schemas[1].rect = { ...l.schemas[0].rect })],
    [
      "anchor-mismatch",
      (l) => (rel(l, simple).sourceAnchor = { kind: "header" }),
    ],
    ["route-endpoint", (l) => (rel(l, simple).points[0].y += 1)],
    [
      "route-stub",
      (l) => {
        const r = rel(l, simple);
        r.points[1] = { x: r.points[0].x + 10, y: r.points[0].y };
      },
    ],
    [
      "route-not-orthogonal",
      (l) => {
        const r = rel(l, simple);
        r.points.splice(2, 0, { x: r.points[1].x + 5, y: r.points[1].y + 5 });
      },
    ],
    [
      "route-self",
      (l) => (rel(l, "employees.manager_id->employees.id").targetSide = "left"),
    ],
    [
      "route-crosses-card",
      (l) => {
        const c = card(l, "products").rect;
        const r = rel(l, simple);
        r.points = [
          r.points[0],
          { x: c.x - 10, y: r.points[0].y },
          { x: c.x - 10, y: c.y + 30 },
          { x: c.x + c.width + 10, y: c.y + 30 },
          ...r.points.slice(1),
        ];
      },
    ],
    [
      "label-overlaps-card",
      (l) => {
        const r = rel(l, "shipments.origin_store_id->stores.id");
        r.label.box = {
          ...r.label.box,
          x: card(l, "orders").rect.x + 4,
          y: card(l, "orders").rect.y + 4,
        };
      },
    ],
    [
      "label-overlap",
      (l) =>
        (rel(l, "shipments.origin_store_id->stores.id").label.box = {
          ...rel(l, "shipments.dest_store_id->stores.id").label.box,
        }),
    ],
    ["size", (l) => (l.size.width -= 50)],
    ["non-integer", (l) => (rel(l, simple).points[1].x += 0.5)],
    [
      "missing",
      (l) => (l.relations = l.relations.filter((r) => r.id !== simple)),
    ],
  ];
  /** Adds a vertical run through the middle of `box` to the simple relation's route. */
  const through = (l, box) => {
    const r = rel(l, simple);
    const x = Math.round(box.x + box.width / 2);
    const end = r.points.at(-1);
    r.points = [
      ...r.points.slice(0, -1),
      { x, y: box.y - 10 },
      { x, y: box.y + box.height + 10 },
      end,
    ];
  };
  cases.push(
    ["route-crosses-schema-header", (l) => through(l, l.schemas[0].header)],
    [
      "route-crosses-loop",
      (l) => through(l, loopArea(rel(l, "employees.manager_id->employees.id"))),
    ],
    [
      "route-crosses-label",
      (l) => through(l, rel(l, "shipments.dest_store_id->stores.id").label.box),
    ],
  );
  for (const [code, mutate] of cases) assert.ok(codes(mutate).has(code), code);
  assert.equal(codes(() => {}).size, 0, "the untouched layout is clean");
});

// ── Refine 1: regressions found in review (failing first) ───────────────────────────

/** A hub with a labelled self relation and `n` neighbours that point at it. */
const hub = (n) =>
  erdScene({
    entities: [
      {
        id: "hub",
        columns: [
          ["id", "int", "p"],
          ["parent_id", "int", "fn"],
          ["name", "text"],
        ],
      },
      ...Array.from({ length: n }, (_, i) => ({
        id: `n${i}`,
        columns: [
          ["id", "int", "p"],
          ["hub_id", "int", "f"],
        ],
      })),
    ],
    relations: [
      {
        from: "hub.parent_id",
        to: "hub.id",
        card: ["zero-many", "zero-one"],
        label: "parent of",
      },
      ...Array.from({ length: n }, (_, i) => ({
        from: `n${i}.hub_id`,
        to: "hub.id",
      })),
    ],
  });

test("refine 1.1: star places a card with self loops by its footprint", async () => {
  for (const n of [3, 6]) {
    const scene = hub(n);
    for (const detail of DETAILS) {
      const { erd } = await lay(scene, { arrangement: "star", detail });
      assert.equal(erd.center, "hub");
      assert.deepEqual(issues(erd, scene, "error"), [], `${n} ${detail}`);
      const area = loopArea(erd.relations.find((r) => r.source === r.target));
      for (const e of erd.entities)
        if (e.id !== "hub")
          assert.ok(
            !m.rectsOverlap(area, e.rect, m.SPREAD_GAP),
            `${n} ${detail}: the hub's loop keeps clear of ${e.id}`,
          );
    }
  }
});

/** The rect a self loop and its label take. */
const loopArea = (loop) => {
  const xs = loop.points.map((p) => p.x);
  const ys = loop.points.map((p) => p.y);
  const b = loop.label.box;
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys, b.y);
  return {
    x: x0,
    y: y0,
    width: Math.max(...xs, b.x + b.width) - x0,
    height: Math.max(...ys, b.y + b.height) - y0,
  };
};

test("refine 1.2: no end run passes through a self loop or its label", async () => {
  for (const direction of DIRECTIONS) {
    for (const detail of DETAILS) {
      const { erd } = await lay(twentyTables, { direction, detail });
      const loop = erd.relations.find(
        (r) => r.id === "employees.manager_id->employees.id",
      );
      const area = loopArea(loop);
      for (const r of erd.relations) {
        if (r.id === loop.id) continue;
        for (let i = 1; i < r.points.length; i++)
          assert.ok(
            !m.segmentEntersRect(r.points[i - 1], r.points[i], area),
            `${direction} ${detail}: ${r.id} crosses the employees loop`,
          );
      }
      const codes = m
        .checkErdGeometry(erd, twentyTables)
        .filter((i) =>
          ["route-crosses-loop", "route-crosses-label"].includes(i.code),
        );
      assert.deepEqual(codes, [], `${direction} ${detail}`);
    }
  }
});

test("refine 1.3: no route crosses a schema frame's header strip", async () => {
  for (const detail of DETAILS) {
    for (const [scene, options] of [
      [twentyTables, { direction: "LR", detail }],
      [twentyTables, { direction: "TB", detail }],
      [fortyTables, { direction: "LR", detail }],
      [fortyTables, { direction: "TB", detail }],
      [fortyTables, { arrangement: "stress", detail }],
    ]) {
      const { erd } = await lay(scene, options);
      for (const r of erd.relations)
        for (let i = 1; i < r.points.length; i++)
          for (const s of erd.schemas)
            assert.ok(
              !m.segmentEntersRect(r.points[i - 1], r.points[i], s.header),
              `${JSON.stringify(options)}: ${r.id} crosses the header of ${s.id}`,
            );
      const codes = m
        .checkErdGeometry(erd, scene)
        .filter((i) => i.code === "route-crosses-schema-header");
      assert.deepEqual(codes, [], JSON.stringify(options));
    }
  }
});

test("refine 1.4: stress and star routes never cross a card", async () => {
  for (const detail of DETAILS)
    fortyCheck(
      (await lay(fortyTables, { arrangement: "stress", detail })).erd,
      `stress ${detail}`,
    );
  const cases = [
    ...DETAILS.map((detail) => [
      twentyTables,
      { arrangement: "stress", detail },
    ]),
    [twentyTables, { arrangement: "star", detail: "keys" }],
    [
      twentyTables,
      { arrangement: "star", center: "fact_sales", detail: "keys" },
    ],
    [twentyTables, { arrangement: "star", detail: "columns" }],
  ];
  for (const [scene, options] of cases) {
    const all = m.checkErdGeometry((await lay(scene, options)).erd, scene);
    assert.ok(
      all.every((i) => i.severity === "error"),
      "no warnings remain",
    );
    assert.deepEqual(
      all.map((i) => `${i.code} ${i.id}: ${i.message}`),
      [],
      JSON.stringify(options),
    );
  }
});

test("refine 1.5: a nullable type keeps its trailing ? when shortened", () => {
  const card = m.buildCard(
    "t",
    {
      title: "t",
      entityType: "table",
      columns: [
        {
          name: "a_rather_long_column_name",
          type: "character varying(4000)",
          nullable: true,
        },
        { name: "short", type: "int", nullable: true },
      ],
      order: 0,
    },
    "columns",
    undefined,
    m.estimateErdMeasure,
  );
  const [long, short] = card.geometry.rows;
  assert.ok(long.type.text.endsWith("…?"), long.type.text);
  assert.ok(
    m.estimateErdMeasure("type", long.type.text) <= long.type.box.width,
    "fits its box",
  );
  assert.equal(short.type.text, "int?");
});

// ── Refine 2 (failing first) ─────────────────────────────────────────────────────────

/** A card with `n` labelled self relations, all on its header, plus one neighbour. */
const loops = (n) =>
  erdScene({
    entities: [
      {
        id: "tree",
        columns: [
          ["id", "int", "p"],
          ...Array.from({ length: n }, (_, i) => [`up_${i}`, "int", "fn"]),
        ],
      },
      {
        id: "leaf",
        columns: [
          ["id", "int", "p"],
          ["tree_id", "int", "f"],
        ],
      },
    ],
    relations: [
      ...Array.from({ length: n }, (_, i) => ({
        from: "tree",
        to: "tree",
        id: `loop${i}`,
        card: ["zero-many", "zero-one"],
        label: `loop ${i}`,
      })),
      { from: "leaf.tree_id", to: "tree.id" },
    ],
  });

test("refine 2.1: sibling self loops keep their labels beside their own loops", async () => {
  for (const n of [2, 3]) {
    const scene = loops(n);
    for (const detail of DETAILS) {
      for (const options of [
        { direction: "LR", detail },
        { direction: "TB", detail },
        { arrangement: "stress", detail },
        { arrangement: "star", detail },
      ]) {
        const { erd } = await lay(scene, options);
        const what = `${n} loops ${JSON.stringify(options)}`;
        assert.deepEqual(issues(erd, scene), [], what);
        const own = erd.relations.filter((r) => r.id.startsWith("loop"));
        const outer = Math.max(...own.flatMap((r) => r.points.map((p) => p.x)));
        for (const r of own) {
          const xs = r.points.map((p) => p.x);
          const ys = r.points.map((p) => p.y);
          const box = r.label.box;
          // In the label column just right of the outermost loop …
          assert.ok(
            box.x > outer && box.x - outer <= 12,
            `${what}: ${r.id} label column`,
          );
          // … level with its own loop.
          const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
          assert.ok(
            Math.abs(box.y + box.height / 2 - mid) <= 20,
            `${what}: ${r.id} label at ${box.y} beside its loop at ${mid} (x ${Math.max(...xs)})`,
          );
        }
      }
    }
  }
});

test("refine 2.2: relations sharing an anchor are spread, never drawn on top of each other", async () => {
  for (const direction of DIRECTIONS) {
    for (const detail of DETAILS) {
      const { erd } = await lay(twentyTables, { direction, detail });
      const origin = erd.relations.find(
        (r) => r.id === "shipments.origin_store_id->stores.id",
      );
      const dest = erd.relations.find(
        (r) => r.id === "shipments.dest_store_id->stores.id",
      );
      assert.notDeepEqual(
        origin.points[0],
        dest.points[0],
        `${direction} ${detail}: source ends`,
      );
      assert.notDeepEqual(
        origin.points.at(-1),
        dest.points.at(-1),
        `${direction} ${detail}: target ends`,
      );
      const codes = m
        .checkErdGeometry(erd, twentyTables)
        .filter(
          (i) => i.code === "route-overlap" || i.code === "route-endpoint",
        );
      assert.deepEqual(codes, [], `${direction} ${detail}`);
    }
  }
});

test("refine 2.3: the 40-table fixture, layered, all six modes, full check", async () => {
  const counts = {};
  for (const direction of DIRECTIONS)
    for (const detail of DETAILS) {
      const { erd } = await lay(fortyTables, { direction, detail });
      counts[`${direction} ${detail}`] = fortyCheck(
        erd,
        `${direction} ${detail}`,
      );
    }
  console.log(
    `# 40 tables layered, route-overlap per mode (all else 0): ${JSON.stringify(counts)}`,
  );
});

test("refine 2.4: a short route's label stays out of the end zones", async () => {
  const scene = erdScene({
    entities: [
      {
        id: "a",
        columns: [
          ["id", "int", "p"],
          ["b_id", "int", "f"],
        ],
      },
      { id: "b", columns: [["id", "int", "p"]] },
    ],
    relations: [{ from: "a.b_id", to: "b.id", label: "belongs to" }],
  });
  const zones = (r) =>
    [
      [r.points[0], r.sourceSide],
      [r.points.at(-1), r.targetSide],
    ].map(([p, side]) => ({
      x: side === "right" ? p.x : p.x - K.endStub,
      y: p.y - K.endZoneHalf,
      width: K.endStub,
      height: 2 * K.endZoneHalf,
    }));
  for (const detail of DETAILS)
    for (const options of [
      { direction: "LR", detail },
      { direction: "TB", detail },
      { arrangement: "stress", detail },
      { arrangement: "star", detail },
    ]) {
      const { erd } = await lay(scene, options);
      const r = erd.relations[0];
      assert.ok(r.label, "the label is placed");
      for (const z of zones(r))
        assert.ok(
          !m.rectsOverlap(r.label.box, z),
          `${JSON.stringify(options)}: label in an end zone`,
        );
      assert.deepEqual(issues(erd, scene), [], JSON.stringify(options));
    }
});

test("refine 2: the check reports overlaps, labels on routes and labels in end zones", async () => {
  const { erd } = await lay(twentyTables, {
    direction: "LR",
    detail: "columns",
  });
  const codes = (mutate) => {
    const copy = structuredClone(erd);
    mutate(copy);
    return new Set(m.checkErdGeometry(copy, twentyTables).map((i) => i.code));
  };
  const rel = (l, id) => l.relations.find((r) => r.id === id);
  const a = "orders.customer_id->customers.id";
  const b = "payments.order_id->orders.id";
  assert.ok(
    codes((l) => (rel(l, b).points = structuredClone(rel(l, a).points))).has(
      "route-overlap",
    ),
  );
  assert.ok(
    codes((l) => {
      // A vertical run through the pill around the label, but not through its text.
      const box = rel(l, "shipments.dest_store_id->stores.id").label.box;
      const r = rel(l, a);
      const end = r.points.at(-1);
      r.points = [
        ...r.points.slice(0, -1),
        { x: box.x - 1, y: box.y - 20 },
        { x: box.x - 1, y: box.y + box.height + 20 },
        end,
      ];
    }).has("label-overlaps-route"),
  );
  assert.ok(
    codes((l) => {
      const r = rel(l, "shipments.dest_store_id->stores.id");
      const p = rel(l, a).points[0];
      r.label.box = { ...r.label.box, x: p.x + 4, y: p.y - 4 };
    }).has("label-in-end-zone"),
  );
});

// ── Refine 3 (failing first) ─────────────────────────────────────────────────────────

const pt = (x, y) => ({ x, y });
const rect = (x, y, width, height) => ({ x, y, width, height });
/** A route for `separateRuns`: source on the right, target on the left. */
const run = (id, points) => ({
  id,
  source: `${id}.from`,
  target: `${id}.to`,
  self: false,
  points,
  sourceSide: "right",
  targetSide: "left",
});
/** Pairs of segments of different routes that run along each other for more than a stub. */
const sharedRuns = (routes) => {
  const segs = routes.flatMap((r) =>
    r.points.slice(1).map((b, i) => ({ id: r.id, a: r.points[i], b })),
  );
  const out = [];
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const [s, t] = [segs[i], segs[j]];
      if (s.id === t.id) continue;
      const shared = m.collinearOverlap(s.a, s.b, t.a, t.b);
      if (shared > K.endStub) out.push(`${s.id}/${t.id} ${shared}`);
    }
  return out;
};
/** A shares its vertical run (x 100) with B; nudging A must find another track. */
const sharedVertical = () => [
  run("A", [pt(0, 100), pt(100, 100), pt(100, 300), pt(300, 300)]),
  run("B", [pt(-50, 50), pt(100, 50), pt(100, 350), pt(250, 350)]),
];

test("refine 3.1: a label stays on its own route when the nudge pass moves the route", async () => {
  // A (labelled) shares its vertical run with B above its label. Two self loops of a far-away
  // card stand on the tracks 10–30 px either side, so the nudge moves A's run 40 px: before
  // refine 3 the label stayed behind, 10 px or more off the line.
  const scene = erdScene({
    entities: ["s1", "t1", "s2", "t2", "u"].map((id) => ({
      id,
      columns: [["id", "int", "p"]],
    })),
    relations: [
      { from: "s1", to: "t1", id: "A", label: "on A" },
      { from: "s2", to: "t2", id: "B" },
      { from: "u", to: "u", id: "wallR" },
      { from: "u", to: "u", id: "wallL" },
    ],
  });
  const model = m.buildErdModel(scene, { detail: "names" });
  const W = model.cardById.get("s1").width;
  const pill = model.relations.find((r) => r.id === "A").label;
  const side = (points, label) => ({
    points,
    sourceSide: "right",
    targetSide: "left",
    ...(label ? { label } : {}),
  });
  const loop = (x0, x1) => ({
    points: [pt(x0, 120), pt(x1, 120), pt(x1, 140), pt(x0, 140)],
    sourceSide: "right",
    targetSide: "right",
  });
  const place = {
    at: new Map([
      ["s1", pt(-W, 80)],
      ["t1", pt(300, 280)],
      ["s2", pt(-50 - W, -80)],
      ["t2", pt(250, 160)],
      ["u", pt(1000, 1000)],
    ]),
    frames: new Map(),
    routes: new Map([
      [
        "A",
        side(
          [pt(0, 100), pt(100, 100), pt(100, 300), pt(300, 300)],
          pt(
            100 - Math.round(pill.width / 2),
            200 - Math.round(pill.height / 2),
          ),
        ),
      ],
      ["B", side([pt(-50, -60), pt(100, -60), pt(100, 180), pt(250, 180)])],
      ["wallR", loop(104, 136)],
      ["wallL", loop(64, 96)],
    ]),
  };
  m.finishRoutes(model, place);
  const a = place.routes.get("A");
  assert.notEqual(a.points[1].x, 100, "the shared run moved");
  const box = { ...a.label, width: pill.width, height: pill.height };
  assert.ok(
    m.nearRoute(a.points, box),
    `label ${JSON.stringify(box)} is within ${m.LABEL_REACH} px of ${JSON.stringify(a.points)}`,
  );
});

test("refine 3.2: a nudge never makes a neighbouring segment run along another route", () => {
  // Cards block the tracks 10–30 px either side of A's run; the first free one (+40) would
  // lengthen A's first segment along C's for 39 px.
  const routes = [
    ...sharedVertical(),
    run("C", [pt(101, 100), pt(200, 100), pt(200, 400), pt(400, 400)]),
  ];
  m.separateRuns(routes, {
    cards: [
      { id: "w1", rect: rect(104, 150, 32, 50) },
      { id: "w2", rect: rect(64, 150, 32, 50) },
    ],
    frames: [],
    loops: [],
    labels: [],
  });
  assert.deepEqual(sharedRuns(routes), []);
});

test("refine 3.2b: a clean track wins over a nearer one where an inner neighbour runs along another route", () => {
  // Cards block +10…+40 and −10…−30. −40 would lengthen A's inner horizontal along C's stub
  // for 39 px; +50 is clean.
  const routes = [
    run("A", [
      pt(0, 100),
      pt(100, 100),
      pt(100, 300),
      pt(200, 300),
      pt(200, 400),
      pt(400, 400),
    ]),
    run("B", [pt(-50, 50), pt(100, 50), pt(100, 350), pt(250, 350)]),
    run("C", [pt(58, 300), pt(99, 300), pt(99, 500), pt(300, 500)]),
  ];
  m.separateRuns(routes, {
    cards: [
      { id: "w1", rect: rect(104, 150, 40, 50) },
      { id: "w2", rect: rect(64, 150, 32, 50) },
    ],
    frames: [],
    loops: [],
    labels: [],
  });
  assert.equal(routes[0].points[1].x, 150);
  assert.deepEqual(sharedRuns(routes), []);
});

test("refine 3.3: a nudge never pushes a line through another relation's label", () => {
  const routes = sharedVertical();
  const label = rect(104, 180, 20, 20);
  m.separateRuns(routes, {
    cards: [],
    frames: [],
    loops: [],
    labels: [{ id: "L", rect: label }],
  });
  assert.deepEqual(sharedRuns(routes), []);
  for (const r of routes)
    for (let i = 1; i < r.points.length; i++)
      assert.ok(
        !m.segmentEntersRect(r.points[i - 1], r.points[i], label),
        `${r.id} segment ${i} enters the label of L`,
      );
});

test("refine 3.4: the nudge prefers a track where the route's own label can stay", () => {
  // A's label sits on its run below where B shares it. +10 would carry it onto L's label; −10
  // keeps it clear.
  const routes = [
    sharedVertical()[0],
    run("B", [pt(-50, 50), pt(100, 50), pt(100, 180), pt(250, 180)]),
  ];
  const own = rect(70, 190, 60, 20);
  const other = rect(132, 190, 30, 20);
  const result = m.separateRuns(routes, {
    cards: [],
    frames: [],
    loops: [],
    labels: [
      { id: "A", rect: own },
      { id: "L", rect: other },
    ],
  });
  const a = routes[0];
  assert.equal(a.points[1].x, 90, "A moved to the −10 track");
  const moved = result.labels.get("A");
  assert.ok(moved, "A keeps its label");
  assert.ok(m.nearRoute(a.points, moved), "on A's route");
  assert.ok(!m.rectsOverlap(moved, other), "clear of L's label");
});

test("refine 3: the check reports a label away from its own route", async () => {
  const { erd } = await lay(twentyTables, {
    direction: "LR",
    detail: "columns",
  });
  const copy = structuredClone(erd);
  const r = copy.relations.find(
    (x) => x.id === "shipments.dest_store_id->stores.id",
  );
  r.label.box = { ...r.label.box, y: r.label.box.y - 40 };
  assert.ok(
    m
      .checkErdGeometry(copy, twentyTables)
      .some((i) => i.code === "label-off-route" && i.id === r.id),
  );
});

// ── E7: a clean star ─────────────────────────────────────────────────────────────────

test("E7: routeCrossings counts proper crossings only", () => {
  const route = (id, points) => ({
    id,
    points: points.map(([x, y]) => pt(x, y)),
  });
  const layout = (...relations) => ({ relations });
  assert.deepEqual(
    m.routeCrossings(
      layout(
        route("a", [
          [0, 50],
          [100, 50],
        ]),
        route("b", [
          [50, 0],
          [50, 100],
        ]),
      ),
    ),
    ["a × b"],
  );
  // Touching at an end or a bend, and running along each other, are not crossings.
  assert.deepEqual(
    m.routeCrossings(
      layout(
        route("a", [
          [0, 50],
          [50, 50],
          [50, 100],
        ]),
        route("b", [
          [50, 50],
          [100, 50],
        ]),
        route("c", [
          [0, 50],
          [40, 50],
        ]),
      ),
    ),
    [],
  );
});

/** The starters as the active pack ships them: the base workspace/ with the pack's layered over it. */
const layered = layeredWorkspace();
/** A shipped ERD starter compiled through the dialect: its scene and its authored view. */
const starter = (name) => {
  const text = readFileSync(
    join(layered, `starters/erd/${name}.yaml`),
    "utf8",
  ).replace(/^# starter-(label|summary):.*\n/gm, "");
  const { spec, view } = m.compileErd(m.checkArchYaml(text, m.ICON_NAMES).ast);
  return { spec, center: view.center, arrangement: view.arrangement };
};

/** The star fixtures that must draw without a single crossing (scene, options). */
const cleanStars = () => [
  ["six dimensions", sixDimensionStar, { center: "fact_sales" }],
  ["six dimensions, centre by degree", sixDimensionStar, {}],
  ["star starter", starter("star").spec, { center: starter("star").center }],
  ["hub 3", hub(3), {}],
  ["hub 6", hub(6), {}],
  ["loops 2", loops(2), {}],
  ["loops 3", loops(3), {}],
];

test("E7: star fixtures draw with zero route crossings and zero issues, every detail", async () => {
  for (const [label, scene, options] of cleanStars())
    for (const detail of DETAILS) {
      const { erd } = await lay(scene, {
        arrangement: "star",
        detail,
        ...options,
      });
      const key = `${label} ${detail}`;
      assert.deepEqual(m.routeCrossings(erd), [], key);
      assert.deepEqual(issues(erd, scene), [], key);
    }
});

test("E7: ring 1 is ordered by the centre's rows; each route faces its card, at most two bends", async () => {
  for (const [label, scene, options] of cleanStars())
    for (const detail of DETAILS) {
      const { erd } = await lay(scene, {
        arrangement: "star",
        detail,
        ...options,
      });
      const key = `${label} ${detail}`;
      const room = m.buildErdModel(scene, { detail }).loopRoom;
      const foot = (e) => ({
        x: e.rect.x + (e.rect.width + (room.get(e.id) ?? 0)) / 2,
        y: e.rect.y + e.rect.height / 2,
      });
      const byId = new Map(erd.entities.map((e) => [e.id, e]));
      const c = foot(byId.get(erd.center));
      const ends = new Map(scene.edges.map((e) => [e.id, e]));
      const legs = erd.relations
        .map((r) => ({ ...r, ...ends.get(r.id), id: r.id }))
        .filter(
          (r) =>
            r.source !== r.target &&
            (r.source === erd.center || r.target === erd.center),
        )
        .map((r) => {
          const out = r.source === erd.center;
          const other = byId.get(out ? r.target : r.source);
          const [row, end] = out
            ? [r.points[0], r.points.at(-1)]
            : [r.points.at(-1), r.points[0]];
          const [centreSide, otherSide] = out
            ? [r.sourceSide, r.targetSide]
            : [r.targetSide, r.sourceSide];
          return { r, other, row, end, centreSide, otherSide };
        });
      assert.ok(legs.length > 0, `${key}: relations to the centre`);
      const ring = legs.map((l) =>
        Math.hypot(foot(l.other).x - c.x, foot(l.other).y - c.y),
      );
      for (const d of ring)
        assert.ok(Math.abs(d - ring[0]) <= 1.5, `${key}: ring 1 ${d}`);
      for (const { r, other, centreSide, otherSide } of legs) {
        const right = foot(other).x > c.x;
        assert.equal(centreSide, right ? "right" : "left", `${key} ${r.id}`);
        assert.equal(otherSide, right ? "left" : "right", `${key} ${r.id}`);
        assert.ok(r.points.length <= 4, `${key} ${r.id}: at most two bends`);
        r.points.forEach((p, i) =>
          assert.ok(
            i === 0 || p.x === r.points[i - 1].x || p.y === r.points[i - 1].y,
            `${key} ${r.id}: orthogonal`,
          ),
        );
      }
      // Per side, the top-to-bottom order of the rows is the order of the cards.
      for (const side of ["right", "left"]) {
        const own = legs.filter((l) => l.centreSide === side);
        const byRow = [...own].sort((a, b) => a.row.y - b.row.y);
        const byCard = [...own].sort((a, b) => a.end.y - b.end.y);
        assert.deepEqual(
          byRow.map((l) => l.r.id),
          byCard.map((l) => l.r.id),
          `${key} ${side}`,
        );
      }
      if (label.startsWith("six") || label.startsWith("star")) {
        const right = legs.filter((l) => l.centreSide === "right").length;
        assert.ok(
          Math.abs(2 * right - legs.length) <= 1,
          `${key}: halves balance`,
        );
      }
      console.log(
        `# E7 star (${key}): r = ${Math.round(ring[0])} px, ${legs.length} on ring 1, size ${erd.size.width}×${erd.size.height}`,
      );
    }
});

/**
 * Route crossings on the 20-table star, which is no star schema (relations between outer
 * rings, several relations per pair): reported, NOT accepted, and may only go down. Before E7:
 * 24 / 25 / 25 (centre by degree) and 19 / 19 / 25 (centre fact_sales).
 */
const KNOWN_STAR_CROSSINGS = {
  "degree columns": 6,
  "degree keys": 6,
  "degree names": 7,
  "fact_sales columns": 9,
  "fact_sales keys": 9,
  "fact_sales names": 9,
};

test("E7: the 20-table star keeps its crossings at or under the recorded counts", async () => {
  for (const [name, options] of [
    ["degree", {}],
    ["fact_sales", { center: "fact_sales" }],
  ])
    for (const detail of DETAILS) {
      const key = `${name} ${detail}`;
      const { erd } = await lay(twentyTables, {
        arrangement: "star",
        detail,
        ...options,
      });
      const crossings = m.routeCrossings(erd).length;
      assert.ok(
        crossings <= KNOWN_STAR_CROSSINGS[key],
        `${key}: ${crossings} crossings`,
      );
      assert.deepEqual(issues(erd, twentyTables), [], key);
      console.log(`# E7 20-table star (${key}): ${crossings} crossings`);
    }
});

// ── E7 refine 1: the shipped starter and stars with no neighbours (failing first) ───

test("E7 refine 1: the shipped star starter, compiled: fact at the centre, every dimension on ring 1, no crossing", async () => {
  const { spec, center, arrangement } = starter("star");
  assert.equal(arrangement, "star");
  // The fact table is the one the relations leave from, the dimensions the ones they reach (a
  // pack's starter may also write table hints; its pack check reads those).
  const sources = new Set(spec.edges.map((e) => e.source));
  const facts = spec.nodes.filter((n) => sources.has(n.id));
  assert.equal(facts.length, 1);
  assert.equal(center, facts[0].id);
  const dims = spec.nodes.filter((n) =>
    spec.edges.some((e) => e.target === n.id),
  );
  assert.ok(dims.length >= 5);
  for (const detail of DETAILS) {
    const { erd } = await lay(spec, { arrangement, center, detail });
    assert.equal(erd.center, center, detail);
    assert.deepEqual(m.routeCrossings(erd), [], detail);
    assert.deepEqual(issues(erd, spec), [], detail);
    const room = m.buildErdModel(spec, { detail }).loopRoom;
    const foot = (e) => ({
      x: e.rect.x + (e.rect.width + (room.get(e.id) ?? 0)) / 2,
      y: e.rect.y + e.rect.height / 2,
    });
    const c = foot(erd.entities.find((e) => e.id === center));
    const ring = dims.map((d) => {
      const f = foot(erd.entities.find((e) => e.id === d.id));
      return Math.hypot(f.x - c.x, f.y - c.y);
    });
    for (const d of ring)
      assert.ok(Math.abs(d - ring[0]) <= 1.5, `${detail}: ring 1 ${d}`);
    console.log(
      `# E7 star starter (${detail}): r = ${Math.round(ring[0])} px, ${dims.length} dimensions, size ${erd.size.width}×${erd.size.height}`,
    );
  }
  // Informational: the data-model starter laid out as a star.
  const model = starter("data-model");
  for (const detail of DETAILS) {
    const { erd } = await lay(model.spec, { arrangement: "star", detail });
    console.log(
      `# E7 data-model starter as star (${detail}): centre ${erd.center}, ${m.routeCrossings(erd).length} crossings, ${m.checkErdGeometry(erd, model.spec).length} issues`,
    );
  }
});

test("E7 refine 1: a star whose centre has no neighbour lays out without error, evenly spaced", async () => {
  const card = (id, ...columns) => ({
    id,
    columns: [["id", "int", "p"], ...columns],
  });
  const cases = [
    [
      "centre unrelated to a related pair",
      erdScene({
        entities: [card("a"), card("b", ["a_id", "int", "f"]), card("c")],
        relations: [{ from: "b.a_id", to: "a.id" }],
      }),
      { center: "c" },
      "c",
    ],
    [
      "no relations at all",
      erdScene({ entities: [card("a"), card("b"), card("c")], relations: [] }),
      {},
      undefined,
    ],
    [
      "automatic centre with only a self relation",
      erdScene({
        entities: [card("a", ["parent_id", "int", "fn"]), card("b"), card("c")],
        relations: [
          {
            from: "a.parent_id",
            to: "a.id",
            card: ["zero-many", "zero-one"],
          },
        ],
      }),
      {},
      "a",
    ],
  ];
  for (const [label, scene, options, center] of cases)
    for (const detail of DETAILS) {
      const key = `${label} ${detail}`;
      const { erd } = await lay(scene, {
        arrangement: "star",
        detail,
        ...options,
      });
      if (center) assert.equal(erd.center, center, key);
      assert.equal(erd.entities.length, 3, key);
      assert.deepEqual(issues(erd, scene), [], key);
      assert.deepEqual(m.routeCrossings(erd), [], key);
    }
});

test("E7 refine 1: a card unrelated to a centre with neighbours goes to an outer ring", async () => {
  const scene = erdScene({
    entities: [
      {
        id: "f",
        columns: [
          ["id", "int", "p"],
          ["d_id", "int", "f"],
        ],
      },
      { id: "d", columns: [["id", "int", "p"]] },
      { id: "x", columns: [["id", "int", "p"]] },
    ],
    relations: [{ from: "f.d_id", to: "d.id" }],
  });
  for (const detail of DETAILS) {
    const { erd } = await lay(scene, {
      arrangement: "star",
      center: "f",
      detail,
    });
    const mid = (id) => {
      const r = erd.entities.find((e) => e.id === id).rect;
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    const dist = (id) =>
      Math.hypot(mid(id).x - mid("f").x, mid(id).y - mid("f").y);
    assert.ok(dist("x") >= 2 * dist("d") - 1.5, `${detail}: x beyond ring 1`);
    assert.deepEqual(issues(erd, scene), [], detail);
  }
});

test("dual key rows reserve both glyphs and framed schemas avoid repeated subtitles", async () => {
  const { erd } = await lay(twentyTables, { arrangement: "layered" });
  const items = erd.entities.find((entity) => entity.id === "order_items");
  const row = items.rows.find((row) => row.column === "order_id");
  assert.equal(row.key.width, K.glyphSize * 2);
  assert(row.name.box.x >= row.key.x + row.key.width + K.gap);
  assert.equal(items.subtitle, undefined);
  const star = await lay(twentyTables, { arrangement: "star" });
  assert.match(
    star.erd.entities.find((entity) => entity.id === "order_items").subtitle
      .text,
    /Sales/,
  );
});
