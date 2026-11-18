import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { commandAudit } from "../../server/managed/service-context.mjs";
import {
  CONTENT_RENDERER,
  exactSource,
} from "../../server/managed/source-selection.mjs";
import { documentImageReferences } from "../../server/managed/document-assets.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
  addFixtureSubjectColumns,
  dropFixtureSubjectColumns,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration 032, Document Media (DG-157 task 1), on PostgreSQL. A database
 * stopped at schema 31 through the real runner is seeded through the real
 * services: a Markdown document whose head links two pictures uploaded in a
 * known order and whose older revision links a third, a trashed Markdown
 * document linking one picture, a Markdown document without pictures and an
 * Image document. After the full migration: version 32 is recorded with the
 * file's checksum; the backfill files exactly the head's pictures into each
 * Markdown document's Media top level as "Picture 1", "Picture 2" in upload
 * order (not asset id, not object creation), the trashed document included,
 * the Image document not; names are unique per folder ignoring case, two
 * top-level names included; a parent or folder of another document is
 * refused by the composite foreign keys; an object filed in Media cannot be
 * deleted (ON DELETE RESTRICT, proven with the object's immutability trigger
 * switched off inside a rolled-back transaction); the tables are mutable.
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
const HOUR_MS = 60 * 60 * 1000;
const MEDIA_FILE = "032-document-media.sql";
/** An id that sorts before, or after, every random v4 id. */
const lowId = () => `00000000-0000-4000-8000-${randomUUID().slice(-12)}`;
const highId = () => `ffffffff-ffff-4fff-8fff-${randomUUID().slice(-12)}`;
const rejectsWith = async (promise, code, constraint) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, error.message);
    if (constraint) assert.equal(error.constraint, constraint, error.message);
    return true;
  });
};

