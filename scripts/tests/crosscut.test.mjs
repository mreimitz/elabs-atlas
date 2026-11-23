// DG-232 — cross-cutting bars. A zone written `layoutRole: crosscut` (with `crosscut: before |
// after`, default after) is drawn as one bar across its parent's content, before or after it
// across the parent's flow; flows that the content's children have with it are drawn as one
// route to the content's border with one label and one arrowhead. Assertions are on the plan,
// the laid-out boxes and the routes, never on pixels.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { planArchitectureLayout } = await load("layout/layout-plan.ts");
const { planSemanticLayout } = await load("layout/semantic-layout.ts");
const { layoutGeometry, routeMetrics } = await load("layout/layout-metrics.ts");
const { checkText } = await load("spec/check-text.ts");
const { checkArchYaml } = await load("spec/dialect/index.ts");
const { compileArch } = await load("spec/compile/compile-arch.ts");
const { ICON_NAMES } = await load("icons/icon-names.ts");
const { resolveVisual } = await load("visual/resolve-visual.ts");
const { layoutAdvisories } = await load("layout/layout-advisories.ts");
const { groupFlowLabels } = await load("edges/group-flow-labels.ts");
const { ZONE_HEADER_HEIGHT } = await load("nodes/zone-data.ts");
const { LABEL_GAP } = await load("layout/label-placement.ts");
const { useConnectedPorts } = await load("nodes/port-visibility.ts");
const { flowSourceDot, FlowSourceDot } = await load(
  "edges/flow-source-dot.tsx",
);
const { createElement } = await import("react");
const { ReactFlowProvider } = await import("@xyflow/react");
const { DataFlowEdge } = await load("edges/data-flow-edge.tsx");
const { refitCrosscutRoute, liftedFlows, liftedMarkerRows } = await load(
  "edges/crosscut-refit.ts",
);
const { renderToStaticMarkup } = await import("react-dom/server");

/** Whether `box` ({x, y, width, height}) crosses any segment of the polyline `points`. */
const crossesRoute = (box, points) =>
  points.slice(1).some((b, i) => {
    const a = points[i];
    const x0 = Math.min(a.x, b.x),
      x1 = Math.max(a.x, b.x),
      y0 = Math.min(a.y, b.y),
      y1 = Math.max(a.y, b.y);
    return (
      box.x <= x1 &&
      x0 <= box.x + box.width &&
      box.y <= y1 &&
      y0 <= box.y + box.height
    );
  });

// ── Dialect ─────────────────────────────────────────────────────────────────────────────

const yaml = (identity, extra = "") => `diagram: "1"
title: Identity bar
direction: LR
zones:
  - id: platform
    owner: customer
    children:
      - id: ingest
        type: service
      - id: process
        type: service
      - id: serve
        type: service
      - id: identity
        owner: customer
${identity}
        children:
          - id: idp
            type: service
${extra}flows:
  - from: ingest
    to: process
  - from: process
    to: serve
  - from: ingest
    to: idp
    label: AUTH
  - from: process
    to: idp
    label: AUTH
  - from: serve
    to: idp
    label: AUTH
`;
const errors = (text) =>
  checkText(text, ICON_NAMES).issues.filter((i) => i.severity === "error");

test("validation: a crosscut zone in a parent zone passes, before and after", () => {
  for (const identity of [
    "        layoutRole: crosscut",
    "        layoutRole: crosscut\n        crosscut: after",
    "        layoutRole: crosscut\n        crosscut: before",
  ])
    assert.deepEqual(errors(yaml(identity)), [], identity);
  const bad = errors(
    yaml("        layoutRole: crosscut\n        crosscut: around"),
  );
  assert.equal(bad.length, 1);
  assert.equal(bad[0].code, "not-in-enum");
});

test("validation: crosscut is for zones, inside a zone, with no supports and one level", () => {
  const message = (text) =>
    errors(text)
      .map((i) => `${i.code}: ${i.message}`)
      .join("\n");
  // `crosscut:` without the role.
  assert.match(message(yaml("        crosscut: after")), /invalid-layout/);
  // A support target, and supports of its own.
  assert.match(
    message(yaml("        layoutRole: crosscut\n        supports: [ingest]")),
    /invalid-layout/,
  );
  // A node.
  assert.match(
    message(
      yaml("        layoutRole: crosscut").replace(
        "      - id: serve\n        type: service",
        "      - id: serve\n        type: service\n        layoutRole: crosscut",
      ),
    ),
    /invalid-layout: .*zones/,
  );
  // At the root.
  const rooted = `diagram: "1"
title: Root bar
zones:
  - id: identity
    owner: customer
    layoutRole: crosscut
    children:
      - id: idp
        type: service
`;
  assert.match(message(rooted), /invalid-layout: .*parent zone/);
  // A child zone with zones of its own.
  const deep = yaml("        layoutRole: crosscut").replace(
    "          - id: idp\n            type: service",
    "          - id: idp\n            type: service\n          - id: dir\n            owner: customer\n            children:\n              - id: inner\n                owner: customer\n                children:\n                  - id: ldap\n                    type: service",
  );
  assert.match(message(deep), /invalid-layout: .*one level/);
});

