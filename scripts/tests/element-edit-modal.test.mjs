/**
 * DG-286 M1 — the element edit modal's model (`src/state/element-edit.ts`) against the real
 * diagram store and undo history: the patch from staged values, the byte-exact save that keeps
 * comments and key order, one undo step per Save, the conflict and gone checks, the discard
 * (dirty) logic, the delete count and sentence, Edit diagram…'s top-level writes, and the guard
 * (an explicit Save passes the lens and story part only; `setText` stays guarded).
 */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
globalThis.Element = class Element {};
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  documentElement: {
    getAttribute: () => null,
    setAttribute() {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
  },
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
const server = await ssrTestServer(root);
after(() => server.close());
const api = {
  ...(await server.ssrLoadModule("/src/state/history.ts")),
  ...(await server.ssrLoadModule("/src/state/diagram-store.ts")),
  ...(await server.ssrLoadModule("/src/state/compile-text.ts")),
  ...(await server.ssrLoadModule("/src/state/element-edit.ts")),
  ...(await server.ssrLoadModule("/src/routes/use-hash.ts")),
  ...(await server.ssrLoadModule("/src/spec/dialect/definitions.ts")),
};
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "architecture/edit-modal.yaml";
const SOURCE = `# The shop, as drawn for the edit modal tests.
diagram: "1"
title: Shop # the shop's name
direction: LR

zones:
  - id: cloud
    title: Cloud
    children:
      - id: api
        title: API # keep this comment
        subtitle: Edge
      - id: db
        type: datastore
        title: Orders DB
nodes:
  - id: user
    type: actor
    title: Shopper
flows:
  - user -> api: browse
  - from: api
    to: db
    label: writes # the write path
  - api -> db: { label: reads, kind: request }
`;

const compiled = (text = api.diagramStore.get().text) => api.compileText(text);
const edgeId = (c, from, to, label) =>
  c.spec.edges.find(
    (edge) =>
      edge.source === from &&
      edge.target === to &&
      (label === undefined || edge.data?.label === label),
  )?.id;

/** The lines of `after` that differ from `before` (same line count assumed when equal). */
function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) out.push([a[i], b[i]]);
  }
  return out;
}

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

test("every field key is in its definition, and every select offers exactly the definition's values", () => {
  for (const [kind, fields] of Object.entries(api.EDIT_FIELDS)) {
    const def = api.EDIT_DEFS[kind];
    const all = new Map();
    for (const group of def.groups)
      for (const [key, f] of Object.entries(group.fields)) all.set(key, f);
    for (const [key, f] of Object.entries(def.fields)) if (f) all.set(key, f);
    for (const field of fields) {
      const [head, sub] = field.key.split(".");
      const f = all.get(head);
      assert.ok(f, `${kind}.${field.key} is a definition field`);
      if (field.control !== "select") continue;
      const enumOf = (x) =>
        x?.kind === "enum" ? x.values : x?.type === "enum" ? x.values : null;
      let values = sub ? enumOf(f.fields?.[sub]) : enumOf(f);
      if (kind === "diagram" && field.key === "legend")
        values = f.variants?.find((v) => enumOf(v))?.values ?? values;
      if (values === null || values === undefined) continue;
      const offered = field.options.map((o) => o.value);
      const expected = [...values].filter(
        (v) =>
          !(kind === "node" && field.key === "layoutRole" && v === "crosscut"),
      );
      assert.deepEqual(
        [...offered].sort(),
        [...expected].sort(),
        `${kind}.${field.key} offers the definition's values`,
      );
    }
  }
});

test("labels are plain: no dialect grammar or roadmap codes", () => {
  const texts = [];
  for (const fields of Object.values(api.EDIT_FIELDS))
    for (const f of fields) {
      texts.push(f.label, f.help ?? "");
      for (const o of f.options ?? []) texts.push(o.label);
    }
  for (const text of texts) {
    assert.doesNotMatch(text, /\b(DG|RS)-\d+/, text);
    assert.doesNotMatch(text, /\b(ref|layoutRole|labelMode|nodeStyle):/, text);
  }
});

