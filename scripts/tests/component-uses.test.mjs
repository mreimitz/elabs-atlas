/**
 * `componentUses` (src/spec/compose/component-uses.ts), the hosted `component_list` answer to
 * "where can this component be referenced": every row, for a component of every kind, checked
 * against what `checkText` accepts and draws, and every kind it leaves out shown to refuse a ref.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { checkText } = await load("src/spec/check-text.ts");
const { bundledCatalog } = await load("src/catalog/catalog-bundle.ts");
const { ICON_NAMES } = await load("src/icons/icon-names.ts");
const { DIAGRAM_KINDS } = await load("src/spec/dialect/types.ts");
const { componentUses } = await load("src/spec/compose/component-uses.ts");

const catalog = bundledCatalog();
const lines = (...rows) => [...rows, ""].join("\n");
const v2 = (kind, ...rows) =>
  lines('diagram: "2"', `kind: ${kind}`, "title: Host", ...rows);

/** One valid component of each kind. */
const COMPONENTS = {
  architecture: lines(
    "diagram: '1'",
    "title: Billing",
    "component: { description: Bills customers. }",
    "nodes:",
    "  - { id: api, type: service, title: API }",
    "  - { id: db, type: datastore, title: Ledger }",
  ),
  process: lines(
    'diagram: "2"',
    "kind: process",
    "title: Review",
    "steps:",
    "  - { id: in, type: start, title: In }",
    "  - { id: read, title: Read }",
    "next:",
    "  - in -> read",
  ),
  sequence: lines(
    'diagram: "2"',
    "kind: sequence",
    "title: Call",
    "participants:",
    "  - { id: user, title: User }",
    "  - { id: server, title: Server }",
    "messages:",
    "  - user -> server: hi",
  ),
  marketecture: lines(
    'diagram: "2"',
    "kind: marketecture",
    "title: Platform",
    "regions:",
    "  - id: main",
    "    type: panel",
    "    title: Panel",
    "    children:",
    "      - { id: first, label: First }",
  ),
  tree: lines(
    'diagram: "2"',
    "kind: tree",
    "title: Parts",
    "nodes:",
    "  - title: Root",
    "    children: [Left, Right]",
  ),
  erd: lines(
    'diagram: "2"',
    "kind: erd",
    "title: Orders",
    "entities:",
    "  - name: orders",
    "    columns: [id int pk]",
  ),
  // DG-174
  illustration: lines(
    'diagram: "2"',
    "kind: illustration",
    "title: Figure",
    "elements:",
    "  - { id: hub, type: tile, label: Hub, at: [0, 0] }",
  ),
};

/**
 * Each host kind with the reference on every element `componentUses` names for it; a kind with
 * more than one row keys the others by `<kind>/<element>` (DG-115).
 */
const HOSTS = {
  architecture: [
    lines(
      "diagram: '1'",
      "title: Host",
      "nodes:",
      "  - { id: c, ref: ws/t/comp }",
    ),
  ],
  sequence: [
    v2(
      "sequence",
      "participants:",
      "  - { id: c, title: C, ref: ws/t/comp }",
      "  - { id: d, title: D }",
      "messages:",
      "  - c -> d: go",
    ),
  ],
  marketecture: [
    v2(
      "marketecture",
      "regions:",
      "  - id: r",
      "    type: panel",
      "    title: R",
      "    children:",
      "      - { id: c, label: C, ref: ws/t/comp }",
    ),
    v2(
      "marketecture",
      "regions:",
      "  - id: c",
      "    type: panel",
      "    title: R",
      "    ref: ws/t/comp",
      "    children:",
      "      - { id: x, label: X }",
    ),
  ],
  process: [
    v2(
      "process",
      "steps:",
      "  - { id: s, type: start, title: S }",
      "  - { id: c, type: subprocess, title: C, ref: ws/t/comp }",
      "next:",
      "  - s -> c",
    ),
  ],
  "process/lane": [
    v2(
      "process",
      "lanes:",
      "  - { id: c, title: C, ref: ws/t/comp }",
      "steps:",
      "  - { id: s, type: start, title: S, lane: c }",
    ),
  ],
  erd: [
    v2(
      "erd",
      "entities:",
      "  - name: c",
      "    title: C",
      "    ref: ws/t/comp",
      "    columns: [id int pk]",
    ),
  ],
  tree: [
    v2(
      "tree",
      "nodes:",
      "  - title: Root",
      "    children:",
      "      - { id: c, title: C, ref: ws/t/comp }",
    ),
  ],
};

