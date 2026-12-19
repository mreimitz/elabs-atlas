import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { fileMissingPictures, sourcePictureIds } from "./asset-services.mjs";
import { validateImageUpload } from "./asset-validation.mjs";
import { blockIdsOf } from "./block-pins.mjs";
import {
  BLOCK_KINDS,
  BLOCK_LIMITS,
  blockImageIds,
  blockViewTarget,
  isBlockTitle,
} from "./block-kinds.mjs";
import { newObjectKey } from "./byte-store.mjs";
import { suffixedBlockTitle } from "./repositories/document-blocks.mjs";
import { normalizeTagList } from "./tag-text.mjs";
import {
  checkThemeArtwork,
  themeArtworkHashes,
} from "./theme-artwork-services.mjs";
import { checkThemeFont, themeFontHashes } from "./theme-font-services.mjs";

/**
 * DG-572 part C2: what belongs to a restored document beside its text: its
 * pictures, blocks, tags, comments, Media, the file it was imported from, and
 * the artwork and font files a theme names. `restore-services.mjs` decides where a document
 * goes and who reads it; this module reads the backup's parts about it, plans
 * what comes back and writes it inside that document's own transaction.
 *
 * - A document the restore creates gets everything. A live document that gets
 *   a new version keeps its own tags, comments and Media, and gets only what
 *   the version shows: its pictures and its blocks.
 * - A document that keeps its id keeps the ids of its comments and pictures.
 *   One that gets a new id, because the original is still in the Trash, gets
 *   new ids for what only one document can hold.
 * - Nobody is ever named in another person's place: a comment whose author
 *   this server does not know is left out and counted.
 * - A backup without a part (an older one, or one with nothing of that kind)
 *   restores without it; the report says what each document then lacks.
 *   The manifest lists the parts its writer knew (C6c): a part it lists but
 *   does not hold was empty; one it does not list, or any part of a backup
 *   written before the list, is unknown.
 *
 * The caller reads the files (`details.read`, one at a time); every file is
 * checked here against the manifest's length and hash again.
 */

/** The manifest's sections read here, by the name the report gives each. */
export const RESTORE_DETAIL_PARTS = Object.freeze({
  documentImages: "pictures",
  blocks: "blocks",
  tags: "tags",
  comments: "comments",
  contentDetails: "Media and imported files",
  themeArtwork: "theme artwork",
  themeFonts: "theme fonts",
  reviewHistory: "publications and proposals",
});
/** The record files one run reads into memory; pictures are read one at a time. */
export const RESTORE_DETAIL_MAX_BYTES = 256 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const invalid = () => {
  throw new StoreError("backup-manifest-invalid");
};
const object = (value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value
    : invalid();
const list = (value) => (Array.isArray(value) ? value : invalid());
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : invalid();
const uuidOrNull = (value) => (value === null ? null : uuid(value));
const text = (value) => (typeof value === "string" ? value : invalid());
const textOrNull = (value) => (value === null ? null : text(value));
const time = (value) =>
  typeof value === "string" && Number.isFinite(Date.parse(value))
    ? value
    : invalid();
const timeOrNull = (value) => (value === null ? null : time(value));
const file = (value) => {
  const f = object(value);
  if (
    typeof f.path !== "string" ||
    !SHA256.test(f.contentHash ?? "") ||
    !Number.isSafeInteger(f.byteLength) ||
    f.byteLength < 0
  )
    invalid();
  return f;
};
const group = (values, keyOf) => {
  const out = new Map();
  for (const value of values) {
    const key = keyOf(value);
    if (out.has(key)) out.get(key).push(value);
    else out.set(key, [value]);
  }
  return out;
};

/** A document's record file: JSON of `format`, version 1, for `documentId`. */
function record(bytes, format, documentId) {
  let value;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    invalid();
  }
  if (object(value).format !== format || value.formatVersion !== 1) invalid();
  if (documentId !== undefined && value.documentId !== documentId) invalid();
  return value;
}

function blocksOf(value) {
  return list(value.blocks).map((b) => {
    object(b);
    if (!BLOCK_KINDS.includes(b.kind) || !isBlockTitle(b.title)) invalid();
    const definitions = new Map(
      list(b.revisions).map((r) => {
        if (!text(object(r).definitionYaml).length) invalid();
        return [uuid(r.revisionId), r.definitionYaml];
      }),
    );
    const shown = uuidOrNull(b.pinnedRevisionId),
      head = uuidOrNull(b.headRevisionId);
    const deleted = b.deleted === true;
    // The version the document shows, and the block's own latest one where it is live.
    const pinned = shown === null ? null : (definitions.get(shown) ?? null),
      latest =
        deleted || head === null ? null : (definitions.get(head) ?? null);
    if ((pinned ?? latest) === null || (shown !== null && pinned === null))
      invalid();
    if (!deleted && latest === null) invalid();
    return {
      blockId: uuid(b.blockId),
      kind: b.kind,
      title: b.title,
      deleted,
      pinned,
      latest,
      // Under their own ids only where the document's history comes back with them.
      pinnedRevisionId: shown,
      headRevisionId: head,
      revisions: list(b.revisions).map((r) => ({
        revisionId: r.revisionId,
        number: r.number,
        contentHash: text(r.contentHash),
        definition: r.definitionYaml,
      })),
    };
  });
}

