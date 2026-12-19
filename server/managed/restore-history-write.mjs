import { StoreError } from "./store-errors.mjs";
import {
  freeTitle,
  storePicture,
  storeThemeArtwork,
  storeThemeFonts,
} from "./restore-details.mjs";
import { namedByHistory, planConversions } from "./restore-history.mjs";
import { RESTORE_HISTORY_ACTION } from "./repositories/restore-history.mjs";
import { themeArtworkHashes } from "./theme-artwork-services.mjs";
import { themeFontHashes } from "./theme-font-services.mjs";

/**
 * DG-572 C3c: what this server holds of all that the backup's folder requests name: which
 * requests are here already, which folders are live, which folders have an open request, which
 * versions exist and of which document, and which people are of this tenant.
 */
export async function folderRequestsHere(
  tx,
  { requestIds, folderIds, revisionIds, personIds, tenantId },
) {
  const live = await tx.restoreHistory.folderRequestsHere({
    requestIds,
    folderIds,
  });
  const { revisions, people } = await tx.restoreHistory.present({
    publicationIds: [],
    revisionIds,
    proposalIds: [],
    documentIds: [],
    personIds,
    tenantId,
  });
  return { ...live, revisions, people };
}

/**
 * DG-572 C3c: writes one folder request inside the caller's transaction, under the restore
 * mark: submitted on the day it was made, then decided as it was. `audit` is the command's own
 * audit fields, `details` what the restore's audit row records.
 */
export async function writeFolderRequest(
  tx,
  { record, tenantId, audit, details },
) {
  await tx.restoreHistory.open({
    audit,
    resourceId: record.folderPublicationId,
    details,
  });
  await tx.restoreHistory.insertFolderRequest({ record, tenantId, audit });
  await tx.restoreHistory.decideFolderRequest({ record, audit });
  await tx.restoreHistory.close();
}

/** DG-572 C6a: which of `personIds` are people of this tenant. */
export async function peopleHere(tx, { personIds, tenantId }) {
  const { people } = await tx.restoreHistory.present({
    publicationIds: [],
    revisionIds: [],
    proposalIds: [],
    documentIds: [],
    personIds,
    tenantId,
  });
  return people;
}

/**
 * DG-572 C6a: writes the planned design default choices inside the caller's transaction, under
 * the restore mark: each restored choice under its own id and time, then a row now for each kind
 * whose backed-up choice becomes current again. `audit` is the command's own audit fields; its
 * request id goes on every row.
 */
export async function writeDesignDefaults(
  tx,
  { planned, tenantId, audit, details },
) {
  await tx.restoreHistory.open({ audit, resourceId: tenantId, details });
  for (const r of planned.restore)
    await tx.designRecords.restoreDefault({
      ...r,
      tenantId,
      requestId: audit.requestId,
    });
  for (const m of planned.madeCurrent)
    await tx.designRecords.insertDefault({
      ...m,
      tenantId,
      requestId: audit.requestId,
    });
  await tx.restoreHistory.close();
}

/**
 * DG-572 C7a: adds the catalog icons of `restore` (each `{name, contentType, bytes}`) as an
 * administrator adds one, by the operator and now: each raises the catalog's version, tells
 * every open page and leaves a row in the catalog's history. The backup records neither who
 * added an icon nor when. One audit row, under the restore's request id, names the restore.
 */
export async function writeCatalogImages(
  tx,
  { restore, tenantId, actorId, audit, details },
) {
  await tx.restoreHistory.open({ audit, resourceId: tenantId, details });
  for (const image of restore)
    await tx.hostedCatalog.addImage({
      tenantId,
      name: image.name,
      mediaType: image.contentType,
      bytes: image.bytes,
      actorId,
    });
  await tx.restoreHistory.close();
}

/** DG-572 C7b: what the catalog already holds of a backup's changes (see the repository). */
export function catalogHistoryHere(tx, args) {
  return tx.restoreHistory.catalogHistoryHere(args);
}

