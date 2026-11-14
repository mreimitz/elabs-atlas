import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const marks = await load("src/edges/erd-end-marks.ts");
const edgeModule = await load("src/edges/erd-relation-edge.tsx");
const data = await load("src/nodes/erd/erd-data.ts");
const { EntityNode } = await load("src/nodes/erd/entity-node.tsx");
const { SchemaNode } = await load("src/nodes/erd/schema-node.tsx");
const fixtures = (await load("src/galleries/erd-gallery-fixture.ts"))
  .erdGalleryFixtures;
const { ERD_METRICS } = await load("src/spec/flow-spec/erd-layout.ts");
const { ERD_CARDINALITIES, ERD_PORTS } = await load(
  "src/spec/flow-spec/erd.ts",
);
const { ReactFlowProvider } = await load("src/compat/flow/index.ts");

const END = { x: 100, y: 50 };
const { footLength, footSpread, endStub } = ERD_METRICS;

test("end marks: every cardinality on both sides, inner is the maximum, outer the minimum", () => {
  const expected = {
    one: { inner: "bar", outer: "bar" },
    many: { inner: "crow", outer: "bar" },
    "zero-one": { inner: "bar", outer: "ring" },
    "zero-many": { inner: "crow", outer: "ring" },
  };
  for (const side of ["left", "right"]) {
    const dir = side === "left" ? -1 : 1;
    for (const c of ERD_CARDINALITIES) {
      const m = marks.endMarks(END, side, c);
      const where = `${c} on the ${side}`;
      assert.equal(m.inner.kind, expected[c].inner, `${where}: inner`);
      assert.equal(m.outer.kind, expected[c].outer, `${where}: outer`);
      // The inner mark is next to the border, the outer one beyond it.
      const innerReach = m.inner.kind === "crow" ? m.inner.reach : m.inner.at;
      assert(m.outer.at > innerReach, `${where}: outer is beyond inner`);
      // Everything stays on the straight run clear of the border.
      assert(
        m.outer.at + (m.outer.r ?? 0) < endStub,
        `${where}: within the stub`,
      );
      if (m.inner.kind === "bar") {
        assert.equal(m.inner.at, marks.INNER_BAR_AT);
        assert.equal(m.inner.segment.x1, END.x + dir * marks.INNER_BAR_AT);
        assert.equal(
          m.inner.segment.x2,
          m.inner.segment.x1,
          `${where}: bar is vertical`,
        );
        assert.equal(m.inner.segment.y1, END.y - footSpread);
        assert.equal(m.inner.segment.y2, END.y + footSpread);
      } else {
        // Three toes: two diagonals spread on the border, meeting on the line (the third toe).
        assert.equal(m.inner.reach, footLength);
        for (const [i, toe] of m.inner.toes.entries()) {
          assert.equal(toe.x1, END.x, `${where}: toe starts on the border`);
          assert.equal(toe.y1, END.y + (i === 0 ? -footSpread : footSpread));
          assert.equal(toe.x2, END.x + dir * footLength);
          assert.equal(toe.y2, END.y);
        }
      }
      if (m.outer.kind === "bar") {
        assert.equal(m.outer.segment.x1, END.x + dir * m.outer.at);
        assert.equal(m.outer.segment.y1, END.y - footSpread);
      } else {
        assert.equal(m.outer.cx, END.x + dir * m.outer.at);
        assert.equal(m.outer.cy, END.y);
        assert.equal(m.outer.r, marks.RING_RADIUS);
        assert.deepEqual(marks.marksRing(m), {
          cx: m.outer.cx,
          cy: m.outer.cy,
          r: m.outer.r,
        });
      }
      // The path is non-empty and only uses coordinates on the outward side of the border.
      const xs = marks
        .marksPath(m)
        .match(/-?\d+(\.\d+)?/g)
        .map(Number);
      for (let i = 0; i < xs.length; i += 2)
        assert(dir * (xs[i] - END.x) >= 0, `${where}: marks lie outward`);
    }
  }
});