test("migration 032: Document Media tables and backfill on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_media_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-document-media-migrations-"),
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops at schema 31 (before Media) through the real runner.
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(MEDIA_FILE);
  assert.equal(position, 31);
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
  assert.deepEqual(
    (
      await db.query(
        "SELECT to_regclass('public.document_folders') IS NULL AS folders, to_regclass('public.document_media_items') IS NULL AS items",
      )
    ).rows[0],
    { folders: true, items: true },
  );
  // Today's session recheck reads the subject's comment marker colour (see addFixtureSubjectColumns).
  await addFixtureSubjectColumns(db);

  // Fixtures at schema 31, through the real content and deletion services.
  const now = Date.now();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + HOUR_MS),
        idleExpiresAt: new Date(now + HOUR_MS),
      }),
    );
    return {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
  }
  const alice = await employee("Alice"),
    bob = await employee("Bob");
  const shared = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: alice.id,
          action: "document-media.fixture",
          requestId: randomUUID(),
        },
        name: "Shared",
        ownerIds: [alice.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [alice, "folder-owner"],
        [bob, "contributor"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const content = createContentServices({
    ...settings,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const deletion = createDeletionServices(settings);
  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,head_revision_id,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await row(id)).version),
    });
  const linksOf = async (revisionId) =>
    (
      await db.query(
        "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
        [revisionId],
      )
    ).rows.map((r) => r.asset_id);
  const create = async (title, kind, text) =>
    (
      await content.create({
        actor: alice,
        input: {
          folderId: shared.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  /**
   * A save as a schema-31 server committed it: the same repository write
   * `content.save` makes (`tx.documents.append`: the revision row, its
   * `revision_assets` links in the text's order of first use, the document's
   * new head and version, the `document.write` audit row the documents
   * trigger requires, the outbox event), without the content service. Today's
   * save also reads and files into the Media (owner decision 10), whose
   * tables do not exist before migration 032, so it cannot write a schema-31
   * fixture. Every picture linked here is staged for this document by the
   * saver or linked to the head, as the schema-31 save rules required.
   */
  const save = async (actor, id, text) => {
    const { head_revision_id: expectedHeadRevisionId, version } = await row(id);
    await store.transaction((tx) =>
      tx.documents.append({
        documentId: id,
        expectedHeadRevisionId,
        expectedVersion: version,
        revision: {
          sourceBytes: exactSource(text),
          actorId: actor.id,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
          summary: "Save",
          valid: true,
          diagnostics: [],
          dependencies: [],
          overrideBases: [],
          assetIds: [
            ...new Set(documentImageReferences(text).map((ref) => ref.id)),
          ],
        },
        audit: commandAudit(actor, "document.write", randomUUID()),
      }),
    );
    return (await row(id)).head_revision_id;
  };
  /**
   * An object stored as the upload route stores it (asset_objects,
   * asset_bytes) and staged for `uploader`'s next save of `documentId`
   * (asset_uploads), with an explicit id and times. The object's own
   * creation time may differ from the upload's on purpose, so the backfill
   * is shown to order by the upload.
   */
  async function stagedPicture({
    id,
    documentId,
    uploader,
    uploadedAt,
    objectCreatedAt = uploadedAt,
  }) {
    const objectKey = `image/${randomUUID()}`,
      bytes = randomBytes(64);
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status,created_at) VALUES($1,$2,$3,$4,'image/png','validated',$5)",
      [id, objectKey, `sha256:${sha(bytes)}`, bytes.length, objectCreatedAt],
    );
    await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      bytes,
    ]);
    await db.query(
      "INSERT INTO asset_uploads(asset_id,document_id,subject_id,expected_revision_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$5::timestamptz + interval '24 hours')",
      [
        id,
        documentId,
        uploader.id,
        (await row(documentId)).head_revision_id,
        uploadedAt,
      ],
    );
    return id;
  }
  /** An object with no upload row, as an Image document's object. */
  async function bareObject(id = randomUUID()) {
    const bytes = randomBytes(64);
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [id, `image/${randomUUID()}`, `sha256:${sha(bytes)}`, bytes.length],
    );
    return { id, hash: `sha256:${sha(bytes)}` };
  }
  const image = (id) => `![figure](asset:${id})`;
  const at = (hoursAgo) => new Date(now - hoursAgo * HOUR_MS);

  // Guide: the old picture is linked only by an older revision. The first
  // head picture was uploaded first (by Alice) but has the highest id and the
  // newest object time; the second (by Bob) has the lowest id and the oldest
  // object time. Ordering by id or by object time would swap the names.
  const guide = await create("Guide", "doc", "# Guide\n");
  const old = await stagedPicture({
    id: randomUUID(),
    documentId: guide.id,
    uploader: alice,
    uploadedAt: at(5),
  });
  const first = await stagedPicture({
    id: highId(),
    documentId: guide.id,
    uploader: alice,
    uploadedAt: at(4),
    objectCreatedAt: at(1),
  });
  const olderRevision = await save(
    alice,
    guide.id,
    `# Guide\n\n${image(old)}\n\n${image(first)}\n`,
  );
  assert.deepEqual(await linksOf(olderRevision), [old, first].sort());
  const second = await stagedPicture({
    id: lowId(),
    documentId: guide.id,
    uploader: bob,
    uploadedAt: at(3),
    objectCreatedAt: at(6),
  });
  // Bob's save keeps the first picture (linked to the head) and adds his own.
  const guideHead = await save(
    bob,
    guide.id,
    `# Guide\n\n${image(second)}\n\n${image(first)}\n`,
  );
  assert.deepEqual(await linksOf(guideHead), [first, second].sort());

  // A trashed Markdown document still gets its Media.
  const notes = await create("Notes", "doc", "# Notes\n");
  const noted = await stagedPicture({
    id: randomUUID(),
    documentId: notes.id,
    uploader: alice,
    uploadedAt: at(2),
  });
  const notesHead = await save(alice, notes.id, `# Notes\n\n${image(noted)}\n`);
  assert.deepEqual(await linksOf(notesHead), [noted]);
  await deletion.deleteDocument({
    actor: alice,
    documentId: notes.id,
    ifMatch: await etagOf(notes.id),
    requestId: randomUUID(),
  });
  assert.ok((await row(notes.id)).deleted_at);

  // A Markdown document without pictures, and an Image document whose every
  // revision links its one object: neither gets a Media item.
  const plain = await create("Plain", "doc", "# Plain\n");
  const picture = await bareObject();
  const imageDoc = (
    await content.createImage({
      actor: alice,
      folderId: shared.id,
      title: "Network overview",
      descriptor: `asset: ${picture.hash}\ntitle: Network overview\nalt: Boxes and arrows\ncaption: "A caption"\n`,
      assetId: picture.id,
      requestId: randomUUID(),
    })
  ).value;
  assert.equal((await row(imageDoc.id)).kind, "image");
  assert.deepEqual(await linksOf((await row(imageDoc.id)).head_revision_id), [
    picture.id,
  ]);

  // The full migration applies exactly 032.
  await dropFixtureSubjectColumns(db);
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position),
  );

  await t.test("the migration applies and records version 32", async () => {
    assert.ok(SUPPORTED_SCHEMA_VERSION >= 32);
    const sql = await readFile(new URL(MEDIA_FILE, migrationsDirectory));
    const { rows } = await db.query(
      "SELECT version,name,checksum FROM schema_migrations WHERE version=32",
    );
    assert.deepEqual(rows, [
      {
        version: 32,
        name: MEDIA_FILE,
        checksum: createHash("sha256").update(sql.toString()).digest("hex"),
      },
    ]);
    assert.equal(
      (await db.query("SELECT max(version)::int AS v FROM schema_migrations"))
        .rows[0].v,
      SUPPORTED_SCHEMA_VERSION,
    );
    // Both name indexes treat nulls as equal; the tables carry no
    // immutability trigger (they are mutable).
    assert.deepEqual(
      (
        await db.query(
          "SELECT c.relname, i.indisunique, i.indnullsnotdistinct FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname IN ('document_folders_name','document_media_items_name','document_media_items_asset') ORDER BY c.relname",
        )
      ).rows,
      [
        {
          relname: "document_folders_name",
          indisunique: true,
          indnullsnotdistinct: true,
        },
        {
          relname: "document_media_items_asset",
          indisunique: false,
          indnullsnotdistinct: false,
        },
        {
          relname: "document_media_items_name",
          indisunique: true,
          indnullsnotdistinct: true,
        },
      ],
    );
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('public.document_folders'::regclass,'public.document_media_items'::regclass)",
        )
      ).rows[0].n,
      0,
    );
  });

  const itemsOf = async (documentId) =>
    (
      await db.query(
        "SELECT root,folder_id,asset_id,kind,name,version::int AS version,created_by,created_at FROM document_media_items WHERE document_id=$1 ORDER BY name",
        [documentId],
      )
    ).rows;
  const uploadTime = async (assetId) =>
    (
      await db.query("SELECT created_at FROM asset_uploads WHERE asset_id=$1", [
        assetId,
      ])
    ).rows[0].created_at;

  await t.test(
    "the backfill files the head's pictures as Picture 1, Picture 2 in upload order, and nothing else",
    async () => {
      const item = async (assetId, itemName, createdBy) => ({
        root: "media",
        folder_id: null,
        asset_id: assetId,
        kind: "picture",
        name: itemName,
        version: 1,
        created_by: createdBy,
        created_at: await uploadTime(assetId),
      });
      assert.deepEqual(await itemsOf(guide.id), [
        await item(first, "Picture 1", alice.id),
        await item(second, "Picture 2", bob.id),
      ]);
      // The trashed document's head picture is filed as well.
      assert.deepEqual(await itemsOf(notes.id), [
        await item(noted, "Picture 1", alice.id),
      ]);
      assert.deepEqual(await itemsOf(plain.id), []);
      assert.deepEqual(await itemsOf(imageDoc.id), []);
      assert.deepEqual(
        (
          await db.query(
            "SELECT (SELECT count(*)::int FROM document_media_items) AS items,(SELECT count(*)::int FROM document_media_items WHERE asset_id=ANY($1::uuid[])) AS unfiled,(SELECT count(*)::int FROM document_folders) AS folders",
            [[old, picture.id]],
          )
        ).rows[0],
        { items: 3, unfiled: 0, folders: 0 },
      );
    },
  );

  const folder = async (documentId, folderName, parentId = null) => {
    const id = randomUUID();
    await db.query(
      "INSERT INTO document_folders(id,document_id,root,parent_id,name,created_by) VALUES($1,$2,'media',$3,$4,$5)",
      [id, documentId, parentId, folderName, alice.id],
    );
    return id;
  };
  const file = async (documentId, itemName, folderId = null, assetId) => {
    const id = randomUUID();
    await db.query(
      "INSERT INTO document_media_items(id,document_id,folder_id,asset_id,kind,name,created_by) VALUES($1,$2,$3,$4,'picture',$5,$6)",
      [
        id,
        documentId,
        folderId,
        assetId ?? (await bareObject()).id,
        itemName,
        alice.id,
      ],
    );
    return id;
  };

  await t.test(
    "names are unique per folder ignoring case, the top level included",
    async () => {
      const diagrams = await folder(guide.id, "Diagrams");
      // Two top-level folders (both parent ids null) collide, in any case.
      await rejectsWith(
        folder(guide.id, "diagrams"),
        "23505",
        "document_folders_name",
      );
      await rejectsWith(
        folder(guide.id, "DIAGRAMS"),
        "23505",
        "document_folders_name",
      );
      // The same name under another parent, or in another document, is free.
      const nested = await folder(guide.id, "Diagrams", diagrams);
      await rejectsWith(
        folder(guide.id, "diagrams", diagrams),
        "23505",
        "document_folders_name",
      );
      await folder(plain.id, "Diagrams");
      // Items: the backfilled top-level "Picture 1" collides with "picture 1".
      await rejectsWith(
        file(guide.id, "picture 1"),
        "23505",
        "document_media_items_name",
      );
      await file(guide.id, "Picture 1", diagrams);
      await rejectsWith(
        file(guide.id, "PICTURE 1", diagrams),
        "23505",
        "document_media_items_name",
      );
      await file(guide.id, "Picture 1", nested);
      await file(plain.id, "Picture 1");
      // A picture is filed at most once per document, wherever it sits.
      await rejectsWith(
        file(guide.id, "Again", diagrams, first),
        "23505",
        "document_media_items_document_id_asset_id_key",
      );
      // Names: trimmed, 1 to 100 characters. Roots and kinds: today's only.
      await folder(guide.id, "x".repeat(100));
      for (const bad of [" Padded", "Padded ", "", "x".repeat(101)]) {
        await rejectsWith(folder(guide.id, bad), "23514");
        await rejectsWith(file(guide.id, bad), "23514");
      }
      await rejectsWith(
        db.query(
          "INSERT INTO document_folders(id,document_id,root,name,created_by) VALUES($1,$2,'blocks','Blocks',$3)",
          [randomUUID(), guide.id, alice.id],
        ),
        "23514",
      );
      await rejectsWith(
        db.query(
          "INSERT INTO document_media_items(id,document_id,asset_id,kind,name,created_by) VALUES($1,$2,$3,'video','Clip',$4)",
          [randomUUID(), guide.id, (await bareObject()).id, alice.id],
        ),
        "23514",
      );
    },
  );

  await t.test(
    "a parent or folder of another document is refused by the composite foreign keys",
    async () => {
      const elsewhere = await folder(plain.id, "Elsewhere");
      await rejectsWith(
        folder(guide.id, "Stray", elsewhere),
        "23503",
        "document_folders_document_id_root_parent_id_fkey",
      );
      await rejectsWith(
        file(guide.id, "Stray", elsewhere),
        "23503",
        "document_media_items_document_id_root_folder_id_fkey",
      );
      // An unknown folder, and an unknown document, are refused as well.
      await rejectsWith(
        file(guide.id, "Lost", randomUUID()),
        "23503",
        "document_media_items_document_id_root_folder_id_fkey",
      );
      await rejectsWith(
        folder(randomUUID(), "Orphan"),
        "23503",
        "document_folders_document_id_fkey",
      );
      // A folder naming itself as its parent is refused by its check.
      const self = randomUUID();
      await rejectsWith(
        db.query(
          "INSERT INTO document_folders(id,document_id,root,parent_id,name,created_by) VALUES($1,$2,'media',$1,'Self',$3)",
          [self, guide.id, alice.id],
        ),
        "23514",
        "document_folders_check",
      );
      // Moving a folder into another document's folder is refused too.
      const own = await folder(guide.id, "Own");
      await rejectsWith(
        db.query("UPDATE document_folders SET parent_id=$1 WHERE id=$2", [
          elsewhere,
          own,
        ]),
        "23503",
        "document_folders_document_id_root_parent_id_fkey",
      );
    },
  );

  await t.test(
    "an object filed in Media cannot be deleted (ON DELETE RESTRICT)",
    async () => {
      const keys = (
        await db.query(
          "SELECT conname, confrelid::regclass::text AS target, confdeltype FROM pg_constraint WHERE contype='f' AND conrelid='public.document_media_items'::regclass ORDER BY conname",
        )
      ).rows;
      assert.deepEqual(keys, [
        {
          conname: "document_media_items_asset_id_fkey",
          target: "asset_objects",
          confdeltype: "r",
        },
        {
          conname: "document_media_items_created_by_fkey",
          target: "subjects",
          confdeltype: "a",
        },
        {
          conname: "document_media_items_document_id_fkey",
          target: "documents",
          confdeltype: "c",
        },
        {
          conname: "document_media_items_document_id_root_folder_id_fkey",
          target: "document_folders",
          confdeltype: "a",
        },
      ]);
      // Every object is immutable (001's immutable_record trigger refuses the
      // DELETE first). With that trigger off, inside a transaction that is
      // rolled back, the foreign key alone still refuses deleting an object
      // that only a Media item references, and lets an unreferenced one go.
      const filed = await bareObject(),
        loose = await bareObject();
      await file(guide.id, "Filed only here", null, filed.id);
      await rejectsWith(
        db.query("DELETE FROM asset_objects WHERE id=$1", [filed.id]),
        "23514",
      );
      await db.query("BEGIN");
      try {
        await db.query(
          "ALTER TABLE public.asset_objects DISABLE TRIGGER immutable_record",
        );
        assert.equal(
          (await db.query("DELETE FROM asset_objects WHERE id=$1", [loose.id]))
            .rowCount,
          1,
        );
        await rejectsWith(
          db.query("DELETE FROM asset_objects WHERE id=$1", [filed.id]),
          "23503",
          "document_media_items_asset_id_fkey",
        );
      } finally {
        await db.query("ROLLBACK");
      }
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='public.asset_objects'::regclass AND tgname='immutable_record' AND tgenabled='O'",
          )
        ).rows[0].n,
        1,
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM asset_objects WHERE id=ANY($1::uuid[])",
            [[filed.id, loose.id]],
          )
        ).rows[0].n,
        2,
      );
    },
  );

  await t.test(
    "Media rows are mutable: rename, move and delete need no new revision",
    async () => {
      const box = await folder(guide.id, "Box");
      const renamed = await db.query(
        "UPDATE document_media_items SET name='Cover', folder_id=$2, version=version+1 WHERE document_id=$1 AND asset_id=$3 RETURNING version::int AS version",
        [guide.id, box, second],
      );
      assert.deepEqual(renamed.rows, [{ version: 2 }]);
      // A folder holding an item cannot be removed under it.
      await rejectsWith(
        db.query("DELETE FROM document_folders WHERE id=$1", [box]),
        "23503",
        "document_media_items_document_id_root_folder_id_fkey",
      );
      const revisionsBefore = (
        await db.query(
          "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
          [guide.id],
        )
      ).rows[0].n;
      assert.equal(
        (
          await db.query(
            "DELETE FROM document_media_items WHERE document_id=$1 AND asset_id=$2",
            [guide.id, second],
          )
        ).rowCount,
        1,
      );
      assert.equal(
        (await db.query("DELETE FROM document_folders WHERE id=$1", [box]))
          .rowCount,
        1,
      );
      // The head revision still links the picture (older text keeps it).
      assert.deepEqual(await linksOf(guideHead), [first, second].sort());
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [guide.id],
          )
        ).rows[0].n,
        revisionsBefore,
      );
    },
  );
});
