import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = (path) =>
  runnerImport(`${root}src/${path}`, {
    root,
    configFile: false,
    logLevel: "error",
  }).then((result) => result.module);
const api = await load("state/diagram-store.ts");
const zoneMode = await load("nodes/zone-mode.ts");
const yaml = `diagram: "1"
zones:
  - id: site
    title: Site
    children:
      - id: nested
        kind: cluster
        title: Nested
        children:
          - id: app
            title: App
nodes:
  - id: user
    title: User
flows:
  - user -> app: request
`;

// Owner decisions 2026-10-08 (passive frames) and 2026-10-10 (active by the header in edit
// mode): the COMPILE always draws a passive zone; the canvas lifts it in edit mode only.
test("compiled nested and collapsed zone frames are passive while their children remain selectable", () => {
  for (const text of [
    yaml,
    yaml.replace("title: Nested", "title: Nested\n        collapsed: true"),
  ]) {
    api.diagramActions.loadText(text);
    const { compiled } = api.diagramStore.get();
    assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
    for (const id of ["site", "nested"]) {
      const zone = compiled.graph.nodes.find((node) => node.id === id);
      assert.equal(zone.selectable, false);
      assert.equal(zone.focusable, false);
      assert.equal(zone.draggable, false);
      assert.equal(zone.connectable, false);
      assert.equal(zone.style.pointerEvents, "none");
    }
    assert.notEqual(
      compiled.graph.nodes.find((node) => node.id === "app").selectable,
      false,
    );
  }
});

test("edit mode activates authored zones by their header; view mode puts them back", () => {
  api.diagramActions.loadText(yaml);
  const passive = api.diagramStore.get().compiled.graph.nodes;
  const active = zoneMode.withZoneMode(passive, true);
  assert.notEqual(active, passive);
  for (const id of ["site", "nested"]) {
    const zone = active.find((node) => node.id === id);
    assert.equal(zone.selectable, true);
    assert.equal(zone.focusable, true);
    assert.equal(zone.draggable, true);
    assert.equal(zone.dragHandle, zoneMode.ZONE_DRAG_HANDLE);
    // The body stays a pass-through: children remain the click targets.
    assert.equal(zone.style.pointerEvents, "none");
  }
  // Idempotent, so `setNodes` is a no-op on a second pass.
  assert.equal(zoneMode.withZoneMode(active, true), active);
  const back = zoneMode.withZoneMode(
    active.map((node) =>
      node.id === "site" ? { ...node, selected: true } : node,
    ),
    false,
  );
  const site = back.find((node) => node.id === "site");
  assert.equal(site.selectable, false);
  assert.equal(site.draggable, false);
  assert.equal(site.selected, false);
  assert.equal("dragHandle" in site, false);
  assert.equal(zoneMode.withZoneMode(back, false), back);
});

test("an expanded reference's inner zone stays passive in edit mode", () => {
  const inner = {
    id: "ref.inner",
    type: "arch/zone",
    data: { title: "Inner", kind: "generic", owner: "customer", inner: true },
    position: { x: 0, y: 0 },
    selectable: false,
    draggable: false,
    focusable: false,
    style: { pointerEvents: "none" },
  };
  assert.equal(zoneMode.zoneActivatable(inner), false);
  const input = [inner];
  const out = zoneMode.withZoneMode(input, true);
  assert.equal(out, input);
  assert.equal(out[0].draggable, false);
});

test("YAML and canvas selection activate a zone in edit mode only", () => {
  api.diagramActions.loadText(yaml);
  // Through `api`: a second runnerImport root would hold its own copy of the switch.
  api.setZoneEditing(true);
  try {
    for (const origin of ["canvas", "editor"]) {
      api.diagramActions.select("site", origin);
      assert.equal(api.diagramStore.get().selectedId, "site");
      api.diagramActions.select(null, origin);
    }
  } finally {
    api.setZoneEditing(false);
  }
  api.diagramActions.select("site", "editor");
  assert.equal(api.diagramStore.get().selectedId, null);
});

test("outside edit mode, canvas and YAML selection cannot activate a zone; nodes and connections still select", () => {
  api.diagramActions.loadText(yaml);
  const edgeId = api.diagramStore.get().compiled.graph.edges[0].id;
  for (const origin of ["canvas", "editor"]) {
    for (const id of ["app", edgeId]) {
      api.diagramActions.select(id, origin);
      assert.equal(api.diagramStore.get().selectedId, id);
      api.diagramActions.select("site", origin);
      assert.equal(api.diagramStore.get().selectedId, null);
    }
  }
  assert.equal(api.diagramStore.get().text, yaml);
});
