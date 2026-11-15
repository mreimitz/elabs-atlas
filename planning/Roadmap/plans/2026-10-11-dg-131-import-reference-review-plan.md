---
type: "Roadmap"
title: "DG-131 reference review when importing YAML — implementation plan"
description: "Task-by-task build plan for DG-131: every reference of every imported YAML file is checked in the browser, broken ones go to one review for the whole import, picks are written into the text at the reference's own position, and files imported together link to each other's new documents."
tags: ["roadmap", "plan"]
timestamp: "2026-10-11T22:48:00Z"
status: "done"
---

# DG-131 Reference Review When Importing YAML Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before hosted Atlas creates documents from imported YAML files, the browser checks every `ref`, `protocolRef` and `component.catalog`; broken references are listed once for the whole import in one review where the person picks a catalog entry, a published diagram or component, or another file of the import (an unpicked one is removed); files that name each other link to each other's new documents.

**Architecture:** Three pure modules carry the logic and are unit-tested against the editor's own checker: `import-scan.ts` (find broken references, same-import links and published pins), `import-rewrite.ts` (write a pick into exactly that value, or remove the key) and `import-review-model.ts` (the picker's groups and the per-file create plan). `import-yaml.ts` orchestrates read → scan → review → create in dependency order; the review is a promise held in a small store (`import-review-store.ts`) that a lazily mounted dialog (`import-review.tsx`) answers. The server is unchanged and stays authoritative.

**Tech Stack:** TypeScript, React 19, `@elabs-ai/components-ui` (`Dialog`, `ModelPicker`, `Text`, `Button`), the `yaml` package, Node's test runner with Vite `runnerImport`, Playwright in the hosted browser proof.

**Spec:** [DG-131](/Roadmap/completed/DG-131-import-reference-review/item.md) (owner-approved 2026-10-11). Builds on milestone 1, commit `09ce9960` on branch `wp/folder-import` (the folder-menu Import YAML…). Executors read the spec and this plan.

**Dry run (2026-10-11):** every code block in Tasks 1-4 was applied to `ea0b851d` and checked, then removed: `managed-import-review.test.mjs` 18/18, `managed-import-yaml.test.mjs` 15/15, `managed-ui-render.test.mjs` 25/25; Task 2 Step 8's break proof fails one test and passes when restored; typecheck, ESLint, Prettier, UI audit and build pass (the dialog builds as its own chunk); the browser-proof fixtures give exactly the review row, link, order and text the walk expects. The hosted browser proof itself was not run.

## Global Constraints

