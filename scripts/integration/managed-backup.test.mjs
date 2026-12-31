import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createBackupStore } from "../../server/managed/backup-store.mjs";
import {
  BACKUP_MANIFEST_NAME,
  createBackupExportServices,
} from "../../server/managed/backup-export-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { openBackup, runBackupCli } from "../backup-managed.mjs";
import { runNightlyBackup } from "../backup-nightly.mjs";
import { ttfFont, woff2Font } from "../tests/helpers/theme-fonts.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const code = (c) => (e) => e.code === c;
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const denied = (e) => e.code === "42501";
const grantFile = new URL(
  "../../infra/azure/sql/30-backup-role.sql",
  import.meta.url,
);
const hasGit = spawnSync("git", ["--version"]).status === 0;

test("nightly backup of every live document as the atlas_backup role against actual PostgreSQL", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_backup_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  const password = randomBytes(24).toString("hex");
  const backupUrl = new URL(connection.href);
  backupUrl.username = "atlas_backup";
  backupUrl.password = password;
  let client, store, role, temp, out;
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
    assert.equal(SUPPORTED_SCHEMA_VERSION, FRESH_MIGRATION.version);
    // The deployment runner creates the role; this suite stands in for it.
    // The grant file is applied by the migration owner, twice (idempotent).
    const exists = (
      await admin.query("SELECT 1 FROM pg_roles WHERE rolname='atlas_backup'")
    ).rowCount;
    await admin.query(
      `${exists ? "ALTER" : "CREATE"} ROLE atlas_backup LOGIN PASSWORD '${password}'`,
    );
    const grants = await readFile(grantFile, "utf8");
    // Its statements create no role, set no password or attribute, and only
    // grant to or revoke from atlas_backup.
    const statements = grants
      .replace(/--.*$/gm, "")
      .split(";")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    // Its shape, not its count (DG-597): the five schema-wide statements
    // that clear and open the schema, then only grants on one named table,
    // so a new table's grant needs no edit here and a broad grant fails.
    const SCHEMA_WIDE = [
      "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM atlas_backup",
      "REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM atlas_backup",
      "REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM atlas_backup",
      "REVOKE CREATE ON SCHEMA public FROM atlas_backup",
      "GRANT USAGE ON SCHEMA public TO atlas_backup",
    ];
    assert.deepEqual(statements.slice(0, SCHEMA_WIDE.length), SCHEMA_WIDE);
    const perTable = statements.slice(SCHEMA_WIDE.length);
    assert.ok(perTable.length > 0);
    for (const s of perTable)
      assert.match(
        s,
        /^GRANT SELECT(?: \([a-z_, ]+\))?(?:, INSERT)? ON public\.[a-z_]+ TO atlas_backup$/,
        s,
      );
    assert.equal(
      /\b(?:CREATE ROLE|ALTER ROLE|ALTER DEFAULT|PASSWORD|SUPERUSER|BYPASSRLS)\b/i.test(
        statements.join(" "),
      ),
      false,
    );
    await client.query(grants);
    await client.query(grants);
    role = new pg.Client({ connectionString: backupUrl.href });
    await role.connect();

    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await realpath(await mkdtemp(join(tmpdir(), "atlas-backup-db-")));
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
    async function person(name) {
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
    const alice = await person("Alice Example"),
      bob = await person("Bob"),
      bob2 = await person("bob"),
      carol = await person("Carol");
    const userGrant = (who, role) => ({
      principal: { tenantId, type: "user", objectId: who.objectId },
      role,
    });
    const fixture = (who) => ({
      actorId: who.id,
      action: "fixture",
      requestId: randomUUID(),
    });
    const folder = (name, owner, extra = {}) =>
      store.transaction(
        (tx) =>
          tx.folders.create({
            name,
            ownerIds: [owner.id],
            grants: [userGrant(owner, "folder-owner"), ...(extra.grants ?? [])],
            tenantId,
            accessMode: extra.accessMode ?? "restricted",
            parentId: extra.parentId ?? null,
            audit: fixture(owner),
          }),
        { policyMutation: true },
      );
    const personalRoot = (who) =>
      store.transaction(
        async (tx) =>
          (
            await tx.folders.createPersonalRoot({
              ownerId: who.id,
              grants: [userGrant(who, "folder-owner")],
              tenantId,
              audit: fixture(who),
            })
          ).value,
        { policyMutation: true },
      );
    const platform = await folder("Platform", alice, {
        grants: [userGrant(bob, "contributor"), userGrant(carol, "reader")],
      }),
      data = await folder("Data/Lake", alice, {
        parentId: platform.id,
        accessMode: "inherited",
      }),
      restricted = await folder("Restricted", alice, { parentId: platform.id }),
      twin = await folder("platform", carol);
    const alicePersonal = await personalRoot(alice),
      bobPersonal = await personalRoot(bob),
      bob2Personal = await personalRoot(bob2),
      carolPersonal = await personalRoot(carol);
    const ideas = await folder("Ideas", alice, {
        parentId: alicePersonal.id,
        accessMode: "inherited",
      }),
      deep = await folder("Deep", alice, {
        parentId: ideas.id,
        accessMode: "inherited",
      });
    assert.ok(carolPersonal.id);

    const yaml = (title, extra = "") =>
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a${extra}\nedges: []\n`;
    const create = (who, f, title, text, extra = {}) =>
      store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: f.id,
          ownerId: who.id,
          title,
          kind: extra.kind ?? "diagram",
          visibility: extra.visibility ?? "shared",
          catalogSource: extra.catalogSource ?? null,
          ...(extra.id ? { id: extra.id } : {}),
          parentDocumentId: extra.parentDocumentId ?? null,
          revision: {
            sourceBytes: Buffer.from(text, "utf8"),
            actorId: who.id,
            valid: extra.valid ?? true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: who.id,
            action: "document.create",
            requestId: randomUUID(),
          },
        }),
      );
    const docs = {
      overview: await create(
        alice,
        platform,
        "Overview",
        `\ufeff# exact\r\n${yaml("Overview")}# trailing  \r\n`,
      ),
      overviewTwin: await create(
        bob,
        platform,
        "Overview",
        yaml("Overview", "\n  - id: b"),
      ),
      lake: await create(alice, data, "Ingest", yaml("Ingest")),
      secret: await create(
        alice,
        restricted,
        "Secret plan",
        yaml("Secret plan"),
      ),
      twinRoot: await create(carol, twin, "Ingest", yaml("Twin")),
      bobDraft: await create(
        bob,
        platform,
        "Bob draft",
        'diagram: "1"\nnodes: [\n  - broken\u0000\n',
        { visibility: "private", valid: false },
      ),
      bobValidDraft: await create(
        bob,
        platform,
        "Bob valid draft",
        yaml("Bob valid draft"),
        { visibility: "private" },
      ),
      gateway: await create(alice, platform, "Gateway", yaml("Gateway"), {
        kind: "component",
      }),
      vendor: await create(
        alice,
        platform,
        "Vendor parts",
        "\ufefflambda: {name: Governed Lambda}\r\n",
        {
          kind: "catalog-entry",
          catalogSource: {
            format: "atlas-catalog-v1",
            role: "parts",
            vendor: "acme",
          },
        },
      ),
      aliceIdea: await create(alice, deep, "Idea", yaml("Idea"), {
        visibility: "private",
      }),
      aliceShared: await create(
        alice,
        alicePersonal,
        "Shared note",
        yaml("Shared note"),
      ),
      aliceComponent: await create(alice, ideas, "Widget", yaml("Widget"), {
        kind: "component",
      }),
      bobNotes: await create(bob, bobPersonal, "Notes", yaml("Notes")),
      bob2Notes: await create(
        bob2,
        bob2Personal,
        "Notes",
        yaml("Notes", "\n  - id: c"),
        { visibility: "private" },
      ),
      gone: await create(alice, platform, "Deleted plan", yaml("Deleted plan")),
    };
    // Document images (DG-151, owner decision 2026-11-02): a stored image
    // linked to a revision in that revision's own transaction, as every
    // upload and image document does.
    const linkImage = async (tx, revisionId, bytes) => {
      const objectKey = `image/${randomUUID()}`;
      const asset = await tx.assets.createValidated({
        objectKey,
        contentHash: sha(bytes),
        byteLength: bytes.byteLength,
        contentType: "image/png",
      });
      await tx.assetBytes.put(objectKey, bytes);
      await tx.assets.linkRevision(revisionId, asset.id);
      return asset.id;
    };
    const png = () =>
      Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(48)]);
    const lakeImage = { bytes: png() };
    const goneImage = { bytes: png() };
    // --- Document blocks (DG-165, DG-80): three blocks filed in the lake
    // document. The saved head below pins the chart's first revision and the
    // table; afterwards the chart is edited (its head moves on, the text
    // still shows revision 1) and the table is deleted (the text still shows
    // it). The pricing block is never referenced. A block the deleted
    // document pins is not exported. ---
    const block = {
      chart: randomUUID(),
      chart1: randomUUID(),
      chart2: randomUUID(),
      table: randomUUID(),
      table1: randomUUID(),
      spare: randomUUID(),
      spare1: randomUUID(),
      gone: randomUUID(),
      gone1: randomUUID(),
    };
    const blockText = {
      chart1: "type: bar\ntitle: Revenue\n",
      chart2: "type: line\ntitle: Revenue \u00e9t\u00e9\n",
      table: "columns: [region]\n",
      spare: "plans: []\n",
      gone: "title: Gone hero\n",
    };
    const fileBlock = (tx, documentId, id, revisionId, kind, title, text) =>
      tx.documentBlocks.create({
        id,
        revisionId,
        documentId,
        kind,
        title,
        definitionYaml: text,
        actorId: alice.id,
        createdAt: "2026-11-24T08:00:00.000Z",
      });
    await store.transaction(async (tx) => {
      await fileBlock(
        tx,
        docs.lake.id,
        block.chart,
        block.chart1,
        "chart",
        "Revenue",
        blockText.chart1,
      );
      await fileBlock(
        tx,
        docs.lake.id,
        block.table,
        block.table1,
        "datatable",
        "Regions",
        blockText.table,
      );
      await fileBlock(
        tx,
        docs.lake.id,
        block.spare,
        block.spare1,
        "pricing",
        "Plans",
        blockText.spare,
      );
      await fileBlock(
        tx,
        docs.gone.id,
        block.gone,
        block.gone1,
        "hero",
        "Gone hero",
        blockText.gone,
      );
    });
    // --- Publications and proposals (DG-80, owner decision 2026-11-24): the
    // lake is published at its first revision (the saved head below moves
    // on, so the published bytes export beside the record) and Alice's
    // shared note at its head (its bytes are the exported document). Carol
    // proposes her twin's text; Bob asks to publish the Data/Lake folder for
    // Alice alone. The approved proposals behind both publications are
    // closed and not exported. ---
    const publishNow = async (d, author, approver, title) => {
      const proposal = await store.transaction((tx) =>
        tx.proposals.insert({
          tenantId,
          targetDocumentId: d.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          authorId: author.id,
          submittedTitle: title,
          submittedKind: "diagram",
          submissionSummary: "First release",
          audit: fixture(author),
        }),
      );
      return store.transaction(async (tx) => {
        await tx.query(
          "UPDATE proposals SET status='approved',decision_comment='Ship it',decision_actor_id=$2,decision_at='2026-11-24T07:00:00.000Z',version=version+1 WHERE id=$1",
          [proposal.id, approver.id],
        );
        await tx.audit.append({
          ...fixture(approver),
          resourceId: proposal.id,
          resourceVersion: "2",
        });
        const publication = await tx.publications.insert({
          tenantId,
          documentId: d.id,
          number: 1,
          revisionDocumentId: d.id,
          revisionId: d.headRevisionId,
          proposalId: proposal.id,
          authorId: author.id,
          approverId: approver.id,
          rendererVersion: "fixture",
          audit: fixture(approver),
        });
        await tx.query(
          "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
          [d.id, publication.id],
        );
        await tx.audit.append({
          ...fixture(approver),
          resourceId: d.id,
          resourceVersion: (await tx.documents.get(d.id)).version,
        });
        return { proposal, publication };
      });
    };
    const review = {
      lake: await publishNow(docs.lake, alice, bob, "Ingest"),
      note: await publishNow(docs.aliceShared, alice, bob, "Shared note"),
      twin: await store.transaction((tx) =>
        tx.proposals.insert({
          tenantId,
          targetDocumentId: docs.twinRoot.id,
          submittedDocumentId: docs.twinRoot.id,
          submittedRevisionId: docs.twinRoot.headRevisionId,
          authorId: carol.id,
          submittedTitle: "Ingest",
          submittedKind: "diagram",
          submissionSummary: "Renames the twin",
          audit: fixture(carol),
        }),
      ),
      request: randomUUID(),
      publicFolder: randomUUID(),
    };
    await store.transaction((tx) =>
      tx.folderPublications.insert({
        id: review.request,
        tenantId,
        mode: "request",
        requesterId: bob.id,
        sourceFolderId: data.id,
        destinationFolderId: platform.id,
        publicFolderId: review.publicFolder,
        summary: "Publish the lake",
        readerIds: [alice.id],
        folders: [
          {
            sourceFolderId: data.id,
            publicFolderId: review.publicFolder,
            publicParentId: platform.id,
            action: "create",
            name: "Data/Lake",
            depth: 0,
          },
        ],
        items: [
          {
            sourceDocumentId: docs.lake.id,
            sourceRevisionId: docs.lake.headRevisionId,
            sourceFolderId: data.id,
            publicDocumentId: randomUUID(),
            action: "create",
            kind: "diagram",
            title: "Ingest",
            contentHash: sha(Buffer.from(yaml("Ingest"), "utf8")),
          },
        ],
        audit: fixture(bob),
      }),
    );
    // A saved head: the backup exports the current revision, not the first.
    const savedText = `${yaml("Ingest")}# saved\n`;
    const saved = await store.transaction(async (tx) => {
      const d = await tx.documents.get(docs.lake.id);
      const appended = await tx.documents.append({
        documentId: d.id,
        expectedHeadRevisionId: d.headRevisionId,
        expectedVersion: d.version,
        revision: {
          sourceBytes: Buffer.from(savedText, "utf8"),
          actorId: bob.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: {
          actorId: bob.id,
          action: "document.save",
          requestId: randomUUID(),
        },
      });
      lakeImage.id = await linkImage(
        tx,
        appended.headRevisionId,
        lakeImage.bytes,
      );
      await tx.documentBlocks.pin(appended.headRevisionId, d.id, [
        { blockId: block.chart, blockRevisionId: block.chart1 },
        { blockId: block.table, blockRevisionId: block.table1 },
      ]);
      return appended;
    });
    await store.transaction(async (tx) => {
      await tx.documentBlocks.revise({
        documentId: docs.lake.id,
        blockId: block.chart,
        version: "1",
        revisionId: block.chart2,
        definitionYaml: blockText.chart2,
        actorId: bob.id,
        createdAt: "2026-11-24T09:00:00.000Z",
      });
      await tx.documentBlocks.remove({
        documentId: docs.lake.id,
        blockId: block.table,
        version: "1",
        deletedBy: bob.id,
        deletedAt: "2026-11-24T09:30:00.000Z",
      });
    });
    // The deleted document's head links an image too; it is not exported.
    await store.transaction(async (tx) => {
      const d = await tx.documents.get(docs.gone.id);
      const appended = await tx.documents.append({
        documentId: d.id,
        expectedHeadRevisionId: d.headRevisionId,
        expectedVersion: d.version,
        revision: {
          sourceBytes: Buffer.from(`${yaml("Deleted plan")}# saved\n`),
          actorId: alice.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: {
          actorId: alice.id,
          action: "document.save",
          requestId: randomUUID(),
        },
      });
      goneImage.id = await linkImage(
        tx,
        appended.headRevisionId,
        goneImage.bytes,
      );
      await tx.documentBlocks.pin(appended.headRevisionId, d.id, [
        { blockId: block.gone, blockRevisionId: block.gone1 },
      ]);
    });
    // A tombstoned document is not exported.
    const softDelete = (d, who) =>
      store.transaction(
        async (tx) => {
          const current = await tx.documents.get(d.id);
          return tx.documents.softDelete({
            id: d.id,
            expectedVersion: current.version,
            audit: fixture(who),
          });
        },
        { policyMutation: true },
      );
    await softDelete(docs.gone, alice);

    // --- Comments (DG-203): a thread with a picture, a mention, a deleted
    // entry and participants on a shared document, a resolved thread on a
    // private draft, and a thread on the deleted document (not exported).
    const picture = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      randomBytes(64),
    ]);
    const comment = {
      lakeThread: randomUUID(),
      secretThread: randomUUID(),
      goneThread: randomUUID(),
      picture: randomUUID(),
      reply: randomUUID(),
      tombstone: randomUUID(),
      note: randomUUID(),
      gone: randomUUID(),
    };
    const pictureKey = `comments/${comment.picture}`;
    await client.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [comment.picture, pictureKey, sha(picture), picture.byteLength],
    );
    await client.query(
      "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
      [pictureKey, picture],
    );
    await client.query(
      "INSERT INTO comment_pictures(asset_id,document_id,uploaded_by) VALUES($1,$2,$3)",
      [comment.picture, docs.lake.id, alice.id],
    );
    const thread = (id, doc, by, extra = "") =>
      client.query(
        `INSERT INTO comment_threads(id,document_id,anchor,anchor_label,revision_id,mode,created_by,created_at${extra ? ",status,resolved_by,resolved_at,resolved_note,resolved_revision_id" : ""}) VALUES($1,$2,'{"kind":"element","id":"a"}','Node a',$3,'comment',$4,'2026-10-24T08:00:00.123Z'${extra})`,
        [id, doc.id, doc.headRevisionId, by.id],
      );
    await thread(comment.lakeThread, docs.lake, alice);
    await thread(
      comment.secretThread,
      docs.secret,
      alice,
      `,'resolved','${bob.id}','2026-10-24T09:00:00.000Z','Fixed','${docs.secret.headRevisionId}'`,
    );
    await thread(comment.goneThread, docs.gone, carol);
    const entry = (id, threadId, by, body, at, extra = {}) =>
      client.query(
        "INSERT INTO comment_entries(id,thread_id,author_id,body,mentions,picture_id,via,created_at,deleted_at) VALUES($1,$2,$3,$4,$5::uuid[],$6,$7,$8,$9)",
        [
          id,
          threadId,
          by.id,
          body,
          extra.mentions ?? [],
          extra.picture ?? null,
          extra.via ?? null,
          at,
          extra.deletedAt ?? null,
        ],
      );
    await entry(
      comment.reply,
      comment.lakeThread,
      alice,
      "See the picture, @Bob",
      "2026-10-24T08:00:01.000Z",
      { mentions: [bob.id], picture: comment.picture, via: "mcp" },
    );
    await entry(
      comment.tombstone,
      comment.lakeThread,
      bob,
      "",
      "2026-10-24T08:00:02.000Z",
      { deletedAt: "2026-10-24T08:30:00.000Z" },
    );
    await entry(
      comment.note,
      comment.secretThread,
      alice,
      "Draft note",
      "2026-10-24T08:00:03.000Z",
    );
    await entry(
      comment.gone,
      comment.goneThread,
      carol,
      "Deleted document comment",
      "2026-10-24T08:00:04.000Z",
    );
    await client.query(
      "INSERT INTO comment_participants(thread_id,subject_id,last_read_at,muted) VALUES($1,$2,'2026-10-24T10:00:00.000Z',false),($1,$3,NULL,true)",
      [comment.lakeThread, alice.id, bob.id],
    );
    // Carol holds a colour; her only comment is on the deleted document.
    await client.query(
      "UPDATE subjects SET marker_color=CASE WHEN id=$1 THEN 3 ELSE 1 END WHERE id=ANY($2::uuid[])",
      [alice.id, [alice.id, carol.id]],
    );
    // --- Tags (DG-319): a live document with two tags (the second added
    // first), a team folder and a Personal subfolder with one each, and the
    // deleted document with one, which is not exported. ---
    await client.query(
      "INSERT INTO document_tags(document_id,label,position) VALUES($1,'Customer X',1),($1,'alpha',0),($2,'Gone tag',0)",
      [docs.lake.id, docs.gone.id],
    );
    await client.query(
      "INSERT INTO folder_tags(folder_id,label,position) VALUES($1,'Platform team',0),($2,'Ideas',0)",
      [platform.id, ideas.id],
    );
    // --- Theme artwork (DG-328): a picture uploaded for a theme to name,
    // stored the way the upload stores it, and another tenant's picture,
    // which is not exported. ---
    const themePicture = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect width="${randomBytes(4).readUInt32BE()}" height="1"/></svg>`,
    );
    const otherTenantPicture = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>',
    );
    await store.transaction((tx) =>
      tx.themeArtwork.put({
        tenantId,
        mediaType: "image/svg+xml",
        bytes: themePicture,
        actorId: alice.id,
        requestId: randomUUID(),
      }),
    );
    await store.transaction((tx) =>
      tx.themeArtwork.put({
        tenantId: randomUUID(),
        mediaType: "image/svg+xml",
        bytes: otherTenantPicture,
        actorId: alice.id,
        requestId: randomUUID(),
      }),
    );
    // --- Theme fonts (DG-549): a font file uploaded for a theme's typeface,
    // stored the way the upload stores it, and another tenant's font, which
    // is not exported. ---
    const themeFont = woff2Font(`backup ${randomBytes(4).toString("hex")}`);
    const otherTenantFont = ttfFont("other tenant");
    await store.transaction((tx) =>
      tx.themeFonts.put({
        tenantId,
        mediaType: "font/woff2",
        bytes: themeFont,
        actorId: alice.id,
        requestId: randomUUID(),
      }),
    );
    await store.transaction((tx) =>
      tx.themeFonts.put({
        tenantId: randomUUID(),
        mediaType: "font/ttf",
        bytes: otherTenantFont,
        actorId: alice.id,
        requestId: randomUUID(),
      }),
    );

    // --- Content details (DG-572): a media picture in a folder and the file
    // the lake was imported from, the same kind of picture on the deleted
    // document, a default design chosen twice, and the catalog's own image
    // and history, with another tenant's that are not exported. ---
    const detail = {
      folder: randomUUID(),
      item: randomUUID(),
      picture: randomUUID(),
      goneItem: randomUUID(),
      gonePicture: randomUUID(),
      source: randomUUID(),
      choices: [randomUUID(), randomUUID()],
      otherChoice: randomUUID(),
      seeded: randomUUID(),
      written: randomUUID(),
      otherChange: randomUUID(),
    };
    const detailBytes = {
      picture: Buffer.concat([
        Buffer.from("89504e470d0a1a0a", "hex"),
        randomBytes(80),
      ]),
      gonePicture: Buffer.concat([
        Buffer.from("89504e470d0a1a0a", "hex"),
        randomBytes(80),
      ]),
      source: Buffer.concat([Buffer.from("%PDF-1.7\n"), randomBytes(96)]),
      catalogImage: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h${randomBytes(3).readUInt16BE()}"/></svg>`,
      ),
      seeded: Buffer.from("vendor: acme\nparts: []\n"),
      written: Buffer.from("vendor: acme\nparts: [pump]\n"),
      otherTenant: Buffer.from("vendor: other-tenant\n"),
    };
    for (const [id, bytes, contentType] of [
      [detail.picture, detailBytes.picture, "image/png"],
      [detail.gonePicture, detailBytes.gonePicture, "image/png"],
      [detail.source, detailBytes.source, "application/pdf"],
    ]) {
      await client.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,$5,'validated')",
        [id, `details/${id}`, sha(bytes), bytes.byteLength, contentType],
      );
      await client.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [`details/${id}`, bytes],
      );
    }
    await client.query(
      "INSERT INTO document_folders(id,document_id,root,name,created_by) VALUES($1,$2,'media','Photos',$3)",
      [detail.folder, docs.lake.id, alice.id],
    );
    await client.query(
      "INSERT INTO document_media_items(id,document_id,folder_id,asset_id,kind,name,created_by) VALUES($1,$2,$3,$4,'picture','Pump room',$7),($5,$6,NULL,$8,'picture','Gone picture',$7)",
      [
        detail.item,
        docs.lake.id,
        detail.folder,
        detail.picture,
        detail.goneItem,
        docs.gone.id,
        alice.id,
        detail.gonePicture,
      ],
    );
    await client.query(
      "INSERT INTO document_import_sources(document_id,asset_id,file_name,media_type,created_by) VALUES($1,$2,'Lake report.pdf','application/pdf',$3)",
      [docs.lake.id, detail.source, alice.id],
    );
    await client.query(
      "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id,created_at) VALUES($1,$4,'theme',$6,$7,'r1','2026-12-01T08:00:00Z'),($2,$4,'theme',$8,$7,'r2','2026-12-02T08:00:00Z'),($3,$5,'theme',$6,$7,'r3','2026-12-03T08:00:00Z')",
      [
        ...detail.choices,
        detail.otherChoice,
        tenantId,
        randomUUID(),
        docs.lake.id,
        alice.id,
        docs.twinRoot.id,
      ],
    );
    const bare = (bytes) => sha(bytes).slice("sha256:".length);
    await client.query(
      "INSERT INTO hosted_catalog_images(tenant_id,name,media_type,image_bytes,revision,created_by) VALUES($1,'acme-logo','image/svg+xml',$2,$3,$4)",
      [
        tenantId,
        detailBytes.catalogImage,
        bare(detailBytes.catalogImage),
        alice.id,
      ],
    );
    for (const [id, tenant, version, action, oldBytes, newBytes, actor] of [
      [detail.seeded, tenantId, 1, "seed", null, detailBytes.seeded, null],
      [
        detail.written,
        tenantId,
        2,
        "write",
        detailBytes.seeded,
        detailBytes.written,
        alice.id,
      ],
      [
        detail.otherChange,
        randomUUID(),
        1,
        "seed",
        null,
        detailBytes.otherTenant,
        null,
      ],
    ])
      await client.query(
        "INSERT INTO hosted_catalog_history(id,tenant_id,version,action,role,vendor,old_revision,new_revision,old_text,new_text,actor_id) VALUES($1,$2,$3,$4,'parts','acme',$5,$6,$7,$8,$9)",
        [
          id,
          tenant,
          version,
          action,
          oldBytes && bare(oldBytes),
          bare(newBytes),
          oldBytes && oldBytes.toString("utf8"),
          newBytes.toString("utf8"),
          actor,
        ],
      );

    const live = async () =>
      (
        await client.query(
          "SELECT d.id, d.kind, d.visibility, d.head_revision_id, r.source_bytes, r.content_hash FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.deleted_at IS NULL ORDER BY d.id",
        )
      ).rows;
    const runRows = async () =>
      (
        await client.query(
          "SELECT * FROM backup_runs ORDER BY completed_at, id",
        )
      ).rows;
    const contentCounts = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*) FROM documents)::int AS documents,(SELECT count(*) FROM revisions)::int AS revisions,(SELECT count(*) FROM audit)::int AS audit,(SELECT count(*) FROM event_outbox)::int AS events,(SELECT epoch FROM policy_state) AS epoch",
        )
      ).rows[0];

    // --- The grant is exactly what the backup needs. ---
    const tableGrants = (
      await client.query(
        "SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee='atlas_backup' ORDER BY 1,2",
      )
    ).rows.map((r) => `${r.table_name}:${r.privilege_type}`);
    assert.deepEqual(tableGrants, ["backup_runs:INSERT", "backup_runs:SELECT"]);
    const columnGrants = (
      await client.query(
        "SELECT table_name, column_name FROM information_schema.column_privileges WHERE grantee='atlas_backup' AND privilege_type='SELECT' AND table_name<>'backup_runs' ORDER BY 1,2",
      )
    ).rows.map((r) => `${r.table_name}.${r.column_name}`);
    assert.deepEqual(columnGrants, [
      "asset_bytes.bytes",
      "asset_bytes.object_key",
      "asset_objects.byte_length",
      "asset_objects.content_hash",
      "asset_objects.content_type",
      "asset_objects.id",
      "asset_objects.object_key",
      "catalog_source_descriptors.document_id",
      "catalog_source_descriptors.format",
      "catalog_source_descriptors.role",
      "catalog_source_descriptors.vendor",
      "chart_conversions.block_id",
      "chart_conversions.changed_from_publication",
      "chart_conversions.chart_id",
      "chart_conversions.chart_revision_id",
      "chart_conversions.created_at",
      "chart_conversions.document_id",
      "chart_conversions.occurrence",
      "chart_conversions.source_hash",
      "chart_conversions.source_name",
      "chart_conversions.source_revision_id",
      "chart_conversions.source_title",
      "comment_entries.author_id",
      "comment_entries.body",
      "comment_entries.created_at",
      "comment_entries.deleted_at",
      "comment_entries.edited_at",
      "comment_entries.id",
      "comment_entries.mention_groups",
      "comment_entries.mentions",
      "comment_entries.picture_id",
      "comment_entries.thread_id",
      "comment_entries.via",
      "comment_participants.last_read_at",
      "comment_participants.muted",
      "comment_participants.subject_id",
      "comment_participants.thread_id",
      "comment_pictures.asset_id",
      "comment_pictures.created_at",
      "comment_pictures.document_id",
      "comment_pictures.uploaded_by",
      "comment_threads.anchor",
      "comment_threads.anchor_label",
      "comment_threads.created_at",
      "comment_threads.created_by",
      "comment_threads.document_id",
      "comment_threads.id",
      "comment_threads.mode",
      "comment_threads.orphaned",
      "comment_threads.orphaned_revision_id",
      "comment_threads.patch",
      "comment_threads.proposal_id",
      "comment_threads.publication_id",
      "comment_threads.published_anchor",
      "comment_threads.published_anchor_label",
      "comment_threads.resolved_at",
      "comment_threads.resolved_by",
      "comment_threads.resolved_note",
      "comment_threads.resolved_revision_id",
      "comment_threads.revision_id",
      "comment_threads.status",
      "content_package_publications.created_at",
      "content_package_publications.document_id",
      "content_package_publications.name",
      "content_package_publications.package_document_id",
      "content_package_publications.package_publication_id",
      "content_package_publications.pinned",
      "content_package_publications.publication_id",
      "content_package_publications.version",
      "content_theme_publications.created_at",
      "content_theme_publications.document_id",
      "content_theme_publications.pinned",
      "content_theme_publications.publication_id",
      "content_theme_publications.theme_document_id",
      "content_theme_publications.theme_name",
      "content_theme_publications.theme_publication_id",
      "content_theme_publications.theme_version",
      "copy_origins.document_id",
      "copy_origins.source_document_id",
      "copy_origins.source_publication_id",
      "copy_origins.source_revision_id",
      "design_defaults.actor_id",
      "design_defaults.created_at",
      "design_defaults.document_id",
      "design_defaults.id",
      "design_defaults.kind",
      "design_defaults.tenant_id",
      "design_package_draft_members.created_at",
      "design_package_draft_members.member_document_id",
      "design_package_draft_members.member_draft_document_id",
      "design_package_draft_members.package_draft_document_id",
      "design_package_members.changed",
      "design_package_members.created_at",
      "design_package_members.kind",
      "design_package_members.member_document_id",
      "design_package_members.member_publication_id",
      "design_package_members.name",
      "design_package_members.package_document_id",
      "design_package_members.publication_id",
      "design_package_members.version",
      "design_package_memberships.joined_at",
      "design_package_memberships.kind",
      "design_package_memberships.member_document_id",
      "design_package_memberships.name",
      "design_package_memberships.package_document_id",
      "design_package_memberships.tenant_id",
      "design_package_proposal_members.created_at",
      "design_package_proposal_members.expected_publication_id",
      "design_package_proposal_members.member_document_id",
      "design_package_proposal_members.proposal_id",
      "design_package_proposal_members.submitted_document_id",
      "design_package_proposal_members.submitted_revision_id",
      "document_block_revisions.block_id",
      "document_block_revisions.content_hash",
      "document_block_revisions.definition_yaml",
      "document_block_revisions.document_id",
      "document_block_revisions.id",
      "document_block_revisions.number",
      "document_blocks.deleted_at",
      "document_blocks.document_id",
      "document_blocks.head_revision_id",
      "document_blocks.id",
      "document_blocks.kind",
      "document_blocks.title",
      "document_folders.document_id",
      "document_folders.id",
      "document_folders.name",
      "document_folders.parent_id",
      "document_folders.root",
      "document_import_sources.asset_id",
      "document_import_sources.document_id",
      "document_import_sources.file_name",
      "document_import_sources.media_type",
      "document_media_items.asset_id",
      "document_media_items.document_id",
      "document_media_items.folder_id",
      "document_media_items.id",
      "document_media_items.kind",
      "document_media_items.name",
      "document_media_items.root",
      "document_publication_designs.created_at",
      "document_publication_designs.design_document_id",
      "document_publication_designs.design_name",
      "document_publication_designs.design_publication_id",
      "document_publication_designs.design_version",
      "document_publication_designs.document_id",
      "document_publication_designs.pinned",
      "document_publication_designs.publication_id",
      "document_tags.document_id",
      "document_tags.label",
      "document_tags.position",
      "document_tags.tag_key",
      "documents.created_at",
      "documents.deleted_at",
      "documents.folder_id",
      "documents.head_revision_id",
      "documents.id",
      "documents.kind",
      "documents.owner_id",
      "documents.parent_document_id",
      "documents.position",
      "documents.publication_id",
      "documents.published_as",
      "documents.title",
      "documents.visibility",
      "folder_publication_folders.action",
      "folder_publication_folders.depth",
      "folder_publication_folders.folder_publication_id",
      "folder_publication_folders.name",
      "folder_publication_folders.public_folder_id",
      "folder_publication_folders.public_parent_id",
      "folder_publication_folders.source_folder_id",
      "folder_publication_items.action",
      "folder_publication_items.content_hash",
      "folder_publication_items.folder_publication_id",
      "folder_publication_items.kind",
      "folder_publication_items.position",
      "folder_publication_items.public_document_id",
      "folder_publication_items.source_document_id",
      "folder_publication_items.source_folder_id",
      "folder_publication_items.source_revision_id",
      "folder_publication_items.title",
      "folder_publications.batch_count",
      "folder_publications.created_at",
      "folder_publications.decision_actor_id",
      "folder_publications.decision_at",
      "folder_publications.decision_comment",
      "folder_publications.destination_folder_id",
      "folder_publications.failure_at",
      "folder_publications.failure_code",
      "folder_publications.failure_position",
      "folder_publications.folders_done",
      "folder_publications.id",
      "folder_publications.mode",
      "folder_publications.named_audience",
      "folder_publications.public_folder_id",
      "folder_publications.published_count",
      "folder_publications.requester_id",
      "folder_publications.source_folder_id",
      "folder_publications.status",
      "folder_publications.stopped_actor_id",
      "folder_publications.stopped_at",
      "folder_publications.summary",
      "folder_publications.tenant_id",
      "folder_tags.folder_id",
      "folder_tags.label",
      "folder_tags.position",
      "folder_tags.tag_key",
      "folders.deleted_at",
      "folders.id",
      "folders.name",
      "folders.parent_id",
      "folders.personal_owner_id",
      "form_answers.at",
      "form_answers.form_id",
      "form_answers.gone_at",
      "form_answers.once",
      "form_answers.respondent",
      "form_answers.row_id",
      "form_answers.store_id",
      "hosted_catalog_history.action",
      "hosted_catalog_history.actor_id",
      "hosted_catalog_history.created_at",
      "hosted_catalog_history.id",
      "hosted_catalog_history.new_revision",
      "hosted_catalog_history.new_text",
      "hosted_catalog_history.old_revision",
      "hosted_catalog_history.old_text",
      "hosted_catalog_history.role",
      "hosted_catalog_history.tenant_id",
      "hosted_catalog_history.vendor",
      "hosted_catalog_history.version",
      "hosted_catalog_images.image_bytes",
      "hosted_catalog_images.media_type",
      "hosted_catalog_images.name",
      "hosted_catalog_images.revision",
      "hosted_catalog_images.tenant_id",
      "hosted_catalog_sources.revision",
      "hosted_catalog_sources.role",
      "hosted_catalog_sources.source_text",
      "hosted_catalog_sources.tenant_id",
      "hosted_catalog_sources.vendor",
      "hosted_design_art.image_bytes",
      "hosted_design_art.media_type",
      "hosted_design_art.revision",
      "hosted_design_art.tenant_id",
      "hosted_design_pieces.image_bytes",
      "hosted_design_pieces.media_type",
      "hosted_design_pieces.revision",
      "hosted_design_pieces.tenant_id",
      "proposal_display_metadata.proposal_id",
      "proposal_display_metadata.status",
      "proposal_display_metadata.submission_summary",
      "proposal_display_metadata.submitted_kind",
      "proposal_display_metadata.submitted_title",
      "proposal_display_metadata.tenant_id",
      "proposals.approved_revision_id",
      "proposals.author_id",
      "proposals.comment",
      "proposals.created_at",
      "proposals.created_document_id",
      "proposals.created_revision_id",
      "proposals.decision_actor_id",
      "proposals.decision_at",
      "proposals.decision_comment",
      "proposals.expected_publication_id",
      "proposals.id",
      "proposals.publication_document_id",
      "proposals.publication_revision_document_id",
      "proposals.publication_revision_id",
      "proposals.redraw_design",
      "proposals.resealed_revision_id",
      "proposals.status",
      "proposals.submitted_document_id",
      "proposals.submitted_revision_id",
      "proposals.target_document_id",
      "proposals.target_folder_id",
      "proposals.version",
      "publication_dependencies.content_hash",
      "publication_dependencies.document_id",
      "publication_dependencies.hash_meaning",
      "publication_dependencies.kind",
      "publication_dependencies.publication_id",
      "publication_dependencies.reference",
      "publication_dependencies.revision_id",
      "publication_dependencies.source_publication_id",
      "publication_dependencies.source_target_document_id",
      "publication_display_metadata.kind",
      "publication_display_metadata.publication_id",
      "publication_display_metadata.source_reviewed_proposal_id",
      "publication_display_metadata.status",
      "publication_display_metadata.tenant_id",
      "publication_display_metadata.title",
      "publications.approver_id",
      "publications.author_id",
      "publications.created_at",
      "publications.document_id",
      "publications.id",
      "publications.number",
      "publications.proposal_id",
      "publications.renderer_version",
      "publications.revision_document_id",
      "publications.revision_id",
      "review_approval_receipts.approver_id",
      "review_approval_receipts.proposal_id",
      "review_approval_receipts.proposal_version",
      "revision_assets.asset_id",
      "revision_assets.revision_id",
      "revision_block_pins.block_id",
      "revision_block_pins.block_revision_id",
      "revision_block_pins.document_id",
      "revision_block_pins.revision_id",
      "revision_catalog_manifests.registration_snapshot",
      "revision_catalog_manifests.revision_id",
      "revision_catalog_snapshots.adapter_version",
      "revision_catalog_snapshots.canonical_metadata",
      "revision_catalog_snapshots.icon_index_hash",
      "revision_catalog_snapshots.metadata_hash",
      "revision_catalog_snapshots.position",
      "revision_catalog_snapshots.provenance",
      "revision_catalog_snapshots.reference",
      "revision_catalog_snapshots.requested_references",
      "revision_catalog_snapshots.revision_id",
      "revision_catalog_sources.content_hash",
      "revision_catalog_sources.document_id",
      "revision_catalog_sources.position",
      "revision_catalog_sources.reference",
      "revision_catalog_sources.revision_id",
      "revision_catalog_sources.role",
      "revision_catalog_sources.source_publication_id",
      "revision_catalog_sources.source_revision_id",
      "revision_catalog_sources.source_target_document_id",
      "revision_catalog_sources.vendor",
      "revision_conversions.authored_revision_id",
      "revision_conversions.document_id",
      "revision_conversions.revision_id",
      "revision_dependencies.content_hash",
      "revision_dependencies.dependency_revision_id",
      "revision_dependencies.document_id",
      "revision_dependencies.hash_meaning",
      "revision_dependencies.kind",
      "revision_dependencies.reference",
      "revision_dependencies.revision_id",
      "revision_dependencies.source_publication_id",
      "revision_dependencies.source_target_document_id",
      "revision_override_bases.basis_revision_id",
      "revision_override_bases.body_hash",
      "revision_override_bases.directive",
      "revision_override_bases.fragment",
      "revision_override_bases.occurrence",
      "revision_override_bases.reference",
      "revision_override_bases.revision_id",
      "revision_override_bases.source_hash",
      "revisions.actor_id",
      "revisions.content_hash",
      "revisions.created_at",
      "revisions.diagnostics",
      "revisions.document_id",
      "revisions.id",
      "revisions.parent_revision_id",
      "revisions.renderer_version",
      "revisions.review_base_publication_id",
      "revisions.review_target_id",
      "revisions.revision_kind",
      "revisions.schema_version",
      "revisions.source_bytes",
      "revisions.summary",
      "revisions.valid",
      "schema_migrations.version",
      "shared_arrangement_folders.created_at",
      "shared_arrangement_folders.id",
      "shared_arrangement_folders.name",
      "shared_arrangement_folders.parent_id",
      "shared_arrangement_folders.subject_id",
      "shared_arrangement_folders.tenant_id",
      "shared_arrangement_folders.updated_at",
      "shared_arrangement_folders.version",
      "shared_placements.area",
      "shared_placements.basis",
      "shared_placements.folder_id",
      "shared_placements.item_id",
      "shared_placements.item_kind",
      "shared_placements.placed_at",
      "shared_placements.subject_id",
      "story_publication_templates.created_at",
      "story_publication_templates.document_id",
      "story_publication_templates.pinned",
      "story_publication_templates.publication_id",
      "story_publication_templates.template_document_id",
      "story_publication_templates.template_name",
      "story_publication_templates.template_publication_id",
      "story_publication_templates.template_version",
      "subjects.display_name",
      "subjects.id",
      "subjects.marker_color",
      "subjects.tenant_id",
      "table_links.column_key",
      "table_links.row_id",
      "table_links.store_id",
      "table_links.target_row_id",
      "table_links.target_store_id",
      "table_row_changes.actor",
      "table_row_changes.after",
      "table_row_changes.at",
      "table_row_changes.before",
      "table_row_changes.row_id",
      "table_row_changes.seq",
      "table_row_changes.store_id",
      "table_row_changes.via",
      "table_rows.cells",
      "table_rows.created_at",
      "table_rows.created_by",
      "table_rows.id",
      "table_rows.position",
      "table_rows.private_answer",
      "table_rows.store_id",
      "table_rows.updated_at",
      "table_rows.updated_by",
      "table_rows.version",
      "table_rows.via_form",
      "table_stores.bytes",
      "table_stores.change_seq",
      "table_stores.created_at",
      "table_stores.document_id",
      "table_stores.history_from",
      "table_stores.id",
      "table_stores.kind",
      "table_stores.proposal_id",
      "table_stores.row_count",
      "table_stores.shown_columns",
      "table_stores.shown_in",
      "table_stores.source_document_id",
      "table_stores.source_store_id",
      "table_stores.source_view",
      "table_stores.tail",
      "table_stores.tenant_id",
      "template_review_stories.created_at",
      "template_review_stories.document_id",
      "template_review_stories.position",
      "template_review_stories.proposal_id",
      "theme_artwork.content_hash",
      "theme_artwork.image_bytes",
      "theme_artwork.media_type",
      "theme_artwork.tenant_id",
      "theme_fonts.content_hash",
      "theme_fonts.font_bytes",
      "theme_fonts.media_type",
      "theme_fonts.tenant_id",
    ]);
    assert.equal(
      (
        await client.query(
          "SELECT count(*)::int AS n FROM information_schema.column_privileges WHERE grantee='atlas_backup' AND privilege_type<>'SELECT' AND table_name<>'backup_runs'",
        )
      ).rows[0].n,
      0,
    );
    // ...and nothing else: no content writes, no audit, no secrets, no DDL.
    const before = await contentCounts();
    for (const sql of [
      "UPDATE documents SET title='x'",
      "DELETE FROM documents",
      "UPDATE revisions SET summary='x'",
      "DELETE FROM revisions",
      "TRUNCATE revisions",
      "INSERT INTO folders(id,name,access_mode,policy_revision) VALUES (gen_random_uuid(),'x','inherited',gen_random_uuid())",
      `INSERT INTO audit(id,actor_id,action,resource_id,request_id) VALUES (gen_random_uuid(),'${alice.id}','backup.forged',gen_random_uuid(),'r')`,
      "SELECT * FROM audit LIMIT 1",
      "SELECT token_hash FROM sessions LIMIT 1",
      "SELECT * FROM sessions LIMIT 1",
      "SELECT * FROM api_keys LIMIT 1",
      "SELECT secret_hash FROM api_keys LIMIT 1",
      "SELECT * FROM provisioning_tokens LIMIT 1",
      "SELECT secret_hash FROM provisioning_tokens LIMIT 1",
      "SELECT * FROM subject_directory_blocks LIMIT 1",
      // DG-615: erasure receipts are not in the backup.
      "SELECT * FROM table_erasures LIMIT 1",
      "SELECT * FROM table_erasure_runs LIMIT 1",
      "SELECT * FROM login_attempts LIMIT 1",
      "SELECT * FROM folder_grants LIMIT 1",
      "SELECT * FROM folder_owners LIMIT 1",
      "SELECT * FROM proposals LIMIT 1",
      "SELECT object_id FROM subjects LIMIT 1",
      "SELECT suspension_reason FROM subjects LIMIT 1",
      "SELECT restored_from_revision_id FROM revisions LIMIT 1",
      "SELECT * FROM documents LIMIT 1",
      "SELECT epoch FROM policy_state FOR SHARE",
      "UPDATE backup_runs SET document_count=0",
      "DELETE FROM backup_runs",
      "TRUNCATE backup_runs",
      "CREATE TABLE backup_scratch(id int)",
      "UPDATE schema_migrations SET name='x'",
      "SELECT * FROM asset_objects LIMIT 1",
      "SELECT status FROM asset_objects LIMIT 1",
      "SELECT * FROM asset_uploads LIMIT 1",
      "INSERT INTO revision_assets(revision_id,asset_id) VALUES (gen_random_uuid(),gen_random_uuid())",
      "DELETE FROM revision_assets",
      "UPDATE comment_threads SET status='open'",
      "DELETE FROM comment_entries",
      "INSERT INTO comment_participants(thread_id,subject_id) VALUES (gen_random_uuid(),gen_random_uuid())",
      "UPDATE subjects SET marker_color=0",
      "SELECT * FROM notification_entries LIMIT 1",
      // DG-300: the arrangement is read-only for the backup.
      "UPDATE shared_placements SET area='top'",
      "DELETE FROM shared_arrangement_folders",
      `INSERT INTO shared_arrangement_folders(id,tenant_id,subject_id,name) VALUES (gen_random_uuid(),'${tenantId}','${alice.id}','x')`,
      // DG-319: tags are read-only for the backup, and only these columns.
      "UPDATE document_tags SET position=0",
      "DELETE FROM folder_tags",
      `INSERT INTO document_tags(document_id,label,position) VALUES ('${docs.lake.id}','x',9)`,
      "SELECT created_at FROM document_tags LIMIT 1",
      "SELECT * FROM folder_tags LIMIT 1",
      "SELECT * FROM tag_adoption_state",
      // DG-80: publications and proposals are read-only for the backup, and
      // only these columns: no reader list, no transaction mark, no writes.
      "SELECT reader_ids FROM folder_publications LIMIT 1",
      "SELECT creation_xid FROM revisions LIMIT 1",
      // DG-557: what the conversion of older charts recorded is read-only.
      "UPDATE revision_conversions SET authored_revision_id=NULL",
      "SELECT saved_at FROM revision_conversions LIMIT 1",
      "DELETE FROM chart_conversions",
      // DG-572: the review history and the content details are read-only too.
      "UPDATE design_defaults SET kind=kind",
      "DELETE FROM hosted_catalog_history",
      "DELETE FROM review_approval_receipts",
      "UPDATE copy_origins SET document_id=document_id",
      "SELECT * FROM hosted_catalog_images LIMIT 1",
      "SELECT * FROM publications LIMIT 1",
      "UPDATE proposals SET status='withdrawn'",
      "DELETE FROM publication_dependencies",
      "UPDATE documents SET publication_id=NULL",
      "UPDATE folder_publications SET status='withdrawn'",
    ])
      await assert.rejects(role.query(sql), denied, sql);
    assert.deepEqual(await contentCounts(), before);
    // DG-572: whether a request was for named people is readable, and of the
    // request's reader facts only that: the reader list and the two locking
    // columns are the only columns the backup cannot read.
    assert.deepEqual(
      (await role.query("SELECT named_audience FROM folder_publications")).rows,
      [{ named_audience: true }],
    );
    const { rows: requestColumns } = await client.query(
      `SELECT a.attname,
         has_column_privilege('atlas_backup', a.attrelid, a.attnum, 'SELECT') AS readable
       FROM pg_attribute a
       WHERE a.attrelid='public.folder_publications'::regclass AND a.attnum>0 AND NOT a.attisdropped
       ORDER BY a.attname`,
    );
    assert.deepEqual(
      requestColumns.filter((c) => !c.readable).map((c) => c.attname),
      ["creation_xid", "reader_ids", "version"],
    );

    // --- Shared with me arrangements (DG-300, owner decision 2026-11-01). ---
    // Nobody has arranged anything yet: the export, as atlas_backup, has no
    // arrangement file and no manifest section (compared with the CLI run
    // below). Through the service with an in-memory writer, so no run row.
    const memoryExport = async () => {
      const files = new Map();
      const memoryStore = createBackupStore({
        connectionString: backupUrl.href,
        ssl: false,
      });
      try {
        await createBackupExportServices({
          store: memoryStore,
          tenantId,
        }).exportBackup({
          writer: {
            writeDocument: async (f) => files.set(f.path, Buffer.from(f.bytes)),
            writeManifest: async (m) => files.set(m.name, Buffer.from(m.bytes)),
            verify: async () => {},
          },
        });
      } finally {
        await memoryStore.close();
      }
      return files;
    };
    const unarranged = await memoryExport();
    const unarrangedManifest = JSON.parse(
      unarranged.get(BACKUP_MANIFEST_NAME).toString("utf8"),
    );
    assert.equal(
      Object.hasOwn(unarrangedManifest, "sharedArrangements"),
      false,
    );
    assert.equal(
      [...unarranged.keys()].some((p) => p.startsWith("shared-arrangements/")),
      false,
    );
    // Alice keeps a folder with one item in it; Bob moved one item into the
    // "Shared with everyone" group.
    const arrangement = {
      folder: randomUUID(),
      item: randomUUID(),
      bobItem: randomUUID(),
      grantRow: randomUUID(),
    };
    await client.query(
      "INSERT INTO shared_arrangement_folders(id,tenant_id,subject_id,name,created_at,updated_at) VALUES($1,$2,$3,'Archive','2026-11-01T09:00:00.000Z','2026-11-01T09:00:00.000Z')",
      [arrangement.folder, tenantId, alice.id],
    );
    await client.query(
      "INSERT INTO shared_placements(subject_id,item_kind,item_id,area,folder_id,basis,placed_at) VALUES($1,'folder',$2,'folder',$3,ARRAY[$4::uuid],'2026-11-01T09:01:00.000Z'),($5,'folder',$6,'everyone',NULL,'{}','2026-11-01T09:02:00.000Z')",
      [
        alice.id,
        arrangement.item,
        arrangement.folder,
        arrangement.grantRow,
        bob.id,
        arrangement.bobItem,
      ],
    );

    // --- A complete backup through the CLI, as the atlas_backup role. ---
    const backupEnv = {
      ATLAS_BACKUP_DATABASE_URL: backupUrl.href,
      ATLAS_BACKUP_DATABASE_TLS: "disable",
      ATLAS_BACKUP_TENANT_ID: tenantId,
    };
    out = await realpath(await mkdtemp(join(tmpdir(), "atlas-backup-out-")));
    const report = await runBackupCli({
      argv: ["--out", "backup"],
      env: backupEnv,
      cwd: out,
    });
    assert.deepEqual(
      await contentCounts(),
      before,
      "the backup changes no content, audit or policy",
    );
    const root = join(out, "backup");
    const manifestFile = await readFile(join(root, BACKUP_MANIFEST_NAME));
    const manifest = JSON.parse(manifestFile.toString("utf8"));
    assert.equal(sha(manifestFile), report.manifestDigest);
    // Every live head, byte-exact; nothing deleted.
    const heads = await live();
    assert.equal(heads.length, Object.keys(docs).length - 1);
    assert.deepEqual(
      manifest.items.map((i) => i.documentId).sort(),
      heads.map((h) => h.id).sort(),
    );
    assert.equal(
      manifest.items.some((i) => i.documentId === docs.gone.id),
      false,
    );
    for (const h of heads) {
      const item = manifest.items.find((i) => i.documentId === h.id);
      const bytes = await readFile(join(root, ...item.path.split("/")));
      assert.ok(bytes.equals(h.source_bytes), item.path);
      assert.equal(item.contentHash, h.content_hash);
      assert.equal(item.revisionId, h.head_revision_id);
      assert.equal(item.byteLength, h.source_bytes.byteLength);
      assert.equal(item.kind, h.kind);
      assert.equal(item.visibility, h.visibility);
    }
    const deletedBytes = Buffer.from(yaml("Deleted plan"));
    for (const item of manifest.items)
      assert.equal(
        (await readFile(join(root, ...item.path.split("/")))).equals(
          deletedBytes,
        ),
        false,
      );
    assert.equal(JSON.stringify(manifest).includes("Deleted plan"), false);

    // Comments: one file per exported document with threads, the picture
    // byte-exact, every named person and marker colour; nothing of the
    // deleted document.
    const commentFile = async (path) =>
      readFile(join(root, ...path.split("/")));
    assert.deepEqual(
      manifest.comments.files.map((f) => f.documentId).sort(),
      [docs.lake.id, docs.secret.id].sort(),
    );
    for (const f of [
      ...manifest.comments.files,
      ...manifest.comments.pictures,
      manifest.comments.people,
    ]) {
      const bytes = await commentFile(f.path);
      assert.equal(sha(bytes), f.contentHash, f.path);
      assert.equal(bytes.byteLength, f.byteLength, f.path);
    }
    const lakeComments = JSON.parse(
      await commentFile(`comments/${docs.lake.id}.json`),
    );
    assert.equal(lakeComments.threads.length, 1);
    const [lakeThread] = lakeComments.threads;
    assert.equal(lakeThread.id, comment.lakeThread);
    assert.deepEqual(lakeThread.anchor, { id: "a", kind: "element" });
    assert.equal(lakeThread.createdAt, "2026-10-24T08:00:00.123Z");
    assert.deepEqual(
      lakeThread.entries.map((e) => [e.id, e.body, e.deletedAt]),
      [
        [comment.reply, "See the picture, @Bob", null],
        [comment.tombstone, "", "2026-10-24T08:30:00.000Z"],
      ],
    );
    assert.deepEqual(lakeThread.entries[0].mentions, [bob.id]);
    assert.equal(lakeThread.entries[0].pictureId, comment.picture);
    assert.equal(lakeThread.entries[0].via, "mcp");
    assert.deepEqual(
      lakeThread.participants.map((x) => [x.subjectId, x.muted]),
      [
        [alice.id, false],
        [bob.id, true],
      ].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    );
    const secretComments = JSON.parse(
      await commentFile(`comments/${docs.secret.id}.json`),
    );
    assert.equal(secretComments.threads[0].status, "resolved");
    assert.equal(secretComments.threads[0].resolvedBy, bob.id);
    assert.equal(secretComments.threads[0].resolvedNote, "Fixed");
    assert.deepEqual(manifest.comments.pictures, [
      {
        path: `comments/pictures/${comment.picture}.png`,
        pictureId: comment.picture,
        documentId: docs.lake.id,
        uploadedBy: alice.id,
        createdAt: manifest.comments.pictures[0].createdAt,
        contentType: "image/png",
        contentHash: sha(picture),
        byteLength: picture.byteLength,
      },
    ]);
    assert.ok(
      (await commentFile(`comments/pictures/${comment.picture}.png`)).equals(
        picture,
      ),
    );
    const people = JSON.parse(await commentFile("comments/people.json")).people;
    assert.deepEqual(
      people,
      [
        { id: alice.id, displayName: "Alice Example", markerColor: 3 },
        { id: bob.id, displayName: "Bob", markerColor: null },
        { id: carol.id, displayName: "Carol", markerColor: 1 },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
    for (const f of manifest.comments.files)
      assert.equal(
        (await commentFile(f.path)).includes("Deleted document comment"),
        false,
      );
    assert.equal(
      manifestFile.includes("See the picture"),
      false,
      "the manifest holds no comment text",
    );

    // Shared with me arrangements: one file per person, byte-checked against
    // the manifest, which names no folder.
    assert.deepEqual(
      manifest.sharedArrangements.files.map((f) => f.subjectId).sort(),
      [alice.id, bob.id].sort(),
    );
    assert.deepEqual(manifest.sharedArrangements.scope, {
      folders: "current",
      placements: "as-stored",
      restore: "not-supported",
    });
    for (const f of manifest.sharedArrangements.files) {
      assert.equal(f.path, `shared-arrangements/${f.subjectId}.json`);
      const bytes = await commentFile(f.path);
      assert.equal(sha(bytes), f.contentHash, f.path);
      assert.equal(bytes.byteLength, f.byteLength, f.path);
    }
    assert.deepEqual(
      JSON.parse(await commentFile(`shared-arrangements/${alice.id}.json`)),
      {
        format: "atlas-backup-shared-arrangement",
        formatVersion: 1,
        person: { id: alice.id, displayName: "Alice Example" },
        folders: [
          {
            id: arrangement.folder,
            parentId: null,
            name: "Archive",
            version: 1,
            createdAt: "2026-11-01T09:00:00.000Z",
            updatedAt: "2026-11-01T09:00:00.000Z",
          },
        ],
        placements: [
          {
            itemKind: "folder",
            itemId: arrangement.item,
            area: "folder",
            folderId: arrangement.folder,
            basis: [arrangement.grantRow],
            placedAt: "2026-11-01T09:01:00.000Z",
          },
        ],
      },
    );
    const bobArrangement = JSON.parse(
      await commentFile(`shared-arrangements/${bob.id}.json`),
    );
    assert.deepEqual(bobArrangement.folders, []);
    assert.deepEqual(bobArrangement.placements, [
      {
        itemKind: "folder",
        itemId: arrangement.bobItem,
        area: "everyone",
        folderId: null,
        basis: [],
        placedAt: "2026-11-01T09:02:00.000Z",
      },
    ]);
    assert.equal(manifestFile.includes("Archive"), false);
    // Tags: one file, byte-checked against the manifest, which holds no tag
    // text; labels in their stored spelling and order; nothing of the
    // deleted document.
    const tagFile = await commentFile("tags/tags.json");
    assert.deepEqual(manifest.tags, {
      scope: {
        documents: "live",
        folders: "live",
        order: "as-stored",
        restore: "documents-only",
      },
      documentCount: 1,
      folderCount: 2,
      tagCount: 4,
      files: [
        {
          path: "tags/tags.json",
          documentCount: 1,
          folderCount: 2,
          tagCount: 4,
          contentHash: sha(tagFile),
          byteLength: tagFile.byteLength,
        },
      ],
    });
    const byId = (entries) =>
      Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
    assert.deepEqual(JSON.parse(tagFile), {
      format: "atlas-backup-tags",
      formatVersion: 1,
      documents: { [docs.lake.id]: ["alpha", "Customer X"] },
      folders: byId([
        [platform.id, ["Platform team"]],
        [ideas.id, ["Ideas"]],
      ]),
    });
    assert.equal(tagFile.includes("Gone tag"), false);
    assert.equal(manifestFile.includes("Customer X"), false);
    assert.equal(report.tagFileCount, 1);
    // Blocks (DG-80): one file for the lake document, byte-checked against
    // the manifest, which holds no definition or title. The chart at its
    // edited head and at the revision the saved text pins, the deleted table
    // the text still shows, the never-referenced pricing block; nothing of
    // the deleted document's block.
    const blockPath = `blocks/${docs.lake.id}.json`;
    const blockFile = await commentFile(blockPath);
    assert.deepEqual(manifest.blocks, {
      scope: {
        documents: "live",
        blocks: "live-or-pinned-by-current-revision",
        revisions: "current-and-pinned",
        restore: "supported",
      },
      documentCount: 1,
      blockCount: 3,
      revisionCount: 4,
      files: [
        {
          path: blockPath,
          documentId: docs.lake.id,
          blockCount: 3,
          revisionCount: 4,
          contentHash: sha(blockFile),
          byteLength: blockFile.byteLength,
        },
      ],
    });
    const blockRevision = (revisionId, number, text) => ({
      revisionId,
      number,
      contentHash: sha(Buffer.from(text, "utf8")),
      definitionYaml: text,
    });
    assert.deepEqual(JSON.parse(blockFile), {
      format: "atlas-backup-blocks",
      formatVersion: 1,
      documentId: docs.lake.id,
      revisionId: saved.headRevisionId,
      blocks: [
        {
          blockId: block.chart,
          kind: "chart",
          title: "Revenue",
          deleted: false,
          headRevisionId: block.chart2,
          pinnedRevisionId: block.chart1,
          revisions: [
            blockRevision(block.chart1, 1, blockText.chart1),
            blockRevision(block.chart2, 2, blockText.chart2),
          ],
        },
        {
          blockId: block.table,
          kind: "datatable",
          title: "Regions",
          deleted: true,
          headRevisionId: block.table1,
          pinnedRevisionId: block.table1,
          revisions: [blockRevision(block.table1, 1, blockText.table)],
        },
        {
          blockId: block.spare,
          kind: "pricing",
          title: "Plans",
          deleted: false,
          headRevisionId: block.spare1,
          pinnedRevisionId: null,
          revisions: [blockRevision(block.spare1, 1, blockText.spare)],
        },
      ].sort((a, b) => (a.blockId < b.blockId ? -1 : 1)),
    });
    assert.equal(blockFile.includes("Gone hero"), false);
    assert.equal(manifestFile.includes("Revenue"), false);
    assert.equal(manifestFile.includes("type: bar"), false);
    assert.equal(report.blockFileCount, 1);
    // Publications and proposals (DG-80, owner decision 2026-11-24): the
    // lake's publication with the bytes it published (its first revision,
    // not the saved head), the shared note's pointing at its exported text,
    // Carol's open proposal, Bob's open folder request without its reader
    // list; the approved proposals behind the publications are closed and
    // only in the review history below. The manifest lists each file by hash and holds no text.
    const lakePublished = Buffer.from(yaml("Ingest"), "utf8");
    const itemPath = (d) =>
      manifest.items.find((i) => i.documentId === d.id).path;
    assert.deepEqual(manifest.reviews.scope, {
      documents: "live",
      publications: "current",
      proposals: "open",
      folderPublications: "open",
      history: "review-history-section",
      permissions: "not-exported",
      restore: "not-supported",
    });
    assert.equal(manifest.reviews.publicationCount, 2);
    assert.equal(manifest.reviews.proposalCount, 1);
    assert.equal(manifest.reviews.folderPublicationCount, 1);
    assert.deepEqual(
      manifest.reviews.files.map((f) => f.path).sort(),
      [
        `folder-publications/${review.request}.json`,
        `proposals/${review.twin.id}.json`,
        `publications/${docs.aliceShared.id}.json`,
        `publications/${docs.lake.id}.json`,
      ].sort(),
    );
    assert.deepEqual(manifest.reviews.revisionFiles, [
      {
        path: `publications/${docs.lake.id}.yaml`,
        documentId: docs.lake.id,
        revisionId: docs.lake.headRevisionId,
        contentHash: sha(lakePublished),
        byteLength: lakePublished.byteLength,
      },
    ]);
    for (const f of [
      ...manifest.reviews.files,
      ...manifest.reviews.revisionFiles,
    ]) {
      const bytes = await commentFile(f.path);
      assert.equal(sha(bytes), f.contentHash, f.path);
      assert.equal(bytes.byteLength, f.byteLength, f.path);
    }
    assert.ok(
      (await commentFile(`publications/${docs.lake.id}.yaml`)).equals(
        lakePublished,
      ),
    );
    const lakePublication = JSON.parse(
      await commentFile(`publications/${docs.lake.id}.json`),
    );
    assert.ok(Number.isFinite(Date.parse(lakePublication.createdAt)));
    assert.deepEqual(lakePublication, {
      format: "atlas-backup-publication",
      formatVersion: 1,
      documentId: docs.lake.id,
      publicationId: review.lake.publication.id,
      number: 1,
      proposalId: review.lake.proposal.id,
      author: { id: alice.id, displayName: "Alice Example" },
      approver: { id: bob.id, displayName: "Bob" },
      rendererVersion: "fixture",
      createdAt: lakePublication.createdAt,
      title: "Ingest",
      kind: "diagram",
      approval: {
        comment: "Ship it",
        decidedAt: "2026-11-24T07:00:00.000Z",
      },
      revision: {
        documentId: docs.lake.id,
        revisionId: docs.lake.headRevisionId,
        contentHash: sha(lakePublished),
        byteLength: lakePublished.byteLength,
        bytesPath: `publications/${docs.lake.id}.yaml`,
      },
      dependencies: [],
    });
    const notePublication = JSON.parse(
      await commentFile(`publications/${docs.aliceShared.id}.json`),
    );
    assert.equal(notePublication.publicationId, review.note.publication.id);
    assert.equal(notePublication.title, "Shared note");
    assert.equal(
      notePublication.revision.bytesPath,
      itemPath(docs.aliceShared),
    );
    const twinProposal = JSON.parse(
      await commentFile(`proposals/${review.twin.id}.json`),
    );
    assert.ok(Number.isFinite(Date.parse(twinProposal.createdAt)));
    assert.deepEqual(twinProposal, {
      format: "atlas-backup-proposal",
      formatVersion: 1,
      proposalId: review.twin.id,
      targetDocumentId: docs.twinRoot.id,
      targetFolderId: null,
      expectedPublicationId: null,
      resealedRevisionId: null,
      redrawDesign: null,
      author: { id: carol.id, displayName: "Carol" },
      createdAt: twinProposal.createdAt,
      title: "Ingest",
      kind: "diagram",
      summary: "Renames the twin",
      revision: {
        documentId: docs.twinRoot.id,
        revisionId: docs.twinRoot.headRevisionId,
        contentHash: sha(Buffer.from(yaml("Twin"), "utf8")),
        byteLength: Buffer.byteLength(yaml("Twin")),
        bytesPath: itemPath(docs.twinRoot),
      },
    });
    const request = JSON.parse(
      await commentFile(`folder-publications/${review.request}.json`),
    );
    assert.equal(request.format, "atlas-backup-folder-publication");
    assert.deepEqual(request.requester, { id: bob.id, displayName: "Bob" });
    assert.equal(Object.hasOwn(request, "readerIds"), false);
    assert.equal(JSON.stringify(request).includes(alice.id), false);
    assert.equal(request.summary, "Publish the lake");
    assert.deepEqual(
      request.items.map((i) => [i.position, i.sourceDocumentId, i.title]),
      [[0, docs.lake.id, "Ingest"]],
    );
    assert.deepEqual(
      request.folders.map((f) => [f.sourceFolderId, f.name]),
      [[data.id, "Data/Lake"]],
    );
    for (const text of ["Ship it", "Renames the twin", "Publish the lake"])
      assert.equal(manifestFile.includes(text), false, text);
    assert.equal(report.reviewFileCount, 5);
    // The review history (DG-572): both approved proposals with the decision
    // and the receipt the database wrote, Carol's open one and Bob's request,
    // each naming its exact texts by hash; nothing of the deleted document.
    const history = manifest.reviewHistory;
    assert.deepEqual(
      [
        history.publicationCount,
        history.proposalCount,
        history.folderRequestCount,
      ],
      [2, 3, 1],
    );
    assert.deepEqual(
      history.files.map((f) => f.path).sort(),
      [
        `review-history/documents/${docs.aliceShared.id}.json`,
        `review-history/documents/${docs.lake.id}.json`,
        `review-history/documents/${docs.twinRoot.id}.json`,
        `review-history/folder-requests/${review.request}.json`,
      ].sort(),
    );
    const historyFile = async (path) =>
      JSON.parse(await commentFile(`review-history/${path}.json`));
    const lakeHistory = await historyFile(`documents/${docs.lake.id}`);
    assert.deepEqual(
      lakeHistory.publications.map((p) => [
        p.publicationId,
        p.number,
        p.proposalId,
        p.revisionId,
        p.authorId,
        p.approverId,
        p.title,
      ]),
      [
        [
          review.lake.publication.id,
          1,
          review.lake.proposal.id,
          docs.lake.headRevisionId,
          alice.id,
          bob.id,
          "Ingest",
        ],
      ],
    );
    assert.deepEqual(
      lakeHistory.proposals.map((p) => [
        p.proposalId,
        p.status,
        p.version,
        p.decision,
        p.approvalReceipt,
      ]),
      [
        [
          review.lake.proposal.id,
          "approved",
          2,
          {
            actorId: bob.id,
            decidedAt: "2026-11-24T07:00:00.000Z",
            comment: "Ship it",
          },
          { proposalVersion: 2, approverId: bob.id },
        ],
      ],
    );
    assert.deepEqual(
      lakeHistory.revisions.map((r) => [r.revisionId, r.contentHash]),
      [[docs.lake.headRevisionId, sha(lakePublished)]],
      "the published version, not the saved head",
    );
    // Each version with how it was saved and checked, what it pins and the
    // catalog parts it was saved with, as the database holds them.
    const recorded = async (file) => (await historyFile(file)).revisions;
    for (const version of [
      ...lakeHistory.revisions,
      ...(await recorded(`folder-requests/${review.request}`)),
    ]) {
      const {
        rows: [row],
      } = await client.query(
        `SELECT r.created_at, r.renderer_version, r.valid, r.review_target_id,
           r.review_base_publication_id,
           (SELECT count(*)::int FROM revision_dependencies n WHERE n.revision_id=r.id) AS pins,
           (SELECT count(*)::int FROM revision_override_bases n WHERE n.revision_id=r.id) AS bases,
           (SELECT count(*)::int FROM revision_catalog_manifests n WHERE n.revision_id=r.id) AS catalogs
         FROM revisions r WHERE r.id=$1`,
        [version.revisionId],
      );
      assert.deepEqual(
        [
          version.createdAt,
          version.rendererVersion,
          version.valid,
          version.reviewTargetId,
          version.reviewBasePublicationId,
          version.dependencies.length,
          version.overrideBases.length,
          version.catalog ? 1 : 0,
        ],
        [
          row.created_at.toISOString(),
          row.renderer_version,
          row.valid,
          row.review_target_id,
          row.review_base_publication_id,
          row.pins,
          row.bases,
          row.catalogs,
        ],
      );
    }
    const twinHistory = await historyFile(`documents/${docs.twinRoot.id}`);
    assert.deepEqual(twinHistory.publications, []);
    assert.deepEqual(
      twinHistory.proposals.map((p) => [p.proposalId, p.status, p.decision]),
      [[review.twin.id, "submitted", null]],
    );
    const requestHistory = await historyFile(
      `folder-requests/${review.request}`,
    );
    assert.deepEqual(
      [requestHistory.status, requestHistory.requesterId],
      ["submitted", bob.id],
    );
    assert.equal(JSON.stringify(requestHistory).includes("reader"), false);
    // For named people only, without naming them (DG-572).
    assert.equal(requestHistory.namedAudience, true);
    const historyPeople = await historyFile("people");
    assert.deepEqual(historyPeople.people, {
      [alice.id]: "Alice Example",
      [bob.id]: "Bob",
      [carol.id]: "Carol",
    });
    assert.ok(
      (
        await commentFile(
          `review-history/revisions/${sha(lakePublished).slice(7)}.yaml`,
        )
      ).equals(lakePublished),
    );
    // The content details (DG-572).
    const details = manifest.contentDetails;
    assert.deepEqual(details.files.map((f) => f.path).sort(), [
      "content-details/catalog/history.json",
      "content-details/catalog/images.json",
      "content-details/design-defaults.json",
      `content-details/documents/${docs.lake.id}.json`,
    ]);
    const detailFile = async (path) =>
      JSON.parse(await commentFile(`content-details/${path}.json`));
    const lakeDetails = await detailFile(`documents/${docs.lake.id}`);
    assert.deepEqual(
      lakeDetails.mediaItems.map((i) => [i.itemId, i.folderId, i.name]),
      [[detail.item, detail.folder, "Pump room"]],
    );
    assert.deepEqual(
      lakeDetails.mediaFolders.map((f) => [f.folderId, f.name]),
      [[detail.folder, "Photos"]],
    );
    assert.equal(lakeDetails.importedFrom.fileName, "Lake report.pdf");
    assert.deepEqual(
      (await detailFile("design-defaults")).choices.map((c) => [
        c.id,
        c.documentId,
      ]),
      [
        [detail.choices[0], docs.lake.id],
        [detail.choices[1], docs.twinRoot.id],
      ],
    );
    assert.deepEqual(
      (await detailFile("catalog/history")).changes.map((c) => c.id),
      [detail.seeded, detail.written],
    );
    assert.deepEqual(
      (await detailFile("catalog/images")).images.map((i) => i.name),
      ["acme-logo"],
    );
    const detailHash = (name) => sha(detailBytes[name]).slice(7);
    assert.deepEqual(
      details.storedFiles.map((f) => f.path).sort(),
      [
        `content-details/catalog/images/${detailHash("catalogImage")}.svg`,
        `content-details/catalog/texts/${detailHash("seeded")}.yaml`,
        `content-details/catalog/texts/${detailHash("written")}.yaml`,
        `content-details/files/${detailHash("picture")}.png`,
        `content-details/files/${detailHash("source")}.pdf`,
      ].sort(),
    );
    const historyPaths = [history, details].flatMap((section) => [
      ...section.files,
      section.people,
      ...section.storedFiles,
    ]);
    for (const f of historyPaths) {
      const bytes = await commentFile(f.path);
      assert.equal(sha(bytes), f.contentHash, f.path);
      assert.equal(bytes.byteLength, f.byteLength, f.path);
    }
    assert.equal(report.historyFileCount, historyPaths.length);
    // A second run takes the unchanged texts and pictures from the first and
    // gives the same files; nothing is written into the first.
    {
      const backup = await openBackup({ env: backupEnv, cwd: out });
      const again = await backup
        .exportTo("backup-again", { previous: root })
        .finally(() => backup.close());
      assert.equal(
        again.reusedFileCount,
        history.storedFiles.length + details.storedFiles.length,
      );
      for (const f of historyPaths)
        assert.ok(
          (
            await readFile(join(out, "backup-again", ...f.path.split("/")))
          ).equals(await commentFile(f.path)),
          f.path,
        );
    }
    // Without the arrangement the manifest is exactly the one from before
    // anyone arranged anything: only the section and its bytes differ.
    {
      const { sharedArrangements, ...rest } = manifest;
      assert.deepEqual(
        {
          ...rest,
          totalBytes:
            rest.totalBytes -
            sharedArrangements.files.reduce((n, f) => n + f.byteLength, 0),
        },
        unarrangedManifest,
      );
    }
    const at = (d) => manifest.items.find((i) => i.documentId === d.id);
    // Document images: the image the saved head links, byte-exact, beside
    // its document's text; nothing of the deleted document, and no image
    // that only a comment uses.
    assert.equal(manifest.scope.assets, "head-revision-images");
    assert.deepEqual(manifest.documentImages.files, [
      {
        path: `document-images/${docs.lake.id}/${lakeImage.id}.png`,
        documentId: docs.lake.id,
        documentPath: at(docs.lake).path,
        assetId: lakeImage.id,
        contentType: "image/png",
        contentHash: sha(lakeImage.bytes),
        byteLength: lakeImage.bytes.byteLength,
      },
    ]);
    assert.equal(manifest.documentImages.imageCount, 1);
    assert.ok(
      (
        await commentFile(`document-images/${docs.lake.id}/${lakeImage.id}.png`)
      ).equals(lakeImage.bytes),
    );
    assert.equal(report.documentImageCount, 1);
    // Theme artwork: the tenant's uploaded picture, byte-exact, once under
    // its hash; nothing of another tenant's.
    const themeHash = sha(themePicture);
    assert.deepEqual(manifest.themeArtwork.files, [
      {
        path: `theme-artwork/${themeHash.slice(7)}.svg`,
        contentType: "image/svg+xml",
        contentHash: themeHash,
        byteLength: themePicture.byteLength,
        sources: ["theme-artwork"],
      },
    ]);
    assert.equal(manifest.themeArtwork.scope.restore, "supported");
    const themeFile = await commentFile(
      `theme-artwork/${themeHash.slice(7)}.svg`,
    );
    assert.ok(themeFile.equals(themePicture));
    assert.equal(sha(themeFile), themeHash);
    assert.equal(report.themeArtworkCount, 1);
    assert.equal(
      JSON.stringify(manifest).includes(sha(otherTenantPicture).slice(7)),
      false,
    );
    // Theme fonts (DG-549): the tenant's uploaded font, byte-exact, once
    // under its hash with its media type; nothing of another tenant's.
    const fontHash = sha(themeFont);
    assert.deepEqual(manifest.themeFonts, {
      scope: { fonts: "every-stored-theme-font", restore: "supported" },
      fontCount: 1,
      files: [
        {
          path: `theme-fonts/${fontHash.slice(7)}.woff2`,
          contentType: "font/woff2",
          contentHash: fontHash,
          byteLength: themeFont.byteLength,
        },
      ],
    });
    const fontFile = await commentFile(
      `theme-fonts/${fontHash.slice(7)}.woff2`,
    );
    assert.ok(fontFile.equals(themeFont));
    assert.equal(report.themeFontCount, 1);
    assert.equal(
      JSON.stringify(manifest).includes(sha(otherTenantFont).slice(7)),
      false,
    );
    assert.equal(JSON.stringify(manifest).includes(goneImage.id), false);
    assert.match(saved.headRevisionId, /^[0-9a-f-]{36}$/);
    assert.equal(at(docs.lake).revisionId, saved.headRevisionId);
    assert.notEqual(saved.headRevisionId, docs.lake.headRevisionId);
    assert.equal(
      (await readFile(join(root, ...at(docs.lake).path.split("/")))).toString(
        "utf8",
      ),
      savedText,
    );
    // Layout: team and Personal areas, each with kind roots.
    const short = (p) => p.id.slice(0, 8);
    // Same title in one folder: the lower document ID keeps the plain name.
    const [first, second] = [docs.overview, docs.overviewTwin].sort((x, y) =>
      x.id < y.id ? -1 : 1,
    );
    assert.equal(at(first).path, "team/diagrams/Platform/Overview.yaml");
    assert.equal(
      at(second).path,
      `team/diagrams/Platform/Overview-${second.id.slice(0, 8)}.yaml`,
    );
    assert.deepEqual(at(second).pathAdjustments, ["collision"]);
    assert.equal(
      at(docs.lake).path,
      "team/diagrams/Platform/Data-Lake/Ingest.yaml",
    );
    assert.equal(
      at(docs.secret).path,
      "team/diagrams/Platform/Restricted/Secret plan.yaml",
    );
    assert.equal(
      at(docs.twinRoot).path,
      `team/diagrams/platform-${twin.id.slice(0, 8)}/Ingest.yaml`,
    );
    assert.equal(
      at(docs.gateway).path,
      "team/components/Platform/Gateway.yaml",
    );
    assert.equal(
      at(docs.vendor).path,
      "team/catalog/Platform/Vendor parts.yaml",
    );
    assert.deepEqual(at(docs.vendor).catalogSource, {
      format: "atlas-catalog-v1",
      role: "parts",
      vendor: "acme",
    });
    // Private drafts of everyone, also in team folders, marked in the manifest.
    assert.equal(
      at(docs.bobDraft).path,
      "team/diagrams/Platform/Bob draft.yaml",
    );
    assert.equal(at(docs.bobDraft).visibility, "private");
    assert.deepEqual(at(docs.bobDraft).owner, {
      id: bob.id,
      displayName: "Bob",
    });
    assert.deepEqual(at(docs.bobDraft).author, {
      id: bob.id,
      displayName: "Bob",
    });
    assert.deepEqual(at(docs.lake).author, {
      id: alice.id,
      displayName: "Alice Example",
    });
    const aliceArea = `personal/Alice Example-${short(alice)}`;
    assert.equal(
      at(docs.aliceIdea).path,
      `${aliceArea}/diagrams/Ideas/Deep/Idea.yaml`,
    );
    assert.equal(at(docs.aliceIdea).visibility, "private");
    assert.deepEqual(
      at(docs.aliceIdea).folderPath.map((f) => f.name),
      ["Personal", "Ideas", "Deep"],
    );
    assert.equal(
      at(docs.aliceShared).path,
      `${aliceArea}/diagrams/Shared note.yaml`,
    );
    assert.equal(
      at(docs.aliceComponent).path,
      `${aliceArea}/components/Ideas/Widget.yaml`,
    );
    assert.equal(
      at(docs.aliceComponent).importPath,
      "components/Ideas/Widget.yaml",
    );
    assert.equal(
      at(docs.bobNotes).path,
      `personal/Bob-${short(bob)}/diagrams/Notes.yaml`,
    );
    assert.equal(
      at(docs.bob2Notes).path,
      `personal/bob-${short(bob2)}/diagrams/Notes.yaml`,
    );
    assert.deepEqual(
      manifest.areas.map((a) => [a.path, a.kind, a.documentCount]),
      [
        [aliceArea, "personal", 3],
        [`personal/Bob-${short(bob)}`, "personal", 1],
        [`personal/bob-${short(bob2)}`, "personal", 1],
        ["team", "team", 9],
      ],
    );
    assert.equal(manifest.privateDraftCount, 4);
    assert.equal(manifest.sourceSchemaVersion, SUPPORTED_SCHEMA_VERSION);
    assert.equal(manifest.tenantId, tenantId);
    // The run row: recorded once, after the files, matching the report.
    const rows = await runRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, report.runId);
    assert.equal(rows[0].tenant_id, tenantId);
    assert.equal(rows[0].document_count, heads.length);
    assert.equal(rows[0].total_bytes, String(report.totalBytes));
    assert.equal(rows[0].manifest_digest, report.manifestDigest);
    assert.equal(rows[0].format_version, 1);
    assert.equal(rows[0].source_schema_version, SUPPORTED_SCHEMA_VERSION);
    assert.equal(new Date(rows[0].started_at).toISOString(), report.startedAt);
    assert.ok(rows[0].completed_at >= rows[0].started_at);
    // The CLI wrote a directory: recorded as such, without a commit.
    assert.equal(rows[0].destination, "directory");
    assert.equal(rows[0].git_commit, null);
    assert.deepEqual(
      [report.destination, report.gitCommit],
      ["directory", null],
    );
    // The database enforces where a backup went: git needs a commit object
    // ID, a directory has none, and nothing else is a destination.
    const forged = (destination, commit) =>
      client.query(
        "INSERT INTO backup_runs(id,tenant_id,started_at,document_count,total_bytes,manifest_digest,format_version,source_schema_version,destination,git_commit) VALUES($1,$2,clock_timestamp(),0,0,$3,1,13,$4,$5)",
        [
          randomUUID(),
          tenantId,
          `sha256:${"0".repeat(64)}`,
          destination,
          commit,
        ],
      );
    for (const [destination, commit] of [
      ["git", null],
      ["git", "abc"],
      ["git", "A".repeat(40)],
      ["directory", "a".repeat(40)],
      ["s3", null],
    ])
      await assert.rejects(
        forged(destination, commit),
        (e) => e.code === "23514",
        `${destination} ${commit}`,
      );
    assert.equal((await runRows()).length, 1);
    // Run rows are immutable, even for the migration owner.
    await assert.rejects(
      client.query("UPDATE backup_runs SET document_count=0"),
      (e) => e.code === "23514",
    );
    await assert.rejects(
      client.query("DELETE FROM backup_runs"),
      (e) => e.code === "23514",
    );
    await assert.rejects(
      client.query("TRUNCATE backup_runs"),
      (e) => e.code === "23514",
    );
    // The runtime role needs no grant on it: a least-privilege runtime role
    // (as the other suites model it) without any privilege on backup_runs is
    // ready and cannot read the run rows.
    assert.equal(await store.ready(), true);
    const runtimeRole = `atlas_backup_runtime_${randomUUID().replaceAll("-", "")}`,
      runtimePassword = randomBytes(24).toString("hex");
    await admin.query(
      `CREATE ROLE ${runtimeRole} LOGIN PASSWORD '${runtimePassword}'`,
    );
    const runtimeUrl = new URL(connection.href);
    runtimeUrl.username = runtimeRole;
    runtimeUrl.password = runtimePassword;
    const runtime = createPostgresStore({
      connectionString: runtimeUrl.href,
      ssl: false,
    });
    try {
      for (const sql of [
        `GRANT USAGE ON SCHEMA public TO ${runtimeRole}`,
        `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${runtimeRole}`,
        `REVOKE INSERT,UPDATE,DELETE ON document_manifest_seals,revision_manifest_seals,publication_manifest_seals,proposal_manifest_seals,review_approval_receipts,schema_migrations FROM ${runtimeRole}`,
        `REVOKE ALL ON backup_runs FROM ${runtimeRole}`,
        `GRANT EXECUTE ON FUNCTION valid_catalog_descriptor(text,text),canonical_catalog_json(jsonb),valid_catalog_metadata(jsonb) TO ${runtimeRole}`,
      ])
        await client.query(sql);
      assert.equal(await runtime.ready(), true);
      assert.equal(
        (
          await client.query(
            "SELECT has_table_privilege($1,'public.backup_runs','SELECT') AS granted",
            [runtimeRole],
          )
        ).rows[0].granted,
        false,
      );
    } finally {
      await runtime.close();
      await client.query(`DROP OWNED BY ${runtimeRole}`);
      await admin.query(`DROP ROLE ${runtimeRole}`);
    }

    // --- Limits fail the whole run without a run row or any file. ---
    await assert.rejects(
      runBackupCli({
        argv: ["--out", "limited"],
        env: {
          ...backupEnv,
          ATLAS_BACKUP_MAX_DOCUMENTS: String(heads.length - 1),
        },
        cwd: out,
      }),
      code("backup-capacity-exceeded"),
    );
    await assert.rejects(
      runBackupCli({
        argv: ["--out", "limited"],
        env: { ...backupEnv, ATLAS_BACKUP_MAX_BYTES: "100" },
        cwd: out,
      }),
      code("backup-capacity-exceeded"),
    );
    assert.equal((await readdir(out)).includes("limited"), false);
    assert.equal((await runRows()).length, 1);
    // A failure after files were written (verification) records no run either.
    const backupStore = createBackupStore({
      connectionString: backupUrl.href,
      ssl: false,
    });
    try {
      const services = createBackupExportServices({
        store: backupStore,
        tenantId,
      });
      await assert.rejects(
        services.exportBackup({
          writer: {
            writeDocument: async () => {},
            writeManifest: async () => {},
            verify: async () => {
              throw Object.assign(new Error("tampered"), {
                code: "verify-failed",
              });
            },
          },
        }),
        code("verify-failed"),
      );
      assert.equal((await runRows()).length, 1);
      // Another tenant's backup credential configuration is refused.
      await assert.rejects(
        createBackupExportServices({
          store: backupStore,
          tenantId: randomUUID(),
        }).exportBackup({
          writer: {
            writeDocument: async () => {},
            writeManifest: async () => {},
            verify: async () => {},
          },
        }),
        code("backup-inconsistent"),
      );
      // The snapshot fixes the plan: a save and a delete committed after it
      // do not change this run, whose bytes come from immutable revisions.
      const captured = [];
      let hook = async () => {
        hook = async () => {};
        await store.transaction(async (tx) => {
          const d = await tx.documents.get(docs.overview.id);
          return tx.documents.append({
            documentId: d.id,
            expectedHeadRevisionId: d.headRevisionId,
            expectedVersion: d.version,
            revision: {
              sourceBytes: Buffer.from(yaml("Overview after snapshot")),
              actorId: alice.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: "fixture",
            },
            audit: {
              actorId: alice.id,
              action: "document.save",
              requestId: randomUUID(),
            },
          });
        });
        await softDelete(docs.secret, alice);
      };
      const hooked = createBackupExportServices({
        store: {
          snapshot: (fn) => backupStore.snapshot(fn),
          read: async (fn) => (await hook(), backupStore.read(fn)),
          write: (fn) => backupStore.write(fn),
        },
        tenantId,
      });
      const snapshotExport = await hooked.exportBackup({
        writer: {
          writeDocument: async (f) => captured.push(f),
          writeManifest: async () => {},
          verify: async () => {},
        },
      });
      // An export alone records nothing; recording is a separate step.
      assert.equal((await runRows()).length, 1);
      const snapshotReport = await hooked.recordRun({
        exported: snapshotExport,
        destination: "directory",
      });
      assert.equal(snapshotReport.documentCount, heads.length);
      const overview = captured.find((f) => f.path === at(docs.overview).path);
      assert.ok(
        overview.bytes.equals(
          heads.find((h) => h.id === docs.overview.id).source_bytes,
        ),
      );
      assert.ok(captured.some((f) => f.path === at(docs.secret).path));
      assert.equal((await runRows()).length, 2);
    } finally {
      await backupStore.close();
    }

    // --- Restore with the existing dry-run-first import into empty folders. ---
    const imports = createImportServices(settings);
    const restoreArea = async (area, into) => {
      const base = join(root, ...area.split("/"));
      const files = [];
      const walk = async (dir, prefix) => {
        for (const e of await readdir(dir, { withFileTypes: true }))
          if (e.isDirectory())
            await walk(join(dir, e.name), `${prefix}${e.name}/`);
          else
            files.push({
              path: `${prefix}${e.name}`,
              bytes: new Uint8Array(await readFile(join(dir, e.name))),
            });
      };
      await walk(base, "");
      const request = {
        actor: alice,
        folderId: into.id,
        items: files,
        requestId: randomUUID(),
      };
      const plan = await imports.preview(request);
      const applied = await imports.apply({
        ...request,
        requestId: randomUUID(),
        expectedPlanDigest: plan.planDigest,
      });
      return { files, plan, applied };
    };
    const restoredTeam = await folder("Restored team", alice);
    const team = await restoreArea("team", restoredTeam);
    const teamItems = manifest.items.filter((i) => i.area === "team");
    assert.equal(team.files.length, teamItems.length);
    for (const item of teamItems) {
      const result = team.applied.items.find(
        (i) => i.sourcePath === item.importPath,
      );
      assert.equal(result.result, "created", item.importPath);
      const restored = (
        await client.query(
          "SELECT d.kind, d.visibility, d.owner_id, d.folder_id, r.source_bytes FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=$1",
          [result.revisionId],
        )
      ).rows[0];
      // Bytes always survive.
      assert.ok(
        Buffer.from(restored.source_bytes).equals(
          await readFile(join(root, ...item.path.split("/"))),
        ),
        item.path,
      );
      // Kinds survive for diagrams and components; catalog documents come
      // back as diagrams (the import has no catalog path).
      assert.equal(
        restored.kind,
        item.kind === "catalog-entry" ? "diagram" : item.kind,
        item.path,
      );
      // What the import cannot restore: everything lands flat in the one
      // target folder, owned by the importing operator, shared when the
      // content compiles and the operator's private draft otherwise,
      // whatever the original owner, folder and visibility were.
      assert.equal(restored.folder_id, restoredTeam.id);
      assert.equal(restored.owner_id, alice.id);
    }
    const restoredOf = (d) =>
      team.applied.items.find((i) => i.sourcePath === at(d).importPath);
    // Bob's valid private draft becomes shared content of the operator.
    assert.equal(restoredOf(docs.bobValidDraft).disposition, "shared");
    assert.equal(restoredOf(docs.bobDraft).disposition, "private-draft");
    // A Personal area restores from its own directory, kinds included.
    const restoredPersonal = await folder("Restored personal", alice);
    const personal = await restoreArea(aliceArea, restoredPersonal);
    assert.deepEqual(
      personal.applied.items
        .map((i) => [i.sourcePath, i.result, i.kind])
        .sort(),
      [
        ["components/Ideas/Widget.yaml", "created", "component"],
        ["diagrams/Ideas/Deep/Idea.yaml", "created", "diagram"],
        ["diagrams/Shared note.yaml", "created", "diagram"],
      ],
    );

    // --- The nightly job end to end: export as atlas_backup, git over file://. ---
    if (hasGit) {
      const remote = join(out, "remote.git"),
        work = join(out, "work");
      await mkdir(work, { mode: 0o700 });
      execFileSync(
        "git",
        ["-c", "init.defaultBranch=main", "init", "--quiet", "--bare", remote],
        {
          env: { PATH: process.env.PATH, HOME: out, GIT_CONFIG_NOSYSTEM: "1" },
        },
      );
      const nightlyEnv = {
        ...backupEnv,
        ATLAS_BACKUP_GIT_URL: `file://${remote}`,
        PATH: process.env.PATH,
      };
      const ls = (rev = "main") =>
        execFileSync(
          "git",
          ["--git-dir", remote, "ls-tree", "-r", "--name-only", rev],
          { encoding: "utf8" },
        )
          .trim()
          .split("\n");
      const remoteHead = () =>
        execFileSync("git", ["--git-dir", remote, "rev-parse", "main"], {
          encoding: "utf8",
        }).trim();
      // file:// remotes exist only for tests: the environment alone is refused.
      await assert.rejects(
        runNightlyBackup({ env: nightlyEnv, deps: { tmpRoot: work } }),
        code("git-url-invalid"),
      );
      const nightly = () =>
        runNightlyBackup({
          env: nightlyEnv,
          deps: { tmpRoot: work, allowFileRemote: true },
        });
      const rowsBefore = (await runRows()).length;
      const lastRow = async () => (await runRows()).at(-1);
      const first = await nightly();
      assert.equal(first.backup, "pushed");
      const pushedSecret = (await live()).length;
      // The live heads, the manifest, the comment files (the lake's thread
      // file, its picture and the people file; the secret draft's comments
      // left with the draft), Alice's and Bob's arrangement files, the
      // image the lake's head links, the tags file (DG-319), the tenant's
      // one theme artwork picture (DG-328), its one theme font (DG-549), the
      // lake's blocks file (DG-80)
      // and the five publication, proposal and folder request files with
      // the lake's published bytes (DG-80). The review history and the
      // content details (DG-572) are counted on their own.
      const historyRoots = ["review-history/", "content-details/"];
      const inHistory = (p) =>
        historyRoots.some((start) => p.startsWith(start));
      const historyFiles = ls().filter(inHistory);
      assert.equal(
        ls().length - historyFiles.length,
        pushedSecret + 1 + 3 + 2 + 1 + 1 + 1 + 1 + 1 + 5,
      );
      for (const start of historyRoots)
        assert.ok(
          historyFiles.some((p) => p.startsWith(start)),
          start,
        );
      assert.equal(first.historyFileCount, historyFiles.length);
      assert.equal(first.reusedFileCount, 0, "the repository was empty");
      assert.deepEqual(
        ls().filter((p) => p.startsWith("blocks/")),
        [`blocks/${docs.lake.id}.json`],
      );
      assert.deepEqual(
        ls().filter((p) => p.startsWith("theme-artwork/")),
        [`theme-artwork/${sha(themePicture).slice(7)}.svg`],
      );
      assert.deepEqual(
        ls().filter((p) => p.startsWith("theme-fonts/")),
        [`theme-fonts/${sha(themeFont).slice(7)}.woff2`],
      );
      assert.deepEqual(
        ls().filter((p) => p.startsWith("tags/")),
        ["tags/tags.json"],
      );
      assert.deepEqual(
        ls()
          .filter((p) => p.startsWith("shared-arrangements/"))
          .sort(),
        [alice.id, bob.id].sort().map((s) => `shared-arrangements/${s}.json`),
      );
      assert.deepEqual(
        ls()
          .filter((p) => p.startsWith("comments/"))
          .sort(),
        [
          `comments/${docs.lake.id}.json`,
          "comments/people.json",
          `comments/pictures/${comment.picture}.png`,
        ],
      );
      assert.deepEqual(
        ls().filter((p) => p.startsWith("document-images/")),
        [`document-images/${docs.lake.id}/${lakeImage.id}.png`],
      );
      assert.equal(
        ls().includes(at(docs.secret).path),
        false,
        "deleted after the snapshot test",
      );
      // Recorded last, as a git backup naming the pushed remote head.
      assert.equal((await runRows()).length, rowsBefore + 1);
      assert.deepEqual(
        await lastRow().then((r) => [r.id, r.destination, r.git_commit]),
        [first.runId, "git", remoteHead()],
      );
      assert.equal(first.gitCommit, remoteHead());
      const unchanged = await nightly();
      assert.deepEqual(
        [unchanged.backup, unchanged.commit],
        ["unchanged", null],
      );
      // An unchanged backup is recorded with the confirmed existing head.
      assert.deepEqual(
        await lastRow().then((r) => [r.id, r.destination, r.git_commit]),
        [unchanged.runId, "git", remoteHead()],
      );
      // Nothing changed, so no text or picture of the history was read again.
      const isRecord = (p) => p.endsWith(".json");
      assert.equal(
        unchanged.reusedFileCount,
        historyFiles.filter((p) => !isRecord(p)).length,
      );
      assert.ok(unchanged.reusedFileCount > 0);
      await softDelete(docs.bobNotes, bob);
      const third = await nightly();
      assert.equal(third.backup, "pushed");
      assert.equal(ls().includes(at(docs.bobNotes).path), false);
      assert.ok(
        ls("main~1").includes(at(docs.bobNotes).path),
        "history keeps it",
      );
      assert.equal((await lastRow()).git_commit, remoteHead());
      // A rejected push leaves no row: the export ran, the push failed.
      const hook = join(remote, "hooks", "pre-receive");
      await writeFile(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      await softDelete(docs.bob2Notes, bob2);
      const head = remoteHead(),
        recorded = (await runRows()).length;
      await assert.rejects(nightly(), code("git-push-rejected"));
      assert.equal(remoteHead(), head);
      assert.equal((await runRows()).length, recorded);
      // Every successful run, changed or not, recorded exactly one row.
      assert.equal(recorded, rowsBefore + 3);
      assert.deepEqual(await readdir(work), []);
    }

    // --- GitHub #16: a folder in the Trash is not exported. Deleting a
    // folder moves it, its subfolders and their documents to the Trash; the
    // backup leaves all of it out, and it does not count against the folder
    // limit (a backup of exactly the live folders still runs).
    const retired = await folder("Retired", alice),
      retiredInside = await folder("Old", alice, {
        parentId: retired.id,
        accessMode: "inherited",
      });
    const retiredDocs = [
      await create(alice, retired, "Retired plan", yaml("Retired plan")),
      await create(alice, retiredInside, "Old plan", yaml("Old plan")),
    ];
    // Their tags stay in the database for a restore, but not in the backup.
    await client.query(
      "INSERT INTO folder_tags(folder_id,label,position) VALUES($1,'Retired tag',0),($2,'Old tag',0)",
      [retired.id, retiredInside.id],
    );
    await client.query(
      "INSERT INTO document_tags(document_id,label,position) VALUES($1,'Retired doc tag',0)",
      [retiredDocs[0].id],
    );
    await store.transaction(
      async (tx) => {
        for (const d of retiredDocs) {
          const current = await tx.documents.get(d.id);
          await tx.documents.softDelete({
            id: d.id,
            expectedVersion: current.version,
            withFolderId: retired.id,
            audit: { ...fixture(alice), action: "document.delete" },
          });
        }
        await tx.folders.trash({
          rootId: retired.id,
          ids: [retired.id, retiredInside.id],
          documentIds: retiredDocs.map((d) => d.id),
          actorId: alice.id,
          audit: { ...fixture(alice), action: "folder.delete" },
        });
      },
      { policyMutation: true },
    );
    const trashedIds = new Set([retired.id, retiredInside.id]);
    const liveFolders = Number(
      (
        await client.query(
          "SELECT count(*) AS n FROM folders WHERE deleted_at IS NULL",
        )
      ).rows[0].n,
    );
    const afterTrash = new Map();
    const trashStore = createBackupStore({
      connectionString: backupUrl.href,
      ssl: false,
    });
    try {
      await createBackupExportServices({
        store: trashStore,
        tenantId,
        limits: { maxFolders: liveFolders },
      }).exportBackup({
        writer: {
          writeDocument: async (f) =>
            afterTrash.set(f.path, Buffer.from(f.bytes)),
          writeManifest: async (m) =>
            afterTrash.set(m.name, Buffer.from(m.bytes)),
          verify: async () => {},
        },
      });
    } finally {
      await trashStore.close();
    }
    const trashManifest = JSON.parse(
      afterTrash.get(BACKUP_MANIFEST_NAME).toString("utf8"),
    );
    assert.deepEqual(
      trashManifest.items.map((i) => i.documentId).sort(),
      (await live()).map((h) => h.id).sort(),
    );
    for (const item of trashManifest.items) {
      assert.equal(trashedIds.has(item.folderId), false, item.path);
      assert.equal(
        item.folderPath.some((f) => trashedIds.has(f.id)),
        false,
        item.path,
      );
    }
    assert.equal(
      [...afterTrash.keys()].some(
        (p) => p.includes("Retired") || p.includes("Old plan"),
      ),
      false,
    );
    const trashTags = JSON.parse(afterTrash.get("tags/tags.json"));
    assert.equal(
      (
        await client.query(
          "SELECT count(*)::int AS n FROM folder_tags WHERE folder_id=ANY($1::uuid[])",
          [[...trashedIds]],
        )
      ).rows[0].n,
      2,
    );
    for (const trashed of trashedIds)
      assert.equal(Object.hasOwn(trashTags.folders, trashed), false);
    assert.equal(Object.hasOwn(trashTags.documents, retiredDocs[0].id), false);
    assert.deepEqual(trashTags.folders[platform.id], ["Platform team"]);
    assert.deepEqual(trashTags.documents[docs.lake.id], [
      "alpha",
      "Customer X",
    ]);
    // The export without the Trash still restores: the team area imports.
    const trashTeam = [...afterTrash]
      .filter(([p]) => p.startsWith("team/"))
      .map(([p, bytes]) => ({
        path: p.slice("team/".length),
        bytes: new Uint8Array(bytes),
      }));
    assert.ok(trashTeam.length > 0);
    const trashInto = await folder("Restored after trash", alice);
    const trashRequest = {
      actor: alice,
      folderId: trashInto.id,
      items: trashTeam,
      requestId: randomUUID(),
    };
    const trashPlan = await imports.preview(trashRequest);
    const trashApplied = await imports.apply({
      ...trashRequest,
      requestId: randomUUID(),
      expectedPlanDigest: trashPlan.planDigest,
    });
    assert.deepEqual(
      [...new Set(trashApplied.items.map((i) => i.result))],
      ["created"],
    );
    assert.equal(trashApplied.items.length, trashTeam.length);

    // DG-574: the backup alone holds what rebuilds a document's own charts:
    // each chart's bytes and ID, the document it belongs to, and that
    // document's text, which names the chart by the same ID.
    const chartYaml = (title) => `chart: "1"\ntitle: ${title}\n`;
    const ownCharts = ["Revenue", "Costs"].map((title) => ({
      id: randomUUID(),
      title,
    }));
    const noteText = `# Note\n\n${ownCharts
      .map((c) => `::chart-asset{ref=ws/${c.id}}`)
      .join("\n\n")}\n`;
    const note = await create(alice, data, "Note", noteText, { kind: "doc" });
    for (const { id, title } of ownCharts)
      await create(alice, data, title, chartYaml(title), {
        id,
        kind: "chart",
        parentDocumentId: note.id,
      });
    await create(alice, data, "Library chart", chartYaml("Library"), {
      kind: "chart",
    });
    const withCharts = new Map(),
      chartStore = createBackupStore({
        connectionString: backupUrl.href,
        ssl: false,
      });
    try {
      await createBackupExportServices({
        store: chartStore,
        tenantId,
      }).exportBackup({
        writer: {
          writeDocument: async (f) =>
            withCharts.set(f.path, Buffer.from(f.bytes)),
          writeManifest: async (m) =>
            withCharts.set(m.name, Buffer.from(m.bytes)),
          verify: async () => {},
        },
      });
    } finally {
      await chartStore.close();
    }
    const chartManifest = JSON.parse(
      withCharts.get(BACKUP_MANIFEST_NAME).toString("utf8"),
    );
    const linked = chartManifest.items.filter((i) => i.parentDocumentId);
    assert.deepEqual(
      linked.map((i) => [i.documentId, i.parentDocumentId]).sort(),
      (
        await client.query(
          "SELECT id, parent_document_id FROM documents WHERE parent_document_id IS NOT NULL",
        )
      ).rows
        .map((r) => [r.id, r.parent_document_id])
        .sort(),
    );
    assert.equal(linked.length, 2);
    const parentFile = withCharts
      .get(
        chartManifest.items.find((i) => i.documentId === note.id)?.path ?? "",
      )
      ?.toString("utf8");
    assert.equal(parentFile, noteText);
    for (const i of linked) {
      assert.equal(withCharts.get(i.path).toString("utf8"), chartYaml(i.title));
      assert.ok(parentFile.includes(`ws/${i.documentId}`));
    }
  } finally {
    await role?.end();
    await store?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    if (out) await rm(out, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.query("DROP ROLE IF EXISTS atlas_backup").catch(() => {});
    await admin.end();
  }
});

