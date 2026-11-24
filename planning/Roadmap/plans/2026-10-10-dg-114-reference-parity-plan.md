---
type: "Roadmap"
title: "DG-114 reference parity — implementation plan"
description: "Task-by-task build plan for DG-114: connections resolve workspace diagrams, any catalog item names a connection, one shared reference card in two sizes on every kind, the visual view and published pages."
tags: ["roadmap", "plan"]
timestamp: "2026-11-24T07:12:14Z"
status: "active"
---

# DG-114 Reference Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A connection may name any catalog item or any workspace diagram and draws it as a chip with that item's icon and name; one shared hover card, small for a catalog item and wide with a diagram preview for a diagram, appears on nodes, chips and the referencing elements of every diagram kind, in the technical and visual views and in published pages.

**Architecture:** Connection references (`protocolRef: ws/…`) join the existing workspace-diagram lookup in `src/spec/compose/resolver.ts` as identity-only entries (never followed, so never a cycle), and a new pure pass stamps each resolved connection with `protocolComponent`. `CardBody` in `src/interaction/details-card.tsx` becomes the single card body for node cards, protocol chips, the other kinds' elements and the visual view; its width follows its content (320 px catalog, 480 px diagram).

**Tech Stack:** TypeScript, React 19, React Flow (through `src/compat/flow`), Radix Popover and HoverCard via `@elabs-ai/components-ui`, Node's test runner with Vite `runnerImport`, Playwright for real-browser checks.

**Spec:** [DG-114](/Roadmap/completed/DG-114-reference-parity-connections-cards/item.md) (owner-approved 2026-10-10). Follow-ups: [DG-115](/Roadmap/completed/DG-115-references-every-element-published/item.md), [DG-116](/Roadmap/completed/DG-116-inline-expansion-other-kinds/item.md). Executors read the spec and this plan.

## Global Constraints