- Work in the worktree `.claude/worktrees/folder-import` on branch `wp/folder-import`. Base SHA: `git rev-parse HEAD` after the commit that adds this plan; every agent confirms its `HEAD` equals it before starting and stops if not.
- Browser only. Nothing under `server/` changes. The create path's answer (`422 Content failed validation.`) stays as it is.
- Hosted only. The review dialog mounts only for a managed session. Local mode's Import (`importYamlFile` in `src/io/files.ts`, `src/io/document-controls.tsx`) is not touched.
- User-visible strings are exactly those in `IMPORT_REVIEW_LABELS` and `IMPORT_FAILURE_LABELS` (Task 1) and the existing `FOLDER_IMPORT_LABELS` and `MANAGED_FILE_LABELS`. No other new strings.
- A file with nothing to change reaches the server byte for byte (no rewrite when a file has no edits).
- The server refuses two dependency selections with the same reference (`server/managed/source-selection.mjs`, `references.has(reference)` → `invalid-input`): pins are one per reference.
- One UI: the dialog is built from `@elabs-ai/components-ui` parts already used in this repo (`Dialog`, `DialogContent size="lg"`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `Text`, `Button`, `ModelPicker`); rows are laid out like "Review replacements" in `src/components/component-workflow.tsx`. No other design.
- One unit test file: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/<file>`. Full gate: `pnpm check` (typecheck, ESLint, all Node tests, build, UI audit) and `pnpm format:check`.
- A test failing with `__vite_ssr_import_N__ before initialization` means a static import cycle reaches `src/state/diagram-store.ts`; break the cycle, never reorder exports to hide it.
- Commit after each task. Stage paths explicitly (never `git add -A` or `git add .`). Never use bare `git stash`. Each commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The hosted browser proof (`node scripts/tests/managed-e2e-browser.mjs`) starts its own throwaway server and database and takes about 12 minutes; run it in the background and post a status line every few minutes. Never run browser tests that write `workspace/` or `catalog/` in the shared checkout.
- Never push, deploy or release. Main is fast-forwarded only on the owner's word.

## Review Focus

1. A file that links to the same imported file from two nodes sends one pin for it, never two (the server refuses a repeated reference) — pinned in Task 2.
2. A file with nothing to change (CRLF line ends, trailing spaces, comments, non-ASCII) reaches the server byte for byte — pinned in Task 2.
3. A second import started while a review is open cancels the first review, which creates nothing; the second review shows — pinned in Task 2.
4. Published diagrams and components fail to load: that group shows "could not be loaded", while "Remove link", the catalog and the import's own files still work — pinned in Task 1.
5. The server does not answer while a published `ws/<id>` reference is being resolved: nothing is created, no review opens, and every file is reported with the reason — pinned in Task 2.

## File map

| File | Responsibility | Task |
|---|---|---|
| `src/managed/import-scan.ts` (new) | Pure: broken references per file and per distinct value, same-import links, published pins, up-front failures | 1 |
| `src/managed/import-rewrite.ts` (new) | Pure: write a pick into a value's characters, or remove the key keeping the element | 1 |
| `src/managed/import-review-model.ts` (new) | Pure: choices, initial picks, picker groups, cycle check, the create plan; loads published candidates | 1 |
| `scripts/tests/helpers/import-review-entry.ts` (new) | One module graph for the review tests | 1, 3 |
| `scripts/tests/managed-import-review.test.mjs` (new) | Scan, rewrite, model and dialog tests | 1, 3 |
| `src/managed/import-review-store.ts` (new) | The open review as a promise the dialog settles | 2 |
| `src/managed/import-yaml.ts` | Read → scan → review → create in dependency order with pins | 2 |
| `src/managed/navigation.tsx:421-432` | No toast when the review is cancelled | 2 |
| `scripts/tests/helpers/managed-import-entry.ts` | Exports for the orchestrator tests | 2 |
| `scripts/tests/managed-import-yaml.test.mjs` | Fixtures that pass the checker; orchestrator tests | 2 |
| `src/managed/import-review.tsx` (new) | The review dialog and its host | 3 |
| `src/app.tsx:596-627` | Mount the host lazily for a managed session | 3 |
| `scripts/tests/fixtures/folder-import/e2e-shop.yaml`, `e2e-cart.yaml` (new) | Browser-proof files | 4 |
| `scripts/tests/managed-e2e-browser.mjs` | `folderImportWalk`; Public folder menu list; header | 4 |
| `planning/Roadmap/completed/DG-131-import-reference-review/item.md` | Design corrections; milestones ticked at delivery | 5 |

---

### Task 1: Scan, rewrite and plan (the pure core)

These three modules were prototyped and verified against the real checker before this plan was written: the 15 tests below pass with exactly this code. Copy them verbatim, then add the two new tests and `loadPublishedCandidates`.

**Files:**
- Create: `src/managed/import-scan.ts`
- Create: `src/managed/import-rewrite.ts`
- Create: `src/managed/import-review-model.ts`
- Create: `scripts/tests/helpers/import-review-entry.ts`
- Test: `scripts/tests/managed-import-review.test.mjs` (new)

**Interfaces:**
- Consumes: `checkText(text, ICON_NAMES, { catalog, files })` (`src/spec/check-text`; in `files`, an absent key means "no issue", a `null` value means `ref-missing`; `issue.range.offset` includes quotes; `range.start.line` is 1-based); `parseArchYaml`, `normalizeArch`, `CatalogLookup`, `CatalogRefEntry` (`src/spec/dialect`); `applyEdits`, `setEntryKeys`, `setFlowKeys`, `valueAt`, `yamlScalar` (`src/spec/dialect/write-back`); `catalogNameOf`, `diagramRefsOf`, `refFileOf` (`src/spec/dialect/ids`); `nearestName` (`src/spec/dialect/nearest-name`); `ResolvedReference` (`src/managed/hosted-references.ts`); `DiagramDependencySelection`, `ManagedClient` (`src/managed/client.ts`); `ModelPickerGroup` (`@elabs-ai/components-ui`).
- Produces:
  - `scanImport(inputs: readonly { name: string; text: string }[], context: ScanContext): Promise<ImportScan>`, with `ScanContext = { catalog: CatalogLookup; resolve(path: string): Promise<ResolvedReference | null> }`, `ImportScan = { files: ScannedFile[]; rows: ReviewRow[] }`, `ScannedFile = { name; text; broken: BrokenReference[]; links: BatchLink[]; pins: DiagramDependencySelection[]; failure: string | null }`.
  - `ReferenceUse = { path; key: ReferenceKey; value; offset: readonly [number, number]; line }`, `BatchLink = ReferenceUse & { target: number }`.
  - `firstError(issues): string | null`, `IMPORT_FAILURE_LABELS` (`atLine`, `anchored`, `notRemoved`, `linksTo`), `reaches(edges, start, goal)`.
  - `rewriteReferences(text, edits: readonly ReferenceEdit[]): { text: string } | { error: string }`, `ReferenceEdit = ReferenceUse & { to: string | null }`.
  - `Choice`, `Picks = ReadonlyMap<string, Choice>`, `PublishedCandidate = { documentId; publicationId; title; place }`, `IMPORT_REVIEW_LABELS`, `choiceId`, `parseChoice`, `initialPicks(rows): Map<string, Choice>`, `wouldCycle`, `PickerContext = { scan; picks; catalog: readonly CatalogRefEntry[]; published: { status: "loading" | "error" } | { status: "ready"; items } }`, `pickerGroups(row, context): ModelPickerGroup[]`, `PlannedFile = { edits; links; pins; failure }`, `ImportPlan = { files: PlannedFile[]; order: number[] }`, `planImport(scan, picks): ImportPlan`.
  - `loadPublishedCandidates(client: Pick<ManagedClient, "listLibrary">, folderName: (folderId: string) => string | null, signal?: AbortSignal): Promise<PublishedCandidate[]>`.

- [ ] **Step 1: Write the test entry and the failing tests**

`scripts/tests/helpers/import-review-entry.ts`:

```ts
// One module graph for the DG-131 reference review tests.
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export { checkText } from "../../../src/spec/check-text";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { scanImport } from "../../../src/managed/import-scan";
export { rewriteReferences } from "../../../src/managed/import-rewrite";
export {
  IMPORT_REVIEW_LABELS,
  choiceId,
  initialPicks,
  loadPublishedCandidates,
  parseChoice,
  pickerGroups,
  planImport,
} from "../../../src/managed/import-review-model";
```

`scripts/tests/managed-import-review.test.mjs`:

```js
/**
 * DG-131: the reference review of a YAML import. The scan finds every broken `ref`,
 * `protocolRef` and `component.catalog` with the editor's checker, the rewrite writes a pick
 * into exactly that value, and the model turns picks into what each file is created with.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/import-review-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const catalog = ui.bundledCatalog();
const nothingPublished = { catalog, resolve: async () => null };
const SHOP = `diagram: "1"
title: Shop
# the shop's parts
nodes:
  - id: web
    ref: ws/components/e2e-cart
  - id: pay   # payment
    ref: "catalog/acme/payment-gateway"

  - id: glue
    ref: catalog/aws/glu
flows:
  - web -> pay: { protocolRef: catalog/acme/rpc }
  - from: pay
    to: glue
    protocolRef: catalog/acme/rpc
`;
const CART = `diagram: "1"
title: Cart
nodes:
  - id: basket
    ref: catalog/acme/payment-gateway
`;
const errorsOf = (text) =>
  ui
    .checkText(text, ui.ICON_NAMES, { catalog, files: new Map() })
    .issues.filter((issue) => issue.severity === "error");

test("each broken value is one row naming every file that uses it", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      {
        name: "notes.yaml",
        text: `diagram: "1"\ntitle: Notes\nnodes:\n  - id: a\n`,
      },
      { name: "cart.yaml", text: CART },
    ],
    nothingPublished,
  );
  const gateway = scan.rows.find(
    (row) => row.value === "catalog/acme/payment-gateway",
  );
  assert.deepEqual(gateway.files, [0, 2]);
  assert.equal(gateway.uses, 2);
  assert.deepEqual(gateway.kinds, ["catalog"]);
  const rpc = scan.rows.find((row) => row.value === "catalog/acme/rpc");
  assert.equal(rpc.uses, 2);
  assert.deepEqual(rpc.kinds, ["protocol"]);
  assert.deepEqual(rpc.groups, ["files", "catalog", "published"]);
  // `ws/components/e2e-cart` names no file of this import and nothing published.
  assert.ok(scan.rows.some((row) => row.value === "ws/components/e2e-cart"));
  assert.equal(scan.files[1].broken.length, 0);
  assert.equal(scan.files[1].failure, null);
});

test("a close catalog entry is suggested by its canonical name", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const glue = scan.rows.find((row) => row.value === "catalog/aws/glu");
  assert.equal(glue.suggestion, "aws/analytics/glue");
  assert.deepEqual(ui.initialPicks(scan.rows).get("catalog/aws/glu"), {
    type: "catalog",
    name: "aws/analytics/glue",
  });
  assert.deepEqual(
    ui.initialPicks(scan.rows).get("catalog/acme/payment-gateway"),
    { type: "remove" },
  );
});

test("a file of the same import is linked by file name, with no row", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      { name: "E2E-Cart.yaml", text: CART },
    ],
    nothingPublished,
  );
  assert.equal(scan.files[0].links.length, 1);
  assert.equal(scan.files[0].links[0].target, 1);
  assert.equal(scan.files[0].links[0].value, "ws/components/e2e-cart");
  assert.ok(!scan.rows.some((row) => row.value === "ws/components/e2e-cart"));
  const plan = ui.planImport(scan, ui.initialPicks(scan.rows));
  assert.deepEqual(plan.order, [1, 0]);
});

test("two files named alike are not linked automatically", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      { name: "e2e-cart.yaml", text: CART },
      { name: "e2e-cart.yml", text: CART },
    ],
    nothingPublished,
  );
  assert.equal(scan.files[0].links.length, 0);
  assert.ok(scan.rows.some((row) => row.value === "ws/components/e2e-cart"));
});

test("files linking to each other: the closing link goes to the review, its file option disabled", async () => {
  const a = `diagram: "1"\ntitle: A\nnodes:\n  - id: x\n    ref: ws/b\n`;
  const b = `diagram: "1"\ntitle: B\nnodes:\n  - id: y\n    ref: ws/a\n`;
  const scan = await ui.scanImport(
    [
      { name: "a.yaml", text: a },
      { name: "b.yaml", text: b },
    ],
    nothingPublished,
  );
  assert.equal(scan.files[0].links.length, 1);
  const row = scan.rows.find((r) => r.value === "ws/a");
  assert.deepEqual(row.cycle, { a: "b.yaml", b: "a.yaml" });
  const groups = ui.pickerGroups(row, {
    scan,
    picks: ui.initialPicks(scan.rows),
    catalog: [],
    published: { status: "ready", items: [] },
  });
  const option = groups
    .find((group) => group.key === "files")
    .items.find((item) => item.label === "a.yaml");
  assert.equal(option.disabled, true);
  assert.equal(
    option.description,
    "b.yaml and a.yaml would link to each other",
  );
  // Removing the closing link creates both, linked-to file first.
  const plan = ui.planImport(scan, ui.initialPicks(scan.rows));
  assert.deepEqual(plan.order, [1, 0]);
  assert.equal(plan.files[1].edits[0].to, null);
});

test("a readable published document is pinned and never shown", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const text = `diagram: "1"\ntitle: P\nnodes:\n  - id: x\n    ref: ws/${id}\n`;
  const asked = [];
  const scan = await ui.scanImport([{ name: "p.yaml", text }], {
    catalog,
    resolve: async (path) => {
      asked.push(path);
      return { documentId: id, publicationId: "pub-1" };
    },
  });
  assert.deepEqual(asked, [`${id}.yaml`]);
  assert.equal(scan.rows.length, 0);
  assert.deepEqual(scan.files[0].pins, [
    {
      kind: "diagram",
      reference: `ws/${id}`,
      source: { type: "publication", publicationId: "pub-1" },
    },
  ]);
});

test("component.catalog naming no entry is a catalog-only row", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\ncomponent:\n  catalog: catalog/acme/thing\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  assert.equal(scan.rows.length, 1);
  assert.deepEqual(scan.rows[0].groups, ["catalog"]);
  const groups = ui.pickerGroups(scan.rows[0], {
    scan,
    picks: new Map(),
    catalog: [...new Set(catalog.values())],
    published: { status: "ready", items: [] },
  });
  assert.deepEqual(
    groups.map((group) => group.key),
    ["none", "catalog"],
  );
});

test("a broken value shared through an anchor fails the file with its line", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - ref: &g catalog/acme/gw\n    id: a\n  - { id: b, ref: *g }\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  assert.match(scan.files[0].failure, /YAML anchor/);
  assert.match(scan.files[0].failure, /line 4/);
  assert.equal(scan.rows.length, 0);
});

test("a file with another error fails up front with the checker's message and line", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\n    ref: catalog/acme/gw\nflows:\n  - a -> nowhere\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  assert.match(scan.files[0].failure, /\(line 7\)$/);
  assert.equal(scan.rows.length, 0);
});

test("a pick changes only that value's characters; comments and blank lines stay", () => {
  const value = '"catalog/acme/payment-gateway"';
  const from = SHOP.indexOf(value);
  const out = ui.rewriteReferences(SHOP, [
    {
      path: "nodes[1].ref",
      key: "ref",
      value: "catalog/acme/payment-gateway",
      offset: [from, from + value.length],
      line: 8,
      to: "catalog/aws/analytics/glue",
    },
  ]);
  assert.equal(out.text, SHOP.replace(value, '"catalog/aws/analytics/glue"'));
});

test("Remove link takes out the key and keeps the element", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const removeAll = new Map(
    scan.rows.map((row) => [row.value, { type: "remove" }]),
  );
  const plan = ui.planImport(scan, removeAll);
  const out = ui.rewriteReferences(SHOP, plan.files[0].edits);
  assert.equal(
    out.text,
    `diagram: "1"
title: Shop
# the shop's parts
nodes:
  - id: web
  - id: pay   # payment

  - id: glue
flows:
  - web -> pay
  - from: pay
    to: glue
`,
  );
  assert.deepEqual(errorsOf(out.text), []);
});

test("Remove link on component.catalog removes the component block it was alone in", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\ncomponent:\n  catalog: catalog/acme/thing\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  const plan = ui.planImport(scan, new Map());
  const out = ui.rewriteReferences(text, plan.files[0].edits);
  assert.equal(out.text, `diagram: "1"\ntitle: C\nnodes:\n  - id: a\n`);
});

test("a published pick is written as ws/<id> and pinned once", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const picks = ui.initialPicks(scan.rows);
  const choice = ui.parseChoice(
    ui.choiceId({
      type: "document",
      documentId: "22222222-2222-4222-8222-222222222222",
      publicationId: "pub-2",
    }),
  );
  picks.set("catalog/acme/rpc", choice);
  const plan = ui.planImport(scan, picks);
  const rpc = plan.files[0].edits.filter((e) => e.value === "catalog/acme/rpc");
  assert.deepEqual(
    rpc.map((e) => e.to),
    [
      "ws/22222222-2222-4222-8222-222222222222",
      "ws/22222222-2222-4222-8222-222222222222",
    ],
  );
  assert.equal(plan.files[0].pins.length, 1);
  const out = ui.rewriteReferences(SHOP, plan.files[0].edits);
  assert.deepEqual(errorsOf(out.text), []);
});

test("the picker offers protocols first for a protocol row and never shows an ID", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const row = scan.rows.find((r) => r.value === "catalog/acme/rpc");
  const groups = ui.pickerGroups(row, {
    scan,
    picks: ui.initialPicks(scan.rows),
    catalog: [...new Set(catalog.values())],
    published: {
      status: "ready",
      items: [
        {
          documentId: "22222222-2222-4222-8222-222222222222",
          publicationId: "pub-2",
          title: "Payments",
          place: "Team",
        },
      ],
    },
  });
  const entries = groups.find((group) => group.key === "catalog").items;
  assert.ok(
    catalog
      .get(entries[0].id.slice("catalog:".length))
      .tags.includes("protocol"),
  );
  const published = groups.find((group) => group.key === "published").items;
  assert.equal(published[0].label, "Payments");
  assert.equal(published[0].description, "Team");
  for (const group of groups)
    for (const item of group.items)
      assert.doesNotMatch(
        `${item.label} ${item.description ?? ""}`,
        /[0-9a-f]{8}-[0-9a-f]{4}-/,
      );
});

test("other kinds: a message shorthand goes back to its bare arrow; a lane takes catalog parts only", async () => {
  const sequence = `diagram: "2"
kind: sequence
title: S
participants:
  - id: a
  - id: b
messages:
  - a -> b: { protocolRef: catalog/acme/rpc }
  - a -> b:
      label: Hi
      protocolRef: catalog/acme/rpc
`;
  const scan = await ui.scanImport(
    [{ name: "s.yaml", text: sequence }],
    nothingPublished,
  );
  const plan = ui.planImport(scan, new Map());
  const out = ui.rewriteReferences(sequence, plan.files[0].edits);
  assert.equal(
    out.text,
    sequence
      .replace("a -> b: { protocolRef: catalog/acme/rpc }", "a -> b")
      .replace("\n      protocolRef: catalog/acme/rpc", ""),
  );
  assert.deepEqual(errorsOf(out.text), []);
  const process = `diagram: "2"
kind: process
title: P
lanes:
  - id: l
    ref: catalog/acme/lane
steps:
  - id: u
    type: subprocess
    lane: l
    ref: ws/sub
`;
  const rows = (
    await ui.scanImport([{ name: "p.yaml", text: process }], nothingPublished)
  ).rows;
  assert.deepEqual(rows.find((r) => r.value === "catalog/acme/lane").groups, [
    "catalog",
  ]);
  assert.deepEqual(rows.find((r) => r.value === "ws/sub").groups, [
    "files",
    "catalog",
    "published",
  ]);
});

test("published diagrams and components that fail to load leave every other choice working", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const row = scan.rows.find((r) => r.value === "catalog/acme/payment-gateway");
  const groups = ui.pickerGroups(row, {
    scan,
    picks: ui.initialPicks(scan.rows),
    catalog: [...new Set(catalog.values())],
    published: { status: "error" },
  });
  assert.deepEqual(
    groups.map((group) => group.key),
    ["none", "catalog", "published"],
  );
  const published = groups.find((group) => group.key === "published").items;
  assert.deepEqual(
    published.map((item) => [item.label, item.disabled]),
    [[ui.IMPORT_REVIEW_LABELS.publishedFailed, true]],
  );
  assert.equal(groups[0].items[0].disabled, undefined);
  assert.ok(groups.find((group) => group.key === "catalog").items.length > 100);
});

test("published candidates: every page, diagrams and components only, named by folder", async () => {
  const item = (id, kind, folderId, title) => ({
    id,
    kind,
    folderId,
    title,
    publicationId: `pub-${id}`,
  });
  const asked = [];
  const client = {
    listLibrary: async (options) => {
      asked.push([options.cursor ?? null, options.limit]);
      return options.cursor
        ? { items: [item("d2", "diagram", "f-2", "Two")], nextCursor: null }
        : {
            items: [
              item("c1", "component", "f-1", "One"),
              item("e1", "catalog-entry", "f-1", "Entry"),
            ],
            nextCursor: "next",
          };
    },
  };
  const found = await ui.loadPublishedCandidates(client, (id) =>
    id === "f-1" ? "Team" : null,
  );
  assert.deepEqual(asked, [
    [null, 100],
    ["next", 100],
  ]);
  assert.deepEqual(found, [
    { documentId: "c1", publicationId: "pub-c1", title: "One", place: "Team" },
    {
      documentId: "d2",
      publicationId: "pub-d2",
      title: "Two",
      place: ui.IMPORT_REVIEW_LABELS.diagram,
    },
  ]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-import-review.test.mjs`
Expected: FAIL; the entry cannot load `src/managed/import-scan` (file not found).

- [ ] **Step 3: Create `src/managed/import-scan.ts`**

```ts
/**
 * DG-131: the reference scan of a YAML import, before anything is created. Every `ref`,
 * `protocolRef` and `component.catalog` of each picked file is checked with the editor's own
 * checker (`checkText`) against the catalog the browser has loaded and the published documents
 * the person may read. A reference that resolves needs nothing (a published `ws/<id>` gets its
 * publication pin); one that names another file of the same import links to that file's new
 * document; the rest are broken and go to the review, one row per distinct value. Pure: the
 * caller passes the catalog and the published-document resolver.
 */
import { parse } from "yaml";
import { ICON_NAMES } from "../icons/icon-names";
import { checkText, type DiagramIssue } from "../spec/check-text";
import {
  normalizeArch,
  parseArchYaml,
  type ArchDiagram,
  type CatalogLookup,
} from "../spec/dialect";
import { catalogNameOf, diagramRefsOf, refFileOf } from "../spec/dialect/ids";
import { nearestName } from "../spec/dialect/nearest-name";
import type { SourceMap } from "../spec/dialect/source-map";
import type { DiagramDependencySelection } from "./client";
import type { ResolvedReference } from "./hosted-references";