/**
 * DG-572 C7b: writes the catalog changes of `restore` (each with its `oldText` and `newText`
 * read), under their own ids, versions, times and people, then raises the catalog's version to
 * `raiseTo`, so every change after the restore stands above them. The catalog's sources stay as
 * they are. One audit row, under the restore's request id, names the restore.
 */
export async function writeCatalogHistory(
  tx,
  { restore, raiseTo, tenantId, audit, details },
) {
  await tx.restoreHistory.open({ audit, resourceId: tenantId, details });
  for (const { oldText, newText, ...change } of restore)
    await tx.restoreHistory.insertCatalogChange({
      tenantId,
      change,
      oldText,
      newText,
    });
  await tx.restoreHistory.raiseCatalogVersion({ tenantId, to: raiseTo });
  await tx.restoreHistory.close();
}

/**
 * DG-572 C6b: writes the records of the conversion of older charts (DG-557) that come back with
 * the versions a unit wrote, at the end of its transaction: the converted versions first, then
 * the charts that name them. `documents` is as `planConversions` takes it. Returns the number of
 * records left out, by document.
 */
export async function writeConversions(tx, { documents, tenantId }) {
  const sources = documents.flatMap((d) =>
    d.convertedFrom ? [d.convertedFrom.sourceRevisionId] : [],
  );
  const here = sources.length
    ? await tx.restoreHistory.revisionsHere({ revisionIds: sources, tenantId })
    : new Map();
  const planned = planConversions({
    documents,
    sourceHere: (documentId, revisionId) => here.get(revisionId) === documentId,
  });
  for (const r of planned.revisions)
    await tx.restoreHistory.insertRevisionConversion(r);
  for (const c of planned.charts)
    await tx.restoreHistory.insertChartConversion({
      chartId: c.chartId,
      record: c,
    });
  return planned.leftOut;
}

/** What this server holds of all that the history of the `fresh` documents names. */
export async function readHere(tx, { history, fresh, tenantId, maxDepth }) {
  const named = namedByHistory(history, fresh),
    present = await tx.restoreHistory.present({
      publicationIds: named.publications,
      revisionIds: named.revisions,
      proposalIds: named.proposals,
      documentIds: named.documents,
      personIds: named.people,
      tenantId,
    }),
    folders = new Set(),
    held = await tx.restores.assetObjects([...named.images.keys()]);
  for (const folderId of named.folders) {
    const place = await tx.restores.folderPlace({
      tenantId,
      folderId,
      maxDepth,
    });
    if (place && !place.trashed) folders.add(folderId);
  }
  return {
    ...present,
    folders,
    // An id that stands for other bytes here is never linked: its readers would see another
    // picture.
    pictures(assetId) {
      const stored = held.get(assetId);
      return (
        !stored ||
        (stored.validated &&
          stored.contentHash === named.images.get(assetId)?.contentHash)
      );
    },
  };
}

/**
 * DG-572 part C3: writes the history `planRestoreHistory` planned for the documents of one
 * restore unit, inside that unit's transaction. The caller writes the documents' newest
 * versions between `before` and `after`:
 *
 * 1. `before`: the documents' rows, then every earlier version, proposal, decision and
 *    publication in the order of the plan. The database accepts them as history only in a
 *    transaction that has recorded itself as a restore, and only between `open` and `close`.
 * 2. The caller adds each document's newest version, or keeps the one it had, under every
 *    ordinary check; `settleBlocks` then says what became of the blocks it showed.
 * 3. `after`: which publication is each document's current one, which document a draft was
 *    published as. A draft that comes back by its approval alone stays live and private beside
 *    the document it became (migration 005 refuses to trash it while its release holds its text).
 *
 * `documents` is, by id, what the unit creates, with history or without: `{row, authorId, blocks,
 * copiedFrom, publishedAs, memberOfPackage, packageDraftMembers}`, where `row` is the document
 * as `insertDocument` takes it and `blocks` the backup's blocks of it, parents before their
 * charts. `io` is `{byteStore, read}`; `audit(action)` the command's own audit fields.
 */
