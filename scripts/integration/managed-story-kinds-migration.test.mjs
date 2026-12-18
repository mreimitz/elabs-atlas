import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { ASSET_KIND_IDS } from "../../server/managed/asset-kinds.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { PERSONAL_ROOT_AUDIT_ACTION } from "../../server/managed/folder-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  NO_MIGRATION,
  addFixtureAccessMarks,
  dropFixtureAccessMarks,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * The story kinds migration (DG-287, RS-26 study 9), on PostgreSQL. A
 * database stopped just before it holds, through the real store, a
 * Presentation (kind `presentation`), a brand template (kind
 * `presentation-template`), a product whose head pins the Presentation
 * (pin kind `presentation`, indexed in reference_edges), a submitted
 * proposal of the Presentation and a published one of the template (their
 * proposal and publication display rows) and a folder request whose item is
 * the Presentation, so every renamed column holds a row. After the full
 * migration: exactly this migration applies, recorded with the file's
 * checksum, and the earlier ones keep theirs; no stored kind, pin kind or
 * reference edge kind names a former kind any more, the same rows carry
 * `story` and `story-template`, and their ids, titles and head revisions are
 * unchanged; every kind check takes the registry's kinds and refuses the
 * former names (23514); the immutable-record and document triggers are on
 * again; a `story` pin passes the exact-source trigger only for a story; a
 * rerun applies nothing.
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
  /^\d{3}-story-kinds\.sql$/.test(name),
);
const FORMER = ["presentation", "presentation-template"];
const migrationsDirectory = new URL(
  "../../server/managed/migrations/",
  import.meta.url,
);
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const sorted = (values) => [...values].sort();
/** Every stored kind column: table, column, its check. */
const KIND_COLUMNS = [
  ["documents", "kind", "documents_kind_check"],
  [
    "proposal_display_metadata",
    "submitted_kind",
    "proposal_display_metadata_submitted_kind_check",
  ],
  [
    "publication_display_metadata",
    "kind",
    "publication_display_metadata_kind_check",
  ],
  ["revision_dependencies", "kind", "revision_dependencies_kind_check"],
  ["publication_dependencies", "kind", "publication_dependencies_kind_check"],
  ["reference_edges", "kind", "reference_edges_kind_check"],
  ["folder_publication_items", "kind", null],
];
/** The pin kinds after this migration (its renamed `story` included). */
const PINS = [
  "diagram",
  "catalog",
  "doc",
  "image",
  "project",
  "story",
  "product",
];
/** The pin kinds later migrations add (134: chart, DG-554; 144: whiteboard, DG-539). */
const LATER_PINS = ["chart", "whiteboard"];

/** The values the check `constraint` takes, probed on a temporary table. */
async function accepted(db, table, column, constraint, values) {
  const { rows } = await db.query(
    `SELECT pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = $1 AND c.conname = $2`,
    [table, constraint],
  );
  assert.equal(rows.length, 1, constraint);
  const probe = `probe_${randomUUID().replaceAll("-", "")}`;
  await db.query(`CREATE TEMP TABLE ${probe} (${column} text)`);
  await db.query(
    `ALTER TABLE ${probe} ADD CONSTRAINT ${probe}_check ${rows[0].def}`,
  );
  const taken = [];
  for (const value of values) {
    try {
      await db.query(`INSERT INTO ${probe} (${column}) VALUES ($1)`, [value]);
      taken.push(value);
    } catch (error) {
      assert.equal(error.code, "23514", `${constraint} ${value}`);
    }
  }
  await db.query(`DROP TABLE ${probe}`);
  return taken;
}