/** The checker's codes for a reference that points nowhere. */
export const BROKEN_CODES: ReadonlySet<string> = new Set([
  "ref-missing",
  "ref-invalid",
  "bad-ref",
  "ref-cycle",
  "ref-depth",
]);

export type ReferenceKey = "ref" | "protocolRef" | "component.catalog";
/** The picker groups a reference may take a target from. */
export type TargetGroup = "files" | "catalog" | "published";
const ALL_GROUPS: readonly TargetGroup[] = ["files", "catalog", "published"];
const CATALOG_ONLY: readonly TargetGroup[] = ["catalog"];

/** One reference value in one file, where the checker found it. */
export interface ReferenceUse {
  /** The checker's path of the value, e.g. `nodes[1].ref`. */
  path: string;
  key: ReferenceKey;
  /** The reference as written, without quotes. */
  value: string;
  /** `[start, end)` of the value in the file's text, quotes included. */
  offset: readonly [number, number];
  /** 1-based. */
  line: number;
}

export interface BrokenReference extends ReferenceUse {
  groups: readonly TargetGroup[];
  /** A catalog entry name (`aws/analytics/glue`) close to the value, only when it exists. */
  suggestion: string | null;
  /** Set when linking this reference to the file it names would close a circle. */
  cycle: { a: string; b: string } | null;
}

/** A reference that names another file of this import: index into `ImportScan.files`. */
export interface BatchLink extends ReferenceUse {
  target: number;
}

export interface ScannedFile {
  name: string;
  text: string;
  broken: BrokenReference[];
  links: BatchLink[];
  /** Publication pins for `ws/<id>` references that resolve. */
  pins: DiagramDependencySelection[];
  /** Why the file cannot be imported whatever the person picks, else null. */
  failure: string | null;
}

export type ReferenceKind = "catalog" | "document" | "protocol";

/** One distinct broken value across the whole import. */
export interface ReviewRow {
  value: string;
  kinds: ReferenceKind[];
  /** Indexes of the files that use it, in file order. */
  files: number[];
  uses: number;
  /** The groups every use allows. */
  groups: readonly TargetGroup[];
  suggestion: string | null;
  cycle: { a: string; b: string } | null;
}

export interface ImportScan {
  files: ScannedFile[];
  rows: ReviewRow[];
}

export interface ScanContext {
  catalog: CatalogLookup;
  /** The readable published document a `ws/` file path names, else null. */
  resolve(path: string): Promise<ResolvedReference | null>;
}

export const IMPORT_FAILURE_LABELS = {
  atLine: (message: string, line: number) => `${message} (line ${line})`,
  anchored: (value: string, line: number) =>
    `“${value}” on line ${line} is shared through a YAML anchor. Edit the file by hand.`,
  notRemoved: (value: string, line: number) =>
    `Could not remove “${value}” on line ${line}. Edit the file by hand.`,
  linksTo: (name: string) => `Links to “${name}”, which could not be imported.`,
} as const;

const stemOf = (name: string) =>
  name
    .replace(/\.ya?ml$/i, "")
    .trim()
    .toLowerCase();
const lastSegment = (path: string) =>
  (
    path
      .replace(/\.yaml$/, "")
      .split("/")
      .at(-1) ?? ""
  ).toLowerCase();

/** The first error, with its line when the checker located it. */
export function firstError(issues: readonly DiagramIssue[]): string | null {
  const found = issues.find((issue) => issue.severity === "error");
  if (!found) return null;
  return found.range
    ? IMPORT_FAILURE_LABELS.atLine(found.message, found.range.start.line)
    : found.message;
}

/** The parsed and normalized file: its AST and the source map with normalized paths. */
function normalized(
  text: string,
): { ast: ArchDiagram; sourceMap: SourceMap } | null {
  try {
    const parsed = parseArchYaml(text);
    const ast = normalizeArch(parsed.raw, parsed.sourceMap).ast;
    return ast ? { ast, sourceMap: parsed.sourceMap } : null;
  } catch {
    return null;
  }
}

