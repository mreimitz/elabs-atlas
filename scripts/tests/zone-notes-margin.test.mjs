// DG-118 C — `notes: inside | margin` on a zone. `margin` draws the notes on the zone's direct
// children outside its box, before its leading border in the parent's flow (left in LR, above
// in TB), so they take no room inside the zone. `inside` (the default) is unchanged.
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
const { placeNotesBeside } = await load("layout/place-notes.ts");
const { checkText } = await load("spec/check-text.ts");
const { checkArchYaml } = await load("spec/dialect/index.ts");
const { compileArch } = await load("spec/compile/compile-arch.ts");
const { ICON_NAMES } = await load("icons/icon-names.ts");

const yaml = (notes) => `diagram: "1"
title: Margin notes
direction: LR
zones:
  - id: app
    owner: customer${notes ? `\n    notes: ${notes}` : ""}
    children:
      - id: api
        type: service
nodes:
  - id: users
    type: actor
flows:
  - from: users
    to: api
notes:
  - at: api
    text: A long note that explains what the api does in more words than fit.
  - at: app
    text: On the zone itself.
`;

test("validation: inside and margin pass, anything else is not-in-enum", () => {
  for (const value of [undefined, "inside", "margin"]) {
    const errors = checkText(yaml(value), ICON_NAMES).issues.filter(
      (i) => i.severity === "error",
    );
    assert.deepEqual(errors, [], String(value));
  }
  const bad = checkText(yaml("tooltip"), ICON_NAMES).issues.filter(
    (i) => i.severity === "error",
  );
  assert.equal(bad.length, 1);
  assert.equal(bad[0].code, "not-in-enum");
  assert.match(bad[0].path, /zones\[0\]\.notes/);
});

test("the zone key does not clash with the root notes list", () => {
  const parsed = checkArchYaml(yaml("margin"), ICON_NAMES);
  assert.equal(parsed.ast.zones[0].notes, "margin");
  assert.equal(parsed.ast.notes.length, 2);
  assert.equal(checkArchYaml(yaml(), ICON_NAMES).ast.zones[0].notes, undefined);
});

test("the schemas list the zone key with its values and default", () => {
  for (const file of [
    "arch-diagram.v1.schema.json",
    "arch-diagram.v2.schema.json",
  ]) {
    const text = readFileSync(`${root}schema/${file}`, "utf8");
    const schema = JSON.parse(text);
    const zone = Object.values(schema.$defs).find(
      (def) => def.properties?.arrangement && def.properties?.notes?.enum,
    );
    assert.ok(zone, file);
    assert.deepEqual(zone.properties.notes.enum, ["inside", "margin"]);
    assert.equal(zone.properties.notes.default, "inside");
  }
});

test("compile: a margin note belongs to the zone's parent; inside and default keep the zone", () => {
  const parentOf = (notes) => {
    const parsed = checkArchYaml(yaml(notes), ICON_NAMES);
    const { spec, view } = compileArch(parsed.ast, parsed.components);
    const by = new Map(spec.nodes.map((n) => [n.id, n]));
    return {
      onApi: by.get("note:0").parent,
      onZone: by.get("note:1").parent,
      zone: by.get("app").data.notes,
      anchors: view.noteAnchors,
    };
  };
  const margin = parentOf("margin");
  assert.equal(margin.onApi, undefined);
  assert.equal(margin.onZone, undefined);
  assert.equal(margin.zone, "margin");
  assert.deepEqual(margin.anchors, { "note:0": "api", "note:1": "app" });
  for (const value of [undefined, "inside"]) {
    const inside = parentOf(value);
    assert.equal(inside.onApi, "app");
    assert.equal(inside.zone, undefined);
  }
});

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
const note = (id, parentId, width = 360, height = 120) => ({
  ...node(id, parentId),
  type: "arch/note",
  data: { title: id, text: id },
  width,
  height,
  measured: { width, height },
});
const edge = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  sourceHandle: "out:out",
  targetHandle: "in:in",
  data: { kind: "data" },
});
/** `users → app{api}`, a long note on `api`: in the zone (inside) or its parent (margin). */
const scene = (mode, outer) => {
  const zoneData = mode ? { notes: mode } : {};
  const nodes = [
    ...(outer ? [node("outer", undefined, {}, true)] : []),
    node("users", outer ? "outer" : undefined),
    node("app", outer ? "outer" : undefined, zoneData, true),
    node("api", "app"),
    note("note:0", mode === "margin" ? (outer ? "outer" : undefined) : "app"),
  ];
  return { nodes, edges: [edge("users", "api")] };
};
const absolute = (nodes) => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const at = (n) => {
    let x = n.position.x,
      y = n.position.y;
    for (let p = byId.get(n.parentId); p; p = byId.get(p.parentId)) {
      x += p.position.x;
      y += p.position.y;
    }
    const width = n.width ?? n.measured?.width ?? 0;
    const height = n.height ?? n.measured?.height ?? 0;
    return { x, y, width, height };
  };
  return new Map(nodes.map((n) => [n.id, at(n)]));
};
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

test("plan trace: margin sits in the margin, inside reserves an envelope", () => {
  const trace = (mode) =>
    planArchitectureLayout(scene(mode).nodes, scene(mode).edges, {
      direction: "LR",
      noteAnchors: { "note:0": "api" },
      collapsedHeaderWidth: () => 0,
    });
  const margin = trace("margin");
  const entry = margin.trace.app.find((e) => e.rule === "notes.margin");
  assert.ok(entry, JSON.stringify(margin.trace));
  assert.match(entry.detail, /`note:0` sits in the margin left of the zone/);
  assert.ok(!margin.trace.app.some((e) => e.rule === "notes.envelope"));
  assert.ok(!margin.constraints.main.some((n) => n.id === "note:0"));
  assert.equal(margin.constraints.annotations.active, true);
  for (const mode of [undefined, "inside"]) {
    const inside = trace(mode);
    assert.ok(inside.trace.app.some((e) => e.rule === "notes.envelope"));
    assert.ok(!inside.trace.app.some((e) => e.rule === "notes.margin"));
  }
  const tb = planArchitectureLayout(
    scene("margin").nodes,
    scene("margin").edges,
    {
      direction: "TB",
      noteAnchors: { "note:0": "api" },
      collapsedHeaderWidth: () => 0,
    },
  );
  assert.match(
    tb.trace.app.find((e) => e.rule === "notes.margin").detail,
    /above the zone.*TB flow/,
  );
});

