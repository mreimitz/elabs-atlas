import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  peopleOfDetails,
  planCatalogHistory,
  planCatalogImages,
  planRestoreDetails,
  readRestoreDetails,
  RESTORE_DETAIL_PARTS,
  storeThemeFonts,
} from "../../server/managed/restore-details.mjs";
import { themeFontDiagnostics } from "../../server/managed/theme-font-services.mjs";
import { ttfFont, woff2Font } from "./helpers/theme-fonts.mjs";
import { sourcePictureIds } from "../../server/managed/asset-services.mjs";
import { themeArtworkHashes } from "../../server/managed/theme-artwork-services.mjs";
import { formatRestoreReport } from "../restore-managed.mjs";

// DG-572 part C2: reading and planning what belongs to a restored document.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (value) =>
  `sha256:${createHash("sha256").update(value).digest("hex")}`;
const DOC = id(1),
  REVISION = id(2),
  ALICE = id(10),
  BOB = id(11),
  GONE = id(12),
  PICTURE = id(20),
  SPARE = id(21),
  CHART = id(30),
  TABLE = id(31),
  AT = "2026-12-01T10:00:00.000Z";
const json = (value) => Buffer.from(`${JSON.stringify(value)}\n`);

/** A backup held in memory: sections and a reader, as the CLI hands them over. */
function backup(parts) {
  const files = new Map();
  const put = (path, bytes, extra = {}) => {
    files.set(path, bytes);
    return {
      path,
      contentHash: sha(bytes),
      byteLength: bytes.length,
      ...extra,
    };
  };
  const read = [];
  return {
    files,
    read,
    details: {
      sections: parts(put),
      read: async (entry) => {
        read.push(entry.path);
        return files.get(entry.path);
      },
    },
  };
}
const version = (n, definitionYaml) => ({
  revisionId: id(n),
  number: n - 39,
  contentHash: sha(definitionYaml),
  definitionYaml,
});
const block = (blockId, over = {}) => ({
  blockId,
  kind: "chart",
  title: "Revenue",
  deleted: false,
  pinnedRevisionId: id(40),
  headRevisionId: id(40),
  revisions: [version(40, "type: bar\n")],
  ...over,
});
const entry = (n, over = {}) => ({
  id: id(n),
  authorId: ALICE,
  body: `Comment ${n}`,
  mentions: [],
  mentionGroups: [],
  pictureId: null,
  via: null,
  createdAt: AT,
  editedAt: null,
  deletedAt: null,
  ...over,
});
const thread = (n, entries, over = {}) => ({
  id: id(n),
  anchor: { type: "document" },
  anchorLabel: "Document",
  proposalId: null,
  mode: "comment",
  patch: null,
  status: "open",
  createdBy: ALICE,
  createdAt: AT,
  resolvedBy: null,
  resolvedAt: null,
  resolvedNote: null,
  orphaned: false,
  participants: [],
  entries,
  ...over,
});
const blocksFile = (put, blocks) => ({
  files: [
    put(
      `blocks/${DOC}.json`,
      json({
        format: "atlas-backup-blocks",
        formatVersion: 1,
        documentId: DOC,
        blocks,
      }),
      { documentId: DOC },
    ),
  ],
});
const commentsFile = (put, threads, pictures = []) => ({
  files: [
    put(
      `comments/${DOC}.json`,
      json({
        format: "atlas-backup-comments",
        formatVersion: 1,
        documentId: DOC,
        threads,
      }),
      { documentId: DOC },
    ),
  ],
  pictures,
});
const locals = (text, kind = "doc") => [{ sourceDocumentId: DOC, kind, text }];
const local = {
  sourceDocumentId: DOC,
  sourceRevisionId: REVISION,
  kind: "doc",
};
const nothingStored = { assets: new Map(), links: new Map() };
const plan = (read, over = {}) =>
  planRestoreDetails({
    local,
    details: read.of.get(DOC),
    commentPictures: read.commentPictures,
    stored: nothingStored,
    known: new Set([ALICE, BOB]),
    create: true,
    ownVersion: false,
    ...over,
  });
const refused = (code) => (error) => error.code === code;

