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
import { createImportServices } from "../../server/managed/import-services.mjs";
import { createOperatorExportServices } from "../../server/managed/operator-export-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  collectHistory,
  readBoundedFile,
  resolveImportPaths,
} from "../import-managed.mjs";
import { checkOutputDirectory, writeExportFiles } from "../export-managed.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const bytes = (text) => new Uint8Array(Buffer.from(text, "utf8"));
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const commitOf = (n) => n.toString(16).padStart(40, "c");
const gitVersion = (n, content) => ({
  provenance: {
    source: "git",
    commit: commitOf(n),
    authorName: `Author \u001b[1m${n}`,
    authorEmail: `a${n}@example.com`,
    authoredAt: `2026-01-0${n}T10:00:00Z`,
    committedAt: `2026-01-0${n}T10:00:00Z`,
    originalPath: n < 3 ? "old/name.yaml" : "examples/history.yaml",
  },
  ...(typeof content === "string" ? { bytes: bytes(content) } : content),
});
const doc = (title, extra = "") =>
  `diagram: "1"\r\ntitle: ${title}\r\nnodes:\r\n  - id: root${extra}\r\nedges: []\r\n`;
const invalid = 'diagram: "1"\nnodes: [\n  - id: broken\n';

async function openDatabase(admin, engine, label) {
  const db = `atlas_hist_${label}_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  await admin.query(`CREATE DATABASE ${db}`);
  const client = new pg.Client({ connectionString: connection.href });
  await client.connect();
  // No migration is added: history provenance lives in audit receipts.
  assert.deepEqual(
    await migrateManaged({ connectionString: connection.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({
    connectionString: connection.href,
    ssl: false,
  });
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  async function actor(name) {
    const s = await store.transaction((tx) =>
        tx.subjects.upsert({
          tenantId,
          objectId: randomUUID(),
          displayName: name,
        }),
      ),
      session = await store.transaction((tx) =>
        tx.sessions.create({
          subjectId: s.id,
          tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
          csrfHash: "b".repeat(64),
          absoluteExpiresAt: new Date(now + 3600000),
          idleExpiresAt: new Date(now + 3600000),
        }),
      );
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
  }
  const alice = await actor("Alice"),
    bob = await actor("Bob"),
    reader = await actor("Reader");
  const folder = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "History target",
        ownerIds: [alice.id],
        accessMode: "restricted",
        audit: { actorId: alice.id, action: "fixture", requestId: "f" },
      });
      for (const [a, role] of [
        [alice, "folder-owner"],
        [bob, "contributor"],
        [reader, "reader"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: a.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  const evidence = new Map(
    [alice, bob, reader].map((a) => [
      a.objectId,
      { ...a, sessionVersion: undefined, sessionId: undefined },
    ]),
  );
  const settings = {
    store,
    tenantId,
    clock: () => now,
    directory: {
      operationTimeoutMs: 1000,
      async inspect(id) {
        return evidence.get(id);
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
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const revisionBytes = async (documentId) =>
    (
      await client.query(
        "SELECT source_bytes FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
        [documentId],
      )
    ).rows.map((r) => Buffer.from(r.source_bytes));
  const counts = async () =>
    (
      await client.query(
        "SELECT (SELECT count(*) FROM documents)::int AS documents,(SELECT count(*) FROM revisions)::int AS revisions,(SELECT count(*) FROM audit)::int AS audit,(SELECT count(*) FROM publications)::int AS publications,(SELECT count(*) FROM folder_grants)::int AS grants",
      )
    ).rows[0];
  return {
    db,
    client,
    store,
    settings,
    tenantId,
    folder,
    alice,
    bob,
    reader,
    revisionBytes,
    counts,
  };
}

// Wraps the store so that the Nth tx.documents.append in apply throws.
function failingStore(store, failAt) {
  let appended = 0;
  const bind = (target, key) => {
    const value = target[key];
    return typeof value === "function" ? value.bind(target) : value;
  };
  return new Proxy(store, {
    get(target, key) {
      if (key !== "transaction") return bind(target, key);
      return (fn, options) =>
        target.transaction(
          (tx) =>
            fn(
              new Proxy(tx, {
                get(t, k) {
                  if (k !== "documents") return bind(t, k);
                  return new Proxy(t.documents, {
                    get(d, m) {
                      if (m !== "append") return bind(d, m);
                      return async (...args) => {
                        if (++appended === failAt)
                          throw new Error("injected failure");
                        return d.append(...args);
                      };
                    },
                  });
                },
              }),
            ),
          options,
        );
    },
  });
}

test("import and export --include-history against actual PostgreSQL", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  let temp, a, b;
  try {
    temp = await mkdtemp(join(tmpdir(), "atlas-history-"));
    await buildManagedEngine({ outDir: temp });
    const engine = await import(
      pathToFileURL(join(temp, "content-engine.mjs")).href
    );
    a = await openDatabase(admin, engine, "a");
    const imports = createImportServices(a.settings);
    const v1 = doc("One"),
      v4 = doc("Four", " # Ω"),
      current = doc("Five");
    const sharedItem = () => ({
      path: "examples/history.yaml",
      bytes: bytes(current),
      history: {
        source: "git",
        status: "read",
        versions: [
          gitVersion(1, v1),
          gitVersion(2, invalid),
          gitVersion(3, { bytes: new Uint8Array([0x74, 0xff, 0x0a]) }),
          gitVersion(4, v4),
          gitVersion(5, { unavailable: "too-large" }),
          gitVersion(6, v4),
        ],
      },
    });
    const run = (who, list, extra = {}) => ({
      actor: who,
      folderId: a.folder.id,
      items: list,
      includeHistory: true,
      requestId: randomUUID(),
      ...extra,
    });

    // Dry run lists every version with its digest and writes nothing.
    const start = await a.counts();
    const preview = await imports.preview(run(a.alice, [sharedItem()]));
    assert.deepEqual(await a.counts(), start);
    assert.equal(preview.scope.history, "imported");
    const [p] = preview.items;
    assert.equal(p.disposition, "shared");
    assert.deepEqual(
      p.history.versions.map((v) => [v.action, v.reason ?? null]),
      [
        ["import", null],
        ["skip", "invalid-for-shared-document"],
        ["skip", "not-utf8"],
        ["import", null],
        ["skip", "too-large"],
        ["skip", "unchanged"],
        ["import", null],
      ],
    );
    assert.equal(p.history.versions[0].contentHash, sha(bytes(v1)));
    assert.equal(p.history.importedVersions, 3);
    // A plan without history has a different digest: --expect-plan binds the choice.
    const plain = await imports.preview(
      run(a.alice, [{ path: "examples/history.yaml", bytes: bytes(current) }], {
        includeHistory: false,
      }),
    );
    assert.notEqual(plain.planDigest, preview.planDigest);

    // An injected failure on the second append rolls the whole chain back.
    const flaky = createImportServices({
      ...a.settings,
      store: failingStore(a.store, 2),
    });
    const failed = await flaky.apply({
      ...run(a.alice, [sharedItem()]),
      expectedPlanDigest: preview.planDigest,
    });
    assert.equal(failed.items[0].result, "failed");
    assert.deepEqual(await a.counts(), start);

    // Retry with the same reviewed digest: exactly one chain, no duplicates.
    const applied = await imports.apply({
      ...run(a.alice, [sharedItem()]),
      expectedPlanDigest: preview.planDigest,
    });
    const created = applied.items[0];
    assert.equal(created.result, "created");
    assert.equal(created.revisionCount, 3);
    const sharedId = created.documentId;
    // DG-212: every revision an import writes records the import kind.
    assert.deepEqual(
      (
        await a.client.query(
          "SELECT revision_kind FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
          [sharedId],
        )
      ).rows.map((r) => r.revision_kind),
      ["import", "import", "import"],
    );
    assert.deepEqual(
      (await a.revisionBytes(sharedId)).map((x) => x.toString("utf8")),
      [v1, v4, current],
    );
    const receipts = (
      await a.client.query(
        "SELECT details FROM audit WHERE action='import.revision' AND resource_id=$1 ORDER BY (details->>'chainIndex')::int",
        [sharedId],
      )
    ).rows.map((r) => r.details);
    assert.deepEqual(
      receipts.map((r) => [
        r.versionIndex,
        r.provenance.source,
        r.provenance.commit ?? null,
      ]),
      [
        [0, "git", commitOf(1)],
        [3, "git", commitOf(4)],
        [6, "working-tree", null],
      ],
    );
    assert.equal(receipts[0].provenance.authorName, "Author \\u001b[1m1");
    assert.equal(receipts[0].provenance.originalPath, "old/name.yaml");
    assert.ok(receipts.every((r) => r.provenanceStatus === "claimed"));
    // Nothing published, nothing granted.
    const after = await a.counts();
    assert.equal(after.publications, start.publications);
    assert.equal(after.grants, start.grants);

    // Re-applying the same plan is refused or a no-op; it never duplicates.
    const again = await imports.preview(run(a.alice, [sharedItem()]));
    assert.notEqual(again.items[0].action, "create");
    const revisionsBefore = (await a.counts()).revisions;
    await imports
      .apply({
        ...run(a.alice, [sharedItem()]),
        expectedPlanDigest: again.planDigest,
      })
      .catch(() => null);
    assert.equal((await a.counts()).revisions, revisionsBefore);

    // Bob's private draft, with history, invalid versions allowed in a draft.
    const draft = await imports.preview(
      run(a.bob, [
        {
          path: "drafts/bob.yaml",
          bytes: bytes(invalid),
          history: {
            source: "git",
            status: "read",
            versions: [
              gitVersion(1, doc("Bob one")),
              gitVersion(2, `${invalid}# 2\n`),
            ],
          },
        },
      ]),
    );
    assert.equal(draft.items[0].disposition, "private-draft");
    const bobApplied = await imports.apply({
      ...run(a.bob, [
        {
          path: "drafts/bob.yaml",
          bytes: bytes(invalid),
          history: {
            source: "git",
            status: "read",
            versions: [
              gitVersion(1, doc("Bob one")),
              gitVersion(2, `${invalid}# 2\n`),
            ],
          },
        },
      ]),
      expectedPlanDigest: draft.planDigest,
    });
    const bobDraft = bobApplied.items[0].documentId;
    assert.equal((await a.revisionBytes(bobDraft)).length, 3);

    // Export with history: Bob's private draft history never reaches Alice
    // (folder owner) or the reader; Bob sees his own draft and the shared one.
    const exportsA = createOperatorExportServices(a.settings);
    const ask = (who) => ({
      actor: who,
      requestId: randomUUID(),
      includeHistory: true,
    });
    const alicePlan = await exportsA.preview(ask(a.alice));
    assert.equal(alicePlan.scope.history, "exported");
    assert.deepEqual(
      alicePlan.items.map((i) => i.documentId),
      [sharedId],
    );
    assert.equal(
      alicePlan.items.some((i) =>
        i.revisions.some((r) => r.path.includes(bobDraft)),
      ),
      false,
    );
    assert.deepEqual((await exportsA.preview(ask(a.reader))).items, []);
    const bobPlan = await exportsA.preview(ask(a.bob));
    assert.deepEqual(
      bobPlan.items.map((i) => i.documentId).sort(),
      [sharedId, bobDraft].sort(),
    );
    // A plan without history keeps its version 1 digest and scope.
    const alicePlain = await exportsA.preview({
      actor: a.alice,
      requestId: randomUUID(),
    });
    assert.equal(alicePlain.scope.history, "not-exported");
    assert.notEqual(alicePlain.planDigest, alicePlan.planDigest);

    const exported = await exportsA.apply({
      ...ask(a.alice),
      expectedPlanDigest: alicePlan.planDigest,
    });
    assert.equal(exported.manifest.manifestVersion, 2);
    assert.equal(exported.manifest.revisionCount, 3);
    const runReceipt = (
      await a.client.query(
        "SELECT details FROM audit WHERE action='operator-export.run' AND resource_id=$1",
        [exported.report.exportId],
      )
    ).rows[0].details;
    assert.equal(runReceipt.history, "exported");
    assert.equal(runReceipt.revisionCount, 3);
    const { root: out } = await writeExportFiles(
      await checkOutputDirectory("export", temp),
      exported,
    );

    // Round trip: import the export into a fresh database.
    b = await openDatabase(admin, engine, "b");
    const importsB = createImportServices(b.settings);
    const currentPath = exported.manifest.items[0].path;
    const files = await resolveImportPaths(out, [currentPath], out);
    const items = [];
    for (const f of files)
      items.push({
        path: f.path,
        bytes: await readBoundedFile(f.absolute, f.display),
      });
    const histories = await collectHistory({
      root: out,
      files,
      items,
      runGit: () => {
        throw new Error("git must not run for an export manifest");
      },
      cwd: temp,
    });
    histories.forEach((h, i) => {
      items[i].history = h;
    });
    assert.equal(items[0].history.source, "atlas-export");
    const request = {
      actor: b.alice,
      folderId: b.folder.id,
      items,
      includeHistory: true,
      requestId: randomUUID(),
    };
    const roundPlan = await importsB.preview(request);
    const roundApplied = await importsB.apply({
      ...request,
      expectedPlanDigest: roundPlan.planDigest,
    });
    assert.equal(roundApplied.items[0].result, "created");
    const original = await a.revisionBytes(sharedId),
      copied = await b.revisionBytes(roundApplied.items[0].documentId);
    assert.equal(copied.length, original.length);
    for (const [i, x] of original.entries())
      assert.ok(copied[i].equals(x), `revision ${i} bytes`);
    const roundReceipts = (
      await b.client.query(
        "SELECT details FROM audit WHERE action='import.revision' AND resource_id=$1 ORDER BY (details->>'chainIndex')::int",
        [roundApplied.items[0].documentId],
      )
    ).rows.map((r) => r.details.provenance);
    assert.deepEqual(
      roundReceipts.map((p) => p.revisionId),
      exported.manifest.items[0].revisions.map((r) => r.revisionId),
    );

    // DG-610: a chain has one document.brand-off row, for its last version, and none when the
    // document ends on brand. A chain that fails on a version leaves nothing (the failure comes
    // before the brand row is written).
    const off = (text) => text.replace("title:", "brand: off\r\ntitle:");
    const chainOf = (path, texts) => ({
      path,
      bytes: bytes(texts.at(-1)),
      history: {
        source: "git",
        status: "read",
        versions: texts.slice(0, -1).map((text, i) => gitVersion(i + 1, text)),
      },
    });
    const brandRows = async () =>
      (
        await a.client.query(
          "SELECT a.resource_id,a.details,d.head_revision_id AS head FROM audit a JOIN documents d ON d.id=a.resource_id WHERE a.action='document.brand-off'",
        )
      ).rows;
    assert.deepEqual(await brandRows(), []);
    const chains = [
      chainOf("brand/ends-off.yaml", [
        doc("Brand one"),
        off(doc("Brand two")),
        off(doc("Brand three")),
      ]),
      chainOf("brand/starts-off.yaml", [
        off(doc("Brand four")),
        doc("Brand five"),
      ]),
    ];
    const beforeChains = await a.counts();
    const broken = await createImportServices({
      ...a.settings,
      store: failingStore(a.store, 2),
    }).apply(run(a.alice, [chains[0]]));
    assert.equal(broken.items[0].result, "failed");
    assert.deepEqual(await a.counts(), beforeChains);
    const chained = await imports.apply(run(a.alice, chains));
    assert.deepEqual(
      chained.items.map((i) => [i.result, i.revisionCount]),
      [
        ["created", 3],
        ["created", 2],
      ],
    );
    const [brandRow, ...more] = await brandRows();
    assert.deepEqual(more, []);
    assert.equal(brandRow.resource_id, chained.items[0].documentId);
    assert.deepEqual(brandRow.details, { revisionId: brandRow.head });
  } finally {
    for (const d of [a, b].filter(Boolean)) {
      await d.store.close();
      await d.client.end();
      await admin.query(`DROP DATABASE IF EXISTS ${d.db} WITH (FORCE)`);
    }
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.end();
  }
});
