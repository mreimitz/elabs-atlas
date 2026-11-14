/**
 * DG-286 M5 — Add node here… (`src/state/element-edit.ts`, concept §10), against the real
 * diagram store, catalog and undo history: the modal opens on a draft the store never sees
 * (Cancel adds nothing); Save appends the node under an id derived from its final title and
 * unique in the text, as one undo step; on the sheet it goes into `nodes:`, in a zone into the
 * zone's `children`; under `layout: manual` the click becomes its position; a catalog pick
 * writes the ref and no title. The menu offers it on the sheet and in a zone, in edit mode, in
 * architecture diagrams only.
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
};
const { currentDocumentCatalog } = await server.ssrLoadModule(
  "/src/state/document-catalog.ts",
);
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "arch/add-node.yaml";
const SOURCE = `# A small system, as drawn for the add-node tests.
diagram: "1"
title: Shop
zones:
  - id: cloud
    title: Cloud # the hosted part
    children:
      - id: api
        title: API
nodes:
  - id: web
    title: Web
flows:
  - web -> api
`;

const MANUAL = `diagram: "1"
title: Shop
layout: manual
zones:
  - id: cloud
    title: Cloud
    position: { x: 40, y: 40 }
    children:
      - id: api
        title: API
        position: { x: 20, y: 40 }
nodes:
  - id: web
    title: Web
    position: { x: 400, y: 40 }
`;

function load(text) {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(text, path);
}

beforeEach(() => load(SOURCE));

api.installHistory();

function open(plan, supplied) {
  const { compiledText, compiled } = api.diagramStore.get();
  const opened = api.openNewNodeSession(compiledText, compiled, plan, supplied);
  assert.ok(opened, "the new node opens");
  return opened;
}

const blank = (place = {}) => ({
  into: null,
  ref: null,
  title: api.NEW_NODE_TITLE,
  ...place,
});

test("a blank node opens titled New node; the store is untouched until Save (Cancel adds nothing)", () => {
  const { id, session } = open(blank());
  assert.equal(id, "new-node");
  assert.equal(session.values.title, "New node");
  assert.equal(api.diagramStore.get().text, SOURCE);
  // Nothing to undo: opening the modal wrote no step.
  assert.equal(api.historyActions.undo(), false);
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("Save appends the node to nodes: under the id its final title gives; one undo removes it", () => {
  const plan = blank();
  const { session } = open(plan);
  const result = api.saveNewNode(plan, session, {
    ...session.values,
    title: "Payments",
  });
  assert.deepEqual(result, { kind: "saved", id: "payments" });
  const text = api.diagramStore.get().text;
  assert.equal(
    text,
    SOURCE.replace(
      "    title: Web\n",
      "    title: Web\n  - id: payments\n    title: Payments\n",
    ),
  );
  assert.ok(
    api.compileText(text).ast.nodes.some((node) => node.id === "payments"),
  );
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("the id is unique against every node and zone id", () => {
  const plan = blank();
  const { session } = open(plan);
  assert.equal(
    api.saveNewNode(plan, session, { ...session.values, title: "Web" }).id,
    "web-2",
  );
  const again = blank();
  const next = open(again);
  assert.equal(
    api.saveNewNode(again, next.session, {
      ...next.session.values,
      title: "Cloud",
    }).id,
    "cloud-2",
  );
});

test("in a zone the node goes into the zone's children; the zone's comment stays", () => {
  const plan = blank({ into: "cloud" });
  const { session } = open(plan);
  const result = api.saveNewNode(plan, session, {
    ...session.values,
    title: "Queue",
  });
  assert.equal(result.kind, "saved");
  const text = api.diagramStore.get().text;
  assert.equal(
    text,
    SOURCE.replace(
      "        title: API\n",
      "        title: API\n      - id: queue\n        title: Queue\n",
    ),
  );
  const zone = api
    .compileText(text)
    .ast.zones.find((one) => one.id === "cloud");
  assert.ok(zone, "the zone is still there");
});

test("under layout: manual the click is written as the position; under auto it is not", () => {
  load(MANUAL);
  const plan = blank({ into: "cloud", position: { x: 120.4, y: 79.6 } });
  const { session } = open(plan);
  api.saveNewNode(plan, session, { ...session.values, title: "Queue" });
  assert.equal(
    api.diagramStore.get().text,
    MANUAL.replace(
      "        position: { x: 20, y: 40 }\n",
      "        position: { x: 20, y: 40 }\n      - id: queue\n        title: Queue\n        position: { x: 120, y: 80 }\n",
    ),
  );

  load(SOURCE);
  const auto = blank({ position: { x: 10, y: 10 } });
  const opened = open(auto);
  api.saveNewNode(auto, opened.session, opened.session.values);
  assert.doesNotMatch(api.diagramStore.get().text, /position/);
});

test("a catalog pick writes the ref and no title; the entry supplies the title and the id", () => {
  const catalog = currentDocumentCatalog(SOURCE);
  const entry = catalog.get("aws/rds");
  assert.ok(entry, "the catalog has aws/rds");
  const supplied = api.catalogSupplies("node", entry, catalog);
  const plan = { into: null, ref: "catalog/aws/rds", title: supplied.title };
  const { session } = open(plan, supplied);
  assert.equal(api.diagramStore.get().text, SOURCE);
  const result = api.saveNewNode(plan, session, session.values, supplied);
  assert.equal(result.kind, "saved");
  const text = api.diagramStore.get().text;
  const added = text.slice(SOURCE.indexOf("flows:") - 1);
  assert.match(
    text,
    new RegExp(`- id: ${result.id}\\n    ref: catalog/aws/rds\\n`),
  );
  assert.doesNotMatch(added, /title:/);
  const drawn = api.compileText(text).ast.nodes.find((n) => n.id === result.id);
  assert.equal(drawn.title, supplied.title);
});

test("the menu offers Add node here… on the sheet and in a zone, in edit mode, in architecture only", async () => {
  await server.ssrLoadModule("/src/interaction/element-edit-modal.tsx");
  const { contextActionsFor } = await server.ssrLoadModule(
    "/src/interaction/context-actions.ts",
  );
  const offered = (target) =>
    contextActionsFor(target)
      .flatMap((group) => group.actions)
      .some((action) => action.id === "add-node");
  const sheet = { kind: "sheet", label: "Sheet" };
  const zone = { kind: "zone", label: "Cloud", id: "cloud" };
  const node = { kind: "node", label: "Web", id: "web" };
  assert.equal(offered(sheet), true);
  assert.equal(offered(zone), true);
  assert.equal(offered(node), false);

  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "view" } });
  assert.equal(offered(sheet), false);
  assert.equal(offered(zone), false);

  load(`diagram: "2"
kind: sequence
title: Checkout
participants:
  - id: web
    title: Web
  - id: api
    title: API
messages:
  - web -> api: order
`);
  assert.equal(api.drawnKind(api.diagramStore.get().compiled), "sequence");
  assert.equal(offered(sheet), false);
});