function threadsOf(value) {
  return list(value.threads).map((t) => {
    object(t);
    return {
      id: uuid(t.id),
      anchor: object(t.anchor),
      anchorLabel: text(t.anchorLabel),
      proposalId: uuidOrNull(t.proposalId),
      mode: text(t.mode),
      patch: t.patch === null ? null : object(t.patch),
      status: text(t.status),
      createdBy: uuid(t.createdBy),
      createdAt: time(t.createdAt),
      resolvedBy: uuidOrNull(t.resolvedBy),
      resolvedAt: timeOrNull(t.resolvedAt),
      resolvedNote: textOrNull(t.resolvedNote),
      orphaned: t.orphaned === true,
      entries: list(t.entries).map((e) => ({
        id: uuid(object(e).id),
        authorId: uuid(e.authorId),
        body: text(e.body),
        mentions: list(e.mentions).map(uuid),
        mentionGroups: list(e.mentionGroups).map(text),
        pictureId: uuidOrNull(e.pictureId),
        via: textOrNull(e.via),
        createdAt: time(e.createdAt),
        editedAt: timeOrNull(e.editedAt),
        deletedAt: timeOrNull(e.deletedAt),
      })),
      participants: list(t.participants).map((p) => ({
        subjectId: uuid(object(p).subjectId),
        lastReadAt: timeOrNull(p.lastReadAt),
        muted: p.muted === true,
      })),
    };
  });
}

/** A document's Media folders, each after the one it lies in. */
function parentsFirst(folders) {
  const out = [],
    done = new Set([null]);
  let left = folders;
  while (left.length) {
    const ready = left.filter((f) => done.has(f.parentId));
    if (!ready.length) invalid();
    for (const f of ready) done.add(f.folderId);
    out.push(...ready);
    left = left.filter((f) => !done.has(f.folderId));
  }
  return out;
}

/**
 * Reads what the backup holds about the documents of `locals` (each
 * `{sourceDocumentId, kind, text}`). `details` is `{known, sections, read}`:
 * the parts the manifest says its writer knew (null or absent before C6c),
 * the manifest's sections by name, and the caller's reader of one listed file.
 * Returns `{empty, unknown, of, artwork, fonts, designDefaults, catalogImages, catalogHistory,
 * read, section, readRecord}`:
 * the parts the backup does not have, split into those its writer knew (there
 * were none) and those it cannot speak for, each document's parts, the theme artwork and the
 * theme fonts by bare hash, the tenant's design default choices, the catalog's icons and its
 * change history, a reader that checks length and hash, and for restore-history.mjs the same
 * access to a section and to one record file. Pictures are only listed, never
 * read here.
 */
