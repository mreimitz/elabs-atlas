// DG-572: how the files of one import from an operator export belong together
// (server/managed/import-references.mjs, scripts/import-managed.mjs), without
// a database: an owned chart is imported with its document, and a file that
// names another file of the import names its copy.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  CHART_TABLE_REFUSED,
  exportedFacts,
  exportedParents,
  importUnits,
  namedAsInFile,
  namedIds,
  ownedChartRefusal,
  relinked,
  writingOrder,
} from "../../server/managed/import-references.mjs";
import { planItem } from "../../server/managed/import-services.mjs";
import {
  formatReport,
  readExportManifest,
  readHistoryManifest,
} from "../import-managed.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const engine = await server.ssrLoadModule(`${root}src/spec/dialect/ws-refs.ts`);

const A = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "bbbbbbbb-0000-4000-8000-00000000000b",
  C = "cccccccc-0000-4000-8000-00000000000c",
  NEW_A = "aaaaaaaa-1111-4111-8111-11111111111a",
  NEW_B = "bbbbbbbb-1111-4111-8111-11111111111b";
const code = (c) => (e) => e.code === c;
const board = (assets) =>
  JSON.stringify({
    whiteboard: 1,
    title: "Board",
    objects: assets.map((asset, i) => ({
      id: `p${i}`,
      type: "placement",
      asset,
      resolution: "live",
      box: { x: 0, y: 0, w: 100, h: 100 },
    })),
  });

test("an export's facts of a file are closed and checked", () => {
  assert.equal(exportedFacts(undefined), null);
  assert.deepEqual(exportedFacts({ documentId: A }), {
    documentId: A,
    parentDocumentId: null,
    title: null,
  });
  for (const bad of [
    { documentId: "A" },
    { documentId: A, parentDocumentId: A },
    { documentId: A, title: 3 },
    { documentId: A, extra: true },
  ])
    assert.throws(() => exportedFacts(bad), code("invalid-input"));
});

test("an owned chart finds its document among the files, and is refused without it", () => {
  const doc = {
      ok: true,
      kind: "doc",
      exported: exportedFacts({ documentId: A }),
    },
    chart = {
      ok: true,
      kind: "chart",
      exported: exportedFacts({ documentId: B, parentDocumentId: A }),
    },
    alone = {
      ok: true,
      kind: "chart",
      exported: exportedFacts({ documentId: C, parentDocumentId: NEW_A }),
    };
  assert.deepEqual(exportedParents([doc, chart, alone, { ok: true }]), [
    null,
    0,
    null,
    null,
  ]);
  // The same document twice, or a document that is no chart with an owner.
  assert.throws(() => exportedParents([doc, doc]), code("invalid-input"));
  assert.throws(
    () =>
      exportedParents([
        {
          ...doc,
          exported: exportedFacts({ documentId: B, parentDocumentId: A }),
        },
      ]),
    code("invalid-input"),
  );
  const parent = { receipt: null, creates: true, local: doc };
  assert.equal(
    ownedChartRefusal({ local: doc, owner: null, parent: null }),
    null,
  );
  assert.equal(ownedChartRefusal({ local: chart, owner: null, parent }), null);
  assert.equal(
    ownedChartRefusal({ local: chart, owner: { id: A }, parent }),
    "owner-follows-parent",
  );
  assert.equal(
    ownedChartRefusal({ local: alone, owner: null, parent: null }),
    "parent-missing",
  );
  assert.equal(
    ownedChartRefusal({
      local: chart,
      owner: null,
      parent: { ...parent, receipt: {} },
    }),
    "parent-already-imported",
  );
  assert.equal(
    ownedChartRefusal({
      local: chart,
      owner: null,
      parent: { ...parent, creates: false },
    }),
    "parent-not-imported",
  );
  // A diagram owns no charts.
  assert.equal(
    ownedChartRefusal({
      local: chart,
      owner: null,
      parent: { ...parent, local: { ...doc, kind: "diagram" } },
    }),
    "parent-not-imported",
  );
});