test("the story kinds migration renames the Presentation kinds and pins in place on an upgraded PostgreSQL", async (t) => {
  assert.ok(FILE, "the story kinds migration exists");
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_kinds_mig_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-story-kinds-migrations-"),
  );
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops just before the story kinds migration.
  const position = MIGRATION_FILES.indexOf(FILE);
  const BEFORE = MIGRATION_FILES.slice(0, position);
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrationsDirectory)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );
  const priorChecks = (
    await db.query(
      "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
    )
  ).rows;
  assert.equal(priorChecks.length, position);
  // Today's store writes an access mark with a new publication (see addFixtureAccessMarks).
  await addFixtureAccessMarks(db);

  // Fixtures under the former names, through the real store.
  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId,
      objectId: randomUUID(),
      displayName: "Bob",
    }),
  );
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
  const productFolder = await store.transaction(
    (tx) =>
      tx.folders.create({
        parentId: root.id,
        name: "Product",
        accessMode: "inherited",
        ownerIds: [subject.id],
        audit: audit("fixture.folder"),
      }),
    { policyMutation: true },
  );
  const stored = (tx, folderId, title, kind, text) =>
    tx.documents.createWithRevision({
      folderId,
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
      audit: audit("story-kinds-migration.fixture"),
    });
  const [deck, template] = await store.transaction(async (tx) => [
    await stored(tx, root.id, "Deck", "presentation", "# Deck\n"),
    await stored(
      tx,
      root.id,
      "House brand",
      "presentation-template",
      "template: house\n",
    ),
  ]);
  const headOf = async (documentId) =>
    (
      await db.query(
        "SELECT r.id,r.content_hash FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0];
  const deckHead = await headOf(deck.id);
  const PIN_INSERT =
    "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning) VALUES($1,$2,$3,$4,$5,$6,'yaml-bytes')";
  const product = await store.transaction(async (tx) => {
    const made = await stored(
      tx,
      productFolder.id,
      "Product",
      "product",
      `name: Product\ndefaults:\n  presentation: ws/${deck.id}\n`,
    );
    const head = (
      await tx.query("SELECT head_revision_id FROM documents WHERE id=$1", [
        made.id,
      ])
    ).rows[0].head_revision_id;
    await tx.query(PIN_INSERT, [
      head,
      `ws/${deck.id}`,
      "presentation",
      deck.id,
      deckHead.id,
      deckHead.content_hash,
    ]);
    return made;
  });
  const productHead = await headOf(product.id);
  const templateHead = await headOf(template.id);

  // A display record of each renamed kind column, through the store's own
  // inserts: a submitted proposal of the deck (proposal_display_metadata,
  // kind presentation), an approved and published proposal of the template
  // (proposal_display_metadata and publication_display_metadata, kind
  // presentation-template) and a folder request whose one item is the deck
  // (folder_publication_items, kind presentation).
  const approver = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId,
      objectId: randomUUID(),
      displayName: "Erin",
    }),
  );
  const proposed = (tx, doc, head) =>
    tx.proposals.insert({
      tenantId,
      submittedTitle: doc.title,
      submittedKind: doc.kind,
      submissionSummary: "",
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: head.id,
      expectedPublicationId: null,
      authorId: subject.id,
      audit: audit("story-kinds-migration.proposal"),
    });
  const deckProposal = await store.transaction((tx) =>
    proposed(tx, deck, deckHead),
  );
  const templatePublication = await store.transaction(async (tx) => {
    const proposal = await proposed(tx, template, templateHead);
    await tx.query(
      "UPDATE proposals SET status='approved',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',version=version+1 WHERE id=$1",
      [proposal.id, approver.id],
    );
    await tx.audit.append({
      ...audit("story-kinds-migration.approve"),
      resourceId: proposal.id,
      resourceVersion: "2",
    });
    const publication = await tx.publications.insert({
      tenantId,
      documentId: template.id,
      number: 1,
      revisionDocumentId: template.id,
      revisionId: templateHead.id,
      proposalId: proposal.id,
      authorId: subject.id,
      approverId: approver.id,
      rendererVersion: "fixture",
      audit: audit("story-kinds-migration.publish"),
    });
    return { id: publication.id, proposalId: proposal.id };
  });
  // A published product whose pin names the deck: publishing copies the
  // product head's pins, so publication_dependencies holds a row of kind
  // presentation (the store's own insert; the pointer stays unmoved, so no
  // publication reference edge is derived).
  const productPublication = await store.transaction(async (tx) => {
    const proposal = await proposed(tx, product, productHead);
    await tx.query(
      "UPDATE proposals SET status='approved',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',version=version+1 WHERE id=$1",
      [proposal.id, approver.id],
    );
    await tx.audit.append({
      ...audit("story-kinds-migration.approve"),
      resourceId: proposal.id,
      resourceVersion: "2",
    });
    return tx.publications.insert({
      tenantId,
      documentId: product.id,
      number: 1,
      revisionDocumentId: product.id,
      revisionId: productHead.id,
      proposalId: proposal.id,
      authorId: subject.id,
      approverId: approver.id,
      rendererVersion: "fixture",
      audit: audit("story-kinds-migration.publish"),
    });
  });
  const publicParent = randomUUID();
  const publicCopy = randomUUID();
  const folderRequest = await store.transaction((tx) =>
    tx.folderPublications.insert({
      id: randomUUID(),
      tenantId,
      mode: "request",
      requesterId: subject.id,
      sourceFolderId: root.id,
      destinationFolderId: publicParent,
      publicFolderId: publicCopy,
      summary: "",
      folders: [
        {
          sourceFolderId: root.id,
          publicFolderId: publicCopy,
          publicParentId: publicParent,
          action: "create",
          name: "Personal",
          depth: 0,
        },
      ],
      items: [
        {
          sourceDocumentId: deck.id,
          sourceRevisionId: deckHead.id,
          sourceFolderId: root.id,
          publicDocumentId: randomUUID(),
          action: "create",
          kind: "presentation",
          title: "Deck",
          contentHash: deckHead.content_hash,
        },
      ],
      audit: audit("story-kinds-migration.folder-request"),
    }),
  );
  const displayKinds = async () => ({
    proposals: (
      await db.query(
        "SELECT proposal_id,submitted_kind FROM proposal_display_metadata WHERE proposal_id = ANY($1) ORDER BY submitted_kind",
        [[deckProposal.id, templatePublication.proposalId]],
      )
    ).rows.map((row) => [row.proposal_id, row.submitted_kind]),
    publications: (
      await db.query(
        "SELECT publication_id,kind FROM publication_display_metadata WHERE publication_id=$1",
        [templatePublication.id],
      )
    ).rows.map((row) => [row.publication_id, row.kind]),
    items: (
      await db.query(
        "SELECT source_document_id,kind FROM folder_publication_items WHERE folder_publication_id=$1",
        [folderRequest.id],
      )
    ).rows.map((row) => [row.source_document_id, row.kind]),
  });
  assert.deepEqual(await displayKinds(), {
    proposals: [
      [deckProposal.id, "presentation"],
      [templatePublication.proposalId, "presentation-template"],
    ],
    publications: [[templatePublication.id, "presentation-template"]],
    items: [[deck.id, "presentation"]],
  });
  // Every renamed column holds a former name before the migration.
  for (const [table, column] of KIND_COLUMNS)
    assert.ok(
      (
        await db.query(
          `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = ANY($1)`,
          [FORMER],
        )
      ).rows[0].n > 0,
      table,
    );
  const documentsBefore = (
    await db.query(
      "SELECT id,title,kind,head_revision_id FROM documents WHERE id = ANY($1) ORDER BY id",
      [[deck.id, template.id]],
    )
  ).rows;
  assert.deepEqual(
    sorted(documentsBefore.map((row) => row.kind)),
    sorted(FORMER),
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT kind FROM reference_edges WHERE target_document_id=$1",
        [deck.id],
      )
    ).rows.map((row) => row.kind),
    ["presentation"],
  );

  // The full migration applies exactly the story kinds migration.
  await dropFixtureAccessMarks(db);
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position),
  );

  await t.test(
    "it is recorded with its checksum and the earlier migrations are unchanged",
    async () => {
      const sql = await readFile(new URL(FILE, migrationsDirectory));
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, position), priorChecks);
      assert.deepEqual(rows.slice(position, position + 1), [
        {
          version: position + 1,
          name: FILE,
          checksum: createHash("sha256").update(sql.toString()).digest("hex"),
        },
      ]);
    },
  );

  await t.test(
    "no stored, pin or reference kind names a former kind; the same rows carry the story names",
    async () => {
      for (const [table, column] of KIND_COLUMNS)
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = ANY($1)`,
              [FORMER],
            )
          ).rows[0].n,
          0,
          table,
        );
      const after = (
        await db.query(
          "SELECT id,title,kind,head_revision_id FROM documents WHERE id = ANY($1) ORDER BY id",
          [[deck.id, template.id]],
        )
      ).rows;
      assert.deepEqual(
        after,
        documentsBefore.map((row) => ({
          ...row,
          kind: row.kind === "presentation" ? "story" : "story-template",
        })),
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT kind,document_id,dependency_revision_id FROM revision_dependencies WHERE revision_id=$1",
            [productHead.id],
          )
        ).rows,
        [
          {
            kind: "story",
            document_id: deck.id,
            dependency_revision_id: deckHead.id,
          },
        ],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT kind,document_id,revision_id FROM publication_dependencies WHERE publication_id=$1",
            [productPublication.id],
          )
        ).rows,
        [{ kind: "story", document_id: deck.id, revision_id: deckHead.id }],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT kind FROM reference_edges WHERE target_document_id=$1",
            [deck.id],
          )
        ).rows.map((row) => row.kind),
        ["story"],
      );
      assert.deepEqual(await displayKinds(), {
        proposals: [
          [deckProposal.id, "story"],
          [templatePublication.proposalId, "story-template"],
        ],
        publications: [[templatePublication.id, "story-template"]],
        items: [[deck.id, "story"]],
      });
    },
  );

  await t.test(
    "every kind check takes the registry's kinds and refuses the former names",
    async () => {
      const probed = [...ASSET_KIND_IDS, ...FORMER, "catalog", "Story", ""];
      for (const [table, column, constraint] of KIND_COLUMNS.slice(0, 3))
        assert.deepEqual(
          sorted(await accepted(db, table, column, constraint, probed)),
          sorted(ASSET_KIND_IDS),
          constraint,
        );
      for (const [table, column, constraint] of KIND_COLUMNS.slice(3, 5))
        assert.deepEqual(
          sorted(await accepted(db, table, column, constraint, probed)),
          sorted([...PINS, ...LATER_PINS]),
          constraint,
        );
      // The reference index also takes the kinds 130 (whiteboard, DG-533)
      // and 132 (chart, DG-554) add to it after this migration (134 makes
      // chart a pin kind too, above), and those 135 (DG-537) and 138
      // (design-package, DG-547) add, since a whiteboard places any stored kind.
      assert.deepEqual(
        sorted(
          await accepted(
            db,
            "reference_edges",
            "kind",
            "reference_edges_kind_check",
            probed,
          ),
        ),
        sorted([
          ...PINS.filter((kind) => kind !== "catalog"),
          "whiteboard",
          "chart",
          "catalog-entry",
          "story-template",
          "theme",
          "document-design",
          "design-package",
        ]),
      );
    },
  );

  await t.test(
    "the triggers it turned off are on again, and a document's kind stays identity",
    async () => {
      assert.deepEqual(
        (
          await db.query(
            `SELECT tgrelid::regclass::text AS on_table, tgname, tgenabled
               FROM pg_trigger
              WHERE NOT tgisinternal AND tgenabled <> 'O'
                AND tgrelid IN ('public.documents'::regclass,
                                'public.proposal_display_metadata'::regclass,
                                'public.publication_display_metadata'::regclass,
                                'public.revision_dependencies'::regclass,
                                'public.publication_dependencies'::regclass,
                                'public.folder_publication_items'::regclass)`,
          )
        ).rows,
        [],
      );
      await db.query("BEGIN");
      try {
        await assert.rejects(
          db.query("UPDATE documents SET kind='doc' WHERE id=$1", [deck.id]),
          /document identity immutable/,
        );
      } finally {
        await db.query("ROLLBACK");
      }
    },
  );

  await t.test(
    "a story pin passes the exact-source trigger only for a story",
    async () => {
      const insert = async (kind, documentId, pinned) => {
        await db.query("BEGIN");
        try {
          await db.query(PIN_INSERT, [
            productHead.id,
            `ws/${randomUUID()}`,
            kind,
            documentId,
            pinned.id,
            pinned.content_hash,
          ]);
          return null;
        } catch (error) {
          return error.message;
        } finally {
          await db.query("ROLLBACK");
        }
      };
      assert.equal(
        await insert("story", template.id, templateHead),
        "dependency exact source mismatch",
      );
      assert.equal(
        await insert("story", product.id, productHead),
        "dependency exact source mismatch",
      );
      // An exact story pin passes this check; the sealed revision refuses it next.
      assert.equal(
        await insert("story", deck.id, deckHead),
        "revision manifest sealed",
      );
    },
  );

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      NO_MIGRATION,
    );
  });
});
