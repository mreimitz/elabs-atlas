import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  NO_MIGRATION,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  createFactsLoader,
  createGroupAdministratorEvidence,
  FACTS_LIMITS,
} from "../../server/managed/facts.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import * as oidc from "openid-client";
import { createEntraDirectory } from "../../server/managed/directory.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { configInput } from "../tests/helpers/identity-harness.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const code = (c) => (e) => e.code === c;
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
test("B2 folder workflows on actual PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_b2_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, store2, temp;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  let tick = now;
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    temp = await mkdtemp(join(tmpdir(), "atlas-b2-"));
    const names = [
      "001-foundation.sql",
      "002-permanent-manifest-seals.sql",
      "003-catalog-manifests.sql",
      "004-workflow-read-models.sql",
    ];
    for (const name of names)
      await writeFile(
        join(temp, name),
        await readFile(
          new URL(`../../server/managed/migrations/${name}`, import.meta.url),
        ),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: connection.href,
        ssl: false,
        directory: temp,
      }),
      prefixMigration(names),
    );
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    store2 = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    async function actor(name) {
      const s = await store.transaction((tx) =>
        tx.subjects.upsert({
          tenantId,
          objectId: randomUUID(),
          displayName: name,
        }),
      );
      const session = await store.transaction((tx) =>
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
    const owner = await actor("Owner"),
      other = await actor("Other"),
      reader = await actor("Reader"),
      stranger = await actor("Stranger");
    const audit = (who = owner, action = "fixture") => ({
      actorId: who.id,
      action,
      requestId: randomUUID(),
    });
    const selection = (a) => ({ type: "user", tenantId, objectId: a.objectId });
    const grant = (a, role = "folder-owner") => ({
      principal: selection(a),
      role,
    });
    const evidence = new Map(
      [owner, other, reader, stranger].map((a) => [
        a.objectId,
        { ...a, sessionVersion: undefined, sessionId: undefined },
      ]),
    );
    let calls = 0,
      providerWait;
    // Directory answers for offboarded/guest subjects and provider outages.
    const refused = new Set(),
      offline = new Set();
    // Subjects answered by the real Graph adapter over a fixture transport:
    // the user lookup returns 404 with the given body (deleted from Entra).
    const deleted = new Map();
    const graphConfig = validateIdentityConfig({ ...configInput, tenantId });
    const graphConfiguration = new oidc.Configuration(
      {
        issuer: graphConfig.issuer,
        token_endpoint: "https://login.microsoftonline.com/token",
      },
      graphConfig.clientId,
      graphConfig.clientSecret,
    );
    graphConfiguration[oidc.customFetch] = async () =>
      new Response(
        JSON.stringify({
          access_token: "fixture-token",
          expires_in: 3600,
          token_type: "Bearer",
        }),
        { headers: { "content-type": "application/json" } },
      );
    const graph = createEntraDirectory({
      config: graphConfig,
      getOidcConfiguration: async () => graphConfiguration,
      fetch: async (url) => {
        const id = new URL(url).pathname.split("/")[3];
        return new Response(JSON.stringify(deleted.get(id) ?? {}), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const directory = {
      operationTimeoutMs: 1000,
      async inspect(id) {
        calls++;
        if (providerWait) await providerWait.promise;
        if (refused.has(id)) throw new IdentityError("authentication-required");
        if (offline.has(id)) throw new IdentityError("identity-unavailable");
        if (deleted.has(id)) return graph.inspect(id);
        return evidence.get(id);
      },
      async inspectGroup(id) {
        calls++;
        return {
          tenantId,
          objectId: id,
          displayName: "Group",
          complete: true,
          verifiedAt: tick - 1,
          expiresAt: tick + 1000,
        };
      },
      async search() {
        calls++;
        if (providerWait) await providerWait.promise;
        return {
          items: [
            {
              ...selection(owner),
              displayName: owner.displayName,
              subjectId: null,
            },
            {
              ...selection(other),
              displayName: other.displayName,
              subjectId: null,
            },
          ],
          exhausted: true,
          nextPosition: null,
        };
      },
    };
    const settings = { store, tenantId, directory, clock: () => tick },
      folders = createFolderServices(settings),
      moves = createMoveServices(settings),
      deletion = createDeletionServices(settings),
      reads = createManagedReadServices({ store, tenantId, clock: () => tick });
    async function folder(name, extras = {}) {
      return store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name,
            ownerIds: [owner.id],
            accessMode: "restricted",
            audit: audit(),
            ...extras,
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: owner.objectId,
            role: "folder-owner",
          });
          return f;
        },
        { policyMutation: true },
      );
    }
    const root = await folder("Root"),
      source = await folder("Source", { parentId: root.id }),
      dest = await folder("Destination", { parentId: root.id });
    async function doc(folderId = source.id, extras = {}) {
      return store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId,
          ownerId: owner.id,
          title: "Exact",
          kind: "diagram",
          visibility: "shared",
          revision: {
            sourceBytes: Buffer.from("\ufefftitle: test\r\n # retained \n"),
            actorId: owner.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: audit(),
          ...extras,
        }),
      );
    }
    const etag = (kind, row) =>
      aggregateEtag({ tenantId, kind, id: row.id, version: row.version });
    async function snapshot() {
      return (
        await client.query(
          "SELECT (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM documents d) AS documents,(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM folders f) AS folders,(SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM folder_grants g) AS grants,(SELECT jsonb_agg(to_jsonb(o) ORDER BY folder_id,subject_id) FROM folder_owners o) AS owners,(SELECT count(*)::text FROM subjects) AS subjects,(SELECT count(*)::text FROM sessions) AS sessions,(SELECT count(*)::text FROM audit) AS audit,(SELECT count(*)::text FROM event_outbox) AS events,(SELECT sequence::text FROM event_clock) AS clock,(SELECT epoch::text FROM policy_state) AS epoch,(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM move_previews p) AS previews",
        )
      ).rows[0];
    }
    await t.test(
      "004 to005 upgrade, fresh image readiness, rerun and immutable historical checksums",
      async () => {
        const checks = (
          await client.query(
            "SELECT version,checksum FROM schema_migrations ORDER BY version",
          )
        ).rows;
        assert.deepEqual(
          await migrateManaged({
            connectionString: connection.href,
            ssl: false,
          }),
          migratedFrom(4),
        );
        assert.deepEqual(
          await migrateManaged({
            connectionString: connection.href,
            ssl: false,
          }),
          NO_MIGRATION,
        );
        assert.equal(await store.ready(), true);
        assert.deepEqual(
          (
            await client.query(
              "SELECT version,checksum FROM schema_migrations WHERE version<=4 ORDER BY version",
            )
          ).rows,
          checks,
        );
      },
    );
    let child;
    await t.test(
      "restricted child creation, named never-login selection maps owner and grants atomically",
      async () => {
        const objectId = randomUUID();
        const selected = {
          tenantId,
          objectId,
          displayName: "Never signed in",
          eligible: true,
          complete: true,
          groupIds: [group],
          verifiedAt: now - 1,
          expiresAt: now + 10000,
          identityVersion: "fresh",
        };
        evidence.set(objectId, selected);
        const p = { type: "user", tenantId, objectId },
          before = (await snapshot()).sessions;
        child = await folders.create({
          actor: owner,
          input: {
            parentId: root.id,
            name: "Restricted child",
            accessMode: "restricted",
            owners: [p],
            grants: [{ principal: p, role: "folder-owner" }],
          },
          requestId: randomUUID(),
        });
        validateManagedModel("Folder", child.value);
        const s = await store.read((tx) =>
          tx.subjects.find({ tenantId, objectId }),
        );
        assert.equal(child.value.ownerIds[0], s.id);
        assert.equal((await snapshot()).sessions, before);
        assert.equal(child.value.parentId, root.id);
        const current = {
          ...selected,
          id: s.id,
          sessionId: other.sessionId,
          sessionVersion: other.sessionVersion,
        };
        await assert.rejects(
          folders.setGrants({
            actor: current,
            folderId: child.value.id,
            input: {
              accessMode: "inherited",
              owners: [selection(owner)],
              grants: [grant(owner)],
            },
            ifMatch: child.etag,
            requestId: randomUUID(),
          }),
          code("authentication-required"),
        );
        await assert.rejects(
          folders.setGrants({
            actor: owner,
            folderId: child.value.id,
            input: {
              accessMode: "inherited",
              owners: [selection(owner)],
              grants: [grant(owner)],
            },
            ifMatch: child.etag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
      },
    );
    await t.test(
      "full grants replacement retains IDs, removes principals, restores inheritance from current restricted owner",
      async () => {
        const original = await store.read((tx) => tx.grants.list(source.id));
        const one = await folders.setGrants({
          actor: owner,
          folderId: source.id,
          input: {
            accessMode: "restricted",
            owners: [selection(owner)],
            grants: [grant(owner), grant(other, "reader")],
          },
          ifMatch: etag("folder", source),
          requestId: randomUUID(),
        });
        const retained = await store.read((tx) => tx.grants.list(source.id));
        assert.equal(
          retained.find((g) => g.objectId === owner.objectId).id,
          original[0].id,
        );
        const two = await folders.setGrants({
          actor: owner,
          folderId: source.id,
          input: {
            accessMode: "inherited",
            owners: [selection(owner)],
            grants: [grant(owner), grant(other, "contributor")],
          },
          ifMatch: one.etag,
          requestId: randomUUID(),
        });
        assert.equal(
          (await store.read((tx) => tx.grants.list(source.id))).find(
            (g) => g.objectId === other.objectId,
          ).id,
          retained.find((g) => g.objectId === other.objectId).id,
        );
        const three = await folders.setGrants({
          actor: owner,
          folderId: source.id,
          input: {
            accessMode: "inherited",
            owners: [selection(owner)],
            grants: [grant(owner)],
          },
          ifMatch: two.etag,
          requestId: randomUUID(),
        });
        source.version = three.value.policyRevision;
        assert.equal(
          (await store.read((tx) => tx.grants.list(source.id))).length,
          1,
        );
      },
    );
    await t.test(
      "same-transaction prepared assignment composes with creation and rollback; opaque handles cannot be forged",
      async () => {
        const prepared = await folders.ownerAssignments.prepare({
            actor: owner,
            folderId: source.id,
            owner: selection(owner),
          }),
          before = await snapshot();
        await assert.rejects(
          store.transaction(
            async (tx) => {
              const created = await tx.documents.createWithRevision({
                folderId: source.id,
                ownerId: owner.id,
                title: "Composed",
                kind: "diagram",
                visibility: "shared",
                revision: {
                  sourceBytes: Buffer.from("title: composed"),
                  actorId: owner.id,
                  valid: true,
                  schemaVersion: "1",
                  rendererVersion: "fixture",
                },
                audit: audit(),
              });
              const assigned = await folders.ownerAssignments.apply(tx, {
                actor: owner,
                documentId: created.id,
                prepared,
                ifMatch: etag("document", created),
                requestId: randomUUID(),
              });
              assert.equal(assigned.value.ownerId, owner.id);
              throw new Error("Rollback whole composition");
            },
            { policyMutation: true },
          ),
        );
        assert.deepEqual(await snapshot(), before);
        const d = await doc();
        await assert.rejects(
          store.transaction(
            (tx) =>
              folders.ownerAssignments.apply(tx, {
                actor: owner,
                documentId: d.id,
                prepared: {},
                ifMatch: etag("document", d),
                requestId: randomUUID(),
              }),
            { policyMutation: true },
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "no provider call before current manager authority; duplicates, tenant mismatch and bad selection roll back",
      async () => {
        const input = {
          accessMode: "restricted",
          owners: [selection(owner)],
          grants: [grant(owner)],
        };
        const count = calls;
        await assert.rejects(
          folders.setGrants({
            actor: { ...stranger, deploymentRole: "platform-administrator" },
            folderId: root.id,
            input,
            ifMatch: etag("folder", root),
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        assert.equal(calls, count);
        for (const change of [
          { owners: [] },
          { grants: [grant(owner), grant(owner)] },
          { owners: [{ ...selection(owner), tenantId: randomUUID() }] },
        ])
          await assert.rejects(
            folders.setGrants({
              actor: owner,
              folderId: root.id,
              input: { ...input, ...change },
              ifMatch: etag("folder", root),
              requestId: randomUUID(),
            }),
          );
        const before = await snapshot();
        evidence.set(other.objectId, {
          ...evidence.get(other.objectId),
          eligible: false,
        });
        await assert.rejects(
          folders.setGrants({
            actor: owner,
            folderId: root.id,
            input: {
              accessMode: "restricted",
              owners: [selection(other)],
              grants: [grant(other)],
            },
            ifMatch: etag("folder", root),
            requestId: randomUUID(),
          }),
        );
        assert.deepEqual(await snapshot(), before);
        evidence.set(other.objectId, { ...other });
      },
    );
    let shared, privateDoc;
    await t.test(
      "shared owner assignment needs current folder access; private identity remains immutable in SQL",
      async () => {
        shared = await doc();
        privateDoc = await doc(source.id, { visibility: "private" });
        const before = await snapshot();
        await assert.rejects(
          folders.setDocumentOwner({
            actor: owner,
            documentId: shared.id,
            input: { owner: selection(stranger) },
            ifMatch: etag("document", shared),
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
        const current = await store.read((tx) => tx.folders.get(source.id));
        await folders.setGrants({
          actor: owner,
          folderId: source.id,
          input: {
            accessMode: "inherited",
            owners: [selection(owner)],
            grants: [grant(owner), grant(other, "contributor")],
          },
          ifMatch: etag("folder", current),
          requestId: randomUUID(),
        });
        const result = await folders.setDocumentOwner({
          actor: owner,
          documentId: shared.id,
          input: { owner: selection(other) },
          ifMatch: etag("document", shared),
          requestId: randomUUID(),
        });
        assert.equal(result.value.ownerId, other.id);
        assert.notEqual(result.etag, etag("document", shared));
        shared = await store.read((tx) => tx.documents.get(shared.id));
        await assert.rejects(
          folders.setDocumentOwner({
            actor: owner,
            documentId: privateDoc.id,
            input: { owner: selection(other) },
            ifMatch: etag("document", privateDoc),
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        for (const sql of [
          "UPDATE documents SET owner_id=$2,version=version+1 WHERE id=$1",
          "UPDATE documents SET visibility='shared',version=version+1 WHERE id=$1",
          "UPDATE documents SET created_at=created_at+interval '1 second',version=version+1 WHERE id=$1",
        ])
          await assert.rejects(
            store.transaction((tx) =>
              tx.query(
                sql,
                sql.includes("$2")
                  ? [privateDoc.id, other.id]
                  : [privateDoc.id],
              ),
            ),
            code("invalid-input"),
          );
      },
    );
    await t.test(
      "search authorization surrounds provider work; expiry and epoch changes discard results",
      async () => {
        const count = calls;
        await assert.rejects(
          folders.searchPrincipals({
            actor: stranger,
            folderId: root.id,
            query: "Own",
          }),
          code("not-found"),
        );
        assert.equal(calls, count);
        const page = await folders.searchPrincipals({
          actor: owner,
          folderId: root.id,
          query: "O'\u00e4",
        });
        // Only the caller's own entry names its subject (DG-127).
        assert.equal(page.items[0].subjectId, owner.id);
        assert.equal(page.items[1].subjectId, null);
        for (const item of page.items)
          validateManagedModel("PrincipalDisplay", item);
        providerWait = deferred();
        const pending = folders.searchPrincipals({
          actor: owner,
          folderId: root.id,
          query: "Own",
        });
        while (calls === count + 1) await client.query("SELECT 1");
        await store.transaction(
          (tx) =>
            tx.folders.create({
              name: "Epoch",
              ownerIds: [owner.id],
              audit: audit(),
            }),
          { policyMutation: true },
        );
        providerWait.resolve();
        await assert.rejects(pending, code("stale-base"));
        providerWait = null;
        tick = owner.expiresAt;
        await assert.rejects(
          folders.searchPrincipals({
            actor: owner,
            folderId: root.id,
            query: "Own",
          }),
          code("authentication-required"),
        );
        tick = now;
      },
    );
    await t.test(
      "directory service continuation preserves original deadline across fresh evidence and idle refresh",
      async () => {
        let pageCalls = 0;
        const search = createFolderServices({
          ...settings,
          directory: {
            async search({ position }) {
              pageCalls++;
              assert.equal(
                position,
                pageCalls === 1 ? null : `page-${pageCalls - 1}`,
              );
              return {
                items: [],
                exhausted: false,
                nextPosition: `page-${pageCalls}`,
              };
            },
          },
        });
        const input = {
          actor: { ...owner, expiresAt: now + 3000, writableUntil: now + 3000 },
          folderId: root.id,
          query: "Own",
        };
        try {
          await store.transaction((tx) =>
            tx.sessions.touch({
              id: owner.sessionId,
              version: owner.sessionVersion,
              idleExpiresAt: new Date(now + 2000),
              now: new Date(now),
            }),
          );
          const first = await search.searchPrincipals(input);
          assert.equal(first.nextPosition.binding.expiresAt, now + 2000);
          tick = now + 500;
          const renewed = {
            ...owner,
            verifiedAt: tick - 1,
            expiresAt: tick + 600000,
            writableUntil: tick + 600000,
          };
          await store.transaction((tx) =>
            tx.sessions.touch({
              id: owner.sessionId,
              version: owner.sessionVersion,
              idleExpiresAt: new Date(now + 8000),
              now: new Date(tick),
            }),
          );
          const second = await search.searchPrincipals({
            ...input,
            actor: renewed,
            position: first.nextPosition,
          });
          assert.equal(second.nextPosition.binding.expiresAt, now + 2000);
          for (const change of [
            { query: "Other" },
            { limit: 1 },
            { type: "group" },
            { actor: { ...renewed, identityVersion: "2" } },
          ]) {
            await assert.rejects(
              search.searchPrincipals({
                ...input,
                actor: renewed,
                position: second.nextPosition,
                ...change,
              }),
              code("stale-base"),
            );
          }
          for (const field of [
            "sessionId",
            "sessionVersion",
            "epoch",
            "folderId",
            "tenantId",
            "actorId",
          ]) {
            const changed = structuredClone(second.nextPosition);
            changed.binding[field] = "changed";
            await assert.rejects(
              search.searchPrincipals({
                ...input,
                actor: renewed,
                position: changed,
              }),
              code("stale-base"),
            );
          }
          assert.equal(pageCalls, 2);
          tick = now + 2000;
          await assert.rejects(
            search.searchPrincipals({
              ...input,
              actor: renewed,
              position: second.nextPosition,
            }),
            code("stale-base"),
          );
          assert.equal(pageCalls, 2);
          // The original deadline also applies if provider work crosses it.
          tick = now + 1999;
          const delayed = createFolderServices({
            ...settings,
            directory: {
              async search() {
                tick = now + 2000;
                return { items: [], exhausted: true, nextPosition: null };
              },
            },
          });
          await assert.rejects(
            delayed.searchPrincipals({
              ...input,
              actor: renewed,
              position: second.nextPosition,
            }),
            code("stale-base"),
          );
        } finally {
          tick = now;
          await store.transaction((tx) =>
            tx.sessions.touch({
              id: owner.sessionId,
              version: owner.sessionVersion,
              idleExpiresAt: new Date(now + 3600000),
              now: new Date(now),
            }),
          );
        }
      },
    );
    await t.test(
      "document and inherited subtree moves prove current and historical foreign publication closures, digest and overflow",
      async () => {
        for (const kind of ["document", "folder"])
          for (const historical of [false, true]) {
            const home = await folder("Exact publication move", {
                parentId: root.id,
                accessMode: "inherited",
              }),
              hidden = await folder("Publication source"),
              containerFolder = await folder("Private submission"),
              dependency = await doc(hidden.id),
              target = await doc(home.id);
            async function publish(submitted, number, point = true) {
              return store.transaction(async (tx) => {
                const current = await tx.documents.get(target.id),
                  revision = await tx.revisions.get(submitted.headRevisionId);
                const q = await tx.proposals.insert({
                  tenantId,
                  targetDocumentId: target.id,
                  submittedDocumentId: submitted.id,
                  submittedRevisionId: revision.id,
                  expectedPublicationId: revision.reviewBasePublicationId,
                  authorId: revision.actorId,
                  submittedTitle: submitted.title,
                  submittedKind: submitted.kind,
                  submissionSummary: "Accepted",
                  audit: audit(),
                });
                await tx.query(
                  "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=clock_timestamp(),version=version+1 WHERE id=$1",
                  [q.id, owner.id],
                );
                await tx.audit.append({
                  ...audit(),
                  resourceId: q.id,
                  resourceVersion: "2",
                });
                const pub = await tx.publications.insert({
                  tenantId,
                  documentId: target.id,
                  number,
                  revisionDocumentId: submitted.id,
                  revisionId: revision.id,
                  proposalId: q.id,
                  authorId: revision.actorId,
                  approverId: owner.id,
                  rendererVersion: "fixture",
                  audit: audit(),
                });
                if (point) {
                  await tx.query(
                    "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
                    [target.id, pub.id],
                  );
                  await tx.audit.append({
                    ...audit(),
                    resourceId: target.id,
                    resourceVersion: (BigInt(current.version) + 1n).toString(),
                  });
                }
                return pub;
              });
            }
            const base = await publish(target, 1),
              dep = await store.read((tx) =>
                tx.revisions.get(dependency.headRevisionId),
              ),
              submitted = await doc(containerFolder.id, {
                visibility: "private",
                ownerId: other.id,
                origin: {
                  sourceDocumentId: target.id,
                  sourcePublicationId: base.id,
                  sourceRevisionId: base.revisionId,
                },
                revision: {
                  sourceBytes: Buffer.from(
                    "title: foreign submitted dependency",
                  ),
                  actorId: other.id,
                  valid: true,
                  schemaVersion: "1",
                  rendererVersion: "fixture",
                  dependencies: [
                    {
                      reference: "foreign-only",
                      kind: "diagram",
                      documentId: dependency.id,
                      revisionId: dep.id,
                      contentHash: dep.contentHash,
                    },
                  ],
                },
              });
            const foreign = await publish(submitted, 2);
            if (historical) {
              const current = await store.read((tx) =>
                tx.documents.get(target.id),
              );
              const next = await store.transaction((tx) =>
                tx.documents.append({
                  documentId: target.id,
                  expectedVersion: current.version,
                  expectedHeadRevisionId: current.headRevisionId,
                  revision: {
                    sourceBytes: Buffer.from("title: clean current"),
                    actorId: owner.id,
                    valid: true,
                    schemaVersion: "1",
                    rendererVersion: "fixture",
                  },
                  audit: audit(),
                }),
              );
              await publish(next, 3);
            }
            const resourceId = kind === "document" ? target.id : home.id,
              previewInput = {
                actor: owner,
                kind,
                resourceId,
                destinationFolderId: dest.id,
                requestId: randomUUID(),
              },
              commitInput = (p) => ({
                actor: owner,
                kind,
                resourceId,
                ifMatch: p.sourceEtag,
                requestId: randomUUID(),
                input: {
                  previewId: p.id,
                  destinationFolderId: dest.id,
                  expectedDestinationEtag: p.destinationEtag,
                  acknowledgeExposure: false,
                },
              });
            // Exact publication scope is readable by the target manager, never private author scope.
            await assert.rejects(
              reads.authoringDocument({
                actor: owner,
                documentId: submitted.id,
              }),
              code("not-found"),
            );
            const facts = await store.read((tx) =>
              createFactsLoader({ tenantId }).load(tx, {
                actor: owner,
                now,
                action: "resource.move",
                resource: { kind, id: resourceId },
                operation: {
                  movePhase: "preview",
                  destinationFolderId: dest.id,
                },
              }),
            );
            assert.ok(facts.publicationHistory[target.id].includes(foreign.id));
            assert.equal(
              facts.publications[foreign.id].revisionDocumentId,
              submitted.id,
            );
            const first = await moves.preview(previewInput);
            const stable = await store.read((tx) =>
              tx.documents.get(target.id),
            );
            // A retained publication appended without moving the current pointer changes complete proof only.
            await publish(submitted, historical ? 4 : 3, false);
            assert.equal(
              (await store.read((tx) => tx.documents.get(target.id))).version,
              stable.version,
            );
            const beforeDigest = await snapshot();
            await assert.rejects(
              moves.commit(commitInput(first)),
              code("stale-base"),
            );
            assert.deepEqual(await snapshot(), beforeDigest);
            const beforeOverflow = await snapshot();
            await assert.rejects(
              store.read((tx) =>
                tx.readModels
                  .withMetadataBudget({ maxBytes: 16000000 })
                  .publications.listCompleteTargetPublicationIds({
                    tenantId,
                    documentId: target.id,
                    maxNodes: 2,
                  }),
              ),
              code("read-budget-exceeded"),
            );
            await assert.rejects(
              createMoveServices({
                ...settings,
                limits: { ...FACTS_LIMITS, maxClosureNodes: 2 },
              }).preview(previewInput),
              code("read-budget-exceeded"),
            );
            assert.deepEqual(await snapshot(), beforeOverflow);
            const good = await moves.preview(previewInput);
            const currentHidden = await store.read((tx) =>
              tx.folders.get(hidden.id),
            );
            await folders.setGrants({
              actor: owner,
              folderId: hidden.id,
              input: {
                accessMode: "restricted",
                owners: [selection(other)],
                grants: [grant(other)],
                // DG-132: the owner keeps the target but loses the part it
                // pins, which is a lockout; this setup accepts it on purpose.
                acknowledgeLockout: true,
              },
              ifMatch: etag("folder", currentHidden),
              requestId: randomUUID(),
            });
            const beforeDenied = await snapshot();
            await assert.rejects(
              moves.preview(previewInput),
              code("not-found"),
            );
            await assert.rejects(
              moves.commit(commitInput(good)),
              code("not-found"),
            );
            assert.deepEqual(await snapshot(), beforeDenied);
            const restricted = await store.read((tx) =>
              tx.folders.get(hidden.id),
            );
            await folders.setGrants({
              actor: other,
              folderId: hidden.id,
              input: {
                accessMode: "restricted",
                owners: [selection(owner)],
                grants: [grant(owner)],
                // DG-132: handing it back leaves the other user without the
                // part too; accepted on purpose, as above.
                acknowledgeLockout: true,
              },
              ifMatch: etag("folder", restricted),
              requestId: randomUUID(),
            });
            const allowed = await moves.preview(previewInput);
            const moved = await moves.commit(commitInput(allowed));
            assert.equal(
              kind === "document" ? moved.value.folderId : moved.value.parentId,
              dest.id,
            );
          }
      },
    );
    await t.test(
      "publication enumeration cap is cumulative across subtree targets and denies before successful proof",
      async () => {
        const home = await folder("Cumulative publications", {
          parentId: root.id,
          accessMode: "inherited",
        });
        const targets = [await doc(home.id), await doc(home.id)];
        for (const target of targets) {
          await store.transaction(async (tx) => {
            for (const number of [1, 2]) {
              const q = await tx.proposals.insert({
                tenantId,
                targetDocumentId: target.id,
                submittedDocumentId: target.id,
                submittedRevisionId: target.headRevisionId,
                expectedPublicationId: null,
                authorId: owner.id,
                submittedTitle: target.title,
                submittedKind: target.kind,
                submissionSummary: "Retained",
                audit: audit(),
              });
              await tx.query(
                "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=clock_timestamp(),version=version+1 WHERE id=$1",
                [q.id, other.id],
              );
              await tx.audit.append({
                ...audit(),
                resourceId: q.id,
                resourceVersion: "2",
              });
              await tx.publications.insert({
                tenantId,
                documentId: target.id,
                number,
                revisionDocumentId: target.id,
                revisionId: target.headRevisionId,
                proposalId: q.id,
                authorId: owner.id,
                approverId: other.id,
                rendererVersion: "fixture",
                audit: audit(),
              });
            }
          });
          const ids = await store.read((tx) =>
            tx.readModels
              .withMetadataBudget({ maxBytes: 16000000 })
              .publications.listCompleteTargetPublicationIds({
                tenantId,
                documentId: target.id,
                maxNodes: 3,
              }),
          );
          assert.equal(ids.length, 2);
        }
        const input = {
          actor: owner,
          kind: "folder",
          resourceId: home.id,
          destinationFolderId: dest.id,
          requestId: randomUUID(),
        };
        const normal = await moves.preview(input),
          capped = createMoveServices({
            ...settings,
            limits: { ...FACTS_LIMITS, maxClosureNodes: 3 },
          }),
          before = await snapshot();
        await assert.rejects(
          capped.preview(input),
          code("read-budget-exceeded"),
        );
        await assert.rejects(
          capped.commit({
            actor: owner,
            kind: "folder",
            resourceId: home.id,
            ifMatch: normal.sourceEtag,
            requestId: randomUUID(),
            input: {
              previewId: normal.id,
              destinationFolderId: dest.id,
              expectedDestinationEtag: normal.destinationEtag,
              acknowledgeExposure: false,
            },
          }),
          code("read-budget-exceeded"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "shared document move preview persists across slots; exact bytes/history retained and duplicate consume denied",
      async () => {
        const d = await doc(),
          before = (
            await client.query(
              "SELECT * FROM revisions WHERE document_id=$1 ORDER BY id",
              [d.id],
            )
          ).rows;
        const preview = await moves.preview({
          actor: owner,
          kind: "document",
          resourceId: d.id,
          destinationFolderId: dest.id,
          requestId: randomUUID(),
        });
        validateManagedModel("MovePreview", preview);
        const input = {
          previewId: preview.id,
          destinationFolderId: dest.id,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: true,
        };
        const result = await createMoveServices({
          ...settings,
          store: store2,
        }).commit({
          actor: owner,
          kind: "document",
          resourceId: d.id,
          input,
          ifMatch: preview.sourceEtag,
          requestId: randomUUID(),
        });
        assert.equal(result.value.folderId, dest.id);
        assert.notEqual(result.etag, preview.sourceEtag);
        assert.deepEqual(
          (
            await client.query(
              "SELECT * FROM revisions WHERE document_id=$1 ORDER BY id",
              [d.id],
            )
          ).rows,
          before,
        );
        await assert.rejects(
          moves.commit({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            input,
            ifMatch: result.etag,
            requestId: randomUUID(),
          }),
          code("stale-base"),
        );
      },
    );
    await t.test(
      "all retained historical sources are inspected; restricted/private/root/cycle/overflow moves deny, a file in the Trash does not",
      async () => {
        const hidden = await folder("Hidden"),
          s = await doc(hidden.id),
          d = await doc();
        const head = await store.transaction((tx) =>
          tx.documents.append({
            documentId: d.id,
            expectedVersion: d.version,
            expectedHeadRevisionId: d.headRevisionId,
            revision: {
              sourceBytes: Buffer.from("title: dependency"),
              actorId: owner.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: "fixture",
              dependencies: [
                {
                  reference: "source",
                  kind: "diagram",
                  documentId: s.id,
                  revisionId: s.headRevisionId,
                  contentHash: createHash("sha256")
                    .update(Buffer.from("\ufefftitle: test\r\n # retained \n"))
                    .digest("hex"),
                },
              ],
            },
            audit: audit(),
          }),
        );
        await store.transaction((tx) =>
          tx.documents.append({
            documentId: d.id,
            expectedVersion: head.version,
            expectedHeadRevisionId: head.headRevisionId,
            revision: {
              sourceBytes: Buffer.from("title: clean"),
              actorId: owner.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: "fixture",
            },
            audit: audit(),
          }),
        );
        await folders.setGrants({
          actor: owner,
          folderId: hidden.id,
          input: {
            accessMode: "restricted",
            owners: [selection(other)],
            grants: [grant(other)],
          },
          ifMatch: etag("folder", hidden),
          requestId: randomUUID(),
        });
        await assert.rejects(
          moves.preview({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            destinationFolderId: dest.id,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        for (const [kind, id, target] of [
          // An author may now move their own private document (a copy); see policy.mjs.
          ["folder", root.id, dest.id],
          ["folder", child.value.id, dest.id],
          ["folder", source.id, source.id],
        ])
          await assert.rejects(
            moves.preview({
              actor: owner,
              kind,
              resourceId: id,
              destinationFolderId: target,
              requestId: randomUUID(),
            }),
          );
        const parent = await folder("Movable", {
            parentId: root.id,
            accessMode: "inherited",
          }),
          inside = await doc(parent.id);
        const deleted = await deletion.deleteDocument({
          actor: owner,
          documentId: inside.id,
          ifMatch: etag("document", inside),
          requestId: randomUUID(),
        });
        assert.ok(deleted.etag);
        // DG-673: the folder moves while a file in it is in the Trash.
        const withTrashed = await moves.preview({
          actor: owner,
          kind: "folder",
          resourceId: parent.id,
          destinationFolderId: dest.id,
          requestId: randomUUID(),
        });
        assert.ok(withTrashed.id && withTrashed.sourceEtag);
        await assert.rejects(
          createMoveServices({
            ...settings,
            limits: { ...FACTS_LIMITS, maxClosureNodes: 1 },
          }).preview({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            destinationFolderId: dest.id,
            requestId: randomUUID(),
          }),
        );
      },
    );
    await t.test(
      "preview session/epoch/expiry/actor/destination and opaque strong preconditions bind exact resources",
      async () => {
        const d = await doc(),
          p = await moves.preview({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            destinationFolderId: dest.id,
            requestId: randomUUID(),
          }),
          input = {
            previewId: p.id,
            destinationFolderId: dest.id,
            expectedDestinationEtag: p.destinationEtag,
            acknowledgeExposure: false,
          };
        for (const tag of [
          undefined,
          "*",
          "W/" + p.sourceEtag,
          p.sourceEtag + "," + p.sourceEtag,
        ])
          await assert.rejects(
            moves.commit({
              actor: owner,
              kind: "document",
              resourceId: d.id,
              input,
              ifMatch: tag,
              requestId: randomUUID(),
            }),
          );
        await assert.rejects(
          moves.commit({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            input,
            ifMatch: p.destinationEtag,
            requestId: randomUUID(),
          }),
          code("precondition-failed"),
        );
        tick = Date.parse(p.expiresAt);
        await assert.rejects(
          moves.commit({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            input,
            ifMatch: p.sourceEtag,
            requestId: randomUUID(),
          }),
          code("stale-base"),
        );
        tick = now;
        await folders.setGrants({
          actor: owner,
          folderId: root.id,
          input: {
            accessMode: "restricted",
            owners: [selection(owner), selection(other)],
            grants: [grant(owner), grant(other)],
          },
          ifMatch: etag(
            "folder",
            await store.read((tx) => tx.folders.get(root.id)),
          ),
          requestId: randomUUID(),
        });
        await assert.rejects(
          moves.commit({
            actor: other,
            kind: "document",
            resourceId: d.id,
            input,
            ifMatch: p.sourceEtag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        await assert.rejects(
          moves.commit({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            input,
            ifMatch: p.sourceEtag,
            requestId: randomUUID(),
          }),
          code("stale-base"),
        );
      },
    );
    await t.test(
      "soft delete and one-root undelete preserve exact bytes/IDs/seals; active/private/foreign author paths deny",
      async () => {
        const d = await doc(),
          before = (
            await client.query(
              "SELECT * FROM revisions WHERE document_id=$1 ORDER BY id",
              [d.id],
            )
          ).rows;
        const removed = await deletion.deleteDocument({
          actor: owner,
          documentId: d.id,
          ifMatch: etag("document", d),
          requestId: randomUUID(),
        });
        await assert.rejects(
          reads.authoringDocument({ actor: owner, documentId: d.id }),
          code("not-found"),
        );
        const tombstone = await deletion.deletedDocument({
          actor: owner,
          documentId: d.id,
        });
        assert.equal(tombstone.etag, removed.etag);
        validateManagedModel("DeletedDocumentItem", tombstone.value);
        await assert.rejects(
          deletion.restoreDeleted({
            actor: owner,
            documentId: d.id,
            input: { folderId: dest.id },
            ifMatch: tombstone.etag,
            requestId: randomUUID(),
          }),
          code("invalid-input"),
        );
        const restored = await deletion.restoreDeleted({
          actor: owner,
          documentId: d.id,
          input: {},
          ifMatch: tombstone.etag,
          requestId: randomUUID(),
        });
        assert.equal(restored.value.id, d.id);
        assert.equal(restored.value.ownerId, d.ownerId);
        assert.equal(restored.value.headRevisionId, d.headRevisionId);
        assert.deepEqual(
          (
            await client.query(
              "SELECT * FROM revisions WHERE document_id=$1 ORDER BY id",
              [d.id],
            )
          ).rows,
          before,
        );
        await assert.rejects(
          deletion.deletedDocument({ actor: owner, documentId: d.id }),
        );
        const p = await deletion.deleteDocument({
          actor: owner,
          documentId: privateDoc.id,
          ifMatch: etag("document", privateDoc),
          requestId: randomUUID(),
        });
        await assert.rejects(
          deletion.deletedDocument({ actor: other, documentId: privateDoc.id }),
          code("not-found"),
        );
        await deletion.restoreDeleted({
          actor: owner,
          documentId: privateDoc.id,
          input: {},
          ifMatch: p.etag,
          requestId: randomUUID(),
        });
      },
    );
    await t.test(
      "current folder owner restores an offboarded recorded shared owner; former owner has no access and scan is bounded",
      async () => {
        const f = await folder("Recovery"),
          d = await doc(f.id, { ownerId: other.id });
        await folders.setGrants({
          actor: owner,
          folderId: f.id,
          input: {
            accessMode: "restricted",
            owners: [selection(owner), selection(other)],
            grants: [grant(owner), grant(other)],
          },
          ifMatch: etag("folder", f),
          requestId: randomUUID(),
        });
        const removed = await deletion.deleteDocument({
          actor: other,
          documentId: d.id,
          ifMatch: etag("document", d),
          requestId: randomUUID(),
        });
        const current = await store.read((tx) => tx.folders.get(f.id));
        await folders.setGrants({
          actor: owner,
          folderId: f.id,
          input: {
            accessMode: "restricted",
            owners: [selection(owner)],
            grants: [grant(owner)],
          },
          ifMatch: etag("folder", current),
          requestId: randomUUID(),
        });
        evidence.set(other.objectId, { ...other, eligible: false });
        await assert.rejects(
          deletion.deletedDocument({ actor: other, documentId: d.id }),
          code("not-found"),
        );
        const page = await deletion.scanDeleted({
          actor: owner,
          filters: { folderId: f.id },
          position: null,
          limit: 1,
        });
        assert.equal(page.items[0].id, d.id);
        validateManagedModel("DeletedDocumentItem", page.items[0]);
        const restored = await deletion.restoreDeleted({
          actor: owner,
          documentId: d.id,
          input: {},
          ifMatch: removed.etag,
          requestId: randomUUID(),
        });
        assert.equal(restored.value.ownerId, other.id);
        const callsBefore = calls;
        await folders.inspectGrants({ actor: owner, folderId: f.id });
        assert.equal(calls, callsBefore);
        evidence.set(other.objectId, { ...other });
        const rootNow = await store.read((tx) => tx.folders.get(root.id));
        await assert.rejects(
          store.transaction(
            (tx) =>
              tx.folders.move({
                id: root.id,
                expectedVersion: rootNow.version,
                parentId: source.id,
                audit: audit(),
              }),
            { policyMutation: true },
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "deleted dependency remains deleted in prospective root facts; source loss denies restore without mutation",
      async () => {
        const s = await doc(),
          d = await doc(source.id, {
            revision: {
              sourceBytes: Buffer.from("title: dependent"),
              actorId: owner.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: "fixture",
              dependencies: [
                {
                  reference: "source",
                  kind: "diagram",
                  documentId: s.id,
                  revisionId: s.headRevisionId,
                  contentHash: (
                    await store.read((tx) => tx.revisions.get(s.headRevisionId))
                  ).contentHash,
                },
              ],
            },
          });
        const removed = await deletion.deleteDocument({
          actor: owner,
          documentId: d.id,
          ifMatch: etag("document", d),
          requestId: randomUUID(),
        });
        await deletion.deleteDocument({
          actor: owner,
          documentId: s.id,
          ifMatch: etag("document", s),
          requestId: randomUUID(),
        });
        const before = await snapshot();
        await assert.rejects(
          deletion.restoreDeleted({
            actor: owner,
            documentId: d.id,
            input: {},
            ifMatch: removed.etag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
        const facts = await store.read((tx) =>
          createFactsLoader({ tenantId }).load(tx, {
            actor: owner,
            now,
            action: "document.restore",
            resource: { kind: "document", id: d.id },
          }),
        );
        const original = JSON.stringify(facts);
        assert.equal(
          evaluatePolicy({
            actor: owner,
            now,
            facts,
            action: "document.restore",
            resource: { kind: "document", id: d.id },
          }).allowed,
          false,
        );
        assert.equal(JSON.stringify(facts), original);
      },
    );
    await t.test(
      "retained foreign publication container delete guard, resumed audience, downstream revocation and SQL exclusion",
      async () => {
        const target = await doc();
        async function publish(submitted, number, barrier) {
          return store.transaction(async (tx) => {
            const current = await tx.documents.get(target.id),
              revision = await tx.revisions.get(submitted.headRevisionId);
            const q = await tx.proposals.insert({
              tenantId,
              targetDocumentId: target.id,
              submittedDocumentId: submitted.id,
              submittedRevisionId: submitted.headRevisionId,
              expectedPublicationId: revision.reviewBasePublicationId,
              authorId: owner.id,
              submittedTitle: submitted.title,
              submittedKind: submitted.kind,
              submissionSummary: "Accepted",
              audit: audit(),
            });
            await tx.query(
              "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=clock_timestamp(),version=version+1 WHERE id=$1",
              [q.id, other.id],
            );
            await tx.audit.append({
              ...audit(other),
              resourceId: q.id,
              resourceVersion: "2",
            });
            const pub = await tx.publications.insert({
              tenantId,
              documentId: target.id,
              number,
              revisionDocumentId: submitted.id,
              revisionId: submitted.headRevisionId,
              proposalId: q.id,
              authorId: owner.id,
              approverId: other.id,
              rendererVersion: "fixture",
              audit: audit(),
            });
            await tx.query(
              "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
              [target.id, pub.id],
            );
            await tx.audit.append({
              ...audit(),
              resourceId: target.id,
              resourceVersion: (BigInt(current.version) + 1n).toString(),
            });
            if (barrier) {
              barrier.entered.resolve();
              await barrier.release.promise;
            }
            return pub;
          });
        }
        const base = await publish(target, 1),
          copy = await doc(source.id, {
            visibility: "private",
            origin: {
              sourceDocumentId: target.id,
              sourcePublicationId: base.id,
              sourceRevisionId: base.revisionId,
            },
          }),
          barrier = { entered: deferred(), release: deferred() };
        const publishing = publish(copy, 2, barrier);
        await barrier.entered.promise;
        const deleting = deletion.deleteDocument({
          actor: owner,
          documentId: copy.id,
          ifMatch: etag("document", copy),
          requestId: randomUUID(),
        });
        const waitDeadline = Date.now() + 1500;
        for (;;) {
          if (
            (
              await client.query(
                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name='atlas-managed' AND wait_event_type='Lock') AS found",
              )
            ).rows[0].found
          )
            break;
          if (Date.now() > waitDeadline)
            throw Error("Publication/delete barrier not reached");
        }
        barrier.release.resolve();
        const retained = await publishing;
        await assert.rejects(deleting, code("document-in-use"));
        await assert.rejects(
          deletion.deleteDocument({
            actor: owner,
            documentId: copy.id,
            ifMatch: etag("document", copy),
            requestId: randomUUID(),
          }),
          code("document-in-use"),
        );
        await assert.rejects(
          store.transaction(async (tx) => {
            await tx.query(
              "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1",
              [copy.id],
            );
            await tx.audit.append({
              ...audit(),
              resourceId: copy.id,
              resourceVersion: "2",
            });
          }),
          code("invalid-input"),
        );
        const dependent = await doc(source.id, {
          revision: {
            sourceBytes: Buffer.from("title: publication dependent"),
            actorId: owner.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
            dependencies: [
              {
                reference: "source",
                kind: "diagram",
                documentId: copy.id,
                revisionId: copy.headRevisionId,
                contentHash: (
                  await store.read((tx) =>
                    tx.revisions.get(copy.headRevisionId),
                  )
                ).contentHash,
                authority: {
                  type: "publication",
                  publicationId: retained.id,
                  targetDocumentId: target.id,
                },
              },
            ],
          },
        });
        await reads.authoringDocument({
          actor: owner,
          documentId: dependent.id,
        });
        const current = await store.read((tx) => tx.documents.get(target.id)),
          removed = await deletion.deleteDocument({
            actor: owner,
            documentId: target.id,
            ifMatch: etag("document", current),
            requestId: randomUUID(),
          });
        await assert.rejects(
          reads.authoringDocument({ actor: owner, documentId: dependent.id }),
          code("not-found"),
        );
        // Foreign container remains protected even when its target is deleted and pointer is retained.
        await assert.rejects(
          deletion.deleteDocument({
            actor: owner,
            documentId: copy.id,
            ifMatch: etag("document", copy),
            requestId: randomUUID(),
          }),
        );
        const restored = await deletion.restoreDeleted({
          actor: owner,
          documentId: target.id,
          input: {},
          ifMatch: removed.etag,
          requestId: randomUUID(),
        });
        assert.equal(restored.value.publicationId, retained.id);
        await reads.authoringDocument({
          actor: owner,
          documentId: dependent.id,
        });
      },
    );
    await t.test(
      "safe inherited folder subtree move preserves identities; draft contributor exposure denies despite acknowledgment",
      async () => {
        const a = await folder("Inherited subtree", {
            parentId: root.id,
            accessMode: "inherited",
          }),
          b = await folder("Inherited nested", {
            parentId: a.id,
            accessMode: "inherited",
          }),
          d = await doc(b.id);
        // Destination must preserve all source positive principals: root now also owns other.
        const current = await store.read((tx) => tx.folders.get(dest.id));
        await folders.setGrants({
          actor: owner,
          folderId: dest.id,
          input: {
            accessMode: "inherited",
            owners: [selection(owner)],
            grants: [grant(owner)],
          },
          ifMatch: etag("folder", current),
          requestId: randomUUID(),
        });
        const preview = await moves.preview({
          actor: owner,
          kind: "folder",
          resourceId: a.id,
          destinationFolderId: dest.id,
          requestId: randomUUID(),
        });
        const moved = await moves.commit({
          actor: owner,
          kind: "folder",
          resourceId: a.id,
          input: {
            previewId: preview.id,
            destinationFolderId: dest.id,
            expectedDestinationEtag: preview.destinationEtag,
            acknowledgeExposure: false,
          },
          ifMatch: preview.sourceEtag,
          requestId: randomUUID(),
        });
        assert.equal(moved.value.parentId, dest.id);
        assert.equal(
          (await store.read((tx) => tx.documents.get(d.id))).folderId,
          b.id,
        );
        const from = await folder("Reader before"),
          to = await folder("Contributor after"),
          draft = await doc(from.id, {
            revision: {
              sourceBytes: Buffer.from("title: other's draft\n"),
              actorId: other.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: "fixture",
            },
          }),
          mine = await doc(from.id);
        for (const [f, role] of [
          [from, "reader"],
          [to, "contributor"],
        ])
          await folders.setGrants({
            actor: owner,
            folderId: f.id,
            input: {
              accessMode: "restricted",
              owners: [selection(owner)],
              grants: [grant(owner), grant(reader, role)],
            },
            ifMatch: etag("folder", f),
            requestId: randomUUID(),
          });
        const promote = (id) =>
          moves.preview({
            actor: owner,
            kind: "document",
            resourceId: id,
            destinationFolderId: to.id,
            requestId: randomUUID(),
          });
        const commitWith = (p, id, acknowledgeExposure) =>
          moves.commit({
            actor: owner,
            kind: "document",
            resourceId: id,
            input: {
              previewId: p.id,
              destinationFolderId: to.id,
              expectedDestinationEtag: p.destinationEtag,
              acknowledgeExposure,
            },
            ifMatch: p.sourceEtag,
            requestId: randomUUID(),
          });
        // Another person's unpublished draft would become readable by the
        // promoted reader: reported, and refused despite acknowledgment.
        const blocked = await promote(draft.id);
        assert.equal(blocked.blockedRestrictedHistory, true);
        assert.equal(blocked.broadensAccess, true);
        const quiet = await snapshot();
        await assert.rejects(
          commitWith(blocked, draft.id, true),
          code("conflict"),
        );
        assert.deepEqual(await snapshot(), quiet);
        // The mover's own draft may be exposed, but only when acknowledged.
        const own = await promote(mine.id);
        assert.equal(own.blockedRestrictedHistory, false);
        assert.equal(own.broadensAccess, true);
        await assert.rejects(commitWith(own, mine.id, false), code("conflict"));
        assert.equal(
          (await commitWith(own, mine.id, true)).value.folderId,
          to.id,
        );
      },
    );
    await t.test(
      "resumed publication audience is reproved against current source constraints and cannot replay historical ACL",
      async () => {
        async function publishSolo(d) {
          return store.transaction(async (tx) => {
            const q = await tx.proposals.insert({
              tenantId,
              targetDocumentId: d.id,
              submittedDocumentId: d.id,
              submittedRevisionId: d.headRevisionId,
              expectedPublicationId: null,
              authorId: owner.id,
              submittedTitle: d.title,
              submittedKind: d.kind,
              submissionSummary: "Reviewed",
              audit: audit(),
            });
            await tx.query(
              "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=clock_timestamp(),version=version+1 WHERE id=$1",
              [q.id, other.id],
            );
            await tx.audit.append({
              ...audit(other),
              resourceId: q.id,
              resourceVersion: "2",
            });
            const pub = await tx.publications.insert({
              tenantId,
              documentId: d.id,
              number: 1,
              revisionDocumentId: d.id,
              revisionId: d.headRevisionId,
              proposalId: q.id,
              authorId: owner.id,
              approverId: other.id,
              rendererVersion: "fixture",
              audit: audit(),
            });
            await tx.query(
              "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
              [d.id, pub.id],
            );
            await tx.audit.append({
              ...audit(),
              resourceId: d.id,
              resourceVersion: "2",
            });
            return pub;
          });
        }
        const sourceFolder = await folder("Audience source"),
          targetFolder = await folder("Audience target"),
          sourceDoc = await doc(sourceFolder.id);
        await publishSolo(sourceDoc);
        const targetDoc = await doc(targetFolder.id, {
          revision: {
            sourceBytes: Buffer.from("title: audience target"),
            actorId: owner.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
            dependencies: [
              {
                reference: "source",
                kind: "diagram",
                documentId: sourceDoc.id,
                revisionId: sourceDoc.headRevisionId,
                contentHash: (
                  await store.read((tx) =>
                    tx.revisions.get(sourceDoc.headRevisionId),
                  )
                ).contentHash,
              },
            ],
          },
        });
        await publishSolo(targetDoc);
        const current = await store.read((tx) =>
            tx.documents.get(targetDoc.id),
          ),
          removed = await deletion.deleteDocument({
            actor: owner,
            documentId: targetDoc.id,
            ifMatch: etag("document", current),
            requestId: randomUUID(),
          });
        await folders.setGrants({
          actor: owner,
          folderId: targetFolder.id,
          input: {
            accessMode: "restricted",
            owners: [selection(owner)],
            grants: [grant(owner), grant(reader, "reader")],
          },
          ifMatch: etag("folder", targetFolder),
          requestId: randomUUID(),
        });
        const before = await snapshot();
        await assert.rejects(
          deletion.restoreDeleted({
            actor: owner,
            documentId: targetDoc.id,
            input: {},
            ifMatch: removed.etag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "audit insert failure rolls back each mutation, mappings, preview consume, epoch and terminal event clock",
      async () => {
        const d = await doc(),
          tomb = await doc(),
          deleted = await deletion.deleteDocument({
            actor: owner,
            documentId: tomb.id,
            ifMatch: etag("document", tomb),
            requestId: randomUUID(),
          });
        const p = await moves.preview({
          actor: owner,
          kind: "document",
          resourceId: d.id,
          destinationFolderId: dest.id,
          requestId: randomUUID(),
        });
        const current = await store.read((tx) => tx.folders.get(source.id)),
          newObject = randomUUID(),
          pUser = { type: "user", tenantId, objectId: newObject };
        evidence.set(newObject, {
          tenantId,
          objectId: newObject,
          displayName: "Rolled back",
          eligible: true,
          complete: true,
          groupIds: [group],
          verifiedAt: now - 1,
          expiresAt: now + 10000,
          identityVersion: "x",
        });
        await client.query(
          "ALTER TABLE audit ADD CONSTRAINT b2_inject CHECK(action NOT IN('folder.create','folder.manage','document.owner.manage','resource.move','document.delete','document.restore')) NOT VALID",
        );
        const operations = [
          () =>
            folders.create({
              actor: owner,
              input: {
                parentId: root.id,
                name: "Rollback",
                accessMode: "restricted",
                owners: [pUser],
                grants: [{ principal: pUser, role: "folder-owner" }],
              },
              requestId: randomUUID(),
            }),
          () =>
            folders.setGrants({
              actor: owner,
              folderId: source.id,
              input: {
                accessMode: "inherited",
                owners: [selection(owner)],
                grants: [grant(owner), { principal: pUser, role: "reader" }],
              },
              ifMatch: etag("folder", current),
              requestId: randomUUID(),
            }),
          () =>
            folders.setDocumentOwner({
              actor: owner,
              documentId: d.id,
              input: { owner: selection(other) },
              ifMatch: etag("document", d),
              requestId: randomUUID(),
            }),
          () =>
            moves.commit({
              actor: owner,
              kind: "document",
              resourceId: d.id,
              input: {
                previewId: p.id,
                destinationFolderId: dest.id,
                expectedDestinationEtag: p.destinationEtag,
                acknowledgeExposure: false,
              },
              ifMatch: p.sourceEtag,
              requestId: randomUUID(),
            }),
          () =>
            deletion.deleteDocument({
              actor: owner,
              documentId: d.id,
              ifMatch: etag("document", d),
              requestId: randomUUID(),
            }),
          () =>
            deletion.restoreDeleted({
              actor: owner,
              documentId: tomb.id,
              input: {},
              ifMatch: deleted.etag,
              requestId: randomUUID(),
            }),
        ];
        for (const operation of operations) {
          const before = await snapshot();
          await assert.rejects(operation());
          assert.deepEqual(await snapshot(), before);
        }
        await client.query("ALTER TABLE audit DROP CONSTRAINT b2_inject");
        await client.query(
          "ALTER TABLE event_outbox ADD CONSTRAINT b2_outbox_inject CHECK(type<>'document.changed') NOT VALID",
        );
        const before = await snapshot();
        await assert.rejects(
          deletion.deleteDocument({
            actor: owner,
            documentId: d.id,
            ifMatch: etag("document", d),
            requestId: randomUUID(),
          }),
        );
        assert.deepEqual(await snapshot(), before);
        await client.query(
          "ALTER TABLE event_outbox DROP CONSTRAINT b2_outbox_inject",
        );
      },
    );
    await t.test(
      "two actual PG connections serialize preview commits to exactly one mutation",
      async () => {
        const d = await doc(),
          p = await moves.preview({
            actor: owner,
            kind: "document",
            resourceId: d.id,
            destinationFolderId: dest.id,
            requestId: randomUUID(),
          }),
          args = {
            actor: owner,
            kind: "document",
            resourceId: d.id,
            input: {
              previewId: p.id,
              destinationFolderId: dest.id,
              expectedDestinationEtag: p.destinationEtag,
              acknowledgeExposure: false,
            },
            ifMatch: p.sourceEtag,
            requestId: randomUUID(),
          };
        const results = await Promise.allSettled([
          moves.commit(args),
          createMoveServices({ ...settings, store: store2 }).commit({
            ...args,
            requestId: randomUUID(),
          }),
        ]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(
          (await store.read((tx) => tx.documents.get(d.id))).version,
          "2",
        );
      },
    );
    await t.test(
      "shared protected read completes before waiting revoke commits; inverse lock ordering rejects stale command",
      async () => {
        const a = await actor("Race"),
          f = await folder("Race folder"),
          d = await doc(f.id);
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: a.objectId,
              role: "contributor",
            }),
          { policyMutation: true },
        );
        const entered = deferred(),
          release = deferred();
        const holding = store.read(async (tx) => {
          entered.resolve();
          await release.promise;
          return createFactsLoader({ tenantId }).load(tx, {
            actor: a,
            now,
            action: "document.read",
            resource: { kind: "document", id: d.id },
          });
        });
        await entered.promise;
        let done = false;
        const revoke = store2
          .transaction(
            (tx) => tx.sessions.revoke({ id: a.sessionId, now: new Date(now) }),
            { policyMutation: true },
          )
          .then(() => {
            done = true;
          });
        const deadline = Date.now() + 1500;
        for (;;) {
          const waiting = (
            await client.query(
              "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name='atlas-managed' AND wait_event_type='Lock') AS found",
            )
          ).rows[0].found;
          if (waiting) break;
          if (Date.now() > deadline) throw Error("Missing actual lock barrier");
        }
        assert.equal(done, false);
        release.resolve();
        const facts = await holding;
        assert.equal(
          evaluatePolicy({
            facts,
            actor: a,
            now,
            action: "document.read",
            resource: {
              kind: "document",
              id: d.id,
              revisionId: d.headRevisionId,
            },
          }).allowed,
          true,
        );
        await revoke;
        await assert.rejects(
          reads.authoringDocument({ actor: a, documentId: d.id }),
          code("authentication-required"),
        );
        const b = await actor("Inverse"),
          entered2 = deferred(),
          release2 = deferred();
        const exclusive = store.transaction(
          async (tx) => {
            await tx.sessions.revoke({ id: b.sessionId, now: new Date(now) });
            entered2.resolve();
            await release2.promise;
          },
          { policyMutation: true },
        );
        await entered2.promise;
        const waiting = folders.searchPrincipals({
          actor: b,
          folderId: root.id,
          query: "Own",
        });
        release2.resolve();
        await exclusive;
        await assert.rejects(waiting, code("authentication-required"));
      },
    );
    await t.test(
      "G-RESTRICTED-ADMIN root bootstrap and orphan-owner recovery are audited, epoch-advancing and grant no content access",
      async () => {
        tick = now;
        const adminGroup = randomUUID(),
          administrator = {
            ...(await actor("Administrator")),
            groupIds: [group, adminGroup],
          },
          leaver = await actor("Leaver"),
          guest = await actor("Guest");
        for (const a of [administrator, leaver, guest])
          evidence.set(a.objectId, {
            ...a,
            sessionVersion: undefined,
            sessionId: undefined,
          });
        const admins = createFolderServices({
            ...settings,
            administratorEvidence: createGroupAdministratorEvidence({
              tenantId,
              groupObjectId: adminGroup,
            }),
          }),
          history = createHistoryServices({
            store,
            tenantId,
            clock: () => tick,
          });
        const auditRows = async (action) =>
          (
            await client.query(
              "SELECT * FROM audit WHERE action=$1 ORDER BY created_at",
              [action],
            )
          ).rows;
        const rootInput = (o = owner) => ({
          parentId: null,
          name: "Team root",
          accessMode: "restricted",
          owners: [selection(o)],
          grants: [grant(o)],
        });

        // Root bootstrap: refused without checked administrator evidence,
        // before any directory call or write.
        let before = await snapshot(),
          count = calls;
        const unavailable = createFolderServices({
          ...settings,
          administratorEvidence: {
            async check() {
              throw new Error("evidence unavailable");
            },
          },
        });
        for (const [services, who] of [
          [folders, administrator],
          [unavailable, administrator],
          [admins, owner],
          [admins, { ...stranger, deploymentRole: "platform-administrator" }],
        ])
          await assert.rejects(
            services.create({
              actor: who,
              input: rootInput(),
              requestId: randomUUID(),
            }),
            code("forbidden"),
          );
        assert.equal(calls, count);
        assert.deepEqual(await snapshot(), before);
        // An ineligible selected owner is refused without a write.
        refused.add(guest.objectId);
        await assert.rejects(
          admins.create({
            actor: administrator,
            input: rootInput(guest),
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);

        const top = await admins.create({
          actor: administrator,
          input: rootInput(owner),
          requestId: randomUUID(),
        });
        validateManagedModel("Folder", top.value);
        assert.equal(top.value.parentId, null);
        assert.deepEqual(top.value.ownerIds, [owner.id]);
        let after = await snapshot();
        assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
        assert.equal(Number(after.audit), Number(before.audit) + 1);
        const [rootAudit] = await auditRows("admin.folder.root.create");
        assert.equal(rootAudit.resource_id, top.value.id);
        assert.equal(rootAudit.actor_id, administrator.id);
        assert.deepEqual(rootAudit.details, {
          authority: "administrator-group",
        });
        // The administrator who created it has no access to it.
        await assert.rejects(
          reads.folder({ actor: administrator, folderId: top.value.id }),
          code("not-found"),
        );
        assert.equal(
          (await reads.folder({ actor: owner, folderId: top.value.id })).value
            .id,
          top.value.id,
        );

        // A restricted child whose only explicit owner leaves the company.
        const orphan = await store.transaction(
          (tx) =>
            tx.folders.create({
              parentId: top.value.id,
              name: "Orphan",
              accessMode: "restricted",
              ownerIds: [leaver.id],
              grants: [grant(leaver), grant(reader, "reader")],
              tenantId,
              audit: audit(leaver),
            }),
          { policyMutation: true },
        );
        const content = await doc(orphan.id);
        const readerGrant = (
          await store.read((tx) => tx.grants.list(orphan.id))
        ).find((g) => g.objectId === reader.objectId);
        const recover = (services, who, newOwnerId, ifMatch) =>
          services.reassignOrphanOwner({
            actor: who,
            folderId: orphan.id,
            input: {
              reason: "Owner left the company",
              ticketReference: "HR-1234",
              newOwnerId,
            },
            ifMatch,
            requestId: randomUUID(),
          });
        let orphanTag = etag("folder", orphan);
        // Parent (root) ownership never reaches the restricted child.
        await assert.rejects(
          reads.folder({ actor: owner, folderId: orphan.id }),
          code("not-found"),
        );

        // Non-administrators and the unconfigured seam learn nothing.
        before = await snapshot();
        count = calls;
        for (const [services, who] of [
          [admins, owner],
          [admins, reader],
          [folders, administrator],
          [admins, { ...stranger, deploymentRole: "platform-administrator" }],
        ])
          await assert.rejects(
            recover(services, who, other.id, orphanTag),
            code("not-found"),
          );
        assert.equal(calls, count);
        // Still-eligible owner: not orphaned.
        await assert.rejects(
          recover(admins, administrator, other.id, orphanTag),
          code("conflict"),
        );
        // Unknown owner standing (directory outage) fails closed.
        offline.add(leaver.objectId);
        await assert.rejects(
          recover(admins, administrator, other.id, orphanTag),
          code("unavailable"),
        );
        offline.delete(leaver.objectId);
        // A 404 without Graph's not-found code is an outage, not a deletion.
        deleted.set(leaver.objectId, { error: { code: "Forbidden" } });
        await assert.rejects(
          recover(admins, administrator, other.id, orphanTag),
          code("unavailable"),
        );
        // Deleted from the directory (Graph 404 Request_ResourceNotFound):
        // the former owner is ineligible, so recovery may proceed below.
        deleted.set(leaver.objectId, {
          error: { code: "Request_ResourceNotFound", message: "deleted" },
        });
        // Guest/ineligible assignee and self-assignment are refused.
        await assert.rejects(
          recover(admins, administrator, guest.id, orphanTag),
          code("not-found"),
        );
        await assert.rejects(
          recover(admins, administrator, administrator.id, orphanTag),
          code("forbidden"),
        );
        assert.deepEqual(await snapshot(), before);
        assert.equal((await auditRows("admin.folder.owner.recover")).length, 0);

        // A concurrent policy change makes the administrator's precondition
        // stale; nothing is written by the refused recovery.
        const changed = await store.transaction(
          (tx) =>
            tx.folders.replacePolicy({
              id: orphan.id,
              expectedVersion: String(orphan.version),
              accessMode: "restricted",
              ownerIds: [leaver.id],
              grants: [grant(leaver), grant(reader, "reader")],
              tenantId,
              audit: audit(owner, "fixture.concurrent"),
            }),
          { policyMutation: true },
        );
        before = await snapshot();
        await assert.rejects(
          recover(admins, administrator, other.id, orphanTag),
          code("precondition-failed"),
        );
        assert.deepEqual(await snapshot(), before);
        orphanTag = etag("folder", changed);

        // Two racing recoveries on one ETag: exactly one commits.
        const results = await Promise.allSettled([
          recover(admins, administrator, other.id, orphanTag),
          recover(admins, administrator, reader.id, orphanTag),
        ]);
        const won = results.filter((r) => r.status === "fulfilled");
        assert.equal(won.length, 1);
        assert.equal(
          results.find((r) => r.status === "rejected").reason.code,
          "precondition-failed",
        );
        const result = won[0].value.value,
          newOwner = result.newOwnerId === other.id ? other : reader;
        validateManagedModel("Recovery", result);
        assert.equal(result.resourceId, orphan.id);
        assert.equal(result.actorId, administrator.id);
        assert.equal(result.ticketReference, "HR-1234");
        after = await snapshot();
        assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
        assert.equal(Number(after.audit), Number(before.audit) + 1);
        const rows = await auditRows("admin.folder.owner.recover");
        assert.equal(rows.length, 1);
        assert.equal(rows[0].resource_id, orphan.id);
        assert.equal(rows[0].actor_id, administrator.id);
        assert.deepEqual(rows[0].details, {
          recoveryId: result.id,
          kind: "orphan-owner-reassignment",
          authority: "administrator-group",
          reason: "Owner left the company",
          ticketReference: "HR-1234",
          formerOwnerIds: [leaver.id],
          newOwnerId: newOwner.id,
        });
        const recovered = await store.read((tx) => tx.folders.get(orphan.id));
        assert.equal(
          recovered.access_mode ?? recovered.accessMode,
          "restricted",
        );
        assert.deepEqual(recovered.ownerIds, [newOwner.id]);
        const grantsAfter = await store.read((tx) => tx.grants.list(orphan.id));
        assert.equal(
          grantsAfter.some((g) => g.objectId === leaver.objectId),
          false,
        );
        assert.equal(
          grantsAfter.find((g) => g.objectId === newOwner.objectId).role,
          "folder-owner",
        );
        if (newOwner === other)
          assert.deepEqual(
            grantsAfter.find((g) => g.objectId === reader.objectId),
            readerGrant,
          );
        assert.equal(grantsAfter.length, newOwner === other ? 2 : 1);
        assert.equal(
          won[0].value.etag,
          aggregateEtag({
            tenantId,
            kind: "folder",
            id: orphan.id,
            version: recovered.version,
          }),
        );
        // Now no longer orphaned: a repeat is a conflict, without writes.
        before = await snapshot();
        await assert.rejects(
          recover(admins, administrator, stranger.id, won[0].value.etag),
          code("conflict"),
        );
        assert.deepEqual(await snapshot(), before);

        // The administrator still cannot read the folder, its content or
        // history; the parent owner still cannot either. The new owner can.
        for (const who of [administrator, owner]) {
          await assert.rejects(
            reads.folder({ actor: who, folderId: orphan.id }),
            code("not-found"),
          );
          await assert.rejects(
            reads.authoringDocument({ actor: who, documentId: content.id }),
            code("not-found"),
          );
          await assert.rejects(
            history.revision({
              actor: who,
              documentId: content.id,
              revisionId: content.headRevisionId,
            }),
            code("not-found"),
          );
          await assert.rejects(
            reads.scan({
              actor: who,
              collection: "documents",
              filters: { visibility: "shared", folderId: orphan.id },
              position: null,
              limit: 10,
            }),
            code("not-found"),
          );
        }
        assert.equal(
          (await reads.folder({ actor: newOwner, folderId: orphan.id })).value
            .id,
          orphan.id,
        );
        assert.equal(
          (
            await reads.authoringDocument({
              actor: newOwner,
              documentId: content.id,
            })
          ).id,
          content.id,
        );
        deleted.delete(leaver.objectId);
        refused.delete(guest.objectId);
      },
    );
  } finally {
    await store?.close();
    await store2?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
