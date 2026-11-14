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
const shape = await load("src/nodes/process/step-shape.ts");
const data = await load("src/nodes/process/process-data.ts");
const { StepNode } = await load("src/nodes/process/step-node.tsx");
const { LaneNode, PhaseNode } = await load("src/nodes/process/band-nodes.tsx");
const style = await load("src/edges/process-edge-style.ts");
const fixture = await load("src/galleries/process-gallery-fixture.ts");
const { archNodeTypes } = await load("src/nodes/node-types.ts");
const { archEdgeTypes } = await load("src/edges/edge-types.ts");
const { STEP_TYPES } = await load("src/spec/dialect/types.ts");
const { ReactFlowProvider } = await load("src/compat/flow/index.ts");
const { PROC_PORTS } = await load("src/spec/flow-spec/process.ts");

const tb = fixture.processGalleryFixtures.tb;
const lr = fixture.processGalleryFixtures.lr;
const stepOf = (id) => tb.nodes.find((n) => n.id === id);
const render = (node) =>
  renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      createElement(StepNode, { data: node.data, selected: false }),
    ),
  );

test("every step type has an outline and the fixture draws each one", () => {
  const seen = new Set(
    tb.nodes.filter((n) => n.type === "proc/step").map((n) => n.data.stepType),
  );
  assert.deepEqual([...seen].sort(), [...STEP_TYPES].sort());
  for (const type of STEP_TYPES) {
    const outline = shape.stepOutline(type, 120, 60);
    assert(outline.d || outline.kind === "ellipse", type);
  }
});

test("shapes follow the type: pill, diamond, wavy sheet, parallelogram, circle, bracket", () => {
  assert.match(
    shape.stepOutline("decision", 100, 60).d,
    /^M50 1.5L98.5 30L50 58.5L1.5 30Z$/,
  );
  assert.equal(
    shape.stepOutline("gateway", 40, 40).d,
    shape.stepOutline("decision", 40, 40).d,
  );
  assert.match(shape.stepOutline("document", 100, 60).d, /Q.*T/);
  assert.match(
    shape.stepOutline("data", 100, 60).d,
    /^M15.5 1.5H98.5L84.5 58.5H1.5Z$/,
  );
  assert.equal(shape.stepOutline("event", 40, 40).kind, "ellipse");
  assert.doesNotMatch(shape.stepOutline("annotation", 100, 60).d, /Z/);
  // A pill's radius is half its height (less the inset).
  assert.match(shape.stepOutline("start", 100, 40).d, /A18.5 18.5/);
  assert.match(shape.stepOutline("task", 100, 60).d, /A10 10/);
});

test("every outline sits half a stroke inside the box, so no paint leaves geometry.rect", () => {
  for (const type of STEP_TYPES) {
    const inset = shape.insetOf(type);
    assert(
      inset >= shape.STEP_STROKE[type] / 2,
      `${type}: inset ${inset} for stroke ${shape.STEP_STROKE[type]}`,
    );
    assert(inset >= 1.5, type);
  }
  // The heavy end border is the case: stroke 4 needs 2, not 1.5.
  assert.equal(shape.insetOf("end"), 2);
  assert.match(shape.stepOutline("end", 100, 40).d, /^M20 2H80A18 18/);
  const e = shape.stepOutline("event", 40, 40);
  assert.equal(e.cx - e.rx, 1.5, "an event's border stays inside");
  assert(e.cx - e.rx >= shape.STEP_STROKE.event / 2);
});

test("the document's wave stays inside the band the family reserves (DOC_WAVE_H = 10)", () => {
  assert.equal(shape.DOC_WAVE * 2, 10);
});

test("the gateway marker is × for exclusive and + for parallel", () => {
  const x = shape.gatewayMarker("exclusive", 48, 48);
  const plus = shape.gatewayMarker("parallel", 48, 48);
  assert.match(x, /^M[\d.]+ [\d.]+L[\d.]+ [\d.]+M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/);
  assert.match(plus, /H.*V/);
  assert.notEqual(x, plus);
});