test("a node session stages values; only a real change is dirty", () => {
  const c = compiled();
  const session = api.openEditSession(SOURCE, c, {
    kind: "element",
    id: "api",
  });
  assert.equal(session.kind, "node");
  assert.equal(session.values.title, "API");
  assert.equal(session.values.type, "service", "the definition default");
  assert.equal(api.isDirty(session, { ...session.values }), false);
  assert.equal(
    api.isDirty(session, { ...session.values, title: "Gateway" }),
    true,
  );
  assert.equal(
    api.isDirty(session, { ...session.values, title: "API" }),
    false,
  );
  assert.deepEqual(
    api.elementPatch(session, { ...session.values, title: "Gateway" }),
    {
      title: "Gateway",
    },
  );
  assert.deepEqual(
    api.elementPatch(session, { ...session.values, subtitle: "" }),
    { subtitle: undefined },
    "an emptied field removes its key",
  );
  assert.deepEqual(
    api.elementPatch(session, { ...session.values, parent: "elsewhere" }),
    {},
    "a key the modal has no field for is never written",
  );
});

test("a save is byte-exact: only the changed key's line changes, comments and order stay", () => {
  const c = compiled();
  const session = api.openEditSession(SOURCE, c, {
    kind: "element",
    id: "api",
  });
  const next = api.stagedText(SOURCE, c, session, {
    ...session.values,
    subtitle: "Public edge",
  });
  assert.deepEqual(changedLines(SOURCE, next), [
    ["        subtitle: Edge", "        subtitle: Public edge"],
  ]);
  const titled = api.stagedText(SOURCE, c, session, {
    ...session.values,
    title: "Gateway",
  });
  assert.deepEqual(changedLines(SOURCE, titled), [
    [
      "        title: API # keep this comment",
      "        title: Gateway # keep this comment",
    ],
  ]);
  const added = api.stagedText(SOURCE, c, session, {
    ...session.values,
    status: "degraded",
  });
  assert.equal(
    added,
    SOURCE.replace(
      "        subtitle: Edge\n",
      "        subtitle: Edge\n        status: degraded\n",
    ),
    "a new key goes after the entry's last key",
  );
});

test("a connection in shorthand and object form saves its label exactly", () => {
  const c = compiled();
  const objectId = edgeId(c, "api", "db", "writes");
  const session = api.openEditSession(SOURCE, c, {
    kind: "element",
    id: objectId,
  });
  assert.equal(session.kind, "flow");
  assert.equal(session.values.label, "writes");
  const next = api.stagedText(SOURCE, c, session, {
    ...session.values,
    label: "stores",
  });
  assert.deepEqual(changedLines(SOURCE, next), [
    [
      "    label: writes # the write path",
      "    label: stores # the write path",
    ],
  ]);
  const short = edgeId(c, "user", "api");
  const s2 = api.openEditSession(SOURCE, c, { kind: "element", id: short });
  assert.equal(s2.values.label, "browse");
  const n2 = api.stagedText(SOURCE, c, s2, { ...s2.values, label: "shops" });
  assert.deepEqual(changedLines(SOURCE, n2), [
    ["  - user -> api: browse", "  - user -> api: shops"],
  ]);
  assert.equal(api.compileText(n2).ok, true);
});

test("Save is one applyEdit and one undo step, also right after typing", () => {
  const c = compiled();
  api.editActions.applyEdit((text) => text.replace("Shopper", "Buyer"));
  assert.equal(api.historyCounts().undo, 1);
  const session = api.openEditSession(api.diagramStore.get().text, c, {
    kind: "element",
    id: "api",
  });
  const result = api.saveEditSession(session, {
    ...session.values,
    title: "Gateway",
  });
  assert.deepEqual(result, { kind: "saved" });
  assert.equal(api.historyCounts().undo, 2, "the Save is its own step");
  assert.match(
    api.diagramStore.get().text,
    /title: Gateway # keep this comment/,
  );
  assert.equal(api.historyActions.undo(), true);
  assert.equal(
    api.diagramStore.get().text,
    SOURCE.replace("Shopper", "Buyer"),
    "one undo takes back the whole Save and nothing else",
  );
});