test("a backup without the parts restores the text alone and says which it lacks", async () => {
  for (const details of [undefined, { sections: {}, read: async () => null }]) {
    const read = await readRestoreDetails(
      details,
      locals(`::block{ref="blk/${CHART}"}\n`),
    );
    // No list of the parts its writer knew: every missing part is unknown, never empty.
    assert.deepEqual(read.unknown, Object.keys(RESTORE_DETAIL_PARTS));
    assert.deepEqual(read.empty, []);
    // Nothing comes back beside the text, and the gap in it is counted.
    assert.deepEqual(plan(read).summary, { blocksMissing: 1 });
  }
});

// DG-572 C6c: the manifest lists the parts its writer knew, so a part it does not hold was empty.
test("a part the writer knew but does not hold was empty; one it did not know is unknown", async () => {
  const known = Object.keys(RESTORE_DETAIL_PARTS).filter(
    (name) => name !== "themeFonts",
  );
  const read = await readRestoreDetails(
    { known, sections: {}, read: async () => null },
    locals("# Plain\n"),
  );
  assert.deepEqual(read.empty, known);
  assert.deepEqual(read.unknown, ["themeFonts"]);
  // A part the backup holds is neither.
  const tags = await readRestoreDetails(
    {
      known: Object.keys(RESTORE_DETAIL_PARTS),
      sections: { tags: { files: [] } },
      read: async () => null,
    },
    locals("# Plain\n"),
  );
  assert.equal(tags.empty.includes("tags"), false);
  assert.deepEqual(tags.unknown, []);
  // A list that is not a list of names is a broken manifest.
  for (const bad of ["tags", [1], {}])
    await assert.rejects(
      readRestoreDetails(
        { known: bad, sections: {}, read: async () => null },
        locals("# Plain\n"),
      ),
      refused("backup-manifest-invalid"),
    );
});

test("every file is checked again, and only those of the chosen documents are read", async () => {
  const parts = (put) => ({ blocks: blocksFile(put, [block(CHART)]) });
  const good = backup(parts);
  await readRestoreDetails(good.details, [
    { sourceDocumentId: id(99), kind: "doc", text: "" },
  ]);
  assert.deepEqual(good.read, []);
  await readRestoreDetails(good.details, locals(""));
  assert.deepEqual(good.read, [`blocks/${DOC}.json`]);

  const changed = backup(parts);
  changed.files.set(`blocks/${DOC}.json`, json({ other: true }));
  await assert.rejects(
    readRestoreDetails(changed.details, locals("")),
    refused("backup-integrity-failed"),
  );
  // A file of another document, or of another format, is never taken for this one's.
  for (const value of [
    {
      format: "atlas-backup-blocks",
      formatVersion: 1,
      documentId: id(98),
      blocks: [],
    },
    {
      format: "atlas-backup-comments",
      formatVersion: 1,
      documentId: DOC,
      blocks: [],
    },
    {
      format: "atlas-backup-blocks",
      formatVersion: 2,
      documentId: DOC,
      blocks: [],
    },
  ]) {
    const wrong = backup((put) => ({
      blocks: {
        files: [
          put(`blocks/${DOC}.json`, json(value), {
            documentId: DOC,
          }),
        ],
      },
    }));
    await assert.rejects(
      readRestoreDetails(wrong.details, locals("")),
      refused("backup-manifest-invalid"),
    );
  }
});

test("pictures: linked by id, but never an id that stands for other bytes here", async () => {
  const bytes = Buffer.from("a picture"),
    b = backup((put) => ({
      documentImages: {
        files: [
          put(`document-images/${DOC}/${PICTURE}.png`, bytes, {
            documentId: DOC,
            assetId: PICTURE,
            contentType: "image/png",
          }),
        ],
      },
    }));
  const text = `![Map](asset:${PICTURE})\n`;
  const read = await readRestoreDetails(b.details, locals(text));
  // A picture is only listed while planning, never read.
  assert.deepEqual(b.read, []);
  const held = (contentHash, validated = true) => ({
    assets: new Map([
      [
        PICTURE,
        { contentHash, contentType: "image/png", validated, taken: true },
      ],
    ]),
    links: new Map(),
  });
  assert.deepEqual(plan(read).pictures, [PICTURE]);
  assert.deepEqual(plan(read, { stored: held(sha(bytes)) }).pictures, [
    PICTURE,
  ]);
  for (const stored of [held(sha("other bytes")), held(sha(bytes), false)]) {
    const p = plan(read, { stored });
    assert.deepEqual(p.pictures, []);
    assert.equal(p.summary.pictures, undefined);
  }
  // What the stored backed-up version links itself needs no file.
  const linked = plan(read, {
    stored: {
      assets: new Map(),
      links: new Map([[`${DOC}/${REVISION}`, [SPARE]]]),
    },
  });
  assert.deepEqual(linked.pictures.toSorted(), [PICTURE, SPARE].toSorted());
});

