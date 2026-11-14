import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import {
  invalid,
  paginate,
  protectedDelete,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";

/**
 * Projects over HTTP (DG-260 and DG-261, RS-23 contract §4; x-work-item
 * DG-260, the stage route DG-261):
 *
 * - `GET /api/v1/projects` (listProjects): sealed cursor pages of
 *   `ProjectCard`, newest activity first, with the filters and scopes of
 *   the contract; any other query key is 400.
 * - `GET /api/v1/projects/{documentId}` (getProject): `ProjectResolved`
 *   with the strong `ETag` of that body (DG-338): 304 to a matching
 *   If-None-Match. The edits' If-Match token is the body's `etag`.
 * - `POST /api/v1/projects` (createProject): `CreateProject`, answered 201
 *   `ProjectCreated` with the new document's `ETag`; no If-Match.
 * - `PUT /api/v1/projects/{documentId}` (setProject): `SetProject` with a
 *   required `If-Match`, answered `ProjectResolved` with the new `ETag`.
 * - `GET /api/v1/projects/{documentId}/uses` (listProjectUses): sealed
 *   cursor pages of `DocumentUsedIn`.
 * - `PUT /api/v1/projects/{documentId}/stage` (setProjectStage, DG-261):
 *   `SetProjectStage` with a required `If-Match`, answered
 *   `ProjectResolved` with the new `ETag`; a published Public project is
 *   published at the new revision in the same transaction.
 *
 * DG-262 (x-work-item DG-262), the project page's people flows:
 *
 * - `PUT …/{documentId}/contributors` (setProjectContributors) and
 *   `PUT …/{documentId}/owner` (setProjectOwner): `SetProjectContributors`
 *   / `SetProjectOwner` with a required `If-Match`, answered
 *   `ProjectResolved` with the new `ETag`.
 * - `POST …/{documentId}/applications` (applyToProject): `ApplyToProject`,
 *   answered 201 `Application`; no If-Match.
 * - `GET …/{documentId}/applications` (listApplications): `ApplicationList`,
 *   optionally `?status=`.
 * - `POST …/{documentId}/applications/{applicationId}/decision`
 *   (decideApplication): `DecideApplication`, answered `Application`; no
 *   If-Match (the decision is once only: a decided one is 409).
 * - `PUT` / `DELETE …/{documentId}/follow` (followProject /
 *   unfollowProject): no body and no If-Match, answered `ProjectFollow`.
 *
 * Reads and writes go through `dependencies.projects`
 * (project-services.mjs and used-in-services.mjs), which authorize every
 * item for the caller; nothing here evaluates policy. Writes take the
 * ordinary CSRF, Origin and JSON body checks of `protectedWrite`.
 */
const ADAPTER_METHODS = Object.freeze([
  "listProjects",
  "getProject",
  "createProject",
  "setProject",
  "setProjectStage",
  "projectUses",
  "setProjectContributors",
  "setProjectOwner",
  "applyToProject",
  "listApplications",
  "decideApplication",
  "followProject",
  "unfollowProject",
  "addProjectRelease",
]);

/** The project service methods the adapter forwards (all but `projectUses`). */
const SERVICE_METHODS = ADAPTER_METHODS.filter(
  (name) => name !== "projectUses",
);

/** The longest `q` the list accepts, in UTF-16 units. */
export const PROJECT_QUERY_MAX = 200;
export const PROJECT_BODY_BYTES = 64 * 1024;
/** `{stage, reason}`: a 500-character reason with JSON escapes fits. */
export const PROJECT_STAGE_BODY_BYTES = 8 * 1024;
/** `{note}` or `{decision, comment}`: 1,000 characters with JSON escapes fit. */
export const PROJECT_APPLICATION_BODY_BYTES = 8 * 1024;
/** `{subjects}`: 256 UUIDs fit; `{subject}` too. */
export const PROJECT_PEOPLE_BODY_BYTES = 16 * 1024;

const TYPES = [
  "software",
  "extension",
  "mcp-server",
  "demo",
  "story",
  "research",
  "other",
];
const STAGES = ["planning", "building", "testing", "released", "archived"];

/**
 * - `projects`: `createProjectServices(...)`.
 * - `usedIn`: `createUsedIn(serviceConfig)` (its `projectUses`).
 * - `pagination`, `tenantId`: as the read adapter's.
 */
export function projectAdapter({
  projects,
  usedIn,
  pagination,
  tenantId,
} = {}) {
  if (
    SERVICE_METHODS.some((name) => typeof projects?.[name] !== "function") ||
    typeof usedIn?.projectUses !== "function" ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Project routes require the project services.");
  return Object.freeze({
    tenantId,
    pagination,
    listProjects: (args) => projects.listProjects(args),
    getProject: (args) => projects.getProject(args),
    createProject: (args) => projects.createProject(args),
    setProject: (args) => projects.setProject(args),
    ...Object.fromEntries(
      SERVICE_METHODS.map((name) => [name, (args) => projects[name](args)]),
    ),
    projectUses: (args) => usedIn.projectUses(args),
  });
}

/** Presents `dependencies.projects` as both the read and the write service. */
function withProjects(handler) {
  return (context) => {
    const projects = context.dependencies?.projects;
    const usable =
      projects &&
      ADAPTER_METHODS.every((name) => typeof projects[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? projects : undefined,
        writes: usable ? projects : undefined,
      },
    });
  };
}

/**
 * The project services raise `forbidden` only where the caller already
 * knows the resource: a create in Public › Projects by someone who is not an
 * administrator (that folder is readable by everyone), an edit of a
 * project the caller may read but not edit, and a stage move by a reader
 * who is neither its owner nor a co-owner (DG-261), and, DG-262, a people
 * change by someone who may read the project but not manage it (a
 * hand-over by anyone but its owner or an administrator, a decision by
 * someone not entitled to it). All are 403; everything else maps as for any
 * command.
 */
export function projectError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "This action is not permitted.",
    );
  return writeError(error);
}

