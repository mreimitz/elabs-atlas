import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { presenterMapModel, presenterMapTarget } = await server.ssrLoadModule(
  "/src/story-player/present/presenter-map-model.ts",
);
const { mapGraph } = await server.ssrLoadModule(
  "/src/story-studio/studio-model.ts",
);
const scene = (id, title = id) => ({
  id,
  title,
  status: "ok",
  type: "slide",
  documentId: "root",
  revisionId: "fixed",
  capabilities: ["show"],
  notes: "PRIVATE NOTES",
});
const manifest = {
  story: "root",
  title: "Story",
  resolvedAt: "now",
  revisionId: "fixed",
  scenes: [
    scene("a"),
    scene("b"),
    scene("linked/c"),
    { id: "hidden", status: "restricted", fallback: "" },
  ],
  sections: [
    {
      id: "linked",
      status: "ok",
      title: "Linked",
      parent: null,
      scenes: ["linked/c"],
      details: [],
      complete: null,
      documentId: "shared",
      revisionId: "fixed-shared",
    },
  ],
  routes: [
    {
      id: "main",
      title: "Main",
      default: true,
      stops: ["a", "b", "linked", "hidden"],
    },
  ],
  connections: [],
  diagnostics: [],
};
const source = {
  envelope: true,
  line: null,
  scenes: [{ id: "hidden", title: "SECRET TITLE", notes: "SECRET NOTE" }],
  sections: [
    {
      id: "owned",
      kind: "owned",
      title: "Owned",
      scenes: ["a", "b"],
      details: ["secret-absent"],
    },
  ],
  routes: [
    { id: "main", stops: ["owned", "linked", "hidden", "secret-absent"] },
  ],
  connections: [],
  layout: {},
  defaultRoute: "main",
};
test("presenter reuses studio model and lane with original owned groups plus runtime linked keys", () => {
  const model = presenterMapModel(manifest, "main", source);
  assert.deepEqual(model.route.stops, ["owned", "linked", "hidden"]);
  const graph = mapGraph(model, { collapsed: {}, focus: null });
  assert.ok(graph.cards.some((c) => c.id === "owned" && c.kind === "section"));
  assert.ok(graph.cards.some((c) => c.id === "linked" && c.kind === "section"));
  assert.equal(presenterMapTarget(model, "owned"), "a");
  assert.equal(presenterMapTarget(model, "linked"), "linked/c");
  assert.equal(presenterMapTarget(model, "b"), "b");
  assert.equal(presenterMapTarget(model, "missing"), null);
  const expanded = mapGraph(model, {
    collapsed: { linked: false },
    focus: null,
  });
  assert.ok(expanded.cards.some((c) => c.id === "linked/c"));
});
test("source metadata cannot replace revoked scene data or add unauthorized scenes", () => {
  const model = presenterMapModel(manifest, "main", source);
  const text = JSON.stringify(model);
  for (const secret of [
    "SECRET TITLE",
    "SECRET NOTE",
    "PRIVATE NOTES",
    "secret-absent",
  ])
    assert.equal(text.includes(secret), false, secret);
  assert.equal(
    model.story.scenes.find((s) => s.id === "hidden").title,
    "Content unavailable",
  );
  assert.deepEqual(
    model.story.sections.find((s) => s.id === "owned").details,
    [],
  );
});
test("missing root source still gives the actual studio lane from authorized session data", () => {
  const model = presenterMapModel(manifest, "main");
  assert.deepEqual(model.route.stops, ["a", "b", "linked", "hidden"]);
  assert.ok(mapGraph(model, { collapsed: {}, focus: null }).cards.length > 0);
});
