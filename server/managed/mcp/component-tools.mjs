import { randomUUID } from "node:crypto";
import { stringify } from "yaml";
import { catalogEntryNames } from "../../catalog-hierarchy.mjs";
import {
  componentReference,
  SUMMARY_DESCRIPTION_CHARS,
} from "../component-services.mjs";
import { StoreError } from "../store-errors.mjs";
import { paginate } from "../routes/domain.mjs";
import {
  COMPONENT_LINK_BODY_BYTES,
  COMPONENT_REPLACE_BODY_BYTES,
  replaceError,
  replacementReview,
} from "../routes/components.mjs";
import { PROPOSAL_BODY_BYTES } from "../routes/proposals.mjs";
import { stepIdsOnSave } from "./authoring-tools.mjs";
import { refuseDocumentKind } from "./documents.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { contractField, etag, paging, uuid } from "./schemas.mjs";

/**
 * DG-112 step 3 — local MCP's component tools (`server/mcp/tools/components.mjs`) on the
 * hosted endpoint, over DG-110's component services (`dependencies.components`, the adapter
 * of `/api/v1/documents/{id}/component*`) and the document and proposal services. A file
 * `path` becomes a document ID; local's `revision` digest becomes the head revision ID
 * (`expectedRevisionId`) plus, for a write, the document `etag` (If-Match).
 *
 * Nothing here decides access: every call runs as the key holder through the same services
 * the HTTP routes call, which authenticate and authorize in their own transactions.
 *
 * - `component_status`, `component_matches`, `component_replacements`: the component
 *   services' reads (document.read, else publication.read; matches per listed component;
 *   replacements only over documents the person may write).
 * - `component_list` (hosted only, no local twin): the components workspace_tree lists
 *   (`components`, the same bounded walks), each reread by the component services as
 *   component_status is, as one light entry without YAML.
 * - `component_create`: local's create text, saved by `createDocument` as kind `component`.
 * - `component_link`: `linkComponentCatalog` under If-Match and the head revision.
 * - `component_publish`: there is no publish route. It submits the head as a proposal and,
 *   when the review says this person may approve (owner self-approval), approves it with an
 *   Idempotency-Key; otherwise the proposal waits for an owner. A refused approval withdraws
 *   the proposal again, so nothing is left half done.
 * - `component_replace`: `replaceComponentOccurrences` (validated before any write, then one
 *   save per document; partial results).
 */

/** component_list: components per call, at most and by default. */
export const COMPONENT_LIST_LIMIT = 100;
export const COMPONENT_LIST_DEFAULT = 50;
/** No component_list read starts later than this into the call (inside MCP_CALL_BUDGET_MS). */
export const COMPONENT_LIST_BUDGET_MS = 8000;

/**
 * DG-332: component_list reads components by kind, at most this many pages of
 * COMPONENT_LIST_PAGE_SIZE (it used to walk up to 30 listing pages of every kind).
 */
export const COMPONENT_LIST_PAGES = 10;
export const COMPONENT_LIST_PAGE_SIZE = 100;

/** The create body: a folder ID, a catalog reference and a title. */
export const COMPONENT_CREATE_BODY_BYTES = 16 * 1024;

/** Local `components.create`'s text for a catalog entry, byte for byte. */
export function componentText(entry) {
  return stringify({
    diagram: "1",
    title: entry.label,
    component: {
      icon: entry.icon,
      catalog: `catalog/${entry.name}`,
      description: entry.description ?? "",
    },
    nodes: [],
  });
}