test("an unchanged Save writes nothing and adds no step", () => {
  const session = api.openEditSession(SOURCE, compiled(), {
    kind: "element",
    id: "api",
  });
  assert.deepEqual(api.saveEditSession(session, { ...session.values }), {
    kind: "unchanged",
  });
  assert.equal(api.historyCounts().undo, 0);
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("Save refuses when the element changed or went while the modal was open", () => {
  const session = api.openEditSession(SOURCE, compiled(), {
    kind: "element",
    id: "api",
  });
  api.editActions.applyEdit((text) =>
    text.replace("subtitle: Edge", "subtitle: Changed"),
  );
  const changed = api.diagramStore.get().text;
  assert.equal(
    api.sessionState(changed, compiled(changed), session),
    "conflict",
  );
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, title: "X" }),
    {
      kind: "conflict",
    },
  );
  assert.equal(api.diagramStore.get().text, changed, "nothing written");
  // Reload: a new session on the new text takes the new values.
  const reloaded = api.openEditSession(
    changed,
    compiled(changed),
    session.target,
  );
  assert.equal(reloaded.values.subtitle, "Changed");
  assert.deepEqual(
    api.saveEditSession(reloaded, { ...reloaded.values, title: "X" }),
    {
      kind: "saved",
    },
  );

  // An edit elsewhere is no conflict.
  const s2 = api.openEditSession(api.diagramStore.get().text, compiled(), {
    kind: "element",
    id: "db",
  });
  api.editActions.applyEdit((text) => text.replace("Shopper", "Buyer"));
  assert.equal(
    api.sessionState(api.diagramStore.get().text, compiled(), s2),
    "current",
  );

  const c = compiled();
  api.editActions.deleteElements(["db"], []);
  const gone = api.diagramStore.get().text;
  assert.equal(api.sessionState(gone, compiled(gone), s2), "gone");
  assert.deepEqual(api.saveEditSession(s2, { ...s2.values, title: "Y" }), {
    kind: "gone",
  });
  assert.ok(c, "compiled before delete");
});