test("end marks: the same shape on the source and target end of a relation", () => {
  // Source and target are the same function of (point, side, cardinality).
  const a = marks.endMarks({ x: 10, y: 20 }, "right", "zero-many");
  const b = marks.endMarks({ x: 10, y: 20 }, "right", "zero-many");
  assert.deepEqual(a, b);
  assert.equal(marks.outward("left"), -1);
  assert.equal(marks.outward("right"), 1);
  assert(marks.isMany("many") && marks.isMany("zero-many"));
  assert(!marks.isMany("one") && !marks.isMany("zero-one"));
  assert(marks.isOptional("zero-one") && marks.isOptional("zero-many"));
  assert(!marks.isOptional("one") && !marks.isOptional("many"));
});

test("rows are written compactly", () => {
  assert.equal(data.formatRows(0), "0");
  assert.equal(data.formatRows(950), "950");
  assert.equal(data.formatRows(1000), "1k");
  assert.equal(data.formatRows(12_400), "12.4k");
  assert.equal(data.formatRows(310_000), "310k");
  assert.equal(data.formatRows(3_200_000), "3.2M");
  assert.equal(data.formatRows(2_500_000_000), "2.5B");
});

test("accessible names", () => {
  assert.equal(
    data.entityAriaLabel({
      title: "customers",
      entityType: "table",
      schemaTitle: "sales",
      columns: [
        { name: "id", pk: true },
        ...Array.from({ length: 7 }, (_, i) => ({ name: `c${i}` })),
      ],
    }),
    "Table customers in schema sales, 8 columns, primary key id",
  );
  assert.equal(
    data.entityAriaLabel({
      title: "v",
      entityType: "view",
      columns: [{ name: "a" }],
      hints: { role: "fact", syntheticKey: true },
    }),
    "View v, 1 column, fact table, synthetic key",
  );
  assert.equal(
    data.relationAriaLabel("orders", "customers", {
      fromColumn: "customer_id",
      toColumn: "id",
      fromCardinality: "many",
      toCardinality: "one",
    }),
    "orders.customer_id to customers.id, many to one",
  );
  assert.equal(
    data.relationAriaLabel("a", "b", {
      fromCardinality: "zero-many",
      toCardinality: "zero-one",
      identifying: true,
      label: "has",
    }),
    "a to b, zero or many to zero or one, identifying: has",
  );
});

const render = (node) =>
  renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      createElement(EntityNode, { data: node.data, selected: false }),
    ),
  );
const entity = (fixture, id) => fixture.nodes.find((n) => n.id === id);
const count = (html, text) => html.split(text).length - 1;

