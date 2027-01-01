import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { parse, stringify } from "yaml";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";
import { createAssetServices } from "../../server/managed/asset-services.mjs";
import { createByteStore } from "../../server/managed/byte-store.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { createChartConversionServices } from "../../server/managed/chart-conversion-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { STORY_DESIGN_MOVE_AUDIT_ACTION } from "../../server/managed/design-story-move.mjs";
import { DESIGN_DEFAULT_SEED_AUDIT_ACTION } from "../../server/managed/starter-seed.mjs";
import { withRestoreWorld } from "./helpers/restore-world.mjs";
import { jpegPicture } from "../tests/helpers/theme-pictures.mjs";
import { woff2Font } from "../tests/helpers/theme-fonts.mjs";

const hex = (b) => createHash("sha256").update(b).digest("hex");
const sha = (b) => `sha256:${hex(b)}`;
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A one-pixel PNG of its own colour: distinct bytes per `n`. */
function png(n) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, n, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
const AT = "2026-11-24T08:00:00.000Z";

// DG-572: what belongs to a document comes back with it: its pictures, blocks, tags, comments,
// Media, imported file and a theme's artwork and fonts, and nobody reads more of it than before.
test("a restored document has its pictures, blocks, tags, comments and Media again", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      settings,
      tenantId,
      members,
      administrators,
      person,
      userGrant,
      folder,
      personalRoot,
      create,
      edit,
      remove,
      lose,
      exportBackup,
      cli,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      carol = await person("Carol"),
      bob = await person("Bob"),
      frank = await person("Frank"),
      people = { operator, carol, bob };
    const platform = await folder("Platform", carol, {
      grants: [
        userGrant(operator, "contributor"),
        userGrant(bob, "contributor"),
      ],
    });
    const notes = await folder("Notes", carol, {
      parentId: (await personalRoot(carol)).id,
    });

    let colour = 0;
    const files = new Map();
    /** A stored file, as the upload path leaves it. */
    const asset = async (bytes = png((colour += 1)), type = "image/png") => {
      const id = randomUUID();
      files.set(id, bytes);
      await store.transaction(async (tx) => {
        const objectKey = `image/${randomUUID()}`;
        await tx.assets.createValidated({
          id,
          objectKey,
          contentHash: sha(bytes),
          byteLength: bytes.length,
          contentType: type,
        });
        await tx.assetBytes.put(objectKey, bytes);
      });
      return id;
    };
    const thread = async (d, by, entries, extra = {}) => {
      const id = randomUUID();
      await client.query(
        `INSERT INTO comment_threads(id,document_id,anchor,anchor_label,revision_id,mode,created_by,created_at,status,resolved_by,resolved_at,resolved_note,resolved_revision_id,orphaned,orphaned_revision_id)
         VALUES($1,$2,$11,$12,$3,'comment',$4,$5,$6,$7,$8,$9,$10,$13,$14)`,
        [
          id,
          d.id,
          d.headRevisionId,
          by.id,
          AT,
          extra.resolvedBy ? "resolved" : "open",
          extra.resolvedBy?.id ?? null,
          extra.resolvedBy ? "2026-11-25T08:00:00.000Z" : null,
          extra.resolvedBy ? "Fixed" : null,
          extra.resolvedBy ? d.headRevisionId : null,
          extra.anchor ?? { kind: "block", blockId: "report" },
          extra.label ?? "Report",
          extra.orphaned ?? false,
          extra.orphaned ? d.headRevisionId : null,
        ],
      );
      for (const [n, e] of entries.entries()) {
        if (e.picture)
          await client.query(
            "INSERT INTO comment_pictures(asset_id,document_id,uploaded_by,created_at) VALUES($1,$2,$3,$4)",
            [e.picture, d.id, e.by.id, AT],
          );
        await client.query(
          "INSERT INTO comment_entries(id,thread_id,author_id,body,mentions,picture_id,via,created_at) VALUES($1,$2,$3,$4,$5::uuid[],$6,$7,$8)",
          [
            randomUUID(),
            id,
            e.by.id,
            e.body,
            (e.mentions ?? []).map((m) => m.id),
            e.picture ?? null,
            e.via ?? null,
            new Date(Date.parse(AT) + n * 1000),
          ],
        );
      }
      await client.query(
        "INSERT INTO comment_participants(thread_id,subject_id,last_read_at,muted) VALUES($1,$2,$3,true)",
        [id, by.id, AT],
      );
      return id;
    };
    const picture = (id) => `![Boxes](asset:${id})\n`;

    // --- The report: every part a document can have. ---
    const shown = await asset(),
      inBlock = await asset(),
      spareMedia = await asset(),
      noted = await asset(),
      imported = await asset(
        Buffer.from("%PDF-1.7 a small file"),
        "application/pdf",
      );
    const chart = randomUUID(),
      table = randomUUID(),
      plans = randomUUID(),
      hero = randomUUID();
    const reportId = randomUUID();
    const block = (tx, documentId, id, kind, title, definitionYaml) =>
      tx.documentBlocks.create({
        id,
        revisionId: randomUUID(),
        documentId,
        kind,
        title,
        definitionYaml,
        actorId: bob.id,
        createdAt: AT,
      });
    // Its section {#report} holds the comments; the later edit drops it, the restore brings it back.
    const reportText = `# Report {#report}\n\n${picture(shown)}\n::block{ref="blk/${chart}"}\n\n::block{ref="blk/${table}"}\n\n::block{ref="blk/${hero}"}\n`;
    const report = await create(bob, platform, "Report", reportText, {
      id: reportId,
      kind: "doc",
      assetIds: [shown, inBlock],
      before: async (tx) => {
        await block(tx, reportId, chart, "chart", "Revenue", "type: bar\n");
        await block(tx, reportId, table, "datatable", "Regions", "a: 1\n");
        await block(tx, reportId, plans, "pricing", "Plans", "plans: []\n");
        await block(
          tx,
          reportId,
          hero,
          "hero",
          "Opening",
          `title: Opening\nimage: asset:${inBlock}\n`,
        );
      },
    });
    await store.transaction(async (tx) => {
      // The chart moved on after the save, the table was deleted and its title taken again.
      await tx.documentBlocks.revise({
        documentId: reportId,
        blockId: chart,
        version: "1",
        revisionId: randomUUID(),
        definitionYaml: "type: line\n",
        actorId: bob.id,
        createdAt: AT,
      });
      await tx.documentBlocks.remove({
        documentId: reportId,
        blockId: table,
        version: "1",
        deletedBy: bob.id,
        deletedAt: AT,
      });
      await tx.tags.lock("document", reportId);
      await tx.tags.replaceDocument(reportId, ["alpha", "Customer X"]);
      const outer = randomUUID(),
        inner = randomUUID();
      for (const [id, parentId, name] of [
        [outer, null, "Photos"],
        [inner, outer, "Autumn"],
      ])
        await tx.documentMedia.createFolder({
          id,
          documentId: reportId,
          parentId,
          name,
          createdBy: bob.id,
          createdAt: AT,
        });
      for (const [assetId, folderId, name] of [
        [shown, null, "Boxes.png"],
        [spareMedia, inner, "Later.png"],
      ])
        await tx.documentMedia.file({
          documentId: reportId,
          folderId,
          assetId,
          name,
          createdBy: bob.id,
          createdAt: AT,
        });
      await tx.importSources.put({
        documentId: reportId,
        assetId: imported,
        fileName: "Report.pdf",
        mediaType: "application/pdf",
        createdBy: bob.id,
      });
    });
    const discussed = await thread(report, carol, [
      { by: carol, body: "See this, @Bob", mentions: [bob], picture: noted },
      { by: bob, body: "Thanks", via: "mcp" },
      { by: frank, body: "From someone who is gone" },
    ]);
    await thread(report, bob, [{ by: bob, body: "Typo" }], {
      resolvedBy: carol,
    });
    const reopened = await thread(
      report,
      bob,
      [{ by: bob, body: "Was settled by someone who is gone" }],
      { resolvedBy: frank },
    );
    const gone = await thread(report, frank, [{ by: frank, body: "Alone" }]);

    // --- A private draft and a page in a Personal area, each with a picture and a comment. ---
    const alone = async (who, f, title, extra = {}) => {
      const image = await asset(),
        remark = await asset();
      const d = await create(who, f, title, `# ${title}\n\n${picture(image)}`, {
        kind: "doc",
        assetIds: [image],
        ...extra,
      });
      await thread(d, who, [
        { by: who, body: "Note to self", picture: remark },
      ]);
      return { d, image, remark };
    };
    const draft = await alone(bob, platform, "Draft", {
        visibility: "private",
      }),
      own = await alone(carol, notes, "Own page");

    // --- A whiteboard's image, and a theme with its artwork. ---
    const photo = await asset();
    const board = await create(
      bob,
      platform,
      "Board",
      (await read("../tests/fixtures/whiteboards/wb-small.yaml")).replace(
        "\nareas:\n",
        () =>
          `\n  - { id: im-1, type: image, media: ${photo}, box: { x: 0, y: 600, w: 300, h: 200 }, alt: A rack }\nareas:\n`,
      ),
      { kind: "whiteboard", assetIds: [photo] },
    );
    // Comments on an object, on a frame that is gone since, and on an area of the board (DG-541).
    await thread(board, carol, [{ by: carol, body: "On the API" }], {
      anchor: {
        kind: "whiteboard",
        object: "s-api",
        box: { x: 80, y: 40, w: 200, h: 120 },
      },
      label: "API",
    });
    await thread(board, bob, [{ by: bob, body: "On a frame, now gone" }], {
      anchor: {
        kind: "whiteboard",
        frame: "f-gone",
        box: { x: 0, y: 900, w: 400, h: 300 },
      },
      label: "Old frame",
      orphaned: true,
    });
    await thread(board, bob, [{ by: bob, body: "On this area" }], {
      anchor: { kind: "whiteboard", rect: { x: 10, y: 20, w: 300, h: 120 } },
      label: "Area",
    });
    const themeValue = parse(
        await read("../../tests/fixtures/design/corporate.theme.yaml"),
      ),
      artwork = [];
    for (const [n, slug] of Object.keys(themeValue.artwork).entries()) {
      const bytes = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#${String(n + 1).repeat(6)}"/></svg>`,
      );
      themeValue.artwork[slug].image = sha(bytes);
      artwork.push(hex(bytes));
      await store.transaction((tx) =>
        tx.themeArtwork.put({
          tenantId,
          mediaType: "image/svg+xml",
          bytes,
          actorId: bob.id,
          requestId: randomUUID(),
        }),
      );
    }
    // DG-551: a JPEG background larger than an SVG or a logo may be.
    const ground = jpegPicture({ atLeast: 600_000, mark: "restore" });
    themeValue.artwork.ground = {
      image: sha(ground),
      format: "jpeg",
      kind: "background",
    };
    artwork.push(hex(ground));
    await store.transaction((tx) =>
      tx.themeArtwork.put({
        tenantId,
        mediaType: "image/jpeg",
        bytes: ground,
        actorId: bob.id,
        requestId: randomUUID(),
      }),
    );
    // DG-549: a typeface whose font file the tenant holds.
    const typeface = woff2Font(`restore ${randomUUID()}`);
    themeValue.fonts = { ...themeValue.fonts, display: "House Sans" };
    themeValue.typefaces = {
      "House Sans": {
        files: [{ file: sha(typeface), weight: 400, style: "normal" }],
      },
    };
    await store.transaction((tx) =>
      tx.themeFonts.put({
        tenantId,
        mediaType: "font/woff2",
        bytes: typeface,
        actorId: bob.id,
        requestId: randomUUID(),
      }),
    );
    const storedFont = async () =>
      (
        await client.query(
          "SELECT media_type,font_bytes FROM theme_fonts WHERE tenant_id=$1 AND content_hash=$2",
          [tenantId, hex(typeface)],
        )
      ).rows[0] ?? null;
    const theme = await create(
      bob,
      platform,
      "House theme",
      stringify(themeValue),
      { kind: "theme" },
    );

    /** Everything that belongs to `documentId`, without the ids a copy gets anew. */
    const state = async (documentId) => {
      const rows = async (sql) =>
        (await client.query(sql, [documentId])).rows.map((r) => ({ ...r }));
      return {
        pictures: await rows(
          "SELECT o.content_hash FROM documents d JOIN revision_assets a ON a.revision_id=d.head_revision_id JOIN asset_objects o ON o.id=a.asset_id WHERE d.id=$1 ORDER BY 1",
        ),
        blocks: await rows(
          "SELECT b.id,b.kind,b.title,b.deleted_at IS NOT NULL AS deleted,r.definition_yaml FROM document_blocks b JOIN document_block_revisions r ON r.id=b.head_revision_id WHERE b.document_id=$1 ORDER BY b.id",
        ),
        shown: await rows(
          "SELECT r.block_id,r.definition_yaml FROM documents d JOIN revision_block_pins p ON p.revision_id=d.head_revision_id JOIN document_block_revisions r ON r.id=p.block_revision_id WHERE d.id=$1 ORDER BY r.block_id",
        ),
        tags: await rows(
          "SELECT label FROM document_tags WHERE document_id=$1 ORDER BY position",
        ),
        media: await rows(
          "SELECT i.name,o.content_hash,f.name AS folder,p.name AS parent FROM document_media_items i JOIN asset_objects o ON o.id=i.asset_id LEFT JOIN document_folders f ON f.id=i.folder_id LEFT JOIN document_folders p ON p.id=f.parent_id WHERE i.document_id=$1 ORDER BY 1",
        ),
        imported: await rows(
          "SELECT s.file_name,s.media_type,o.content_hash FROM document_import_sources s JOIN asset_objects o ON o.id=s.asset_id WHERE s.document_id=$1",
        ),
        comments: await rows(
          "SELECT t.status,t.resolved_by,t.resolved_note,t.created_by,t.anchor,t.anchor_label,t.orphaned,e.author_id,e.body,e.mentions,e.via,e.created_at,o.content_hash FROM comment_threads t JOIN comment_entries e ON e.thread_id=t.id LEFT JOIN asset_objects o ON o.id=e.picture_id WHERE t.document_id=$1 ORDER BY e.body",
        ),
      };
    };
    const assets = createAssetServices({
        ...settings,
        byteStore: createByteStore({ store }),
      }),
      comments = createCommentServices(settings);
    /** Who sees the picture `assetId`, and who the comments of `documentId` and their picture. */
    const readers = async (documentId, assetId) => {
      const out = { picture: [], comments: [], commentPicture: [] };
      const ask = async (key, name, run) => {
        try {
          if (await run()) out[key].push(name);
        } catch (error) {
          if (!["not-found", "forbidden"].includes(error?.code)) throw error;
        }
      };
      // As the app asks: a linked picture through the version that shows it.
      const revisionId = (
        await client.query(
          "SELECT head_revision_id FROM documents WHERE id=$1",
          [documentId],
        )
      ).rows[0].head_revision_id;
      const entry = (
        await client.query(
          "SELECT e.id FROM comment_entries e JOIN comment_threads t ON t.id=e.thread_id WHERE t.document_id=$1 AND e.picture_id IS NOT NULL",
          [documentId],
        )
      ).rows[0]?.id;
      for (const [name, actor] of Object.entries(people)) {
        await ask("picture", name, async () => {
          const c = await assets.content({
            actor,
            assetId,
            scope: { type: "revision", revisionId },
          });
          c.release();
          return true;
        });
        await ask("comments", name, () =>
          comments.listThreads({ actor, documentId }),
        );
        if (entry)
          await ask("commentPicture", name, () =>
            comments.readPicture({ actor, entryId: entry }),
          );
      }
      return out;
    };
    const watched = [
        [report.id, shown, ["operator", "carol", "bob"]],
        [draft.d.id, draft.image, ["bob"]],
        [own.d.id, own.image, ["carol"]],
      ],
      audience = (names) => ({
        picture: names,
        comments: names,
        commentPicture: names,
      });
    for (const [id, image, names] of watched)
      assert.deepEqual(await readers(id, image), audience(names), "before");

    // --- The server was set up again: Frank is nobody it knows. ---
    const all = [report, draft.d, own.d, board, theme],
      before = new Map();
    for (const d of all) before.set(d.id, await state(d.id));
    const backup = await exportBackup("backup");
    await lose(all, {
      assetIds: [...files.keys()],
      artwork,
      fonts: [hex(typeface)],
    });
    assert.equal(await storedFont(), null, "the font file is lost too");
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query("DELETE FROM subjects WHERE id=$1", [frank.id]);
    await client.query("COMMIT");

    const detailsOf = (r, id) =>
      r.items.find((i) => i.sourceDocumentId === id).details;
    const preview = await cli(operator, ["--all"], backup);
    assert.deepEqual(preview.backupEmpty, []);
    assert.deepEqual(preview.backupUnknown, []);
    assert.deepEqual(detailsOf(preview, report.id), {
      pictures: 2,
      blocks: 4,
      tags: 2,
      comments: 4,
      commentsLeftOut: 2,
      mediaPictures: 2,
      importedFile: 1,
    });
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.deepEqual(applied.results, { created: all.length });
    // The theme's font file is back, byte for byte, under its hash.
    const font = await storedFont();
    assert.equal(font?.media_type, "font/woff2");
    assert.ok(font.font_bytes.equals(typeface), "the same font bytes again");
    assert.deepEqual(
      (await state(board.id)).comments.map((c) => [
        c.body,
        c.anchor.object ?? c.anchor.frame ?? c.anchor.rect,
        c.orphaned,
      ]),
      [
        ["On a frame, now gone", "f-gone", true],
        ["On the API", "s-api", false],
        ["On this area", { x: 10, y: 20, w: 300, h: 120 }, false],
      ],
      "the board's comments are where they were",
    );

    const knownOnly = (s) => ({
      ...s,
      comments: s.comments
        .filter((e) => e.author_id !== frank.id)
        .map((e) =>
          e.resolved_by === frank.id
            ? { ...e, status: "open", resolved_by: null, resolved_note: null }
            : e,
        ),
    });
    for (const d of all) {
      const now = await state(d.id),
        was = knownOnly(before.get(d.id));
      // A picture the text shows is in the Media once the document is saved by the service.
      const { media: mediaNow, ...restNow } = now,
        { media: mediaWas, ...restWas } = was;
      assert.deepEqual(restNow, restWas, "as it was");
      for (const row of mediaWas)
        assert.ok(
          mediaNow.some((m) => JSON.stringify(m) === JSON.stringify(row)),
          `${row.name} is in the Media`,
        );
    }
    for (const id of [shown, inBlock, spareMedia, noted, imported, photo]) {
      const stored = (
        await client.query(
          "SELECT b.bytes FROM asset_objects o JOIN asset_bytes b ON b.object_key=o.object_key WHERE o.id=$1",
          [id],
        )
      ).rows[0];
      assert.ok(stored?.bytes.equals(files.get(id)), "the same bytes again");
    }
    const held = (
      await client.query(
        "SELECT id FROM comment_threads WHERE document_id=$1 ORDER BY id",
        [report.id],
      )
    ).rows.map((r) => r.id);
    assert.ok(held.includes(discussed) && held.includes(reopened));
    assert.ok(
      !held.includes(gone),
      "a thread of an unknown person is left out",
    );
    for (const [id, image, names] of watched)
      assert.deepEqual(await readers(id, image), audience(names), "after");
    const again = await cli(operator, ["--all"], backup);
    assert.deepEqual(again.summary, { "skip-identical": all.length });

    // --- A font file changed after the backup was written is refused, as artwork is. ---
    const changedFont = `${backup}-font`;
    await cp(backup, changedFont, { recursive: true });
    const fontPath = join(
      changedFont,
      ...JSON.parse(
        await readFile(join(changedFont, BACKUP_MANIFEST_NAME), "utf8"),
      ).themeFonts.files[0].path.split("/"),
    );
    const altered = Buffer.from(typeface);
    altered[altered.length - 1] ^= 1;
    await writeFile(fontPath, altered);
    await assert.rejects(cli(operator, ["--all"], changedFont), {
      code: "backup-integrity-failed",
    });
    assert.ok((await storedFont()).font_bytes.equals(typeface));

    // --- A live document: its version comes back with its blocks, and it keeps the rest. ---
    await store.transaction(async (tx) => {
      await tx.tags.lock("document", report.id);
      await tx.tags.replaceDocument(report.id, ["kept"]);
    });
    await edit(report, bob, "# Report\n\nRewritten\n");
    const only = ["--document", report.id];
    const back = await cli(operator, only, backup);
    assert.equal(back.items[0].action, "append");
    assert.deepEqual(detailsOf(back, report.id), { pictures: 2, blocks: 3 });
    await cli(
      operator,
      [...only, "--apply", "--expect-plan", back.planDigest],
      backup,
    );
    const live = await state(report.id),
      was = knownOnly(before.get(report.id));
    assert.deepEqual(live.tags, [{ label: "kept" }]);
    assert.deepEqual(live.pictures, was.pictures);
    assert.deepEqual(live.shown, was.shown);
    assert.deepEqual(live.comments, was.comments);

    // --- The original is in the Trash: a new document with its own comments and pictures. ---
    await remove(report, bob);
    const copied = await cli(operator, only, backup);
    const copy = (
      await cli(
        operator,
        [...only, "--apply", "--expect-plan", copied.planDigest],
        backup,
      )
    ).items[0];
    assert.equal(copy.result, "created");
    assert.notEqual(copy.documentId, report.id);
    const second = await state(copy.documentId);
    for (const part of ["pictures", "blocks", "shown", "tags", "comments"])
      assert.deepEqual(second[part], was[part], `${part} of the copy`);
    assert.deepEqual(second.imported, was.imported);
    assert.deepEqual(
      (await state(report.id)).comments,
      was.comments,
      "the trashed original keeps its own",
    );

    // --- A backup an older release made has none of these parts, and no list of them. ---
    const parts = [
      "documentImages",
      "themeArtwork",
      "themeFonts",
      "comments",
      "tags",
      "blocks",
      "contentDetails",
      "reviewHistory",
    ];
    const named = [
      "pictures",
      "blocks",
      "tags",
      "comments",
      "Media and imported files",
      "theme artwork",
      "theme fonts",
      "publications and proposals",
    ];
    const without = async (suffix, keepList) => {
      const copy = `${backup}-${suffix}`;
      await cp(backup, copy, { recursive: true });
      const path = join(copy, BACKUP_MANIFEST_NAME),
        manifest = JSON.parse(await readFile(path, "utf8"));
      assert.ok(Array.isArray(manifest.parts), "this release lists its parts");
      for (const part of parts) delete manifest[part];
      if (!keepList) delete manifest.parts;
      await writeFile(path, JSON.stringify(manifest));
      return copy;
    };
    const older = await without("older", false),
      emptied = await without("emptied", true);
    await lose([own.d], { assetIds: [own.image, own.remark] });
    const ownOnly = ["--document", own.d.id];
    // DG-572 C6c: a writer that listed its parts had none of them; an older one cannot say.
    const empty = await cli(operator, ownOnly, emptied);
    assert.deepEqual(empty.backupEmpty, named);
    assert.deepEqual(empty.backupUnknown, []);
    const poorer = await cli(operator, ownOnly, older);
    assert.deepEqual(poorer.backupUnknown, named);
    assert.deepEqual(poorer.backupEmpty, []);
    assert.deepEqual(detailsOf(poorer, own.d.id), { picturesMissing: 1 });
    const plain = await cli(
      operator,
      [...ownOnly, "--apply", "--expect-plan", poorer.planDigest],
      older,
    );
    assert.equal(plain.items[0].result, "created");
    assert.deepEqual((await state(own.d.id)).pictures, []);
    assert.deepEqual(await readers(own.d.id, own.image), {
      picture: [],
      comments: ["carol"],
      commentPicture: [],
    });
  }));