test("the delete confirm counts what goes with the element; delete is one undo step", () => {
  const c = compiled();
  assert.deepEqual(api.deleteConsequences(c, "api"), {
    nested: 0,
    connections: 3,
    notes: 0,
  });
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, "api")),
    "3 connections to it are deleted too. You can undo this.",
  );
  assert.deepEqual(api.deleteConsequences(c, "cloud"), {
    nested: 2,
    connections: 3,
    notes: 0,
  });
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, "cloud")),
    "2 elements inside it and 3 connections to it are deleted too. You can undo this.",
  );
  assert.equal(
    api.deleteDescription({ nested: 0, connections: 1, notes: 0 }),
    "1 connection to it is deleted too. You can undo this.",
  );
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, edgeId(c, "user", "api"))),
    "You can undo this.",
  );

  assert.equal(api.deleteEditTarget(c, "api"), true);
  const after = api.diagramStore.get().text;
  assert.doesNotMatch(after, /id: api|user -> api|api -> db|from: api/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("Edit diagram… writes top-level keys exactly, the style map included", () => {
  const c = compiled();
  const session = api.openEditSession(SOURCE, c, { kind: "diagram" });
  assert.equal(session.values.title, "Shop");
  assert.equal(session.values.direction, "LR");
  assert.equal(session.values.legend, "auto");
  assert.equal(session.values["style.technical"], "inherit");

  const titled = api.stagedText(SOURCE, c, session, {
    ...session.values,
    title: "Store",
  });
  assert.deepEqual(changedLines(SOURCE, titled), [
    ["title: Shop # the shop's name", "title: Store # the shop's name"],
  ]);
  const both = api.stagedText(SOURCE, c, session, {
    ...session.values,
    nodeStyle: "card",
    "style.technical": "atlas-clean",
  });
  assert.equal(
    both,
    SOURCE.replace(
      "title: Shop # the shop's name\n",
      "title: Shop # the shop's name\nnodeStyle: card\nstyle: { technical: atlas-clean }\n",
    ),
    "new root keys go after the title; a new style map is one flow map",
  );
  assert.equal(api.compileText(both).ok, true);

  // An existing style map changes in place; clearing its last key removes it.
  const s2 = api.openEditSession(both, api.compileText(both), {
    kind: "diagram",
  });
  assert.equal(s2.values["style.technical"], "atlas-clean");
  const visual = api.stagedText(both, api.compileText(both), s2, {
    ...s2.values,
    "style.visual": "marketecture",
  });
  assert.match(
    visual,
    /style: \{ technical: atlas-clean, visual: marketecture \}/,
  );
  const cleared = api.stagedText(both, api.compileText(both), s2, {
    ...s2.values,
    "style.technical": "inherit",
  });
  assert.equal(
    cleared,
    SOURCE.replace(
      "title: Shop # the shop's name\n",
      "title: Shop # the shop's name\nnodeStyle: card\n",
    ),
  );

  const legend = api.stagedText(SOURCE, c, session, {
    ...session.values,
    legend: "none",
  });
  assert.match(legend, /^legend: none$/m);
  const layout = api.stagedText(SOURCE, c, session, {
    ...session.values,
    direction: "TB",
  });
  assert.deepEqual(changedLines(SOURCE, layout), [
    ["direction: LR", "direction: TB"],
  ]);
});

test("the guard: an explicit Save passes the lens and story part only; setText stays guarded", () => {
  lensStore.set({ ...lensStore.get(), target: "visual", position: 1 });
  api.diagramActions.setText(`${SOURCE}# typed\n`);
  assert.equal(
    api.diagramStore.get().text,
    SOURCE,
    "setText refuses in the visual lens",
  );
  assert.equal(
    api.editActions.applyEdit((t) => `${t}# x\n`),
    false,
    "an ordinary edit refuses",
  );
  assert.equal(api.diagramTextChangeable(), false);
  assert.equal(api.authoredTextChangeable(), true);
  const session = api.openEditSession(SOURCE, compiled(), {
    kind: "element",
    id: "api",
  });
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, title: "Lens" }),
    {
      kind: "saved",
    },
  );

  lensStore.set({ ...lensStore.get(), target: "technical", position: 0.5 });
  api.diagramActions.setText(`${SOURCE}# typed\n`);
  assert.doesNotMatch(
    api.diagramStore.get().text,
    /# typed/,
    "a lens switch refuses typing",
  );

  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  window.location.hash = api.toHash({ kind: "view", path });
  assert.equal(api.authoredTextChangeable(), false, "a view route refuses");
  const s2 = api.openEditSession(api.diagramStore.get().text, compiled(), {
    kind: "element",
    id: "db",
  });
  assert.deepEqual(api.saveEditSession(s2, { ...s2.values, title: "No" }), {
    kind: "failed",
  });
  window.location.hash = api.toHash({ kind: "doc", path, into: ["api"] });
  assert.equal(
    api.authoredTextChangeable(),
    false,
    "a drilled-into part refuses",
  );
  assert.deepEqual(api.saveEditSession(s2, { ...s2.values, title: "No" }), {
    kind: "failed",
  });
  assert.doesNotMatch(api.diagramStore.get().text, /title: No/);
});

test("the preview is the element alone and compiles: node, zone with stand-ins, connection with ends", () => {
  const c = compiled();
  const node = api.openEditSession(SOURCE, c, { kind: "element", id: "api" });
  const nodeText = api.previewText(SOURCE, c, node, {
    ...node.values,
    title: "Live",
  });
  const nodePreview = api.compileText(nodeText);
  assert.equal(nodePreview.ok, true, nodeText);
  assert.deepEqual(
    nodePreview.ast.nodes.map((n) => [n.id, n.title]),
    [["api", "Live"]],
  );

  const zone = api.openEditSession(SOURCE, c, { kind: "element", id: "cloud" });
  const zonePreview = api.compileText(
    api.previewText(SOURCE, c, zone, zone.values),
  );
  assert.equal(zonePreview.ok, true);
  assert.deepEqual(
    zonePreview.ast.zones.map((z) => z.id),
    ["cloud"],
  );
  assert.deepEqual(zonePreview.ast.nodes.map((n) => n.id).sort(), [
    "api",
    "db",
  ]);

  const flow = api.openEditSession(SOURCE, c, {
    kind: "element",
    id: edgeId(c, "api", "db", "writes"),
  });
  const flowText = api.previewText(SOURCE, c, flow, {
    ...flow.values,
    label: "stores",
  });
  const flowPreview = api.compileText(flowText);
  assert.equal(flowPreview.ok, true, flowText);
  assert.deepEqual(
    flowPreview.ast.nodes.map((n) => [n.id, n.title]),
    [
      ["api", "API"],
      ["db", "Orders DB"],
    ],
  );
  assert.equal(flowPreview.ast.flows[0].label, "stores");
  assert.equal(api.diagramStore.get().text, SOURCE, "a preview writes nothing");
});