test("the table of a chart in an import is refused with its own reason", () => {
  const local = (kind, documentId, parentDocumentId) => ({
    ok: true,
    kind,
    exported: exportedFacts({ documentId, parentDocumentId }),
  });
  const chart = local("chart", B, A),
    table = local("table", C, B);
  // It is found under its chart, so it is reported and not left out.
  assert.deepEqual(exportedParents([local("doc", A, null), chart, table]), [
    null,
    0,
    1,
  ]);
  const reason = (parent, extra = {}) =>
    ownedChartRefusal({ local: table, owner: null, parent, ...extra });
  const parent = { receipt: null, creates: true, local: chart };
  assert.equal(reason(parent), CHART_TABLE_REFUSED);
  // Also when the chart was imported before, or stands alone.
  assert.equal(reason({ ...parent, receipt: {} }), CHART_TABLE_REFUSED);
  assert.equal(
    reason({ ...parent, local: local("chart", B, null) }),
    CHART_TABLE_REFUSED,
  );
  // A table of a document is imported with it, as before.
  assert.equal(reason({ ...parent, local: local("doc", B, null) }), null);
});

test("a refused chart is rejected after the checks every file gets", () => {
  const local = { ok: true, kind: "chart" },
    inspection = { valid: true };
  assert.deepEqual(
    planItem({
      local,
      inspection,
      receipt: null,
      canCreate: true,
      refusal: "parent-missing",
    }),
    { action: "rejected", reason: "parent-missing" },
  );
  assert.equal(
    planItem({
      local,
      inspection,
      receipt: null,
      canCreate: false,
      refusal: "parent-missing",
    }).action,
    "denied",
  );
  // A file that checks is a draft with the files it belongs with.
  assert.equal(
    planItem({ local, inspection, receipt: null, canCreate: true, draft: true })
      .disposition,
    "private-draft",
  );
});

test("the IDs a file names, also in its past versions and in a board's links", () => {
  assert.deepEqual(
    namedIds("doc", [`See ws/${A} and ws/${B}.`, `Old ws/${C}`]).sort(),
    [A, B, C],
  );
  assert.deepEqual(namedIds("chart", [`ws/${A}`]), []);
  const linked = JSON.parse(board([A]));
  linked.objects.push({ id: "n1", type: "sticky", text: `ws/${B}` });
  assert.deepEqual(namedIds("whiteboard", [JSON.stringify(linked)]).sort(), [
    A,
    B,
  ]);
});

test("a text names the copies, and its diagnostics the IDs the operator knows", () => {
  const ids = new Map([
    [A, NEW_A],
    [B, NEW_B],
  ]);
  const text = `# Notes\n\n::diagram{ref=ws/${A}}\nAnd ws/${C}.\n`;
  const out = relinked(engine, "doc", text, ids);
  assert.equal(out, `# Notes\n\n::diagram{ref=ws/${NEW_A}}\nAnd ws/${C}.\n`);
  // Nothing to write: the very same text.
  assert.equal(relinked(engine, "doc", `ws/${C}`, ids), `ws/${C}`);
  assert.equal(relinked(engine, "doc", text, new Map()), text);
  const placed = relinked(engine, "whiteboard", board([A, C]), ids);
  assert.deepEqual(
    JSON.parse(placed).objects.map((o) => o.asset),
    [NEW_A, C],
  );
  assert.deepEqual(
    namedAsInFile(
      [
        { code: "ref-missing", message: `ws/${NEW_B} is missing.` },
        { code: "x", severity: "error" },
      ],
      ids,
    ),
    [
      { code: "ref-missing", message: `ws/${B} is missing.` },
      { code: "x", severity: "error" },
    ],
  );
});