test("validation: one crosscut bar per side of a parent", () => {
  const second = (placement) =>
    yaml(
      "        layoutRole: crosscut",
      `      - id: logging\n        owner: customer\n        layoutRole: crosscut\n${placement ? `        crosscut: ${placement}\n` : ""}        children:\n          - id: log\n            type: service\n`,
    );
  // Both after (one by default): the second is rejected, on its own key.
  for (const [placement, key] of [
    [undefined, "layoutRole"],
    ["after", "crosscut"],
  ]) {
    const bad = errors(second(placement));
    assert.equal(bad.length, 1, JSON.stringify(bad));
    assert.equal(bad[0].code, "invalid-layout");
    assert.match(bad[0].path, new RegExp(`${key}$`));
    assert.match(bad[0].message, /"identity" is already the crosscut after/);
  }
  // One before and one after the content is fine.
  assert.deepEqual(errors(second("before")), []);
});

test("compile: the bar's placement defaults to after; other zones carry none", () => {
  const compiled = (identity) => {
    const parsed = checkArchYaml(yaml(identity), ICON_NAMES);
    const { spec } = compileArch(parsed.ast, parsed.components);
    return new Map(spec.nodes.map((n) => [n.id, n.data]));
  };
  assert.equal(
    compiled("        layoutRole: crosscut").get("identity").crosscut,
    "after",
  );
  assert.equal(
    compiled("        layoutRole: crosscut\n        crosscut: before").get(
      "identity",
    ).crosscut,
    "before",
  );
  const plain = compiled("        layoutRole: support");
  assert.equal(plain.get("identity").crosscut, undefined);
  assert.equal(plain.get("platform").crosscut, undefined);
});

test("the schemas list the zone key with its values and default", () => {
  for (const file of [
    "arch-diagram.v1.schema.json",
    "arch-diagram.v2.schema.json",
  ]) {
    const schema = JSON.parse(readFileSync(`${root}schema/${file}`, "utf8"));
    const zone = Object.values(schema.$defs).find(
      (def) => def.properties?.arrangement && def.properties?.crosscut,
    );
    assert.ok(zone, file);
    assert.deepEqual(zone.properties.crosscut.enum, ["before", "after"]);
    assert.equal(zone.properties.crosscut.default, "after");
  }
});

// ── Plan and geometry ───────────────────────────────────────────────────────────────────

const node = (id, parentId, data = {}, zone = false) => ({
  id,
  parentId,
  type: zone ? "arch/zone" : "arch/service",
  data: zone
    ? { title: id, kind: "generic", owner: "customer", ...data }
    : { title: id, ...data },
  position: { x: 0, y: 0 },
  width: 120,
  height: 80,
  measured: { width: 120, height: 80 },
});
const edge = (source, target, label) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  sourceHandle: "out:out",
  targetHandle: "in:in",
  data: { kind: "data", ...(label && { label }) },
});
/** `platform{ingest → process → serve, identity{idp}}`; every content node calls `idp`. */
const scene = (identity, { into = true } = {}) => ({
  nodes: [
    node("platform", undefined, {}, true),
    node("ingest", "platform"),
    node("process", "platform"),
    node("serve", "platform"),
    node("identity", "platform", identity, true),
    node("idp", "identity"),
  ],
  edges: [
    edge("ingest", "process"),
    edge("process", "serve"),
    ...["ingest", "process", "serve"].map((id) =>
      into ? edge(id, "idp", "AUTH") : edge("idp", id, "AUTH"),
    ),
  ],
});
const CROSSCUT = (placement) => ({
  layoutRole: "crosscut",
  ...(placement && { crosscut: placement }),
});
const lay = (s, direction) =>
  layoutDiagram(s.nodes, s.edges, { direction, noteAnchors: {}, collapse: [] });
const boxes = (nodes) => {
  const geo = layoutGeometry(nodes);
  return (id) => geo.box(id);
};
const content = (box) => {
  const all = ["ingest", "process", "serve"].map(box);
  const x = Math.min(...all.map((b) => b.x)),
    y = Math.min(...all.map((b) => b.y));
  return {
    x,
    y,
    right: Math.max(...all.map((b) => b.x + b.w)),
    bottom: Math.max(...all.map((b) => b.y + b.h)),
  };
};

test("plan: the bar and a content group share a start-aligned parallel group, in placement order", () => {
  for (const [placement, expected] of [
    ["after", ["content", "identity"]],
    ["before", ["identity", "content"]],
  ]) {
    const s = scene(CROSSCUT(placement));
    const plan = planSemanticLayout(s.nodes, s.edges, "LR");
    const byId = new Map(plan.nodes.map((n) => [n.id, n]));
    const bundle = byId.get("identity").parentId;
    assert.ok(plan.virtual.has(bundle));
    assert.equal(byId.get(bundle).parentId, "platform");
    assert.deepEqual(plan.composition.get(bundle), {
      arrangement: "parallel",
      align: "start",
    });
    const group = byId.get("ingest").parentId;
    assert.ok(plan.virtual.has(group));
    assert.equal(byId.get("serve").parentId, group);
    const order = plan.nodes
      .filter((n) => n.parentId === bundle)
      .map((n) => (n.id === group ? "content" : n.id));
    assert.deepEqual(order, expected, placement);
    assert.deepEqual(plan.decisions.crosscuts, [
      {
        crosscut: "identity",
        parentId: "platform",
        placement,
        direction: "LR",
        content: ["ingest", "process", "serve"],
      },
    ]);
  }
});

test("plan trace: crosscut.after / crosscut.before on the bar", () => {
  for (const placement of ["after", "before"]) {
    const s = scene(CROSSCUT(placement));
    const { trace } = planArchitectureLayout(s.nodes, s.edges, {
      direction: "LR",
      noteAnchors: {},
      collapsedHeaderWidth: () => 0,
    });
    const entry = trace.identity.find((e) => e.rule.startsWith("crosscut."));
    assert.equal(entry.rule, `crosscut.${placement}`);
    assert.match(entry.detail, /`platform`/);
  }
});