const text = (max, pattern) => (value) => {
  if (!value || value.length > max || (pattern && !pattern.test(value)))
    throw invalid();
  return value;
};
const bool = (value) => {
  if (value !== "true" && value !== "false") throw invalid();
  return value === "true";
};

const listProjects = withProjects(
  protectedRead(
    {
      query: {
        q: (value) => {
          if (!value.trim() || value.length > PROJECT_QUERY_MAX)
            throw invalid();
          return value;
        },
        type: queryValue.oneOf(...TYPES),
        // DG-319: a project tag is a folder tag (free text, tag-text.mjs).
        tag: text(40),
        product: queryValue.uuid,
        owner: queryValue.uuid,
        scope: queryValue.oneOf("all", "mine", "contributing", "following"),
        archived: bool,
        stage: queryValue.oneOf(...STAGES),
        cursor: queryValue.cursor,
        limit: queryValue.limit,
      },
      mapError: writeError,
    },
    async ({ actor, query, reads }) => {
      const { cursor, limit, ...filters } = query;
      return {
        body: await paginate({
          actor,
          reads,
          purpose: "projects.list",
          filters,
          query: { cursor, limit },
          list: ({ position, limit: size }) =>
            reads.listProjects({ actor, filters, position, limit: size }),
        }),
      };
    },
  ),
);

/**
 * DG-338 (pages in one hop): a conditional read. The `ETag` is the strong tag of this reader's
 * whole body (`protectedRead` with `conditional`), computed after the service authorized the
 * reader and resolved every reference for them, and a matching `If-None-Match` is 304 with no
 * body; a refused reader gets the refusal. The project edits' `If-Match` token stays the body's
 * `etag` (the document's ETag); this header no longer carries it.
 */
const getProject = withProjects(
  protectedRead(
    { mapError: writeError, conditional: true },
    async ({ actor, params, reads }) => {
      const { value } = await reads.getProject({
        actor,
        documentId: params.documentId,
      });
      return { body: value };
    },
  ),
);