test("blocks: all on a new document, only the shown ones on a live one", async () => {
  const b = backup((put) => ({
    blocks: blocksFile(put, [
      block(CHART, {
        headRevisionId: id(41),
        revisions: [version(40, "type: bar\n"), version(41, "type: line\n")],
      }),
      // Live, and not named by the text.
      block(TABLE, { title: "Costs", pinnedRevisionId: null }),
    ]),
  }));
  const text = `::block{ref="blk/${CHART}"}\n\n::block{ref="blk/${id(39)}"}\n`;
  const read = await readRestoreDetails(b.details, locals(text));
  const created = plan(read);
  assert.deepEqual(
    created.blocks.map((x) => [x.blockId, x.pinned, x.latest]),
    [
      [CHART, "type: bar\n", "type: line\n"],
      [TABLE, null, "type: bar\n"],
    ],
  );
  assert.deepEqual(created.summary, { blocks: 2, blocksMissing: 1 });
  assert.deepEqual(
    plan(read, { create: false }).blocks.map((x) => x.blockId),
    [CHART],
  );
  // The document's own version still has its blocks: none is written.
  assert.equal(plan(read, { create: false, ownVersion: true }).summary, null);
});

test("a block whose shown version is not in the file refuses the backup", async () => {
  for (const over of [
    { pinnedRevisionId: id(44) },
    { pinnedRevisionId: null, headRevisionId: null },
    { kind: "unknown-kind" },
    { deleted: true, pinnedRevisionId: null },
  ]) {
    const b = backup((put) => ({
      blocks: blocksFile(put, [block(CHART, over)]),
    }));
    await assert.rejects(
      readRestoreDetails(b.details, locals("")),
      refused("backup-manifest-invalid"),
      JSON.stringify(over),
    );
  }
});

test("comments: under their own author or not at all", async () => {
  const b = backup((put) => ({
    comments: commentsFile(put, [
      thread(
        50,
        [
          entry(60),
          entry(61, { authorId: GONE }),
          entry(62, { authorId: BOB, mentions: [ALICE, GONE] }),
        ],
        {
          status: "resolved",
          resolvedBy: GONE,
          resolvedAt: AT,
          resolvedNote: "Done",
          participants: [
            { subjectId: BOB, lastReadAt: null, muted: true },
            { subjectId: GONE, lastReadAt: null, muted: false },
          ],
        },
      ),
      thread(51, [entry(63, { authorId: GONE }), entry(64)], {
        createdBy: GONE,
      }),
      thread(52, [entry(65)], { proposalId: id(70) }),
      thread(53, [entry(66, { pictureId: id(80) })], {
        status: "resolved",
        resolvedBy: BOB,
        resolvedAt: AT,
      }),
    ]),
  }));
  const read = await readRestoreDetails(b.details, locals(""));
  assert.deepEqual(
    peopleOfDetails(read.of.get(DOC)).toSorted(),
    [ALICE, BOB, GONE].toSorted(),
  );
  const p = plan(read);
  assert.deepEqual(
    p.threads.map((t) => [
      t.id,
      t.status,
      t.resolvedBy,
      t.resolvedNote,
      t.entries.map((e) => [e.id, e.authorId, e.mentions]),
      t.participants.map((x) => x.subjectId),
    ]),
    [
      [
        id(50),
        "open",
        null,
        null,
        [
          [id(60), ALICE, []],
          [id(62), BOB, [ALICE]],
        ],
        [BOB],
      ],
      [id(53), "resolved", BOB, null, [[id(66), ALICE, []]], []],
    ],
  );
  // One entry of a person unknown here, a thread such a person started, one on a proposal.
  assert.deepEqual(p.summary, {
    comments: 3,
    commentsLeftOut: 4,
    picturesMissing: 1,
  });
  // A live document keeps its own comments.
  assert.deepEqual(plan(read, { create: false }).threads, []);
  // DG-572 C3c: the thread on a proposal comes back with that proposal, naming it; with another
  // proposal there instead it stays out.
  const withIt = plan(read, { proposals: new Set([id(70)]) });
  assert.deepEqual(
    withIt.threads.map((t) => [t.id, t.proposalId]),
    [
      [id(50), null],
      [id(52), id(70)],
      [id(53), null],
    ],
  );
  assert.deepEqual(withIt.summary, {
    comments: 4,
    commentsLeftOut: 3,
    picturesMissing: 1,
  });
  assert.deepEqual(
    plan(read, { proposals: new Set([id(71)]) }).summary,
    p.summary,
  );
});