/** The string a value range holds, else null. */
function scalarAt(text: string, offset: readonly [number, number]) {
  try {
    const value: unknown = parse(text.slice(offset[0], offset[1]));
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/**
 * True when the value is written right after its own key (`key: value`): not through an anchor
 * (`key: &a value`) or an alias (`key: *a`), whose text other keys share.
 */
function ownValue(
  text: string,
  sourceMap: SourceMap,
  path: string,
  offset: readonly [number, number],
): boolean {
  const key = sourceMap.keys.get(path);
  return !!key && /^\s*:\s*$/.test(text.slice(key[1], offset[0]));
}

function groupsOf(
  ast: ArchDiagram,
  path: string,
  key: ReferenceKey,
): readonly TargetGroup[] {
  if (key === "component.catalog" || /^lanes\[\d+\]\.ref$/.test(path))
    return CATALOG_ONLY;
  const step = ast.process?.steps.find((s) => `${s.path}.ref` === path);
  return step && step.type !== "subprocess" ? CATALOG_ONLY : ALL_GROUPS;
}

/** The canonical name of a suggested `catalog/…` value, only when the catalog has it. */
function suggestionOf(
  suggestion: string | undefined,
  catalog: CatalogLookup,
): string | null {
  const name = suggestion !== undefined ? catalogNameOf(suggestion) : undefined;
  return (name !== undefined && catalog.get(name)?.name) || null;
}

/** `component.catalog` naming no entry of a loaded catalog (the checker does not check it). */
function componentCatalog(
  text: string,
  found: { ast: ArchDiagram; sourceMap: SourceMap },
  catalog: CatalogLookup,
): BrokenReference | "anchored" | null {
  const value = found.ast.component?.catalog;
  const offset = found.sourceMap.values.get("component.catalog");
  if (typeof value !== "string" || !offset || catalog.size === 0) return null;
  const name = catalogNameOf(value);
  if (name !== undefined && catalog.has(name)) return null;
  if (!ownValue(text, found.sourceMap, "component.catalog", offset))
    return "anchored";
  const near = nearestName(name ?? value, catalog.keys());
  return {
    path: "component.catalog",
    key: "component.catalog",
    value,
    offset,
    line: found.sourceMap.lineCounter.linePos(offset[0]).line,
    groups: CATALOG_ONLY,
    suggestion: suggestionOf(
      near !== undefined ? `catalog/${near}` : undefined,
      catalog,
    ),
    cycle: null,
  };
}

/** True when `goal` is reachable from `start` along `edges`. */
export function reaches(
  edges: ReadonlyMap<number, ReadonlySet<number>>,
  start: number,
  goal: number,
): boolean {
  const seen = new Set<number>();
  const queue = [start];
  while (queue.length > 0) {
    const at = queue.shift()!;
    if (at === goal) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    queue.push(...(edges.get(at) ?? []));
  }
  return false;
}

export async function scanImport(
  inputs: readonly { name: string; text: string }[],
  context: ScanContext,
): Promise<ImportScan> {
  const stems = inputs.map((input) => stemOf(input.name));
  const resolved = new Map<string, Promise<ResolvedReference | null>>();
  const resolveOnce = (path: string) => {
    let found = resolved.get(path);
    if (!found) {
      found = context.resolve(path);
      resolved.set(path, found);
    }
    return found;
  };
  const files: ScannedFile[] = inputs.map((input) => ({
    name: input.name,
    text: input.text,
    broken: [],
    links: [],
    pins: [],
    failure: null,
  }));
  // 1. Each file's `ws/` paths: published (pinned), one file of this import, or missing.
  const missing = files.map(() => new Map<string, null>());
  const matches = files.map(() => new Map<string, number>());
  for (const [index, file] of files.entries()) {
    const found = normalized(file.text);
    for (const path of found ? diagramRefsOf(found.ast) : []) {
      const published = await resolveOnce(path);
      if (published) {
        file.pins.push({
          kind: "diagram",
          reference: `ws/${path.replace(/\.yaml$/, "")}`,
          source: {
            type: "publication",
            publicationId: published.publicationId,
          },
        });
        continue;
      }
      missing[index]!.set(path, null);
      const named = stems.flatMap((stem, at) =>
        at !== index && stem === lastSegment(path) ? [at] : [],
      );
      if (named.length === 1) matches[index]!.set(path, named[0]!);
    }
  }
  // 2. Links that would close a circle go to the review, the last one in file order.
  const edges = new Map<number, Set<number>>();
  const cycles = new Map<string, { a: string; b: string }>();
  for (const [index, links] of matches.entries()) {
    for (const [path, target] of [...links]) {
      if (reaches(edges, target, index)) {
        links.delete(path);
        cycles.set(`${index} ${path}`, {
          a: files[index]!.name,
          b: files[target]!.name,
        });
      } else {
        edges.set(index, (edges.get(index) ?? new Set()).add(target));
      }
    }
  }
  // 3. The checker, with every unresolved `ws/` path missing.
  for (const [index, file] of files.entries()) {
    const checked = checkText(file.text, ICON_NAMES, {
      catalog: context.catalog,
      files: missing[index]!,
    });
    const found = checked.ast ? normalized(file.text) : null;
    if (!found) {
      file.failure = firstError(checked.issues) ?? "Not an Atlas diagram.";
      continue;
    }
    const other: DiagramIssue[] = [];
    for (const issue of checked.issues) {
      if (issue.severity !== "error") continue;
      const key = /\.(ref|protocolRef)$/.exec(issue.path)?.[1] as
        "ref" | "protocolRef" | undefined;
      if (!key || !BROKEN_CODES.has(issue.code) || !issue.range) {
        other.push(issue);
        continue;
      }
      const offset = issue.range.offset;
      const line = issue.range.start.line;
      const value = scalarAt(file.text, offset);
      if (
        value === null ||
        !ownValue(file.text, found.sourceMap, issue.path, offset)
      ) {
        file.failure ??= IMPORT_FAILURE_LABELS.anchored(
          value ?? issue.path,
          line,
        );
        continue;
      }
      const use = { path: issue.path, key, value, offset, line };
      const path = refFileOf(value);
      const target = path !== undefined ? matches[index]!.get(path) : undefined;
      if (target !== undefined) {
        file.links.push({ ...use, target });
        continue;
      }
      file.broken.push({
        ...use,
        groups: groupsOf(found.ast, issue.path, key),
        suggestion: suggestionOf(issue.suggestion, context.catalog),
        cycle: (path !== undefined && cycles.get(`${index} ${path}`)) || null,
      });
    }
    const component = componentCatalog(file.text, found, context.catalog);
    if (component === "anchored")
      file.failure ??= IMPORT_FAILURE_LABELS.anchored(
        found.ast.component?.catalog ?? "component.catalog",
        found.sourceMap.lineCounter.linePos(
          found.sourceMap.values.get("component.catalog")![0],
        ).line,
      );
    else if (component) file.broken.push(component);
    file.failure ??= firstError(other);
  }
  return { files, rows: rowsOf(files) };
}

function kindOf(use: ReferenceUse): ReferenceKind {
  if (use.key === "protocolRef") return "protocol";
  return use.value.startsWith("ws/") ? "document" : "catalog";
}

/** One row per distinct broken value, in first-use order; failed files add none. */
function rowsOf(files: readonly ScannedFile[]): ReviewRow[] {
  const rows = new Map<string, ReviewRow>();
  for (const [index, file] of files.entries()) {
    if (file.failure) continue;
    for (const ref of file.broken) {
      const row = rows.get(ref.value) ?? {
        value: ref.value,
        kinds: [],
        files: [],
        uses: 0,
        groups: ALL_GROUPS,
        suggestion: null,
        cycle: null,
      };
      const kind = kindOf(ref);
      if (!row.kinds.includes(kind)) row.kinds.push(kind);
      if (!row.files.includes(index)) row.files.push(index);
      row.uses += 1;
      row.groups = row.groups.filter((group) => ref.groups.includes(group));
      row.suggestion ??= ref.suggestion;
      row.cycle ??= ref.cycle;
      rows.set(ref.value, row);
    }
  }
  return [...rows.values()];
}
```

- [ ] **Step 4: Create `src/managed/import-rewrite.ts`**

```ts
/**
 * DG-131: writes the review's picks into an imported file's text. A replacement changes only
 * the characters of that reference value, keeping its quotes; a removal takes the key out of
 * its map with the inspector's write-back, so the element keeps every other key it wrote. Every
 * other line stays byte-identical and comments are kept. Pure.
 */
import { normalizeArch, parseArchYaml } from "../spec/dialect";
import {
  applyEdits,
  setEntryKeys,
  setFlowKeys,
  valueAt,
  yamlScalar,
} from "../spec/dialect/write-back";
import { IMPORT_FAILURE_LABELS, type ReferenceUse } from "./import-scan";

/** One reference to write: `to` is the new reference, or null to remove the key. */
export interface ReferenceEdit extends ReferenceUse {
  to: string | null;
}

const quoteAt = (text: string, at: number): '"' | "'" | "" => {
  const char = text[at];
  return char === '"' || char === "'" ? char : "";
};

/**
 * The raw map path holding each reference: the parser's path whose key sits where the
 * normalized path's key sits (a shorthand flow's `flows[0].protocolRef` is written under
 * `flows[0].<a -> b>`).
 */
function holders(text: string, edits: readonly ReferenceEdit[]) {
  const parsed = parseArchYaml(text);
  const raw = [...parsed.sourceMap.keys];
  normalizeArch(parsed.raw, parsed.sourceMap);
  const out = new Map<string, string>();
  for (const edit of edits) {
    const name = edit.key === "component.catalog" ? "catalog" : edit.key;
    const key = parsed.sourceMap.keys.get(edit.path);
    const found = key
      ? raw.find(
          ([path, range]) =>
            range[0] === key[0] &&
            range[1] === key[1] &&
            path.endsWith(`.${name}`),
        )
      : undefined;
    if (found) out.set(edit.path, found[0].slice(0, -name.length - 1));
  }
  return out;
}

function removeKey(
  text: string,
  edit: ReferenceEdit,
  holder: string | undefined,
): string | null {
  if (holder === undefined) return null;
  if (edit.key === "component.catalog") {
    const block = valueAt(parseArchYaml(text).raw, "component");
    const only =
      !!block && typeof block === "object" && Object.keys(block).length === 1;
    // `component:` left with no keys reads as null, which the checker refuses.
    return only
      ? setEntryKeys(text, "", { component: undefined })
      : setEntryKeys(text, "component", { catalog: undefined });
  }
  // An arrow shorthand (`- a -> b: { protocolRef: … }`) in flows, messages, arrows, next or
  // relations goes back to `- a -> b` when its last key goes.
  const entry = edit.path.slice(0, -edit.key.length - 1);
  if (holder !== entry)
    return setFlowKeys(
      text,
      { path: entry, form: "shorthand" },
      { [edit.key]: undefined },
    );
  return setEntryKeys(text, holder, { [edit.key]: undefined });
}

export function rewriteReferences(
  text: string,
  edits: readonly ReferenceEdit[],
): { text: string } | { error: string } {
  const replaced = applyEdits(
    text,
    edits.flatMap((edit) =>
      edit.to === null
        ? []
        : [
            {
              from: edit.offset[0],
              to: edit.offset[1],
              insert: yamlScalar(edit.to, true, quoteAt(text, edit.offset[0])),
            },
          ],
    ),
  );
  const removals = edits.filter((edit) => edit.to === null);
  // A replacement never moves a key, so the original text names every holder.
  const at = holders(text, removals);
  let out = replaced;
  for (const edit of removals) {
    out = out === null ? null : removeKey(out, edit, at.get(edit.path));
    if (out === null)
      return { error: IMPORT_FAILURE_LABELS.notRemoved(edit.value, edit.line) };
  }
  return out === null
    ? {
        error: IMPORT_FAILURE_LABELS.notRemoved(
          edits[0]!.value,
          edits[0]!.line,
        ),
      }
    : { text: out };
}
```

- [ ] **Step 5: Create `src/managed/import-review-model.ts`**

The prototype's model, plus `loadPublishedCandidates` at the end (and `ManagedClient` in the type import from `./client`).

```ts
/**
 * DG-131: what the reference review offers and what the person's picks mean. Pure: the dialog
 * (`import-review.tsx`) renders it and the import (`import-yaml.ts`) carries it out.
 */
import type { ModelPickerGroup } from "@elabs-ai/components-ui";
import type { CatalogRefEntry } from "../spec/dialect";
import type { DiagramDependencySelection, ManagedClient } from "./client";
import type { ReferenceEdit } from "./import-rewrite";
import {
  reaches,
  type BatchLink,
  type ImportScan,
  type ReferenceKind,
  type ReviewRow,
} from "./import-scan";

/** What one row is replaced with. */
export type Choice =
  | { type: "remove" }
  | { type: "catalog"; name: string }
  | { type: "document"; documentId: string; publicationId: string }
  | { type: "file"; index: number };

/** The person's choice per row value. */
export type Picks = ReadonlyMap<string, Choice>;

/** A published diagram or component the person may read. */
export interface PublishedCandidate {
  documentId: string;
  publicationId: string;
  title: string;
  /** The folder's name, else the kind's label; never an ID. */
  place: string;
}

export const IMPORT_REVIEW_LABELS = {
  title: "Review references",
  description: (references: number, files: number) =>
    `${references === 1 ? "1 reference" : `${references} references`} in ${files === 1 ? "1 file" : `${files} files`} ${references === 1 ? "points" : "point"} to nothing in this Atlas. Pick a replacement, or leave one empty to remove that link.`,
  remove: "Remove link",
  noLink: "No link",
  files: "Files in this import",
  catalog: "Catalog",
  published: "Published diagrams and components",
  publishedLoading: "Loading published diagrams and components…",
  publishedFailed: "Published diagrams and components could not be loaded.",
  kinds: {
    catalog: "Catalog part",
    document: "Diagram or component",
    protocol: "Protocol",
  } satisfies Record<ReferenceKind, string>,
  usage: (kinds: string, uses: number, names: readonly string[]) =>
    `${kinds} · ${uses === 1 ? "used once" : `used ${uses} times`} in ${names.join(", ")}`,
  cycle: (a: string, b: string) => `${a} and ${b} would link to each other`,
  replacementFor: (value: string) => `Replacement for ${value}`,
  search: "Search…",
  cancel: "Cancel",
  import: "Import",
  diagram: "Diagram",
  component: "Component",
} as const;

export function choiceId(choice: Choice): string {
  switch (choice.type) {
    case "remove":
      return "remove";
    case "catalog":
      return `catalog:${choice.name}`;
    case "document":
      return `document:${choice.documentId}:${choice.publicationId}`;
    case "file":
      return `file:${choice.index}`;
  }
}

export function parseChoice(id: string): Choice | null {
  if (id === "remove") return { type: "remove" };
  const [type, first, second] = id.split(":");
  if (type === "catalog" && first) return { type: "catalog", name: first };
  if (type === "document" && first && second)
    return { type: "document", documentId: first, publicationId: second };
  if (type === "file" && first && /^\d+$/.test(first))
    return { type: "file", index: Number(first) };
  return null;
}

/** Each row starts on the checker's suggestion when the catalog has it, else on "Remove link". */
export function initialPicks(rows: readonly ReviewRow[]): Map<string, Choice> {
  return new Map(
    rows.map((row): [string, Choice] => [
      row.value,
      row.suggestion !== null && row.groups.includes("catalog")
        ? { type: "catalog", name: row.suggestion }
        : { type: "remove" },
    ]),
  );
}

/** Every link between files of the import: the scan's own, then the file picks but `except`'s. */
function linkEdges(scan: ImportScan, picks: Picks, except: string) {
  const edges = new Map<number, Set<number>>();
  const add = (from: number, to: number) =>
    edges.set(from, (edges.get(from) ?? new Set()).add(to));
  for (const [index, file] of scan.files.entries())
    for (const link of file.links) add(index, link.target);
  for (const row of scan.rows) {
    const choice = picks.get(row.value);
    if (row.value === except || choice?.type !== "file") continue;
    for (const from of row.files) add(from, choice.index);
  }
  return edges;
}

/** The two files that would link to each other if `row` linked to file `target`, else null. */
export function wouldCycle(
  scan: ImportScan,
  picks: Picks,
  row: ReviewRow,
  target: number,
): { a: string; b: string } | null {
  const edges = linkEdges(scan, picks, row.value);
  for (const from of row.files)
    if (reaches(edges, target, from))
      return { a: scan.files[from]!.name, b: scan.files[target]!.name };
  return null;
}

export interface PickerContext {
  scan: ImportScan;
  picks: Picks;
  /** One per catalog entry (the lookup also holds aliases). */
  catalog: readonly CatalogRefEntry[];
  published:
    | { status: "loading" | "error" }
    | { status: "ready"; items: readonly PublishedCandidate[] };
}

const L = IMPORT_REVIEW_LABELS;

/** The picker's groups for `row`: "Remove link", then the groups every use allows. */
export function pickerGroups(
  row: ReviewRow,
  context: PickerContext,
): ModelPickerGroup[] {
  const groups: ModelPickerGroup[] = [
    {
      key: "none",
      label: L.noLink,
      items: [{ id: choiceId({ type: "remove" }), label: L.remove }],
    },
  ];
  if (row.groups.includes("files")) {
    const items = context.scan.files.flatMap((file, index) => {
      if (row.files.includes(index) || file.failure) return [];
      const cycle = wouldCycle(context.scan, context.picks, row, index);
      return [
        {
          id: choiceId({ type: "file", index }),
          label: file.name,
          keywords: [file.name],
          ...(cycle
            ? { disabled: true, description: L.cycle(cycle.a, cycle.b) }
            : {}),
        },
      ];
    });
    if (items.length > 0) groups.push({ key: "files", label: L.files, items });
  }
  if (row.groups.includes("catalog")) {
    const protocolFirst = row.kinds.includes("protocol");
    const entries = protocolFirst
      ? [...context.catalog].sort(
          (a, b) =>
            Number(!!b.tags?.includes("protocol")) -
            Number(!!a.tags?.includes("protocol")),
        )
      : context.catalog;
    groups.push({
      key: "catalog",
      label: L.catalog,
      items: entries.map((entry) => ({
        id: choiceId({ type: "catalog", name: entry.name }),
        label: entry.label,
        description: `catalog/${entry.name}`,
        keywords: [entry.label, entry.name, ...(entry.aliases ?? [])],
      })),
    });
  }
  if (row.groups.includes("published")) {
    const { published } = context;
    groups.push({
      key: "published",
      label: L.published,
      items:
        published.status === "ready"
          ? published.items.map((item) => ({
              id: choiceId({
                type: "document",
                documentId: item.documentId,
                publicationId: item.publicationId,
              }),
              label: item.title,
              description: item.place,
              keywords: [item.title, item.place],
            }))
          : [
              {
                id: `status:${published.status}`,
                label:
                  published.status === "loading"
                    ? L.publishedLoading
                    : L.publishedFailed,
                disabled: true,
              },
            ],
    });
  }
  return groups;
}

/** What one file of the import will be created with. */
export interface PlannedFile {
  /** Catalog and published picks, and removals. */
  edits: ReferenceEdit[];
  /** Links to files of this import: auto-linked and picked. */
  links: BatchLink[];
  pins: DiagramDependencySelection[];
  failure: string | null;
}

export interface ImportPlan {
  files: PlannedFile[];
  /** Linked-to files first, otherwise the files' order. */
  order: number[];
}

export function planImport(scan: ImportScan, picks: Picks): ImportPlan {
  const files = scan.files.map((file): PlannedFile => {
    const planned: PlannedFile = {
      edits: [],
      links: [...file.links],
      pins: [...file.pins],
      failure: file.failure,
    };
    for (const ref of file.broken) {
      const choice = picks.get(ref.value) ?? { type: "remove" };
      if (choice.type === "file") {
        planned.links.push({ ...ref, target: choice.index });
      } else if (choice.type === "catalog") {
        planned.edits.push({ ...ref, to: `catalog/${choice.name}` });
      } else if (choice.type === "document") {
        const reference = `ws/${choice.documentId}`;
        planned.edits.push({ ...ref, to: reference });
        if (!planned.pins.some((pin) => pin.reference === reference))
          planned.pins.push({
            kind: "diagram",
            reference,
            source: {
              type: "publication",
              publicationId: choice.publicationId,
            },
          });
      } else {
        planned.edits.push({ ...ref, to: null });
      }
    }
    return planned;
  });
  const order: number[] = [];
  const visiting = new Set<number>();
  const visit = (index: number) => {
    if (order.includes(index) || visiting.has(index)) return;
    visiting.add(index);
    for (const link of files[index]!.links) visit(link.target);
    order.push(index);
  };
  files.forEach((_, index) => visit(index));
  return { files, order };
}

/**
 * Every published diagram and component the person may read, for the review's third group:
 * the library listing (`GET /api/v1/library`, authorized per item by the server), page by page.
 * `folderName` names a folder the browser has loaded, else null.
 */
export async function loadPublishedCandidates(
  client: Pick<ManagedClient, "listLibrary">,
  folderName: (folderId: string) => string | null,
  signal?: AbortSignal,
): Promise<PublishedCandidate[]> {
  const found: PublishedCandidate[] = [];
  let cursor: string | null = null;
  do {
    const page = await client.listLibrary({ cursor, limit: 100, signal });
    for (const item of page.items)
      if (item.kind === "diagram" || item.kind === "component")
        found.push({
          documentId: item.id,
          publicationId: item.publicationId,
          title: item.title,
          place:
            folderName(item.folderId) ??
            (item.kind === "component" ? L.component : L.diagram),
        });
    cursor = page.nextCursor;
  } while (cursor !== null);
  return found;
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-import-review.test.mjs`
Expected: `# tests 17`, `# pass 17`, `# fail 0`.

- [ ] **Step 7: Typecheck, lint and format the new files**

Run: `pnpm typecheck && pnpm exec eslint src/managed/import-scan.ts src/managed/import-rewrite.ts src/managed/import-review-model.ts scripts/tests/managed-import-review.test.mjs scripts/tests/helpers/import-review-entry.ts && pnpm exec prettier --check src/managed/import-scan.ts src/managed/import-rewrite.ts src/managed/import-review-model.ts scripts/tests/managed-import-review.test.mjs scripts/tests/helpers/import-review-entry.ts`
Expected: no errors, no warnings, "All matched files use Prettier code style!". If Prettier reports a file, run `pnpm exec prettier --write` on that file and re-run the tests.

- [ ] **Step 8: Commit**

```bash
git add src/managed/import-scan.ts src/managed/import-rewrite.ts src/managed/import-review-model.ts scripts/tests/helpers/import-review-entry.ts scripts/tests/managed-import-review.test.mjs
git commit -m "feat(managed): scan, rewrite and plan the references of a YAML import (DG-131)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The import checks references, waits for the review and links files

**Files:**
- Create: `src/managed/import-review-store.ts`
- Modify: `src/managed/import-yaml.ts` (whole file; see Step 4)
- Modify: `src/managed/navigation.tsx:421-432` (`importInto`)
- Modify: `scripts/tests/helpers/managed-import-entry.ts`
- Test: `scripts/tests/managed-import-yaml.test.mjs` (fixtures at lines 137 and 167-168; new tests appended)

**Interfaces:**
- Consumes (Task 1): `scanImport`, `firstError`, `IMPORT_FAILURE_LABELS`, `ImportScan` (`import-scan.ts`); `rewriteReferences` (`import-rewrite.ts`); `planImport`, `initialPicks`, `Picks` (`import-review-model.ts`). Also `resolvePublishedReference(client, path, ownId)` (`hosted-references.ts`, rethrows anything but 400/403/404), `currentCatalog()` (`src/catalog/catalog-bundle`), `checkText`, `ICON_NAMES`, `managedClient().createDocument(input): Promise<ManagedDocument>` (has `id`, `headRevisionId`).
- Produces:
  - `importReviewStore: Store<{ pending: PendingReview | null }>`, `PendingReview = { id: number; scan: ImportScan; settle(picks: Picks | null): void }`, `requestImportReview(scan: ImportScan): Promise<Picks | null>` (`import-review-store.ts`).
  - `importYamlFileIntoFolder(file: File, targetFolderId: string | null): Promise<string | null>` (null = review cancelled; throws the file's failure message).
  - `importYamlFilesIntoFolder(files: readonly File[], folderId: string): Promise<FolderImport | null>` (null = review cancelled).

- [ ] **Step 1: Export what the tests need**

`scripts/tests/helpers/managed-import-entry.ts` becomes:

```ts
// One module graph for the hosted Import YAML test: the store it prepares is the one read.
export {
  MANAGED_FILE_LABELS,
  documentPermissions,
  importTargetFolder,
  managedFileMenuEntries,
} from "../../../src/managed/document-chrome";
export {
  FOLDER_IMPORT_LABELS,
  folderImportReport,
  importTitle,
  importYamlFileIntoFolder,
  importYamlFilesIntoFolder,
} from "../../../src/managed/import-yaml";
export { initialPicks } from "../../../src/managed/import-review-model";
export {
  importReviewStore,
  requestImportReview,
} from "../../../src/managed/import-review-store";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { importYamlFile } from "../../../src/io/files";
```

- [ ] **Step 2: Make the existing fixtures real diagrams, and write the failing tests**

The two existing create tests send text that is not an Atlas diagram (`a: 1`, `version: 1`); the scan now refuses such a file before any create. In `scripts/tests/managed-import-yaml.test.mjs`:

At line 137 replace

```js
    .importYamlFileIntoFolder(new File(["a: 1\n"], "x.yaml"), other.id)
```

with

```js
    .importYamlFileIntoFolder(
      new File(
        ['diagram: "1"\ntitle: Imported\nnodes:\n  - id: a\n'],
        "x.yaml",
      ),
      other.id,
    )
```

At lines 167-168 replace

```js
  const text =
    "# keep me\r\nversion: 1\n\ttitle:  Odd  \n\n\n# trailing comment   \né✓";
```

with

```js
  const text =
    '# keep me\r\ndiagram: "1"\r\ntitle:  "Odd é✓"  \n\n\n# trailing comment   \nnodes:\n  - id: a\n';
```

(the assertions below it stay as they are: this is Review Focus 2, a file with nothing to change reaches the server byte for byte).

Append to the end of the file:

```js
// DG-131: the reference check, the review and links between files imported together.

const PERSONAL = folder({ name: "Personal" });
const TEAM = folder({ name: "Team" });
const PUBLISHED_ID = "33333333-3333-4333-8333-333333333333";
const yamlFile = (name, text) => new File([text], name, { type: "text/yaml" });
const NOTES = `# Notes stay as they are.\ndiagram: "1"\ntitle: Notes\n\nnodes:\n  - id: a   # first\n`;
const usesXY = (title) =>
  `diagram: "1"\ntitle: ${title}\n# parts\nnodes:\n  - id: p\n    ref: catalog/x/y # unknown\n\n  - id: q\n`;
const SHOP = `# The shop links to its cart twice.\ndiagram: "1"\ntitle: Shop\nnodes:\n  - id: web\n    ref: ws/components/cart\n  - id: backup\n    ref: ws/components/cart\nflows:\n  - web -> backup\n`;
const CART = `diagram: "1"\ntitle: Cart\nnodes:\n  - id: basket\n`;

/** A server that creates what it is sent (IDs in order) or refuses the titles in `refuse`. */
function serverStub({ refuse = [], ...reads } = {}) {
  const sent = [];
  ui.configureManaged({
    client: {
      ...reads,
      createDocument: async (input) => {
        sent.push(input);
        if (refuse.includes(input.title))
          throw new Error("Content failed validation.");
        const n = String(sent.length).padStart(12, "0");
        return {
          id: `00000000-0000-4000-8000-${n}`,
          headRevisionId: `rev-${sent.length}`,
        };
      },
    },
  });
  ui.managedNavStore.set({
    ...ui.managedNavStore.get(),
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: PERSONAL,
        folders: [],
        cursor: null,
        createFolder: async () => PERSONAL,
      },
    },
  });
  return sent;
}

/** Answers every review with `answer(scan)` once it shows; `shown` lists the scans shown. */
function answerReviews(answer) {
  const shown = [];
  const stop = ui.importReviewStore.subscribe(() => {
    const pending = ui.importReviewStore.get().pending;
    if (!pending || shown.includes(pending.scan)) return;
    shown.push(pending.scan);
    queueMicrotask(() => pending.settle(answer(pending.scan)));
  });
  return { shown, stop };
}

test("references that all resolve need no review; a published ws/<id> is sent with its pin", async () => {
  const text = `diagram: "1"\ntitle: Uses a part\nnodes:\n  - id: x\n    ref: ws/${PUBLISHED_ID}\n`;
  const sent = serverStub({
    getDocument: async (id) => ({
      value: { id, kind: "component", publicationId: "pub-9" },
      etag: '"1"',
    }),
  });
  const { shown, stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("p.yaml", text)],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.equal(result.imported.length, 1);
    assert.equal(sent[0].yaml, text);
    assert.deepEqual(sent[0].dependencySelections, [
      {
        kind: "diagram",
        reference: `ws/${PUBLISHED_ID}`,
        source: { type: "publication", publicationId: "pub-9" },
      },
    ]);
  } finally {
    stop();
  }
});

