/**
 * DG-116 criterion 8 — Edit's expand and collapse on a host of another kind's diagram
 * (`editActions.setExpand`, against the real diagram store): it writes `expand: true` on the
 * host's own entry or removes the key, and leaves every other line of the text (comments
 * included) exactly as it was. An architecture node keeps writing through the inspector path.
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
  ...(await server.ssrLoadModule("/src/state/component-files.ts")),
  ...(await server.ssrLoadModule("/src/routes/use-hash.ts")),
};
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const EDGE =
  'diagram: "2"\ntitle: Edge\nnodes:\n  - {id: lb}\n  - {id: api}\nflows: ["lb -> api"]\n';
api.putComponentFiles(new Map([["edge.yaml", { text: EDGE, mtime: 1 }]]));
api.installHistory();

const HOSTS = {
  sequence: {
    id: "g",
    text: `# Sign-in, drawn for the expand toggle.
diagram: "2"
kind: sequence
participants:
  - {id: u} # the user
  - id: g
    title: Gate
    ref: ws/edge # the edge tier
messages:
  - u -> g: hi
`,
  },
  tree: {
    id: "br",
    text: `diagram: "2"
kind: tree
nodes:
  - id: root
    children:
      - id: br # a branch
        ref: ws/edge
      - x
`,
  },
  erd: {
    id: "customers",
    text: `diagram: "2"
kind: erd
entities:
  - name: customers # people
    ref: ws/edge
    columns:
      - {name: id, type: int, pk: true}
`,
  },
  marketecture: {
    id: "t",
    text: `diagram: "2"
kind: marketecture
regions:
  - id: main
    type: panel
    children:
      - id: t
        label: Tile # the tile
        ref: ws/edge
`,
  },
  process: {
    id: "sub",
    text: `diagram: "2"
kind: process
lanes:
  - {id: l1, title: Ops}
steps:
  - {id: s, type: start, lane: l1}
  - id: sub # the subprocess
    type: subprocess
    lane: l1
    ref: ws/edge
    title: Sub
  - {id: e, type: end, lane: l1}
next: ["s -> sub", "sub -> e"]
`,
  },
};

function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  return b
    .filter((line) => !a.includes(line))
    .concat(a.filter((line) => !b.includes(line)).map((line) => `- ${line}`));
}

for (const [kind, host] of Object.entries(HOSTS)) {
  test(`Edit on a ${kind} host writes expand: true and removes it, keeping the rest of the text`, () => {
    const path = `kinds/${kind}-frame.yaml`;
    window.location.hash = api.toHash({ kind: "doc", path });
    lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
    modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
    api.diagramActions.load(host.text, path);
    const before = api.diagramStore.get().text;
    assert.equal(before, host.text);
    const node = api.diagramStore
      .get()
      .compiled.spec.nodes.find((n) => n.id === host.id);
    assert.ok(node, `${host.id} is drawn`);
    assert.equal(node.data.frame, undefined, "collapsed until expanded");

    assert.equal(api.editActions.setExpand(host.id, true), true);
    const opened = api.diagramStore.get().text;
    assert.deepEqual(
      changedLines(before, opened).map((l) => l.trim()),
      ["expand: true"],
    );
    const framed = api.diagramStore
      .get()
      .compiled.spec.nodes.find((n) => n.id === host.id);
    assert.ok(framed.data.frame, "drawn in a frame after the edit");

    assert.equal(api.editActions.setExpand(host.id, false), true);
    assert.equal(
      api.diagramStore.get().text,
      before,
      "collapse restores the text",
    );
  });
}