export async function readRestoreDetails(details, locals) {
  const sections = details?.sections ?? {};
  const known =
    details?.known === undefined || details.known === null
      ? null
      : new Set(list(details.known).map(text));
  const section = (name) =>
    sections[name] === undefined || sections[name] === null
      ? null
      : object(sections[name]);
  const read = async (f) => {
    const bytes = await details.read(f);
    if (
      !(bytes instanceof Uint8Array) ||
      bytes.length !== f.byteLength ||
      `sha256:${createHash("sha256").update(bytes).digest("hex")}` !==
        f.contentHash
    )
      throw new StoreError("backup-integrity-failed");
    return Buffer.from(bytes);
  };
  let budget = RESTORE_DETAIL_MAX_BYTES;
  const readRecord = async (f, format, documentId) => {
    budget -= f.byteLength;
    if (budget < 0) throw new StoreError("capacity-exceeded");
    return record(await read(f), format, documentId);
  };
  const perDocument = (name, files) =>
    new Map(files.map((f) => [uuid(f.documentId), file(f)]));

  const images = section("documentImages"),
    blocks = section("blocks"),
    tags = section("tags"),
    comments = section("comments"),
    content = section("contentDetails"),
    art = section("themeArtwork"),
    typefaces = section("themeFonts");
  const imagesOf = group(list(images?.files ?? []).map(file), (f) =>
      uuid(f.documentId),
    ),
    blockFiles = perDocument("blocks", list(blocks?.files ?? [])),
    commentFiles = perDocument("comments", list(comments?.files ?? [])),
    commentPictures = new Map(
      list(comments?.pictures ?? []).map((f) => [uuid(file(f).pictureId), f]),
    ),
    contentFiles = perDocument(
      "contentDetails",
      list(content?.files ?? [])
        .filter((f) => object(f).kind === "document")
        .map((f) => ({ ...f, documentId: f.id })),
    ),
    stored = new Map(
      list(content?.storedFiles ?? []).map((f) => [file(f).contentHash, f]),
    ),
    defaultsFile = list(content?.files ?? []).find(
      (f) => object(f).kind === "design-defaults",
    ),
    iconsFile = list(content?.files ?? []).find(
      (f) => object(f).kind === "catalog-images",
    ),
    catalogHistoryFile = list(content?.files ?? []).find(
      (f) => object(f).kind === "catalog-history",
    ),
    tagFile = list(tags?.files ?? [])[0],
    labels = tagFile
      ? object((await readRecord(file(tagFile), "atlas-backup-tags")).documents)
      : {};
  const storedFile = (v) => {
    const found = stored.get(v.contentHash);
    if (!found) invalid();
    return {
      path: found.path,
      contentHash: found.contentHash,
      byteLength: found.byteLength,
      contentType: text(v.contentType),
    };
  };

  const of = new Map();
  for (const { sourceDocumentId: id, kind, text: source } of locals) {
    // Every picture the backup holds for this document, by the id its text names.
    const pictures = new Map(),
      linked = [];
    for (const f of imagesOf.get(id) ?? []) {
      pictures.set(uuid(f.assetId), {
        path: f.path,
        contentHash: f.contentHash,
        byteLength: f.byteLength,
        contentType: text(f.contentType),
      });
      linked.push(f.assetId);
    }
    const d = {
      pictures,
      linked,
      blocks: blockFiles.has(id)
        ? blocksOf(
            await readRecord(blockFiles.get(id), "atlas-backup-blocks", id),
          )
        : [],
      tags: Object.hasOwn(labels, id) ? tagsOf(labels[id]) : [],
      threads: commentFiles.has(id)
        ? threadsOf(
            await readRecord(commentFiles.get(id), "atlas-backup-comments", id),
          )
        : [],
      mediaFolders: [],
      mediaItems: [],
      importedFrom: null,
      // What the document is to others; an older backup does not say.
      copiedFrom: null,
      publishedAs: null,
      memberOfPackage: null,
      packageDraftMembers: [],
      // DG-557's records: what the conversion of older charts wrote. An older backup does not say.
      headConversion: null,
      convertedFrom: null,
    };
    if (contentFiles.has(id)) {
      const c = await readRecord(
        contentFiles.get(id),
        "atlas-backup-document-details",
        id,
      );
      d.mediaFolders = parentsFirst(
        list(c.mediaFolders).map((f) => ({
          folderId: uuid(object(f).folderId),
          parentId: uuidOrNull(f.parentId),
          name: text(f.name),
        })),
      );
      d.mediaItems = list(c.mediaItems).map((i) => {
        const assetId = uuid(object(i).assetId);
        if (!pictures.has(assetId)) pictures.set(assetId, storedFile(i));
        return {
          assetId,
          folderId: uuidOrNull(i.folderId),
          name: text(i.name),
        };
      });
      if (c.importedFrom !== null)
        d.importedFrom = {
          fileName: text(object(c.importedFrom).fileName),
          mediaType: text(c.importedFrom.mediaType),
          assetId: uuid(c.importedFrom.assetId),
          file: storedFile(c.importedFrom),
        };
      if (c.copiedFrom)
        d.copiedFrom = {
          documentId: uuid(object(c.copiedFrom).documentId),
          publicationId: uuid(c.copiedFrom.publicationId),
          revisionId: uuid(c.copiedFrom.revisionId),
        };
      if (c.publishedAs) d.publishedAs = uuid(c.publishedAs);
      if (c.memberOfPackage)
        d.memberOfPackage = {
          packageDocumentId: uuid(object(c.memberOfPackage).packageDocumentId),
          kind: text(c.memberOfPackage.kind),
          name: text(c.memberOfPackage.name),
          joinedAt: time(c.memberOfPackage.joinedAt),
        };
      d.packageDraftMembers = list(c.packageDraftMembers ?? []).map((m) => ({
        documentId: uuid(object(m).documentId),
        draftDocumentId: uuid(m.draftDocumentId),
        createdAt: time(m.createdAt),
      }));
      if (c.headConversion)
        d.headConversion = {
          authoredRevisionId: uuidOrNull(
            object(c.headConversion).authoredRevisionId,
          ),
        };
      if (c.convertedFrom) d.convertedFrom = convertedFromOf(c.convertedFrom);
    }
    // What the text shows: the blocks it names, each at the version the document showed.
    const named = new Set(kind === "doc" ? blockIdsOf(source) : []);
    d.shown = d.blocks.filter((b) => b.pinned !== null && named.has(b.blockId));
    d.blocksMissing = [...named].filter(
      (blockId) => !d.shown.some((b) => b.blockId === blockId),
    );
    d.blockTargets = d.shown.flatMap((b) => {
      const target = blockViewTarget(b.kind, b.pinned);
      return target ? [{ blockId: b.blockId, documentId: target }] : [];
    });
    d.namedPictures = [
      ...new Set([
        ...sourcePictureIds(kind, source),
        ...d.shown.flatMap((b) => blockImageIds(b.kind, b.pinned)),
      ]),
    ];
    d.artwork = kind === "theme" ? themeArtworkHashes(source) : [];
    d.fonts = kind === "theme" ? themeFontHashes(source) : [];
    of.set(id, d);
  }
  return {
    empty: Object.keys(RESTORE_DETAIL_PARTS).filter(
      (name) => section(name) === null && known?.has(name) === true,
    ),
    unknown: Object.keys(RESTORE_DETAIL_PARTS).filter(
      (name) => section(name) === null && known?.has(name) !== true,
    ),
    of,
    artwork: new Map(
      list(art?.files ?? []).map((f) => [
        file(f).contentHash.slice("sha256:".length),
        f,
      ]),
    ),
    fonts: new Map(
      list(typefaces?.files ?? []).map((f) => [
        file(f).contentHash.slice("sha256:".length),
        f,
      ]),
    ),
    commentPictures: new Map(
      [...commentPictures].map(([id, f]) => [
        id,
        {
          path: f.path,
          contentHash: f.contentHash,
          byteLength: f.byteLength,
          contentType: text(f.contentType),
        },
      ]),
    ),
    // DG-572 C6a: the tenant's design default choices, oldest first.
    designDefaults: defaultsFile
      ? designDefaultsOf(
          await readRecord(file(defaultsFile), "atlas-backup-design-defaults"),
        )
      : [],
    // DG-572 C7a: the icons an administrator added to the catalog, by name.
    catalogImages: iconsFile
      ? catalogImagesOf(
          await readRecord(file(iconsFile), "atlas-backup-catalog-images"),
        ).map((image) => ({ ...image, file: storedFile(image) }))
      : [],
    // DG-572 C7b: the catalog's change history, oldest version first, each text a stored file.
    catalogHistory: catalogHistoryFile
      ? catalogHistoryOf(
          await readRecord(
            file(catalogHistoryFile),
            "atlas-backup-catalog-history",
          ),
          (hash) => {
            const found = stored.get(hash);
            if (!found) invalid();
            return file(found);
          },
        )
      : [],
    read,
    section,
    readRecord: (f, format) => readRecord(file(f), format),
  };
}