- Catalog card: 320 px wide (`DETAILS_CARD_CLASS`, unchanged). Diagram card: 480 px wide (`w-[30rem]`), preview 352 px tall (`h-[22rem]`, twice today's `h-44`). Both keep the caps to available width and height and scroll when the viewport is shorter.
- Open after 500 ms hover (`CARD_OPEN_DELAY_MS`), close after 150 ms (`CARD_CLOSE_DELAY_MS`), `?` on a focused element (Enter, Space or ↓ on a focused chip), Escape closes and returns focus, click opens in canvas-only preview mode. No new timings.
- Drill hint text, exactly: `Press Enter or double-click to open it read-only.` (`DRILL_UI.hint`).
- An explicit `protocol` (including `""`) is never replaced; the diagram title fills it only when `protocol` is omitted.
- A connection reference never yields `ref-cycle` or `ref-depth`.
- The chip keeps a lazy import boundary to the card (`src/interaction/details-card.tsx` imports the diagram store; a static import from `src/edges/` re-opens the compile-text import cycle, which shows up in tests as `__vite_ssr_import_N__ before initialization`).
- No UI or behaviour changes beyond the spec. No new strings except those quoted in this plan.
- Workspace fixture folders never start with `_` (`ws/` segments cannot).
- Never edit, stage or revert the other session's files: `scripts/tests/helpers/managed-ui-entry.ts`, `scripts/tests/managed-e2e-browser.mjs`, `scripts/tests/managed-ui-render.test.mjs`, `src/managed/document-chrome.tsx`, `src/managed/editing/save-status.tsx`, `src/panes/editor-pane.tsx`, `src/panes/inspector-pane.tsx`, `src/panes/issues-panel.tsx`, `src/shell/keymap.ts`, `src/shell/mode-store.ts`, `src/shell/top-bar.tsx`, `src/state/diagram-store.ts`, `src/shell/problems-button.tsx`. Importing from them is fine.
- No commit without the owner's go-ahead. When committing, stage paths explicitly (never `git add -A` or `git add .`).
- Browser checks that start the app run only in a sandbox copy (the `tests/local-card-previews.mjs` pattern) with `UI_EVIDENCE` set to a scratch folder; never against the shared `workspace/` or `catalog/`.
- One unit test file: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/<file>`. Full gate: `pnpm check`.

## Review Focus

1. A connection inside an inline-expanded child (architecture `expand: true`, process subprocess `expand: true`) keeps the diagram identity after expansion copies it — pinned in Task 1.
2. A referenced diagram with no `title` shows its file name ("org-chart"), never an empty chip — pinned in Task 1.
3. A reference whose file is not loaded yet (no workspace files supplied) produces no issue, no icon and keeps its authored text — pinned in Task 2.
4. Two diagrams whose connections name each other publish, and every embedded document's `protocolRef` points at an embedded copy — pinned in Task 9.
5. Keyboard path through the wide card: Tab reaches the first control past the inert preview, and Escape returns focus to the chip — pinned in Tasks 5 and 12.

## File map

| File | Responsibility | Task |
|---|---|---|
| `src/spec/compose/protocol-components.ts` (new) | Pure pass: stamp resolved `ws/` connection references with identity | 1 |
| `src/spec/compose/resolver.ts` | Connection references join the identity-only lookup; children's connections resolved before expansion | 1 |
| `src/spec/dialect/protocol.ts` | `ProtocolComponent` gains `kind` | 1 |
| `src/spec/dialect/index.ts` | `checkArchYaml` runs the pass | 1 |
| `src/spec/dialect/validate.ts` | `ref-missing` / `ref-invalid` at `<connection>.protocolRef` | 2 |
| `src/spec/dialect/catalog-refs.ts` | Any catalog entry may name a connection | 3 |
| `src/edges/protocol-details.ts`, `src/edges/protocol-chip.tsx` | Chip mark and eyebrow by kind; chip renders the shared card lazily | 4, 5 |
| `src/interaction/details-card.tsx`, `details-card-body.tsx`, `component-preview.tsx` | One card, two sizes, hint line | 5 |
| `src/interaction/node-details.ts` | Card read model for participants, tiles, regions, steps, tree nodes | 6 |
| `src/nodes/**`, `src/interaction/drill-refs.ts`, `src/interaction/drill-down-view.tsx` | Card replaces drill tooltips and the tree description popover | 7 |
| `src/visual/visual-protocols.ts`, `src/visual/sole-member.ts` (new), `src/visual/box-details-card.tsx` (new), `src/visual/capability-box-node.tsx` | Visual chips keep identity; single-member box shows its node's card | 8 |
| `src/viewer/create-snapshot.ts` | Publisher rewrites `protocolRef` to embedded copies and embeds their icons | 9 |
| `src/editor/language-service.ts` | `protocolRef` completion and hover | 10 |
| `docs/dialect-v0.md`, `docs/dialect-v1.md`, `docs/dialect-v2.md`, `src/spec/dialect/definitions.ts`, `schema/`, MCP guidance | Contracts and authoring guidance | 11 |
| `tests/reference-cards.mjs` (new) | Real-browser acceptance in a sandbox | 12 |

---

### Task 1: Connections resolve workspace diagrams

**Files:**
- Create: `src/spec/compose/protocol-components.ts`
- Modify: `src/spec/dialect/protocol.ts:4-9`
- Modify: `src/spec/compose/resolver.ts:8` (imports), `:166` (`navigationRefsOf`), before `return table` (about `:298`)
- Modify: `src/spec/dialect/index.ts:35-60` (`checkArchYaml`)
- Test: `scripts/tests/protocol-component-refs.test.mjs` (new)

**Interfaces:**
- Consumes: `buildComponentTable` and `ComponentTable` (`src/spec/compose/resolver.ts`); `refFileOf`, `treeProtocolCrosses`, `protocolHolders` (`src/spec/dialect/ids.ts`); `protocolConnectionFixtures(reference, protocol = "HTTPS 443")` (`scripts/fixtures/protocol-connections.mjs`, returns `{kind, edges, text}[]` for the six kinds).
- Produces: `resolveProtocolComponents(ast: ArchDiagram, table: ComponentTable | undefined): ArchDiagram`; `ProtocolComponent = { path: string; title: string; kind: DiagramKind; icon?: string; description?: string }`; every compiled edge whose `ws/` `protocolRef` resolved carries `data.protocolComponent` and, when `protocol` was omitted, `data.protocol` = the diagram title.

- [ ] **Step 1: Write the failing tests**

Create `scripts/tests/protocol-component-refs.test.mjs`:

```js
/** DG-114: a connection naming a workspace diagram carries that diagram's identity. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const api = (
  await runnerImport(`${root}src/server-surface.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const GATEWAY_REF = "ws/refs/gateway";
const GATEWAY =
  'diagram: "1"\ntitle: Data gateway\ncomponent:\n  icon: lucide/server\n  description: Moves data between sites.\nnodes: [{ id: gw }]\n';
const IDENTITY = {
  path: "refs/gateway.yaml",
  title: "Data gateway",
  kind: "architecture",
  icon: "lucide/server",
  description: "Moves data between sites.",
};
const files = (extra = {}) =>
  new Map(
    Object.entries({ "refs/gateway.yaml": GATEWAY, ...extra }).map(([p, t]) => [
      p,
      t === null || typeof t === "object" ? t : { text: t, mtime: 1 },
    ]),
  );
const check = (text, extra) =>
  api.checkText(text, api.ICON_NAMES, { files: files(extra) });
const fixtures = (protocol) => protocolConnectionFixtures(GATEWAY_REF, protocol);
const unlabelled = () =>
  fixtures().map((f) => ({
    ...f,
    text: f.text.replaceAll('protocol: "HTTPS 443", ', ""),
  }));

for (const fixture of unlabelled())
  test(`${fixture.kind}: a connection naming a workspace diagram carries its identity and title`, () => {
    const r = check(fixture.text);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.spec.edges.length, fixture.edges);
    for (const edge of r.spec.edges) {
      assert.deepEqual(edge.data.protocolComponent, IDENTITY);
      assert.equal(edge.data.protocol, "Data gateway");
    }
  });

for (const protocol of ["JDBC", ""])
  test(`an explicit protocol ${JSON.stringify(protocol)} is kept beside the identity`, () => {
    for (const fixture of fixtures(protocol)) {
      const r = check(fixture.text);
      assert.equal(r.ok, true, JSON.stringify(r.issues));
      for (const edge of r.spec.edges) {
        assert.equal(edge.data.protocol, protocol, fixture.kind);
        assert.equal(edge.data.protocolComponent.title, "Data gateway");
      }
    }
  });

test("a connection naming its own document, or two documents naming each other, never cycles", () => {
  const SELF =
    'diagram: "1"\ntitle: Loop\nnodes: [{id: a}, {id: b}]\nflows:\n  - a -> b: {protocolRef: ws/refs/loop}\n';
  const self = check(SELF, { "refs/loop.yaml": SELF });
  const A =
    'diagram: "1"\ntitle: A\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/b}\n';
  const B =
    'diagram: "1"\ntitle: B\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/a}\n';
  const mutual = check(A, { "refs/a.yaml": A, "refs/b.yaml": B });
  for (const r of [self, mutual]) {
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.ok(
      !r.issues.some((i) => i.code === "ref-cycle" || i.code === "ref-depth"),
    );
  }
  assert.equal(self.spec.edges[0].data.protocolComponent.title, "Loop");
  assert.equal(mutual.spec.edges[0].data.protocolComponent.title, "B");
});

test("an untitled diagram goes by its file name and its kind", () => {
  const r = check(
    'diagram: "1"\nnodes: [{id: a}, {id: b}]\nflows:\n  - a -> b: {protocolRef: ws/refs/org-chart}\n',
    { "refs/org-chart.yaml": 'diagram: "2"\nkind: tree\nnodes:\n  - title: CEO\n    children: [CTO]\n' },
  );
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const { protocol, protocolComponent } = r.spec.edges[0].data;
  assert.equal(protocol, "org-chart");
  assert.equal(protocolComponent.title, "org-chart");
  assert.equal(protocolComponent.kind, "tree");
});

test("an inline-expanded process child keeps its connection identity", () => {
  const child =
    'diagram: "2"\nkind: process\ntitle: Child\nsteps: [{id: work}, {id: end, type: end, title: Done}]\nnext:\n  - work -> end: {label: Exit, protocolRef: ws/refs/gateway}\n';
  const host =
    'diagram: "2"\nkind: process\nsteps: [{id: sub, type: subprocess, ref: ws/refs/child, expand: true}, {id: done}]\nnext:\n  - sub -> done: {}\n';
  const r = check(host, { "refs/child.yaml": child });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const edge = r.spec.edges.find(
    (e) => e.source === "sub.work" && e.target === "done",
  );
  assert.ok(edge, r.spec.edges.map((e) => `${e.source}->${e.target}`).join(","));
  assert.deepEqual(edge.data.protocolComponent, IDENTITY);
});

test("an inline-expanded architecture child keeps its connection identity", () => {
  const child =
    'diagram: "1"\ntitle: Child\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/gateway}\n';
  const host = 'diagram: "1"\nnodes: [{id: t, ref: ws/refs/child, expand: true}]\n';
  const r = check(host, { "refs/child.yaml": child });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const edge = r.spec.edges.find(
    (e) => e.data?.protocolRef === GATEWAY_REF && e.source.startsWith("t."),
  );
  assert.ok(edge);
  assert.deepEqual(edge.data.protocolComponent, IDENTITY);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-component-refs.test.mjs`
Expected: FAIL — `protocolComponent` is `undefined` and `protocol` stays undefined for every kind.

- [ ] **Step 3: Add `kind` to `ProtocolComponent`**

In `src/spec/dialect/protocol.ts`:

```ts
import type { CatalogRefEntry } from "./catalog-refs";
import type { DiagramKind, FlowSecure } from "./types";

export type ProtocolComponent = {
  path: string;
  title: string;
  kind: DiagramKind;
  icon?: string;
  description?: string;
};
```

- [ ] **Step 4: Create the pure pass**

Create `src/spec/compose/protocol-components.ts`:

```ts
/** DG-114: a connection naming a workspace diagram carries that diagram's identity. Pure, React-free. */
import type { ComponentTable } from "./resolver";
import { refFileOf, treeProtocolCrosses } from "../dialect/ids";
import type { ProtocolFields } from "../dialect/protocol";
import type { ArchDiagram } from "../dialect/types";

/**
 * Every drawn connection (`protocolHolders` in `../dialect/ids`) whose `ws/` `protocolRef`
 * resolved in `table` gets `protocolComponent`, and the diagram's title as `protocol` when the
 * file omits it. An explicit `protocol`, `""` included, is kept. Returns `ast` itself when the
 * table is empty.
 */
export function resolveProtocolComponents(
  ast: ArchDiagram,
  table: ComponentTable | undefined,
): ArchDiagram {
  if (!table?.size) return ast;
  const fill = <T extends ProtocolFields & { path: string }>(flow: T): T => {
    const file = flow.protocolRef && refFileOf(flow.protocolRef);
    const entry = file ? table.get(file) : undefined;
    if (!file || entry?.status !== "ok") return flow;
    return {
      ...flow,
      protocol: flow.protocol ?? entry.title,
      protocolComponent: {
        path: file,
        title: entry.title,
        kind: entry.kind,
        ...(entry.icon ? { icon: entry.icon } : {}),
        ...(entry.description ? { description: entry.description } : {}),
      },
    };
  };
  const crosses = new Set(treeProtocolCrosses(ast.tree));
  return {
    ...ast,
    flows: ast.flows.map(fill),
    ...(ast.sequence && {
      sequence: { ...ast.sequence, messages: ast.sequence.messages.map(fill) },
    }),
    ...(ast.marketecture && {
      marketecture: {
        ...ast.marketecture,
        arrows: ast.marketecture.arrows.map(fill),
      },
    }),
    ...(ast.process && {
      process: {
        ...ast.process,
        next: ast.process.next.map(fill),
        steps: ast.process.steps.map((s) =>
          s.type === "annotation" ? fill(s) : s,
        ),
      },
    }),
    ...(ast.tree && {
      tree: {
        ...ast.tree,
        nodes: ast.tree.nodes.map((n) =>
          n.parent !== undefined && !n.hidden ? fill(n) : n,
        ),
        cross: ast.tree.cross.map((c) => (crosses.has(c) ? fill(c) : c)),
      },
    }),
    ...(ast.erd && {
      erd: { ...ast.erd, relations: ast.erd.relations.map(fill) },
    }),
  };
}
```

The holder list must stay identical to `protocolHolders` in `src/spec/dialect/ids.ts` (flows, sequence messages, marketecture arrows, process next and annotation steps, drawn tree nodes, `treeProtocolCrosses`, ERD relations). If `tsc` reports a holder type without `path`, read that type in `src/spec/dialect/types.ts` and narrow `fill`'s constraint to what `protocolHolders` itself requires; do not drop the holder.

- [ ] **Step 5: Join connection references to the identity-only lookup**

In `src/spec/compose/resolver.ts`, change the `../dialect/ids` import (line 8) to:

```ts
import {
  diagramRefsOf,
  protocolHolders,
  refFileOf,
  subprocessFileOf,
} from "../dialect/ids";
import { resolveProtocolComponents } from "./protocol-components";
```

Add above `navigationRefsOf`:

```ts
/** DG-114: the `ws/` diagrams its drawn connections name: identity only, never followed. */
const protocolRefsOf = (ast: ArchDiagram): string[] =>
  protocolHolders(ast).flatMap((flow) => {
    const file = flow.protocolRef && refFileOf(flow.protocolRef);
    return file ? [file] : [];
  });
```

In `navigationRefsOf` (line 166), wrap the existing expression so it reads:

```ts
  [
    ...new Set([
      ...(ast.process
        ? [...new Set(subprocessRefs(ast, false))]
        : diagramRefsOf({ nodes: [], sequence, marketecture, tree })),
      ...protocolRefsOf(ast),
    ]),
  ]
```

Keep the function's existing parameter destructuring and return type; only the returned expression changes.

Immediately before `return table;` at the end of `buildComponentTable` (after the validation loop, about line 298):

```ts
  // DG-114: an expanded child's connections carry their diagrams' identity before expansion
  // copies them into the host. Navigation-only entries are never drawn, so they stay as read.
  for (const [path, entry] of table)
    if (entry.status === "ok" && !navigationOnly.has(path))
      table.set(path, {
        ...entry,
        ast: resolveProtocolComponents(entry.ast, table),
      });
```

`protocol-components.ts` imports only the `ComponentTable` type from `resolver.ts`, so the runtime import stays one-way.

- [ ] **Step 6: Run the pass on the host document**

In `src/spec/dialect/index.ts`, add `import { resolveProtocolComponents } from "../compose/protocol-components";` and change the `checkArchYaml` block so the pass runs right after the table is built:

```ts
  if (ast) {
    if (sources.files) {
      components = buildComponentTable(ast, sources.files, {
        catalog: sources.catalog,
        iconNames,
      });
      ast = resolveProtocolComponents(ast, components);
    }
    found.push(...validateArch(ast, iconNames, components));
  }
```

Keep every other line of `checkArchYaml` as it is.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-component-refs.test.mjs`
Expected: PASS (all six kinds, both explicit protocols, cycles, untitled, both inline children).

Run: `pnpm typecheck`
Expected: no errors.

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-catalog-refs.test.mjs scripts/tests/document-catalog-authoring.test.mjs scripts/tests/protocol-all-kind-layout.test.mjs`
Expected: PASS (unchanged behaviour for catalog references).

- [ ] **Step 8: Commit (only on the owner's go-ahead)**

```bash
git add src/spec/compose/protocol-components.ts src/spec/compose/resolver.ts src/spec/dialect/protocol.ts src/spec/dialect/index.ts scripts/tests/protocol-component-refs.test.mjs
git commit -m "feat(dialect): connections resolve workspace diagrams (DG-114)"
```

---

### Task 2: Missing and unreadable connection references are reported

**Files:**
- Modify: `src/spec/dialect/validate.ts` (`diagramRefIssues`, `validateArch` at line 26, the `./ids` import)
- Test: `scripts/tests/protocol-component-refs.test.mjs` (append)

**Interfaces:**
- Consumes: `protocolHolders(ast)` (`{ path: string; protocolRef?: string }[]`), the component table from Task 1.
- Produces: `ref-missing` / `ref-invalid` issues whose `path` ends in `.protocolRef`; `validateArch(ast, iconNames, components?)` keeps its exported signature.

- [ ] **Step 1: Write the failing tests**

Append to `scripts/tests/protocol-component-refs.test.mjs`:

```js
for (const [label, value, code] of [
  ["missing", null, "ref-missing"],
  ["unreadable", { error: "Permission denied" }, "ref-invalid"],
])
  test(`a ${label} diagram is ${code} at the connection's protocolRef and keeps its text`, () => {
    for (const fixture of fixtures()) {
      const r = check(fixture.text, { "refs/gateway.yaml": value });
      const found = r.issues.filter((i) => i.code === code);
      assert.equal(found.length, fixture.edges, `${fixture.kind}: ${JSON.stringify(r.issues)}`);
      for (const issue of found) assert.match(issue.path, /\.protocolRef$/);
      assert.equal(r.ok, false);
      for (const edge of r.spec.edges) {
        assert.equal(edge.data.protocol, "HTTPS 443");
        assert.equal(edge.data.protocolComponent, undefined);
      }
    }
  });

test("a reference whose files are not loaded yet reports nothing and draws no identity", () => {
  for (const fixture of fixtures()) {
    const r = api.checkText(fixture.text, api.ICON_NAMES, { files: new Map() });
    assert.equal(r.ok, true, `${fixture.kind}: ${JSON.stringify(r.issues)}`);
    for (const edge of r.spec.edges) {
      assert.equal(edge.data.protocol, "HTTPS 443");
      assert.equal(edge.data.protocolComponent, undefined);
    }
  }
});

test("a cyclic expansion is reported once, on its ref, never again on a connection", () => {
  const LOOP =
    'diagram: "1"\ntitle: Loop\nnodes: [{id: inner, ref: ws/refs/loop, expand: true}]\n';
  const host =
    'diagram: "1"\nnodes: [{id: t, ref: ws/refs/loop, expand: true}, {id: b}]\nflows:\n  - t -> b: {protocolRef: ws/refs/loop}\n';
  const r = check(host, { "refs/loop.yaml": LOOP });
  const cycles = r.issues.filter((i) => i.code === "ref-cycle");
  assert.equal(cycles.length, 1, JSON.stringify(r.issues));
  assert.match(cycles[0].path, /\.ref$/);
});
```

- [ ] **Step 2: Run the tests to verify the new ones fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-component-refs.test.mjs`
Expected: FAIL for "missing" and "unreadable" (no issue found, `r.ok` is `true`). The "not loaded" and "cyclic expansion" tests already pass; they pin behaviour the next step must keep.

- [ ] **Step 3: Check connection references in `validate.ts`**

Add `protocolHolders` to the existing `./ids` import. Give `diagramRefIssues` a `key` parameter, skip cycle and depth states for connections, and report at that key:

```ts
function diagramRefIssues(
  holders: readonly { path: string; ref?: string }[],
  components: ComponentTable | undefined,
  key: "ref" | "protocolRef" = "ref",
): ArchIssue[] {
```

Inside its loop, directly after the existing `ok` check, add:

```ts
    // DG-114: a connection names a diagram's identity only; it never expands, so never cycles.
    if (
      key === "protocolRef" &&
      (entry.status === "cycle" || entry.status === "too-deep")
    )
      continue;
```

and change every `joinPath(node.path, "ref")` inside it to `joinPath(node.path, key)`.

Rename the exported `validateArch` (line 26) to a module-private `function validateKind` (body unchanged) and add the exported wrapper below it:

```ts
export function validateArch(
  ast: ArchDiagram,
  iconNames: ReadonlySet<string>,
  components?: ComponentTable,
): ArchIssue[] {
  return [
    ...validateKind(ast, iconNames, components),
    ...diagramRefIssues(
      protocolHolders(ast).map((h) => ({ path: h.path, ref: h.protocolRef })),
      components,
      "protocolRef",
    ),
  ];
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-component-refs.test.mjs`
Expected: PASS.

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/component-resolver.test.mjs scripts/tests/drill-in-refs.test.mjs scripts/tests/reference-regressions.test.mjs scripts/tests/protocol-catalog-refs.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/spec/dialect/validate.ts scripts/tests/protocol-component-refs.test.mjs
git commit -m "feat(dialect): report missing and unreadable connection diagrams (DG-114)"
```

---

### Task 3: Any catalog item may name a connection

**Files:**
- Modify: `src/spec/dialect/catalog-refs.ts:179-220` (`fillProtocol`)
- Modify: `scripts/tests/protocol-catalog-refs.test.mjs:97-110`
- Modify: `scripts/tests/managed-catalog.test.mjs:1298-1309`

**Interfaces:**
- Consumes: nothing new.
- Produces: `fillProtocol` resolves any catalog entry; `ref-missing` (with nearby-name suggestion) and `bad-ref` unchanged.

- [ ] **Step 1: Change the tests first**

In `scripts/tests/protocol-catalog-refs.test.mjs`, delete the row (lines 97–111, from the `[` before `"catalog/aws/lambda",` through its closing `],`) that expects `catalog/aws/lambda` to be `ref-invalid`, and add inside the same `for (const [name, document] of [...])` loop (line 39), after the "invalid, unavailable and incompatible" test:

```js
  test(`${name}: a catalog item without the protocol tag resolves`, () => {
    const lambda = {
      ...entry,
      name: "aws/lambda",
      vendor: "aws",
      label: "AWS Lambda",
      kind: "service",
      tags: ["compute"],
      usableIn: undefined,
    };
    const r = api.checkDiagram(document("protocolRef: catalog/aws/lambda"), [lambda]);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.spec.edges[0].data.protocolCatalog.label, "AWS Lambda");
  });
