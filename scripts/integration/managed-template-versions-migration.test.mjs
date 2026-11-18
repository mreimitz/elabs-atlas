import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { PERSONAL_ROOT_AUDIT_ACTION } from "../../server/managed/folder-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  NO_MIGRATION,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * The template versions migration (DG-228 D5, RS-18 P26 and P38), on
 * PostgreSQL. A fresh database migrated to the current schema holds, through
 * the real store, a brand template (kind `story-template`) and a story (kind
 * `story`), each with an approved publication. Then:
 * - `story_publication_templates` takes the story publication's template
 *   record only in the publication's creating transaction (a later
 *   transaction is refused as sealed, 23514), refuses an invalid version or a
 *   story naming itself as its template (23514), and refuses every update,
 *   delete and truncate;
 * - `template_migration_diagnostics` takes 100 diagnostic objects, refuses
 *   101, a non-object element, a non-array and a total below the stored
 *   count (23514), refuses a second row for the same story and publication
 *   (23505), and refuses update and delete;
 * - `notification_entries` takes `template-published` and
 *   `template-migration` with the part shape, refuses either without the part
 *   columns or with a proposal (23514), refuses an unknown event (23514) and
 *   refuses a second entry for the same person, story, publication and event
 *   (23505);
 * - `template_review_stories` takes positions 0 to 4, refuses 5 (23514) and
 *   the same story twice (23505), and refuses update and delete;
 * - the runtime-facing checks and triggers exist under their names, and a
 *   rerun applies nothing.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const HOUR_MS = 60 * 60 * 1000;
/** Found by its name, so the test follows a renumbering at landing. */
const FILE = MIGRATION_FILES.find((name) =>
  /^\d{3}-template-versions\.sql$/.test(name),
);
const TABLES = [
  "story_publication_templates",
  "template_migration_diagnostics",
  "template_review_stories",
];
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

/** Asserts that `sql` is refused with the PostgreSQL error `code`. */
async function refused(db, sql, values, code, message) {
  await assert.rejects(
    db.query(sql, values),
    (error) => {
      assert.equal(error.code, code, `${message}: ${error.message}`);
      return true;
    },
    message,
  );
}