test("one value used by two of three files is reviewed once and one pick changes both", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews(
    () =>
      new Map([
        ["catalog/x/y", { type: "catalog", name: "aws/analytics/glue" }],
      ]),
  );
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [
        yamlFile("x.yaml", usesXY("X")),
        yamlFile("notes.yaml", NOTES),
        yamlFile("y.yaml", usesXY("Y")),
      ],
      TEAM.id,
    );
    assert.equal(shown.length, 1);
    assert.deepEqual(
      shown[0].rows.map((row) => [row.value, row.files]),
      [["catalog/x/y", [0, 2]]],
    );
    assert.equal(result.imported.length, 3);
    assert.deepEqual(
      sent.map((input) => input.yaml),
      [
        usesXY("X").replace("catalog/x/y", "catalog/aws/analytics/glue"),
        NOTES,
        usesXY("Y").replace("catalog/x/y", "catalog/aws/analytics/glue"),
      ],
    );
  } finally {
    stop();
  }
});

test("Cancel in the review creates nothing, from a folder menu and from the File menu", async () => {
  const sent = serverStub();
  const { stop } = answerReviews(() => null);
  try {
    assert.equal(
      await ui.importYamlFilesIntoFolder(
        [yamlFile("x.yaml", usesXY("X")), yamlFile("notes.yaml", NOTES)],
        TEAM.id,
      ),
      null,
    );
    assert.equal(
      await ui.importYamlFileIntoFolder(yamlFile("x.yaml", usesXY("X")), null),
      null,
    );
    assert.equal(sent.length, 0);
  } finally {
    stop();
  }
});

test("the File menu's Import YAML… goes through the same review", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews((scan) => ui.initialPicks(scan.rows));
  try {
    await ui
      .importYamlFileIntoFolder(yamlFile("x.yaml", usesXY("X")), TEAM.id)
      .catch((error) => {
        // Opening the tab needs the browser shell; the create call is what is under test.
        if (sent.length === 0) throw error;
      });
    assert.equal(shown.length, 1);
    assert.equal(
      sent[0].yaml,
      `diagram: "1"\ntitle: X\n# parts\nnodes:\n  - id: p\n\n  - id: q\n`,
    );
  } finally {
    stop();
  }
});

test("files imported together link with no review: the linked-to file first, pinned once by revision", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("shop.yaml", SHOP), yamlFile("cart.yaml", CART)],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.deepEqual(
      sent.map((input) => input.title),
      ["cart", "shop"],
    );
    const cartId = "00000000-0000-4000-8000-000000000001";
    // Results keep the files' order.
    assert.deepEqual(result.imported, [
      "00000000-0000-4000-8000-000000000002",
      cartId,
    ]);
    assert.equal(sent[0].yaml, CART);
    assert.equal(
      sent[1].yaml,
      SHOP.replaceAll("ws/components/cart", `ws/${cartId}`),
    );
    // Two nodes link to the cart; the server refuses a repeated reference.
    assert.deepEqual(sent[1].dependencySelections, [
      {
        kind: "diagram",
        reference: `ws/${cartId}`,
        source: { type: "revision", documentId: cartId, revisionId: "rev-1" },
      },
    ]);
  } finally {
    stop();
  }
});

test("files linking to each other: after the review both are created, the closing link removed", async () => {
  const a = `diagram: "1"\ntitle: A\nnodes:\n  - id: x\n    ref: ws/b\n`;
  const b = `diagram: "1"\ntitle: B\nnodes:\n  - id: y\n    ref: ws/a\n`;
  const sent = serverStub();
  const { shown, stop } = answerReviews((scan) => ui.initialPicks(scan.rows));
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("a.yaml", a), yamlFile("b.yaml", b)],
      TEAM.id,
    );
    assert.deepEqual(
      shown[0].rows.map((row) => [row.value, row.cycle]),
      [["ws/a", { a: "b.yaml", b: "a.yaml" }]],
    );
    assert.equal(result.imported.length, 2);
    assert.deepEqual(
      sent.map((input) => [input.title, input.yaml]),
      [
        ["b", `diagram: "1"\ntitle: B\nnodes:\n  - id: y\n`],
        [
          "a",
          `diagram: "1"\ntitle: A\nnodes:\n  - id: x\n    ref: ws/00000000-0000-4000-8000-000000000001\n`,
        ],
      ],
    );
  } finally {
    stop();
  }
});