test("a support zone the content consumes is no crosscut, and a crosscut is no support consumer", () => {
  const s = scene({ layoutRole: "support" });
  const plan = planSemanticLayout(s.nodes, s.edges, "LR");
  assert.equal(plan.decisions.crosscuts, undefined);
  assert.ok(plan.decisions.tiers.length > 0);
  // A support sibling a crosscut uses takes no tier from it.
  const t = scene(CROSSCUT());
  t.nodes.push(node("vault", "platform", { layoutRole: "support" }));
  t.edges.push(edge("idp", "vault"));
  assert.equal(
    planSemanticLayout(t.nodes, t.edges, "LR").supports.get("vault"),
    undefined,
  );
});

for (const direction of ["LR", "TB"]) {
  for (const placement of ["after", "before"]) {
    test(`geometry ${direction} ${placement}: one bar across the content's flow extent`, async () => {
      const result = await lay(scene(CROSSCUT(placement)), direction);
      const box = boxes(result.nodes);
      const c = content(box);
      const bar = box("identity");
      const parent = box("platform");
      if (direction === "LR") {
        // As wide as the content, below (after) or above (before) it.
        assert.ok(bar.x <= c.x + 0.5, `${bar.x} <= ${c.x}`);
        assert.ok(
          bar.x + bar.w >= c.right - 0.5,
          `${bar.x + bar.w} >= ${c.right}`,
        );
        if (placement === "after")
          assert.ok(bar.y >= c.bottom, `${bar.y} >= ${c.bottom}`);
        else assert.ok(bar.y + bar.h <= c.y, `${bar.y + bar.h} <= ${c.y}`);
      } else {
        // As tall as the content, right of (after) or left of (before) it.
        assert.ok(bar.y <= c.y + 0.5, `${bar.y} <= ${c.y}`);
        assert.ok(
          bar.y + bar.h >= c.bottom - 0.5,
          `${bar.y + bar.h} >= ${c.bottom}`,
        );
        if (placement === "after")
          assert.ok(bar.x >= c.right, `${bar.x} >= ${c.right}`);
        else assert.ok(bar.x + bar.w <= c.x, `${bar.x + bar.w} <= ${c.x}`);
      }
      // The bar stays inside its parent, and `idp` inside the bar.
      assert.ok(bar.x >= parent.x && bar.x + bar.w <= parent.x + parent.w);
      assert.ok(bar.y >= parent.y && bar.y + bar.h <= parent.y + parent.h);
      const idp = box("idp");
      assert.ok(idp.x >= bar.x && idp.x + idp.w <= bar.x + bar.w);
      assert.ok(idp.y >= bar.y && idp.y + idp.h <= bar.y + bar.h);
      // The floor keeps the bar's extent through the canvas auto-fit.
      const floor = result.zoneFloors.get("identity");
      assert.ok(floor, "floor");
      assert.equal(
        direction === "LR" ? floor.width : floor.height,
        direction === "LR" ? bar.w : bar.h,
      );
    });
  }
}

test("geometry under relative flow: the bar follows the parent's own axis", async () => {
  // The diagram flows LR; `platform` flows across (TB): the bar is as tall as the content.
  const s = scene(CROSSCUT("after"));
  s.nodes[0] = node("platform", undefined, { flow: "across" }, true);
  const result = await lay(s, "LR");
  const box = boxes(result.nodes);
  const c = content(box);
  const bar = box("identity");
  assert.ok(bar.y <= c.y + 0.5 && bar.y + bar.h >= c.bottom - 0.5);
  assert.ok(bar.x >= c.right);
  assert.equal(
    result.plan.identity
      .find((e) => e.rule === "crosscut.after")
      .detail.includes("TB"),
    true,
  );
});

test("DG-266: beside a support zone the bar still spans all its content and lifts all its flows", async () => {
  // `ops` (support of `ingest`) puts `ingest` in a layout-only support tier; the bar's content
  // is still the authored children, so it spans `ingest` too and lifts `ingest`'s flow.
  for (const placement of ["before", "after"]) {
    const s = scene(CROSSCUT(placement));
    s.nodes.push(
      node("ops", "platform", { layoutRole: "support" }, true),
      node("logs", "ops"),
    );
    s.edges.push(edge("logs", "ingest"));
    const result = await lay(s, "LR");
    const box = boxes(result.nodes);
    const c = content(box);
    const bar = box("identity");
    assert.ok(
      bar.x <= c.x + 0.5 && bar.x + bar.w >= c.right - 0.5,
      `${placement}: bar ${bar.x}..${bar.x + bar.w}, content ${c.x}..${c.right}`,
    );
    const placed = result.plan.identity.find(
      (e) => e.rule === `crosscut.${placement}`,
    ).detail;
    assert.ok(!placed.includes("__"), placed);
    for (const id of ["ingest", "process", "serve"])
      assert.ok(placed.includes(`\`${id}\``), `${id} in ${placed}`);
    const rep = new Map(result.edges.map((e) => [e.id, e])).get("ingest->idp")
      .data.route;
    assert.deepEqual(rep.crosscut, {
      flows: ["ingest->idp", "process->idp", "serve->idp"],
    });
  }
});