```

(`entry`, `document`, `name` and `api.checkDiagram` are the file's existing helpers, defined in lines 19–42.)

In `scripts/tests/managed-catalog.test.mjs`, the block at lines 1298–1310 strips the `protocol` tag from `restricted.catalogEntry`, re-hashes it, calls `content.inspectContent` as `incompatible` and asserts `canPublish === false` and `ref-invalid`. Replace that block with:

```js
    restricted.catalogEntry.tags = restricted.catalogEntry.tags.filter(
      (tag) => tag !== "protocol",
    );
    restricted.metadataHash = hashMetadata(restricted.catalogEntry);
    const untagged = await content.inspectContent({
      yamlText,
      dependencies: historical,
    });
    assert.equal(
      untagged.canPublish,
      true,
      "DG-114: any catalog item may name a connection",
    );
    assert.equal(
      untagged.issues.some((issue) => issue.code === "ref-invalid"),
      false,
    );
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-catalog-refs.test.mjs scripts/tests/managed-catalog.test.mjs`
Expected: FAIL — `ref-invalid` "is not identified as a protocol".

- [ ] **Step 3: Drop the tag rule**

In `fillProtocol` (`src/spec/dialect/catalog-refs.ts`), delete the two-line comment above and the whole block:

```ts
if (!entry.tags?.includes("protocol")) {
  issues.push(issue("ref-invalid", path, `Catalog item "${name}" is not identified as a protocol; protocolRef requires an entry tagged "protocol".`));
  return flow;
}
```

Change the icon message in the same function to:

```ts
`"${name}" is an icon, not a catalog item; protocolRef requires a catalog entry or a workspace diagram.`
```

- [ ] **Step 4: Run them to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-catalog-refs.test.mjs scripts/tests/managed-catalog.test.mjs scripts/tests/document-catalog-authoring.test.mjs`
Expected: PASS. The existing workspace-reference test in `protocol-catalog-refs.test.mjs` (about line 80) passes no files and still expects no issue.

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/spec/dialect/catalog-refs.ts scripts/tests/protocol-catalog-refs.test.mjs scripts/tests/managed-catalog.test.mjs
git commit -m "feat(dialect): any catalog item may name a connection (DG-114)"
```

---

### Task 4: Chip identity by kind

**Files:**
- Modify: `src/edges/protocol-details.ts` (`protocolComponentDetails`)
- Modify: `src/edges/protocol-chip.tsx` (the mark, about line 108)
- Test: `scripts/tests/protocol-chip.test.mjs` (append)

**Interfaces:**
- Consumes: `ProtocolComponent.kind` (Task 1); `KIND_BADGE`, `drillMarkIcon` (`src/interaction/drill-refs.ts`, React-free).
- Produces: `protocolComponentDetails(component, entry?, secure?)` returns `eyebrow: KIND_BADGE[kind]` and `icon: entry?.icon ?? drillMarkIcon(...)`.

- [ ] **Step 1: Write the failing tests**

In `scripts/tests/protocol-chip.test.mjs`, change line 16 to load both builders:

```js
const { protocolDetails, protocolComponentDetails } = await load(
  "src/edges/protocol-details.ts",
);
```

and append:

```js
test("DG-114: a diagram chip's card names its kind and draws its mark", () => {
  const tree = protocolComponentDetails({ path: "refs/org-chart.yaml", title: "Org chart", kind: "tree" });
  assert.equal(tree.eyebrow, "Tree");
  assert.equal(tree.icon, "lucide/folder-tree");
  assert.equal(tree.componentPath, "refs/org-chart.yaml");
  const own = protocolComponentDetails({ path: "refs/gateway.yaml", title: "Data gateway", kind: "architecture", icon: "lucide/server" });
  assert.equal(own.icon, "lucide/server");
});