test("named files come first, a document with its charts is one unit, a ring is one unit", () => {
  // 0 names 1; 2 is 3's chart; 4 and 5 name each other; 6 is imported already.
  const runs = [
    { creates: true, names: [1], parent: null },
    { creates: true, names: [], parent: null },
    { creates: true, names: [], parent: 3 },
    { creates: true, names: [6], parent: null },
    { creates: true, names: [5], parent: null },
    { creates: true, names: [4], parent: null },
    { creates: false, names: [], parent: null },
  ];
  const units = importUnits(runs);
  const at = (i) => units.findIndex((u) => u.includes(i));
  assert.ok(at(1) < at(0));
  assert.ok(at(6) < at(3));
  assert.deepEqual(units[at(3)], [2, 3]);
  assert.deepEqual(units[at(4)], [4, 5]);
  assert.deepEqual(writingOrder([2, 3], runs), { order: [3, 2], ring: false });
  const ring = writingOrder([4, 5], runs);
  assert.equal(ring.ring, true);
  assert.deepEqual([...ring.order].sort(), [4, 5]);
  // In a unit, a file is written before the one it names: it waits for its pins.
  const chain = [
    { creates: true, names: [1, 2], parent: null },
    { creates: true, names: [], parent: 0 },
    { creates: true, names: [3], parent: null },
    { creates: true, names: [2], parent: null },
  ];
  const { order } = writingOrder([0, 1, 2, 3], chain);
  assert.equal(order.at(-1), 1);
  assert.ok(order.indexOf(0) < order.indexOf(2));
});

test("the CLI reads an export manifest with or without history, and refuses a bad one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-import-refs-"));
  const manifest = (value) =>
    writeFile(join(dir, "atlas-export-manifest.json"), JSON.stringify(value));
  const exportId = "dddddddd-0000-4000-8000-00000000000d";
  try {
    assert.equal(await readExportManifest(dir), null);
    await manifest({
      manifestVersion: 1,
      exportId,
      items: [
        { path: "documents/a.md", documentId: A, title: "Notes" },
        { path: "charts/b.yaml", documentId: B, parentDocumentId: A },
      ],
    });
    const read = await readExportManifest(dir);
    assert.equal(read.history, false);
    assert.deepEqual(read.byPath.get("charts/b.yaml"), {
      documentId: B,
      parentDocumentId: A,
      title: null,
      revisions: null,
    });
    assert.equal(read.byPath.get("documents/a.md").title, "Notes");
    // History needs a manifest with history.
    await assert.rejects(
      readHistoryManifest(dir),
      code("history-manifest-invalid"),
    );
    for (const bad of [
      { manifestVersion: 2, exportId, items: [] },
      {
        manifestVersion: 1,
        exportId,
        items: [
          { path: "a.yaml", documentId: A },
          { path: "b.yaml", documentId: A },
        ],
      },
      {
        manifestVersion: 1,
        exportId,
        items: [{ path: "a.yaml", documentId: A, parentDocumentId: "x" }],
      },
    ]) {
      await manifest(bad);
      await assert.rejects(
        readExportManifest(dir),
        code("export-manifest-invalid"),
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the report says what a file belongs to and what to do about a refusal", () => {
  const text = formatReport({
    mode: "preview",
    folderId: A,
    planDigest: `sha256:${"0".repeat(64)}`,
    summary: { create: 1, rejected: 1 },
    items: [
      {
        action: "create",
        sourcePath: "charts/b.yaml",
        disposition: "shared",
        belongsTo: "documents/a.md",
        linkedFiles: [],
      },
      {
        action: "create",
        sourcePath: "documents/a.md",
        disposition: "shared",
        linkedFiles: ["diagrams/x.yaml"],
      },
      {
        action: "rejected",
        sourcePath: "charts/c.yaml",
        reason: "parent-missing",
      },
    ],
  });
  assert.match(text, /Belongs to documents\/a\.md\./);
  assert.match(text, /Names the imported copy of: diagrams\/x\.yaml/);
  assert.match(text, /Name that document's file too\./);
});