const DEFAULT_KINDS = ["theme", "story-template", "document-design"];
/** Where a converted chart was written before (DG-557), as the backup recorded it. */
function convertedFromOf(value) {
  const v = object(value);
  const name = textOrNull(v.sourceName),
    title = textOrNull(v.sourceTitle);
  if (
    typeof v.changedFromPublication !== "boolean" ||
    !Number.isSafeInteger(v.occurrence) ||
    v.occurrence < 0 ||
    !SHA256.test(text(v.sourceHash))
  )
    invalid();
  return {
    documentId: uuid(v.documentId),
    sourceRevisionId: uuid(v.sourceRevisionId),
    chartRevisionId: uuid(v.chartRevisionId),
    blockId: uuidOrNull(v.blockId),
    sourceName: name,
    sourceTitle: title,
    sourceHash: v.sourceHash,
    occurrence: v.occurrence,
    changedFromPublication: v.changedFromPublication,
    createdAt: time(v.createdAt),
  };
}

function designDefaultsOf(value) {
  return list(value.choices).map((c) => {
    object(c);
    if (!DEFAULT_KINDS.includes(c.kind)) invalid();
    return {
      id: uuid(c.id),
      kind: c.kind,
      documentId: uuidOrNull(c.documentId),
      actorId: uuidOrNull(c.actorId),
      createdAt: time(c.createdAt),
    };
  });
}
// What the catalog takes as an icon (migration 012).
const ICON_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ICON_TYPES = ["image/svg+xml", "image/png"];
const ICON_MAX_BYTES = 512 * 1024;
function catalogImagesOf(value) {
  const names = new Set();
  return list(value.images).map((i) => {
    object(i);
    if (
      typeof i.name !== "string" ||
      !ICON_NAME.test(i.name) ||
      names.has(i.name) ||
      !ICON_TYPES.includes(i.contentType) ||
      !SHA256.test(text(i.contentHash)) ||
      !Number.isSafeInteger(i.byteLength) ||
      i.byteLength < 1 ||
      i.byteLength > ICON_MAX_BYTES
    )
      invalid();
    names.add(i.name);
    return {
      name: i.name,
      contentType: i.contentType,
      contentHash: i.contentHash,
      byteLength: i.byteLength,
    };
  });
}

/**
 * DG-572 C7a: which of the backup's catalog icons come back, from `here` (name to the bare
 * hash of the icon this server holds under it). An icon this server lacks comes back; one it
 * holds with the same bytes is already here; one it holds with other bytes is refused, by
 * name: an icon is never replaced or renamed.
 */
export function planCatalogImages({ images, here }) {
  const restore = [],
    refused = [];
  let alreadyHere = 0;
  for (const image of images) {
    const found = here.get(image.name);
    if (found === undefined) restore.push(image);
    else if (`sha256:${found}` === image.contentHash) alreadyHere++;
    else refused.push(image.name);
  }
  return { restore, alreadyHere, refused };
}