const filesOf = (kind) =>
  new Map([["t/comp.yaml", { text: COMPONENTS[kind], mtime: 1 }]]);
const check = (text, files = new Map()) =>
  checkText(text, ICON_NAMES, { catalog, files });
const codes = (r) => r.issues.map((i) => `${i.severity}:${i.code}`);

/** How the host drew the reference: its contents inline, or only a link to it. */
function observed(hostKind, text, files, element) {
  const r = check(text, files);
  assert.deepEqual(codes(r), []);
  if (hostKind === "architecture" && r.spec.nodes[0].data.count !== undefined)
    return "inline";
  if (element !== "lane") {
    // DG-116 (was: only a process subprocess naming a process expanded; every other host
    // reported expand-kind): `expand: true` draws the contents inline (process in process) or
    // in a frame (another kind) on every host but a lane.
    const expanded = check(
      text
        .replace("ref: ws/t/comp }", "ref: ws/t/comp, expand: true }")
        .replace(
          "    ref: ws/t/comp\n",
          "    ref: ws/t/comp\n    expand: true\n",
        ),
      files,
    );
    assert.deepEqual(codes(expanded), []);
    if (
      expanded.spec.nodes.length > r.spec.nodes.length ||
      expanded.spec.nodes.find((n) => n.id === "c")?.data.frame
    )
      return "expand";
  }
  // A link never changes the host's drawing.
  assert.deepEqual(r.spec, check(text).spec);
  return "link";
}

test("every kind is a host in componentUses or refuses a component reference", () => {
  for (const kind of DIAGRAM_KINDS) {
    const hosts = new Set(componentUses(kind).map((u) => u.kind));
    assert.deepEqual(
      // DG-174 illustration elements take no `ws/` reference (DG-115: ERD tables now do).
      [...hosts, "illustration"].sort(),
      [...DIAGRAM_KINDS].sort(),
      `a component of kind ${kind}`,
    );
  }
});

test("each host draws a component of each kind as componentUses says", () => {
  for (const kind of DIAGRAM_KINDS) {
    const files = filesOf(kind);
    assert.deepEqual(codes(check(COMPONENTS[kind])), [], `${kind} fixture`);
    for (const use of componentUses(kind))
      for (const text of HOSTS[`${use.kind}/${use.element}`] ?? HOSTS[use.kind])
        assert.equal(
          observed(use.kind, text, files, use.element),
          use.use,
          `${kind} component in a ${use.kind} ${use.element}`,
        );
  }
});

test("DG-115: an ERD entity takes a reference (was: none, unknown-prop)", () => {
  const r = check(
    v2(
      "erd",
      "entities:",
      "  - name: c",
      "    ref: ws/t/comp",
      "    columns: [id int pk]",
    ),
    filesOf("architecture"),
  );
  assert.deepEqual(codes(r), []);
  assert.equal(r.spec.nodes[0].data.ref, "ws/t/comp");
});

test("an illustration tile takes a catalog reference only, never a component", () => {
  // DG-174: the vocabulary's `ref` is marketecture's catalog ref; a `ws/` value is refused.
  const r = check(
    v2(
      "illustration",
      "elements:",
      "  - { id: c, type: tile, label: C, ref: ws/t/comp, at: [0, 0] }",
    ),
    filesOf("architecture"),
  );
  assert.deepEqual(codes(r), ["error:bad-ref"]);
});

test("in a process only a subprocess step and (DG-115) a lane take a component reference", () => {
  const files = filesOf("process");
  const task = check(
    v2(
      "process",
      "steps:",
      "  - { id: s, type: start, title: S }",
      "  - { id: c, title: C, ref: ws/t/comp }",
      "next:",
      "  - s -> c",
    ),
    files,
  );
  assert.ok(codes(task).includes("error:bad-step"), codes(task).join());
  const lane = check(
    v2(
      "process",
      "lanes:",
      "  - { id: l, title: L, ref: ws/t/comp }",
      "steps:",
      "  - { id: s, type: start, title: S, lane: l }",
    ),
    files,
  );
  // DG-115 (was: bad-ref): a lane links the diagram.
  assert.deepEqual(codes(lane), []);
});
