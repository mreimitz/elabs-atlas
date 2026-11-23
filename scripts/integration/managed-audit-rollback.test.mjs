import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import {
  createApiKeyServices,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-64 step 4 ("test failed audit persistence and transaction integrity") on PostgreSQL. The
 * audit row of a command is written inside the command's own transaction
 * (repositories/platform.mjs `audit.append`); when the database refuses that row, nothing of
 * the command may stay. A test-only trigger on `audit` refuses every insert while it is armed,
 * so the failure is the database's own, at the audit insert, through the real service and the
 * real transaction. For each command (a folder grant change, a folder access-mode change, an
 * administrator role change, a suspension, an API key create, an API key revoke, a publication
 * approval):
 *
 * - armed: the service answers the store's unavailable refusal (`store-unavailable`, public 503
 *   `service-unavailable`), the refusal comes from the audit insert, and a fingerprint of every
 *   table in the schema is byte-identical before and after;
 * - disarmed, the same command then succeeds, changes the state and writes its audit row, so the
 *   unchanged fingerprint is not an artefact of a command that does nothing.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const pepper = Buffer.alloc(32, 11);
const diagram = `diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n`;
const REFUSAL = "atlas test: audit storage refused";

test("a command whose audit row cannot be stored changes nothing, on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_audit_rollback_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  // The refusal: a BEFORE INSERT trigger on audit that raises while a row of the control
  // table is present. Created after the migration, in this test's own database only; the
  // control table lives in its own schema so the fingerprint below never sees it.
  await db.query(`CREATE SCHEMA atlas_test`);
  await db.query(`CREATE TABLE atlas_test.audit_refusal (armed boolean)`);
  await db.query(`
    CREATE FUNCTION atlas_test.refuse_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM atlas_test.audit_refusal) THEN
        RAISE EXCEPTION '${REFUSAL}: %', NEW.action;
      END IF;
      RETURN NEW;
    END $$`);
  await db.query(`
    CREATE TRIGGER atlas_test_refuse_audit BEFORE INSERT ON public.audit
    FOR EACH ROW EXECUTE FUNCTION atlas_test.refuse_audit()`);
  const arm = () =>
    db.query("INSERT INTO atlas_test.audit_refusal VALUES (true)");
  const disarm = () => db.query("DELETE FROM atlas_test.audit_refusal");

  /** Every base table of the schema, each as an order-independent digest of its rows. */
  const tables = (
    await db.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`,
    )
  ).rows.map((r) => r.table_name);
  assert.ok(tables.includes("audit") && tables.length > 20, tables.join());
  async function fingerprint() {
    const out = {};
    for (const table of tables) {
      const { rows } = await db.query(
        `SELECT count(*)::text AS n,
                coalesce(md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))), '') AS h
           FROM public.${pg.escapeIdentifier(table)} t`,
      );
      out[table] = `${rows[0].n}:${rows[0].h}`;
    }
    return out;
  }
  const changedTables = (before, after) =>
    tables.filter((table) => before[table] !== after[table]);
  const auditCount = async (action) =>
    Number(
      (
        await db.query("SELECT count(*) AS n FROM audit WHERE action=$1", [
          action,
        ])
      ).rows[0].n,
    );
  /** The refusal reached the caller as the store's outage, and it came from the audit insert. */
  function assertAuditRefusal(error, action) {
    assert.equal(error?.name, "StoreError", String(error?.stack ?? error));
    assert.equal(error.code, "store-unavailable");
    const mapped = publicError(error);
    assert.equal(mapped.status, 503);
    assert.equal(mapped.code, "service-unavailable");
    let cause = error,
      found = false;
    while (cause) {
      if (String(cause.message ?? "").includes(`${REFUSAL}: ${action}`))
        found = true;
      cause = cause.cause;
    }
    assert.ok(found, `the audit insert of ${action} refused it`);
  }
  /**
   * `command` armed: refused, nothing changed. Then disarmed: it succeeds, writes one more
   * `action` audit row and changes `expectChanged` (each a table that must differ). With
   * `rows(result)`, the audit rows it writes are exactly those `[action, resourceId]` pairs
   * instead (in any order), and no other audit row.
   */
  async function audited(action, command, expectChanged, { rows } = {}) {
    const before = await fingerprint();
    const auditsBefore = await auditCount(action);
    const idsBefore = new Set(
      (await db.query("SELECT id FROM audit")).rows.map((row) => row.id),
    );
    await arm();
    let error;
    try {
      await command();
    } catch (caught) {
      error = caught;
    } finally {
      await disarm();
    }
    assert.ok(error, `${action} was refused`);
    assertAuditRefusal(error, action);
    const after = await fingerprint();
    assert.deepEqual(changedTables(before, after), [], "no table changed");
    assert.deepEqual(after, before);
    // The same command, with the audit stored: it is real and changes the state.
    const result = await command();
    const done = await fingerprint();
    for (const table of ["audit", ...expectChanged])
      assert.ok(
        changedTables(before, done).includes(table),
        `${table} changed once audited`,
      );
    if (rows) {
      const pairs = (list) =>
        list.map((pair) => pair.join(" ")).sort((a, b) => a.localeCompare(b));
      const written = (
        await db.query("SELECT id, action, resource_id FROM audit")
      ).rows
        .filter((row) => !idsBefore.has(row.id))
        .map((row) => [row.action, row.resource_id]);
      assert.deepEqual(
        pairs(written),
        pairs(await rows(result)),
        `the ${action} audit rows`,
      );
    } else
      assert.equal(
        (await auditCount(action)) - auditsBefore,
        1,
        `the ${action} audit is written`,
      );
    return result;
  }

  // People with real browser sessions; the directory knows each of them.
  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    await db.query(
      `UPDATE sessions SET eligibility_checked_at=clock_timestamp(),
              eligibility_identity_version='1', eligibility_group_ids=$2
        WHERE id=$1`,
      [session.id, JSON.stringify(groupIds)],
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const credentialRevocations = registerApiKeyRevocation(
    createCredentialRevocations(),
  );
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices({ ...settings, ...compatibility });
  const adminServices = createAdminServices({
    ...settings,
    directory,
    credentialRevocations,
  });
  const apiKeys = createApiKeyServices({
    ...settings,
    pepper,
    credentialRevocations,
  });

  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    gail = await employee("Gail", [adminGroup]),
    rita = await employee("Rita"),
    sam = await employee("Sam"),
    kay = await employee("Kay");

  const userGrant = (actor, role) => ({
    principal: { type: "user", objectId: actor.objectId, tenantId },
    role,
  });
  const owners = [pat, dave].map((o) => ({
    type: "user",
    objectId: o.objectId,
    tenantId,
  }));
  const folderEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });
  const ownerGrants = [
    userGrant(pat, "folder-owner"),
    userGrant(dave, "folder-owner"),
  ];
  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const actor of [pat, dave])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: actor.objectId,
          role: "folder-owner",
        });
      return f;
    },
    { policyMutation: true },
  );

  await t.test("a folder grant change", async () => {
    await audited(
      "folder.manage",
      async () =>
        folders.setGrants({
          actor: pat,
          folderId: desk.id,
          input: {
            accessMode: "restricted",
            owners,
            grants: [...ownerGrants, userGrant(rita, "reader")],
          },
          ifMatch: await folderEtag(desk.id),
          requestId: randomUUID(),
        }),
      ["folder_grants", "folders"],
    );
    assert.equal(
      (
        await db.query(
          "SELECT role FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
          [desk.id, rita.objectId],
        )
      ).rows[0]?.role,
      "reader",
    );
  });

  await t.test("a folder access-mode change", async () => {
    // A subfolder of Desk that inherits its access, made restricted to the owners alone.
    const inner = (
      await folders.create({
        actor: pat,
        input: {
          parentId: desk.id,
          name: "Inner",
          accessMode: "inherited",
          owners,
          grants: ownerGrants,
        },
        requestId: randomUUID(),
      })
    ).value;
    await audited(
      "folder.manage",
      async () =>
        folders.setGrants({
          actor: pat,
          folderId: inner.id,
          input: {
            accessMode: "restricted",
            owners,
            grants: ownerGrants,
            acknowledgeLockout: true,
          },
          ifMatch: await folderEtag(inner.id),
          requestId: randomUUID(),
        }),
      ["folders"],
    );
    assert.equal(
      (
        await db.query("SELECT access_mode FROM folders WHERE id=$1", [
          inner.id,
        ])
      ).rows[0].access_mode,
      "restricted",
    );
  });

  await t.test("an administrator role change", async () => {
    const etag = async () =>
      (await adminServices.getUser({ actor: gail, subjectId: sam.id })).etag;
    const result = await audited(
      "admin.role.grant",
      async () =>
        adminServices.setAdministrator({
          actor: gail,
          subjectId: sam.id,
          input: { granted: true },
          ifMatch: await etag(),
          requestId: randomUUID(),
        }),
      ["subjects"],
    );
    assert.equal(result.value.administrator.atlas, true);
  });

  await t.test("a suspension", async () => {
    const result = await audited(
      "admin.user.suspend",
      async () =>
        adminServices.suspend({
          actor: gail,
          subjectId: kay.id,
          input: { reason: "Audit rollback test" },
          ifMatch: (
            await adminServices.getUser({ actor: gail, subjectId: kay.id })
          ).etag,
          requestId: randomUUID(),
        }),
      ["subjects", "sessions"],
    );
    assert.equal(result.value.status, "suspended");
  });

  let keyId;
  await t.test("an API key create", async () => {
    const created = await audited(
      "api-key.create",
      () =>
        apiKeys.create({
          actor: rita,
          input: { name: "Rollback key", validity: "30d" },
          requestId: randomUUID(),
        }),
      ["api_keys"],
    );
    keyId = created.key.id;
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM api_keys WHERE subject_id=$1",
          [rita.id],
        )
      ).rows[0].n,
      1,
      "one key, the audited one",
    );
  });

  await t.test("an API key revoke", async () => {
    assert.ok(keyId, "the key of the create case");
    await audited(
      "api-key.revoke",
      () => apiKeys.revoke({ actor: rita, keyId, requestId: randomUUID() }),
      ["api_keys"],
    );
    const { rows } = await db.query(
      "SELECT revoked_at FROM api_keys WHERE id=$1",
      [keyId],
    );
    assert.notEqual(rows[0].revoked_at, null);
  });

  await t.test("a publication approval", async () => {
    const doc = (
      await content.create({
        actor: pat,
        input: {
          folderId: desk.id,
          title: "Shop",
          kind: "diagram",
          yaml: diagram,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
    const head = (
      await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
        doc.id,
      ])
    ).rows[0].head_revision_id;
    const proposal = await review.submit({
      actor: pat,
      input: {
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    const idempotencyKey = randomUUID();
    await audited(
      "publication.approve",
      async () =>
        review.approve({
          actor: dave,
          proposalId: proposal.id,
          input: {
            expectedPublicationId: null,
            submittedRevisionId: head,
            comment: "Approved.",
          },
          ifMatch: (
            await review.proposal({ actor: dave, proposalId: proposal.id })
          ).etag,
          idempotencyKey,
          requestId: randomUUID(),
        }),
      ["publications", "documents", "proposals"],
      // An approval audits the proposal, the new publication and the document, nothing else.
      {
        rows: async () => {
          const { rows: published } = await db.query(
            "SELECT publication_id FROM documents WHERE id=$1",
            [doc.id],
          );
          return [
            ["publication.approve", proposal.id],
            ["publication.approve", published[0].publication_id],
            ["publication.approve", doc.id],
          ];
        },
      },
    );
    const { rows } = await db.query(
      "SELECT publication_id FROM documents WHERE id=$1",
      [doc.id],
    );
    assert.notEqual(rows[0].publication_id, null, "published once audited");
  });
});
