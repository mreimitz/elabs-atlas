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