test("a step renders its shape and the exact label lines in the role's type classes", () => {
  const html = render(stepOf("fit"));
  assert(html.includes('data-type="decision"'));
  assert(html.includes("Good fit?"));
  // The title is a step-role text: body size, medium weight, never px from the block.
  assert(html.includes("text-body font-medium"));
  assert.doesNotMatch(html, /font-size/);
  const review = render(stepOf("review"));
  assert(review.includes("Contract review"));
  assert(review.includes("proc-step-subprocess-marker"));
  assert(review.includes("proc-step-icon"));
  // An annotation's text is the regular-weight note role, starting at the bracket.
  const sla = render(stepOf("sla"));
  assert(sla.indexOf("Review takes") < sla.indexOf("up to 5 days"));
  assert(sla.includes("text-caption"));
  assert.doesNotMatch(sla, /font-medium/);
  assert(sla.includes("items-start"));
});

test("gateways carry the marker for their kind; the label sits outside the shape", () => {
  const parallel = render(stepOf("fork"));
  const exclusive = render(stepOf("paid"));
  assert(parallel.includes('data-gateway="parallel"'));
  assert(exclusive.includes('data-gateway="exclusive"'));
  assert(parallel.includes("proc-step-gateway-marker"));
  const g = stepOf("fork").data.geometry;
  assert(
    g.label.box.y >= g.rect.y + g.rect.height,
    "caption below the diamond",
  );
  assert(!render(stepOf("fit")).includes("proc-step-gateway-marker"));
  const event = render(stepOf("lost"));
  assert(event.includes("<ellipse"));
  assert(event.includes("proc-step-event-ring"));
  assert(render(stepOf("done")).includes('stroke-width="4"'));
  assert(render(stepOf("begin")).includes('stroke-width="1.5"'));
});

test("the focus ring and contour are sized from the border, so the visible band is equal on every shape", () => {
  const widths = (id) => {
    const html = render(stepOf(id));
    const contour = html.match(
      /data-slot="proc-step-contour"[^>]*stroke-width="([\d.]+)"/,
    );
    const ring = html.match(
      /data-slot="proc-step-ring"[^>]*stroke-width="([\d.]+)"/,
    );
    const border = html.match(
      /data-slot="proc-step-shape"[^>]*stroke-width="([\d.]+)"/,
    );
    return {
      contour: Number(contour[1]),
      ring: Number(ring[1]),
      border: Number(border[1]),
    };
  };
  for (const id of ["begin", "done", "fit", "lost", "qualify"]) {
    const w = widths(id);
    assert.equal((w.ring - w.border) / 2, 3, `${id}: ring band outside border`);
    assert.equal((w.contour - w.ring) / 2, 1.5, `${id}: contour beyond ring`);
  }
  // The heavy end border no longer swallows the ring.
  assert(widths("done").ring > widths("begin").ring);
});

test("steps render invisible, non-connectable handles for both ports (out:out, in:in)", () => {
  const html = render(stepOf("qualify"));
  for (const port of Object.keys(PROC_PORTS)) {
    assert(html.includes(`data-handleid="${port}:${port}"`), port);
  }
  const ids = new Set(
    tb.edges.flatMap((e) => [e.sourceHandle, e.targetHandle]),
  );
  assert.deepEqual([...ids].sort(), ["in:in", "out:out"]);
});

test("lane and phase bands draw header and title in the header role, with no ARIA of their own", () => {
  const lane = tb.nodes.find((n) => n.type === "proc/lane");
  const phase = tb.nodes.find((n) => n.type === "proc/phase");
  const laneHtml = renderToStaticMarkup(
    createElement(LaneNode, { data: lane.data }),
  );
  assert(laneHtml.includes("Sales"));
  assert(laneHtml.includes("proc-lane-icon"));
  assert(laneHtml.includes("pointer-events-none"));
  assert(laneHtml.includes("text-body font-semibold"));
  // The family centres a header's title block, so a wrapped title centres too.
  assert(laneHtml.includes("items-center text-center"));
  assert.doesNotMatch(
    laneHtml,
    /aria-(label|roledescription|describedby)|\srole=/,
    "no ARIA on a role-less wrapper",
  );
  const phaseHtml = renderToStaticMarkup(
    createElement(PhaseNode, { data: phase.data }),
  );
  assert(phaseHtml.includes("Intake"));
  assert(phaseHtml.includes("text-body font-semibold"));
  // The start rule AND the closing rule.
  assert.equal(phaseHtml.match(/data-slot="proc-phase-rule"/g).length, 2);
  const lanes = tb.nodes.filter((n) => n.type === "proc/lane");
  // DG-94 P4a polish: both grounds are tinted (a raised step always sits on a darker ground);
  // adjacent lanes still alternate between two tints.
  const tint = (n) =>
    /data-slot="proc-lane-band" class="[^"]*\b(bg-foreground\/\[[\d.]+\])/.exec(
      renderToStaticMarkup(createElement(LaneNode, { data: n.data })),
    )?.[1];
  assert.ok(tint(lanes[0]) && tint(lanes[1]), "both lanes are tinted");
  assert.notEqual(tint(lanes[0]), tint(lanes[1]));
  assert.equal(tint(lanes[0]), tint(lanes[2]));
});