for (const direction of ["LR", "TB"]) {
  test(`lift ${direction}: three flows to the bar are one route, one label, one arrowhead`, async () => {
    const result = await lay(scene(CROSSCUT("after")), direction);
    const flows = ["ingest->idp", "process->idp", "serve->idp"];
    const byId = new Map(result.edges.map((e) => [e.id, e]));
    const rep = byId.get(flows[0]).data.route;
    assert.deepEqual(rep.crosscut, { flows });
    for (const id of flows.slice(1))
      assert.deepEqual(byId.get(id).data.route.crosscut, { drawnBy: flows[0] });
    // One straight segment across the gap, from the content's border to the bar's.
    assert.equal(rep.points.length, 2);
    const [a, b] = rep.points;
    const box = boxes(result.nodes);
    const c = content(box);
    const bar = box("identity");
    if (direction === "LR") {
      assert.equal(a.x, b.x);
      assert.equal(a.y, c.bottom);
      assert.equal(b.y, bar.y);
    } else {
      assert.equal(a.y, b.y);
      assert.equal(a.x, c.right);
      assert.equal(b.x, bar.x);
    }
    // One label, beside the route (DG-119: `LABEL_GAP` off its line, right of it in LR, above
    // or below it in TB), level with the gap the route crosses, and over no node.
    const l = rep.label;
    const ink = rep.labelInk;
    assert.ok(l);
    assert.ok(ink);
    assert.equal(crossesRoute(l, rep.points), false, "label across its line");
    if (direction === "LR") {
      assert.equal(ink.x, a.x + LABEL_GAP);
      assert.ok(ink.y >= c.bottom && ink.y + ink.height <= bar.y);
    } else {
      assert.ok(
        ink.y === a.y + LABEL_GAP || ink.y + ink.height === a.y - LABEL_GAP,
        JSON.stringify(ink),
      );
      assert.ok(
        ink.x < Math.max(a.x, b.x) && ink.x + ink.width > Math.min(a.x, b.x),
        JSON.stringify(ink),
      );
    }
    for (const id of ["ingest", "process", "serve", "idp"]) {
      const r = box(id);
      const over =
        l.x < r.x + r.w &&
        r.x < l.x + l.width &&
        l.y < r.y + r.h &&
        r.y < l.y + l.height;
      assert.equal(over, false, `label over ${id}`);
    }
    // Nor over the bar's header band, where its title is drawn.
    const head = { ...bar, h: ZONE_HEADER_HEIGHT };
    assert.equal(
      l.x < head.x + head.w &&
        head.x < l.x + l.width &&
        l.y < head.y + head.h &&
        head.y < l.y + l.height,
      false,
      "label over the bar's header",
    );
    // The route starts on the content's border, never on a member's box (RS-19 rule 2).
    for (const id of ["ingest", "process", "serve"]) {
      const r = box(id);
      const on =
        a.x >= r.x && a.x <= r.x + r.w && a.y >= r.y && a.y <= r.y + r.h;
      assert.equal(on, false, `route starts on ${id}`);
    }
    // The plan trace names the lift with its three flows.
    const lifted = result.plan.identity.find(
      (e) => e.rule === "crosscut.lifted",
    );
    assert.ok(lifted, "crosscut.lifted");
    for (const id of flows) assert.ok(lifted.detail.includes(`\`${id}\``), id);
    // The metrics count one route for the three, through no node.
    const geo = layoutGeometry(result.nodes);
    const lone = routeMetrics(
      result.edges.filter((e) => flows.includes(e.id)),
      geo,
    );
    assert.equal(lone.unroutedEdges, 0);
    assert.equal(lone.segmentsThroughNodes, 0);
    assert.equal(lone.bends, 0);
  });
}

test("lift LR: a label taller than the gap clears the bar's header band", async () => {
  // The canvas measures `AUTH` about 28 x 36: centred in the 24 px gap it would reach into
  // the bar's header, where its title is drawn. Only the cluster's top row is drawn (its ink,
  // 16 px, `labelInk`): beside the route that row sits in the gap, clear of the header, while
  // the cluster's empty rows below it may reach past the bar's border.
  const s = scene(CROSSCUT("after"));
  const result = await layoutDiagram(s.nodes, s.edges, {
    direction: "LR",
    noteAnchors: {},
    collapse: [],
    measureLabel: (data) =>
      data.label ? { width: 28, height: 36 } : undefined,
  });
  const box = boxes(result.nodes);
  const route = result.edges.find((e) => e.id === "ingest->idp").data.route;
  assert.deepEqual(route.crosscut, {
    flows: ["ingest->idp", "process->idp", "serve->idp"],
  });
  const l = route.label;
  const ink = route.labelInk;
  const head = { ...box("identity"), h: ZONE_HEADER_HEIGHT };
  assert.ok(l);
  assert.deepEqual(
    ink,
    { x: l.x, y: l.y, width: 28, height: 16 },
    "the drawn row is the cluster's top row",
  );
  assert.equal(
    ink.x < head.x + head.w &&
      head.x < ink.x + ink.width &&
      ink.y < head.y + head.h &&
      head.y < ink.y + ink.height,
    false,
    `label ${JSON.stringify(ink)} over the bar's header`,
  );
  assert.equal(crossesRoute(l, route.points), false, "label across its line");
  for (const id of ["ingest", "process", "serve", "idp"]) {
    const r = box(id);
    assert.equal(
      l.x < r.x + r.w &&
        r.x < l.x + l.width &&
        l.y < r.y + r.h &&
        r.y < l.y + l.height,
      false,
      `label over ${id}`,
    );
  }
});