// What the catalog's history takes (migrations 012, 014 and 022).
const HEX64 = /^[a-f0-9]{64}$/;
const CHANGE_ACTIONS = ["seed", "write", "image", "upgrade", "remove"];
const CHANGE_ROLES = ["vendor", "parts", "hierarchy", "image"];
const CHANGE_TEXT_MAX_BYTES = 4000000;
const revisionOrNull = (value) =>
  value === null ? null : HEX64.test(text(value)) ? value : invalid();
/**
 * DG-572 C7b: the changes of the backup's catalog history. A text before or after is the
 * stored file `storedOf` finds by hash, whose hash is the revision the change names.
 */
function catalogHistoryOf(value, storedOf) {
  const ids = new Set();
  return list(value.changes).map((ch) => {
    object(ch);
    const oldRevision = revisionOrNull(ch.oldRevision),
      newRevision = revisionOrNull(ch.newRevision);
    if (
      ids.has(uuid(ch.id)) ||
      !Number.isSafeInteger(ch.version) ||
      ch.version < 1 ||
      !CHANGE_ACTIONS.includes(ch.action) ||
      !CHANGE_ROLES.includes(ch.role) ||
      (ch.action === "remove") !== (newRevision === null)
    )
      invalid();
    ids.add(ch.id);
    const textOf = (v, revision) => {
      if (v === null) return null;
      const t = object(v);
      if (
        revision === null ||
        t.contentHash !== `sha256:${revision}` ||
        !Number.isSafeInteger(t.byteLength) ||
        t.byteLength > CHANGE_TEXT_MAX_BYTES
      )
        invalid();
      const found = storedOf(t.contentHash);
      if (found.byteLength !== t.byteLength) invalid();
      return {
        path: found.path,
        contentHash: found.contentHash,
        byteLength: found.byteLength,
      };
    };
    return {
      id: ch.id,
      version: ch.version,
      action: ch.action,
      role: ch.role,
      vendor: text(ch.vendor),
      actorId: uuidOrNull(ch.actorId),
      createdAt: time(ch.createdAt),
      oldRevision,
      newRevision,
      oldText: textOf(ch.oldText, oldRevision),
      newText: textOf(ch.newText, newRevision),
    };
  });
}

// The actions the server records with nobody as the actor (migration 014).
const UNATTRIBUTED = new Set(["seed", "upgrade"]);
const changeKey = (c) =>
  [c.action, c.role, c.vendor, c.oldRevision ?? "", c.newRevision ?? ""].join(
    "\n",
  );
/**
 * DG-572 C7b: which of the backup's catalog changes come back, from `here`: `ids`, the ids of
 * the changes this server holds, and `versions`, each catalog version it holds to the changes
 * it recorded under it (`{action, role, vendor, oldRevision, newRevision}`). A change this
 * server holds, by id or as the same change under the same version, is already here. A change
 * whose version this server used for anything else is refused, by version: a change is never
 * overwritten or renumbered. Every other change comes back under its own id, version and time,
 * by its person, or the operator in place of one this server does not know; a seed or an
 * upgrade has nobody. `raiseTo` is the highest version that comes back, which the catalog's
 * version must reach.
 */
export function planCatalogHistory({ changes, here, people, operatorId }) {
  const restore = [],
    refused = new Set();
  let alreadyHere = 0,
    actorsReplaced = 0,
    raiseTo = 0;
  for (const change of changes) {
    const held = here.versions.get(change.version);
    if (here.ids.has(change.id)) alreadyHere++;
    else if (held?.some((h) => changeKey(h) === changeKey(change)))
      alreadyHere++;
    else if (held !== undefined) refused.add(change.version);
    else {
      let actorId = null;
      if (!UNATTRIBUTED.has(change.action)) {
        actorId =
          change.actorId !== null && people.has(change.actorId)
            ? change.actorId
            : operatorId;
        if (actorId !== change.actorId) actorsReplaced++;
      }
      restore.push({ ...change, actorId });
      raiseTo = Math.max(raiseTo, change.version);
    }
  }
  return {
    restore,
    alreadyHere,
    refused: [...refused].sort((a, b) => a - b),
    actorsReplaced,
    raiseTo,
  };
}

function tagsOf(labels) {
  try {
    return normalizeTagList(labels);
  } catch {
    return invalid();
  }
}

/**
 * What the database already holds about the pictures of `pairs` (each
 * `{local, details}`): the stored objects with the ids the backup names, and
 * the pictures the backed-up version itself links where that version is still
 * stored (a document in the Trash, or a live one).
 */
export async function storedDetails(tx, pairs) {
  const assetIds = new Set(),
    revisions = [];
  for (const { local, details: d } of pairs) {
    for (const id of d.pictures.keys()) assetIds.add(id);
    revisions.push({
      documentId: local.sourceDocumentId,
      revisionId: local.sourceRevisionId,
    });
  }
  return {
    assets: await tx.restores.assetObjects([...assetIds]),
    links: await tx.restores.revisionPictures(revisions),
  };
}