const createProject = withProjects(
  protectedWrite(
    { status: 201, ifMatch: "forbidden", mapError: projectError },
    async ({ actor, body, requestId, writes }) => {
      const { value, etag } = await writes.createProject({
        actor,
        input: body,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

const setProject = withProjects(
  protectedWrite(
    { ifMatch: "required", mapError: projectError },
    async ({ actor, params, body, ifMatch, requestId, writes }) => {
      const { value, etag } = await writes.setProject({
        actor,
        documentId: params.documentId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

const setProjectStage = withProjects(
  protectedWrite(
    { ifMatch: "required", mapError: projectError },
    async ({ actor, params, body, ifMatch, requestId, writes }) => {
      const { value, etag } = await writes.setProjectStage({
        actor,
        documentId: params.documentId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

/** A people command (`contributors`, `owner`) with a required If-Match. */
const peopleWrite = (method) =>
  withProjects(
    protectedWrite(
      { ifMatch: "required", mapError: projectError },
      async ({ actor, params, body, ifMatch, requestId, writes }) => {
        const { value, etag } = await writes[method]({
          actor,
          documentId: params.documentId,
          input: body,
          ifMatch,
          requestId,
        });
        return { body: value, etag };
      },
    ),
  );

const applyToProject = withProjects(
  protectedWrite(
    { status: 201, ifMatch: "forbidden", mapError: projectError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.applyToProject({
        actor,
        documentId: params.documentId,
        input: body,
        requestId,
      }),
    }),
  ),
);

const listApplications = withProjects(
  protectedRead(
    {
      query: {
        status: queryValue.oneOf("open", "approved", "declined", "withdrawn"),
      },
      mapError: writeError,
    },
    async ({ actor, params, query, reads }) => ({
      body: await reads.listApplications({
        actor,
        documentId: params.documentId,
        status: query.status ?? null,
      }),
    }),
  ),
);

const decideApplication = withProjects(
  protectedWrite(
    { ifMatch: "forbidden", mapError: projectError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.decideApplication({
        actor,
        documentId: params.documentId,
        applicationId: params.applicationId,
        input: body,
        requestId,
      }),
    }),
  ),
);

/** `PUT` or `DELETE …/follow`: no body, no If-Match, 200 `ProjectFollow`. */
const follow = (method) =>
  withProjects(
    protectedDelete(
      { ifMatch: "forbidden", mapError: projectError },
      async ({ actor, params, writes }) => ({
        body: await writes[method]({ actor, documentId: params.documentId }),
      }),
    ),
  );

const listProjectUses = withProjects(
  protectedRead(
    { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
    async ({ actor, params, query, reads }) => {
      const filters = { documentId: params.documentId };
      return {
        body: await paginate({
          actor,
          reads,
          purpose: "projects.uses",
          filters,
          query,
          list: ({ position, limit }) =>
            reads.projectUses({
              actor,
              documentId: filters.documentId,
              position,
              limit,
            }),
        }),
      };
    },
  ),
);

export const projectRoutes = defineRoutes([
  {
    name: "projects-list",
    method: "GET",
    path: "/api/v1/projects",
    handler: listProjects,
  },
  {
    name: "projects-create",
    method: "POST",
    path: "/api/v1/projects",
    maxBodyBytes: PROJECT_BODY_BYTES,
    handler: createProject,
  },
  {
    name: "projects-get",
    method: "GET",
    path: "/api/v1/projects/{documentId}",
    handler: getProject,
  },
  {
    name: "projects-set",
    method: "PUT",
    path: "/api/v1/projects/{documentId}",
    maxBodyBytes: PROJECT_BODY_BYTES,
    handler: setProject,
  },
  {
    name: "projects-uses",
    method: "GET",
    path: "/api/v1/projects/{documentId}/uses",
    handler: listProjectUses,
  },
  {
    name: "projects-stage",
    method: "PUT",
    path: "/api/v1/projects/{documentId}/stage",
    maxBodyBytes: PROJECT_STAGE_BODY_BYTES,
    handler: setProjectStage,
  },
  {
    name: "projects-contributors",
    method: "PUT",
    path: "/api/v1/projects/{documentId}/contributors",
    maxBodyBytes: PROJECT_PEOPLE_BODY_BYTES,
    handler: peopleWrite("setProjectContributors"),
  },
  {
    name: "projects-owner",
    method: "PUT",
    path: "/api/v1/projects/{documentId}/owner",
    maxBodyBytes: PROJECT_PEOPLE_BODY_BYTES,
    handler: peopleWrite("setProjectOwner"),
  },
  {
    name: "projects-applications-list",
    method: "GET",
    path: "/api/v1/projects/{documentId}/applications",
    handler: listApplications,
  },
  {
    name: "projects-applications-create",
    method: "POST",
    path: "/api/v1/projects/{documentId}/applications",
    maxBodyBytes: PROJECT_APPLICATION_BODY_BYTES,
    handler: applyToProject,
  },
  {
    name: "projects-applications-decide",
    method: "POST",
    path: "/api/v1/projects/{documentId}/applications/{applicationId}/decision",
    maxBodyBytes: PROJECT_APPLICATION_BODY_BYTES,
    handler: decideApplication,
  },
  {
    name: "projects-follow",
    method: "PUT",
    path: "/api/v1/projects/{documentId}/follow",
    handler: follow("followProject"),
  },
  {
    name: "projects-unfollow",
    method: "DELETE",
    path: "/api/v1/projects/{documentId}/follow",
    handler: follow("unfollowProject"),
  },
]);
