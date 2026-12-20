import { defineRoutes } from "./table.mjs";
import {
  UUID,
  invalid,
  protectedRead,
  protectedWrite,
  writeError,
} from "./domain.mjs";
import { TransportError } from "./transport.mjs";
import { MAX_DESIGN_SAMPLES } from "../repositories/design-samples.mjs";

/**
 * DG-222-D presentation contract route: the compiler contract of a published brand template
 * (server/managed/story-contract-services.mjs), by template name and optional version.
 *
 * The handler reads the transport-facing `dependencies.presentationContracts` adapter built by
 * the composition (503 without it). Query: `template` (required, the manifest name
 * `^[a-z][a-z0-9-]*$`, at most 64 characters) and `version` (optional semver); any other or
 * repeated key is 400. A template the caller may not read is the same 404 `not-found` as an
 * unknown one. Reads only, so no CSRF, If-Match or audit; no ETag.
 *
 * DG-228 D3: the six template version operations over the same adapter (each route needs only
 * its own method; 503 without it). Reads: `GET /api/v1/template-publications/{p}/contract`,
 * `GET /api/v1/proposals/{p}/story-contract`, `GET /api/v1/proposals/{p}/template-review`,
 * `GET /api/v1/proposals/{p}/design-impact` (DG-326, any design kind),
 * `GET /api/v1/proposals/{p}/design-preview` (DG-552, the proposed designs as they would look),
 * `GET /api/v1/stories/{d}/template`, `GET /api/v1/stories/{d}/template-migrations/{p}`,
 * `GET /api/v1/design-drafts/{d}/package` (DG-547, the theme package a design draft belongs to),
 * `GET /api/v1/design-drafts/{d}/preview` (DG-552, what a design draft looks like),
 * `GET /api/v1/design-drafts/{d}/impact` (DG-608, how many followers publishing it moves);
 * the write `POST /api/v1/proposals/{p}/template-review-stories` (Origin, CSRF, no If-Match, body
 * `{ documentIds }` with 1 to 5 distinct UUIDs, else 400; 201). `templateError` maps a refused
 * content check (`invalid-content`) to 422 `validation-failed`, a non-author's choice to 403
 * and everything else as a write does (409 `conflict` for a decided proposal or a second
 * choice). DG-552 adds the write `PUT /api/v1/design-drafts/{d}/samples` (Origin, CSRF, no
 * If-Match, body `{ documentIds }` with 0 to 12 distinct UUIDs, else 400; 200), with the same
 * mapping but for its own 403 sentence.
 */
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const VERSION =
  /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

const query = Object.freeze({
  template: (value) => {
    if (!NAME.test(value)) throw invalid();
    return value;
  },
  version: (value) => {
    if (value.length > 64 || !VERSION.test(value)) throw invalid();
    return value;
  },
  // DG-547: the theme package version a story pins (`package-version:`).
  packageVersion: (value) => {
    if (value.length > 64 || !VERSION.test(value)) throw invalid();
    return value;
  },
});

/**
 * Presents `dependencies.presentationContracts` as the read and write service when it has
 * `method`.
 */
function withContracts(handler, method = "contract") {
  return (context) => {
    const contracts = context.dependencies?.presentationContracts;
    const usable = contracts && typeof contracts[method] === "function";
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? contracts : undefined,
        writes: usable ? contracts : undefined,
      },
    });
  };
}

/** DG-228 D3: the template operations' error mapping (see the module comment). */
export function templateError(error) {
  switch (error?.name === "StoreError" ? error.code : undefined) {
    case "invalid-content":
      return new TransportError(
        422,
        "validation-failed",
        "Content failed validation.",
      );
    case "forbidden":
      return new TransportError(
        403,
        "forbidden",
        "Only the person who proposed this template version may choose its review stories.",
      );
    default:
      return writeError(error);
  }
}

/** A DG-228 read over adapter method `method`, called with the path parameters. */
const templateRead = (method) =>
  withContracts(
    protectedRead(
      { mapError: templateError },
      async ({ actor, params, reads }) => ({
        body: await reads[method]({ actor, ...params }),
      }),
    ),
    method,
  );

/**
 * The request body limit of setTemplateReviewStories: `{"documentIds": [5 UUIDs]}` is about
 * 220 bytes, fully \u-escaped under 1.2 KiB. Without a limit the server refuses every body
 * (400 `body-not-supported`), so the route declares one.
 */