/** The people the comments of `d` name; which of them this server knows decides what returns. */
export const peopleOfDetails = (d) => [
  ...new Set(
    d.threads.flatMap((t) => [
      t.createdBy,
      ...(t.resolvedBy ? [t.resolvedBy] : []),
      ...t.entries.flatMap((e) => [e.authorId, ...e.mentions]),
      ...t.participants.map((p) => p.subjectId),
    ]),
  ),
];

/**
 * What comes back with one document, from the backup's parts `d`, what is
 * stored (`storedDetails`) and the people this server knows. Pure. `create`
 * is whether the document itself is created; `ownVersion` whether the new
 * version of a live one is taken from that document's own backed-up version,
 * which still carries its blocks. `summary` (counts, only those that are not
 * zero; null when there is nothing to say) goes into the report and the plan
 * digest. `proposals` are the ids of the proposals for this document that are
 * there once its history is written (DG-572 C3c): a thread made while
 * reviewing a proposal comes back only with it, else it is left out and counted.
 */
export function planRestoreDetails({
  local,
  details: d,
  commentPictures,
  stored,
  known,
  create,
  ownVersion,
  proposals = new Set(),
}) {
  // A picture is usable when it is stored with the backed-up bytes, or the backup has them. An
  // id that stands for other bytes here is never linked: its readers would see another picture.
  const usable = (id) => {
    const held = stored.assets.get(id),
      backed = d.pictures.get(id);
    if (!backed) return false;
    return !held || (held.validated && held.contentHash === backed.contentHash);
  };
  const linkedNow =
    stored.links.get(`${local.sourceDocumentId}/${local.sourceRevisionId}`) ??
    [];
  const image = local.kind === "image";
  const pictures = image
    ? []
    : [...new Set([...linkedNow, ...d.linked.filter(usable)])];
  const blocks = create ? d.blocks : ownVersion ? [] : d.shown;
  const plan = {
    pictures,
    blocks,
    blockTargets: d.blockTargets,
    mediaFolders: create ? d.mediaFolders : [],
    mediaItems: create ? d.mediaItems.filter((i) => usable(i.assetId)) : [],
    tags: create ? d.tags : [],
    importedFrom: create ? d.importedFrom : null,
    threads: [],
  };
  let comments = 0,
    left = 0,
    picturesLeft = 0;
  if (create)
    for (const t of d.threads) {
      const entries =
        t.proposalId === null || proposals.has(t.proposalId)
          ? t.entries.filter((e) => known.has(e.authorId))
          : [];
      if (!known.has(t.createdBy) || !entries.length) {
        left += t.entries.length;
        continue;
      }
      left += t.entries.length - entries.length;
      comments += entries.length;
      const resolved = t.status === "resolved" && known.has(t.resolvedBy);
      plan.threads.push({
        ...t,
        // Who settled it is part of the settlement: without that person it is open again.
        status: resolved ? "resolved" : "open",
        resolvedBy: resolved ? t.resolvedBy : null,
        resolvedAt: resolved ? t.resolvedAt : null,
        resolvedNote: resolved ? t.resolvedNote : null,
        participants: t.participants.filter((p) => known.has(p.subjectId)),
        entries: entries.map((e) => {
          const picture = e.pictureId
            ? (commentPictures.get(e.pictureId) ?? null)
            : null;
          if (e.pictureId && !picture) picturesLeft++;
          return {
            ...e,
            pictureId: picture ? e.pictureId : null,
            picture,
            mentions: e.mentions.filter((id) => known.has(id)),
          };
        }),
      });
    }
  const counts = {
    pictures: pictures.length,
    picturesMissing:
      d.namedPictures.filter((id) => !pictures.includes(id)).length +
      (create ? d.mediaItems.length - plan.mediaItems.length : 0) +
      picturesLeft,
    blocks: blocks.length,
    blocksMissing: ownVersion ? 0 : d.blocksMissing.length,
    tags: plan.tags.length,
    comments,
    commentsLeftOut: left,
    mediaPictures: plan.mediaItems.length,
    importedFile: plan.importedFrom ? 1 : 0,
  };
  const summary = Object.fromEntries(
    Object.entries(counts).filter(([, n]) => n > 0),
  );
  return { ...plan, summary: Object.keys(summary).length ? summary : null };
}

/** Stores `bytes` as a new validated object and returns its id. */
async function storeObject(tx, byteStore, { id, file: f, bytes }) {
  const objectKey = newObjectKey();
  await tx.assets.createValidated({
    id,
    objectKey,
    contentHash: f.contentHash,
    byteLength: f.byteLength,
    contentType: f.contentType,
  });
  await byteStore.put(tx, objectKey, bytes);
  return id;
}

/**
 * Makes the picture `f` stored under `id` and returns the id, or null when
 * the picture rules refuse it (then the document comes back without it, and
 * the result says so). An object already stored with these bytes is used as
 * it is; `alone` asks for one nothing else refers to.
 */
