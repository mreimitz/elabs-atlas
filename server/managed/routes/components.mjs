import { defineRoutes } from "./table.mjs";
import {
  conflict,
  paginate,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";
import { publicError } from "./transport.mjs";
import { cursorContextFromActor } from "../cursors.mjs";
import { validateManagedModel } from "../projections.mjs";
import { StoreError } from "../store-errors.mjs";

/**
 * Hosted component lifecycle (DG-110 step 1b): local mode's
 * `/api/workspace/components/*` over document IDs and revisions
 * (docs/component-lifecycle.md, docs/managed-platform-contract.md).
 *
 * - GET  /api/v1/documents/{documentId}/component              getComponentStatus
 * - GET  /api/v1/components/matches?view=…[&folderId]           listComponentMatches
 * - POST /api/v1/documents/{documentId}/component/catalog-link  linkComponentCatalog
 * - GET  /api/v1/documents/{documentId}/component/replacements[?cursor]
 *                                                               previewComponentReplacements
 * - POST /api/v1/documents/{documentId}/component/replace       replaceComponentOccurrences
 *
 * Every handler runs over `dependencies.components`; a missing adapter is 503
 * before any Origin, CSRF or body work. The component services authenticate
 * and decide policy in their own transactions; nothing here evaluates policy.
 * Publishing a component is the ordinary proposal and approval (routes/proposals.mjs).
 */

/** Link bodies carry two short strings: 16 KiB. */
export const COMPONENT_LINK_BODY_BYTES = 16 * 1024;
/** Replace bodies: at most 500 documents with up to 1,000 keys each (about 64 bytes per key). */
export const COMPONENT_REPLACE_BODY_BYTES = 1024 * 1024;

/**
 * A replace failure as the result reports it: the public code and message the
 * same failure would have as a save (`writeError`), never internal detail.
 */
export function replaceFailure(error) {
  const { code, message } = publicError(writeError(error));
  return { code, error: message };
}

/** Component failures map as commands; a stale selection is 409 (never 412: no If-Match). */
export function replaceError(error) {
  if (
    error?.name === "StoreError" &&
    ["precondition-failed", "precondition-required"].includes(error.code)
  )
    return conflict();
  return writeError(error);
}

/** Runs a handler over the component adapter as its `reads`/`writes`. */
const over =
  (handler, slot = "reads") =>
  (context) =>
    handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        [slot]: context.dependencies?.components,
      },
    });

const getStatus = protectedRead({}, async ({ actor, params, reads }) => {
  const { value, etag } = await reads.status({
    actor,
    documentId: params.documentId,
  });
  return { body: value, etag };
});

/**
 * One page of the caller's authoring documents (listDocuments of the same
 * view and folder), reduced to its components with their suggestions. The
 * cursor is bound to this route; every component is reauthorized.
 */
const listMatches = protectedRead(
  {
    query: {
      cursor: queryValue.cursor,
      limit: queryValue.limit,
      view: queryValue.oneOf("mine", "shared-drafts"),
      folderId: queryValue.uuid,
    },
    required: ["view"],
  },
  async ({ actor, query, reads }) => {
    const filters = { view: query.view, folderId: query.folderId ?? null };
    const page = await paginate({
      actor,
      reads: reads.listing,
      purpose: "components.matches",
      filters,
      query,
      list: ({ position, limit }) =>
        reads.listing.listDocuments({ actor, ...filters, position, limit }),
    });
    const items = await reads.matches({
      actor,
      documentIds: page.items
        .filter((d) => d.kind === "component")
        .map((d) => d.id),
    });
    return { body: { items, nextCursor: page.nextCursor } };
  },
);

/** Cursor purpose of the replacement review's continuation. */
export const REPLACEMENTS_CURSOR_PURPOSE = "components.replacements";