test("DG-114: a diagram chip is focusable and shows its kind's mark", () => {
  const html = renderToStaticMarkup(
    createElement(ProtocolChip, {
      data: {
        protocol: "Org chart",
        protocolRef: "ws/refs/org-chart",
        protocolComponent: { path: "refs/org-chart.yaml", title: "Org chart", kind: "tree" },
      },
    }),
  );
  assert.match(html, /tabindex="0"/);
  assert.equal(html.match(/data-slot="arch-mark"/g)?.length, 1);
  assert.match(html, /lucide-folder-tree/);
});
```

(`lucide-react` 0.577 gives each icon's `<svg>` the class `lucide-<name>`.) The legacy test for chips without a reference stays unchanged.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-chip.test.mjs`
Expected: FAIL — eyebrow is "Protocol component", icon `lucide/box` (today's fallback), and the chip draws no mark for a diagram without its own icon.

- [ ] **Step 3: Implement**

In `src/edges/protocol-details.ts`, import `{ KIND_BADGE, drillMarkIcon } from "../interaction/drill-refs"` and in `protocolComponentDetails` set:

```ts
    eyebrow: KIND_BADGE[component.kind],
    icon:
      entry?.icon ??
      drillMarkIcon({
        componentIcon: component.icon,
        componentKind: component.kind,
      }),
```

Keep `kind: "composite"`, `subtitle: component.path`, `componentPath` and the security badges as they are.

In `src/edges/protocol-chip.tsx`, change the mark's icon (about line 108) to:

```tsx
icon={
  entry?.icon ??
  (component
    ? drillMarkIcon({
        componentIcon: component.icon,
        componentKind: component.kind,
      })
    : undefined)
}
```

and import `drillMarkIcon` from `../interaction/drill-refs` (pure module, no store import).

- [ ] **Step 4: Run them to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/protocol-chip.test.mjs`
Expected: PASS, including the unchanged legacy chip test.

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/edges/protocol-details.ts src/edges/protocol-chip.tsx scripts/tests/protocol-chip.test.mjs
git commit -m "feat(edges): diagram chips show their kind and mark (DG-114)"
```

---

### Task 5: One card, two sizes

**Files:**
- Modify: `src/interaction/details-card-body.tsx` (classes, `hint` prop)
- Modify: `src/interaction/details-card.tsx` (`CardBody` props and preview, `DetailsCard` class and hint)
- Modify: `src/interaction/component-preview.tsx:51-85` (`className` prop)
- Modify: `src/edges/protocol-chip.tsx` (lazy `CardBody`, `firstControl`, class)
- Test: `scripts/tests/details-card-size.test.mjs` (new)

**Interfaces:**
- Consumes: `NodeDetails` (`src/interaction/node-details.ts`), `protocolDetails` / `protocolComponentDetails` (Task 4).
- Produces: `DETAILS_CARD_WIDE_CLASS: string`; `detailsCardClass(details: NodeDetails): string`; `DetailsCardBody` prop `hint?: string` (renders `data-slot="details-card-hint"`); `CardBody({ details, titleId, resolvedIcon?: boolean, drillHint?: boolean })`; `ComponentPreview` prop `className?: string`.

- [ ] **Step 1: Write the failing tests**

Create `scripts/tests/details-card-size.test.mjs`:

```js
/** DG-114: one card body, sized by its content; the drill hint rides in the card. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const body = (
  await runnerImport(`${root}src/interaction/details-card-body.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const details = (extra = {}) => ({
  kind: "service",
  name: "Customer ingestion",
  eyebrow: "Service",
  icon: "lucide/box",
  badges: [],
  docsUnverified: false,
  ...extra,
});

test("a catalog card keeps 320 px; a diagram card is 480 px", () => {
  assert.equal(body.detailsCardClass(details()), body.DETAILS_CARD_CLASS);
  assert.match(body.DETAILS_CARD_CLASS, /\bw-80\b/);
  const wide = body.detailsCardClass(details({ componentPath: "refs/gateway.yaml" }));
  assert.equal(wide, body.DETAILS_CARD_WIDE_CLASS);
  assert.match(wide, /\bw-\[30rem\]/);
  assert.equal(
    wide.replace("w-[30rem]", "w-80"),
    body.DETAILS_CARD_CLASS,
    "only the width differs",
  );
});

test("the drill hint renders last, and only when given", () => {
  const hint = "Press Enter or double-click to open it read-only.";
  const html = renderToStaticMarkup(
    createElement(body.DetailsCardBody, { details: details(), titleId: "t", hint }),
  );
  assert.match(html, /data-slot="details-card-hint"[^>]*>Press Enter or double-click to open it read-only\.</);
  assert.ok(html.lastIndexOf("details-card-hint") > html.lastIndexOf("details-card-header"));
  const none = renderToStaticMarkup(
    createElement(body.DetailsCardBody, { details: details(), titleId: "t" }),
  );
  assert.doesNotMatch(none, /details-card-hint/);
});
```

If `DetailsCardBody` requires more props to render, pass the minimum the component's prop type marks required (read its prop interface; do not change it to make the test pass).

- [ ] **Step 2: Run them to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/details-card-size.test.mjs`
Expected: FAIL — `detailsCardClass` is not a function.

- [ ] **Step 3: Implement the sizes and the hint in `details-card-body.tsx`**

Below `DETAILS_CARD_CLASS` (line 33), as a full literal so Tailwind finds `w-[30rem]` in source (the test asserts the two strings differ only in width):

```ts
/** DG-114: a diagram's card is wider, for its larger preview; every other cap is shared. */
export const DETAILS_CARD_WIDE_CLASS =
  "flex max-h-[var(--radix-popover-content-available-height)] w-[30rem] max-w-[min(calc(100vw-1rem),var(--radix-popover-content-available-width))] flex-col gap-3 overflow-y-auto";

export const detailsCardClass = (details: NodeDetails) =>
  details.componentPath ? DETAILS_CARD_WIDE_CLASS : DETAILS_CARD_CLASS;
```

Add `hint?: string` to the props and render it as the body's last child:

```tsx
{hint ? (
  <Text variant="meta" tone="muted" data-slot="details-card-hint">
    {hint}
  </Text>
) : null}
```

(`Text` is already imported in this file; if not, import it from `@elabs-ai/components-ui` as the file's other components are.)

- [ ] **Step 4: Implement the preview size, `CardBody` props and `DetailsCard` class**

`src/interaction/component-preview.tsx`: add `className?: string` to `ComponentPreview`'s props and pass it to `CompiledPreview`, whose default stays `h-44`.

`src/interaction/details-card.tsx`:
- Import `detailsCardClass` (replacing `DETAILS_CARD_CLASS`), `DRILL_UI` from `./drill-refs`, and `CanvasPreviewContext` from `./canvas-preview-context`.
- `CardBody` gains `resolvedIcon?: boolean` and `drillHint?: boolean`. Its preview becomes:

```tsx
<CanvasPreviewContext.Provider value={true}>
  <ComponentPreview
    key={details.componentPath}
    path={details.componentPath}
    title={details.name}
    className="h-[22rem]"
  />
</CanvasPreviewContext.Provider>
```

  (keep the existing `path`/`title`/`key` expressions; only the wrapper and `className` are new).
- Pass to `DetailsCardBody`: `resolvedIcon={resolvedIcon}` and `hint={drillHint && details.componentPath && !previewOnly ? DRILL_UI.hint : undefined}`.
- In `DetailsCard`, `PopoverContent` gets `className={detailsCardClass(details)}`, and `CardBody` gets `drillHint={typeof (node.data as { componentKind?: unknown }).componentKind === "string"}`.

- [ ] **Step 5: The chip renders the shared card lazily**

In `src/edges/protocol-chip.tsx`, replace the lazy `ComponentPreview` (lines 48–52; keep its comment about the import cycle, reworded to name the card) with:

```tsx
// The card imports the diagram store; a static import from here re-opens the compile-text
// import cycle. Load it on first hover or focus.
const loadCard = () => import("../interaction/details-card");
const CardBody = lazy(() =>
  loadCard().then((m) => ({ default: m.CardBody })),
);

/** The first control a keyboard reaches in the card; the inert preview is skipped. */
const firstControl = (root: HTMLElement | null) =>
  [
    ...(root?.querySelectorAll<HTMLElement>(
      "button, a[href], [tabindex='0']",
    ) ?? []),
  ].find((el) => !el.closest("[inert]"));
```

Call `void loadCard();` at the start of the trigger's existing `onMouseEnter` and `onFocus` handlers. Replace both existing `querySelector` sites (about lines 208 and 222) with `firstControl(<the same root expression>)`. Replace the content's `DetailsCardBody … preview=…` with:

```tsx
<Suspense fallback={null}>
  <CardBody details={details} titleId={titleId} resolvedIcon />
</Suspense>
```

where `details` is the value the chip already computes (`component ? protocolComponentDetails(component, entry, data.secure) : protocolDetails(entry!, data.secure)`), and set the `PopoverContent` `className={detailsCardClass(details)}` (import `detailsCardClass` from `../interaction/details-card-body`, which imports no store). Keep `data-slot="details-card"`, `data-protocol-ref`, the aria-label text and the open/close handlers. Remove imports that become unused (`DetailsCardBody`, `DETAILS_CARD_CLASS`, `ComponentPreview`'s lazy, `CAN_NAVIGATE_CATALOG`, `toHash` if no longer used); let `pnpm lint` confirm.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/details-card-size.test.mjs scripts/tests/protocol-chip.test.mjs scripts/tests/node-details.test.mjs scripts/tests/process-activation.test.mjs`
Expected: PASS.

Run: `pnpm typecheck && pnpm lint`
Expected: no errors.

Run: `pnpm build && grep -l "w-\\\\\[30rem\\\\\]" dist/assets/*.css`
Expected: one CSS file lists the class (Tailwind generated it).

- [ ] **Step 7: Commit (only on the owner's go-ahead)**

```bash
git add src/interaction/details-card-body.tsx src/interaction/details-card.tsx src/interaction/component-preview.tsx src/edges/protocol-chip.tsx scripts/tests/details-card-size.test.mjs
git commit -m "feat(interaction): one reference card in two sizes, shared by chips (DG-114)"
```

---

### Task 6: Cards for participants, tiles, regions, steps and tree nodes

**Files:**
- Modify: `src/interaction/node-details.ts` (`detailKind`, `catalogNameOfNode`, `componentPathOf`, `resolveNodeDetails`, new `elementDetails`)
- Test: `scripts/tests/node-details.test.mjs` (append)

**Interfaces:**
- Consumes: `SEQ_PARTICIPANT_TYPE` (`"seq/participant"`), `MK_TILE_TYPE` (`"mk/tile"`), `MK_REGION_TYPE` (`"mk/region"`), `PROC_STEP_TYPE` (`"proc/step"`), `TREE_NODE_TYPE` (`"tree/node"`) from `src/spec/flow-spec/{sequence,marketecture,process,tree}.ts`; `drillRefOf`, `drillMarkIcon`, `KIND_BADGE` (`src/interaction/drill-refs.ts`).
- Produces: `DetailKind = ArchMarkedKind | "composite" | "participant" | "tile" | "region" | "step" | "tree-node"`. `detailKind` drives the hover, `?` and click handling in `src/interaction/use-canvas-interaction.ts` (lines 229, 235, 269) and the card mount in `InteractionOverlays`, which the technical pane mounts for every kind (`src/panes/canvas-pane.tsx:1548`), so no change there.

Element data, as compiled: a participant has `title`, `icon?`, `ref?`, `catalogEntry?`; a tile or region has `laneGrid.{label|title, icon?, ref?}` and `catalogEntry?`; a step has `title?`, `description?`, `icon?`, `ref?`, `catalogEntry?`; a tree node has `title`, `description?`, `icon?`, `ref?`, `catalogEntry?`. A resolved `ws/` reference adds the drill data (`component`, `componentKind`, `componentTitle`, `componentIcon?`, `componentDescription?`) through `withDrillRefs`.

- [ ] **Step 1: Write the failing tests**

Append to `scripts/tests/node-details.test.mjs` (the file's `node(data, type)` helper defaults `type` to `"arch/service"`; keep its loaders):

```js
const DRILL = {
  component: "refs/order-flow.yaml",
  componentKind: "process",
  componentTitle: "Order flow",
  componentDescription: "Orders from cart to invoice.",
};

for (const [type, kind, eyebrow, icon] of [
  ["seq/participant", "participant", "Participant", "lucide/box"],
  ["mk/tile", "tile", "Tile", "lucide/box"],
  ["mk/region", "region", "Region", "lucide/layout-dashboard"],
  ["proc/step", "step", "Step", "lucide/workflow"],
  ["tree/node", "tree-node", "Tree node", "lucide/folder-tree"],
])
  test(`DG-114: a ${kind} with a description, catalog item or diagram gets a card`, () => {
    const described = node({ title: "Intake", description: "Takes orders." }, type);
    assert.equal(detailKind(described), kind);
    const d = resolveNodeDetails(described);
    assert.equal(d.name, "Intake");
    assert.equal(d.eyebrow, eyebrow);
    assert.equal(d.icon, icon);
    assert.equal(d.description, "Takes orders.");
    assert.equal(d.componentPath, undefined);

    const drilled = resolveNodeDetails(node({ title: "Intake", ...DRILL }, type));
    assert.equal(drilled.subtitle, "Process: Order flow");
    assert.equal(drilled.icon, "lucide/workflow");
    assert.equal(drilled.description, "Orders from cart to invoice.");
    assert.equal(drilled.componentPath, "refs/order-flow.yaml");

    const catalogued = node({ title: "Intake", catalogEntry: "aws/glue" }, type);
    assert.equal(detailKind(catalogued), kind);
    assert.equal(catalogNameOfNode(catalogued), "aws/glue");

    assert.equal(detailKind(node({ title: "Plain" }, type)), undefined, "nothing to show, no card");
  });

test("DG-114: a lane-grid element goes by its label and icon", () => {
  const tile = node(
    { laneGrid: { item: "tile", label: "Warehouse", icon: "lucide/database" }, catalogEntry: "snowflake/warehouse" },
    "mk/tile",
  );
  const d = resolveNodeDetails(tile);
  assert.equal(d.name, "Warehouse");
  assert.equal(d.icon, "lucide/database");
});
```

Add `detailKind` to the file's module destructuring (line 7: `resolveNodeDetails, catalogNameOfNode, componentPathOf, safeHref`). Every existing test must still pass unchanged.

In canvas-only preview mode, Enter, Space and `?` on a focused node open its card when `detailKind` returns a kind (`src/interaction/use-canvas-interaction.ts:259-271`); the main canvas's drill-in Enter handler is skipped in that mode (`src/panes/canvas-pane.tsx:1383`), so drill elements gain the card there and lose nothing.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/node-details.test.mjs`
Expected: FAIL — `detailKind` returns `undefined` for the five types.

- [ ] **Step 3: Implement**

In `src/interaction/node-details.ts`:

```ts
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence";
import { MK_REGION_TYPE, MK_TILE_TYPE } from "../spec/flow-spec/marketecture";
import { PROC_STEP_TYPE } from "../spec/flow-spec/process";
import { TREE_NODE_TYPE } from "../spec/flow-spec/tree";
import { KIND_BADGE, drillMarkIcon, drillRefOf } from "./drill-refs";

/** DG-114: the other kinds' elements that may stand for something. */
const ELEMENT_KINDS = {
  [SEQ_PARTICIPANT_TYPE]: "participant",
  [MK_TILE_TYPE]: "tile",
  [MK_REGION_TYPE]: "region",
  [PROC_STEP_TYPE]: "step",
  [TREE_NODE_TYPE]: "tree-node",
} as const;
type ElementKind = (typeof ELEMENT_KINDS)[keyof typeof ELEMENT_KINDS];
const ELEMENT_LABEL: Record<ElementKind, string> = {
  participant: "Participant",
  tile: "Tile",
  region: "Region",
  step: "Step",
  "tree-node": "Tree node",
};
const ELEMENT_ICON: Record<ElementKind, string> = {
  participant: "lucide/box",
  tile: "lucide/box",
  region: "lucide/layout-dashboard",
  step: "lucide/workflow",
  "tree-node": "lucide/folder-tree",
};
const elementKindOf = (node: Node): ElementKind | undefined =>
  node.type ? ELEMENT_KINDS[node.type as keyof typeof ELEMENT_KINDS] : undefined;

type ElementData = {
  title?: string;
  description?: string;
  icon?: string;
  catalogEntry?: string;
  docs?: string;
  href?: string;
  laneGrid?: { label?: string; title?: string; icon?: string };
};

export type DetailKind = ArchMarkedKind | "composite" | ElementKind;
```

Move `const text = …` above `detailKind` (it is used there now), and change `detailKind`:

```ts
/** Zones and notes already expose their content on the canvas. Another kind's element shows a
 * card only when it has something to show: a reference, a description or a documentation link. */
export function detailKind(node: Node): DetailKind | undefined {
  if (node.type === ARCH_COMPOSITE_TYPE) return "composite";
  const element = elementKindOf(node);
  if (element) {
    const data = node.data as ElementData;
    return (text(data.catalogEntry) ??
      drillRefOf(data) ??
      text(data.description) ??
      safeHref(data.docs) ??
      safeHref(data.href))
      ? element
      : undefined;
  }
  return MARKED_KINDS.find((kind) => ARCH_NODE_TYPE[kind] === node.type);
}
```

`catalogNameOfNode`: before the architecture branch, return the element's catalog entry:

```ts
  if (node && elementKindOf(node)) {
    const name = text((node.data as ElementData).catalogEntry);
    return name && !name.startsWith("lucide/") ? name : undefined;
  }
```

`componentPathOf` takes `data: Pick<ArchNodeData, "component" | "broken">` (body unchanged).

Add `elementDetails` and call it first in `resolveNodeDetails` (`if (isElementKind) return elementDetails(node, kind, entry, iconEntry);`):

```ts
function elementDetails(
  node: Node,
  kind: ElementKind,
  entry?: CatalogEntry,
  iconEntry?: CatalogEntry,
): NodeDetails {
  const data = node.data as ElementData;
  const lane = data.laneGrid;
  const drill = drillRefOf(node.data);
  const catalog = entry
    ? suppliedBy(entry, new Map(iconEntry ? [[iconEntry.name, iconEntry]] : []))
    : undefined;
  const ownDocs = safeHref(data.docs) ?? safeHref(data.href);
  const docs = ownDocs ?? safeHref(catalog?.docs);
  return {
    kind,
    name:
      text(data.title) ??
      text(lane?.label) ??
      text(lane?.title) ??
      drill?.componentTitle ??
      entry?.label ??
      node.id,
    eyebrow: ELEMENT_LABEL[kind],
    subtitle: drill
      ? `${KIND_BADGE[drill.componentKind]}: ${drill.componentTitle}`
      : undefined,
    icon:
      text(data.icon) ??
      text(lane?.icon) ??
      (drill ? drillMarkIcon(drill) : ELEMENT_ICON[kind]),
    badges: [],
    description:
      text(data.description) ??
      drill?.componentDescription ??
      text(catalog?.description),
    documentation: entry?.documentation,
    docs,
    docsUnverified: Boolean(docs && !ownDocs && catalog?.docsUnverified),
    catalog: entry
      ? { vendor: entry.vendor, entry: entry.name.slice(entry.vendor.length + 1) }
      : undefined,
    componentPath: componentPathOf({ component: drill?.component }),
  };
}
```

`ArchMarkedKind` stays the key type of `ARCH_KIND_LABEL`; the architecture branch of `resolveNodeDetails` is unchanged (narrow `kind` before indexing `ARCH_KIND_LABEL` and `ARCH_KIND_DEFAULT_ICON`).

- [ ] **Step 4: Run them to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/node-details.test.mjs`
Expected: PASS, including every existing test.

Run: `pnpm typecheck`
Expected: no errors. If another consumer switches exhaustively over `DetailKind`, add the five element kinds there with the same labels; do not widen to `string`.

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/interaction/node-details.ts scripts/tests/node-details.test.mjs
git commit -m "feat(interaction): reference cards on every kind's elements (DG-114)"
```

---

### Task 7: The card replaces drill tooltips and the tree description popover

**Files:**
- Modify: `src/nodes/sequence/participant-node.tsx:290`, `src/nodes/marketecture/tile-node.tsx:209`, `src/nodes/composite-node.tsx:89` (locate with `grep -rn "DRILL_UI" src/nodes`), `src/nodes/process/step-node.tsx:184-190`, `src/nodes/tree/tree-node.tsx` (lines 55, 66–67, 89, 120, 140, about 207–242, 286–287, 356), `src/nodes/tree/tree-data.ts:56-57`, `src/interaction/drill-down-view.tsx:136-160`, `src/interaction/drill-refs.ts` (`DRILL_UI.tooltip`)
- Modify (browser tests): `tests/drill-in-promote.mjs:374`, `tests/process-subprocess.mjs:438`, `tests/tree-activation.mjs:997`, `tests/tree-reading.mjs:352-376`

**Interfaces:**
- Consumes: the element cards from Task 6, the hint from Task 5.
- Produces: no `title` tooltip on drill elements; `DRILL_UI` keeps `hint` and `aria` only; no `tree-description-popover`.

- [ ] **Step 1: Update the browser tests to the card (they fail until Step 2)**

`tests/drill-in-promote.mjs` (the `title` assertion at about line 374), replace with:

```js
        await tile.hover();
        const tileCard = page.locator('[data-slot="details-card"]');
        await expect(tileCard).toContainText("Architecture: Analytics Cloud tenant");
        await expect(tileCard.locator('[data-slot="details-card-hint"]')).toHaveText(
          "Press Enter or double-click to open it read-only.",
        );
        await page.mouse.move(0, 0);
        await expect(tileCard).toHaveCount(0);
        assert.equal(
          await tile.locator('[data-slot="mk-tile"]').getAttribute("title"),
          null,
          "the card replaces the tooltip",
        );
```

`tests/process-subprocess.mjs` (the `tip` assertion at about line 438), replace with:

```js
      await step.hover();
      const stepCard = page.locator('[data-slot="details-card"]');
      await expect(stepCard).toContainText("Process: Contract review");
      await expect(stepCard).toContainText("Legal reads the contract");
      await page.mouse.move(0, 0);
      await expect(stepCard).toHaveCount(0);
```

`tests/tree-activation.mjs` (the `title` assertion at about line 997), replace with:

```js
    await card.hover();
    const treeCard = page.locator('[data-slot="details-card"]');
    await expect(treeCard).toContainText("Taking orders end to end.");
    await expect(treeCard).toContainText("Process: Order flow");
    await page.mouse.move(0, 0);
    await expect(treeCard).toHaveCount(0);
```

`tests/tree-reading.mjs` (lines 352–376), replace the popover and "Read full description" checks with:

```js
      await description.hover();
      const readCard = page
        .locator('[data-slot="details-card"]')
        .filter({ hasText: longDescription });
      await expect(readCard).toBeVisible();
      await page.keyboard.press("Escape");
      await page.mouse.move(0, 0);
      await expect(readCard).toHaveCount(0);
      const analytics = page
        .locator(".react-flow__node")
        .filter({ hasText: "Analytics and reporting" })
        .first();
      await analytics.focus();
      await page.keyboard.press("?");
      await expect(readCard).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(readCard).toHaveCount(0);
      await expect(analytics).toBeFocused();
```

The variables used above (`tile`, `step`, `card`, `description`, `longDescription`, `page`) already exist at those lines; change only the assertions shown.

- [ ] **Step 2: Remove the tooltips and the popover**

- `participant-node.tsx:290`: delete `title={DRILL_UI.tooltip(drill)}`.
- `tile-node.tsx:209`: delete `title={drill ? DRILL_UI.tooltip(drill) : undefined}`.
- `composite-node.tsx:89`: delete `title={DRILL_UI.hint}` from the drill-kind `Badge`.
- `step-node.tsx:184-190`: the tooltip becomes `const tooltip = imported ? PROC_EXPANSION_UI.tooltip(hostTitle ?? "") : undefined;` (the drill branch goes).
- `tree-node.tsx`: `TreeDescription` (line 140) becomes

```tsx
function TreeDescription({ description }: { description: string }) {
  return (
    <div className="min-w-0 [contain:inline-size]">
      <span
        data-slot="tree-node-description"
        className="line-clamp-2 min-w-0 break-words text-meta font-normal text-muted-foreground"
      >
        {description}
      </span>
    </div>
  );
}
```

  Update its call site (line 120) to pass only `description`. Delete the Popover and its "Read full description" Button (about lines 207–242) and their now-unused imports. Remove the `tooltip` prop from `TreeCard` (lines 55, 66–67, 89) and the line that computes it (line 356). Update the comment at lines 286–287 to say the details card shows the full description.
- `tree-data.ts:56-57`: delete `readDescription` and the `description` it fed, if nothing else reads them (`grep -rn "readDescription" src`).
- `drill-down-view.tsx:136-160`: replace the `aria-controls` anchor check with

```ts
        // A details card handles its own Escape before the drill navigation does.
        document.querySelector(
          '[data-slot="details-card"][data-state="open"]',
        ) !== null ||
```

- `drill-refs.ts`: delete `DRILL_UI.tooltip`; keep `hint` and `aria`.

- [ ] **Step 3: Unit tests and lint**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS. If a unit test asserts a removed `title` or the popover markup, update it to assert its absence (the card is covered in Task 6 and Task 12).

- [ ] **Step 4: Run the four browser tests in a sandbox copy**

These four tests start the app against the checkout they run in. Run them in a throwaway copy, never the shared checkout:

```bash
SANDBOX=$(mktemp -d)/atlas && git worktree add --detach "$SANDBOX" HEAD && rsync -a --exclude node_modules --exclude .git ./ "$SANDBOX"/ && ln -s "$PWD/node_modules" "$SANDBOX/node_modules"
(cd "$SANDBOX" && for t in drill-in-promote process-subprocess tree-activation tree-reading; do node tests/$t.mjs || echo "FAIL $t"; done)
git worktree remove --force "$SANDBOX"
```

Expected: no `FAIL` lines. A failure that also happens on `main` without this change is pre-existing (record it, do not fix it here).

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/nodes/sequence/participant-node.tsx src/nodes/marketecture/tile-node.tsx src/nodes/composite-node.tsx src/nodes/process/step-node.tsx src/nodes/tree/tree-node.tsx src/nodes/tree/tree-data.ts src/interaction/drill-down-view.tsx src/interaction/drill-refs.ts tests/drill-in-promote.mjs tests/process-subprocess.mjs tests/tree-activation.mjs tests/tree-reading.mjs
git commit -m "feat(nodes): the reference card replaces drill tooltips and the tree popover (DG-114)"
```

(Use the real paths `grep` reported in Step 2 if any differ.)

---

### Task 8: Visual view — chips keep identity, a single-member box shows its node's card

**Files:**
- Modify: `src/visual/visual-protocols.ts:5-27`
- Create: `src/visual/sole-member.ts`, `src/visual/box-details-card.tsx`
- Modify: `src/visual/capability-box-node.tsx` (HoverCard delays at about line 94, summary portal at lines 312–328)
- Test: `scripts/tests/visual-protocols.test.mjs` (append), `scripts/tests/visual-sole-member.test.mjs` (new)

**Interfaces:**
- Consumes: `VisualRelationship` (extends `ArchFlowSpec`, so it already carries `protocolComponent` from the resolved AST); `CardBody`, `detailsCardClass`, `resolveNodeDetails`, `catalogNameOfNode`, `useCatalogEntry`, `useDiagram((s) => s.drawn.graph?.nodes)`; `CARD_OPEN_DELAY_MS`, `CARD_CLOSE_DELAY_MS` (`src/interaction/interaction-store.ts`, no store-cycle imports).
- Produces: `VisualProtocol` includes `protocolComponent`; `soleMemberOf(data: { members: readonly { id: string }[]; aside?: unknown }): string | undefined`; `BoxDetailsCard({ memberId }: { memberId: string })` (default export for `lazy`).

- [ ] **Step 1: Write the failing tests**

Append to `scripts/tests/visual-protocols.test.mjs`:

```js
test("DG-114: visual chips keep a diagram's identity; aggregation follows the diagram", () => {
  const gateway = { path: "refs/gateway.yaml", title: "Data gateway", kind: "architecture" };
  const broker = { path: "refs/broker.yaml", title: "Broker", kind: "sequence" };
  const rel = (protocolRef, protocolComponent) => ({
    id: protocolRef,
    from: "a",
    to: "b",
    protocolRef,
    protocol: protocolComponent.title,
    protocolComponent,
  });
  const same = visualProtocols({
    relationships: [rel("ws/refs/gateway", gateway), rel("ws/refs/gateway", gateway)],
  });
  assert.equal(same.length, 1);
  assert.deepEqual(same[0].protocolComponent, gateway);
  assert.equal(
    visualProtocols({
      relationships: [rel("ws/refs/gateway", gateway), rel("ws/refs/broker", broker)],
    }).length,
    2,
  );
});

test("DG-114: a compiled visual chip names the workspace diagram", () => {
  const yaml = base.replace(
    "protocol: HTTPS 443, protocolRef: catalog/generic/https",
    "protocolRef: ws/refs/gateway",
  );
  const files = new Map([
    ["refs/gateway.yaml", { text: 'diagram: "1"\ntitle: Data gateway\nnodes: [{ id: gw }]\n', mtime: 1 }],
  ]);
  const checked = checkText(yaml, iconNames, { files });
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  const lens = resolveVisual(checked.ast, { catalog: catalogLookupOf([]) }).lens;
  const [chip] = graphOf(lens).edges[0].data.protocols;
  assert.equal(chip.protocol, "Data gateway");
  assert.equal(chip.protocolComponent.kind, "architecture");
});
```

Create `scripts/tests/visual-sole-member.test.mjs`:

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { soleMemberOf } = (
  await runnerImport(`${root}src/visual/sole-member.ts`, { root, configFile: false, logLevel: "error" })
).module;

test("a box standing for one node names it; a merged or aside box does not", () => {
  assert.equal(soleMemberOf({ members: [{ id: "a", title: "A" }] }), "a");
  assert.equal(soleMemberOf({ members: [{ id: "a" }, { id: "b" }] }), undefined);
  assert.equal(soleMemberOf({ members: [{ id: "a" }], aside: true }), undefined);
  assert.equal(soleMemberOf({ members: [] }), undefined);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/visual-protocols.test.mjs scripts/tests/visual-sole-member.test.mjs`
Expected: FAIL — `protocolComponent` dropped; `sole-member.ts` missing.

- [ ] **Step 3: Keep the identity in `visual-protocols.ts`**

```ts
export type VisualProtocol = Pick<
  VisualRelationship,
  "protocol" | "protocolRef" | "protocolCatalog" | "protocolComponent" | "secure"
>;
```

and in the loop:

```ts
    const { protocol, protocolRef, protocolCatalog, protocolComponent, secure } =
      relationship;
    const value = {
      protocol,
      protocolRef,
      protocolCatalog,
      secure,
      ...(protocolComponent ? { protocolComponent } : {}),
    };
```

The aggregation key stays `JSON.stringify([protocol, protocolRef, protocolCatalogKey(protocolCatalog), secure])`; `protocolRef` already separates diagrams. `VisualFlowLabel` (`src/visual/visual-flow-edge.tsx:77`) renders `ProtocolChip`, so visual chips get the card from Task 5.

- [ ] **Step 4: The single-member box card**

Create `src/visual/sole-member.ts`:

```ts
/** DG-114: the node a capability box stands for, when it stands for exactly one. */
export const soleMemberOf = (data: {
  members: readonly { id: string }[];
  aside?: unknown;
}): string | undefined =>
  data.members.length === 1 && !data.aside ? data.members[0].id : undefined;
```

Create `src/visual/box-details-card.tsx`:

```tsx
/** DG-114: a single-member box's card is its node's card. Lazy: it imports the diagram store. */
import { useId } from "react";
import { HoverCardContent } from "@elabs-ai/components-ui";
import { useCatalogEntry } from "../catalog/catalog-service";
import { useDiagram } from "../state/diagram-store";
import { CardBody } from "../interaction/details-card";
import { detailsCardClass } from "../interaction/details-card-body";
import {
  catalogNameOfNode,
  resolveNodeDetails,
} from "../interaction/node-details";

export default function BoxDetailsCard({ memberId }: { memberId: string }) {
  const titleId = useId();
  const node = useDiagram((s) =>
    s.drawn.graph?.nodes.find((candidate) => candidate.id === memberId),
  );
  const entry = useCatalogEntry(catalogNameOfNode(node));
  const iconEntry = useCatalogEntry(entry?.part ? entry.icon : undefined);
  const details = node ? resolveNodeDetails(node, entry, iconEntry) : undefined;
  if (!details) return null;
  return (
    <HoverCardContent
      side="right"
      align="start"
      collisionPadding={8}
      data-slot="details-card"
      data-diagram-export="exclude"
      aria-labelledby={titleId}
      className={detailsCardClass(details)}
    >
      <CardBody details={details} titleId={titleId} />
    </HoverCardContent>
  );
}
```

In `src/visual/capability-box-node.tsx`:

```tsx
import { lazy, Suspense, useState } from "react";
import { CARD_CLOSE_DELAY_MS, CARD_OPEN_DELAY_MS } from "../interaction/interaction-store";
import { soleMemberOf } from "./sole-member";
const BoxDetailsCard = lazy(() => import("./box-details-card"));
```

In the component, `const cardMember = soleMemberOf(data);`. The `HoverCard` becomes:

```tsx
    <HoverCard
      openDelay={cardMember ? CARD_OPEN_DELAY_MS : 150}
      closeDelay={cardMember ? CARD_CLOSE_DELAY_MS : 100}
      open={settled && hoverOpen}
      onOpenChange={setHoverOpen}
    >
```

and the summary portal (lines 312–328) is wrapped so a single member shows the card instead:

```tsx
      {cardMember ? (
        settled && hoverOpen ? (
          <Suspense fallback={null}>
            <BoxDetailsCard memberId={cardMember} />
          </Suspense>
        ) : null
      ) : (
        createPortal(/* the existing summary, unchanged */, document.body)
      )}
```

The existing `onlyMember` / `soleMember` header logic stays as it is.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/visual-protocols.test.mjs scripts/tests/visual-sole-member.test.mjs`
Expected: PASS.

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS. A `__vite_ssr_import_N__ before initialization` failure means a static import reached the diagram store; keep `box-details-card.tsx` behind `lazy`.

- [ ] **Step 6: Commit (only on the owner's go-ahead)**

```bash
git add src/visual/visual-protocols.ts src/visual/sole-member.ts src/visual/box-details-card.tsx src/visual/capability-box-node.tsx scripts/tests/visual-protocols.test.mjs scripts/tests/visual-sole-member.test.mjs
git commit -m "feat(visual): diagram chips and single-member boxes show the reference card (DG-114)"
```

---

### Task 9: Published pages keep connection diagrams

**Files:**
- Modify: `src/viewer/create-snapshot.ts` (icon loop at about line 286; `walk`, after the `rec.ref` block at lines 326–334)
- Test: `scripts/tests/publish-snapshot.test.mjs` (append)

**Interfaces:**
- Consumes: the embedded-name map `names` (path to `embedded/component-N.yaml`) the walk already builds; `refFileOf`.
- Produces: every embedded document's `ws/` `protocolRef` reads `ws/embedded/component-N.yaml`; a diagram chip's own non-`lucide/` icon is embedded.

- [ ] **Step 1: Write the failing test**

Append to `scripts/tests/publish-snapshot.test.mjs` (`root`, `defaults`, `createViewerSnapshot` and `validateSnapshot` are its existing helpers; a snapshot keeps every document in `snapshot.documents`, keyed `published.yaml` and `embedded/component-N.yaml`, and the published sanitizer keeps `component.icon`):

```js
const surface = (
  await runnerImport(`${root}src/server-surface.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("DG-114: documents whose connections name each other publish with embedded references", async () => {
  const A =
    'diagram: "1"\ntitle: A\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/b}\n';
  const B =
    'diagram: "1"\ntitle: B\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/a}\n';
  const ROOT =
    'diagram: "1"\ntitle: Root\nnodes: [{id: p}, {id: q}]\nflows:\n  - p -> q: {protocolRef: ws/refs/b}\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: ROOT,
    loadDocument: async (path) => ({ "refs/b.yaml": B, "refs/a.yaml": A })[path],
  });
  validateSnapshot(snapshot);
  assert.equal(Object.keys(snapshot.documents).length, 3);
  for (const [name, text] of Object.entries(snapshot.documents)) {
    assert.match(text, /protocolRef: ws\/embedded\/component-\d+\.yaml/, name);
    assert.doesNotMatch(text, /ws\/refs\//, name);
  }
  const files = new Map(
    Object.entries(snapshot.documents)
      .filter(([name]) => name !== "published.yaml")
      .map(([name, text]) => [name, { text, mtime: 1 }]),
  );
  const checked = surface.checkText(
    snapshot.documents["published.yaml"],
    surface.ICON_NAMES,
    { files },
  );
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  assert.equal(checked.spec.edges[0].data.protocolComponent.title, "B");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/publish-snapshot.test.mjs`
Expected: FAIL — a document's `protocolRef` still reads `ws/refs/…` (the walk embeds these documents but renames only `ref`).

- [ ] **Step 3: Implement**

In the icon loop (about line 286), after the existing catalog icon lines:

```ts
    const component = edge.data?.protocolComponent as
      | { icon?: string }
      | undefined;
    if (component?.icon && !component.icon.startsWith("lucide/"))
      icons.add(component.icon);
```

In `walk`, directly after the `rec.ref` rewrite block (lines 326–334):

```ts
      if (typeof rec.protocolRef === "string") {
        const path = refFileOf(rec.protocolRef);
        if (path) {
          const embedded = names.get(path);
          if (!embedded) throw new Error("A required reference was not embedded.");
          rec.protocolRef = `ws/${embedded}`;
        }
      }
```

- [ ] **Step 4: Run it to verify it passes**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/publish-snapshot.test.mjs scripts/tests/visual-protocols.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/viewer/create-snapshot.ts scripts/tests/publish-snapshot.test.mjs
git commit -m "feat(viewer): published pages keep the diagrams connections name (DG-114)"
```

---

### Task 10: Editor completion and hover for `protocolRef`

**Files:**
- Modify: `src/editor/language-service.ts` (`add` at line 202, `sortText` at 229, the reference block at 362–393, hover at 481)
- Modify: `scripts/tests/helpers/hosted-completions-entry.ts` (one export)
- Test: `scripts/tests/hosted-ref-completions.test.mjs` (append)

**Interfaces:**
- Consumes: `catalogService` (`src/catalog/catalog-service.ts`: `all()`, `get()`, `ready()`; settles on the bundled repository catalog when fetch returns 404).
- Produces: at `protocolRef:` every catalog entry is offered (protocol-tagged first) plus workspace diagrams; hover on a `ws/` `protocolRef` names the diagram.

- [ ] **Step 1: Write the failing test**

Add to `scripts/tests/helpers/hosted-completions-entry.ts`:

```ts
export { catalogService } from "../../../src/catalog/catalog-service";
```

Append to `scripts/tests/hosted-ref-completions.test.mjs`:

```js
const FLOW_DOC = (ref) =>
  `diagram: "1"\ntitle: Checkout\nnodes: [{ id: api }, { id: db }]\nflows:\n  - api -> db:\n      protocolRef: ${ref}`;

test("DG-114: protocolRef offers workspace diagrams and every catalog item, protocol-tagged first", async () => {
  ui.diagramStore.set({ path: "examples/checkout.yaml" });
  ui.workspaceStore.set({
    tree: {
      files: [
        { path: "examples/checkout.yaml", title: "Checkout" },
        { path: "components/edge.yaml", title: "Edge" },
      ],
    },
  });
  await ui.catalogService.ready();
  const text = FLOW_DOC("");
  const editor = fakeEditor(text);
  const items = await editor.complete(text.length);
  editor.release();
  const labels = items.map((item) => item.label);
  assert.ok(labels.includes("ws/components/edge"), labels.slice(0, 20).join(","));
  assert.ok(!labels.includes("ws/examples/checkout"), "never the document itself");
  const tags = new Map(ui.catalogService.all().map((e) => [`catalog/${e.name}`, e.tags]));
  const offered = items.filter((item) => tags.has(item.label));
  const tagged = offered.filter((item) => tags.get(item.label).includes("protocol"));
  const untagged = offered.filter((item) => !tags.get(item.label).includes("protocol"));
  assert.ok(tagged.length > 0 && untagged.length > 0, "both groups are offered");
  const sorted = (list) => list.map((item) => item.sortText).sort();
  assert.ok(sorted(tagged).at(-1) < sorted(untagged)[0], "protocol-tagged first");

  const linked = FLOW_DOC("ws/components/edge");
  const hovering = fakeEditor(linked);
  const hover = await hovering.hover(linked.length - 2);
  hovering.release();
  assert.equal(hover.contents[0].value, "Edge\n\ncomponents/edge\\.yaml");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/hosted-ref-completions.test.mjs`
Expected: FAIL — no `ws/` items at `protocolRef:`; untagged entries absent; hover `undefined`.

- [ ] **Step 3: Implement**

In `src/editor/language-service.ts`:
- `add(value, detail, itemKind, documentation, raw = false, search = "", group = "")`; `sortText` becomes `` `${value.toLowerCase().startsWith(prefix) ? "0" : "1"}${group}${value}` ``.
- In the reference block, drop the `(context.key !== "protocolRef" || entry.tags.includes("protocol"))` filter and pass `context.key === "protocolRef" ? (entry.tags.includes("protocol") ? "0" : "1") : ""` as `group`.
- The workspace loop condition becomes `(context.key === "ref" || context.key === "protocolRef") && !prefix.startsWith("catalog/")`, passing `context.key === "protocolRef" ? "1" : ""` as `group`. It still skips the document itself.
- Hover (line 481): accept `(context.key === "ref" || context.key === "protocolRef") && value.startsWith("ws/")`.

- [ ] **Step 4: Run it to verify it passes**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/hosted-ref-completions.test.mjs`
Expected: PASS, including the four existing tests (their `sortText` gains an empty group, so `ref:` ordering is unchanged).

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add src/editor/language-service.ts scripts/tests/helpers/hosted-completions-entry.ts scripts/tests/hosted-ref-completions.test.mjs
git commit -m "feat(editor): protocolRef completes workspace diagrams and any catalog item (DG-114)"
```

---

### Task 11: Contracts, schema and authoring guidance

**Files:**
- Modify: `docs/dialect-v1.md:183-189`, `docs/dialect-v2.md:34-38` and the table row at about line 316, `docs/dialect-v0.md:179`
- Modify: `src/spec/dialect/definitions.ts` (strings at about lines 514, 559, 1916), then regenerate `schema/`
- Modify: `server/mcp/tools/compose.mjs:74`, `server/authoring-guidance.mjs:16`, `server/managed/mcp/dialect-guide.mjs:93-96,201,205`, `server/managed/mcp/kind-guide.mjs:51,62,75,84,95`

**Interfaces:** none (text only). No test pins these strings (`grep -rn "protocol tag" scripts/tests` returns nothing).

- [ ] **Step 1: Dialect contracts**

`docs/dialect-v1.md:183-189`: replace the paragraph that says a protocol reference "does not yet show that component's details on the chip, and a missing component file is not yet reported" and that "The entry must have the catalog's `protocol` tag; otherwise the reference is `ref-invalid`" with:

> A protocol reference names a catalog entry (`catalog/<vendor>/<entry>`) or a workspace diagram of any kind (`ws/<path>`). A workspace diagram resolves one level deep: the chip shows its own icon, else its kind's icon, and its title when `protocol` is omitted (an explicit `protocol`, including `""`, is kept). Its card shows the kind, description, documentation, a preview and "Open diagram". A connection reference never expands and never produces `ref-cycle` or `ref-depth`; two documents may name each other. A missing file is `ref-missing` and an unreadable one `ref-invalid`, both at the connection's `protocolRef`. Any catalog entry is accepted; editor completion lists entries tagged `protocol` first.

Keep the existing `usableIn` sentences unchanged.

`docs/dialect-v2.md:34-38`: replace "exact catalog entry tagged `protocol`" with "catalog entry or workspace diagram (`ws/<path>`), as `docs/dialect-v1.md` describes", and the sentence on "what a component reference does today" with "A workspace diagram shows its identity and card on the chip in every kind." Update the table row at about line 316 to the same rule. `docs/dialect-v0.md:179`: same one-line rule.

- [ ] **Step 2: Definitions and schema**

In `src/spec/dialect/definitions.ts`, the three `protocolRef` descriptions (about lines 514, 559, 1916) read "…tagged protocol, or ws/<folder>/…/<component> for a workspace component…". Change each to: `catalog/<vendor>/<entry> for any catalog item, or ws/<folder>/…/<diagram> for a workspace diagram of any kind; the chip shows its icon and name.`

Run: `pnpm schema:build`
Expected: `schema/arch-diagram.v1.schema.json` and `schema/arch-diagram.v2.schema.json` change only in those descriptions (`git diff --stat schema/`).

- [ ] **Step 3: Authoring guidance**

- `server/mcp/tools/compose.mjs:74` and `server/authoring-guidance.mjs:16`: drop "verify its protocol tag"; say a connection may name any catalog item or a workspace diagram (`ws/<path>`).
- `server/managed/mcp/dialect-guide.mjs`: line 93 becomes "protocolRef (a catalog/<vendor>/<entry> item or a ws/<path> workspace diagram)"; line 94 drops the tag verification and "untagged entries are errors" (keep "missing entries are errors"); line 96 mentions that a `ws/` diagram is pinned like other references; line 201 (`bad-ref`) becomes "…protocolRef accepts catalog references and workspace diagrams."; line 205 (`ref-invalid`) becomes "The referenced diagram cannot be read as a diagram."
- `server/managed/mcp/kind-guide.mjs` lines 51, 62, 75, 84, 95: drop "Verify the protocol tag"; keep the rest of each line.

The managed guide is served by the production runtime; these are string edits only, no new imports (`scripts/tests/managed-boundary.test.mjs` stays green).

- [ ] **Step 4: Verify**

Run: `grep -rn "protocol tag\|tagged protocol\|tagged \`protocol\`" docs/dialect-v*.md src/spec/dialect/definitions.ts server schema`
Expected: no line that states the tag as a requirement (a mention of tagged entries listed first is fine).

Run: `pnpm lint && node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-boundary.test.mjs && pnpm format:check`
Expected: PASS.

- [ ] **Step 5: Commit (only on the owner's go-ahead)**

```bash
git add docs/dialect-v0.md docs/dialect-v1.md docs/dialect-v2.md src/spec/dialect/definitions.ts schema/arch-diagram.v1.schema.json schema/arch-diagram.v2.schema.json server/mcp/tools/compose.mjs server/authoring-guidance.mjs server/managed/mcp/dialect-guide.mjs server/managed/mcp/kind-guide.mjs
git commit -m "docs(dialect): connections name any catalog item or workspace diagram (DG-114)"
```

---

### Task 12: Gates and real-browser acceptance

**Files:**
- Create: `tests/reference-cards.mjs`

**Interfaces:**
- Consumes: everything above; the sandbox bootstrap of `tests/local-card-previews.mjs` (lines 1–74: imports, `mkdtemp`, `results`/`errors`/`writes`, `try {`, evidence folder, copy of `src`, `server`, `scripts`, `schema`, `public`, `workspace`, `catalog`, `patches`, `index.html`, `package.json`, `vite.config.ts`, `tsconfig.json`, `node_modules` symlink, vite config patch; lines 83–109: vite on `REVIEW_PORT` default 5199 and the `/api/session` poll) and its closing lines 174–187; the export flow of `tests/component-preview.mjs:161-215`.
- Produces: `node tests/reference-cards.mjs` exits 0 and writes screenshots and `results.json` to `UI_EVIDENCE`.

- [ ] **Step 1: Write the harness**

Start `tests/reference-cards.mjs` with lines 1–74 of `tests/local-card-previews.mjs` copied verbatim (imports through the vite config patch), with three changes: delete its `fixtures` object (lines 23–30), set the sandbox prefix to `"atlas-reference-cards-"`, and set the default evidence folder to `"/tmp/atlas-reference-cards"`. Do not copy its card-proof fixture writes (lines 75–82). Also import `pathToFileURL` from `node:url`. The repository has no `workspace/refs/` folder, so the `mkdir` below cannot collide. Then write the fixtures into the sandbox:

```js
  const refs = path.join(sandbox, "workspace", "refs");
  await mkdir(refs);
  await writeFile(
    path.join(refs, "gateway.yaml"),
    'diagram: "1"\ntitle: Data gateway\ncomponent:\n  icon: lucide/server\n  description: Moves data between sites.\nnodes: [{id: gw, title: Gateway}, {id: db, title: Store}]\nflows:\n  - gw -> db: {label: Write}\n',
  );
  await writeFile(
    path.join(refs, "org-chart.yaml"),
    'diagram: "2"\nkind: tree\nnodes:\n  - id: ceo\n    title: CEO\n    children:\n      - {id: cto, title: CTO}\n',
  );
  await writeFile(
    path.join(refs, "host.yaml"),
    'diagram: "1"\ntitle: Reference host\nnodes: [{id: a, title: Source, description: Reads the source.}, {id: b, title: Target}, {id: c, title: Sink}]\nflows:\n  - a -> b: {label: Sync, protocolRef: ws/refs/gateway, secure: tls}\n  - b -> c: {label: Load, protocolRef: catalog/generic/https}\n  - a -> c: {label: Org, protocolRef: ws/refs/org-chart}\nvisual:\n  lanes: [{id: source, role: sources, title: Source}, {id: target, role: targets, title: Target}]\n  boxes:\n    - {id: a, lane: source, title: Source, members: [a]}\n    - {id: bc, lane: target, title: Targets, members: [b, c]}\n',
  );
  await writeFile(
    path.join(refs, "sequence-host.yaml"),
    'diagram: "2"\nkind: sequence\nparticipants:\n  - {id: u, title: User}\n  - {id: g, ref: ws/refs/gateway}\nmessages:\n  - u -> g: {label: Call, protocolRef: ws/refs/gateway}\n',
  );
```

Then lines 83–109 (spawn, poll) verbatim. Then the checks:

```js
  browser = await chromium.launch();
  const chip = (page, name) =>
    page
      .locator('[data-slot="edge-label-cluster-protocol"][tabindex="0"]')
      .filter({ hasText: name })
      .first();
  const card = (page) => page.locator('[data-slot="details-card"]');
  const box = (locator) => locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) };
  });
  for (const theme of ["light", "dark"])
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.addInitScript(
        (theme) => localStorage.setItem("the source repository-theme-preference", `org-${theme}`),
        theme,
      );
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (request.url().includes("/api/workspace/") && !["GET", "HEAD"].includes(request.method()))
          writes.push({ url: request.url(), method: request.method() });
      });
      await page.goto(`${base}/#d/refs/host.yaml`);
      // Criterion 1 and 6: the diagram chip, its 480 px card and 352 px preview.
      const gateway = chip(page, "Data gateway");
      await expect(gateway).toBeVisible({ timeout: 30000 });
      await gateway.hover();
      await expect(card(page)).toBeVisible();
      const preview = card(page).locator('[data-slot="component-preview"]');
      await expect(preview).toBeVisible();
      await expect(card(page).getByText("Architecture", { exact: true })).toBeVisible();
      await expect(card(page)).toContainText("Moves data between sites.");
      await expect(card(page).getByRole("link", { name: "Open diagram", exact: true })).toBeVisible();
      const wide = await box(card(page));
      if (width === 1440) {
        assert.equal(wide.width, 480, `${theme}: diagram card width`);
        assert.equal((await box(preview)).height, 352, `${theme}: preview height`);
      }
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${theme} ${width}: no horizontal scroll`,
      );
      await card(page).screenshot({ path: path.join(evidence, `${theme}-${width}-diagram-card.png`) });
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      // Criterion 6: the catalog card stays 320 px.
      await chip(page, "HTTPS").hover();
      await expect(card(page)).toBeVisible();
      if (width === 1440) assert.equal((await box(card(page))).width, 320, `${theme}: catalog card width`);
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      // Review Focus 5: keyboard path past the inert preview, Escape returns focus.
      await gateway.focus();
      await page.keyboard.press("Enter");
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Tab");
      const focusedInside = await page.evaluate(() => {
        const el = document.activeElement;
        return Boolean(el?.closest('[data-slot="details-card"]')) && !el.closest("[inert]");
      });
      assert.ok(focusedInside, `${theme} ${width}: Tab lands on a card control`);
      await page.keyboard.press("Escape");
      await expect(card(page)).toHaveCount(0);
      await expect(gateway).toBeFocused();
      // Criterion 1: an untitled tree diagram goes by its file name with the tree mark.
      await expect(chip(page, "org-chart").locator(".lucide-folder-tree")).toHaveCount(1);
      // Criterion 8: a sequence participant referencing a diagram opens the card with the hint.
      await page.goto(`${base}/#d/refs/sequence-host.yaml`);
      const participant = page.locator('.react-flow__node[data-id="g"]');
      await participant.hover();
      await expect(card(page).locator('[data-slot="details-card-hint"]')).toHaveText(
        "Press Enter or double-click to open it read-only.",
      );
      await page.mouse.move(0, 0);
      await participant.focus();
      await page.keyboard.press("?");
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(participant).toBeFocused();
      // Criterion 8: canvas-only preview mode opens the card on click.
      await page.goto(`${base}/#d/refs/host.yaml&canvas=only`);
      // Every architecture node has a card; node `a` shows its description.
      await page.locator('.react-flow__node[data-id="a"]').click();
      await expect(card(page)).toContainText("Reads the source.");
      await page.keyboard.press("Escape");
      await expect(card(page)).toHaveCount(0);
      await chip(page, "Data gateway").click();
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Escape");
      // Criterion 10: the visual view.
      await page.goto(`${base}/#d/refs/host.yaml&lens=visual`);
      const visualChip = chip(page, "Data gateway");
      await expect(visualChip).toBeVisible({ timeout: 30000 });
      await visualChip.hover();
      await expect(card(page).locator('[data-slot="component-preview"]')).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      const merged = page.locator('[data-slot="capability-box"]').filter({ hasText: "Targets" });
      await merged.hover();
      await page.waitForTimeout(700);
      await expect(card(page)).toHaveCount(0);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: path.join(evidence, `${theme}-${width}-visual.png`) });
      results.push({ theme, width, wide });
      await context.close();
    }
```

Criterion 10 also needs the single-member box: insert this block before the `const merged = …` line above. Box "Source" stands for node `a` alone, so it shows node `a`'s card:

```js
      const single = page.locator('[data-slot="capability-box"]').filter({ hasText: "Source" }).first();
      await single.hover();
      await expect(card(page)).toContainText("Reads the source.");
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
```

Then the offline page (criterion 11), once, light theme at 1440:

```js
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(`${base}/#d/refs/host.yaml`);
    await expect(chip(page, "Data gateway")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const downloadEvent = page.waitForEvent("download", { timeout: 120000 });
    await page.getByRole("menuitem", { name: "Interactive HTML", exact: true }).click();
    const htmlPath = path.join(evidence, "reference-host.html");
    await (await downloadEvent).saveAs(htmlPath);
    const offline = await context.newPage();
    const requests = [], offlineErrors = [];
    offline.on("request", (request) => {
      if (/^https?:/.test(request.url())) requests.push(request.url());
    });
    offline.on("pageerror", (error) => offlineErrors.push(error.message));
    await offline.goto(pathToFileURL(htmlPath).href);
    const offlineChip = chip(offline, "Data gateway");
    await expect(offlineChip.locator(".lucide-server")).toHaveCount(1);
    await offlineChip.focus();
    await offline.keyboard.press("Enter");
    await expect(
      card(offline).locator('[data-slot="component-preview"] .react-flow__node[data-id="gw"]'),
    ).toBeVisible();
    assert.deepEqual(requests, []);
    assert.deepEqual(offlineErrors, []);
    await offline.screenshot({ path: path.join(evidence, "offline.png") });
    await context.close();
  }
```

End with lines 174–187 of `tests/local-card-previews.mjs` copied verbatim: `assert.deepEqual(errors, [])`, `assert.deepEqual(writes, [])`, the `results.json` write, the summary `console.log` and the `finally` cleanup.

- [ ] **Step 2: Run the gates**

Run: `pnpm check`
Expected: typecheck, ESLint, all Node tests, production build and UI audit pass.

Run: `pnpm format:check && pnpm planning:check`
Expected: PASS.

- [ ] **Step 3: Run the browser acceptance in the sandbox**

Run: `UI_EVIDENCE="$TMPDIR/atlas-reference-cards" node tests/reference-cards.mjs`
Expected: exit 0; the final JSON line shows four cases, `errors: []`, `writes: []`. Open the screenshots in the evidence folder and look at both themes at both widths.

Then re-run the four legacy browser tests from Task 7 Step 4 and `tests/component-preview.mjs` and `tests/local-card-previews.mjs` the same way (they sandbox themselves or run in the throwaway worktree). Record any failure that also occurs on `main` as pre-existing.

- [ ] **Step 4: Commit (only on the owner's go-ahead)**

```bash
git add tests/reference-cards.mjs
git commit -m "test(browser): reference cards across kinds, views, widths and the offline page (DG-114)"
```

---

## Acceptance coverage

| Criterion (DG-114) | Covered by |
|---|---|
| 1. Six kinds, `ws/` reference, no `protocol`: title and icon | Task 1 tests; Task 4 mark; Task 12 browser |
| 2. `protocol: JDBC` and `""` kept | Task 1 tests |
| 3. Missing and unreadable at `.protocolRef`, text kept | Task 2 tests |
| 4. Untagged catalog item resolves; `bad-ref` unchanged | Task 3 tests |
| 5. Self and mutual references never cycle | Task 1 tests; Task 2 cyclic-expansion test |
| 6. 320 / 480 px, 352 px preview, 390 px fits | Task 5 tests; Task 12 browser |
| 7. Diagram chip card: title, kind, description, preview, documentation, "Open diagram" | Task 5 (`CardBody` in the chip); Task 12 browser |
| 8. Element cards: hover, `?`, Escape, canvas-only click, none when empty | Tasks 6 and 7; Task 12 browser |
| 9. Existing chips, catalog chip width, node card tests unchanged | Task 4 legacy test; Task 6 existing tests; Task 12 catalog width |
| 10. Visual chips, aggregation, single and merged boxes | Task 8 tests; Task 12 browser |
| 11. Publish and offline page | Task 9 test; Task 12 offline check |
| 12. Completion at `protocolRef:` | Task 10 test |
| 13. `pnpm check` and sandboxed browser checks | Task 12 |

## Not covered here (disclose at delivery)

- Hosted (managed) rendering of `ws/` protocol chips: hosted editing compiles with the components its revision pins; whether a connection's diagram is pinned on hosted save is not tested by this plan.
- `scripts/tests/details-card-browser.mjs` needs a running managed server; it is not part of the sandboxed runs.
- Keyboard reachability of the visual single-member box card (Radix HoverCard opens on focus of its trigger button; Task 12 checks hover only).