test("tabs: an empty tab is hidden; integers are checked", () => {
  const c = compiled();
  const flow = api.openEditSession(SOURCE, c, {
    kind: "element",
    id: edgeId(c, "api", "db", "writes"),
  });
  assert.equal(
    api.visibleTabs("flow", flow.values).includes("reference"),
    false,
  );
  assert.deepEqual(api.visibleTabs("node", {}), [
    "content",
    "appearance",
    "reference",
    "layout",
    "technical",
  ]);
  assert.equal(api.visibleTabs("diagram", {}).includes("reference"), false);
  assert.equal(api.tabLabel("diagram", "layout"), "Layout");
  assert.equal(
    api.integerProblem({ min: 1, max: 999 }, "0"),
    "Enter a whole number from 1 to 999.",
  );
  assert.equal(
    api.integerProblem({ min: 1, max: 999 }, "2.5"),
    "Enter a whole number from 1 to 999.",
  );
  assert.equal(api.integerProblem({ min: 1, max: 999 }, "3"), null);
  assert.equal(api.integerProblem({ min: 1 }, ""), null);
});

test("the menu: Edit… first and Delete… in the edit group, Edit diagram… on the sheet, edit mode only", async () => {
  await server.ssrLoadModule("/src/interaction/element-edit-modal.tsx");
  const { contextActionsFor } = await server.ssrLoadModule(
    "/src/interaction/context-actions.ts",
  );
  const { compositePreview } = await server.ssrLoadModule(
    "/src/interaction/composite-state.ts",
  );
  const edit = (target) =>
    contextActionsFor(target)
      .find((group) => group.group === "edit")
      ?.actions.map((action) => [action.id, action.label]) ?? [];
  const node = { kind: "node", label: "API", id: "api" };
  const zone = { kind: "zone", label: "Cloud", id: "cloud" };
  const flow = {
    kind: "flow",
    label: "writes",
    id: edgeId(compiled(), "api", "db", "writes"),
  };
  const sheet = { kind: "sheet", label: "Sheet" };
  const element = [
    ["edit-element", "Edit…"],
    ["delete-element", "Delete…"],
  ];
  assert.deepEqual(edit(node), element);
  // DG-286 M5: Add node here… on the sheet and in a zone, last in the group.
  const addNode = ["add-node", "Add node here…"];
  assert.deepEqual(edit(zone), [...element, addNode]);
  assert.deepEqual(edit(flow), element);
  assert.deepEqual(edit(sheet), [["edit-diagram", "Edit diagram…"], addNode]);
  assert.deepEqual(edit({ kind: "area", label: "Area" }), []);

  // Every lens and story position.
  lensStore.set({ ...lensStore.get(), target: "visual", position: 1 });
  assert.deepEqual(edit(node), element);
  // The visual lens draws boxes: a box of one member stands for that element (Edit… and
  // Delete… open on `api`, not on the box id); an unknown box or an aggregated visual flow
  // stands for no authored element, so neither is offered there.
  assert.deepEqual(
    edit({ kind: "node", label: "API", id: "box:api" }),
    element,
  );
  assert.deepEqual(edit({ kind: "node", label: "?", id: "box:nowhere" }), []);
  assert.deepEqual(
    edit({ kind: "flow", label: "browse", id: "flow:box:user->box:api" }),
    [],
  );
  const { authoredIdOf } = await server.ssrLoadModule(
    "/src/interaction/element-lookup.ts",
  );
  assert.equal(authoredIdOf("box:api"), "api");
  assert.equal(authoredIdOf("api"), "api");
  assert.equal(authoredIdOf("box:nowhere"), undefined);
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });

  // An element inside an expanded component: Edit… (it opens read-only), no Delete….
  compositePreview.set({
    path,
    graph: null,
    view: {
      inner: { "api.inner": { component: "parts/c.yaml", id: "inner" } },
    },
  });
  assert.deepEqual(edit({ kind: "node", label: "Inner", id: "api.inner" }), [
    ["edit-element", "Edit…"],
  ]);
  compositePreview.set({ path: null, graph: null, view: null });

  // View mode, presenting, a view route and a drilled-into part: none of them.
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "view" } });
  assert.deepEqual(edit(node), []);
  assert.deepEqual(edit(sheet), []);
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  window.location.hash = `${api.toHash({ kind: "doc", path })}&present`;
  assert.deepEqual(edit(node), []);
  window.location.hash = api.toHash({ kind: "view", path });
  assert.deepEqual(edit(node), []);
  window.location.hash = api.toHash({ kind: "doc", path, into: ["api"] });
  assert.deepEqual(edit(sheet), []);
});