export function componentTools({
  tool,
  envelope,
  reads,
  writes,
  proposals,
  components,
  catalog,
  flow,
  guard,
  clock = Date.now,
  personalRootId,
}) {
  const documentId = uuid(
    'Document ID of the component (a Markdown document of kind "doc" is no component and is refused; the refusal names the document tool to use).',
  );
  /**
   * DG-136 / DG-144: a Markdown document (kind `doc`) is no component;
   * refused before the component service runs, naming the document tool
   * (`instead`) that reads or changes it.
   */
  const refuseDocument = (actor, id, instead) =>
    guard?.document(actor, id, instead);
  /**
   * DG-332: the components this person may use (draft heads they may read, else current
   * publications), selected by kind in the read services' candidate query. No page starts at
   * or after `deadline`; `complete` is false when the pages or the time ran out first.
   */
  const listComponents = async (actor, deadline) => {
    const documents = [];
    let position = null;
    for (let n = 0; n < COMPONENT_LIST_PAGES && clock() < deadline; n++) {
      const page = await reads.listByKind({
        actor,
        kinds: ["component"],
        position,
        limit: COMPONENT_LIST_PAGE_SIZE,
      });
      documents.push(...page.items);
      position = page.nextPosition;
      if (position === null) return { documents, complete: true };
    }
    return { documents, complete: false };
  };
  const expectedRevisionId = contractField(
    "LinkComponentCatalog",
    "expectedRevisionId",
    {
      description:
        "The component's head revision id (headRevisionId of component_status); protects newer edits.",
    },
  );
  const documentEtag = etag(
    "The component document's etag from component_status or diagram_read, exactly as returned.",
  );
  const catalogRef = contractField("LinkComponentCatalog", "catalogRef", {
    description:
      "Full catalog reference, catalog/<vendor>/<folders>/<item>, e.g. from find with verb catalog.",
  });

  /** ComponentStatus plus the document etag when the head is readable. */
  const statusOf = async (actor, id) => {
    const { value, etag: tag } = await components.status({
      actor,
      documentId: id,
    });
    return { ...value, ...(tag ? { etag: tag } : {}) };
  };

  /**
   * The catalog entry `ref` names, as local `catalogEntry` finds it (never lucide), in the
   * Public catalog: a component's catalog link names a Public entry (DG-129).
   */
  async function entryOf(actor, ref) {
    const { entries } = await catalog.readAll({ actor });
    const name = ref.slice("catalog/".length);
    const entry = entries.find(
      (e) => e.vendor !== "lucide" && catalogEntryNames(e).includes(name),
    );
    if (!entry)
      throw new ToolArgumentError([
        "catalogRef: no Public catalog entry has this reference; find one with find (verb catalog).",
      ]);
    return entry;
  }

  return [
    tool({
      name: "component_status",
      whenNot: "all your components; use component_list.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`ComponentStatus` and `etag`",
      operation: "`getComponentStatus`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Component status",
      description:
        "Authoring Draft/Published status of a component and whether a stable release (publication) exists: componentState, hasPublished, catalogRef, headRevisionId, publicationId, publishedRevisionId, publishedAt, and the document etag when you may read the head. A reader of the publication sees the publication only (headRevisionId null).",
      properties: { documentId },
      required: ["documentId"],
      run: async ({ actor, args }) => {
        await refuseDocument(actor, args.documentId, "document_read");
        return statusOf(actor, args.documentId);
      },
    }),
    tool({
      name: "component_create",
      whenNot: "linking an existing component; use component_link.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "validation-failed",
        "conflict",
        "session-read-only",
      ],
      result: "`ComponentStatus` and `etag`",
      operation: "`createDocument` (kind `component`), `getComponentStatus`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        catalogRef: "catalog/aws/compute/lambda",
      },
      title: "Create component from catalog",
      description:
        "Create a draft component from a catalog item in a folder you may edit (omit folderId for the top of your Personal area), inheriting its name, icon and description, linked back by its full reference (component.catalog). Never overwrites: it is always a new document. Returns its component_status.",
      kind: "write",
      maxBodyBytes: envelope(COMPONENT_CREATE_BODY_BYTES),
      properties: {
        folderId: uuid(
          "Folder for the new component; omitted, the top of your Personal area.",
        ),
        catalogRef,
        title: contractField("CreateDocument", "title", {
          branch: 1,
          description: "Document title (default: the catalog entry's name).",
        }),
      },
      required: ["catalogRef"],
      run: async ({ actor, args, requestId }) => {
        const entry = await entryOf(actor, args.catalogRef);
        const { yaml } = await stepIdsOnSave(flow, componentText(entry));
        const { value } = await writes.createDocument({
          actor,
          input: {
            folderId: args.folderId ?? (await personalRootId(actor)),
            title: args.title ?? entry.label,
            kind: "component",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId,
        });
        return statusOf(actor, value.id);
      },
    }),
    tool({
      name: "component_matches",
      whenNot: "one component's status; use component_status.",
      errors: ["invalid-request", "not-found", "forbidden", "invalid-cursor"],
      result: "`{items, nextCursor}` (`ComponentMatch`)",
      operation: "`listComponentMatches`",
      example: { view: "mine" },
      title: "Component catalog matches",
      description:
        "Review catalog matches for your components, one page of document_list at a time (view mine or shared-drafts, optionally one folder): each component's status with up to five ranked catalog suggestions. Suggestions change nothing.",
      properties: {
        view: {
          type: "string",
          enum: ["mine", "shared-drafts"],
          description:
            '"mine" (your private documents) or "shared-drafts" (shared documents you may edit), as document_list.',
        },
        folderId: uuid("Only this folder."),
        ...paging(),
      },
      required: ["view"],
      run: async ({ actor, args }) => {
        const filters = { view: args.view, folderId: args.folderId ?? null };
        const page = await paginate({
          actor,
          reads: components.listing,
          purpose: "components.matches",
          filters,
          query: { cursor: args.cursor, limit: args.limit },
          list: ({ position, limit }) =>
            components.listing.listDocuments({
              actor,
              ...filters,
              position,
              limit,
            }),
        });
        const items = await components.matches({
          actor,
          documentIds: page.items
            .filter((d) => d.kind === "component")
            .map((d) => d.id),
        });
        return { items, nextCursor: page.nextCursor };
      },
    }),
    tool({
      name: "component_list",
      whenNot: "catalog entries; use catalog_read.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "invalid-cursor",
        "timed-out",
      ],
      result:
        "`{items, complete, note?}`: per component `documentId`, `reference`, `title`, `folderId`, `access`, `kind`, `description`, `catalogRef`, the `ComponentStatus` publication fields and `usableIn`",
      operation: "`listDocuments`, `listLibrary`, `getComponentStatus`",
      example: {},
      title: "List components",
      description: `The reusable components this person can use: their own, shared ones and published ones. Found by kind, never by folder (wherever they sit in Public), one light entry each without YAML: documentId, reference (the exact ws/ reference to write), title, folderId, access ("author" opens with diagram_read, "viewer" too but cannot change it, "reader" only with published_read), kind (the component's own diagram kind), description (shortened to ${SUMMARY_DESCRIPTION_CHARS} characters), catalogRef (the catalog entry it stands for), componentState ("draft" or "published"), hasPublished, headRevisionId, publicationId, publishedRevisionId, publishedAt, and usableIn: each diagram kind and element that may reference it and how it is drawn there ("inline": its contents are drawn inside; "expand": drawn inside when the element sets expand: true; "link": it opens on click). folderId keeps one folder; query keeps titles containing the text, ignoring case. At most limit components, by title; complete false means the list may miss some: narrow it with folderId or query. This is the cheap first step of reuse: read a plausible candidate in full (diagram_read, or published_read for reader access) before using it.`,
      properties: {
        folderId: uuid("Only components directly in this folder."),
        query: {
          type: "string",
          minLength: 1,
          maxLength: 256,
          pattern: "\\S",
          description:
            "Only components whose title contains this text (trimmed), ignoring case.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: COMPONENT_LIST_LIMIT,
          description: `At most this many components (default ${COMPONENT_LIST_DEFAULT}).`,
        },
      },
      run: async ({ actor, args }) => {
        // No component read starts after the budget, so the call answers
        // with what it read instead of running past MCP_CALL_BUDGET_MS.
        const deadline = clock() + COMPONENT_LIST_BUDGET_MS;
        const { documents, complete } = await listComponents(actor, deadline);
        const wanted = args.query?.trim().toLowerCase();
        const matching = documents
          .filter(
            (d) =>
              (args.folderId === undefined || d.folderId === args.folderId) &&
              (!wanted || d.title.toLowerCase().includes(wanted)),
          )
          .sort((a, b) =>
            a.title < b.title
              ? -1
              : a.title > b.title
                ? 1
                : a.id < b.id
                  ? -1
                  : a.id > b.id
                    ? 1
                    : 0,
          );
        const shown = matching.slice(0, args.limit ?? COMPONENT_LIST_DEFAULT);
        const listed = new Map(shown.map((d) => [d.id, d]));
        const summarized = await components.summaries({
          actor,
          documentIds: shown.map((d) => d.id),
          deadline,
        });
        const items = summarized.items.map(
          ({ status, kind, description, uses }) => ({
            documentId: status.documentId,
            reference: componentReference(status.documentId),
            title: status.title,
            folderId: listed.get(status.documentId).folderId,
            access: listed.get(status.documentId).access,
            kind,
            description,
            catalogRef: status.catalogRef,
            componentState: status.componentState,
            hasPublished: status.hasPublished,
            headRevisionId: status.headRevisionId,
            publicationId: status.publicationId,
            publishedRevisionId: status.publishedRevisionId,
            publishedAt: status.publishedAt,
            usableIn: uses,
          }),
        );
        const whole =
          complete && summarized.complete && shown.length === matching.length;
        return {
          items,
          complete: whole,
          ...(whole
            ? {}
            : {
                note: summarized.complete
                  ? "This list may miss components: narrow it with folderId or query, or raise limit."
                  : "Atlas ran out of time reading components, so this list misses some: narrow it with folderId or query.",
              }),
        };
      },
    }),
    tool({
      name: "component_link",
      whenNot: "a new component; use component_create.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
      ],
      result: "`ComponentStatus` and `etag`",
      operation: "`linkComponentCatalog`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
        catalogRef: "catalog/aws/compute/lambda",
      },
      title: "Link component to catalog",
      description:
        "Link an existing component to a catalog item: writes the full reference (and the entry's icon when the component has none) as a new revision. Does not publish it. Needs the etag and headRevisionId of your latest component_status; a stale one fails with precondition-failed.",
      kind: "write",
      maxBodyBytes: envelope(COMPONENT_LINK_BODY_BYTES),
      properties: {
        documentId,
        etag: documentEtag,
        expectedRevisionId,
        catalogRef,
      },
      required: ["documentId", "etag", "expectedRevisionId", "catalogRef"],
      run: async ({ actor, args, requestId }) => {
        await refuseDocument(actor, args.documentId, "document_write");
        const { value, etag: tag } = await components.link({
          actor,
          documentId: args.documentId,
          input: {
            expectedRevisionId: args.expectedRevisionId,
            catalogRef: args.catalogRef,
          },
          ifMatch: args.etag,
          requestId,
        });
        return { ...value, etag: tag };
      },
    }),
    tool({
      name: "component_publish",
      whenNot: "a diagram or document; use proposal_submit.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
      ],
      result:
        "`ComponentStatus` with `published` and `publication` or `proposal`",
      operation:
        "`submitProposal`, then `approveProposal` when the person may approve",
      example: {
        documentId: "00000000-0000-4000-8000-000000000015",
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
      },
      title: "Publish component",
      description:
        "Publish the component's saved head as its stable release. Call only when the user requests publication: everyone who can read the folder then gets it. It proposes the head revision (expectedRevisionId) and, when you may approve (an owner of the component or its folder), approves it at once; otherwise the result has published false and the proposal waits for an owner. A head that is already published is returned as published. idempotencyKey (a UUID) makes a retry safe; when omitted one is generated and returned, also with errors. Does not replace catalog occurrences.",
      kind: "write",
      maxBodyBytes: envelope(PROPOSAL_BODY_BYTES),
      properties: {
        documentId,
        expectedRevisionId: uuid(
          "The head revision to publish (headRevisionId of component_status); a newer head fails with precondition-failed.",
        ),
        summary: contractField("CreateProposal", "summary", {
          description: "What this release changes (default empty).",
        }),
        comment: contractField("ApproveRequest", "comment", {
          description: "Approval note (default empty).",
        }),
        idempotencyKey: uuid(
          "Retry key; reuse it to repeat the same publication safely.",
        ),
      },
      required: ["documentId", "expectedRevisionId"],
      errorExtra: (state) => ({
        ...(state.idempotencyKey
          ? { idempotencyKey: state.idempotencyKey }
          : {}),
        ...(state.withdrawn
          ? {
              hint: "Nothing was published and the proposal was withdrawn. A component can only publish after its draft dependencies are published; read the component again and retry.",
            }
          : {}),
      }),
      run: async ({ actor, args, requestId, state }) => {
        const idempotencyKey = args.idempotencyKey ?? randomUUID();
        state.idempotencyKey = idempotencyKey;
        const { value: document } = await reads.getDocument({
          actor,
          documentId: args.documentId,
        });
        // DG-144: a Markdown document is refused here, before any submit,
        // approve or withdraw below; a person decides its publication.
        refuseDocumentKind(document.kind, "proposal_submit");
        if (document.kind !== "component")
          throw new ToolArgumentError([
            "documentId: not a component; publish other documents with proposal_submit and proposal_approve.",
          ]);
        if (document.headRevisionId !== args.expectedRevisionId)
          throw new StoreError("precondition-failed");
        // A private copy proposes to its source; an original published into
        // a Public folder (DG-128; its own publication stays null) to that
        // Public document, whose current publication is the base; any other
        // shared component to itself.
        const targetId =
          document.visibility === "private" && document.lineage
            ? document.lineage.sourceDocumentId
            : (document.publishedAs ?? document.id);
        const before = await components.status({
          actor,
          documentId: targetId,
        });
        if (before.value.publishedRevisionId === args.expectedRevisionId)
          return {
            ...(await statusOf(actor, targetId)),
            published: true,
            alreadyPublished: true,
            idempotencyKey,
          };
        const head = await reads.getRevision({
          actor,
          documentId: document.id,
          revisionId: args.expectedRevisionId,
        });
        const current = before.value.publicationId;
        const issues = [];
        if (head.actorId !== actor.id)
          issues.push(
            "expectedRevisionId: saved by someone else. Only a revision you saved can be published: save the component yourself (diagram_write) and publish that revision.",
          );
        if (head.reviewBasePublicationId !== current)
          issues.push(
            `expectedRevisionId: not based on the current publication. Save it again with diagram_write and reviewBasePublicationId ${current}, then publish the new revision.`,
          );
        if (issues.length) throw new ToolArgumentError(issues);
        const { value: proposal } = await proposals.submitProposal({
          actor,
          input: {
            targetDocumentId: targetId,
            submittedDocumentId: document.id,
            submittedRevisionId: args.expectedRevisionId,
            expectedPublicationId: current,
            summary: args.summary ?? "",
          },
          requestId,
        });
        // What this person may do with the proposal, as the review shows it.
        // Advice only: the approval service decides again.
        const review = await proposals.getReview({
          actor,
          proposalId: proposal.id,
        });
        // Not a reviewer ("forbidden"): the proposal waits for an owner. Any
        // other refusal (a draft dependency, a stale base) is the approval's
        // own to name, so it is asked and answers with its clear error.
        const decision =
          review.value.access?.capabilities?.["publication.approve"];
        if (
          decision?.allowed !== true &&
          (!decision || decision.reason === "forbidden")
        )
          return {
            ...(await statusOf(actor, targetId)),
            published: false,
            proposal,
            proposalEtag: review.etag,
            idempotencyKey,
            note: "Submitted for review: an owner of the component or its folder approves it with proposal_approve.",
          };
        let publication;
        try {
          ({ value: publication } = await proposals.approveProposal({
            actor,
            proposalId: proposal.id,
            input: {
              expectedPublicationId: current,
              submittedRevisionId: args.expectedRevisionId,
              comment: args.comment ?? "",
            },
            ifMatch: review.etag,
            idempotencyKey,
            requestId,
          }));
        } catch (error) {
          // Leave nothing half done: withdraw the proposal the approval refused.
          try {
            await proposals.decideProposal({
              actor,
              proposalId: proposal.id,
              input: { decision: "withdraw", comment: "" },
              ifMatch: review.etag,
              requestId,
            });
            state.withdrawn = true;
          } catch {
            // The proposal stays submitted; the approval's refusal is reported.
          }
          throw error;
        }
        return {
          ...(await statusOf(actor, targetId)),
          published: true,
          publication,
          idempotencyKey,
        };
      },
    }),
    tool({
      name: "component_replacements",
      whenNot: "replacing; use component_replace.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`ComponentReplacementReview` (one page, `nextCursor`)",
      operation: "`previewComponentReplacements`",
      example: { documentId: "00000000-0000-4000-8000-000000000002" },
      title: "Find component replacements",
      description:
        "Find catalog occurrences of a published component's catalog entry in the documents you may edit, to replace with the component. One call searches a bounded page of documents: while complete is false, call again with nextCursor and add that page's documents and problems; only the result with complete true (nextCursor null) has searched every document. Present the choices to the user before replacing anything. Returns {componentDocumentId, publicationId, publishedAt, source, reference, documents: [{documentId, title, kind, revisionId, occurrences: [{key, id, title, ref, blocked}]}], problems, complete, nextCursor}.",
      properties: {
        documentId,
        cursor: {
          ...paging().cursor,
          description:
            "nextCursor of the previous page of this component's review; omit for the first page. Expires; on invalid-cursor (also after the component was published again) start again without it.",
        },
      },
      required: ["documentId"],
      run: async ({ actor, args }) => {
        await refuseDocument(actor, args.documentId, "document_read");
        return replacementReview({
          actor,
          components,
          documentId: args.documentId,
          cursor: args.cursor,
        });
      },
    }),
    tool({
      name: "component_replace",
      whenNot: "finding occurrences first; use component_replacements.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
        "request-too-large",
      ],
      result: "`ComponentReplaceResult` (`{written, failed}`)",
      operation: "`replaceComponentOccurrences`",
      example: {
        documentId: "00000000-0000-4000-8000-000000000002",
        publicationId: "00000000-0000-4000-8000-000000000007",
        documents: [
          {
            documentId: "00000000-0000-4000-8000-000000000012",
            revisionId: "00000000-0000-4000-8000-000000000013",
            keys: ["a:1"],
          },
        ],
      },
      title: "Replace with component",
      description:
        "Replace only user-selected catalog occurrences (keys from component_replacements) with the component's reference, pinned to its current publication. Preserves IDs, edges, comments and explicit overrides. Every selected document is checked before any write; then each is saved as its own revision. Report per-document failures. A changed selection or publication is conflict: review again.",
      kind: "write",
      maxBodyBytes: envelope(COMPONENT_REPLACE_BODY_BYTES),
      mapError: replaceError,
      properties: {
        documentId,
        publicationId: contractField(
          "ReplaceComponentOccurrences",
          "publicationId",
          {
            description:
              "publicationId of component_replacements; must still be the component's current publication.",
          },
        ),
        documents: contractField("ReplaceComponentOccurrences", "documents", {
          description:
            "The selected documents: {documentId, revisionId, keys} with revisionId and keys as component_replacements returned them.",
        }),
      },
      required: ["documentId", "publicationId", "documents"],
      run: async ({ actor, args, requestId }) => {
        await refuseDocument(actor, args.documentId, "document_write");
        return components.replace({
          actor,
          documentId: args.documentId,
          input: {
            publicationId: args.publicationId,
            documents: args.documents,
          },
          requestId,
        });
      },
    }),
  ];
}