export const REVIEW_STORIES_BODY_BYTES = 4 * 1024;

/** The body limit of setDesignSamples: 12 fully \u-escaped UUIDs are about 2.7 KiB. */
export const DESIGN_SAMPLES_BODY_BYTES = 4 * 1024;

/** The ids of a body that is exactly `{ documentIds }`, `min` to `max` distinct UUIDs. */
function documentIdsBody(body, min, max) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !Array.isArray(body.documentIds) ||
    body.documentIds.length < min ||
    body.documentIds.length > max ||
    body.documentIds.some((id) => typeof id !== "string" || !UUID.test(id)) ||
    new Set(body.documentIds).size !== body.documentIds.length
  )
    throw invalid();
  return body.documentIds;
}

const setTemplateReviewStories = withContracts(
  protectedWrite(
    { status: 201, mapError: templateError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.setReviewStories({
        actor,
        proposalId: params.proposalId,
        documentIds: documentIdsBody(body, 1, 5),
        requestId,
      }),
    }),
  ),
  "setReviewStories",
);

const setDesignSamples = withContracts(
  protectedWrite(
    {
      mapError: (error) =>
        error?.name === "StoreError" && error.code === "forbidden"
          ? new TransportError(
              403,
              "forbidden",
              "Only an administrator or a design owner of this section may choose the documents a design is tried out on.",
            )
          : templateError(error),
    },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.setDesignSamples({
        actor,
        documentId: params.documentId,
        documentIds: documentIdsBody(body, 0, MAX_DESIGN_SAMPLES),
        requestId,
      }),
    }),
  ),
  "setDesignSamples",
);

/** GET /api/v1/story-contract (getStoryContract): `StoryContract`. */
const getStoryContract = withContracts(
  protectedRead(
    { query, required: ["template"] },
    async ({ actor, query: q, reads }) => ({
      body: await reads.contract({
        actor,
        template: q.template,
        version: q.version ?? null,
        packageVersion: q.packageVersion ?? null,
      }),
    }),
  ),
);

export const storyContractRoutes = defineRoutes([
  {
    name: "story-contract",
    method: "GET",
    path: "/api/v1/story-contract",
    handler: getStoryContract,
  },
  {
    name: "template-publication-contract",
    method: "GET",
    path: "/api/v1/template-publications/{publicationId}/contract",
    handler: templateRead("publicationContract"),
  },
  {
    name: "proposal-story-contract",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/story-contract",
    handler: templateRead("proposalContract"),
  },
  {
    name: "template-proposal-review",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/template-review",
    handler: templateRead("proposalReview"),
  },
  {
    name: "proposal-design-impact",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/design-impact",
    handler: templateRead("designImpact"),
  },
  {
    name: "proposal-design-preview",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/design-preview",
    handler: templateRead("designPreview"),
  },
  {
    name: "design-draft-package",
    method: "GET",
    path: "/api/v1/design-drafts/{documentId}/package",
    handler: templateRead("draftPackage"),
  },
  {
    name: "design-draft-preview",
    method: "GET",
    path: "/api/v1/design-drafts/{documentId}/preview",
    handler: templateRead("draftPreview"),
  },
  {
    name: "design-draft-impact",
    method: "GET",
    path: "/api/v1/design-drafts/{documentId}/impact",
    handler: templateRead("draftImpact"),
  },
  {
    name: "design-draft-samples",
    method: "PUT",
    path: "/api/v1/design-drafts/{documentId}/samples",
    maxBodyBytes: DESIGN_SAMPLES_BODY_BYTES,
    handler: setDesignSamples,
  },
  {
    name: "template-review-stories",
    method: "POST",
    path: "/api/v1/proposals/{proposalId}/template-review-stories",
    maxBodyBytes: REVIEW_STORIES_BODY_BYTES,
    handler: setTemplateReviewStories,
  },
  {
    name: "story-template-panel",
    method: "GET",
    path: "/api/v1/stories/{documentId}/template",
    handler: templateRead("storyPanel"),
  },
  {
    name: "template-migration-detail",
    method: "GET",
    path: "/api/v1/stories/{documentId}/template-migrations/{publicationId}",
    handler: templateRead("migrationDetail"),
  },
]);