// ── decorateProcessGraph ─────────────────────────────────────────────────────────────

const rawStep = (id, stepType, extra = {}) => ({
  id,
  type: "proc/step",
  position: { x: 0, y: 0 },
  data: { stepType, order: 0, ...extra },
});

test("decorateProcessGraph makes bands inert, role-less and nameless, and gives steps and edges names", () => {
  const nodes = [
    {
      id: "L",
      type: "proc/lane",
      position: { x: 0, y: 0 },
      ariaLabel: "stale",
      data: { title: "Sales", order: 0 },
    },
    {
      id: "P",
      type: "proc/phase",
      position: { x: 0, y: 0 },
      data: { title: "Intake", order: 0 },
    },
    rawStep("a", "task", { title: "Qualify", lane: "L", phase: "P" }),
    rawStep("s", "start", { lane: "L", phase: "P" }),
    rawStep("g", "gateway", { gateway: "parallel", lane: "L" }),
    rawStep("note", "annotation", { title: "SLA", lane: "L", phase: "P" }),
    { id: "other", type: "arch/service", position: { x: 0, y: 0 }, data: {} },
  ];
  const edges = [
    {
      id: "s->a",
      type: "proc/next",
      source: "s",
      target: "a",
      data: { order: 0 },
    },
    {
      id: "a->g",
      type: "proc/next",
      source: "a",
      target: "g",
      data: { order: 1, label: "Yes", condition: "ok" },
    },
    {
      id: "assoc:note->a",
      type: "proc/association",
      source: "note",
      target: "a",
      data: { order: 0 },
    },
    { id: "x", type: "default", source: "a", target: "g" },
  ];
  const out = data.decorateProcessGraph(nodes, edges);
  const byId = Object.fromEntries(out.nodes.map((n) => [n.id, n]));
  for (const id of ["L", "P"]) {
    const band = byId[id];
    assert.equal(band.selectable, false, id);
    assert.equal(band.focusable, false, id);
    assert.equal(band.draggable, false, id);
    assert.equal(band.style.pointerEvents, "none", id);
    assert.equal(band.ariaLabel, undefined, id);
    // The canvas would otherwise name the band from data.title; the wrapper's own attributes win.
    assert("aria-label" in band.domAttributes, id);
    assert.equal(band.domAttributes["aria-label"], undefined, id);
    assert.equal(band.ariaRole, "presentation", id);
    assert("aria-roledescription" in band.domAttributes);
    assert.equal(band.domAttributes["aria-roledescription"], undefined);
  }
  assert.equal(byId.L.zIndex, -1);
  assert.equal(byId.P.zIndex, -2);
  // Steps: type, title, lane, phase; untitled start and gateway still named.
  assert.equal(byId.a.ariaLabel, "Task: Qualify, Sales lane, Intake phase");
  assert.equal(byId.s.ariaLabel, "Start, Sales lane, Intake phase");
  assert.equal(byId.g.ariaLabel, "Gateway, parallel, Sales lane");
  assert.equal("draggable" in byId.a, false, "P4c: the canvas decides");
  assert.equal(byId.a.zIndex, 0);
  // Other node types pass through.
  assert.equal(byId.other, nodes[6]);
  const e = Object.fromEntries(out.edges.map((x) => [x.id, x]));
  assert.equal(e["s->a"].ariaLabel, "Start to Qualify");
  assert.equal(
    e["a->g"].ariaLabel,
    "Qualify to Gateway, parallel: Yes, when ok",
    "an untitled gateway is named by its type word",
  );
  assert.equal(e["assoc:note->a"].ariaLabel, "SLA is attached to Qualify");
  for (const id of ["s->a", "a->g", "assoc:note->a"]) {
    assert.equal(e[id].zIndex, 1, id);
    assert.equal(e[id].focusable, true, id);
  }
  assert.equal(e.x, edges[3]);
  // Pure.
  assert.equal(nodes[0].ariaLabel, "stale");
});