// DG-572 C6a: the tenant's default designs come back as they were chosen, and on a server where
// only the release's first default stands above them, the backup's choice is current again.
test("a restore brings back the design default choices and the current default", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      settings,
      tenantId,
      members,
      administrators,
      person,
      lose,
      exportBackup,
      cli,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      bob = await person("Bob"),
      ghost = await person("Ghost");
    // A default counts only inside the Design area (DG-682), and a design comes back there only
    // with its release: the templates are published in Design, as every default is.
    const { children: sections } = await createFolderServices({
      ...settings,
      directory: null,
    }).ensureDesignArea({ actor: operator, requestId: randomUUID() });
    const reviews = createReviewServices(settings);
    const manifest = await read(
      "../../tests/fixtures/design/corporate.story-template.yaml",
    );
    const template = async (name) => {
      const { value } = await createContentServices(settings).createTemplate({
        actor: operator,
        folderId: sections["design-stories"].id,
        title: name,
        manifest: manifest.replace(
          /^template: corporate$/m,
          `template: ${name}`,
        ),
        requestId: randomUUID(),
      });
      const { id: proposalId } = await reviews.submit({
        actor: operator,
        input: {
          targetDocumentId: value.id,
          submittedDocumentId: value.id,
          submittedRevisionId: value.headRevisionId,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await reviews.approve({
        actor: operator,
        proposalId,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: value.headRevisionId,
          comment: "Approved.",
        },
        ifMatch: (await reviews.proposal({ actor: operator, proposalId })).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      return value;
    };
    const kept = await template("kept"),
      lost = await template("lost"),
      seeded = await template("seeded");
    const choose = (id, documentId, actorId, requestId, createdAt) =>
      client.query(
        "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id,created_at) VALUES($1,$2,'story-template',$3,$4,$5,$6)",
        [id, tenantId, documentId, actorId, requestId, createdAt],
      );
    const first = randomUUID(),
      second = randomUUID();
    await choose(first, kept.id, bob.id, "chose-kept", "2026-11-01T08:00:00Z");
    await choose(
      second,
      lost.id,
      ghost.id,
      "chose-lost",
      "2026-11-02T08:00:00Z",
    );
    const backup = await exportBackup("backup");

    // The chosen template is lost with its choice, Ghost leaves, and a fresh start's first
    // default stands above the choice that remains.
    await lose([lost]);
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query("DELETE FROM subjects WHERE id=$1", [ghost.id]);
    await client.query("COMMIT");
    await store.transaction((tx) =>
      tx.audit.append({
        actorId: operator.id,
        action: DESIGN_DEFAULT_SEED_AUDIT_ACTION,
        resourceId: tenantId,
        requestId: "first-default",
        details: {},
      }),
    );
    await choose(
      randomUUID(),
      seeded.id,
      operator.id,
      "first-default",
      new Date().toISOString(),
    );
    const current = async () =>
      (await store.read((tx) => tx.designRecords.defaults(tenantId)))[
        "story-template"
      ];
    assert.equal(await current(), seeded.id);

    const preview = await cli(operator, ["--all"], backup);
    assert.equal(
      preview.items.find((i) => i.sourceDocumentId === lost.id)?.action,
      "create",
    );
    assert.deepEqual(preview.designDefaults, {
      restore: 1,
      alreadyHere: 1,
      leftOut: {},
      actorsReplaced: 2,
      madeCurrent: ["story-template"],
      keptCurrent: [],
    });
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.deepEqual(applied.designDefaults, {
      restored: 1,
      alreadyHere: 1,
      leftOut: {},
      actorsReplaced: 2,
      madeCurrent: ["story-template"],
      keptCurrent: [],
      failed: false,
    });
    // The lost choice is back under its own id and time; Ghost is not here, so the operator
    // stands in, and the restore's request is named.
    const { rows } = await client.query(
      "SELECT document_id,actor_id,request_id,created_at FROM design_defaults WHERE id=$1",
      [second],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].document_id, lost.id);
    assert.equal(rows[0].actor_id, operator.id);
    assert.match(rows[0].request_id, /\/design-defaults$/);
    assert.equal(rows[0].created_at.toISOString(), "2026-11-02T08:00:00.000Z");
    assert.equal(await current(), lost.id);

    // A rerun finds everything here and changes nothing.
    const count = async () =>
      (await client.query("SELECT count(*)::int AS n FROM design_defaults"))
        .rows[0].n;
    const before = await count();
    const again = await cli(operator, ["--all"], backup);
    assert.deepEqual(again.designDefaults, {
      restore: 0,
      alreadyHere: 2,
      leftOut: {},
      actorsReplaced: 0,
      madeCurrent: [],
      keptCurrent: [],
    });
    await cli(
      operator,
      ["--all", "--apply", "--expect-plan", again.planDigest],
      backup,
    );
    assert.equal(await count(), before);

    // A default a person chose here after the backup's stays current.
    await choose(
      randomUUID(),
      kept.id,
      bob.id,
      "chose-later",
      new Date().toISOString(),
    );
    const later = await cli(operator, ["--all"], backup);
    assert.deepEqual(later.designDefaults.keptCurrent, ["story-template"]);
    assert.deepEqual(later.designDefaults.madeCurrent, []);
  }));

/**
 * DG-682: a tenant whose default story design, `own`, is the release's, published by the starter
 * and still outside the Design area (folder Brand, as Public › Templates was): chosen on
 * 2026-11-01, in `backup`. `firstDefault` then stands a fresh start's first default, `seeded`
 * inside the area, above it.
 */
async function starterDesignOutside(world) {
  const { client, store, settings, tenantId, members, administrators } = world;
  const operator = await world.person("Operator", [members, administrators]),
    bob = await world.person("Bob");
  const { children: sections } = await createFolderServices({
    ...settings,
    directory: null,
  }).ensureDesignArea({ actor: operator, requestId: randomUUID() });
  const brand = await world.folder("Brand", operator);
  const manifest = await read(
    "../../tests/fixtures/design/corporate.story-template.yaml",
  );
  const template = async (name, folderId) =>
    (
      await createContentServices(settings).createTemplate({
        actor: operator,
        folderId,
        title: name,
        manifest: manifest.replace(
          /^template: corporate$/m,
          `template: ${name}`,
        ),
        requestId: randomUUID(),
      })
    ).value;
  const own = await template("own", brand.id),
    seeded = await template("seeded", sections["design-stories"].id);
  const choose = (documentId, actorId, requestId, createdAt) =>
    client.query(
      "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id,created_at) VALUES(gen_random_uuid(),$1,'story-template',$2,$3,$4,$5)",
      [tenantId, documentId, actorId, requestId, createdAt],
    );
  await choose(own.id, bob.id, "chose-own", "2026-11-01T08:00:00Z");
  await client.query(
    "INSERT INTO starter_deliveries(tenant_id,item_key,state,outcome,document_id,delivered_at) VALUES($1,'templates/corporate.story-template.yaml','delivered','published',$2,clock_timestamp())",
    [tenantId, own.id],
  );
  const current = async () =>
    (await store.read((tx) => tx.designRecords.defaults(tenantId)))[
      "story-template"
    ];
  assert.equal(await current(), own.id);
  return {
    operator,
    own,
    seeded,
    current,
    backup: await world.exportBackup("backup"),
    firstDefault: async () => {
      await store.transaction((tx) =>
        tx.audit.append({
          actorId: operator.id,
          action: DESIGN_DEFAULT_SEED_AUDIT_ACTION,
          resourceId: tenantId,
          requestId: "first-default",
          details: {},
        }),
      );
      await choose(
        seeded.id,
        operator.id,
        "first-default",
        new Date().toISOString(),
      );
      assert.equal(await current(), seeded.id);
    },
  };
}

// DG-682: a backup holds no starter deliveries, so a design the restore creates outside the Design
// area is an ordinary design there, whatever it was where the backup was taken: its choice comes
// back and is not current, and the preview says so as the restore does it.
test("a default design restored outside the Design area is not made current, in the preview as in the restore", () =>
  withRestoreWorld(async (world) => {
    const { client, lose, cli } = world;
    const { operator, own, seeded, current, backup, firstDefault } =
      await starterDesignOutside(world);
    await lose([own]);
    await firstDefault();
    const expected = {
      alreadyHere: 0,
      leftOut: {},
      actorsReplaced: 0,
      madeCurrent: [],
      keptCurrent: [],
    };
    const preview = await cli(operator, ["--all"], backup);
    assert.equal(
      preview.items.find((i) => i.sourceDocumentId === own.id)?.action,
      "create",
    );
    assert.deepEqual(preview.designDefaults, { restore: 1, ...expected });
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.deepEqual(applied.designDefaults, {
      restored: 1,
      ...expected,
      failed: false,
    });
    const { rows } = await client.query(
      "SELECT (SELECT count(*)::int FROM documents WHERE id=$1) AS documents,(SELECT count(*)::int FROM design_defaults WHERE document_id=$1) AS choices,(SELECT count(*)::int FROM starter_deliveries) AS deliveries",
      [own.id],
    );
    assert.deepEqual(rows, [{ documents: 1, choices: 1, deliveries: 0 }]);
    assert.equal(await current(), seeded.id);
  }));

// DG-682: the server's own starter design, still here and awaiting its move, counts where it lies:
// the backup's choice of it is made current again. With the move's marker it is not.
test("a restore makes the starter's own story design current again outside the Design area only before its move", () =>
  withRestoreWorld(async (world) => {
    const { client, store, cli } = world;
    const { operator, own, seeded, current, backup, firstDefault } =
      await starterDesignOutside(world);
    await firstDefault();
    await store.transaction((tx) =>
      tx.audit.append({
        actorId: operator.id,
        action: STORY_DESIGN_MOVE_AUDIT_ACTION,
        resourceId: own.id,
        requestId: "marker",
        details: {},
      }),
    );
    const expected = (madeCurrent) => ({
      alreadyHere: 1,
      leftOut: {},
      actorsReplaced: 0,
      madeCurrent,
      keptCurrent: [],
    });
    const marked = await cli(operator, ["--all"], backup);
    assert.deepEqual(marked.designDefaults, { restore: 0, ...expected([]) });

    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query("DELETE FROM audit WHERE action=$1", [
      STORY_DESIGN_MOVE_AUDIT_ACTION,
    ]);
    await client.query("COMMIT");
    assert.equal(await current(), seeded.id);
    const preview = await cli(operator, ["--all"], backup);
    assert.deepEqual(preview.designDefaults, {
      restore: 0,
      ...expected(["story-template"]),
    });
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.deepEqual(applied.designDefaults, {
      restored: 0,
      ...expected(["story-template"]),
      failed: false,
    });
    assert.equal(await current(), own.id);
  }));

test("a restore brings back what the conversion of older charts recorded", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      members,
      administrators,
      person,
      folder,
      create,
      lose,
      exportBackup,
      cli,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      bob = await person("Bob");
    const team = await folder("Team", bob);
    const report = await create(
      bob,
      team,
      "Sales",
      [
        "---",
        "title: Sales",
        "---",
        "# Sales",
        "",
        ':::chart{type=bar title="Revenue"}',
        "Quarter,Revenue",
        "Q1,10",
        "Q2,12",
        ":::",
        "",
      ].join("\n"),
      { kind: "doc" },
    );
    const converted = await createChartConversionServices({
      store,
    }).convertDocument(report.id);
    assert.equal(converted.status, "converted", JSON.stringify(converted));
    const records = async () => {
      const { rows: charts } = await client.query(
        "SELECT d.id,d.head_revision_id,m.chart_revision_id,m.document_id,m.source_revision_id,m.source_title,m.source_hash,m.occurrence,m.changed_from_publication,m.created_at FROM documents d LEFT JOIN chart_conversions m ON m.chart_id=d.id WHERE d.parent_document_id=$1",
        [report.id],
      );
      const { rows: versions } = await client.query(
        "SELECT v.document_id,v.authored_revision_id,v.revision_id=d.head_revision_id AS head FROM revision_conversions v JOIN documents d ON d.id=v.document_id WHERE v.document_id=ANY($1::uuid[]) ORDER BY v.document_id=$2 DESC",
        [[report.id, ...charts.map((c) => c.id)], report.id],
      );
      return { charts, versions };
    };
    const before = await records();
    assert.equal(before.charts.length, 1);
    const [chart] = before.charts;
    // The document's current version and the chart's first are the conversion's.
    assert.deepEqual(before.versions, [
      {
        document_id: report.id,
        authored_revision_id: report.headRevisionId,
        head: true,
      },
      { document_id: chart.id, authored_revision_id: null, head: true },
    ]);
    assert.equal(chart.source_revision_id, report.headRevisionId);
    const backup = await exportBackup("backup");

    await lose([report, chart]);
    const preview = await cli(operator, ["--all"], backup);
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    for (const id of [report.id, chart.id]) {
      const item = applied.items.find((i) => i.sourceDocumentId === id);
      assert.equal(item?.result, "created", JSON.stringify(item));
      assert.equal(item.documentId, id);
      assert.equal(item.conversionsLeftOut, undefined);
    }
    // Both records come back: the versions the conversion wrote still read as its own, made
    // from the version Bob saved, and the chart still names where it was written.
    const after = await records();
    assert.deepEqual(after.versions, before.versions);
    // Where it was written; its own versions may come back under the restore's.
    const place = ({
      head_revision_id: _head,
      chart_revision_id: _first,
      ...c
    }) => c;
    assert.deepEqual(after.charts.map(place), before.charts.map(place));
    assert.equal(
      after.charts[0].chart_revision_id,
      after.charts[0].head_revision_id,
    );
  }));