for (const direction of ["LR", "TB"])
  test(`lift ${direction}: the one label sits beside its line, clear of it, every node and every header`, async () => {
    // The estimate (no DOM) and two sizes the canvas measures (a 36 px cluster, 16 px of ink).
    for (const measured of [undefined, [28, 36], [45, 36]]) {
      const s = scene(CROSSCUT("after"));
      const result = await layoutDiagram(s.nodes, s.edges, {
        direction,
        noteAnchors: {},
        collapse: [],
        ...(measured && {
          measureLabel: (data) =>
            data.label
              ? { width: measured[0], height: measured[1] }
              : undefined,
        }),
      });
      const why = `${direction} ${measured ?? "estimate"}`;
      const route = result.edges.find((e) => e.id === "ingest->idp").data.route;
      assert.equal(route.points.length, 2, why);
      const { label, labelInk: ink } = route;
      // Neither the cluster nor its drawn row crosses the route, and the row is beside it.
      assert.ok(label, why);
      assert.equal(crossesRoute(label, route.points), false, `${why}: label`);
      assert.ok(ink, why);
      assert.equal(crossesRoute(ink, route.points), false, `${why}: ink`);
      const [a] = route.points;
      const gap =
        direction === "LR"
          ? Math.min(Math.abs(ink.x - a.x), Math.abs(ink.x + ink.width - a.x))
          : Math.min(Math.abs(ink.y - a.y), Math.abs(ink.y + ink.height - a.y));
      assert.equal(gap, LABEL_GAP, `${why}: ${JSON.stringify(ink)}`);
      // The drawn row is clear of every node and of every zone's header band.
      const box = boxes(result.nodes);
      const over = (r) =>
        ink.x < r.x + r.w &&
        r.x < ink.x + ink.width &&
        ink.y < r.y + r.h &&
        r.y < ink.y + ink.height;
      for (const id of ["ingest", "process", "serve", "idp"])
        assert.equal(over(box(id)), false, `${why}: over ${id}`);
      for (const id of ["platform", "identity"])
        assert.equal(
          over({ ...box(id), h: ZONE_HEADER_HEIGHT }),
          false,
          `${why}: over ${id}'s header`,
        );
    }
  });

for (const direction of ["LR", "TB"])
  // DG-242 (owner decision 2026-10-25): a flow shows one small open circle where it leaves and
  // none where it arrives, so the lifted route has a dot at its content-border end only (DG-232
  // drew one at each end), and no node port lights for a flow any more.
  test(`lift ${direction}: one open circle where each drawn route leaves, none where it arrives`, async () => {
    // `serve` signs in first, so `serve->idp` draws the lift from the content's border.
    const s = scene(CROSSCUT("after"));
    s.edges = [...s.edges.slice(0, 2), ...s.edges.slice(2).reverse()];
    const result = await lay(s, direction);
    const byId = new Map(result.edges.map((e) => [e.id, e]));
    // No port lights for a flow: the edge draws its own circle.
    assert.equal(useConnectedPorts().size, 0, direction);
    const rep = byId.get("serve->idp").data.route;
    assert.deepEqual(rep.crosscut.flows, [
      "serve->idp",
      "process->idp",
      "ingest->idp",
    ]);
    // The lifted route: its circle at its first point (the content's border), none at the bar.
    assert.deepEqual(flowSourceDot(rep.points), rep.points[0], direction);
    // The absorbed flows draw nothing; the flows between the services leave from their start.
    for (const id of ["process->idp", "ingest->idp"])
      assert.equal(
        flowSourceDot(byId.get(id).data.route.points),
        undefined,
        id,
      );
    const own = byId.get("ingest->process").data.route.points;
    assert.deepEqual(flowSourceDot(own), own[0], direction);
    const markup = renderToStaticMarkup(
      createElement(
        "svg",
        null,
        createElement(FlowSourceDot, {
          at: flowSourceDot(rep.points),
          stroke: "var(--flow-edge)",
        }),
      ),
    );
    const dots = [...markup.matchAll(/<path [^>]*>/g)].map(([tag]) => tag);
    assert.equal(dots.length, 1, markup);
    const [start] = rep.points;
    // A ring of radius 3 round the first point, from theme tokens only.
    assert.ok(
      dots[0].includes(`d="M ${start.x - 3} ${start.y} a 3 3 0 1 0 6 0`),
      dots[0],
    );
    assert.ok(dots[0].includes('fill="var(--flow-node)"'), dots[0]);
    assert.ok(dots[0].includes('stroke="var(--flow-edge)"'), dots[0]);
  });

test("lift: written out of id order, the route's one label is the drawing flow's", async () => {
  // `serve`, `process`, `ingest`: the document's first flow draws the route, not the id-first.
  const s = scene(CROSSCUT("after"));
  s.edges = [...s.edges.slice(0, 2), ...s.edges.slice(2).reverse()];
  for (const direction of ["LR", "TB"]) {
    const result = await lay(s, direction);
    const groups = groupFlowLabels(result.edges);
    const drawsLabel = result.edges.filter(
      (e) =>
        !e.hidden &&
        e.data?.label &&
        !e.data.route?.crosscut?.drawnBy &&
        (!groups.has(e.id) || groups.get(e.id).ownerId === e.id),
    );
    assert.deepEqual(
      drawsLabel.map((e) => e.id),
      ["serve->idp"],
      direction,
    );
    assert.deepEqual(
      result.edges.find((e) => e.id === "serve->idp").data.route.crosscut,
      { flows: ["serve->idp", "process->idp", "ingest->idp"] },
    );
  }
});