test("a step with only a lane (or only a phase) names just that one", () => {
  assert.equal(
    data.procStepAriaLabel(
      { stepType: "task", title: "A" },
      { phase: "Intake" },
    ),
    "Task: A, Intake phase",
  );
  assert.equal(data.procStepAriaLabel({ stepType: "end" }, {}), "End");
});

test("the gallery fixtures go through the same helper: names, inert bands, edge stacking", () => {
  const name = (id) => stepOf(id).ariaLabel;
  assert.equal(name("fit"), "Decision: Good fit?, Sales lane, Intake phase");
  assert.equal(
    name("fork"),
    "Gateway, parallel: In parallel, Legal lane, Fulfilment phase",
  );
  assert.equal(
    name("paid"),
    "Gateway, exclusive: Paid?, Finance lane, Fulfilment phase",
  );
  for (const node of tb.nodes.filter((n) => n.type !== "proc/step")) {
    assert.equal(node.style.pointerEvents, "none");
    assert.equal(node.selectable, false);
    assert.equal(node.focusable, false);
    assert.equal(node.ariaLabel, undefined);
  }
  assert.equal(tb.nodes.find((n) => n.type === "proc/phase").zIndex, -2);
  assert(tb.edges.every((e) => e.zIndex === 1 && e.focusable === true));
  assert.equal(
    lr.nodes.find((n) => n.id === "known").ariaLabel,
    "Decision: Known issue?, Triage lane, Report phase",
  );
});

test("next edges are named from source to target with the branch text", () => {
  assert.equal(
    style.procNextAriaLabel("Good fit?", "Contract review", { label: "Yes" }),
    "Good fit? to Contract review: Yes",
  );
  assert.equal(
    style.procNextAriaLabel("A", "B", { condition: "paid" }),
    "A to B: [paid]",
  );
  assert.equal(
    style.procNextAriaLabel("A", "B", { label: "No", default: true, step: 2 }),
    "A to B: No, default flow, walkthrough step 2",
  );
  assert.equal(style.procNextAriaLabel("A", "B", {}), "A to B");
  assert.equal(
    style.procNextAriaLabel("A", "B", { label: "Yes", condition: "ok" }),
    "A to B: Yes, when ok",
  );
  // The fixture exercises a label WITH a guard, and a guard alone.
  const find = (id) => tb.edges.find((e) => e.id === id);
  assert.equal(
    find("fit->draft").ariaLabel,
    "Good fit? to Draft contract: Yes, when score >= 7",
  );
  assert.equal(find("fit->draft").data.label, "Yes");
  assert.equal(find("fit->draft").data.condition, "score >= 7");
  assert.equal(find("paid->done").ariaLabel, "Paid? to Done: [settled]");
  assert.equal(find("paid->done").data.label, undefined);
  assert.deepEqual(find("paid->done").data.route.label.lines, ["[settled]"]);
  assert.equal(
    find("fit->lost").ariaLabel,
    "Good fit? to Lead lost: No, default flow",
  );
});

test("a guard is written out as a tooltip; a plain label needs none", () => {
  assert.equal(
    style.procNextTooltip({ label: "Yes", condition: "amount > 10k" }),
    "Yes, when amount > 10k",
  );
  assert.equal(style.procNextTooltip({ condition: "settled" }), "When settled");
  assert.equal(
    style.procNextTooltip({ label: "No", default: true }),
    "No, default flow",
  );
  // Standalone, "Default flow" starts a sentence; after other text it follows a comma.
  assert.equal(style.procNextTooltip({ default: true }), "Default flow");
  assert.equal(
    style.procNextTooltip({ condition: "late", default: true }),
    "When late, default flow",
  );
  assert.equal(style.procNextTooltip({ label: "Yes" }), undefined);
  assert.equal(style.procNextTooltip({}), undefined);
});