// DG-572 C7a: the icons an administrator added to the catalog come back by name; one of the same
// name and other bytes here is refused and reported, never replaced or renamed.
test("a restore brings back the catalog icons and refuses a different one of the same name", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      tenantId,
      members,
      administrators,
      person,
      folder,
      create,
      yaml,
      exportBackup,
      cli,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      bob = await person("Bob", [members, administrators]);
    // A backup holds at least one document.
    await create(bob, await folder("Team", bob), "Map", yaml("Map"));
    await store.transaction((tx) =>
      tx.hostedCatalog.seed({ tenantId, release: {} }),
    );
    const add = (name, bytes, actor = bob) =>
      store.transaction((tx) =>
        tx.hostedCatalog.addImage({
          tenantId,
          name,
          mediaType: "image/png",
          bytes,
          actorId: actor.id,
        }),
      );
    await add("kept", png(1));
    await add("lost", png(2));
    await add("changed", png(3));
    const backup = await exportBackup("backup");

    // Two icons are lost, and another administrator adds other bytes under one of the names.
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      "DELETE FROM hosted_catalog_images WHERE tenant_id=$1 AND name IN ('lost','changed')",
      [tenantId],
    );
    await client.query("COMMIT");
    await add("changed", png(4));
    const icon = async (name) =>
      (
        await client.query(
          "SELECT image_bytes,media_type,created_by FROM hosted_catalog_images WHERE tenant_id=$1 AND name=$2",
          [tenantId, name],
        )
      ).rows[0];
    const version = async () =>
      Number(
        (
          await client.query(
            "SELECT version FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0].version,
      );
    const before = await version();

    const preview = await cli(operator, ["--all"], backup);
    assert.deepEqual(preview.catalogImages, {
      restore: 1,
      alreadyHere: 1,
      refused: ["changed"],
    });
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.deepEqual(applied.catalogImages, {
      restored: 1,
      alreadyHere: 1,
      refused: ["changed"],
      failed: false,
    });
    // The lost icon is back byte for byte, added by the operator; the other one here stays.
    const lost = await icon("lost");
    assert.deepEqual(Buffer.from(lost.image_bytes), png(2));
    assert.equal(lost.media_type, "image/png");
    assert.equal(lost.created_by, operator.id);
    assert.deepEqual(Buffer.from((await icon("changed")).image_bytes), png(4));
    assert.deepEqual(Buffer.from((await icon("kept")).image_bytes), png(1));
    // As an administrator's addition: the catalog's version rises once, with a history row,
    // and the restore is named in the audit.
    assert.equal(await version(), before + 1);
    const { rows: history } = await client.query(
      "SELECT action,vendor,actor_id,new_revision FROM hosted_catalog_history WHERE tenant_id=$1 AND version=$2",
      [tenantId, before + 1],
    );
    assert.deepEqual(history, [
      {
        action: "image",
        vendor: "lost",
        actor_id: operator.id,
        new_revision: hex(png(2)),
      },
    ]);
    const { rows: audits } = await client.query(
      "SELECT request_id,details FROM audit WHERE action='operator.restore.history' AND request_id LIKE '%/catalog-images'",
    );
    assert.equal(audits.length, 1);
    assert.deepEqual(audits[0].details.catalogImages, {
      restore: 1,
      alreadyHere: 1,
      refused: ["changed"],
    });

    // A rerun finds the icons here, refuses the different one again and changes nothing.
    const again = await cli(operator, ["--all"], backup);
    assert.deepEqual(again.catalogImages, {
      restore: 0,
      alreadyHere: 2,
      refused: ["changed"],
    });
    await cli(
      operator,
      ["--all", "--apply", "--expect-plan", again.planDigest],
      backup,
    );
    assert.equal(await version(), before + 1);
  }));