for (const direction of ["LR", "TB"])
  for (const outer of [false, true])
    test(`${direction}${outer ? " nested" : ""}: margin keeps the zone small and the note outside, before its leading border`, async () => {
      const run = async (mode) => {
        const { nodes, edges } = scene(mode, outer);
        const result = await layoutDiagram(nodes, edges, {
          direction,
          noteAnchors: { "note:0": "api" },
          collapse: [],
        });
        return { result, box: absolute(result.nodes) };
      };
      const inside = await run(undefined);
      const margin = await run("margin");
      const axis = direction === "LR" ? "height" : "width";
      const zoneIn = inside.box.get("app"),
        zoneOut = margin.box.get("app"),
        noteBox = margin.box.get("note:0");
      if (process.env.DEBUG_LAYOUT)
        console.log(
          `${direction}${outer ? " nested" : ""}: app inside ${Math.round(zoneIn.width)}x${Math.round(zoneIn.height)}, margin ${Math.round(zoneOut.width)}x${Math.round(zoneOut.height)}`,
        );
      // The note no longer widens the zone or deepens it across the flow.
      assert.ok(zoneOut.width < zoneIn.width, "narrower");
      assert.ok(zoneOut[axis] < zoneIn[axis], `smaller ${axis}`);
      assert.ok(!overlaps(noteBox, zoneOut), "note outside the zone");
      assert.ok(!overlaps(noteBox, margin.box.get("users")), "clear of users");
      // Before the leading border: left of it in LR, above it in TB.
      if (direction === "LR") assert.ok(noteBox.x + noteBox.width <= zoneOut.x);
      else assert.ok(noteBox.y + noteBox.height <= zoneOut.y);
      if (outer) {
        const frame = margin.box.get("outer");
        assert.ok(
          noteBox.x >= frame.x &&
            noteBox.y >= frame.y &&
            noteBox.x + noteBox.width <= frame.x + frame.width &&
            noteBox.y + noteBox.height <= frame.y + frame.height,
          "the parent frame holds the margin note",
        );
      }
      // The flow is still routed by ELK, and its route stays clear of the margin note.
      const route = margin.result.edges.find((e) => e.id === "users->api").data
        .route;
      assert.ok(route?.points.length >= 2, "routed");
      for (let i = 1; i < route.points.length; i++) {
        const a = route.points[i - 1],
          b = route.points[i];
        const segment = {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.max(Math.abs(a.x - b.x), 0.01),
          height: Math.max(Math.abs(a.y - b.y), 0.01),
        };
        assert.ok(!overlaps(segment, noteBox), `segment ${i} crosses the note`);
      }
    });

test("default and `inside` lay out identically", async () => {
  const run = async (mode) => {
    const { nodes, edges } = scene(mode);
    const result = await layoutDiagram(nodes, edges, {
      direction: "LR",
      noteAnchors: { "note:0": "api" },
      collapse: [],
    });
    return result.nodes.map((n) => [n.id, n.position, n.width, n.height]);
  };
  assert.deepEqual(await run("inside"), await run(undefined));
});

test("manual layout: a margin note goes before the zone's leading border", () => {
  const place = (direction) =>
    placeNotesBeside(
      [
        {
          ...node("app", undefined, { notes: "margin" }, true),
          position: { x: 400, y: 200 },
        },
        { ...node("api", "app"), position: { x: 24, y: 64 } },
        note("note:0", undefined, 200, 100),
      ],
      { "note:0": "api" },
      direction,
    ).find((n) => n.id === "note:0").position;
  assert.deepEqual(place("LR"), { x: 400 - 24 - 200, y: 200 });
  assert.deepEqual(place("TB"), { x: 400, y: 200 - 24 - 100 });
});

test("publishing keeps the zone key, so the viewer lays out the same margin", async () => {
  const { sanitizePublishedText } = await load("viewer/manifest.ts");
  const published = sanitizePublishedText(yaml("margin"));
  const parsed = checkArchYaml(published, ICON_NAMES);
  assert.equal(parsed.ast.zones[0].notes, "margin");
  const { spec } = compileArch(parsed.ast, parsed.components);
  assert.equal(spec.nodes.find((n) => n.id === "note:0").parent, undefined);
});

test("a folded margin zone keeps its notes visible, before the folded box", async () => {
  const { nodes, edges } = scene("margin");
  const result = await layoutDiagram(nodes, edges, {
    direction: "LR",
    noteAnchors: { "note:0": "api" },
    collapse: ["app"],
  });
  const box = absolute(result.nodes);
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  assert.ok(byId.get("api").hidden);
  assert.ok(!byId.get("note:0").hidden);
  const zone = box.get("app"),
    noteBox = box.get("note:0");
  assert.ok(!overlaps(noteBox, zone), JSON.stringify([zone, noteBox]));
  assert.ok(!overlaps(noteBox, box.get("users")));
  assert.ok(noteBox.x + noteBox.width <= zone.x);
  assert.ok(
    result.plan.app.some((e) => e.rule === "notes.margin"),
    JSON.stringify(result.plan),
  );
});