for (const direction of ["LR", "TB"])
  test(`hops ${direction} (DG-235): a flow crossing the lifted route hops once; drawnBy flows none`, async () => {
    // `process` writes its sign-in first, so `process->idp` draws the lift; `serve -> ingest`
    // runs back round the content, through the gap the lifted route crosses, and shares no
    // end with the drawing flow.
    const s = scene(CROSSCUT("after"));
    s.edges = [
      edge("ingest", "process"),
      edge("process", "serve"),
      edge("process", "idp", "AUTH"),
      edge("ingest", "idp", "AUTH"),
      edge("serve", "idp", "AUTH"),
      edge("serve", "ingest"),
    ];
    const result = await lay(s, direction);
    const byId = new Map(result.edges.map((e) => [e.id, e.data.route]));
    assert.deepEqual(byId.get("process->idp").crosscut, {
      flows: ["process->idp", "ingest->idp", "serve->idp"],
    });
    const hopping = [...byId].filter(([, route]) => route?.hops?.length);
    assert.deepEqual(
      hopping.map(([id, route]) => [id, route.hops.length]),
      [[hopping[0]?.[0], 1]],
      JSON.stringify(hopping),
    );
    assert.ok(
      ["process->idp", "serve->ingest"].includes(hopping[0][0]),
      hopping[0][0],
    );
    for (const id of ["ingest->idp", "serve->idp"])
      assert.equal(byId.get(id).hops, undefined, id);
  });

test("focal (DG-231): a focal flow is not lifted with muted ones; a focal lift draws focal", async () => {
  const accent = (focal) => (e) =>
    e.target === "idp"
      ? {
          ...e,
          data: {
            ...e.data,
            ...(focal(e) ? { focal: true } : { muted: true }),
          },
        }
      : { ...e, data: { ...e.data, muted: true } };
  // `process` is focal: its flow keeps its own route, the other two lift together, muted.
  const one = scene(CROSSCUT("after"));
  one.edges = one.edges.map(accent((e) => e.source === "process"));
  const split = new Map((await lay(one, "LR")).edges.map((e) => [e.id, e]));
  assert.equal(split.get("process->idp").data.route?.crosscut, undefined);
  assert.deepEqual(split.get("ingest->idp").data.route.crosscut, {
    flows: ["ingest->idp", "serve->idp"],
  });
  assert.equal(split.get("ingest->idp").data.muted, true);
  // `idp` is focal: all three are focal and the drawing flow carries the accent.
  const all = scene(CROSSCUT("after"));
  all.edges = all.edges.map(accent(() => true));
  const lifted = (await lay(all, "LR")).edges.find(
    (e) => e.data.route?.crosscut?.flows,
  );
  assert.equal(lifted.data.route.crosscut.flows.length, 3);
  assert.equal(lifted.data.focal, true);
});

for (const direction of ["LR", "TB"])
  test(`lift ${direction}: with no free stretch of the border the route starts just off it`, async () => {
    // The content is one zone as wide as the bar: no gap between boxes on its border.
    const s = {
      nodes: [
        node("platform", undefined, {}, true),
        node("core", "platform", {}, true),
        node("ingest", "core"),
        node("serve", "core"),
        node("identity", "platform", CROSSCUT("after"), true),
        node("idp", "identity"),
      ],
      edges: [
        edge("ingest", "serve"),
        edge("ingest", "idp", "AUTH"),
        edge("serve", "idp", "AUTH"),
      ],
    };
    const result = await lay(s, direction);
    const rep = result.edges.find((e) => e.id === "ingest->idp").data.route;
    assert.deepEqual(rep.crosscut, { flows: ["ingest->idp", "serve->idp"] });
    const box = boxes(result.nodes);
    const [a] = rep.points;
    // Outside every member and the content's own box (`core`), by its own small margin.
    for (const id of ["core", "ingest", "serve"]) {
      const r = box(id);
      const on =
        a.x >= r.x && a.x <= r.x + r.w && a.y >= r.y && a.y <= r.y + r.h;
      assert.equal(on, false, `route starts on ${id}: ${JSON.stringify(a)}`);
    }
  });

test("lift: flows from the bar run from its border to the content's", async () => {
  const result = await lay(scene(CROSSCUT("after"), { into: false }), "LR");
  const rep = result.edges.find((e) => e.id === "idp->ingest").data.route;
  const box = boxes(result.nodes);
  assert.equal(rep.points[0].y, box("identity").y);
  assert.equal(rep.points[1].y, content(box).bottom);
});

test("lift: one flow alone keeps its own route; a different label is its own route", async () => {
  const s = scene(CROSSCUT("after"));
  s.edges = [
    edge("ingest", "process"),
    edge("process", "serve"),
    edge("ingest", "idp", "AUTH"),
  ];
  const single = await lay(s, "LR");
  assert.equal(
    single.edges.find((e) => e.id === "ingest->idp").data.route?.crosscut,
    undefined,
  );
  assert.equal(
    single.plan.identity.some((e) => e.rule === "crosscut.lifted"),
    false,
  );
  const t = scene(CROSSCUT("after"));
  t.edges[4] = edge("serve", "idp", "TOKEN");
  const mixed = await lay(t, "LR");
  const routes = new Map(mixed.edges.map((e) => [e.id, e.data.route]));
  assert.deepEqual(routes.get("ingest->idp").crosscut, {
    flows: ["ingest->idp", "process->idp"],
  });
  assert.equal(routes.get("serve->idp").crosscut, undefined);
});

test("without a crosscut, the same scene lays out exactly as before the key existed", async () => {
  // `layoutRole: support` and no role: no crosscut decision, no lift, no `route.crosscut`.
  for (const data of [{ layoutRole: "support" }, {}]) {
    const result = await lay(scene(data), "LR");
    assert.equal(
      Object.values(result.plan)
        .flat()
        .some((e) => e.rule.startsWith("crosscut.")),
      false,
    );
    assert.equal(
      result.edges.some((e) => e.data.route?.crosscut),
      false,
    );
    assert.equal(
      result.nodes.some((n) => n.id.startsWith("__crosscut")),
      false,
    );
  }
});