test("Media and tags come back on a new document only, folders before what they hold", async () => {
  const bytes = Buffer.from("spare picture"),
    hash = sha(bytes);
  const b = backup((put) => ({
    tags: {
      files: [
        put(
          "tags/tags.json",
          json({
            format: "atlas-backup-tags",
            formatVersion: 1,
            documents: { [DOC]: ["Platform", "Q4"] },
            folders: {},
          }),
        ),
      ],
    },
    contentDetails: {
      files: [
        put(
          `content-details/documents/${DOC}.json`,
          json({
            format: "atlas-backup-document-details",
            formatVersion: 1,
            documentId: DOC,
            mediaFolders: [
              { folderId: id(91), parentId: id(90), name: "Inner" },
              { folderId: id(90), parentId: null, name: "Outer" },
            ],
            mediaItems: [
              {
                assetId: SPARE,
                folderId: id(91),
                name: "Spare",
                contentType: "image/png",
                contentHash: hash,
              },
            ],
            importedFrom: null,
          }),
          { kind: "document", id: DOC },
        ),
      ],
      storedFiles: [put(`content-details/files/${hash.slice(7)}.png`, bytes)],
    },
  }));
  const read = await readRestoreDetails(b.details, locals(""));
  const p = plan(read);
  assert.deepEqual(
    p.mediaFolders.map((f) => f.name),
    ["Outer", "Inner"],
  );
  assert.deepEqual(p.summary, { tags: 2, mediaPictures: 1 });
  // In Media without being shown: never linked to the version.
  assert.deepEqual(p.pictures, []);
  assert.equal(plan(read, { create: false }).summary, null);
});

test("what a text names: pictures by kind, artwork only in a theme", () => {
  assert.deepEqual(
    [...sourcePictureIds("doc", `![A](asset:${PICTURE})\n`)],
    [PICTURE],
  );
  assert.deepEqual([...sourcePictureIds("diagram", "nodes: []\n")], []);
  const hash = "a".repeat(64);
  assert.deepEqual(themeArtworkHashes("not: a theme\n"), []);
  assert.ok(Array.isArray(themeArtworkHashes(`art: sha256:${hash}\n`)));
});

// DG-549: the font files a theme's typefaces name come back with the theme.
const bare = (bytes) => sha(bytes).slice("sha256:".length);
const fontTheme = (...hashes) =>
  [
    "typefaces:",
    '  "House Sans":',
    "    files:",
    ...hashes.flatMap((hash, n) => [
      `      - file: sha256:${hash}`,
      `        weight: ${(n + 4) * 100}`,
      "        style: normal",
    ]),
    "",
  ].join("\n");
const fontsBackup = (...fonts) =>
  backup((put) => ({
    themeFonts: {
      scope: { fonts: "every-stored-theme-font", restore: "supported" },
      fontCount: fonts.length,
      files: fonts.map(([bytes, ext, type]) =>
        put(`theme-fonts/${bare(bytes)}.${ext}`, bytes, { contentType: type }),
      ),
    },
  }));
/** A theme font store in memory: `known` answers the held hashes, `put` stores. */
function fontStore(held = [], { wrongHash = false } = {}) {
  const stored = new Map(held.map((bytes) => [bare(bytes), bytes]));
  const puts = [];
  return {
    stored,
    puts,
    tx: {
      themeFonts: {
        known: async ({ hashes }) =>
          new Map(
            hashes
              .filter((hash) => stored.has(hash))
              .map((hash) => [hash, { mediaType: "font/woff2" }]),
          ),
        put: async ({ tenantId, mediaType, bytes, actorId, requestId }) => {
          const hash = wrongHash ? "f".repeat(64) : bare(bytes);
          puts.push({ tenantId, mediaType, hash, actorId, requestId });
          stored.set(hash, Buffer.from(bytes));
          return { hash, created: true };
        },
      },
    },
  };
}