export async function storePicture(
  tx,
  { byteStore, read },
  { id, file: f, alone },
) {
  const held = (await tx.restores.assetObjects([id])).get(id);
  if (held && !alone) {
    if (!held.validated || held.contentHash !== f.contentHash)
      throw new StoreError("precondition-failed");
    return id;
  }
  if (held?.validated && !held.taken && held.contentHash === f.contentHash)
    return id;
  const bytes = await read(f);
  const checked = validateImageUpload({ bytes, declaredType: f.contentType });
  if (!checked.ok || checked.contentHash !== f.contentHash) return null;
  return storeObject(tx, byteStore, {
    id: held ? randomUUID() : id,
    file: f,
    bytes,
  });
}

/** The picture of an image asset, which names it by hash: the stored one, or the backup's. */
export async function storeImageAsset(tx, io, { contentHash, backed }) {
  const held = await tx.restores.imageObject(contentHash);
  if (held) return held.id;
  if (!backed) throw new StoreError("image-file-missing");
  const taken = (await tx.restores.assetObjects([backed.assetId])).size > 0;
  const id = await storePicture(tx, io, {
    id: taken ? randomUUID() : backed.assetId,
    file: backed.file,
    alone: false,
  });
  if (!id) throw new StoreError("image-file-missing");
  return id;
}

/** Stores the pictures a theme's text names and the tenant lacks, from the backup. */
export async function storeThemeArtwork(
  tx,
  { read },
  { tenantId, hashes, artwork, actorId, requestId },
) {
  const named = hashes.filter((hash) => artwork.has(hash));
  for (let at = 0; at < named.length; at += 256) {
    const part = named.slice(at, at + 256);
    const held = await tx.themeArtwork.known({ tenantId, hashes: part });
    for (const hash of part) {
      if (held.has(hash)) continue;
      const f = artwork.get(hash);
      const checked = checkThemeArtwork({
        contentType: f.contentType,
        bytes: await read(f),
      });
      const put = await tx.themeArtwork.put({
        tenantId,
        mediaType: checked.mediaType,
        bytes: checked.bytes,
        actorId,
        requestId,
      });
      if (put.hash !== hash) throw new StoreError("backup-integrity-failed");
    }
  }
}

/**
 * Stores the font files a theme's text names and the tenant lacks, from the
 * backup (DG-549). Each file is checked as an upload is, and must keep its hash.
 */
export async function storeThemeFonts(
  tx,
  { read },
  { tenantId, hashes, fonts, actorId, requestId },
) {
  const named = hashes.filter((hash) => fonts.has(hash));
  for (let at = 0; at < named.length; at += 256) {
    const part = named.slice(at, at + 256);
    const held = await tx.themeFonts.known({ tenantId, hashes: part });
    for (const hash of part) {
      if (held.has(hash)) continue;
      const checked = checkThemeFont({ bytes: await read(fonts.get(hash)) });
      const put = await tx.themeFonts.put({
        tenantId,
        mediaType: checked.mediaType,
        bytes: checked.bytes,
        actorId,
        requestId,
      });
      if (put.hash !== hash) throw new StoreError("backup-integrity-failed");
    }
  }
}

/** A title no live block of `titles` (lower-case titles) holds; takes it. */
export function freeTitle(titles, title) {
  for (let n = 1; ; n++) {
    const candidate = suffixedBlockTitle(title, n);
    if (isBlockTitle(candidate) && !titles.has(candidate.toLowerCase())) {
      titles.add(candidate.toLowerCase());
      return candidate;
    }
  }
}

/**
 * Before a version is stored, inside its transaction: the pictures and blocks
 * it names, so the version's own rules link the one and pin the other.
 * Returns `{assetIds, refused}`: the pictures to link to the version, and how
 * many the picture rules refused. `history` is whether the document's earlier
 * versions are there already, with their blocks (restore-history-write.mjs).
 */