// ── Visual lens ─────────────────────────────────────────────────────────────────────────

test("visual lens: the crosscut's nodes are its control-plane band; others are not", () => {
  const lens = (identity, visual = "") => {
    const text = yaml(identity) + visual;
    const checked = checkText(text, ICON_NAMES);
    assert.deepEqual(errors(text), []);
    const result = resolveVisual(checked.ast, {
      components: checked.components,
    });
    assert.deepEqual(result.issues, []);
    return new Map(
      result.lens.boxes.flatMap((box) =>
        box.members.map((m) => [m.id, box.controlPlane === true]),
      ),
    );
  };
  const crosscut = lens("        layoutRole: crosscut");
  assert.equal(crosscut.get("idp"), true);
  for (const id of ["ingest", "process", "serve"])
    assert.equal(crosscut.get(id), false, id);
  // Without the role nothing is control plane unless written.
  assert.equal(lens("        layoutRole: support").get("idp"), false);
  // A hidden crosscut node stays hidden (no error, no band).
  const hidden = lens(
    "        layoutRole: crosscut",
    "visual:\n  hide: [idp]\n",
  );
  assert.equal(hidden.has("idp"), false);
});

// ── Advisory ────────────────────────────────────────────────────────────────────────────

test("advisory: a support zone every sibling uses is a crosscut candidate, with a patch", async () => {
  const advise = async (s, imported) => {
    const result = await lay(s, "LR");
    return layoutAdvisories({
      direction: "LR",
      nodes: result.nodes,
      edges: result.edges,
      labelSizes: result.labelSizes,
      ...(imported && { imported }),
    }).filter((a) => a.rule === "crosscut.candidate");
  };
  const [found, ...more] = await advise(scene({ layoutRole: "support" }));
  assert.equal(more.length, 0);
  assert.equal(found.id, "crosscut.candidate:identity");
  assert.equal(found.severity, "info");
  assert.match(found.message, /3 of them, 3 flows/);
  assert.deepEqual(found.patch, [
    { op: "set", target: "identity", key: "layoutRole", value: "crosscut" },
    { op: "set", target: "identity", key: "crosscut", value: "after" },
  ]);
  // Written `supports` is removed as well.
  const written = scene({ layoutRole: "support", supports: ["ingest"] });
  assert.deepEqual((await advise(written))[0].patch.at(-1), {
    op: "remove",
    target: "identity",
    key: "supports",
  });
  // Imported: the finding without a patch.
  const [bare] = await advise(
    scene({ layoutRole: "support" }),
    new Set(["identity"]),
  );
  assert.equal(bare.patch, undefined);
  // A sibling without a flow to it, an already crosscut zone, or no role: no finding.
  const partial = scene({ layoutRole: "support" });
  partial.edges = partial.edges.filter((e) => e.id !== "serve->idp");
  assert.deepEqual(await advise(partial), []);
  assert.deepEqual(await advise(scene(CROSSCUT())), []);
  assert.deepEqual(await advise(scene({})), []);
});

test("advisory: the patched YAML validates, as the unpatched did", async () => {
  // The patch applied to the text: `layoutRole: support` -> crosscut, `crosscut: after`.
  const before = yaml("        layoutRole: support");
  const after = yaml("        layoutRole: crosscut\n        crosscut: after");
  assert.deepEqual(errors(before), []);
  assert.deepEqual(errors(after), []);
});

// ── DG-241: the lifted route refits after a drag ─────────────────────────────────────────

/** The laid-out boxes as the canvas holds them ({x, y, width, height}), with `moved` shifted. */
const liveBoxes = (nodes, moved = {}) => {
  const box = boxes(nodes);
  return (id) => {
    const b = box(id);
    const [dx, dy] = moved[id] ?? [0, 0];
    return { x: b.x + dx, y: b.y + dy, width: b.w, height: b.h };
  };
};