test("the default flow's slash is centred on the mark and tilted off the pinned angle", () => {
  // Down (90 degrees, clockwise from +x): the slash tilts 45 degrees off the line.
  const [a, b] = style.defaultSlash({ at: { x: 100, y: 50 }, angle: 90 });
  assert.equal((a.x + b.x) / 2, 100);
  assert.equal((a.y + b.y) / 2, 50);
  // 90 + 45 = 135 degrees: the slash direction, from the first end to the second.
  const dir = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  assert(Math.abs(dir - 135) < 0.5, `slash direction ${dir}`);
  // Rightwards (0 degrees) gives a different tilt than leftwards (180): the angle is used.
  const right = style.defaultSlash({ at: { x: 0, y: 0 }, angle: 0 });
  const left = style.defaultSlash({ at: { x: 0, y: 0 }, angle: 180 });
  assert.notEqual(right[0].y, left[0].y);
  // A zero-length first segment cannot lose the mark any more: it needs no segment.
  assert(style.defaultSlash({ at: { x: 5, y: 5 }, angle: 0 }));
  const marked = tb.edges.filter((e) => e.data.route?.defaultMark);
  assert.deepEqual(
    marked.map((e) => e.id),
    ["fit->lost"],
  );
  assert.equal(marked[0].data.route.defaultMark.angle, 90);
});

test("the default slash never reaches the branch label, which sits 4 px off the line", () => {
  // Perpendicular reach plus the half stroke is under the 4 px the family leaves.
  assert(style.SLASH_REACH < 4, `reach ${style.SLASH_REACH}`);
  // Whichever way the line runs, no end of the stroked slash is more than 4 px off the line.
  for (let angle = 0; angle < 360; angle += 15) {
    const [a, b] = style.defaultSlash({ at: { x: 0, y: 0 }, angle });
    const rad = (angle * Math.PI) / 180;
    const perp = (p) => Math.abs(-Math.sin(rad) * p.x + Math.cos(rad) * p.y);
    const reach = Math.max(perp(a), perp(b)) + style.SLASH_STROKE / 2;
    assert(reach < 4, `angle ${angle}: reach ${reach}`);
  }
  // The "Good fit?" No / default case (angle 180, leaving left): the label box is 4 px above the
  // line and spans the mark; the stroked slash stays outside it.
  const at = { x: 92, y: 100 };
  const [a, b] = style.defaultSlash({ at, angle: 180 });
  const box = { x: 60, y: 100 - 4 - 18, width: 50, height: 18 };
  const half = style.SLASH_STROKE / 2;
  const topMost = Math.min(a.y, b.y) - half;
  assert(
    topMost > box.y + box.height,
    `slash top ${topMost} vs label bottom ${box.y + box.height}`,
  );
  // The fixtures' own marks clear their label boxes.
  for (const f of [tb, lr]) {
    for (const edge of f.edges) {
      const route = edge.data.route;
      if (!route?.defaultMark || !route.label) continue;
      const [p, q] = style.defaultSlash(route.defaultMark);
      const lb = route.label.box;
      const xs = [p.x, q.x];
      const ys = [p.y, q.y];
      const hit =
        Math.max(...xs) + half > lb.x &&
        Math.min(...xs) - half < lb.x + lb.width &&
        Math.max(...ys) + half > lb.y &&
        Math.min(...ys) - half < lb.y + lb.height;
      assert(!hit, `${edge.id}: slash touches its label`);
    }
  }
});