test("theme fonts: read from the backup by hash, named only by a theme", async () => {
  const woff2 = woff2Font("restore"),
    ttf = ttfFont("restore");
  const b = fontsBackup(
    [woff2, "woff2", "font/woff2"],
    [ttf, "ttf", "font/ttf"],
  );
  const theme = await readRestoreDetails(
    b.details,
    locals(fontTheme(bare(woff2), bare(ttf), bare(woff2)), "theme"),
  );
  assert.equal(theme.unknown.includes("themeFonts"), false);
  assert.deepEqual(
    [...theme.fonts.keys()].sort(),
    [bare(woff2), bare(ttf)].sort(),
  );
  assert.deepEqual(theme.of.get(DOC).fonts, [bare(woff2), bare(ttf)]);
  // Fonts are only listed here, never read.
  assert.deepEqual(b.read, []);
  // A document that is not a theme names no font, whatever its text says.
  const doc = await readRestoreDetails(
    b.details,
    locals(fontTheme(bare(woff2))),
  );
  assert.deepEqual(doc.of.get(DOC).fonts, []);
  // Without the section the backup lacks theme fonts.
  const none = await readRestoreDetails(
    backup(() => ({})).details,
    locals(fontTheme(bare(woff2)), "theme"),
  );
  assert.ok(none.unknown.includes("themeFonts"));
  assert.equal(none.fonts.size, 0);
});

test("theme fonts: the restore stores only the missing ones, byte for byte, and refuses a changed file", async () => {
  const woff2 = woff2Font("restore"),
    ttf = ttfFont("restore"),
    absent = woff2Font("not in the backup");
  const store = async (b, world, hashes) => {
    const read = await readRestoreDetails(
      b.details,
      locals(fontTheme(...hashes), "theme"),
    );
    await storeThemeFonts(world.tx, read, {
      tenantId: id(90),
      hashes: read.of.get(DOC).fonts,
      fonts: read.fonts,
      actorId: ALICE,
      requestId: "restore-request",
    });
    return read;
  };
  const b = fontsBackup(
    [woff2, "woff2", "font/woff2"],
    [ttf, "ttf", "font/ttf"],
  );
  // The tenant still holds the WOFF2 file; a font the backup lacks stays unknown.
  const world = fontStore([woff2]);
  await store(b, world, [bare(woff2), bare(ttf), bare(absent)]);
  assert.deepEqual(world.puts, [
    {
      tenantId: id(90),
      mediaType: "font/ttf",
      hash: bare(ttf),
      actorId: ALICE,
      requestId: "restore-request",
    },
  ]);
  assert.ok(world.stored.get(bare(ttf)).equals(ttf));
  assert.deepEqual(b.read, [`theme-fonts/${bare(ttf)}.ttf`]);
  assert.equal(world.stored.has(bare(absent)), false);

  // A font file changed after the backup was written is refused, as artwork is.
  const tampered = fontsBackup([ttf, "ttf", "font/ttf"]);
  const changed = Buffer.from(ttf);
  changed[changed.length - 1] ^= 1;
  tampered.files.set(`theme-fonts/${bare(ttf)}.ttf`, changed);
  const untouched = fontStore();
  await assert.rejects(
    store(tampered, untouched, [bare(ttf)]),
    refused("backup-integrity-failed"),
  );
  assert.deepEqual(untouched.puts, []);
  // Bytes that are no font fail the upload's own check.
  const notFont = Buffer.from("not a font at all, only text");
  await assert.rejects(
    store(fontsBackup([notFont, "ttf", "font/ttf"]), fontStore(), [
      bare(notFont),
    ]),
    refused("invalid-upload"),
  );
  // A store that keeps the file under another hash refuses the restore.
  await assert.rejects(
    store(
      fontsBackup([ttf, "ttf", "font/ttf"]),
      fontStore([], { wrongHash: true }),
      [bare(ttf)],
    ),
    refused("backup-integrity-failed"),
  );
});

test("a font the restore stores with the theme is not reported unknown", async () => {
  const ttf = ttfFont("restore");
  const tx = fontStore().tx;
  const text = fontTheme(bare(ttf));
  const warned = await themeFontDiagnostics(tx, { tenantId: id(90), text });
  assert.deepEqual(
    warned.map((d) => d.code),
    ["font-unknown"],
  );
  assert.deepEqual(
    await themeFontDiagnostics(tx, {
      tenantId: id(90),
      text,
      available: [bare(ttf)],
    }),
    [],
  );
});