test("a file linking to a refused file is not created, and the toast names both", async () => {
  const sent = serverStub({ refuse: ["cart"] });
  const { stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("shop.yaml", SHOP), yamlFile("cart.yaml", CART)],
      TEAM.id,
    );
    assert.deepEqual(
      sent.map((input) => input.title),
      ["cart"],
    );
    assert.deepEqual(result, {
      imported: [],
      failed: [
        {
          name: "shop.yaml",
          message: "Links to “cart.yaml”, which could not be imported.",
        },
        { name: "cart.yaml", message: "Content failed validation." },
      ],
    });
    assert.deepEqual(ui.folderImportReport(result, "Team").failure, {
      title: "2 files could not be imported",
      description:
        "shop.yaml: Links to “cart.yaml”, which could not be imported.; cart.yaml: Content failed validation.",
    });
  } finally {
    stop();
  }
});

test("a file with another error is refused before the server, with the checker's line", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\nflows:\n  - a -> nowhere\n`;
  const sent = serverStub();
  const { stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("c.yaml", text), yamlFile("notes.yaml", NOTES)],
      TEAM.id,
    );
    assert.equal(sent.length, 1);
    assert.equal(result.failed[0].name, "c.yaml");
    assert.match(result.failed[0].message, /"nowhere".*\(line 6\)$/);
  } finally {
    stop();
  }
});

test("a server that does not answer while a published reference resolves: nothing is created", async () => {
  const text = `diagram: "1"\ntitle: Uses a part\nnodes:\n  - id: x\n    ref: ws/${PUBLISHED_ID}\n`;
  const sent = serverStub({
    getDocument: async () => {
      throw new Error("The server did not answer.");
    },
  });
  const { shown, stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("p.yaml", text), yamlFile("notes.yaml", NOTES)],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.equal(sent.length, 0);
    assert.deepEqual(result, {
      imported: [],
      failed: [
        { name: "p.yaml", message: "The server did not answer." },
        { name: "notes.yaml", message: "The server did not answer." },
      ],
    });
  } finally {
    stop();
  }
});

test("a second review cancels the first, which then creates nothing", async () => {
  const firstScan = { files: [], rows: [] };
  const secondScan = { files: [], rows: [] };
  const first = ui.requestImportReview(firstScan);
  const second = ui.requestImportReview(secondScan);
  assert.equal(await first, null);
  const pending = ui.importReviewStore.get().pending;
  assert.equal(pending.scan, secondScan);
  const picks = new Map();
  pending.settle(picks);
  assert.equal(await second, picks);
  assert.equal(ui.importReviewStore.get().pending, null);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-import-yaml.test.mjs`
Expected: FAIL; the entry cannot load `src/managed/import-review-store` (file not found).

- [ ] **Step 4: Create the review store**

`src/managed/import-review-store.ts`:

```ts
/**
 * DG-131: the open reference review. An import asks with `requestImportReview` and waits; the
 * dialog (`import-review.tsx`) settles it with the person's picks, or null for Cancel. A new
 * request cancels one still open, so an import never waits on a review nobody sees.
 */
import { createStore } from "../state/create-store";
import type { Picks } from "./import-review-model";
import type { ImportScan } from "./import-scan";

export interface PendingReview {
  /** New per request: the dialog starts fresh for each review. */
  id: number;
  scan: ImportScan;
  settle(picks: Picks | null): void;
}

export const importReviewStore = createStore<{ pending: PendingReview | null }>(
  { pending: null },
);

let next = 0;

export function requestImportReview(scan: ImportScan): Promise<Picks | null> {
  importReviewStore.get().pending?.settle(null);
  return new Promise((resolve) => {
    const pending: PendingReview = {
      id: ++next,
      scan,
      settle: (picks) => {
        if (importReviewStore.get().pending === pending)
          importReviewStore.set({ pending: null });
        resolve(picks);
      },
    };
    importReviewStore.set({ pending });
  });
}
```

- [ ] **Step 5: Rewrite `src/managed/import-yaml.ts`**

Replace the whole file with:

```ts
/**
 * Hosted "Import YAML…" (DG-111 step 3). Local mode's Import turns a picked `.yaml` into a NEW
 * file in the current folder and opens it (`importYamlFile` in `io/files.ts`). Hosted does the
 * same through the create path: a new document in the person's Personal/Diagrams folder, opened for
 * editing. The picker and the size and UTF-8 checks (`readYamlFile`) are local mode's own. A
 * folder menu's "Import YAML…" takes several files at once into that folder and opens none of
 * them. DG-131: before anything is created, every reference of every file is checked
 * (`import-scan.ts`); broken ones go to one review (`import-review.tsx`), picks are written into
 * the text at the reference's own position, and files of the same import link to each other's
 * new documents. A file with nothing to change is sent exactly as read. The server still
 * validates and authorizes.
 */
import { currentCatalog } from "../catalog/catalog-bundle";
import { ICON_NAMES } from "../icons/icon-names";
import { readYamlFile, YAML_ACCEPT } from "../io/files";
import { focusDocTab } from "../shell/focus";
import { openDoc } from "../shell/mode-store";
import { checkText } from "../spec/check-text";
import { managedPath } from "../state/managed-path";
import { AREA_LABELS } from "./areas";
import type { DiagramDependencySelection } from "./client";
import { declaredVersion } from "./editing/managed-editing";
import { resolvePublishedReference } from "./hosted-references";
import { planImport, type Picks } from "./import-review-model";
import { requestImportReview } from "./import-review-store";
import { rewriteReferences } from "./import-rewrite";
import { firstError, IMPORT_FAILURE_LABELS, scanImport } from "./import-scan";
import { libraryRoleOf } from "./library-collections";
import {
  knownFolders,
  managedClient,
  managedNavActions,
  managedNavStore,
  personalDefaultFolder,
} from "./store";

/** The title a picked file gets: its name without the extension. */
export function importTitle(fileName: string): string {
  return fileName.replace(/\.ya?ml$/i, "").trim() || "Imported diagram";
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** One picked file's outcome: the document it became, or why it did not. */
type FileOutcome =
  { name: string; id: string } | { name: string; message: string };

/**
 * Import `files` into `folderId`, a component inside a Components folder: read, check every
 * reference, review the broken ones, then create linked-to files first. Null when the person
 * cancels the review; otherwise one outcome per file, in the files' order. A file that fails is
 * reported and the rest go on, except files linking to it.
 */
async function importFiles(
  files: readonly File[],
  folderId: string,
): Promise<FileOutcome[] | null> {
  const outcomes: FileOutcome[] = files.map((file) => ({
    name: file.name,
    message: "",
  }));
  const read: { name: string; text: string }[] = [];
  /** `read[i]` is `files[position[i]]`. */
  const position: number[] = [];
  for (const [index, file] of files.entries()) {
    try {
      read.push({ name: file.name, text: await readYamlFile(file) });
      position.push(index);
    } catch (error) {
      outcomes[index] = { name: file.name, message: messageOf(error) };
    }
  }
  const catalog = currentCatalog();
  let scan;
  try {
    scan = await scanImport(read, {
      catalog,
      resolve: (path) => resolvePublishedReference(managedClient(), path, ""),
    });
  } catch (error) {
    // A published reference could not be resolved (the server did not answer): nothing is sent.
    for (const [at, input] of read.entries())
      outcomes[position[at]!] = { name: input.name, message: messageOf(error) };
    return outcomes;
  }
  const picks: Picks | null =
    scan.rows.length > 0 ? await requestImportReview(scan) : new Map();
  if (picks === null) return null;
  const plan = planImport(scan, picks);
  const kind =
    libraryRoleOf(folderId, knownFolders(managedNavStore.get())) === "component"
      ? "component"
      : "diagram";
  const created = new Map<number, { id: string; revisionId: string }>();
  for (const at of plan.order) {
    const input = read[at]!;
    const planned = plan.files[at]!;
    const fail = (message: string) => {
      outcomes[position[at]!] = { name: input.name, message };
    };
    if (planned.failure) {
      fail(planned.failure);
      continue;
    }
    const unmade = planned.links.find((link) => !created.has(link.target));
    if (unmade) {
      fail(IMPORT_FAILURE_LABELS.linksTo(read[unmade.target]!.name));
      continue;
    }
    const edits = [
      ...planned.edits,
      ...planned.links.map((link) => ({
        ...link,
        to: `ws/${created.get(link.target)!.id}`,
      })),
    ];
    let yaml = input.text;
    if (edits.length > 0) {
      const rewritten = rewriteReferences(yaml, edits);
      if ("error" in rewritten) {
        fail(rewritten.error);
        continue;
      }
      yaml = rewritten.text;
      const error = firstError(
        checkText(yaml, ICON_NAMES, { catalog, files: new Map() }).issues,
      );
      if (error) {
        fail(error);
        continue;
      }
    }
    // A same-import link pins the new document's first revision exactly, once per document.
    const pins: DiagramDependencySelection[] = [...planned.pins];
    for (const link of planned.links) {
      const target = created.get(link.target)!;
      const reference = `ws/${target.id}`;
      if (pins.some((pin) => pin.reference === reference)) continue;
      pins.push({
        kind: "diagram",
        reference,
        source: {
          type: "revision",
          documentId: target.id,
          revisionId: target.revisionId,
        },
      });
    }
    try {
      const document = await managedClient().createDocument({
        folderId,
        title: importTitle(input.name),
        kind,
        yaml,
        schemaVersion: declaredVersion(yaml) ?? "1",
        dependencySelections: pins,
      });
      created.set(at, { id: document.id, revisionId: document.headRevisionId });
      outcomes[position[at]!] = { name: input.name, id: document.id };
    } catch (error) {
      fail(messageOf(error));
    }
  }
  return outcomes;
}

/**
 * Create a hosted document from `file` in `targetFolderId` (the open editable document's
 * folder, as local mode imports beside the open file) or, with null, in Personal/Diagrams, and
 * open it for editing. Returns its document ID, or null when the review was cancelled; a file
 * that cannot be imported throws its reason.
 */
export async function importYamlFileIntoFolder(
  file: File,
  targetFolderId: string | null,
): Promise<string | null> {
  const folderId =
    targetFolderId ?? personalDefaultFolder(managedNavStore.get());
  if (folderId === null)
    throw new Error(`${AREA_LABELS.personal} is not loaded yet.`);
  const outcomes = await importFiles([file], folderId);
  if (outcomes === null) return null;
  const outcome = outcomes[0]!;
  if (!("id" in outcome)) throw new Error(outcome.message);
  managedNavActions.refreshFolder(folderId);
  const path = managedPath(outcome.id);
  openDoc(path, { mode: "edit" });
  focusDocTab(path);
  return outcome.id;
}

/** What a folder import did: the documents it created, in the files' order, and the refusals. */
export interface FolderImport {
  imported: string[];
  failed: { name: string; message: string }[];
}

/**
 * A folder menu's "Import YAML…" (owner request 2026-10-11): every picked file becomes its own
 * document in `folderId`. A file that fails is reported and the rest go on. Nothing opens; the
 * folder re-reads once at the end. Null when the person cancels the review.
 */
export async function importYamlFilesIntoFolder(
  files: readonly File[],
  folderId: string,
): Promise<FolderImport | null> {
  const outcomes = await importFiles(files, folderId);
  if (outcomes === null) return null;
  const result: FolderImport = { imported: [], failed: [] };
  for (const outcome of outcomes)
    if ("id" in outcome) result.imported.push(outcome.id);
    else result.failed.push(outcome);
  if (result.imported.length > 0) managedNavActions.refreshFolder(folderId);
  return result;
}
```

Keep everything from `export const FOLDER_IMPORT_LABELS` to the end of the file (labels, `folderImportReport`, `pickFiles`, `pickYamlFile`, `pickYamlFiles`) exactly as it is today.

- [ ] **Step 6: No toast after a cancelled review**

In `src/managed/navigation.tsx`, `importInto` (about line 421), add the null check after the import:

```tsx
  /** "Import YAML…": the picked files become documents in `folder`; the server authorizes each. */
  async function importInto(folder: ManagedFolder) {
    const files = await pickYamlFiles();
    if (files.length === 0) return;
    const result = await importYamlFilesIntoFolder(files, folder.id);
    // The person cancelled the reference review: nothing was created.
    if (result === null) return;
    const { success, failure } = folderImportReport(
      result,
      folder.id === rootId ? NAV_LABELS.personal : folder.name,
    );
    if (success) toast.success(success);
    if (failure)
      toast.error(failure.title, { description: failure.description });
  }
```

`importYaml` in `src/managed/document-chrome.tsx` (about line 258) needs no change: a cancelled review resolves to null, which shows nothing, and a failure still throws into its existing error toast.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-import-yaml.test.mjs`
Expected: `# fail 0`, 15 tests (5 existing, 10 new).

Then the milestone 1 render tests, unchanged: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-ui-render.test.mjs`
Expected: `# fail 0`.

- [ ] **Step 8: Prove the deduplication test fails without the fix**

Temporarily delete the line `if (pins.some((pin) => pin.reference === reference)) continue;` in `importFiles`, re-run `managed-import-yaml.test.mjs`, and confirm "files imported together link with no review…" fails (two pins). Restore the line and confirm it passes again.

- [ ] **Step 9: Typecheck, lint, format**

Run: `pnpm typecheck && pnpm exec eslint src/managed/import-yaml.ts src/managed/import-review-store.ts src/managed/navigation.tsx scripts/tests/managed-import-yaml.test.mjs scripts/tests/helpers/managed-import-entry.ts && pnpm exec prettier --check src/managed/import-yaml.ts src/managed/import-review-store.ts src/managed/navigation.tsx scripts/tests/managed-import-yaml.test.mjs scripts/tests/helpers/managed-import-entry.ts`
Expected: clean.

- [ ] **Step 10: Commit**

```bash
git add src/managed/import-review-store.ts src/managed/import-yaml.ts src/managed/navigation.tsx scripts/tests/helpers/managed-import-entry.ts scripts/tests/managed-import-yaml.test.mjs
git commit -m "feat(managed): check references before an import creates anything, and link files imported together (DG-131)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The review dialog

**Files:**
- Create: `src/managed/import-review.tsx`
- Modify: `src/app.tsx` (a lazy constant beside the other lazy pages, about line 52; the mount beside `<Toaster />`, about line 618)
- Modify: `scripts/tests/helpers/import-review-entry.ts`
- Test: `scripts/tests/managed-import-review.test.mjs` (two imports at the top; one test appended)

**Interfaces:**
- Consumes (Tasks 1 and 2): `IMPORT_REVIEW_LABELS`, `choiceId`, `parseChoice`, `initialPicks`, `pickerGroups`, `loadPublishedCandidates`, `Choice`, `PickerContext` (`import-review-model.ts`); `importReviewStore`, `PendingReview` (`import-review-store.ts`); `knownFolders`, `managedClient`, `managedNavStore` (`store.ts`); `currentCatalog` (`catalog-bundle`). `ModelPicker` props: `groups`, `value`, `onSelect(item)`, `triggerLabel` (required), `searchPlaceholder`, `aria-label`; its trigger has role `combobox` named by `aria-label`, its search box is a `cmdk` input with the placeholder, its items are `option`s.
- Produces: `ImportReviewHost()` (mounted by `app.tsx`), `ImportReviewBody({ context, onPick, onCancel, onImport })` (rendered inside an open `Dialog`).

- [ ] **Step 1: Write the failing render test**

Add `ImportReviewBody` and `Dialog` to `scripts/tests/helpers/import-review-entry.ts`:

```ts
export { Dialog } from "@elabs-ai/components-ui";
export { ImportReviewBody } from "../../../src/managed/import-review";
```

At the top of `scripts/tests/managed-import-review.test.mjs`, after `import { fileURLToPath } from "node:url";`, add:

```js
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
```

Append:

```js
test("the review lists each value once with its use, its pick and the two actions", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      { name: "cart.yaml", text: CART },
    ],
    nothingPublished,
  );
  // The body renders inside the dialog; the Dialog root supplies its title context.
  const html = renderToStaticMarkup(
    h(
      ui.Dialog,
      { open: true },
      h(ui.ImportReviewBody, {
        context: {
          scan,
          picks: ui.initialPicks(scan.rows),
          catalog: [...new Set(catalog.values())],
          published: { status: "loading" },
        },
        onPick() {},
        onCancel() {},
        onImport() {},
      }),
    ),
  );
  assert.match(html, /Review references/);
  assert.match(
    html,
    /4 references in 2 files point to nothing in this Atlas\. Pick a replacement, or leave one empty to remove that link\./,
  );
  assert.equal(html.split("catalog/acme/payment-gateway</").length - 1, 1);
  assert.match(html, /Catalog part · used 2 times in shop\.yaml, cart\.yaml/);
  // The checker's suggestion is the starting pick; a value without one starts on Remove link.
  assert.match(
    html,
    /aria-label="Replacement for catalog\/aws\/glu"[^>]*>[\s\S]*?AWS Glue/,
  );
  assert.match(
    html,
    /aria-label="Replacement for catalog\/acme\/payment-gateway"[^>]*>[\s\S]*?Remove link/,
  );
  assert.match(html, />Cancel</);
  assert.match(html, />Import</);
  assert.doesNotMatch(html, /[0-9a-f]{8}-[0-9a-f]{4}-/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-import-review.test.mjs`
Expected: FAIL; the entry cannot load `src/managed/import-review` (file not found).

- [ ] **Step 3: Create `src/managed/import-review.tsx`**

```tsx
/**
 * DG-131: the reference review of a YAML import. One row per broken value with one searchable
 * picker (no link, the import's own files, the catalog, published diagrams and components);
 * Import hands the picks to the waiting import, Cancel or closing creates nothing. Rows are laid
 * out like "Review replacements" (`components/component-workflow.tsx`). Hosted only: `app.tsx`
 * mounts the host for a managed session.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ModelPicker,
  Text,
} from "@elabs-ai/components-ui";
import { currentCatalog } from "../catalog/catalog-bundle";
import {
  choiceId,
  IMPORT_REVIEW_LABELS as L,
  initialPicks,
  loadPublishedCandidates,
  parseChoice,
  pickerGroups,
  type Choice,
  type PickerContext,
} from "./import-review-model";
import { importReviewStore, type PendingReview } from "./import-review-store";
import { knownFolders, managedClient, managedNavStore } from "./store";

/** Shows the review an import is waiting on, if any. */
export function ImportReviewHost() {
  const { pending } = useSyncExternalStore(
    importReviewStore.subscribe,
    importReviewStore.get,
  );
  return pending ? (
    <ImportReviewDialog key={pending.id} pending={pending} />
  ) : null;
}

function ImportReviewDialog({ pending }: { pending: PendingReview }) {
  const { rows } = pending.scan;
  const [picks, setPicks] = useState(() => initialPicks(rows));
  const wantsPublished = rows.some((row) => row.groups.includes("published"));
  const [published, setPublished] = useState<PickerContext["published"]>(
    wantsPublished ? { status: "loading" } : { status: "ready", items: [] },
  );
  useEffect(() => {
    if (!wantsPublished) return;
    const controller = new AbortController();
    const folders = knownFolders(managedNavStore.get());
    loadPublishedCandidates(
      managedClient(),
      (id) => folders.find((folder) => folder.id === id)?.name ?? null,
      controller.signal,
    )
      .then((items) => setPublished({ status: "ready", items }))
      .catch(() => {
        if (!controller.signal.aborted) setPublished({ status: "error" });
      });
    return () => controller.abort();
  }, [wantsPublished]);
  const catalog = useMemo(() => [...new Set(currentCatalog().values())], []);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) pending.settle(null);
      }}
    >
      <DialogContent size="lg">
        <ImportReviewBody
          context={{ scan: pending.scan, picks, catalog, published }}
          onPick={(value, choice) =>
            setPicks((current) => new Map(current).set(value, choice))
          }
          onCancel={() => pending.settle(null)}
          onImport={() => pending.settle(picks)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** The review's content inside an open dialog: heading, one row per broken value, actions. */
export function ImportReviewBody({
  context,
  onPick,
  onCancel,
  onImport,
}: {
  context: PickerContext;
  onPick: (value: string, choice: Choice) => void;
  onCancel: () => void;
  onImport: () => void;
}) {
  const { scan, picks } = context;
  const files = new Set(scan.rows.flatMap((row) => row.files)).size;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{L.title}</DialogTitle>
        <DialogDescription>
          {L.description(scan.rows.length, files)}
        </DialogDescription>
      </DialogHeader>
      <div className="max-h-[60vh] overflow-y-auto divide-y divide-border">
        {scan.rows.map((row) => {
          const groups = pickerGroups(row, context);
          const value = choiceId(picks.get(row.value) ?? { type: "remove" });
          const selected = groups
            .flatMap((group) => group.items)
            .find((item) => item.id === value);
          return (
            <div key={row.value} className="flex flex-col gap-2 py-4">
              <Text variant="code" className="break-all">
                {row.value}
              </Text>
              <Text variant="caption" tone="muted">
                {L.usage(
                  row.kinds.map((kind) => L.kinds[kind]).join(", "),
                  row.uses,
                  row.files.map((index) => scan.files[index]!.name),
                )}
              </Text>
              <ModelPicker
                groups={groups}
                value={value}
                triggerLabel={selected?.label ?? L.remove}
                searchPlaceholder={L.search}
                aria-label={L.replacementFor(row.value)}
                onSelect={(item) => {
                  const choice = parseChoice(item.id);
                  if (choice) onPick(row.value, choice);
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel}>
          {L.cancel}
        </Button>
        <Button onClick={onImport}>{L.import}</Button>
      </div>
    </>
  );
}
```

If `pnpm typecheck` reports a `ModelPicker` prop name or type that differs from the list above, read its declaration in `node_modules/@elabs-ai/components-ui/dist/components/model-picker/` and follow it; do not wrap or restyle the component.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/managed-import-review.test.mjs`
Expected: `# tests 18`, `# pass 18`, `# fail 0`.

- [ ] **Step 5: Mount the host for a managed session**

In `src/app.tsx`, after the `ProcessGalleryPage` constant (about line 94), add:

```tsx
/** DG-131: the reference review of a hosted YAML import, loaded with the first managed page. */
const ImportReviewHost = lazy(() =>
  import("./managed/import-review").then((module) => ({
    default: module.ImportReviewHost,
  })),
);
```

In `App`, replace

```tsx
          <Toaster />
          {managed ? null : (
```

with

```tsx
          <Toaster />
          {managed ? (
            <Suspense fallback={null}>
              <ImportReviewHost />
            </Suspense>
          ) : null}
          {managed ? null : (
```

(`lazy` and `Suspense` are already imported from `react` on line 2.)

- [ ] **Step 6: Check it in hosted mode**

Run `pnpm dev` in the background (hosted, port 5181, test sign-in). In the browser, sign in, open a Personal folder's menu, Import YAML…, and pick two files written to a scratch folder: `shop.yaml` with a node `ref: catalog/acme/payment-gateway` and a node `ref: ws/components/cart`, and `cart.yaml` with one plain node. Expect: one review row (`catalog/acme/payment-gateway`, "Catalog part · used once in shop.yaml"); the picker searches "Glue" and shows AWS Glue; Import shows "Imported 2 files into “…”". Check light and dark themes, a 390 px wide window (the dialog fits; rows scroll), and the keyboard path (Tab reaches each picker, Enter opens it, Escape closes the picker and then the dialog; closing creates nothing). Stop the dev server afterwards.

- [ ] **Step 7: Typecheck, lint, format, build**

Run: `pnpm typecheck && pnpm exec eslint src/managed/import-review.tsx src/app.tsx scripts/tests/managed-import-review.test.mjs scripts/tests/helpers/import-review-entry.ts && pnpm exec prettier --check src/managed/import-review.tsx src/app.tsx scripts/tests/managed-import-review.test.mjs scripts/tests/helpers/import-review-entry.ts && pnpm build`
Expected: clean; the build lists a separate chunk for `import-review`.

- [ ] **Step 8: Commit**

```bash
git add src/managed/import-review.tsx src/app.tsx scripts/tests/helpers/import-review-entry.ts scripts/tests/managed-import-review.test.mjs
git commit -m "feat(managed): one reference review for a YAML import (DG-131)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The hosted browser proof imports through the review

**Files:**
- Create: `scripts/tests/fixtures/folder-import/e2e-shop.yaml`
- Create: `scripts/tests/fixtures/folder-import/e2e-cart.yaml`
- Modify: `scripts/tests/managed-e2e-browser.mjs` (fixture constants after `IMPORT_FIXTURE`, about line 2535; `publicCreateWalk`, about lines 5350-5390; new walk after `remoteMoveWalk`; registration after Step 21e, about line 9176; header list, about line 155)

**Interfaces:**
- Consumes: the helpers already in the file — `api(page, method, path, body?)`, `freshHome(page, origin, name)`, `openSidebar(page)`, `areaItem(page, area)`, `openedMenuItems(page)`, `answers(method, pathTest)`, `headOf(page, documentId)` (returns `{ document, yaml, statuses }`), `check(name, ok, detail)`, `verify(name, fn)`, `shot(page, name)`, `expect`, `readFileSync`, `resolve`, `root`.
- Produces: `folderImportWalk(origin, { admin, adminName })`.

- [ ] **Step 1: Write the fixtures**

`scripts/tests/fixtures/folder-import/e2e-shop.yaml`:

```yaml
# Imported with its cart by the hosted end-to-end browser proof (DG-131).
diagram: "1"
title: E2E import shop

nodes:
  - id: web
    title: Web shop
    ref: catalog/acme/payment-gateway # replaced in the review
  - id: cart
    ref: ws/components/e2e-cart
flows:
  - web -> cart
```

`scripts/tests/fixtures/folder-import/e2e-cart.yaml`:

```yaml
# Linked from the shop of the same import (DG-131).
diagram: "1"
title: E2E import cart
nodes:
  - id: basket
    title: Basket
```

(Checked with the bundled catalog: the shop's two references are `ref-missing` alone, the cart is clean, and the shop with `catalog/aws/analytics/glue` and `ws/<id>` written in is clean.)

Run: `pnpm exec prettier --check scripts/tests/fixtures/folder-import/`
Expected: clean (fix with `--write` if not, then re-read the files: the walk compares text exactly).

- [ ] **Step 2: Add the fixture constants**

After the `IMPORT_FIXTURE` constant:

```js
// DG-131: two files imported together through a folder menu, one with a broken reference.
const FOLDER_IMPORT_SHOP = resolve(
  root,
  "scripts/tests/fixtures/folder-import/e2e-shop.yaml",
);
const FOLDER_IMPORT_CART = resolve(
  root,
  "scripts/tests/fixtures/folder-import/e2e-cart.yaml",
);
```

- [ ] **Step 3: The Public folder menus now list Import YAML…**

In `publicCreateWalk`, change the check

```js
    check(
      `${who}: the fixed Public/${name} folder offers ${create}, New folder… and Access… only`,
      fixedItems.join("|") === `${create}|New folder…|Access…`,
      fixedItems.join("|"),
    );
```

to

```js
    check(
      `${who}: the fixed Public/${name} folder offers ${create}, Import YAML…, New folder… and Access… only`,
      fixedItems.join("|") === `${create}|Import YAML…|New folder…|Access…`,
      fixedItems.join("|"),
    );
```

and in its doc comment, where it lists what the fixed folders offer, add "Import YAML…" after the create item in the same way.

- [ ] **Step 4: Write the walk**

After `remoteMoveWalk`:

```js
/**
 * Step 21f (DG-131): Import YAML… in a folder menu checks references first. The shop and the
 * cart go into the administrator's Personal/Diagrams folder together. The shop names an
 * unknown catalog part and the cart by its file name: the review lists only the unknown part,
 * the person picks AWS Glue, and Import creates the cart first. The shop's text differs from
 * its file only in the two references (the part and `ws/<cart's id>`), its revision pins the
 * cart, and opening it draws the cart. Adds two diagrams to that folder.
 */
async function folderImportWalk(origin, { admin, adminName }) {
  const who = `${adminName}: Import YAML… with a broken reference`;
  const area = await api(admin, "GET", "/api/v1/personal?limit=50");
  const diagrams = area.body?.children?.items?.find(
    (folder) => folder.slot === "personal-diagrams",
  );
  check(
    `Setup: ${adminName} reads the Personal area and its Diagrams folder`,
    area.status === 200 && Boolean(diagrams),
    `${area.status} ${area.body?.code ?? ""}`,
  );
  await freshHome(admin, origin, adminName);
  await openSidebar(admin);
  await areaItem(admin, "personal")
    .getByRole("button", { name: "Actions for folder Diagrams" })
    .click();
  const items = await openedMenuItems(admin);
  check(
    `${who}: the folder menu offers Import YAML… right under New diagram…`,
    items.includes("Import YAML…") &&
      items.indexOf("Import YAML…") === items.indexOf("New diagram…") + 1,
    items.join("|"),
  );
  // The bodies are read later: a body read inside the handler may finish after the toast shows.
  const bodies = [];
  const collect = (response) => {
    if (
      answers("POST", (path) => path === "/api/v1/documents")(response) &&
      response.status() === 201
    )
      bodies.push(response.json().catch(() => ({})));
  };
  admin.on("response", collect);
  const [chooser] = await Promise.all([
    admin.waitForEvent("filechooser", { timeout: 30000 }),
    admin.getByRole("menuitem", { name: "Import YAML…" }).click(),
  ]);
  await chooser.setFiles([FOLDER_IMPORT_SHOP, FOLDER_IMPORT_CART]);
  const review = admin.getByRole("dialog", { name: "Review references" });
  const picker = review.getByRole("combobox", {
    name: "Replacement for catalog/acme/payment-gateway",
  });
  await verify(
    `${who}: the review lists only the unknown catalog part`,
    async () => {
      await expect(review).toBeVisible({ timeout: 60000 });
      await expect(
        review.getByRole("combobox", { name: /^Replacement for / }),
      ).toHaveCount(1);
      await expect(picker).toContainText("Remove link");
    },
  );
  await picker.click();
  await admin.getByPlaceholder("Search…").last().fill("Glue");
  await admin
    .getByRole("option", { name: /AWS Glue/ })
    .first()
    .click();
  await verify(`${who}: the pick shows in its row`, () =>
    expect(picker).toContainText("AWS Glue"),
  );
  await shot(admin, "admin-import-review");
  await review.getByRole("button", { name: "Import" }).click();
  await verify(`${who}: both files are imported`, () =>
    expect(admin.getByText("Imported 2 files into “Diagrams”")).toBeVisible({
      timeout: 60000,
    }),
  );
  admin.off("response", collect);
  const created = await Promise.all(bodies);
  const cart = created.find((doc) => doc.title === "e2e-cart");
  const shop = created.find((doc) => doc.title === "e2e-shop");
  check(
    `${who}: the cart is created before the shop that links to it`,
    created.length === 2 && created[0] === cart && Boolean(shop),
    created.map((doc) => doc.title).join(", "),
  );
  const head = await headOf(admin, shop?.id);
  const expected = readFileSync(FOLDER_IMPORT_SHOP, "utf8")
    .replace("catalog/acme/payment-gateway", "catalog/aws/analytics/glue")
    .replace("ws/components/e2e-cart", `ws/${cart?.id}`);
  check(
    `${who}: the shop's text differs from its file only in the two references`,
    head.yaml === expected,
    head.yaml ?? head.statuses,
  );
  const snapshot = await api(
    admin,
    "GET",
    `/api/v1/documents/${shop?.id}/revisions/${head.document?.headRevisionId}/snapshot`,
  );
  const pinned = (snapshot.body?.components ?? []).map((c) => c.reference);
  check(
    `${who}: the shop's revision pins the cart`,
    snapshot.status === 200 && pinned.includes(`ws/${cart?.id}`),
    `${snapshot.status} ${pinned.join(", ")}`,
  );
  await admin.goto(`${origin}/#m/doc/${shop?.id}`, {
    waitUntil: "domcontentloaded",
  });
  const node = admin.locator(
    '[data-lens-pane="technical"] .react-flow__node[data-id="cart"] [data-slot="arch-composite"]',
  );
  await verify(`${who}: opening the shop draws the linked cart`, () =>
    expect(node).toContainText("E2E import cart", { timeout: 60000 }),
  );
  await shot(admin, "admin-imported-shop");
}
```

If a locator does not match, read the rendered page (`await admin.content()` into the evidence folder) and fix the locator. A check that fails on the product's behaviour (no review, wrong text, no pin, cart not drawn) is a product bug: report it, never weaken the check.

- [ ] **Step 5: Register the walk and list it in the header**

After the Step 21e call:

```js
  // Step 21f (DG-131): a folder import reviews a broken reference and links its two files.
  await folderImportWalk(origin, {
    admin: harnessStarted ? bea : people.alex,
    adminName: harnessStarted ? "Bea Author" : "Alex Admin",
  });
```

In the header comment, after the 21c item, add:

```js
 * 21f. Folder import (DG-131): the administrator imports a shop and its cart into Personal/
 *    Diagrams through the folder menu. The review lists only the shop's unknown catalog part;
 *    AWS Glue is picked; the cart is created first, the shop's text changes only in its two
 *    references, its revision pins the cart and it draws it. Adds two diagrams to that folder.
```

- [ ] **Step 6: Run the hosted browser proof**

Run in the background (about 12 minutes; post a status line every few minutes): `node scripts/tests/managed-e2e-browser.mjs --evidence "$TMPDIR/atlas-dg131-e2e"`
Expected: exit 0; the summary lists the new Step 21f checks as passed, the Public folder check with Import YAML…, and no page errors or 5xx answers. Open `admin-import-review.png` and `admin-imported-shop.png` in the evidence folder.

- [ ] **Step 7: Commit**

```bash
git add scripts/tests/fixtures/folder-import/e2e-shop.yaml scripts/tests/fixtures/folder-import/e2e-cart.yaml scripts/tests/managed-e2e-browser.mjs
git commit -m "test(browser): a folder import reviews a broken reference and links its two files (DG-131)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Spec corrections, gates and delivery record

**Files:**
- Modify: `planning/Roadmap/completed/DG-131-import-reference-review/item.md`
- Generated: `planning/**/index.md`, `planning/Roadmap/roadmap.md` (by `/sync-okf`)

- [ ] **Step 1: Correct the item where the build found the facts differ** (done with this plan's commit; confirm it is there)

  - The design table's `component.catalog` row reads "accepted today, though it names nothing" in its last column (the server does not check it; the review lists it so the document does not keep a dead name).
  - The dialog bullet names the design system's grouped, searchable picker, with rows laid out like "Review replacements".

- [ ] **Step 2: Full gates**

Run: `pnpm check && pnpm format:check && pnpm planning:check`
Expected: all pass. Record any failure that also fails on `main` as pre-existing, with its output.

- [ ] **Step 3: Read the whole branch diff once more**

Run: `git diff main...HEAD --stat` and read every changed file against the spec's acceptance criteria and this plan's Review Focus.

- [ ] **Step 4: Retire the item**

When every milestone is met and the gates and the hosted browser proof are green, tick the milestones and run `/complete-roadmap DG-131 --no-task-board`, recording the delivery in a `Docu/` subject. A step only the owner or a live system can do (the import on the live Azure Atlas) moves to DG-123. Then run `/sync-okf` and `/validate-okf`, and commit the planning paths explicitly.

- [ ] **Step 5: Merge only on the owner's word**

Merge `main` into `wp/folder-import` first; on a conflict in the generated `planning/Roadmap/roadmap.md`, keep this branch's version and re-run `python3 .claude/okf/okf.py sync-indexes`. Re-run `pnpm check`. Fast-forward `main` only when the owner says so.

---

## Acceptance coverage

| Criterion (DG-131) | Covered by |
|---|---|
| 1. Milestone 1 render tests pass | Task 2 Step 7 (`managed-ui-render.test.mjs` unchanged); Task 2 fixture updates |
| 2. All references resolve: no dialog; published `ws/<id>` pinned | Task 1 "a readable published document…"; Task 2 "references that all resolve…" |
| 3. One value in two of three files shown once; one pick changes both | Task 1 "each broken value is one row…"; Task 2 "one value used by two of three files…" |
| 4. Created text differs only inside the value | Task 1 "a pick changes only that value's characters…"; Task 2 (exact text); Task 4 (exact text in the browser) |
| 5. Remove link: key gone, element kept | Task 1 "Remove link takes out the key…", component block and shorthand tests |
| 6. Cancel creates nothing, no toast | Task 2 "Cancel in the review creates nothing…"; Task 2 Step 6 (no toast) |
| 7. The suggestion is pre-selected | Task 1 "a close catalog entry is suggested…"; Task 3 render test (AWS Glue on the trigger) |
| 8. No unreadable document offered; no ID shown | Task 1 `loadPublishedCandidates` (the server's library listing only), "never shows an ID"; Task 3 render test |
| 9. A refused file's reason is more specific | Task 1 anchor and "(line 7)" tests; Task 2 "a file with another error…" |
| 10. The File menu uses the same review | Task 2 "the File menu's Import YAML…" and the Cancel test |
| 11. Hosted browser proof walk; Public menu list | Task 4 |
| 12. Shop and cart: no dialog, cart first, `ws/<id>`, drawn, link kept on save | Task 1 "a file of the same import is linked…"; Task 2 "files imported together…"; Task 4 (created order, text, pin, drawn) |
| 13. Mutual links: closing link reviewed, both created | Task 1 "files linking to each other…"; Task 2 "files linking to each other…" |
| 14. A refused cart stops the shop; the toast names both | Task 2 "a file linking to a refused file…" |
| 15. `pnpm check` passes | Task 5 Step 2 |

## Not covered here (disclose at delivery)

- That saving the shop later keeps its revision pin to the cart is shown by reading the editor's save (it keeps the parent revision's pins and adds only uncovered published ones); no test edits and saves an imported document.
- The browser checks against the catalog it has loaded (the hosted catalog when loaded, else the bundled one). If that differs from the server's catalog, the server's refusal ("Content failed validation.") is shown as today.
- The review waits on a mounted dialog; the host mounts on every hosted page except the published view, from which no import starts.
- The import on the live Azure Atlas is the owner's check (DG-123).