test("the arrowhead keeps its full size and the last bend gives way; only a segment shorter than the head shrinks it", () => {
  const route = (stub) => [
    { x: 0, y: 0 },
    { x: 0, y: 100 },
    { x: stub, y: 100 },
  ];
  // A long last segment: full head, full radius.
  const long = style.routeNext(route(80));
  assert.equal(long.headLength, 10);
  assert.equal(long.lastRadius, 8);
  // P2's usual 14 px final stub: the head stays 10 px, the bend gives way to radius 4.
  const fourteen = style.routeNext(route(14));
  assert.equal(fourteen.headLength, 10);
  assert.equal(fourteen.lastRadius, 4);
  // 6 px, shorter than the head: no bend radius is left, the head shrinks to the segment.
  const six = style.routeNext(route(6));
  assert.equal(six.lastRadius, 0);
  assert.equal(six.headLength, 6);
  for (const [stub, r] of [
    [14, fourteen],
    [6, six],
    [80, long],
  ]) {
    // The head's base is at or past the arc end: stub - headLength >= lastRadius.
    assert(stub - r.headLength >= r.lastRadius - 1e-9, `stub ${stub}`);
    // The path ends at the base, on the last segment, never behind the corner.
    const end = r.path.match(/L([\d.-]+) ([\d.-]+)$/);
    assert.equal(Number(end[2]), 100, `stub ${stub} ends on the last segment`);
    assert(Math.abs(Number(end[1]) - (stub - r.headLength)) < 1e-9);
    // The tip is on the last point; the head is length x half-width in proportion 10 : 5.
    assert.deepEqual(r.head[1], { x: stub, y: 100 });
    assert(
      Math.abs(Math.abs(r.head[0].y - r.head[2].y) / 2 - r.headLength / 2) <
        1e-9,
    );
  }
  assert.match(long.path, /Q0 100 8 100/);
  assert.match(fourteen.path, /Q0 100 4 100/);
  assert.doesNotMatch(six.path, /Q/);
  // A straight route has no bend and a full head.
  const straight = style.routeNext([
    { x: 0, y: 0 },
    { x: 0, y: 50 },
  ]);
  assert.equal(straight.lastRadius, 0);
  assert.equal(straight.headLength, 10);
  assert.equal(style.routeNext([{ x: 1, y: 1 }]).path, "");
});

test("a zero-length last segment falls back to the last segment that has a length", () => {
  const r = style.routeNext([
    { x: 0, y: 0 },
    { x: 0, y: 100 },
    { x: 40, y: 100 },
    { x: 40, y: 100 },
  ]);
  assert.notEqual(r.path, "", "the edge does not vanish");
  assert.deepEqual(r.head[1], { x: 40, y: 100 });
  assert.equal(r.headLength, 10);
  assert.equal(r.lastRadius, 8);
  // Repeated points anywhere are dropped.
  const mid = style.routeNext([
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 60 },
  ]);
  assert.deepEqual(mid.head[1], { x: 0, y: 60 });
  // All points equal: nothing to draw.
  assert.equal(
    style.routeNext([
      { x: 3, y: 3 },
      { x: 3, y: 3 },
    ]).path,
    "",
  );
});

