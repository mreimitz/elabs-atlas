import { isRefusal } from "./store-errors.mjs";
import { mayChangeDesigns } from "./service-context.mjs";
import { packageOf } from "./design-packages.mjs";

/**
 * DG-552: the sample set of a design, the stories, documents and diagrams its owner chose to try
 * it out on. The preview of a draft, the preview of a proposal and the impact report draw on them
 * first, in their order; Atlas picks documents itself only where none of them fits.
 *
 * One set belongs to one document: a theme package's, so every design in it is tried on the same
 * work; the design's own when it is in no package; the draft's own until its first approval,
 * which hands it to the document it publishes (review-services.mjs). It is no part of a design's
 * text: it says what to look at, not how anything looks.
 */

/** The content a design can be tried out on: the stored kinds that take a design or a theme. */
const SAMPLE_KINDS = Object.freeze(["story", "doc", "diagram"]);

/** The document that holds the set of `documentId`, a published design or an unpublished draft. */
export async function sampleOwner(tx, { kind, documentId }) {
  if (kind === "design-package") return documentId;
  return (await packageOf(tx, documentId))?.packageDocumentId ?? documentId;
}

/** The ids `ownerId`'s set names, in order, whoever may read them. */
export const sampleIds = async (tx, ownerId) =>
  (await tx.designSamples.list(ownerId)).map((row) => row.documentId);

/**
 * The set of `ownerId` as the caller sees it, in order: `{ documentId, kind, title, readable:
 * true }`, or `{ documentId, readable: false }` for one they may not read or that is in the Trash.
 * Nothing but the id is said of those. `mayRead` is design-impact.mjs `followerReader`.
 */
export async function sampleSet(tx, { ownerId, mayRead }) {
  const out = [];
  for (const row of await tx.designSamples.list(ownerId))
    out.push(
      row.live && (await mayRead(row))
        ? {
            documentId: row.documentId,
            kind: row.kind,
            title: row.title ?? "",
            readable: true,
          }
        : { documentId: row.documentId, readable: false },
    );
  return out;
}

/** Whether document `documentId` can join a set: live content the caller may read. */
export async function sampleAllowed(tx, { documentId, mayRead }) {
  const row = await tx.presentationTemplates.document(documentId);
  return (
    row !== null &&
    !row.deleted &&
    SAMPLE_KINDS.includes(row.kind) &&
    (await mayRead(row))
  );
}

/**
 * Whether the caller may choose the set of published design or package `ownerId`: whoever may
 * change the designs of its section, or for a package of the section of one of its designs, as
 * when they start a draft of it. `authorized` decides one action and answers its facts.
 */
export async function maySetSamples(tx, { actor, state, ownerId, authorized }) {
  // A section's owner may not read the package itself (it lives outside their sections), so a
  // package is decided by its designs' sections whether or not its own document is readable.
  const members = await tx.designRecords.packageMemberDocuments(ownerId);
  const folderIds = members.length
    ? members.map((m) => m.folderId)
    : [await publishedSection(tx, { ownerId, authorized })];
  for (const folderId of new Set(folderIds))
    if (
      folderId !== null &&
      (await mayChangeDesigns(authorized, { actor, state, folderId }))
    )
      return true;
  return false;
}

/**
 * The section of single design `ownerId`, or null when it has no live published version this
 * person may read. It is read through its publication: the policy refuses a document named
 * without a revision, whoever asks.
 */
async function publishedSection(tx, { ownerId, authorized }) {
  const row = await tx.presentationTemplates.document(ownerId);
  if (!row?.publicationId || row.deleted || row.kind === "design-package")
    return null;
  try {
    const facts = await authorized("publication.read", {
      kind: "publication",
      id: row.publicationId,
    });
    return facts.documents[ownerId].folderId;
  } catch (error) {
    if (isRefusal(error)) return null;
    throw error;
  }
}