export function restoreHistoryWriter(
  tx,
  io,
  { history, plan, documents, artwork, fonts, tenantId, actorId, at, audit },
) {
  const restored = tx.restoreHistory,
    record = () => audit(RESTORE_HISTORY_ACTION),
    standIns = new Map(plan.standIns.map((d) => [d.documentId, d])),
    blocksOf = new Map();
  let run = null,
    picturesRefused = 0;
  const versionsOf = (id) =>
    plan.documents.get(id).revisionIds.map((v) => history.revisions.get(v));

  /** The row of a draft its approval brings back: private, beside the document it became. */
  function standInRow(d) {
    const became = documents.get(d.ofDocumentId);
    return {
      id: d.documentId,
      folderId: became.row.folderId,
      ownerId: d.authorId,
      title: d.title,
      kind: d.kind,
      visibility: "private",
      headRevisionId: plan.documents.get(d.documentId).revisionIds.at(-1),
      parentDocumentId: null,
      catalogSource: became.row.catalogSource,
    };
  }

  /** Every block any of the document's versions shows, with all the versions there are. */
  async function writeBlocks(id, { blocks = [], authorId }) {
    const all = new Map(
      blocks.map((b) => [
        b.blockId,
        {
          ...b,
          backed: true,
          versions: new Map(b.revisions.map((v) => [v.revisionId, v])),
          shownRevisionId: b.pinnedRevisionId,
        },
      ]),
    );
    const versions = versionsOf(id);
    for (const r of versions)
      for (const b of r.blocks) {
        if (!all.has(b.blockId))
          all.set(b.blockId, {
            blockId: b.blockId,
            kind: b.kind,
            title: b.title,
            deleted: true,
            backed: false,
            versions: new Map(),
            shownRevisionId: null,
          });
        const known = all.get(b.blockId).versions;
        if (!known.has(b.blockRevisionId))
          known.set(b.blockRevisionId, {
            revisionId: b.blockRevisionId,
            number: b.number,
            contentHash: b.contentHash,
            definition: await history.blockText(b),
          });
      }
    // The newest version pins the blocks it shows when it is settled, from what is live then.
    if (plan.documents.get(id).head.kept)
      for (const b of versions.at(-1).blocks)
        all.get(b.blockId).shownRevisionId ??= b.blockRevisionId;
    const titles = new Set(),
      live = (b) => b.shownRevisionId !== null || !b.deleted;
    const ordered = [...all.values()].sort((a, b) => a.deleted - b.deleted);
    for (const b of ordered) {
      const revisions = [...b.versions.values()].sort(
        (x, y) => x.number - y.number,
      );
      b.shownTitle = live(b) ? freeTitle(titles, b.title) : b.title;
      b.insertedHead =
        b.shownRevisionId ??
        (b.deleted ? revisions.at(-1).revisionId : b.headRevisionId);
      await restored.insertBlock({
        documentId: id,
        blockId: b.blockId,
        kind: b.kind,
        title: b.shownTitle,
        headRevisionId: b.insertedHead,
        actorId: authorId,
        createdAt: at,
        deleted: !live(b),
        revisions,
      });
    }
    blocksOf.set(id, ordered);
  }

  /** What a version was saved with; a picture the picture rules refuse is left out and counted. */
  async function writeText(r) {
    const images = [];
    for (const i of r.images)
      if (
        await storePicture(tx, io, {
          id: i.assetId,
          file: history.image(i),
          alone: false,
        })
      )
        images.push(i);
      else picturesRefused++;
    if (r.kind === "theme") {
      const text = (await history.sourceText(r)).toString("utf8");
      await storeThemeArtwork(tx, io, {
        tenantId,
        hashes: themeArtworkHashes(text),
        artwork,
        actorId,
        requestId: record().requestId,
      });
      // DG-549: the font files the version names, as its artwork.
      await storeThemeFonts(tx, io, {
        tenantId,
        hashes: themeFontHashes(text),
        fonts: fonts ?? new Map(),
        actorId,
        requestId: record().requestId,
      });
    }
    const { revisionIds, head } = plan.documents.get(r.documentId);
    await restored.insertRevisionParts({
      record: { ...r, images },
      manifest: await history.manifest(r),
      blocks: !(head.kept && revisionIds.at(-1) === r.revisionId),
    });
  }
  const of = (id) => documents.get(id) ?? standIns.get(id);
  const write = {
    origin: ({ id }) =>
      restored.insertOrigin({ documentId: id, origin: of(id).copiedFrom }),
    async version({ id }) {
      const r = history.revisions.get(id);
      const { revisionIds, origin } = plan.documents.get(r.documentId);
      const parentRevisionId = revisionIds[revisionIds.indexOf(id) - 1] ?? null;
      await restored.insertRevision({
        record: r,
        bytes: await history.sourceText(r),
        parentRevisionId,
        chainRevisionId:
          parentRevisionId ??
          (origin ? of(r.documentId).copiedFrom.revisionId : null),
      });
    },
    text: ({ id }) => writeText(history.revisions.get(id)),
    proposal: ({ id }) =>
      restored.insertProposal({
        record: history.proposals.get(id),
        tenantId,
        audit: record(),
      }),
    decision: ({ id }) =>
      restored.decideProposal({
        record: history.proposals.get(id),
        audit: record(),
      }),
    publication({ id }) {
      const p = history.publications.get(id);
      return restored.insertPublication({
        record: p,
        documentId: p.documentId,
        tenantId,
        audit: record(),
      });
    },
    membership: ({ id }) =>
      restored.insertPackageMembership({
        documentId: id,
        tenantId,
        membership: of(id).memberOfPackage,
      }),
    "draft-member": ({ id, memberId }) =>
      restored.insertPackageDraftMember({
        draftId: id,
        member: of(id).packageDraftMembers.find(
          (m) => m.documentId === memberId,
        ),
      }),
  };

  return {
    /** Pictures of earlier versions the picture rules refused, for the result. */
    picturesRefused: () => picturesRefused,
    async before({ resourceId, details }) {
      for (const { row } of documents.values())
        await restored.insertDocument(row);
      for (const d of plan.standIns)
        await restored.insertDocument(standInRow(d));
      run = await restored.open({ audit: record(), resourceId, details });
      for (const id of [...documents.keys(), ...standIns.keys()])
        if (plan.documents.get(id)?.revisionIds.length)
          await writeBlocks(id, of(id));
      for (const step of plan.steps) {
        if (!Object.hasOwn(write, step.kind))
          throw new StoreError("invalid-input");
        await write[step.kind](step);
      }
      await restored.close();
    },
    /** Once the newest version pins what it showed: each block's latest version, or deleted. */
    async settleBlocks(id) {
      for (const b of blocksOf.get(id) ?? []) {
        if (!b.backed) continue;
        const latest = b.versions.has(b.headRevisionId)
          ? b.headRevisionId
          : b.insertedHead;
        if (b.deleted)
          await restored.settleBlock({
            documentId: id,
            blockId: b.blockId,
            headRevisionId: latest,
            title: b.title,
            deletedBy: of(id).authorId,
            deletedAt: at,
          });
        else if (latest !== b.insertedHead)
          await restored.settleBlock({
            documentId: id,
            blockId: b.blockId,
            headRevisionId: latest,
            title: b.shownTitle,
            deletedBy: null,
            deletedAt: null,
          });
      }
    },
    async after() {
      await restored.resume(run);
      for (const id of documents.keys()) {
        const { publicationId, publishedAs } = plan.documents.get(id) ?? {};
        if (publicationId)
          await tx.documents.advancePublication({
            documentId: id,
            expectedVersion: (await tx.documents.get(id)).version,
            expectedPublicationId: null,
            publicationId,
            audit: record(),
          });
        if (publishedAs)
          await tx.documents.linkPublishedAs({
            id,
            expectedVersion: (await tx.documents.get(id)).version,
            publishedAs,
            audit: record(),
          });
      }
      await restored.close();
      for (const id of standIns.keys())
        await tx.documents.keepRestoredHead({
          documentId: id,
          audit: record(),
        });
    },
  };
}