test("marketecture arrows keep their path byte for byte through the shared bend helper", async () => {
  const { roundedPath } = await load("src/edges/mk-arrow-edge.tsx");
  // The marketecture arrow's original bend loop, verbatim.
  const original = (points) => {
    const BEND = 8;
    if (points.length < 2) return "";
    let d = `M${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const at = points[i];
      const next = points[i + 1];
      const inLen = Math.hypot(at.x - prev.x, at.y - prev.y);
      const outLen = Math.hypot(next.x - at.x, next.y - at.y);
      const r = Math.min(BEND, inLen / 2, outLen / 2);
      if (r <= 0) {
        d += ` L${at.x} ${at.y}`;
        continue;
      }
      const a = {
        x: at.x - ((at.x - prev.x) / inLen) * r,
        y: at.y - ((at.y - prev.y) / inLen) * r,
      };
      const b = {
        x: at.x + ((next.x - at.x) / outLen) * r,
        y: at.y + ((next.y - at.y) / outLen) * r,
      };
      d += ` L${a.x} ${a.y} Q${at.x} ${at.y} ${b.x} ${b.y}`;
    }
    const last = points[points.length - 1];
    return `${d} L${last.x} ${last.y}`;
  };
  const routes = [
    [],
    [{ x: 1, y: 2 }],
    [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ],
    [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 14, y: 100 },
    ],
    [
      { x: 10.5, y: 4 },
      { x: 10.5, y: 77.25 },
      { x: 133.3, y: 77.25 },
      { x: 133.3, y: 5 },
      { x: 301, y: 5 },
    ],
    [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 6 },
    ],
  ];
  for (const points of routes)
    assert.equal(roundedPath(points), original(points), JSON.stringify(points));
});

test("text beside a small shape starts at it (TB), text below it centres (LR), text inside centres", () => {
  const rect = { x: 100, y: 100, width: 40, height: 40 };
  const right = { x: 146, y: 110, width: 60, height: 20 };
  const below = { x: 90, y: 146, width: 60, height: 20 };
  const inner = { x: 104, y: 110, width: 32, height: 20 };
  assert.equal(shape.labelAlign("gateway", rect, right), "start");
  assert.equal(shape.labelAlign("event", rect, right), "start");
  assert.equal(shape.labelAlign("gateway", rect, below), "center");
  assert.equal(shape.labelAlign("event", rect, below), "center");
  assert.equal(shape.labelAlign("task", rect, inner), "center");
  assert.equal(shape.labelAlign("annotation", rect, inner), "start");
  // The fixtures: the TB gateway caption sits right of it, the event's below it.
  const align = (id) => {
    const g = stepOf(id).data.geometry;
    return shape.labelAlign(stepOf(id).data.stepType, g.rect, g.label.box);
  };
  assert.equal(align("paid"), "start");
  assert.equal(align("fork"), "center");
  assert.equal(align("lost"), "center");
  assert(render(stepOf("paid")).includes("items-start"));
  assert(!render(stepOf("fork")).includes("items-start"));
});

test("one type word serves step names and edge endpoints", () => {
  assert.equal(data.stepTypeWord({ stepType: "task" }), "Task");
  assert.equal(
    data.stepTypeWord({ stepType: "gateway" }),
    "Gateway, exclusive",
  );
  assert.equal(
    data.stepTypeWord({ stepType: "gateway", gateway: "parallel" }),
    "Gateway, parallel",
  );
  assert.equal(data.procStepName({ stepType: "end" }), "End");
  assert.equal(data.procStepName({ stepType: "end", title: "Done" }), "Done");
});

test("every next route is orthogonal and every edge names the real step ports", () => {
  for (const f of [tb, lr]) {
    const ids = new Set(f.nodes.map((n) => n.id));
    for (const edge of f.edges) {
      assert(ids.has(edge.source) && ids.has(edge.target), edge.id);
      assert.equal(edge.sourceHandle, "out:out");
      assert.equal(edge.targetHandle, "in:in");
      const pts = edge.data.route.points;
      for (let i = 1; i < pts.length; i += 1)
        assert(
          pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y,
          `${edge.id} segment ${i}`,
        );
    }
  }
});

test("associations keep the compiled order beside the route", () => {
  const assoc = tb.edges.find((e) => e.type === "proc/association");
  assert.equal(assoc.data.order, 0);
  assert(assoc.data.route.points.length >= 2);
});

test("process types are registered for nodes and edges", () => {
  for (const key of ["proc/lane", "proc/phase", "proc/step"])
    assert(archNodeTypes[key], key);
  for (const key of ["proc/next", "proc/association"])
    assert(archEdgeTypes[key], key);
});

// DG-94 P4a refine 1: the next-edge view never throws on a label or mark it cannot draw (the
// old layout morph wrote a NaN rect without `lines` into `route.label`).
test("a next edge with a malformed label or mark draws its line and skips what it cannot draw", async () => {
  const { ProcNextEdgeView } = await load("src/edges/process-edge.tsx");
  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 80 },
  ];
  const draw = (route) =>
    renderToStaticMarkup(
      createElement(
        ReactFlowProvider,
        null,
        createElement(
          "svg",
          null,
          createElement(ProcNextEdgeView, {
            id: "e",
            source: "a",
            target: "b",
            data: { route, order: 0 },
          }),
        ),
      ),
    );
  for (const label of [
    { x: NaN, y: NaN, width: NaN, height: NaN },
    { lines: ["Yes"], box: { x: NaN, y: 0, width: 10, height: 10 } },
    { lines: "Yes", box: { x: 0, y: 0, width: 10, height: 10 } },
  ]) {
    let html = "";
    assert.doesNotThrow(() => {
      html = draw({ points, sourceSide: "bottom", targetSide: "top", label });
    }, JSON.stringify(label));
    assert.match(html, /data-slot="proc-next"/);
    assert.doesNotMatch(html, /NaN/);
  }
  const html = draw({
    points,
    sourceSide: "bottom",
    targetSide: "top",
    defaultMark: { at: { x: NaN, y: 4 }, angle: 90 },
  });
  assert.doesNotMatch(html, /NaN|proc-next-default-mark/);
});

// DG-94 P4a refine 2: both process edge views read their route through route-geometry, so a
// route without points, with one point or with a NaN point draws nothing and never throws.
test("process edge views draw nothing for a route they cannot read", async () => {
  const { ProcNextEdgeView, ProcAssociationEdgeView } = await load(
    "src/edges/process-edge.tsx",
  );
  for (const View of [ProcNextEdgeView, ProcAssociationEdgeView])
    for (const route of [
      undefined,
      {},
      { points: "0,0" },
      { points: [{ x: 0, y: 0 }] },
      {
        points: [
          { x: 0, y: 0 },
          { x: NaN, y: 3 },
        ],
      },
    ]) {
      let html = "x";
      assert.doesNotThrow(
        () => {
          html = renderToStaticMarkup(
            createElement(
              ReactFlowProvider,
              null,
              createElement(
                "svg",
                null,
                createElement(View, {
                  id: "e",
                  source: "a",
                  target: "b",
                  data: { route, order: 0 },
                }),
              ),
            ),
          );
        },
        `${View.name} ${JSON.stringify(route)}`,
      );
      assert.equal(
        html,
        "<svg></svg>",
        `${View.name} ${JSON.stringify(route)}`,
      );
    }
});

// DG-94 P4a refine 2: an SVG drop shadow cannot take `--shadow-xs` itself (box-shadow syntax:
// a spread and a list), so the step lift is `--shadow-xs` layer by layer with the token's own
// ink variables and offsets, and each blur converted: `drop-shadow()`'s third length is a
// standard deviation, half a box-shadow blur radius. A retune of the token fails here.
test("the step lift is the shadow-xs token as drop shadows: same offsets and inks, half the blur", async () => {
  const { STEP_LIFT } = await load("src/nodes/process/step-node.tsx");
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(
    new URL(
      "../../node_modules/@elabs-ai/components-tokens/dist/themes.css",
      import.meta.url,
    ),
    "utf8",
  );
  const token = /--shadow-xs:\s*([^;]+);/.exec(css)?.[1];
  assert.ok(token, "the token is in the design system");
  const px = (length) => {
    const m = /^(-?[\d.]+)(px)?$/.exec(length);
    assert.ok(m, `a length: ${length}`);
    return Number(m[1]);
  };
  const boxLayers = token
    .split(/,(?![^(]*\))/)
    .map((layer) => layer.trim().split(/\s+/))
    .map(([x, y, blur, spread, ink]) => {
      assert.equal(spread, "0", "a drop shadow has no spread");
      return { x: px(x), y: px(y), blur: px(blur), ink };
    });
  const filter = /^\[filter:(.*)\]$/.exec(STEP_LIFT)?.[1];
  assert.ok(filter, "an arbitrary filter class");
  const dropLayers = [
    ...filter.matchAll(
      /drop-shadow\(([^_]+)_([^_]+)_([^_]+)_(var\([^)]+\))\)/g,
    ),
  ].map(([, x, y, deviation, ink]) => ({
    x: px(x),
    y: px(y),
    deviation: px(deviation),
    ink,
  }));
  assert.equal(
    dropLayers.length,
    boxLayers.length,
    "one drop shadow per layer",
  );
  boxLayers.forEach((layer, i) => {
    const drop = dropLayers[i];
    assert.equal(drop.x, layer.x, `layer ${i} x`);
    assert.equal(drop.y, layer.y, `layer ${i} y`);
    assert.equal(drop.ink, layer.ink, `layer ${i} ink`);
    assert.equal(
      drop.deviation,
      layer.blur / 2,
      `layer ${i}: half the blur radius`,
    );
  });
});

test("DG-286: every lane's header strip takes the pointer, so a right-click there opens the lane's menu; the band stays inert", () => {
  const lane = tb.nodes.find(
    (n) => n.type === "proc/lane" && n.data.ref === undefined,
  );
  assert.ok(lane, "the fixture has a lane without a reference");
  const html = renderToStaticMarkup(
    createElement(LaneNode, { data: lane.data }),
  );
  const header = /<div data-slot="proc-lane-header" class="([^"]*)"/.exec(html);
  assert.ok(header, "the lane draws its header strip");
  assert.match(header[1], /\bpointer-events-auto\b/);
  // The focus ring stays a referenced lane's (DG-115): this lane is no tab stop.
  assert.doesNotMatch(header[1], /focus-ring/);
  const band = /<div data-slot="proc-lane-band" class="([^"]*)"/.exec(html);
  assert.ok(band, "the lane draws its band");
  assert.doesNotMatch(band[1], /pointer-events-auto/);
  assert.match(html, /^<div class="pointer-events-none relative"/);
});