test("the report says what comes back with a document and which parts were empty or are unknown", () => {
  const report = {
    mode: "preview",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    fallbackFolderId: null,
    scope: { notRestored: ["publications"] },
    backupEmpty: ["comments", "theme artwork"],
    backupUnknown: ["theme fonts"],
    summary: { create: 1 },
    items: [
      {
        path: "team/Report.md",
        sourceDocumentId: DOC,
        kind: "doc",
        action: "create",
        title: "Report",
        details: { pictures: 2, blocks: 1, picturesMissing: 1 },
      },
    ],
  };
  const text = formatRestoreReport(report);
  assert.match(text, /2 pictures.*1 blocks.*1 pictures missing/);
  assert.match(
    text,
    /This backup holds no comments, no theme artwork: there were none when it was made\./,
  );
  assert.match(
    text,
    /Unknown whether there were theme fonts: an older release made this backup and did not record them\./,
  );
  const neither = formatRestoreReport({
    ...report,
    backupEmpty: [],
    backupUnknown: [],
  });
  assert.doesNotMatch(neither, /This backup holds no|Unknown whether/);
});

// DG-572 C7a: the catalog icons an administrator added.
const LOGO = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
  BADGE = Buffer.from("\x89PNG badge");
const icon = (name, bytes, contentType = "image/svg+xml") => ({
  name,
  contentType,
  contentHash: sha(bytes),
  byteLength: bytes.length,
});
const iconsBackup = (images, stored = images) =>
  backup((put) => {
    const files = stored.map(([, bytes]) =>
      put(`content-details/catalog/images/${sha(bytes).slice(7)}`, bytes, {
        source: "catalog-image",
      }),
    );
    return {
      contentDetails: {
        files: [
          put(
            "content-details/catalog/images.json",
            json({
              format: "atlas-backup-catalog-images",
              formatVersion: 1,
              images: images.map(([name, bytes, type]) =>
                icon(name, bytes, type),
              ),
            }),
            { kind: "catalog-images", id: null },
          ),
        ],
        storedFiles: files,
      },
    };
  });

test("catalog icons: read by name with the file that holds their bytes, checked again", async () => {
  const b = iconsBackup([
    ["badge", BADGE, "image/png"],
    ["logo", LOGO],
  ]);
  const read = await readRestoreDetails(b.details, []);
  assert.deepEqual(
    read.catalogImages.map((i) => [i.name, i.contentType, i.file.path]),
    [
      ["badge", "image/png", `content-details/catalog/images/${bare(BADGE)}`],
      ["logo", "image/svg+xml", `content-details/catalog/images/${bare(LOGO)}`],
    ],
  );
  assert.deepEqual(await read.read(read.catalogImages[1].file), LOGO);
  // A backup without icons has none to restore.
  assert.deepEqual(
    (await readRestoreDetails({ sections: {}, read: async () => null }, []))
      .catalogImages,
    [],
  );
  // A record that names an icon the catalog would not take, or no stored file, is broken.
  for (const images of [
    [["Logo", LOGO]],
    [["logo", LOGO, "image/gif"]],
    [
      ["logo", LOGO],
      ["logo", LOGO],
    ],
  ])
    await assert.rejects(
      readRestoreDetails(iconsBackup(images).details, []),
      refused("backup-manifest-invalid"),
    );
  await assert.rejects(
    readRestoreDetails(iconsBackup([["logo", LOGO]], []).details, []),
    refused("backup-manifest-invalid"),
  );
  // Bytes that do not match the record are refused when read.
  const changed = iconsBackup([["logo", LOGO]]);
  const held = await readRestoreDetails(changed.details, []);
  changed.files.set(held.catalogImages[0].file.path, BADGE);
  await assert.rejects(
    held.read(held.catalogImages[0].file),
    refused("backup-integrity-failed"),
  );
});

test("catalog icons: a missing one comes back, the same one is here, a different one is refused", () => {
  const images = [icon("badge", BADGE), icon("logo", LOGO), icon("mark", LOGO)];
  const planned = planCatalogImages({
    images,
    here: new Map([
      ["logo", bare(LOGO)],
      ["mark", bare(BADGE)],
    ]),
  });
  assert.deepEqual(
    planned.restore.map((i) => i.name),
    ["badge"],
  );
  assert.equal(planned.alreadyHere, 1);
  assert.deepEqual(planned.refused, ["mark"]);
});