for (const direction of ["LR", "TB"]) {
  test(`refit ${direction} (DG-241): the lifted route follows the bar and the members when they move`, async () => {
    const lr = direction === "LR";
    const result = await lay(scene(CROSSCUT("after")), direction);
    const rep = new Map(result.edges.map((e) => [e.id, e])).get("ingest->idp")
      .data.route;
    assert.deepEqual(rep.crosscutFit?.bar, "identity");
    // Nothing moved: the laid-out route itself, so the drawing is exactly as before.
    assert.equal(refitCrosscutRoute(rep, liveBoxes(result.nodes)), rep);
    const [a, b] = rep.points;
    const along = (p) => (lr ? p.x : p.y);
    const across = (p) => (lr ? p.y : p.x);
    // The bar dragged 40 px further out across the flow: the bar end follows it, the content
    // end stays on the content's border, the route keeps its place along the flow, and the
    // label moves across with the middle of the two ends.
    const out = lr ? [0, 40] : [40, 0];
    const barMoved = refitCrosscutRoute(
      rep,
      liveBoxes(result.nodes, { identity: out }),
    );
    const [a1, b1] = barMoved.points;
    assert.equal(across(a1), across(a));
    assert.equal(across(b1), across(b) + 40);
    assert.equal(along(a1), along(a));
    assert.equal(along(b1), along(a));
    const label = (r) => (lr ? r.label.y : r.label.x);
    assert.equal(label(barMoved), label(rep) + 20);
    // The whole parent dragged (every box 25 px along and 30 across): the route and its label
    // move with it, exactly.
    const all = lr ? [25, 30] : [30, 25];
    const everything = Object.fromEntries(
      ["identity", "ingest", "process", "serve"].map((id) => [id, all]),
    );
    const shifted = refitCrosscutRoute(
      rep,
      liveBoxes(result.nodes, everything),
    );
    assert.deepEqual(
      shifted.points,
      rep.points.map((p) => ({ x: p.x + all[0], y: p.y + all[1] })),
    );
    assert.equal(shifted.label.x, rep.label.x + all[0]);
    assert.equal(shifted.label.y, rep.label.y + all[1]);
    assert.equal(shifted.labelInk.x, rep.labelInk.x + all[0]);
    // The content's far member dragged out across the flow: the content end moves to the
    // content's new border, the route stays between that border and the bar's.
    const box = boxes(result.nodes);
    const c = content(box);
    const far = ["ingest", "process", "serve"].find((id) =>
      lr
        ? box(id).y + box(id).h === c.bottom
        : box(id).x + box(id).w === c.right,
    );
    const grown = refitCrosscutRoute(
      rep,
      liveBoxes(result.nodes, { [far]: lr ? [0, 10] : [10, 0] }),
    );
    assert.equal(across(grown.points[0]), across(a) + 10);
    assert.equal(across(grown.points[1]), across(b));
    // Never outside the stretch the content and the bar share, however far the members go.
    const away = Object.fromEntries(
      ["ingest", "process", "serve"].map((id) => [
        id,
        lr ? [5000, 0] : [0, 5000],
      ]),
    );
    const kept = refitCrosscutRoute(rep, liveBoxes(result.nodes, away));
    const bar = box("identity");
    const barEnd = lr ? bar.x + bar.w : bar.y + bar.h;
    assert.ok(
      along(kept.points[0]) <= barEnd - 12,
      JSON.stringify(kept.points),
    );
  });
}

test("refit (DG-241): a route that is no crosscut route, or a box off the canvas, is drawn as it is", async () => {
  const result = await lay(scene(CROSSCUT("after")), "LR");
  const rep = new Map(result.edges.map((e) => [e.id, e])).get("ingest->idp")
    .data.route;
  const plain = {
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
  };
  assert.equal(
    refitCrosscutRoute(plain, () => undefined),
    plain,
  );
  const live = liveBoxes(result.nodes, { identity: [0, 40] });
  assert.equal(
    refitCrosscutRoute(rep, (id) => (id === "identity" ? undefined : live(id))),
    rep,
  );
});

// ── DG-241: selection and story markers of the flows a lifted route draws ────────────────

test("lifted flows (DG-241): the route's other flows, in its order, with their selection, data and end titles", async () => {
  const result = await lay(scene(CROSSCUT("after")), "LR");
  const byId = new Map(
    result.edges.map((e) => [
      e.id,
      e.id === "serve->idp" ? { ...e, selected: true } : e,
    ]),
  );
  const rep = byId.get("ingest->idp");
  const titles = {
    ingest: "Ingest",
    process: "Process",
    serve: "Serve",
    idp: "IdP",
  };
  const flows = liftedFlows(
    rep.id,
    rep.data.route.crosscut.flows,
    (id) => byId.get(id),
    (id) => titles[id] ?? id,
  );
  assert.deepEqual(
    flows.map((f) => [f.id, f.selected, f.source, f.target]),
    [
      ["process->idp", false, "Process", "IdP"],
      ["serve->idp", true, "Serve", "IdP"],
    ],
  );
  assert.equal(flows[1].data, byId.get("serve->idp").data);
  // A flow that is no lifted route draws no others.
  assert.deepEqual(
    liftedFlows("x", undefined, () => undefined, String),
    [],
  );
  // Marker rows: the drawing flow's own markers first, then each lifted flow's in turn.
  const own = {
    walkthrough: [
      { number: 1, title: "a" },
      { number: 4, title: "b" },
    ],
  };
  const lifted = [
    { data: { step: 2 } },
    { data: {} },
    { data: { walkthrough: [{ number: 3, title: "c" }] } },
  ];
  assert.deepEqual(
    [0, 1, 2].map((i) => liftedMarkerRows(own, lifted, i)),
    [2, 3, 3],
  );
});

test("lifted route (DG-241): it is drawn selected when a flow it draws is selected", async () => {
  const result = await lay(scene(CROSSCUT("after")), "LR");
  const rep = result.edges.find((e) => e.id === "ingest->idp");
  const draw = (selectedId) => {
    const [first, last] = rep.data.route.points;
    return renderToStaticMarkup(
      createElement(
        ReactFlowProvider,
        {
          initialNodes: result.nodes,
          initialEdges: result.edges.map((e) =>
            e.id === selectedId ? { ...e, selected: true } : e,
          ),
        },
        createElement(
          "svg",
          null,
          createElement(DataFlowEdge, {
            id: rep.id,
            source: rep.source,
            target: rep.target,
            sourceX: first.x,
            sourceY: first.y,
            targetX: last.x,
            targetY: last.y,
            sourcePosition: "bottom",
            targetPosition: "top",
            data: rep.data,
            selected: false,
          }),
        ),
      ),
    );
  };
  const ring = /stroke="var\(--ring\)"|stroke:var\(--ring\)/;
  assert.equal(ring.test(draw(undefined)), false, "nothing selected");
  assert.equal(ring.test(draw("serve->idp")), true, "a lifted flow selected");
  assert.equal(ring.test(draw("logs->x")), false, "another flow selected");
});
