import { READ_TOOLS } from "../view-services.mjs";
import { uuid } from "./schemas.mjs";

/**
 * DG-205: MCP side of asset views.
 *
 * - `viewRecorder(views)` is the protocol's read hook (`onRead`): after a
 *   successful diagram_read, document_read, document_read_flattened,
 *   published_read or publication_read it records one `mcp` channel view of
 *   the asset as the API key's person (key id and tool name stored, source
 *   null). The tools themselves are unchanged. A failure here never changes
 *   the read's answer (the protocol logs it); the service re-checks that the
 *   person can read the asset and records nothing otherwise.
 * - `assetStatsTools` offers `asset_stats`, the same numbers as
 *   GET /api/v1/documents/{documentId}/views, with the same rule for names.
 * - DG-379: `changedSinceVisitTools` offers `document_changed_since_visit`,
 *   the same answer as GET /api/v1/documents/{documentId}/changed-since-visit
 *   for the key's person. It reads that person's own browser views only, and
 *   is not a read of the document: it records no view.
 */

const id = (value) => (typeof value === "string" ? value : undefined);

/** What a successful read opened: `{ documentId, publicationId, revisionId }` or null. */
export function viewedBy(tool, args, value) {
  if (!READ_TOOLS.includes(tool)) return null;
  if (tool === "publication_read" || tool === "published_read") {
    const publication = value?.publication;
    const documentId = id(publication?.documentId) ?? id(args?.documentId);
    return documentId
      ? { documentId, publicationId: id(publication?.id) }
      : null;
  }
  const documentId = id(args?.documentId);
  if (!documentId) return null;
  return {
    documentId,
    publicationId:
      tool !== "diagram_read" && value?.source === "publication"
        ? id(value.publicationId)
        : undefined,
    revisionId: id(args?.revisionId),
  };
}

export function viewRecorder(views) {
  return async ({ actor, tool, args, value }) => {
    const viewed = viewedBy(tool, args, value);
    if (viewed) await views.recordMcp({ actor, tool, ...viewed });
  };
}

export function assetStatsTools({ tool, views }) {
  return [
    tool({
      name: "asset_stats",
      whenNot: "several documents at once; use activity.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result:
        "`AssetViews` (counts per channel, source and publication; `readers` only for an owner, folder owner or administrator)",
      operation: "`getDocumentViews`",
      example: { assetId: "00000000-0000-4000-8000-000000000002" },
      title: "Asset view counts",
      description:
        'How often an asset was opened in the last window days (default "30d", 1 to 365 days): {documentId, window, total, uniqueViewers, byChannel: {user, mcp}, bySource, byPublication, lastViewedAt}. The owner\'s own views of their draft are never counted. For an owner, co-owner or administrator the result also lists readers: [{name, lastViewedAt, count}]; for anyone else the key is absent. An asset you cannot read is not-found. Same numbers as GET /api/v1/documents/{documentId}/views.',
      properties: {
        assetId: uuid("The asset's document ID."),
        window: {
          type: "string",
          pattern: "^[1-9][0-9]{0,2}d$",
          description: 'Window as days, "30d" by default.',
        },
      },
      required: ["assetId"],
      run: ({ actor, args }) =>
        views.forDocument({
          actor,
          documentId: args.assetId,
          ...(args.window === undefined ? {} : { window: args.window }),
        }),
    }),
  ];
}

export function changedSinceVisitTools({ tool, views }) {
  return [
    tool({
      name: "document_changed_since_visit",
      whenNot: "the revision list; use history_list.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result:
        "`DocumentChangedSinceVisit` (`previous` `{revisionId, endedAt}` or null and `changed`, the heading ids whose sections differ, in document order; only the key's person's own browser views; records no view)",
      operation: "`getDocumentChangedSinceVisit`",
      arguments:
        "**`documentId`**, `title`, `publicationId` or `revisionId` (at most one; neither: the head for an author, else the current publication)",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        publicationId: "00000000-0000-4000-8000-000000000004",
      },
      title: "Changed since my last visit",
      description:
        "Which sections of a Markdown document changed since you last read it in Atlas: {documentId, revisionId, previous: {revisionId, endedAt} | null, changed: [headingId]}. revisionId is the version compared: the publicationId or revisionId you name (at most one), else the head when you may author the document, else its current publication. previous is your latest browser view of the document that ended more than 30 minutes before your current one began; changed lists the heading ids ({#id}) of the compared version whose section (the heading up to the next heading) differs from what you read then, in document order, a new heading included. previous is null and changed empty when there is nothing to show: another kind, no earlier view, the same version, your own draft views as the owner, or no section changed. Only your own views are read, never another reader's; this records no view. A document you cannot read is not-found. Same answer as GET /api/v1/documents/{documentId}/changed-since-visit.",
      properties: {
        documentId: uuid("The document ID."),
        publicationId: uuid(
          "The publication you are reading (omit revisionId).",
        ),
        revisionId: uuid(
          "The revision you are reading, when you may author the document (omit publicationId).",
        ),
      },
      required: ["documentId"],
      run: ({ actor, args }) =>
        views.changedSinceVisit({
          actor,
          documentId: args.documentId,
          ...(args.publicationId === undefined
            ? {}
            : { publicationId: args.publicationId }),
          ...(args.revisionId === undefined
            ? {}
            : { revisionId: args.revisionId }),
        }),
    }),
  ];
}