test("the report says which catalog icons come back and names the refused ones", () => {
  const report = {
    mode: "preview",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    fallbackFolderId: null,
    scope: { notRestored: [] },
    backupEmpty: [],
    backupUnknown: [],
    summary: {},
    items: [],
    catalogImages: { restore: 2, alreadyHere: 1, refused: ["mark"] },
  };
  assert.match(
    formatRestoreReport(report),
    /Catalog icons: 2 will come back; 1 are here already; 1 refused, because an icon of that name here is different: mark\./,
  );
  assert.match(
    formatRestoreReport({
      ...report,
      mode: "apply",
      results: {},
      catalogImages: {
        restored: 2,
        alreadyHere: 0,
        refused: [],
        failed: false,
      },
    }),
    /Catalog icons: 2 came back\./,
  );
  assert.match(
    formatRestoreReport({
      ...report,
      mode: "apply",
      results: {},
      catalogImages: { failed: true, code: "not-found" },
    }),
    /Catalog icons: not restored \(not-found\); a rerun tries them again\./,
  );
  assert.doesNotMatch(
    formatRestoreReport({ ...report, catalogImages: undefined }),
    /Catalog icons/,
  );
});

// DG-572 C7b: the catalog's change history.
const BEFORE = Buffer.from("vendor: before\n"),
  AFTER = Buffer.from("vendor: after\n");
const PERSON = "11111111-1111-4111-8111-111111111111",
  STRANGER = "22222222-2222-4222-8222-222222222222",
  OPERATOR = "33333333-3333-4333-8333-333333333333";
