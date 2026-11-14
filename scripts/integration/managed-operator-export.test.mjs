import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import {
  createOperatorExportServices,
  OPERATOR_EXPORT_LIMITS,
  OPERATOR_EXPORT_MANIFEST_NAME,
} from "../../server/managed/operator-export-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { checkOutputDirectory, writeExportFiles } from "../export-managed.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const code = (c) => (e) => e.code === c;
const bytes = (text) => new Uint8Array(Buffer.from(text, "utf8"));
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;

test("operator export of current revisions against actual PostgreSQL", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_export_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, temp, out;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    // No new migration: receipts are immutable audit rows in schema 6.
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      FRESH_MIGRATION,
    );
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await mkdtemp(join(tmpdir(), "atlas-export-"));
    await buildManagedEngine({ outDir: temp });
    const engine = await import(
      pathToFileURL(join(temp, "content-engine.mjs")).href
    );
    const settings = {
      store,
      tenantId,
      clock: () => now,
      contentCompatibility: createContentCompatibility({
        loadEngine: () => engine,
      }),
      catalogCompatibility: createCatalogCompatibility({
        loadEngine: () => engine,
      }),
    };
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
      reader = await actor("Reader"),
      stranger = await actor("Stranger"),
      carol = await actor("Carol");
    const folder = (name, people, extra = {}) =>
      store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name,
            ownerIds: [alice.id],
            accessMode: "restricted",
            audit: { actorId: alice.id, action: "fixture", requestId: "f" },
            ...extra,
          });
          for (const [a, role] of people)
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
    const root = await folder("Export root", [
        [alice, "folder-owner"],
        [bob, "contributor"],
        [reader, "reader"],
      ]),
      // Every folder owner needs an explicit folder-owner grant.
      team = await folder("Team/A", [[alice, "folder-owner"]], {
        parentId: root.id,
        accessMode: "inherited",
      }),
      hidden = await folder(
        "Hidden boundary",
        [
          [alice, "folder-owner"],
          [carol, "contributor"],
        ],
        {
          parentId: root.id,
        },
      );

    const imports = createImportServices(settings),
      content = createContentServices(settings),
      exports = createOperatorExportServices(settings);
    const exact =
      '﻿# Exact export\r\ndiagram: "1"\r\ntitle: Same\r\nnodes:\r\n  - id: root # trailing  \r\nedges: []\r\n';
    const twin =
      'diagram: "1"\ntitle: Same\nnodes:\n  - id: other\nedges: []\n';
    const component =
      'diagram: "1"\ntitle: Reusable part\nnodes:\n  - id: inner\nedges: []\n';
    const malformed = 'diagram: "1"\nnodes: [\n  - id: broken\u0000\n';
    const importInto = async (who, folderId, items) => {
      const request = {
        actor: who,
        folderId,
        items,
        requestId: randomUUID(),
      };
      const plan = await imports.preview(request);
      const applied = await imports.apply({
        ...request,
        requestId: randomUUID(),
        expectedPlanDigest: plan.planDigest,
      });
      for (const i of applied.items) assert.equal(i.result, "created");
      return Object.fromEntries(applied.items.map((i) => [i.sourcePath, i]));
    };
    const a = await importInto(alice, root.id, [
      { path: "one/same.yaml", bytes: bytes(exact) },
      { path: "two/same.yaml", bytes: bytes(twin) },
      { path: "components/part.yaml", bytes: bytes(component) },
      { path: "drafts/alice.yaml", bytes: bytes(malformed) },
    ]);
    const b = await importInto(bob, root.id, [
      { path: "drafts/bob.yaml", bytes: bytes(malformed) },
    ]);
    const t = await importInto(bob, team.id, [
      { path: "components/team.yaml", bytes: bytes(component) },
    ]);
    const h = await importInto(alice, hidden.id, [
      { path: "secret.yaml", bytes: bytes(twin) },
    ]);
    // A newer saved head is what gets exported, not the imported revision.
    const savedYaml = `${exact}# saved after import\r\n`;
    const head = await store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({
        tenantId,
        id: a["two/same.yaml"].documentId,
      }),
    );
    const saved = await content.save({
      actor: alice,
      documentId: head.id,
      input: {
        expectedRevisionId: head.headRevisionId,
        yaml: savedYaml,
        schemaVersion: "1",
        summary: "Saved",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: head.id,
        version: head.version,
      }),
      requestId: randomUUID(),
    });
    assert.notEqual(saved.value.id, a["two/same.yaml"].revisionId);

    const counts = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*) FROM documents)::int AS documents,(SELECT count(*) FROM revisions)::int AS revisions,(SELECT count(*) FROM audit)::int AS audit,(SELECT count(*) FROM event_outbox)::int AS events,(SELECT count(*) FROM publications)::int AS publications,(SELECT count(*) FROM folder_grants)::int AS grants,(SELECT epoch FROM policy_state) AS epoch",
        )
      ).rows[0];
    const ask = (who, extra = {}) => ({
      actor: who,
      requestId: randomUUID(),
      ...extra,
    });
    const ids = (report) => report.items.map((i) => i.documentId).sort();

    // Preview writes nothing and returns no YAML.
    const start = await counts();
    const alicePlan = await exports.preview(ask(alice));
    assert.deepEqual(await counts(), start);
    assert.equal(alicePlan.mode, "preview");
    assert.equal(alicePlan.scope.privateDraftsOfOthers, "never");
    assert.equal(alicePlan.scope.history, "not-exported");
    assert.equal(JSON.stringify(alicePlan).includes("Exact export"), false);
    assert.deepEqual(
      ids(alicePlan),
      [
        a["one/same.yaml"].documentId,
        a["two/same.yaml"].documentId,
        a["components/part.yaml"].documentId,
        a["drafts/alice.yaml"].documentId,
        t["components/team.yaml"].documentId,
        h["secret.yaml"].documentId,
      ].sort(),
    );
    // Bob's private draft is never exported, even to the folder owner.
    assert.equal(
      ids(alicePlan).includes(b["drafts/bob.yaml"].documentId),
      false,
    );
    const byDoc = Object.fromEntries(
      alicePlan.items.map((i) => [i.documentId, i]),
    );
    const one = byDoc[a["one/same.yaml"].documentId],
      two = byDoc[a["two/same.yaml"].documentId];
    assert.equal(one.revisionId, a["one/same.yaml"].revisionId);
    assert.equal(two.revisionId, saved.value.id);
    assert.equal(two.contentHash, sha(Buffer.from(savedYaml)));
    // Title collisions inside one folder are suffixed and reported.
    assert.deepEqual(
      [one.path, two.path].sort(),
      [
        "diagrams/Export root/Same.yaml",
        `diagrams/Export root/Same-${[one, two].sort((x, y) => (x.documentId < y.documentId ? -1 : 1))[1].documentId.slice(0, 8)}.yaml`,
      ].sort(),
    );
    assert.equal(
      byDoc[a["components/part.yaml"].documentId].path,
      "components/Export root/Reusable part.yaml",
    );
    assert.equal(
      byDoc[t["components/team.yaml"].documentId].path,
      "components/Export root/Team-A/Reusable part.yaml",
    );
    assert.deepEqual(
      byDoc[t["components/team.yaml"].documentId].pathAdjustments,
      ["folder-name"],
    );
    assert.equal(
      byDoc[a["drafts/alice.yaml"].documentId].visibility,
      "private",
    );

    // Bob: shared documents he contributes to and his own draft, nothing behind
    // the restricted boundary and nobody else's private draft.
    const bobPlan = await exports.preview(ask(bob));
    assert.deepEqual(
      ids(bobPlan),
      [
        a["one/same.yaml"].documentId,
        a["two/same.yaml"].documentId,
        a["components/part.yaml"].documentId,
        b["drafts/bob.yaml"].documentId,
        t["components/team.yaml"].documentId,
      ].sort(),
    );
    assert.equal(JSON.stringify(bobPlan).includes(hidden.id), false);
    assert.equal(JSON.stringify(bobPlan).includes("Hidden boundary"), false);
    // A reader has no authoring view; a stranger sees nothing and cannot scope.
    assert.deepEqual((await exports.preview(ask(reader))).items, []);
    assert.deepEqual((await exports.preview(ask(stranger))).items, []);
    await assert.rejects(
      exports.preview(ask(stranger, { folderId: root.id })),
      code("not-found"),
    );
    await assert.rejects(
      exports.preview(ask(bob, { folderId: hidden.id })),
      code("not-found"),
    );
    // Folder scope includes the subtree only.
    assert.deepEqual(
      ids(await exports.preview(ask(alice, { folderId: team.id }))),
      [t["components/team.yaml"].documentId],
    );
    const hiddenScope = await exports.preview(
      ask(alice, { folderId: hidden.id }),
    );
    assert.deepEqual(ids(hiddenScope), [h["secret.yaml"].documentId]);
    assert.deepEqual(
      byDoc[h["secret.yaml"].documentId].folderPath.map((f) => f.name),
      ["Export root", "Hidden boundary"],
    );
    // An actor granted only inside the boundary sees the chain stop there:
    // no name or ID of the unreadable parent is disclosed.
    const carolPlan = await exports.preview(ask(carol));
    assert.deepEqual(ids(carolPlan), [h["secret.yaml"].documentId]);
    assert.deepEqual(
      carolPlan.items[0].folderPath.map((f) => f.name),
      ["Hidden boundary"],
    );
    assert.equal(carolPlan.items[0].path, "diagrams/Hidden boundary/Same.yaml");
    assert.equal(JSON.stringify(carolPlan).includes(root.id), false);
    assert.equal(JSON.stringify(carolPlan).includes("Export root"), false);
    assert.deepEqual(await counts(), start);

    // Apply refuses a missing, malformed or different digest without writing.
    await assert.rejects(exports.apply(ask(alice)), code("invalid-input"));
    await assert.rejects(
      exports.apply(
        ask(alice, { expectedPlanDigest: `sha256:${"0".repeat(64)}` }),
      ),
      code("precondition-failed"),
    );
    // Another actor's digest is not this actor's plan.
    await assert.rejects(
      exports.apply(ask(bob, { expectedPlanDigest: alicePlan.planDigest })),
      code("precondition-failed"),
    );
    assert.deepEqual(await counts(), start);

    // A head that moves after planning but before the receipt is refused, with no receipt.
    let beforeTransaction = null;
    const hooked = createOperatorExportServices({
      ...settings,
      store: {
        read: (fn, options) => store.read(fn, options),
        async transaction(fn, options) {
          await beforeTransaction?.();
          return store.transaction(fn, options);
        },
      },
    });
    const teamDoc = await store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({
        tenantId,
        id: t["components/team.yaml"].documentId,
      }),
    );
    beforeTransaction = async () => {
      beforeTransaction = null;
      await content.save({
        actor: bob,
        documentId: teamDoc.id,
        input: {
          expectedRevisionId: teamDoc.headRevisionId,
          yaml: `${component}# moved\n`,
          schemaVersion: "1",
          summary: "Race",
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: teamDoc.id,
          version: teamDoc.version,
        }),
        requestId: randomUUID(),
      });
    };
    const racedStart = await counts();
    await assert.rejects(
      hooked.apply(ask(alice, { expectedPlanDigest: alicePlan.planDigest })),
      code("precondition-failed"),
    );
    const afterRace = await counts();
    // Only the racing save wrote (one revision, its audit and event); no export receipt.
    assert.equal(afterRace.revisions, racedStart.revisions + 1);
    assert.equal(
      (
        await client.query(
          "SELECT count(*)::int AS n FROM audit WHERE action LIKE 'operator-export.%'",
        )
      ).rows[0].n,
      0,
    );
    // The reviewed plan is now stale as well.
    await assert.rejects(
      exports.apply(ask(alice, { expectedPlanDigest: alicePlan.planDigest })),
      code("precondition-failed"),
    );

    // Revoking access after preview refuses the reviewed plan: no egress.
    const bobFresh = await exports.preview(ask(bob));
    await client.query(
      "UPDATE folder_grants SET role='reader' WHERE folder_id=$1 AND object_id=$2",
      [root.id, bob.objectId],
    );
    await assert.rejects(
      exports.apply(ask(bob, { expectedPlanDigest: bobFresh.planDigest })),
      code("precondition-failed"),
    );
    await client.query(
      "UPDATE folder_grants SET role='contributor' WHERE folder_id=$1 AND object_id=$2",
      [root.id, bob.objectId],
    );

    // The whole plan and the receipt are pinned to one policy epoch. Policy
    // changes go through policy-mutation transactions, which advance it.
    const exportReceipts = async () =>
      (
        await client.query(
          "SELECT count(*)::int AS n FROM audit WHERE action LIKE 'operator-export.%'",
        )
      ).rows[0].n;
    const setRole = (who, role) =>
      store.transaction(
        (tx) =>
          tx.query(
            "UPDATE folder_grants SET role=$3 WHERE folder_id=$1 AND object_id=$2",
            [root.id, who.objectId, role],
          ),
        { policyMutation: true },
      );
    const moveDocument = (id, folderId) =>
      store.transaction(
        async (tx) => {
          const d = await tx.documents.get(id);
          await tx.documents.move({
            id,
            expectedVersion: d.version,
            folderId,
            audit: { actorId: alice.id, action: "fixture", requestId: "m" },
          });
        },
        { policyMutation: true },
      );
    let reads = 0,
      beforeRead = null;
    const pinned = createOperatorExportServices({
      ...settings,
      store: {
        async read(fn, options) {
          await beforeRead?.(++reads);
          return store.read(fn, options);
        },
        async transaction(fn, options) {
          await beforeTransaction?.();
          return store.transaction(fn, options);
        },
      },
    });
    const epoch = async () =>
      (await client.query("SELECT epoch FROM policy_state")).rows[0].epoch;
    // A grant revoked while the plan is being computed refuses the plan, so a
    // plan never mixes documents authorized under two policy states.
    const bobScoped = await exports.preview(ask(bob, { folderId: root.id }));
    const epochBefore = await epoch();
    for (const call of [
      () => pinned.preview(ask(bob, { folderId: root.id })),
      () =>
        pinned.apply(
          ask(bob, {
            folderId: root.id,
            expectedPlanDigest: bobScoped.planDigest,
          }),
        ),
    ]) {
      reads = 0;
      beforeRead = async (n) => {
        if (n !== 3) return;
        await setRole(bob, "reader");
        await setRole(bob, "contributor");
      };
      await assert.rejects(call(), code("precondition-failed"));
      assert.ok(reads >= 3, "the scoped plan used several transactions");
    }
    beforeRead = null;
    assert.notEqual(await epoch(), epochBefore);
    assert.equal(await exportReceipts(), 0);
    // A grant revoked after planning but before the receipt commit is refused,
    // even though the plan digest and every planned head still match.
    const bobNow = await exports.preview(ask(bob));
    beforeTransaction = async () => {
      beforeTransaction = null;
      await setRole(bob, "reader");
    };
    await assert.rejects(
      pinned.apply(ask(bob, { expectedPlanDigest: bobNow.planDigest })),
      code("precondition-failed"),
    );
    assert.equal(beforeTransaction, null, "the hook ran before the receipt");
    assert.equal(await exportReceipts(), 0);
    await setRole(bob, "contributor");
    // A document moved during a scoped plan cannot be listed twice or missed:
    // the move advances the epoch and the plan is refused.
    const moving = t["components/team.yaml"].documentId;
    reads = 0;
    beforeRead = async (n) => {
      if (n === 3) await moveDocument(moving, root.id);
    };
    await assert.rejects(
      pinned.preview(ask(alice, { folderId: root.id })),
      code("precondition-failed"),
    );
    beforeRead = null;
    await moveDocument(moving, team.id);
    assert.equal(await exportReceipts(), 0);
    // Without policy changes the pinned service plans normally.
    assert.deepEqual(
      ids(await pinned.preview(ask(bob, { folderId: root.id }))),
      ids(bobScoped),
    );

    // A reviewed, current plan applies: receipts first, then exact bytes.
    const plan = await exports.preview(ask(alice));
    const beforeApply = await counts();
    const requestId = randomUUID();
    const result = await exports.apply({
      actor: alice,
      requestId,
      expectedPlanDigest: plan.planDigest,
    });
    const afterApply = await counts();
    assert.deepEqual(
      { ...afterApply, audit: beforeApply.audit },
      beforeApply,
      "only audit rows are written",
    );
    assert.equal(afterApply.audit, beforeApply.audit + plan.items.length + 1);
    assert.equal(result.report.planDigest, plan.planDigest);
    assert.equal(result.manifest.exportId, result.report.exportId);
    assert.equal(result.manifest.actor.id, alice.id);
    assert.equal(result.manifest.exportedAt, new Date(now).toISOString());
    assert.equal(result.files.length, plan.items.length);
    for (const file of result.files) {
      const entry = result.manifest.items.find((i) => i.path === file.path),
        stored = (
          await client.query(
            "SELECT r.source_bytes, r.content_hash FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
            [entry.documentId],
          )
        ).rows[0];
      assert.ok(Buffer.from(file.bytes).equals(stored.source_bytes), file.path);
      assert.equal(entry.contentHash, stored.content_hash);
      assert.equal(
        entry.revisionId,
        plan.items.find((i) => i.path === file.path).revisionId,
      );
    }
    const receipts = (
      await client.query(
        "SELECT action, actor_id, resource_id, resource_version, request_id, details FROM audit WHERE action LIKE 'operator-export.%' ORDER BY created_at, id",
      )
    ).rows;
    const run = receipts.filter((r) => r.action === "operator-export.run");
    assert.equal(run.length, 1);
    assert.equal(run[0].resource_id, result.report.exportId);
    assert.equal(run[0].actor_id, alice.id);
    assert.equal(run[0].request_id, requestId);
    assert.equal(run[0].details.planDigest, plan.planDigest);
    assert.equal(run[0].details.documentCount, plan.items.length);
    const documentReceipts = receipts.filter(
      (r) => r.action === "operator-export.document",
    );
    assert.deepEqual(
      documentReceipts.map((r) => r.resource_id).sort(),
      ids(plan),
    );
    for (const r of documentReceipts) {
      assert.equal(r.details.exportId, result.report.exportId);
      assert.equal(r.resource_version, null);
    }
    assert.equal(JSON.stringify(receipts).includes("Exact export"), false);
    // Receipts are immutable like every audit row.
    await assert.rejects(
      client.query(
        "UPDATE audit SET details='{}' WHERE action='operator-export.run'",
      ),
    );

    // The CLI writer produces byte-identical files and the manifest last.
    out = await mkdtemp(join(tmpdir(), "atlas-export-out-"));
    const target = await checkOutputDirectory(join(out, "export"));
    await writeExportFiles(target, result);
    const manifest = JSON.parse(
      await readFile(
        join(out, "export", OPERATOR_EXPORT_MANIFEST_NAME),
        "utf8",
      ),
    );
    assert.equal(manifest.planDigest, plan.planDigest);
    for (const entry of manifest.items)
      assert.equal(
        sha(await readFile(join(out, "export", ...entry.path.split("/")))),
        entry.contentHash,
      );
    // Round trip: the exported tree imports back as the same exact bytes.
    const files = [];
    const walk = async (dir) => {
      for (const e of await readdir(dir, { withFileTypes: true }))
        if (e.isDirectory()) await walk(join(dir, e.name));
        else if (e.name.endsWith(".yaml"))
          files.push({
            path: relative(join(out, "export"), join(dir, e.name))
              .split(sep)
              .join("/"),
            bytes: new Uint8Array(await readFile(join(dir, e.name))),
          });
    };
    await walk(join(out, "export"));
    assert.equal(files.length, manifest.items.length);
    const restored = await folder("Restored", [[alice, "folder-owner"]]);
    const back = await importInto(alice, restored.id, files);
    for (const entry of manifest.items) {
      const created = back[entry.path];
      const hash = (
        await client.query("SELECT content_hash FROM revisions WHERE id=$1", [
          created.revisionId,
        ])
      ).rows[0].content_hash;
      assert.equal(hash, entry.contentHash, entry.path);
      assert.equal(created.kind, entry.kind, entry.path);
    }

    // History export robustness (DG-74). A document with more than 1,000
    // revisions exports completely: its history is paged, never refused.
    const longFolder = await folder("Long history", [[alice, "folder-owner"]]);
    const version = (n, title) => ({
      provenance: {
        source: "git",
        commit: n.toString(16).padStart(40, "c"),
        authorName: "Author",
        authorEmail: "author@example.com",
        authoredAt: "2026-01-01T10:00:00Z",
        committedAt: "2026-01-01T10:00:00Z",
        originalPath: `${title}.yaml`,
      },
      bytes: bytes(
        `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: v${n}\nedges: []\n`,
      ),
    });
    const historyItem = (title, from, count) => ({
      path: `${title}.yaml`,
      bytes: bytes(
        `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: now\nedges: []\n`,
      ),
      history: {
        source: "git",
        status: "read",
        versions: Array.from({ length: count }, (_, n) =>
          version(from + n, title),
        ),
      },
    });
    const longImport = {
      actor: alice,
      folderId: longFolder.id,
      includeHistory: true,
      items: [historyItem("long", 1, 1000), historyItem("short", 2001, 30)],
      requestId: randomUUID(),
    };
    const longApplied = await imports.apply({
      ...longImport,
      expectedPlanDigest: (await imports.preview(longImport)).planDigest,
    });
    const storedHistory = async (sourcePath) =>
      (
        await client.query(
          "SELECT id, content_hash, source_bytes FROM revisions WHERE document_id=$1 ORDER BY created_at, id",
          [
            longApplied.items.find((i) => i.sourcePath === sourcePath)
              .documentId,
          ],
        )
      ).rows;
    const longStored = await storedHistory("long.yaml"),
      shortStored = await storedHistory("short.yaml");
    assert.equal(longStored.length, 1001, "1,000 versions plus the file");
    const askHistory = (extra = {}) =>
      ask(alice, { folderId: longFolder.id, includeHistory: true, ...extra });
    const historyPlan = await exports.preview(askHistory());
    assert.equal(historyPlan.items.length, 2);
    for (const [title, rows] of [
      ["long", longStored],
      ["short", shortStored],
    ]) {
      const item = historyPlan.items.find((i) => i.title === title);
      assert.deepEqual(
        item.revisions.map((r) => [r.revisionId, r.contentHash]),
        rows.map((r) => [r.id, r.content_hash]),
        `${title}: every revision, oldest first`,
      );
      assert.equal(item.revisions.at(-1).revisionId, item.revisionId);
    }
    assert.equal(
      historyPlan.summary.revisions,
      longStored.length + shortStored.length,
    );
    const historyReceipts = await exportReceipts();
    const historyResult = await exports.apply(
      askHistory({ expectedPlanDigest: historyPlan.planDigest }),
    );
    assert.equal(
      historyResult.manifest.revisionCount,
      longStored.length + shortStored.length,
    );
    const historyFiles = new Map(
      historyResult.files.map((f) => [f.path, f.bytes]),
    );
    for (const item of historyResult.manifest.items)
      for (const r of item.revisions) {
        const row = [...longStored, ...shortStored].find(
          (s) => s.id === r.revisionId,
        );
        assert.ok(
          Buffer.from(historyFiles.get(r.path)).equals(row.source_bytes),
          r.path,
        );
      }
    assert.equal(await exportReceipts(), historyReceipts + 3);

    // Planning holds the shared policy lock only briefly: every read
    // transaction reads at most one page of one document's history, so a
    // policy change made while a history page is being read waits for that
    // page only, commits, and the plan is refused instead of either of them
    // timing out.
    const transactions = [];
    let policyChange = null,
      armed = false;
    const paged = createOperatorExportServices({
      ...settings,
      store: {
        // The next planning transaction starts only once the policy change
        // has committed (or failed), so the plan must see the new epoch.
        read: async (fn, options) => {
          if (policyChange) await policyChange;
          return store.read(async (tx) => {
            const seen = { pages: 0, ids: 0 };
            transactions.push(seen);
            const budgeted = tx.readModels.withMetadataBudget;
            tx.readModels.withMetadataBudget = (...a) => {
              const reads = budgeted.apply(tx.readModels, a),
                scan = reads.revisions.scanHistoryIds;
              reads.revisions.scanHistoryIds = async (v) => {
                const page = await scan.call(reads.revisions, v);
                seen.pages += 1;
                seen.ids += page.ids.length;
                if (armed && v.position !== null && !policyChange)
                  policyChange = setRole(bob, "reader");
                return page;
              };
              return reads;
            };
            return fn(tx);
          }, options);
        },
        transaction: (fn, options) => store.transaction(fn, options),
      },
    });
    assert.equal(
      (await paged.preview(askHistory())).planDigest,
      historyPlan.planDigest,
    );
    const historyPages = transactions.filter((t) => t.pages > 0);
    assert.ok(
      historyPages.length >=
        Math.ceil(
          longStored.length / OPERATOR_EXPORT_LIMITS.revisionsPerTransaction,
        ),
      "history is read in many short transactions",
    );
    assert.deepEqual(
      transactions.filter(
        (t) =>
          t.pages > 1 || t.ids > OPERATOR_EXPORT_LIMITS.revisionsPerTransaction,
      ),
      [],
      "no transaction reads more than one history page",
    );
    armed = true;
    const epochBeforeChange = await epoch();
    await assert.rejects(
      paged.preview(askHistory()),
      code("precondition-failed"),
    );
    armed = false;
    assert.ok(policyChange, "the policy changed during planning");
    await policyChange;
    assert.notEqual(await epoch(), epochBeforeChange);
    await setRole(bob, "contributor");

    // DG-270: preview and apply, with and without history, stop as a whole
    // after the overall time limit (15 minutes; an injected monotonic clock
    // and a shortened limit stand in for the wait here).
    assert.throws(
      () =>
        createOperatorExportServices({
          ...settings,
          timeLimitMs: OPERATOR_EXPORT_LIMITS.maxDurationMs + 1,
        }),
      code("invalid-input"),
    );
    for (const [label, request] of [
      ["current versions", (extra = {}) => ask(alice, extra)],
      ["with history", askHistory],
    ]) {
      const fresh = await exports.preview(request());
      assert.ok(fresh.items.length > 0, label);
      // Every planning transaction takes 400 ms on the injected clock, so a
      // one-second limit runs out at the fourth: the plan stops part way.
      let elapsed = 0,
        opened = 0;
      const slow = createOperatorExportServices({
        ...settings,
        timeLimitMs: 1000,
        monotonic: () => elapsed,
        store: {
          read: (fn, options) => {
            opened++;
            elapsed += 400;
            return store.read(fn, options);
          },
          transaction: (fn, options) => store.transaction(fn, options),
        },
      });
      const before = await counts(),
        receiptsBefore = await exportReceipts();
      await assert.rejects(slow.preview(request()), code("deadline-exceeded"));
      assert.equal(opened, 3, `${label}: planning stopped at the limit`);
      elapsed = 0;
      opened = 0;
      await assert.rejects(
        slow.apply(request({ expectedPlanDigest: fresh.planDigest })),
        code("deadline-exceeded"),
      );
      assert.equal(opened, 3, `${label}: apply stopped while planning`);
      assert.deepEqual(await counts(), before, `${label}: nothing written`);

      // Out of time inside the receipt transaction, after every receipt was
      // written: the transaction rolls back, so no receipt row remains, and
      // apply returns no byte.
      let late = false,
        receiptsWritten = 0;
      const lateReceipt = createOperatorExportServices({
        ...settings,
        timeLimitMs: 1000,
        monotonic: () => (late ? 1001 : 0),
        store: {
          read: (fn, options) => store.read(fn, options),
          transaction: (fn, options) =>
            store.transaction((tx) => {
              late = true;
              const receipts = tx.operatorExports;
              tx.operatorExports = {
                ...receipts,
                recordRun: (v) => (receiptsWritten++, receipts.recordRun(v)),
                recordDocument: (v) => (
                  receiptsWritten++,
                  receipts.recordDocument(v)
                ),
              };
              return fn(tx);
            }, options),
        },
      });
      let returned;
      await assert.rejects(
        (async () => {
          returned = await lateReceipt.apply(
            request({ expectedPlanDigest: fresh.planDigest }),
          );
        })(),
        code("deadline-exceeded"),
      );
      assert.equal(returned, undefined, `${label}: no bytes returned`);
      assert.equal(
        receiptsWritten,
        fresh.items.length + 1,
        `${label}: the receipts were written before the limit passed`,
      );
      assert.deepEqual(await counts(), before, `${label}: rolled back`);
      // The same plan within the limit still applies.
      const inTime = await exports.apply(
        request({ expectedPlanDigest: fresh.planDigest }),
      );
      assert.equal(inTime.files.length > 0, true, label);
      assert.equal(
        await exportReceipts(),
        receiptsBefore + fresh.items.length + 1,
        `${label}: within the limit the receipts are committed`,
      );
    }
  } finally {
    await store?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    if (out) await rm(out, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