/**
 * One bounded page of the replacement review, as the route and the hosted MCP
 * tool `component_replacements` answer it. The service reads at most one
 * page budget of candidate documents (`REVIEW_PAGE_DOCUMENTS`,
 * `REVIEW_PAGE_MS` in component-services.mjs) and returns where it stopped;
 * that internal position travels only inside the sealed cursor, which binds
 * the caller (tenant, actor, session, identity evidence), the component
 * (`filters`), the policy version of the page's scans and an expiry. The
 * position itself names the reviewed publication, so a cursor taken before
 * the component was published again is `invalid-cursor`, as is a cursor of
 * another person or for another component. The cursor grants nothing: the
 * service authorizes the component's publication first and every listed
 * document again on every page. `complete` is true exactly when `nextCursor`
 * is null, after every candidate document was examined.
 */
export async function replacementReview({
  actor,
  components,
  documentId,
  cursor,
}) {
  const pagination = components?.listing?.pagination;
  if (
    !pagination ||
    typeof components.replacements !== "function" ||
    typeof components.listing.tenantId !== "string"
  )
    throw new StoreError("unavailable");
  const context = cursorContextFromActor(actor, {
      tenantId: components.listing.tenantId,
    }),
    filters = { documentId };
  const request = pagination.begin({
    purpose: REPLACEMENTS_CURSOR_PURPOSE,
    context,
    filters,
    cursor,
  });
  const page = await components.replacements({
    actor,
    documentId,
    position: request.position,
  });
  const { nextCursor } = pagination.page({
    request,
    context: { ...context, policyVersion: page.policyVersion },
    filters,
    result: {
      items: [],
      exhausted: page.exhausted,
      nextPosition: page.exhausted ? null : page.nextPosition,
    },
  });
  return validateManagedModel("ComponentReplacementReview", {
    ...page.value,
    complete: nextCursor === null,
    nextCursor,
  });
}

const getReplacements = protectedRead(
  { query: { cursor: queryValue.cursor } },
  async ({ actor, params, query, reads }) => ({
    body: await replacementReview({
      actor,
      components: reads,
      documentId: params.documentId,
      cursor: query.cursor,
    }),
  }),
);

const link = protectedWrite(
  { ifMatch: "required" },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.link({
      actor,
      documentId: params.documentId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

const replace = protectedWrite(
  { mapError: replaceError },
  async ({ actor, params, body, requestId, writes }) => ({
    body: await writes.replace({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
    }),
  }),
);

/** Component lifecycle routes (DG-110 step 1b). */
export const componentRoutes = defineRoutes([
  {
    name: "component-status",
    method: "GET",
    path: "/api/v1/documents/{documentId}/component",
    handler: over(getStatus),
  },
  {
    name: "component-matches",
    method: "GET",
    path: "/api/v1/components/matches",
    handler: over(listMatches),
  },
  {
    name: "component-catalog-link",
    method: "POST",
    path: "/api/v1/documents/{documentId}/component/catalog-link",
    maxBodyBytes: COMPONENT_LINK_BODY_BYTES,
    handler: over(link, "writes"),
  },
  {
    name: "component-replacements",
    method: "GET",
    path: "/api/v1/documents/{documentId}/component/replacements",
    handler: over(getReplacements),
  },
  {
    name: "component-replace",
    method: "POST",
    path: "/api/v1/documents/{documentId}/component/replace",
    maxBodyBytes: COMPONENT_REPLACE_BODY_BYTES,
    handler: over(replace, "writes"),
  },
]);

/**
 * The transport adapter `dependencies.components`: the component services
 * plus the read adapter's listing and cursors for the matches page.
 */
export function componentAdapter({ componentServices, reads }) {
  if (
    typeof componentServices?.status !== "function" ||
    typeof reads?.listDocuments !== "function" ||
    !reads.pagination
  )
    throw new Error("Component adapter requires component services and reads.");
  return Object.freeze({
    ...componentServices,
    listing: reads,
  });
}