const changeId = (n) =>
  `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
const textRef = (bytes) => ({
  contentHash: sha(bytes),
  byteLength: bytes.length,
});
const change = (n, version, more = {}) => ({
  id: changeId(n),
  version,
  action: "write",
  role: "vendor",
  vendor: "acme",
  actorId: PERSON,
  createdAt: "2026-11-01T10:00:00.000Z",
  oldRevision: bare(BEFORE),
  newRevision: bare(AFTER),
  oldText: textRef(BEFORE),
  newText: textRef(AFTER),
  ...more,
});
const historyBackup = (changes, stored = [BEFORE, AFTER]) =>
  backup((put) => {
    const files = stored.map((bytes) =>
      put(`content-details/catalog/texts/${bare(bytes)}.yaml`, bytes, {
        source: "catalog-text-after",
      }),
    );
    return {
      contentDetails: {
        files: [
          put(
            "content-details/catalog/history.json",
            json({
              format: "atlas-backup-catalog-history",
              formatVersion: 1,
              changes,
            }),
            { kind: "catalog-history", id: null },
          ),
        ],
        storedFiles: files,
      },
    };
  });

test("catalog history: read change by change, each text the stored file of its revision", async () => {
  const seed = change(1, 1, {
    action: "seed",
    actorId: null,
    oldRevision: null,
    oldText: null,
  });
  const image = change(3, 3, {
    action: "image",
    role: "image",
    vendor: "logo",
    oldRevision: null,
    newRevision: bare(LOGO),
    oldText: null,
    newText: null,
  });
  const removal = change(4, 4, {
    action: "remove",
    newRevision: null,
    newText: null,
  });
  const b = historyBackup([seed, change(2, 2), image, removal]);
  const read = await readRestoreDetails(b.details, []);
  assert.deepEqual(
    read.catalogHistory.map((c) => [
      c.version,
      c.action,
      c.oldText?.path ?? null,
      c.newText?.path ?? null,
    ]),
    [
      [1, "seed", null, `content-details/catalog/texts/${bare(AFTER)}.yaml`],
      [
        2,
        "write",
        `content-details/catalog/texts/${bare(BEFORE)}.yaml`,
        `content-details/catalog/texts/${bare(AFTER)}.yaml`,
      ],
      [3, "image", null, null],
      [4, "remove", `content-details/catalog/texts/${bare(BEFORE)}.yaml`, null],
    ],
  );
  assert.deepEqual(await read.read(read.catalogHistory[1].oldText), BEFORE);
  // A backup without the history has none to restore.
  assert.deepEqual(
    (await readRestoreDetails({ sections: {}, read: async () => null }, []))
      .catalogHistory,
    [],
  );
  // A change the catalog would not take, or a text that is not its revision's, is broken.
  for (const changes of [
    [change(2, 0)],
    [change(2, 2, { action: "rename" })],
    [change(2, 2, { role: "theme" })],
    [change(2, 2, { newRevision: null, newText: null })],
    [removal, { ...removal, version: 5 }],
    [change(2, 2, { oldText: textRef(AFTER) })],
    [change(2, 2, { oldRevision: null })],
  ])
    await assert.rejects(
      readRestoreDetails(historyBackup(changes).details, []),
      refused("backup-manifest-invalid"),
    );
  await assert.rejects(
    readRestoreDetails(historyBackup([change(2, 2)], [AFTER]).details, []),
    refused("backup-manifest-invalid"),
  );
});

test("catalog history: a version used here for another change is refused, never renumbered", () => {
  const keyOf = ({ action, role, vendor, oldRevision, newRevision }) => ({
    action,
    role,
    vendor,
    oldRevision,
    newRevision,
  });
  const changes = [
    change(1, 1, { action: "seed", actorId: null }),
    change(2, 2),
    change(3, 2, { vendor: "other" }),
    change(4, 3),
    change(5, 4, { actorId: STRANGER }),
    change(6, 5, { actorId: null }),
    change(7, 6),
  ];
  const planned = planCatalogHistory({
    changes,
    here: {
      // Change 7 is here under its own id; version 1 holds the same seed under another id;
      // version 2 holds change 2 but nothing like change 3; version 3 holds another change.
      ids: new Set([changeId(7)]),
      versions: new Map([
        [1, [keyOf(changes[0])]],
        [2, [keyOf(changes[1])]],
        [3, [keyOf({ ...changes[3], vendor: "other" })]],
        [6, [keyOf(changes[6])]],
      ]),
    },
    people: new Set([PERSON]),
    operatorId: OPERATOR,
  });
  assert.equal(planned.alreadyHere, 3);
  assert.deepEqual(planned.refused, [2, 3]);
  assert.deepEqual(
    planned.restore.map((c) => [c.id, c.version, c.actorId]),
    [
      [changeId(5), 4, OPERATOR],
      [changeId(6), 5, OPERATOR],
    ],
  );
  assert.equal(planned.actorsReplaced, 2);
  assert.equal(planned.raiseTo, 5);
  // A seed or an upgrade keeps nobody as its actor.
  const seeded = planCatalogHistory({
    changes: [change(8, 9, { action: "upgrade", actorId: null })],
    here: { ids: new Set(), versions: new Map() },
    people: new Set(),
    operatorId: OPERATOR,
  });
  assert.equal(seeded.restore[0].actorId, null);
  assert.equal(seeded.actorsReplaced, 0);
  assert.equal(seeded.raiseTo, 9);
});

test("the report says which catalog changes come back and names the refused versions", () => {
  const report = {
    mode: "preview",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    fallbackFolderId: null,
    scope: { notRestored: [] },
    backupEmpty: [],
    backupUnknown: [],
    summary: {},
    items: [],
    catalogHistory: {
      restore: 4,
      alreadyHere: 2,
      refused: [3, 7],
      actorsReplaced: 1,
    },
  };
  assert.match(
    formatRestoreReport(report),
    /Catalog history: 4 changes will come back; 2 are here already; 1 by a person this server does not know, recorded as by you; refused, because this server used the version for another change: 3, 7\. The catalog's sources stay as they are\./,
  );
  assert.match(
    formatRestoreReport({
      ...report,
      mode: "apply",
      results: {},
      catalogHistory: {
        restored: 4,
        alreadyHere: 0,
        refused: [],
        actorsReplaced: 0,
        failed: false,
      },
    }),
    /Catalog history: 4 changes came back\. The catalog's sources/,
  );
  assert.match(
    formatRestoreReport({
      ...report,
      mode: "apply",
      results: {},
      catalogHistory: { failed: true, code: "not-found" },
    }),
    /Catalog history: not restored \(not-found\); a rerun tries it again\./,
  );
  assert.doesNotMatch(
    formatRestoreReport({ ...report, catalogHistory: undefined }),
    /Catalog history/,
  );
});