test("entity card, columns detail: rows, key and PII words, nullable marker, name", () => {
  const fixture = fixtures.columns;
  const customers = entity(fixture, "customers");
  assert.equal(
    customers.ariaLabel,
    "Table customers, 5 columns, primary key id",
  );
  const html = render(customers);
  assert.equal(count(html, 'data-slot="erd-row"'), 5);
  assert.match(html, /<span class="sr-only">primary key<\/span>/);
  assert.equal(count(html, ">personal data<"), 2);
  assert.match(html, /title="nullable"/);
  assert.match(html, />nullable</);
  assert.match(html, /aria-label="Columns of customers"/);
  assert.match(html, /12\.4k rows/);
  assert.equal(count(html, 'data-slot="erd-footer"'), 0);
  // Text as given, clipped to its box, one line.
  assert.match(html, /overflow-hidden whitespace-nowrap/);
  // No raw colours anywhere.
  assert.doesNotMatch(html, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
  // The accent is a chart token.
  assert.match(html, /background-color:var\(--border-strong\)/);
  // Handles named by the contract's ports, invisible and not connectable.
  for (const port of Object.keys(ERD_PORTS))
    assert.match(html, new RegExp(`data-handleid="${port}"`));
  assert.equal(count(html, "data-handleid="), 2);
});

test("entity card, keys detail: key rows only and the hidden-column footer", () => {
  const html = render(entity(fixtures.keys, "orders"));
  assert.equal(count(html, 'data-slot="erd-row"'), 2); // id, customer_id
  assert.match(html, /\+ 4 more columns/);
  assert.match(html, /primary key/);
  assert.match(html, /foreign key/);
  assert.doesNotMatch(html, /placed_at/);
});

test("entity card, names detail: no rows, a column count", () => {
  const html = render(entity(fixtures.names, "orders"));
  assert.equal(count(html, 'data-slot="erd-row"'), 0);
  assert.doesNotMatch(html, /aria-label="Columns of/);
  assert.match(html, />6 columns</);
  assert.match(html, /86k rows/);
});

test("entity card, hints: hint chips, dashed synthetic border, view icon", () => {
  const q = fixtures.hints;
  const syn = render(entity(q, "$Syn 1 Table"));
  assert.match(syn, /data-synthetic-key="true"/);
  assert.match(syn, /border-dashed/);
  assert.match(syn, />Synthetic key</);
  assert.match(render(entity(q, "LinkTable")), />Link table</);
  assert.match(render(entity(q, "Orphan")), />Data island</);
  assert.doesNotMatch(render(entity(q, "Customer")), /border-dashed/);
  const view = render(entity(q, "v_revenue_by_month"));
  assert.match(view, /data-entity-type="view"/);
  assert.match(view, /view · 36 rows/);
  const long = render(
    entity(q, "customer_lifetime_value_summary_by_region_and_quarter"),
  );
  assert.match(long, /…</);
  // DG-244 (owner decision 2026-10-25, calm look): every schema's accent is the same
  // neutral, no chart hue; the schema is said by its frame, title and the entity's name.
  const members = q.nodes.filter(
    (n) => n.type === "erd/entity" && n.data.schemaTitle,
  );
  const schemas = new Set(members.map((n) => n.data.schemaTitle));
  assert(schemas.size >= 2, "the fixture spans at least two schemas");
  const accents = new Set(
    members.map(
      (n) =>
        /data-slot="erd-accent"[^>]*background-color:([^;"]+)/.exec(
          render(n),
        )?.[1],
    ),
  );
  assert.deepEqual([...accents], ["var(--border-strong)"]);
});

test("schema frame: inert backdrop with its title and accent", () => {
  const frame = fixtures.hints.nodes.find((n) => n.type === "erd/schema");
  assert.equal(frame.selectable, false);
  assert.equal(frame.focusable, false);
  assert.equal(frame.ariaRole, "presentation");
  assert.equal(frame.zIndex, -1);
  assert.equal(frame.style.pointerEvents, "none");
  assert.equal(frame.domAttributes["aria-label"], undefined);
  assert(Object.hasOwn(frame.domAttributes, "aria-label"));
  const html = renderToStaticMarkup(
    createElement(SchemaNode, { data: frame.data }),
  );
  assert.match(html, /pointer-events-none/);
  assert.match(html, />Sales model</);
  assert.match(html, /background-color:var\(--border-strong\)/);
});

test("relation edge: the path starts and ends at the route's ends", () => {
  for (const [name, fixture] of Object.entries(fixtures)) {
    for (const edge of fixture.edges) {
      const { points } = edge.data.route;
      const d = edgeModule.erdRoutePath(points);
      const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
      const first = points[0];
      const last = points[points.length - 1];
      assert.deepEqual(
        nums.slice(0, 2),
        [first.x, first.y],
        `${name}/${edge.id}: start`,
      );
      assert.deepEqual(
        nums.slice(-2),
        [last.x, last.y],
        `${name}/${edge.id}: end`,
      );
      // The first and last segments are horizontal and at least a stub long.
      assert.equal(
        points[0].y,
        points[1].y,
        `${edge.id}: first run horizontal`,
      );
      const n = points.length;
      assert.equal(
        points[n - 1].y,
        points[n - 2].y,
        `${edge.id}: last run horizontal`,
      );
      assert(Math.abs(points[1].x - points[0].x) >= endStub);
      assert(Math.abs(points[n - 1].x - points[n - 2].x) >= endStub);
    }
  }
  // Orthogonal routes are rounded; a diagonal middle stays straight.
  assert.match(
    edgeModule.erdRoutePath([
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 40 },
      { x: 60, y: 40 },
    ]),
    /Q/,
  );
  assert.equal(
    edgeModule.erdRoutePath([
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 90, y: 40 },
      { x: 120, y: 40 },
    ]),
    "M0 0L30 0L90 40L120 40",
  );
});

test("relation edge: renders the line, both end marks, rings, a heavier identifying line", () => {
  const render = (edge) =>
    renderToStaticMarkup(
      createElement(
        ReactFlowProvider,
        null,
        createElement(
          "svg",
          null,
          createElement(edgeModule.ErdRelationEdgeView, {
            id: edge.id,
            data: edge.data,
            selected: false,
          }),
        ),
      ),
    );
  const edges = fixtures.cardinalities.edges;
  const plain = render(edges.find((e) => e.id === "a2->b2"));
  assert.match(plain, /data-slot="erd-relation"/);
  assert.match(plain, /data-from="many"/);
  assert.match(plain, /data-to="zero-one"/);
  assert.equal(count(plain, 'data-slot="erd-end-ring"'), 1);
  assert.match(
    plain,
    /<title>a2\.b_id to b2\.id, many to zero or one<\/title>/,
  );
  assert.match(
    plain,
    /aria-hidden="true"[^>]*data-slot="erd-end-marks"|data-slot="erd-end-marks"/,
  );
  const heavy = render(edges.find((e) => e.id === "a3->b3"));
  assert.match(heavy, /data-identifying="true"/);
  assert.match(
    heavy,
    new RegExp(`stroke-width="${edgeModule.IDENTIFYING_WIDTH}"`),
  );
  assert.match(
    plain,
    new RegExp(`stroke-width="${edgeModule.RELATION_WIDTH}"`),
  );
  const self = render(
    edges.find((e) => e.id === "employees.manager_id->employees.id"),
  );
  assert.equal(count(self, 'data-slot="erd-end-ring"'), 2);
});

test("rows are written compactly at the unit boundaries", () => {
  assert.equal(data.formatRows(999_499), "999k");
  assert.equal(data.formatRows(999_500), "1M");
  assert.equal(data.formatRows(999_499_999), "999M");
  assert.equal(data.formatRows(999_500_000), "1B");
  assert.equal(data.formatRows(99_950), "100k");
});

test("a nullable type is drawn as given: the family's trailing ? is styled, none is appended", () => {
  assert.deepEqual(data.splitNullable("uuid?", true), {
    base: "uuid",
    nullable: true,
  });
  assert.deepEqual(data.splitNullable("varchar(2…?", true), {
    base: "varchar(2…",
    nullable: true,
  });
  assert.deepEqual(data.splitNullable("varchar(2…", true), {
    base: "varchar(2…",
    nullable: false,
  });
  assert.deepEqual(data.splitNullable("uuid?", false), {
    base: "uuid?",
    nullable: false,
  });
  const customers = entity(fixtures.columns, "customers");
  const withType = (text) => ({
    ...customers,
    data: {
      ...customers.data,
      geometry: {
        ...customers.data.geometry,
        rows: customers.data.geometry.rows.map((r) =>
          r.column === "phone" ? { ...r, type: { ...r.type, text } } : r,
        ),
      },
    },
  });
  const shortened = render(withType("varchar(2…?"));
  assert.match(shortened, />varchar\(2…<span title="nullable"/);
  assert.equal(count(shortened, 'title="nullable"'), 1);
  assert.doesNotMatch(shortened, /\?\?/);
  // Shortened without the mark: nothing is added.
  const bare = render(withType("varchar(2…"));
  assert.match(bare, />varchar\(2…</);
  assert.equal(count(bare, 'title="nullable"'), 0);
});

test("end marks grow when zoomed out, capped by the stub", () => {
  const { markMinScreen, footLength, endStub } = ERD_METRICS;
  // Zoom 1 and above: base size.
  assert.equal(marks.markScale(1, "many"), 1);
  assert.equal(marks.markScale(2, "zero-many"), 1);
  // The crow's foot is markMinScreen px on screen where the cap allows.
  const half = marks.markScale(0.5, "many");
  assert.equal(half, markMinScreen / (footLength * 0.5));
  assert(Math.abs(footLength * half * 0.5 - markMinScreen) < 1e-9);
  // A bar-only end reaches less, so it is not capped as soon.
  assert.equal(marks.markExtent("one"), 10);
  assert.equal(marks.markExtent("zero-many"), 19);
  // Cap: the whole mark set (ring included) stays within endStub.
  const capped = marks.markScale(0.38, "zero-many");
  assert.equal(capped, endStub / 19);
  assert(capped < markMinScreen / (footLength * 0.38));
  const m = marks.endMarks({ x: 0, y: 0 }, "right", "zero-many", capped);
  assert(m.outer.at + m.outer.r <= endStub + 1e-9);
  const m2 = marks.endMarks({ x: 0, y: 0 }, "left", "many", 2);
  assert.equal(m2.inner.reach, footLength * 2);
  assert.equal(m2.inner.toes[0].y1, -ERD_METRICS.footSpread * 2);
  assert.equal(m2.inner.toes[0].x2, -footLength * 2);
});

test("end marks never exceed markMaxScale and stay inside the end zone sideways", () => {
  const { markMaxScale, endZoneHalf } = ERD_METRICS;
  const widestStroke = 4; // identifying and selected, in base units
  for (const zoom of [0.1, 0.2, 0.38, 0.5, 1])
    for (const c of ["one", "zero-one", "many", "zero-many"]) {
      const scale = marks.markScale(zoom, c);
      assert(scale <= markMaxScale + 1e-9, `${c}@${zoom}: scale ${scale}`);
      const sideways = (footSpread + widestStroke / 2) * scale;
      assert(
        sideways <= endZoneHalf + 1e-9,
        `${c}@${zoom}: sideways ${sideways}`,
      );
    }
  assert.equal(marks.markScale(0.1, "one"), markMaxScale);
});

test("a header-to-header self relation splits its ends by selfSplit", () => {
  const edge = fixtures.names.edges.find(
    (e) => e.id === "categories->categories",
  );
  const { points, sourceSide, targetSide } = edge.data.route;
  const card = entity(fixtures.names, "categories").data.geometry;
  const middle = card.header.y + card.header.height / 2;
  assert.equal(sourceSide, "right");
  assert.equal(targetSide, "right");
  assert.equal(points[0].y, middle - ERD_METRICS.selfSplit);
  assert.equal(points.at(-1).y, middle + ERD_METRICS.selfSplit);
});

test("a self relation's two ends keep their marks apart when zoomed out", () => {
  const edge = fixtures.names.edges.find(
    (e) => e.id === "categories->categories",
  );
  const { points, sourceSide, targetSide } = edge.data.route;
  const first = points[0];
  const last = points.at(-1);
  // Geometry only (no stroke): half the gap, less 1 px.
  assert.equal(
    marks.sharedSpreadLimit(first, last, true),
    Math.abs(first.y - last.y) / 2 - 1,
  );
  const limit = marks.sharedSpreadLimit(first, last, true, 2.5 + 1.5);
  const yRange = (m) => {
    const ys = [];
    for (const mark of [m.inner, m.outer]) {
      if (mark.kind === "bar") ys.push(mark.segment.y1, mark.segment.y2);
      else if (mark.kind === "crow") ys.push(...mark.toes.map((t) => t.y1));
      else ys.push(mark.cy - mark.r, mark.cy + mark.r);
    }
    return [Math.min(...ys), Math.max(...ys)];
  };
  for (const zoom of [1, 0.5, 0.38]) {
    const s = marks.markScale(zoom, edge.data.fromCardinality, limit);
    const t = marks.markScale(zoom, edge.data.toCardinality, limit);
    const [, sourceBottom] = yRange(
      marks.endMarks(first, sourceSide, edge.data.fromCardinality, s),
    );
    const [targetTop] = yRange(
      marks.endMarks(last, targetSide, edge.data.toCardinality, t),
    );
    assert(
      targetTop - sourceBottom >= 1 - 1e-9,
      `zoom ${zoom}: ends clear by ${targetTop - sourceBottom}`,
    );
    assert(s * ERD_METRICS.footSpread <= limit + 1e-9);
  }
  // Uncapped, the same ends would cross at 0.5 (scale 1.5, spread 9 each).
  assert(marks.markScale(0.5, "many") * ERD_METRICS.footSpread > limit);
  // Ordinary ends are unchanged.
  assert.equal(marks.sharedSpreadLimit(first, last, false), Infinity);
  assert.equal(
    marks.markScale(0.38, "zero-many", 100),
    marks.markScale(0.38, "zero-many"),
  );
});

test("a self relation's painted marks (stroke included) stay 1 px apart: identifying, selected", () => {
  // The widest line the edge paints: identifying (2.5) plus the selected increase.
  const paintWidth = edgeModule.IDENTIFYING_WIDTH + 1.5;
  const first = { x: 100, y: 42 };
  const last = { x: 100, y: 58 };
  const gap = last.y - first.y;
  for (const cardinality of ["one", "many", "zero-one", "zero-many"]) {
    for (const zoom of [1, 0.5, 0.4, 0.38]) {
      const limit = marks.sharedSpreadLimit(first, last, true, paintWidth);
      const scale = marks.markScale(zoom, cardinality, limit);
      // Each end reaches footSpread * scale plus half its stroke (paintWidth * scale) sideways.
      const reach = scale * (footSpread + paintWidth / 2);
      assert(
        gap - 2 * reach >= 1 - 1e-9,
        `${cardinality} at zoom ${zoom}: clearance ${gap - 2 * reach}`,
      );
    }
  }
  // The cited case: zoom 0.4 used to overlap by about 0.9 px.
  const scale = marks.markScale(
    0.4,
    "many",
    marks.sharedSpreadLimit(first, last, true, paintWidth),
  );
  assert(gap - 2 * scale * (footSpread + paintWidth / 2) >= 1 - 1e-9);
});

test("no gallery label box intersects any route's end zone", () => {
  for (const [name, fixture] of Object.entries(fixtures)) {
    const routes = fixture.edges.map((e) => e.data.route);
    const zones = routes.flatMap((r) =>
      [
        { p: r.points[0], side: r.sourceSide },
        { p: r.points.at(-1), side: r.targetSide },
      ].map(({ p, side }) => ({
        x: side === "left" ? p.x - endStub : p.x,
        y: p.y - ERD_METRICS.endZoneHalf,
        width: endStub,
        height: 2 * ERD_METRICS.endZoneHalf,
      })),
    );
    for (const [i, r] of routes.entries()) {
      if (!r.label) continue;
      const b = r.label.box;
      for (const z of zones) {
        const hit =
          b.x < z.x + z.width &&
          z.x < b.x + b.width &&
          b.y < z.y + z.height &&
          z.y < b.y + b.height;
        assert(
          !hit,
          `${name}: label of ${fixture.edges[i].id} hits an end zone`,
        );
      }
    }
  }
});

test("a primary and foreign key exposes and draws both roles", () => {
  const row = entity(fixtures.columns, "order_items");
  const html = render(row);
  assert.equal(data.keyWord({ pk: true, fk: true }), "primary and foreign key");
  assert.match(html, /primary and foreign key/);
  assert.match(html, /lucide-key-round/);
  assert.match(html, /lucide-link2/);
});

test("DG-286: a schema's header strip takes the pointer, so a right-click there opens the schema's menu; the band stays inert", () => {
  const frame = fixtures.hints.nodes.find((n) => n.type === "erd/schema");
  const html = renderToStaticMarkup(
    createElement(SchemaNode, { data: frame.data }),
  );
  const header = /<div data-slot="erd-schema-header" class="([^"]*)"/.exec(
    html,
  );
  assert.ok(header, "the schema draws its header strip");
  assert.match(header[1], /\bpointer-events-auto\b/);
  const band = /<div data-slot="erd-schema-band" class="([^"]*)"/.exec(html);
  assert.ok(band, "the schema draws its band");
  assert.doesNotMatch(band[1], /pointer-events-auto/);
  assert.match(html, /^<div class="pointer-events-none relative"/);
});