export async function writeBeforeVersion(
  tx,
  io,
  { plan, details: d, documentId, create, history = false, actorId, at },
) {
  const assetIds = [],
    refusedIds = new Set();
  const wanted = new Set([
    ...plan.pictures,
    ...plan.mediaItems.map((i) => i.assetId),
  ]);
  for (const id of wanted) {
    const f = d.pictures.get(id);
    // Without a file the picture is one the backed-up version links: it is stored.
    const stored = f
      ? await storePicture(tx, io, { id, file: f, alone: false })
      : id;
    if (!stored) refusedIds.add(id);
    else if (plan.pictures.includes(id)) assetIds.push(id);
  }
  if (create && !history) {
    // Live blocks first: a deleted one may share a title with a live one.
    const titles = new Set();
    for (const b of [...plan.blocks].sort((x, y) => x.deleted - y.deleted))
      await tx.documentBlocks.create({
        id: b.blockId,
        revisionId: randomUUID(),
        documentId,
        kind: b.kind,
        title: freeTitle(titles, b.title),
        definitionYaml: b.pinned ?? b.latest,
        actorId,
        createdAt: at,
      });
  } else if (!create && plan.blocks.length) await reviseBlocks();
  return { assetIds, refused: refusedIds };

  // A live document's blocks take the backed-up version as their next one; nothing is lost.
  async function reviseBlocks() {
    const { held, titles } = await tx.restores.blocks(
      documentId,
      plan.blocks.map((b) => b.blockId),
    );
    const shared = {
      documentId,
      actorId,
      createdAt: at,
    };
    for (const b of plan.blocks) {
      const now = held.get(b.blockId);
      if (!now) {
        await tx.documentBlocks.create({
          ...shared,
          id: b.blockId,
          revisionId: randomUUID(),
          kind: b.kind,
          title: freeTitle(titles, b.title),
          definitionYaml: b.pinned,
        });
        continue;
      }
      if (now.kind !== b.kind) throw new StoreError("conflict");
      const version = now.deleted
        ? await tx.restores.returnBlock({
            documentId,
            blockId: b.blockId,
            title: freeTitle(titles, now.title),
          })
        : now.version;
      if (now.definition !== b.pinned)
        await tx.documentBlocks.revise({
          ...shared,
          blockId: b.blockId,
          version,
          revisionId: randomUUID(),
          definitionYaml: b.pinned,
        });
    }
    if (titles.size > BLOCK_LIMITS.maxBlocks)
      throw new StoreError("capacity-exceeded");
  }
}

/**
 * After a version is stored: for a created document its blocks' later
 * versions, tags, Media, imported file and comments; for every document that
 * owns pictures, those its Media does not hold yet. `keepsId` is whether the
 * document has its original id.
 */
export async function writeAfterVersion(
  tx,
  io,
  {
    plan,
    kind,
    documentId,
    revisionId,
    create,
    history = false,
    keepsId,
    assetIds,
    refused,
    actorId,
    at,
  },
) {
  if (create) {
    for (const b of history ? [] : plan.blocks) {
      if (b.deleted)
        await tx.documentBlocks.remove({
          documentId,
          blockId: b.blockId,
          version: "1",
          deletedBy: actorId,
          deletedAt: at,
        });
      else if (b.pinned !== null && b.latest !== b.pinned)
        await tx.documentBlocks.revise({
          documentId,
          blockId: b.blockId,
          version: "1",
          revisionId: randomUUID(),
          definitionYaml: b.latest,
          actorId,
          createdAt: at,
        });
    }
    if (plan.tags.length) {
      await tx.tags.lock("document", documentId);
      await tx.tags.replaceDocument(documentId, plan.tags);
    }
    const folders = new Map([[null, null]]);
    for (const f of plan.mediaFolders) {
      const id = randomUUID();
      folders.set(f.folderId, id);
      await tx.documentMedia.createFolder({
        id,
        documentId,
        parentId: folders.get(f.parentId),
        name: f.name,
        createdBy: actorId,
        createdAt: at,
      });
    }
    for (const i of plan.mediaItems)
      if (!refused.has(i.assetId))
        await tx.documentMedia.file({
          documentId,
          folderId: folders.get(i.folderId) ?? null,
          assetId: i.assetId,
          name: i.name,
          createdBy: actorId,
          createdAt: at,
        });
    if (plan.importedFrom) {
      const { assetId, file: f, fileName, mediaType } = plan.importedFrom;
      const held = (await tx.restores.assetObjects([assetId])).get(assetId);
      const id =
        held && !held.taken && held.contentHash === f.contentHash
          ? assetId
          : await storeObject(tx, io.byteStore, {
              id: held ? randomUUID() : assetId,
              file: f,
              bytes: await io.read(f),
            });
      await tx.importSources.put({
        documentId,
        assetId: id,
        fileName,
        mediaType,
        createdBy: actorId,
      });
    }
    for (const t of plan.threads) await writeThread(t);
  }
  if (assetKind(kind)?.ownedMedia)
    await fileMissingPictures(tx, {
      documentId,
      revisionId,
      assetIds,
      createdBy: actorId,
      createdAt: at,
    });

  async function writeThread(t) {
    const threadId = keepsId ? t.id : randomUUID();
    await tx.restores.commentThread({
      ...t,
      id: threadId,
      documentId,
      revisionId,
    });
    for (const e of t.entries) {
      let pictureId = null;
      if (e.picture) {
        pictureId = await storePicture(tx, io, {
          id: e.pictureId,
          file: e.picture,
          alone: true,
        });
        if (pictureId)
          await tx.restores.commentPicture({
            assetId: pictureId,
            documentId,
            uploadedBy: e.authorId,
            createdAt: e.createdAt,
          });
        else refused.add(e.pictureId);
      }
      await tx.restores.commentEntry({
        ...e,
        id: keepsId ? e.id : randomUUID(),
        threadId,
        pictureId,
      });
    }
    for (const p of t.participants)
      await tx.restores.commentParticipant({ ...p, threadId });
  }
}