test("a restore brings back the catalog history under its own versions, below the icons, and refuses a used version", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      tenantId,
      members,
      administrators,
      person,
      folder,
      create,
      yaml,
      exportBackup,
      cli,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      bob = await person("Bob", [members, administrators]);
    // A backup holds at least one document.
    await create(bob, await folder("Team", bob), "Map", yaml("Map"));
    const source = (n) => `vendor: acme\nstep: ${n}\n`;
    await store.transaction((tx) =>
      tx.hostedCatalog.seed({
        tenantId,
        release: { vendors: { acme: source(0) } },
      }),
    );
    const write = (vendor, body, before) =>
      store.transaction((tx) =>
        tx.hostedCatalog.writeSource({
          tenantId,
          role: "vendor",
          vendor,
          text: body,
          expectedRevision: hex(Buffer.from(before ?? "")),
          actorId: bob.id,
        }),
      );
    // Version 1 the seed, 2 and 3 two writes, 4 a new vendor, 5 an icon.
    await write("acme", source(1), source(0));
    await write("acme", source(2), source(1));
    await write("beta", "vendor: beta\n", null);
    await store.transaction((tx) =>
      tx.hostedCatalog.addImage({
        tenantId,
        name: "logo",
        mediaType: "image/png",
        bytes: png(1),
        actorId: bob.id,
      }),
    );
    const rows = async (where = "", values = []) =>
      (
        await client.query(
          `SELECT id,version::int AS version,action,role,vendor,old_revision,new_revision,old_text,new_text,actor_id,created_at FROM hosted_catalog_history WHERE tenant_id=$1 ${where} ORDER BY version,id`,
          [tenantId, ...values],
        )
      ).rows;
    const original = await rows();
    assert.deepEqual(
      original.map((r) => [r.version, r.action, r.vendor]),
      [
        [1, "seed", "acme"],
        [2, "write", "acme"],
        [3, "write", "acme"],
        [4, "write", "beta"],
        [5, "image", "logo"],
      ],
    );
    const backup = await exportBackup("backup");

    // Another server: it lost versions 2 to 5 and the icon, recorded the same change as
    // version 3 under another id and used version 4 for a change of its own.
    const v3 = original[2];
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      "DELETE FROM hosted_catalog_history WHERE tenant_id=$1 AND version>=2",
      [tenantId],
    );
    await client.query(
      "DELETE FROM hosted_catalog_images WHERE tenant_id=$1 AND name='logo'",
      [tenantId],
    );
    await client.query(
      "INSERT INTO hosted_catalog_history(id,tenant_id,version,action,role,vendor,old_revision,new_revision,old_text,new_text,actor_id) VALUES($1,$2,3,'write','vendor','acme',$3,$4,$5,$6,$7),($8,$2,4,'write','vendor','gamma',NULL,$9,NULL,'vendor: gamma\n',$7)",
      [
        randomUUID(),
        tenantId,
        v3.old_revision,
        v3.new_revision,
        v3.old_text,
        v3.new_text,
        bob.id,
        randomUUID(),
        hex(Buffer.from("vendor: gamma\n")),
      ],
    );
    await client.query(
      "UPDATE hosted_catalog_versions SET version=4 WHERE tenant_id=$1",
      [tenantId],
    );
    await client.query("COMMIT");
    const sources = async () =>
      (
        await client.query(
          "SELECT role,vendor,revision,updated_at,updated_by FROM hosted_catalog_sources WHERE tenant_id=$1 ORDER BY role,vendor",
          [tenantId],
        )
      ).rows;
    const version = async () =>
      Number(
        (
          await client.query(
            "SELECT version FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0].version,
      );
    const sourcesBefore = await sources();

    const preview = await cli(operator, ["--all"], backup);
    assert.deepEqual(preview.catalogHistory, {
      restore: 2,
      alreadyHere: 2,
      refused: [4],
      actorsReplaced: 0,
    });
    assert.equal(await version(), 4, "a preview writes nothing");
    const applied = await cli(
      operator,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.deepEqual(applied.catalogHistory, {
      restored: 2,
      alreadyHere: 2,
      refused: [4],
      actorsReplaced: 0,
      failed: false,
    });
    assert.equal(applied.catalogImages.restored, 1);
    // Versions 2 and 5 are back exactly as they were: id, person, time and texts. Version 4
    // keeps this server's own change.
    assert.deepEqual(await rows("AND version IN (2,5)"), [
      original[1],
      original[4],
    ]);
    assert.deepEqual(
      (await rows("AND version=4")).map((r) => r.vendor),
      ["gamma"],
    );
    // The history came first: the catalog's version reached 5, and the icon, added again by
    // the operator, stands above it as version 6.
    assert.equal(await version(), 6);
    assert.deepEqual(
      (await rows("AND version=6")).map((r) => [
        r.action,
        r.vendor,
        r.actor_id,
      ]),
      [["image", "logo", operator.id]],
    );
    // The sources stay as they are.
    assert.deepEqual(await sources(), sourcesBefore);
    const { rows: audits } = await client.query(
      "SELECT details FROM audit WHERE action='operator.restore.history' AND request_id LIKE '%/catalog-history'",
    );
    assert.equal(audits.length, 1);
    assert.deepEqual(audits[0].details.catalogHistory, {
      restore: 2,
      alreadyHere: 2,
      refused: [4],
      actorsReplaced: 0,
    });

    // A rerun finds every change here, refuses version 4 again and changes nothing.
    const again = await cli(operator, ["--all"], backup);
    assert.deepEqual(again.catalogHistory, {
      restore: 0,
      alreadyHere: 4,
      refused: [4],
      actorsReplaced: 0,
    });
    await cli(
      operator,
      ["--all", "--apply", "--expect-plan", again.planDigest],
      backup,
    );
    assert.equal(await version(), 6);
    assert.equal((await rows()).length, 6);
  }));