test("schema 11 is additive: a schema 10 runtime refuses it, the schema 11 runtime and backup refuse schema 10", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_backup_schema_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let temp, current, old, live, backupStore;
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    temp = await realpath(await mkdtemp(join(tmpdir(), "atlas-schema10-")));
    const prefix = MIGRATION_FILES.slice(0, 10);
    assert.equal(prefix.at(-1), "010-api-keys.sql");
    await mkdir(join(temp, "migrations"));
    for (const name of prefix)
      await writeFile(
        join(temp, "migrations", name),
        await readFile(
          new URL(`../../server/managed/migrations/${name}`, import.meta.url),
        ),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: connection.href,
        ssl: false,
        directory: join(temp, "migrations"),
      }),
      prefixMigration(prefix),
    );
    current = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    // The schema 11 runtime refuses a schema 10 database...
    assert.equal(await current.ready(), false);
    // ...and so does the backup, before reading any content.
    backupStore = createBackupStore({
      connectionString: connection.href,
      ssl: false,
    });
    const noWriter = {
      writeDocument: async () => {},
      writeManifest: async () => {},
      verify: async () => {},
    };
    await assert.rejects(
      createBackupExportServices({
        store: backupStore,
        tenantId: randomUUID(),
      }).exportBackup({ writer: noWriter }),
      code("backup-schema-unsupported"),
    );
    // Migrating applies only 011; the checksums of 001-010 still match.
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      migratedFrom(10),
    );
    assert.equal(await current.ready(), true);
    // A schema 10 runtime (the real store with its pinned version set to 10)
    // refuses the schema 11 database.
    const source = await readFile("server/managed/postgres.mjs", "utf8"),
      pinned =
        'import {\n  SUPPORTED_SCHEMA_VERSION,\n  schemaServable,\n  schemaStateColumns,\n} from "./schema-version.mjs";';
    assert.equal(source.split(pinned).length, 2);
    assert.match(
      await readFile("server/managed/schema-version.mjs", "utf8"),
      new RegExp(
        `export const SUPPORTED_SCHEMA_VERSION = ${SUPPORTED_SCHEMA_VERSION};`,
      ),
    );
    const absolute = (p) =>
      JSON.stringify(pathToFileURL(join(process.cwd(), p)).href);
    // The real store with only its pinned version replaced.
    const runtime = async (version) => {
      const file = join(temp, `schema${version}-runtime.mjs`);
      await writeFile(
        file,
        source
          .replace(
            pinned,
            `import { schemaServable, schemaStateColumns } from "./schema-version.mjs";\nconst SUPPORTED_SCHEMA_VERSION = ${version};`,
          )
          // Every remaining relative import points at the real module, so
          // the copy cannot go stale when the store gains or moves an import.
          .replace(
            /from "(\.\/[^"]+)"/g,
            (_, rel) => `from ${absolute(`server/managed/${rel.slice(2)}`)}`,
          )
          .replace('"pg"', JSON.stringify(import.meta.resolve("pg"))),
      );
      return (await import(pathToFileURL(file).href)).createPostgresStore({
        connectionString: connection.href,
        ssl: false,
      });
    };
    // The copy is live: pinned to the shipped version it serves this
    // database, so the schema 10 copy below differs from a working store in
    // its pinned version alone. (Its readiness probes need tables from later
    // migrations, so a schema 10 database cannot prove this, and the
    // migration records are immutable.)
    live = await runtime(SUPPORTED_SCHEMA_VERSION);
    assert.equal(await live.ready(), true);
    old = await runtime(10);
    assert.equal(await old.ready(), false);
  } finally {
    await live?.close();
    await old?.close();
    await current?.close();
    await backupStore?.close();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
