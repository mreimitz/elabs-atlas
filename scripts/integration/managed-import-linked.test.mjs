import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

/**
 * DG-572: the operator import of files from an operator export on PostgreSQL. With the export's
 * document IDs (the CLI reads them from the export manifest), a document comes back with its own
 * charts under new IDs: each chart belongs to the copy of its document, the document names the
 * copies of its charts and of the diagram it shows, and a whiteboard places the copy of that
 * diagram. A chart whose document is not imported is refused; a second import writes nothing.
 */
const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const bytes = (text) => new Uint8Array(Buffer.from(text, "utf8"));

test("an import from an export keeps a document's charts and the links between its files", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_import_linked_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, temp;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      FRESH_MIGRATION,
    );
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await mkdtemp(join(tmpdir(), "atlas-import-linked-"));
    await buildManagedEngine({ outDir: temp });
    const engine = await import(
      pathToFileURL(join(temp, "content-engine.mjs")).href
    );
    const operator = await store.transaction(async (tx) => {
      const s = await tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName: "Operator",
      });
      const session = await tx.sessions.create({
        subjectId: s.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: "b".repeat(64),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      });
      return {
        ...s,
        eligible: true,
        complete: true,
        groupIds: [group],
        verifiedAt: now - 1,
        expiresAt: now + 600000,
        writableUntil: now + 600000,
        identityVersion: "1",
        sessionId: session.id,
        sessionVersion: session.version,
      };
    });
    const target = await store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: "Import target",
          ownerIds: [operator.id],
          accessMode: "restricted",
          audit: { actorId: operator.id, action: "fixture", requestId: "f" },
        });
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: operator.objectId,
          role: "folder-owner",
        });
        return f;
      },
      { policyMutation: true },
    );
    const evidence = {
      ...operator,
      sessionVersion: undefined,
      sessionId: undefined,
    };
    const settings = {
      store,
      tenantId,
      directory: {
        operationTimeoutMs: 1000,
        async inspect(id) {
          return id === operator.objectId ? evidence : undefined;
        },
        async inspectGroup(id) {
          return {
            tenantId,
            objectId: id,
            displayName: "Group",
            complete: true,
            verifiedAt: now - 1,
            expiresAt: now + 1000,
          };
        },
      },
      clock: () => now,
      contentCompatibility: createContentCompatibility({
        loadEngine: () => engine,
      }),
      catalogCompatibility: createCatalogCompatibility({
        loadEngine: () => engine,
      }),
    };
    const contentServices = createContentServices(settings),
      imports = createImportServices({
        ...settings,
        loadEngine: () => engine,
        contentServices,
        folderServices: createFolderServices(settings),
      });

    // The document IDs of the export: none of them exists on this server.
    const DIAGRAM = randomUUID(),
      NOTES = randomUUID(),
      REVENUE = randomUUID(),
      BOARD = randomUUID(),
      LOST = randomUUID(),
      LIBRARY = randomUUID(),
      ELSEWHERE = randomUUID();
    const chart = `${CHART_STARTERS["chart-only"].trimEnd()}\n`;
    const files = {
      "diagrams/System.yaml": [
        'diagram: "1"\ntitle: System\nnodes:\n  - id: a\nedges: []\n',
        { documentId: DIAGRAM, title: "System" },
      ],
      "documents/Notes.md": [
        `# Notes\n\n::diagram{ref=ws/${DIAGRAM}}\n\n::chart-asset{ref=ws/${REVENUE}}\n`,
        { documentId: NOTES, title: "Notes" },
      ],
      "charts/Revenue.yaml": [
        chart,
        { documentId: REVENUE, parentDocumentId: NOTES, title: "Revenue" },
      ],
      "whiteboards/Plan.yaml": [
        `title: Plan\nwhiteboard: 1\nobjects:\n  - { id: p1, type: placement, asset: ${DIAGRAM}, resolution: live, box: { x: 0, y: 0, w: 300, h: 200 } }\n`,
        { documentId: BOARD, title: "Plan" },
      ],
      "charts/Lost.yaml": [
        chart,
        { documentId: LOST, parentDocumentId: ELSEWHERE, title: "Lost" },
      ],
      "charts/Library.yaml": [chart, { documentId: LIBRARY, title: "Library" }],
    };
    const items = () =>
      Object.entries(files).map(([path, [text, exported]]) => ({
        path,
        bytes: bytes(text),
        exported: { parentDocumentId: null, ...exported },
      }));
    const run = (extra = {}) => ({
      actor: operator,
      folderId: target.id,
      items: items(),
      gitCommit: "c".repeat(40),
      requestId: randomUUID(),
      ...extra,
    });
    const counts = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*) FROM documents)::int AS documents,(SELECT count(*) FROM revisions)::int AS revisions,(SELECT count(*) FROM audit)::int AS audit",
        )
      ).rows[0];

    const start = await counts();
    const preview = await imports.preview(run());
    assert.deepEqual(await counts(), start);
    const planned = Object.fromEntries(
      preview.items.map((i) => [i.sourcePath, i]),
    );
    for (const path of [
      "diagrams/System.yaml",
      "documents/Notes.md",
      "charts/Revenue.yaml",
      "whiteboards/Plan.yaml",
      "charts/Library.yaml",
    ]) {
      assert.equal(
        planned[path].action,
        "create",
        JSON.stringify(planned[path]),
      );
      assert.equal(
        planned[path].disposition,
        "shared",
        JSON.stringify(planned[path]),
      );
    }
    assert.equal(planned["charts/Revenue.yaml"].kind, "chart");
    assert.equal(planned["whiteboards/Plan.yaml"].kind, "whiteboard");
    assert.equal(
      planned["charts/Revenue.yaml"].belongsTo,
      "documents/Notes.md",
    );
    assert.deepEqual(planned["documents/Notes.md"].linkedFiles.sort(), [
      "charts/Revenue.yaml",
      "diagrams/System.yaml",
    ]);
    assert.deepEqual(planned["whiteboards/Plan.yaml"].linkedFiles, [
      "diagrams/System.yaml",
    ]);
    assert.equal(planned["charts/Lost.yaml"].action, "rejected");
    assert.equal(planned["charts/Lost.yaml"].reason, "parent-missing");

    const applied = await imports.apply(
      run({ expectedPlanDigest: preview.planDigest }),
    );
    const created = Object.fromEntries(
      applied.items
        .filter((i) => i.result === "created")
        .map((i) => [i.sourcePath, i.documentId]),
    );
    assert.equal(Object.keys(created).length, 5, JSON.stringify(applied.items));
    // New IDs, never the export's.
    for (const id of Object.values(created))
      assert.equal(
        [DIAGRAM, NOTES, REVENUE, BOARD, LIBRARY].includes(id),
        false,
      );
    const head = async (id) =>
      (
        await client.query(
          "SELECT d.kind,d.visibility,d.parent_document_id,d.folder_id,r.valid,r.source_bytes,r.id AS revision FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
          [id],
        )
      ).rows[0];
    const notes = await head(created["documents/Notes.md"]);
    assert.equal(notes.valid, true);
    // DG-408: an imported Markdown document is stored with its heading's id.
    assert.match(
      notes.source_bytes.toString("utf8"),
      new RegExp(
        `^# Notes \\{#s-[a-z0-9]+\\}\\n\\n::diagram\\{ref=ws/${created["diagrams/System.yaml"]}\\}\\n\\n::chart-asset\\{ref=ws/${created["charts/Revenue.yaml"]}\\}\\n$`,
      ),
    );
    const revenue = await head(created["charts/Revenue.yaml"]);
    assert.equal(revenue.kind, "chart");
    assert.equal(revenue.parent_document_id, created["documents/Notes.md"]);
    assert.equal(revenue.folder_id, target.id);
    assert.equal(revenue.visibility, "shared");
    assert.equal(
      (await head(created["charts/Library.yaml"])).parent_document_id,
      null,
    );
    // The document pins the copies, not the export's IDs.
    const pins = (
      await client.query(
        "SELECT document_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY document_id",
        [notes.revision],
      )
    ).rows.map((r) => r.document_id);
    assert.deepEqual(
      pins,
      [created["diagrams/System.yaml"], created["charts/Revenue.yaml"]].sort(),
    );
    const board = await head(created["whiteboards/Plan.yaml"]);
    assert.equal(board.valid, true);
    assert.ok(
      board.source_bytes
        .toString("utf8")
        .includes(`asset: ${created["diagrams/System.yaml"]}`),
    );
    assert.deepEqual(
      (
        await client.query(
          "SELECT target_document_id AS target FROM reference_edges WHERE source_document_id=$1",
          [created["whiteboards/Plan.yaml"]],
        )
      ).rows,
      [{ target: created["diagrams/System.yaml"] }],
    );
    // One creation audit and one receipt for each written file.
    for (const id of Object.values(created))
      assert.deepEqual(
        (
          await client.query(
            "SELECT action FROM audit WHERE resource_id=$1 ORDER BY action",
            [id],
          )
        ).rows.map((r) => r.action),
        ["document.create", "import.receipt"],
      );

    // Run again: every file maps to its copy, nothing is written.
    const after = await counts();
    const again = await imports.apply(run());
    assert.deepEqual(await counts(), after);
    assert.deepEqual(
      again.items.map((i) => [i.sourcePath, i.action]),
      Object.keys(files).map((path) => [
        path,
        path === "charts/Lost.yaml" ? "rejected" : "skip-identical",
      ]),
    );

    // DG-610: a document off brand and the chart it owns are written together (one unit): the
    // document has one document.brand-off row, the files on brand have none.
    const PICTURE = randomUUID(),
      PAPER = randomUUID(),
      FIGURES = randomUUID();
    const pair = {
      "diagrams/Picture.yaml": [
        'diagram: "1"\ntitle: Picture\nnodes:\n  - id: a\nedges: []\n',
        { documentId: PICTURE, title: "Picture" },
      ],
      "documents/Paper.md": [
        `---\nbrand: off\n---\n\n# Paper\n\n::diagram{ref=ws/${PICTURE}}\n\n::chart-asset{ref=ws/${FIGURES}}\n`,
        { documentId: PAPER, title: "Paper" },
      ],
      "charts/Figures.yaml": [
        chart,
        { documentId: FIGURES, parentDocumentId: PAPER, title: "Figures" },
      ],
    };
    const branded = await imports.apply(
      run({
        items: Object.entries(pair).map(([path, [text, exported]]) => ({
          path,
          bytes: bytes(text),
          exported: { parentDocumentId: null, ...exported },
        })),
      }),
    );
    const byPath = Object.fromEntries(
      branded.items.map((i) => [i.sourcePath, i]),
    );
    for (const path of Object.keys(pair))
      assert.equal(
        byPath[path].result,
        "created",
        JSON.stringify(byPath[path]),
      );
    const brandRows = (
      await client.query(
        "SELECT a.resource_id,a.details,d.head_revision_id AS head FROM audit a JOIN documents d ON d.id=a.resource_id WHERE a.action='document.brand-off'",
      )
    ).rows;
    assert.deepEqual(
      brandRows.map((r) => r.resource_id),
      [byPath["documents/Paper.md"].documentId],
    );
    assert.deepEqual(brandRows[0].details, { revisionId: brandRows[0].head });
  } finally {
    await store?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