test("the template versions migration adds sealed, append-only template records and the two template inbox events", async (t) => {
  assert.ok(FILE, "the template versions migration exists");
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_template_versions_mig_${randomUUID().replaceAll("-", "")}`;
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

  // The tables exist, every one with both immutability triggers, and the
  // approval record also with the publication seal.
  const triggers = (
    await db.query(
      `SELECT c.relname AS table, t.tgname AS name
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relname = ANY($1)
        ORDER BY c.relname, t.tgname`,
      [TABLES],
    )
  ).rows.map((row) => `${row.table}.${row.name}`);
  assert.deepEqual(triggers, [
    "story_publication_templates.immutable_record",
    "story_publication_templates.immutable_truncate",
    "story_publication_templates.sealed_template",
    "template_migration_diagnostics.immutable_record",
    "template_migration_diagnostics.immutable_truncate",
    "template_review_stories.immutable_record",
    "template_review_stories.immutable_truncate",
  ]);
  const checks = (
    await db.query(
      `SELECT c.relname AS table, count(*)::int AS checks
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE k.contype = 'c' AND c.relname = ANY($1)
        GROUP BY c.relname ORDER BY c.relname`,
      [TABLES],
    )
  ).rows.map((row) => [row.table, row.checks]);
  // The diagnostics table has four checks of its own and, from migration 083
  // (DG-326), a fifth on its `outcome` column.
  assert.deepEqual(checks, [
    ["story_publication_templates", 3],
    ["template_migration_diagnostics", 5],
    ["template_review_stories", 1],
  ]);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM pg_indexes WHERE indexname='notification_entries_template'",
      )
    ).rows[0].n,
    1,
  );

  // Fixtures through the real store: a template and a story, each published.
  const now = Date.now();
  const person = (displayName) =>
    store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
  const subject = await person("Bob");
  const approver = await person("Erin");
  await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: sha(opaque()),
      csrfHash: sha(opaque()),
      absoluteExpiresAt: new Date(now + HOUR_MS),
      idleExpiresAt: new Date(now + HOUR_MS),
    }),
  );
  const audit = (action) => ({
    actorId: subject.id,
    action,
    requestId: randomUUID(),
    details: {},
  });
  const root = await store.transaction(
    async (tx) =>
      (
        await tx.folders.createPersonalRoot({
          ownerId: subject.id,
          grants: [
            {
              id: randomUUID(),
              role: "folder-owner",
              principal: { tenantId, type: "user", objectId: subject.objectId },
            },
          ],
          tenantId,
          audit: audit(PERSONAL_ROOT_AUDIT_ACTION),
        })
      ).value,
    { policyMutation: true },
  );
  const stored = (tx, title, kind, text) =>
    tx.documents.createWithRevision({
      folderId: root.id,
      ownerId: subject.id,
      title,
      kind,
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(text),
        actorId: subject.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: audit("template-versions-migration.fixture"),
    });
  const [template, story, other] = await store.transaction(async (tx) => [
    await stored(tx, "House brand", "story-template", "template: house\n"),
    await stored(tx, "Deck", "story", "# Deck\n"),
    await stored(tx, "Other deck", "story", "# Other\n"),
  ]);
  const headOf = async (documentId) =>
    (
      await db.query(
        "SELECT r.id FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0].id;
  const templateHead = await headOf(template.id);
  const storyHead = await headOf(story.id);
  const otherHead = await headOf(other.id);
  const RECORD =
    "INSERT INTO story_publication_templates(publication_id,document_id,template_document_id,template_publication_id,template_name,template_version,pinned) VALUES($1,$2,$3,$4,$5,$6,$7)";
  /**
   * Approves and publishes `doc` at `head` in one transaction; `inside` runs
   * in that same transaction after the publication row exists.
   */
  const publish = (doc, head, inside = async () => {}) =>
    store.transaction(async (tx) => {
      const proposal = await tx.proposals.insert({
        tenantId,
        submittedTitle: doc.title,
        submittedKind: doc.kind,
        submissionSummary: "",
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: head,
        expectedPublicationId: null,
        authorId: subject.id,
        audit: audit("template-versions-migration.proposal"),
      });
      await tx.query(
        "UPDATE proposals SET status='approved',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',version=version+1 WHERE id=$1",
        [proposal.id, approver.id],
      );
      await tx.audit.append({
        ...audit("template-versions-migration.approve"),
        resourceId: proposal.id,
        resourceVersion: "2",
      });
      const publication = await tx.publications.insert({
        tenantId,
        documentId: doc.id,
        number: 1,
        revisionDocumentId: doc.id,
        revisionId: head,
        proposalId: proposal.id,
        authorId: subject.id,
        approverId: approver.id,
        rendererVersion: "fixture",
        audit: audit("template-versions-migration.publish"),
      });
      await inside(tx, publication.id);
      return { id: publication.id, proposalId: proposal.id };
    });
  const templatePublication = await publish(template, templateHead);

  // The approval record: refused where the version or the template is wrong
  // (each in its own aborted transaction), taken in the creating transaction.
  for (const [version, templateId, message] of [
    ["1.2", template.id, "a version that is not semver"],
    ["01.2.3", template.id, "a version with a leading zero"],
    ["1.2.3", story.id, "the story as its own template"],
  ])
    await assert.rejects(
      publish(story, storyHead, (tx, publicationId) =>
        tx.query(RECORD, [
          publicationId,
          story.id,
          templateId,
          templateId === story.id ? publicationId : templatePublication.id,
          "house",
          version,
          false,
        ]),
      ),
      (error) => {
        // The store maps a refused check to invalid-input; the cause is
        // PostgreSQL's own error.
        assert.equal(error.code, "invalid-input", message);
        assert.equal(error.cause?.code, "23514", message);
        return true;
      },
      message,
    );
  const storyPublication = await publish(
    story,
    storyHead,
    (tx, publicationId) =>
      tx.query(RECORD, [
        publicationId,
        story.id,
        template.id,
        templatePublication.id,
        "house",
        "1.2.3",
        true,
      ]),
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT document_id,template_document_id,template_publication_id,template_name,template_version,pinned FROM story_publication_templates WHERE publication_id=$1",
        [storyPublication.id],
      )
    ).rows,
    [
      {
        document_id: story.id,
        template_document_id: template.id,
        template_publication_id: templatePublication.id,
        template_name: "house",
        template_version: "1.2.3",
        pinned: true,
      },
    ],
  );
  // After commit the publication is sealed: a later record is refused, and
  // the one that exists never changes.
  const otherPublication = await publish(other, otherHead);
  await refused(
    db,
    RECORD,
    [
      otherPublication.id,
      other.id,
      template.id,
      templatePublication.id,
      "house",
      "1.2.3",
      false,
    ],
    "23514",
    "a template record after the publication's transaction",
  );
  await refused(
    db,
    "UPDATE story_publication_templates SET pinned=false WHERE publication_id=$1",
    [storyPublication.id],
    "23514",
    "an update of the template record",
  );
  await refused(
    db,
    "DELETE FROM story_publication_templates WHERE publication_id=$1",
    [storyPublication.id],
    "23514",
    "a delete of the template record",
  );
  await refused(
    db,
    "TRUNCATE story_publication_templates",
    [],
    "23514",
    "a truncate of the template records",
  );

  // Migration diagnostics: at most 100 objects, never more than the total.
  const DIAGNOSTICS =
    "INSERT INTO template_migration_diagnostics(publication_id,template_document_id,document_id,revision_id,valid,diagnostic_total,diagnostics) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)";
  const diagnostic = (index) => ({
    slide: `slide-${index}`,
    severity: "error",
    message: `Layout ${index} is gone`,
  });
  const many = (count) =>
    JSON.stringify(Array.from({ length: count }, (_, i) => diagnostic(i)));
  const row = (documentId, revisionId, total, diagnostics) => [
    templatePublication.id,
    template.id,
    documentId,
    revisionId,
    total === 0,
    total,
    diagnostics,
  ];
  for (const [values, message] of [
    [row(story.id, storyHead, 101, many(101)), "101 diagnostics"],
    [row(story.id, storyHead, 2, '[{"slide":"a"},"text"]'), "a string"],
    [row(story.id, storyHead, 1, '{"slide":"a"}'), "an object, not an array"],
    [row(story.id, storyHead, 99, many(100)), "a total below the count"],
    [row(story.id, storyHead, -1, "[]"), "a negative total"],
    [row(template.id, templateHead, 0, "[]"), "the template as its own story"],
  ])
    await refused(db, DIAGNOSTICS, values, "23514", message);
  await db.query(DIAGNOSTICS, row(story.id, storyHead, 250, many(100)));
  await db.query(DIAGNOSTICS, row(other.id, otherHead, 0, "[]"));
  await refused(
    db,
    DIAGNOSTICS,
    row(story.id, storyHead, 0, "[]"),
    "23505",
    "a second diagnostics row for the same story and publication",
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT document_id,valid,diagnostic_total,jsonb_array_length(diagnostics)::int AS kept FROM template_migration_diagnostics ORDER BY diagnostic_total DESC",
      )
    ).rows,
    [
      { document_id: story.id, valid: false, diagnostic_total: 250, kept: 100 },
      { document_id: other.id, valid: true, diagnostic_total: 0, kept: 0 },
    ],
  );
  await refused(
    db,
    "UPDATE template_migration_diagnostics SET valid=true WHERE document_id=$1",
    [story.id],
    "23514",
    "an update of a diagnostics row",
  );
  await refused(
    db,
    "DELETE FROM template_migration_diagnostics WHERE document_id=$1",
    [story.id],
    "23514",
    "a delete of a diagnostics row",
  );

  // The two template inbox events take the part shape and nothing else.
  const ENTRY =
    "INSERT INTO notification_entries(id,recipient_id,document_id,part_document_id,event,publication_id,proposal_id,actor_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7)";
  for (const event of ["template-published", "template-migration"]) {
    await db.query(ENTRY, [
      subject.id,
      story.id,
      template.id,
      event,
      templatePublication.id,
      null,
      null,
    ]);
    await refused(
      db,
      ENTRY,
      [subject.id, story.id, null, event, null, null, null],
      "23514",
      `${event} without the part columns`,
    );
    await refused(
      db,
      ENTRY,
      [
        subject.id,
        other.id,
        template.id,
        event,
        templatePublication.id,
        templatePublication.proposalId,
        approver.id,
      ],
      "23514",
      `${event} with a proposal`,
    );
    await refused(
      db,
      ENTRY,
      [
        subject.id,
        story.id,
        template.id,
        event,
        templatePublication.id,
        null,
        null,
      ],
      "23505",
      `a second ${event} entry for the same person, story and publication`,
    );
  }
  await refused(
    db,
    ENTRY,
    [
      subject.id,
      story.id,
      template.id,
      "template-archived",
      templatePublication.id,
      null,
      null,
    ],
    "23514",
    "an unknown template event",
  );
  // An older part event keeps its shape and may repeat.
  for (let i = 0; i < 2; i += 1)
    await db.query(ENTRY, [
      subject.id,
      story.id,
      template.id,
      "part-republished",
      templatePublication.id,
      null,
      null,
    ]);
  assert.deepEqual(
    (
      await db.query(
        "SELECT event,count(*)::int AS n FROM notification_entries WHERE recipient_id=$1 GROUP BY event ORDER BY event",
        [subject.id],
      )
    ).rows,
    [
      { event: "part-republished", n: 2 },
      { event: "template-migration", n: 1 },
      { event: "template-published", n: 1 },
    ],
  );

  // A template proposal's review stories: positions 0 to 4, each story once.
  const REVIEW =
    "INSERT INTO template_review_stories(proposal_id,position,document_id) VALUES($1,$2,$3)";
  await db.query(REVIEW, [templatePublication.proposalId, 0, story.id]);
  await db.query(REVIEW, [templatePublication.proposalId, 4, other.id]);
  await refused(
    db,
    REVIEW,
    [templatePublication.proposalId, 5, randomUUID()],
    "23514",
    "a sixth review story",
  );
  await refused(
    db,
    REVIEW,
    [templatePublication.proposalId, -1, randomUUID()],
    "23514",
    "a negative position",
  );
  await refused(
    db,
    REVIEW,
    [templatePublication.proposalId, 1, story.id],
    "23505",
    "the same story twice",
  );
  await refused(
    db,
    REVIEW,
    [templatePublication.proposalId, 0, randomUUID()],
    "23505",
    "a taken position",
  );
  await refused(
    db,
    "UPDATE template_review_stories SET position=1 WHERE document_id=$1",
    [story.id],
    "23514",
    "an update of a review story",
  );
  await refused(
    db,
    "DELETE FROM template_review_stories WHERE document_id=$1",
    [story.id],
    "23514",
    "a delete of a review story",
  );

  // No privilege for PUBLIC on any of the three tables.
  assert.deepEqual(
    (
      await db.query(
        `SELECT table_name FROM information_schema.role_table_grants
          WHERE grantee='PUBLIC' AND table_name = ANY($1)`,
        [TABLES],
      )
    ).rows,
    [],
  );

  // A rerun applies nothing.
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    NO_MIGRATION,
  );
});