test("the menu's heading names a visual box by the element it stands for, never by its id", async () => {
  const { lookupElement } = await server.ssrLoadModule(
    "/src/interaction/element-lookup.ts",
  );
  const { resolveDiagramTarget } = await server.ssrLoadModule(
    "/src/interaction/context-targets.ts",
  );
  // The technical id keeps the drawn node's own type and title.
  const technical = lookupElement("api", false);
  assert.equal(technical.label, "API");
  // The visual box `box:api` holds `api` alone: the same type and title as the element.
  assert.deepEqual(lookupElement("box:api", false), technical);
  // The heading reads the target's label: right-clicking the box's DOM node.
  const hit = {
    getAttribute: (name) => (name === "data-id" ? "box:api" : null),
    classList: { contains: (name) => name === "react-flow__node" },
  };
  const target = resolveDiagramTarget({ closest: () => hit }, lookupElement);
  assert.equal(target.id, "box:api");
  assert.equal(target.label, "API");
  // An id that is no element and no box stays unknown.
  assert.equal(lookupElement("box:nowhere", false), undefined);
});

test("a chosen icon reads by the name the icon chooser shows, not by its key", async () => {
  const { iconName } = await server.ssrLoadModule(
    "/src/interaction/element-edit-modal.tsx",
  );
  const { currentCatalog } = await server.ssrLoadModule(
    "/src/catalog/catalog-bundle.ts",
  );
  // Choosing a catalog entry writes the icon it draws with; the field names that entry.
  const entry = [...currentCatalog().values()].find(
    (item) => item.icon === "aws/glue",
  );
  assert.ok(entry, "the catalog draws an entry with aws/glue");
  assert.equal(iconName("aws/glue"), entry.label);
  // An entry's own reference reads by its name too.
  assert.equal(iconName(entry.name), entry.label);
  // A key no entry knows reads as its last part in words.
  assert.equal(iconName("example/made-up-icon"), "Made up icon");
});

test("the preview's title block counts nodes as the canvas does: no zone frame, no note", async () => {
  const { liveSourceLine } = await server.ssrLoadModule(
    "/src/panes/live-view.tsx",
  );
  const { archNodeCount } = await server.ssrLoadModule(
    "/src/nodes/arch-node-data.ts",
  );
  // SOURCE: one zone (cloud), three boxes (api, db, user), three flows; plus a note on api.
  const text = `${SOURCE}notes:\n  - at: api\n    text: Behind the gateway\n`;
  const c = api.compileText(text);
  assert.equal(c.ok, true);
  const types = c.graph.nodes.map((node) => node.type);
  assert.ok(types.includes("arch/zone") && types.includes("arch/note"), types);
  assert.equal(archNodeCount(c.graph.nodes), 3);
  assert.equal(liveSourceLine(c), "Live · 3 nodes · 3 flows");
});
