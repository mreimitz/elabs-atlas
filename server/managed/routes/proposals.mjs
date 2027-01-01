import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { validateRequest } from "../service-context.mjs";
import { referenceItemDirective } from "../mcp/document-tools.mjs";
import {
  UUID,
  invalid,
  paginate,
  parseQuery,
  protectedRead,
  protectedWrite,
  queryValue,
  approvalError,
  writeError,
} from "./domain.mjs";

/**
 * Proposals, review and publication over HTTP (DG-76; publication reads
 * also serve DG-58/DG-74). Mounted from `routes/index.mjs`; composition
 * builds `dependencies.proposals = proposalAdapter(...)` over one review
 * service instance and the shared read services and cursors.
 *
 * Nothing here evaluates policy. Every operation goes through
 * `createReviewServices` (submit, decide, approve, proposal read with its
 * ETag) or `createManagedReadServices` (review, publication reads and the
 * policy-filtered scans), which recheck the session (read-only during
 * outage grace), evaluate policy in their own transaction and, for
 * commands, lock, check If-Match and audit in the same transaction.
 * Unknown and unreadable resources are one 404 `not-found`.
 *
 * Owner rules carried by the services: the assigned diagram owner or a
 * folder owner of the target may approve, including their own proposal; the
 * publication, proposal decision, document pointer, idempotency record and
 * audit commit in one transaction. Outside Public, restoring an old
 * revision never publishes; a proposal and approval is the only path to a
 * publication. Inside Public (DG-315, owner decisions 2026-11-04/05) an
 * owner's save or restore publishes itself, through the same self-approved
 * proposal core.
 */

/**
 * Proposal command bodies (CreateProposal, DecisionRequest, ApproveRequest):
 * at most four UUIDs and one text of at most 4,000 characters (at most
 * 24,000 bytes even fully JSON-escaped), plus headroom.
 */
export const PROPOSAL_BODY_BYTES = 64 * 1024;

const ADAPTER_METHODS = Object.freeze([
  "listProposals",
  "submitProposal",
  "getProposal",
  "decideProposal",
  "approveProposal",
  "getProposalSnapshot",
  "getReview",
  "listPublications",
  "getPublication",
  "getPublishedDocument",
  "getPublicationSnapshot",
  "listLibrary",
  "searchDocuments",
]);

/** The read services' `convertCharts` option, present only when asked for. */
const converting = (convertCharts) =>
  convertCharts === true ? { convertCharts } : {};

/**
 * Transport-facing adapter over the policy-checked services.
 *
 * - `reviewServices`: `createReviewServices(config)` (`submit`, `decide`,
 *   `approve`, `proposal`).
 * - `readServices`: `createManagedReadServices(config)` (`review`,
 *   `publication`, `publishedDocument`, `publicationSnapshot`, `scan`).
 * - `pagination`: the public cursor pagination (the read adapter's).
 * - `tenantId`: the configured tenant, bound into every cursor.
 *
 * List methods return the service scan's internal page unchanged, including
 * the `policyVersion` its own read transaction evaluated, which `paginate`
 * binds into the next cursor and checks against the presented one.
 *
 * ETags on reads: the proposal ETag comes from `reviewServices.proposal`.
 * The review and the proposal snapshot come from `readServices.review`,
 * which reports no version, so their ETag is read first, in its own
 * transaction, and the body second. The ETag can therefore only be older
 * than (or equal to) the state the body shows, never newer: a decision that
 * lands in between makes the ETag stale (412), it never lets a client act
 * on a state it has not seen.
 */
export function proposalAdapter({
  reviewServices,
  readServices,
  reconcileServices,
  whiteboardCombineServices,
  pagination,
  tenantId,
  resolution,
} = {}) {
  if (
    !["submit", "decide", "approve", "proposal"].every(
      (name) => typeof reviewServices?.[name] === "function",
    ) ||
    ![
      "review",
      "publication",
      "publishedDocument",
      "publicationSnapshot",
      "scan",
      "search",
    ].every((name) => typeof readServices?.[name] === "function") ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId ||
    (reconcileServices !== undefined &&
      typeof reconcileServices?.reconcile !== "function") ||
    (whiteboardCombineServices !== undefined &&
      (typeof whiteboardCombineServices?.preview !== "function" ||
        typeof whiteboardCombineServices?.combine !== "function")) ||
    (resolution !== undefined &&
      typeof resolution?.proposalStalePins !== "function")
  )
    throw new Error("Invalid managed proposal adapter configuration.");
  const proposalEtag = async ({ actor, proposalId }) =>
    (await reviewServices.proposal({ actor, proposalId })).etag;
  return Object.freeze({
    tenantId,
    pagination,
    // view=mine: the caller's own proposals. view=reviewable: proposals
    // whose current reviewer the caller is (policy `reviewer: true` per
    // candidate), submitted ones unless another status is asked for.
    listProposals: ({ actor, view, status, position, limit }) =>
      readServices.scan({
        actor,
        collection: "proposals",
        filters:
          view === "reviewable"
            ? { reviewer: true, status: status ?? "submitted" }
            : { authorId: actor.id, ...(status ? { status } : {}) },
        position,
        limit,
      }),
    // idempotencyKey (DG-343, MCP proposal_submit only; the POST route
    // passes none): a safe retry replays the first proposal.
    submitProposal: async ({ actor, input, requestId, idempotencyKey }) => ({
      value: await reviewServices.submit({
        actor,
        input,
        requestId,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }),
    }),
    getProposal: ({ actor, proposalId }) =>
      reviewServices.proposal({ actor, proposalId }),
    decideProposal: ({ actor, proposalId, input, ifMatch, requestId }) =>
      reviewServices.decide({ actor, proposalId, input, ifMatch, requestId }),
    approveProposal: ({
      actor,
      proposalId,
      input,
      ifMatch,
      idempotencyKey,
      requestId,
    }) =>
      reviewServices.approve({
        actor,
        proposalId,
        input,
        ifMatch,
        idempotencyKey,
        requestId,
      }),
    // Optional (DG-76 step 5): without reconcile services the route is 503.
    ...(reconcileServices
      ? {
          reconcileProposal: ({
            actor,
            proposalId,
            input,
            ifMatch,
            requestId,
          }) =>
            reconcileServices.reconcile({
              actor,
              proposalId,
              input,
              ifMatch,
              requestId,
            }),
        }
      : {}),
    // Optional (DG-567): without whiteboard combine services both routes are 503.
    ...(whiteboardCombineServices
      ? {
          getWhiteboardCombine: async ({ actor, proposalId }) => {
            const etag = await proposalEtag({ actor, proposalId });
            const value = await whiteboardCombineServices.preview({
              actor,
              proposalId,
            });
            return { value, etag };
          },
          combineWhiteboard: ({
            actor,
            proposalId,
            input,
            ifMatch,
            idempotencyKey,
            requestId,
          }) =>
            whiteboardCombineServices.combine({
              actor,
              proposalId,
              input,
              ifMatch,
              ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
              requestId,
            }),
        }
      : {}),
    // Optional (DG-611): without the folder design-system publish the route is 503. The body
    // names the package draft revision; the package is both the target and the submitted document.
    ...(typeof reviewServices.publishFolderSystem === "function"
      ? {
          publishFolderSystem: ({
            actor,
            systemId,
            input,
            idempotencyKey,
            requestId,
          }) =>
            reviewServices.publishFolderSystem({
              actor,
              input: {
                ...input,
                targetDocumentId: systemId,
                submittedDocumentId: systemId,
              },
              idempotencyKey,
              requestId,
            }),
        }
      : {}),
    // Optional (DG-315): without a merge preview the route is 503.
    ...(typeof reviewServices.mergePreview === "function"
      ? {
          getProposalMerge: async ({ actor, proposalId }) => {
            const etag = await proposalEtag({ actor, proposalId });
            const { value } = await reviewServices.mergePreview({
              actor,
              proposalId,
            });
            return { value, etag };
          },
        }
      : {}),
    // Optional (DG-557): without it the route is 503.
    ...(typeof reviewServices.proposalCharts === "function"
      ? {
          getProposalCharts: ({ actor, proposalId, from }) =>
            reviewServices.proposalCharts({
              actor,
              proposalId,
              ...(from === undefined ? {} : { from }),
            }),
        }
      : {}),
    // `convertCharts` (DG-557) from the routes a person reads through; a
    // caller that saves what it reads leaves it out and gets the stored text.
    getProposalSnapshot: async ({ actor, proposalId, convertCharts }) => {
      const etag = await proposalEtag({ actor, proposalId });
      const review = await readServices.review({
        actor,
        proposalId,
        ...converting(convertCharts),
      });
      return { value: review.submitted, etag };
    },
    getReview: async ({ actor, proposalId, convertCharts }) => {
      const etag = await proposalEtag({ actor, proposalId });
      const value = await readServices.review({
        actor,
        proposalId,
        ...converting(convertCharts),
      });
      // DG-469: a document proposal's pins older than their head, as this reader reads them
      // (document-resolution.mjs `proposalStalePins`, authorized as the review). Optional: an
      // adapter without the resolution lists none.
      const stalePins = resolution
        ? await resolution.proposalStalePins({ actor, proposalId })
        : [];
      return {
        value: stalePins.length ? { ...value, stalePins } : value,
        etag,
      };
    },
    listPublications: ({ actor, documentId, position, limit }) =>
      readServices.scan({
        actor,
        collection: "publication-history",
        filters: { documentId },
        position,
        limit,
      }),
    getPublication: ({ actor, publicationId }) =>
      readServices.publication({ actor, publicationId }),
    getPublishedDocument: ({ actor, documentId, convertCharts }) =>
      readServices.publishedDocument({
        actor,
        documentId,
        ...converting(convertCharts),
      }),
    getPublicationSnapshot: ({ actor, publicationId, convertCharts }) =>
      readServices.publicationSnapshot({
        actor,
        publicationId,
        ...converting(convertCharts),
      }),
    // `filters`: optional `folderId` (a folder read first) and `query`
    // (title text); see listLibrary below.
    listLibrary: ({ actor, filters = {}, position, limit }) =>
      readServices.scan({
        actor,
        collection: "library",
        filters,
        position,
        limit,
      }),
    // DG-111 step 6: full-text search; see searchDocuments below. DG-284
    // (Q7): `titleOnly` keeps the documents whose title alone matches.
    searchDocuments: ({ actor, filters, position, limit }) =>
      readServices.search({
        actor,
        query: filters.query,
        ...(filters.titleOnly === true ? { titleOnly: true } : {}),
        // The MCP find's kinds, folder scope, folder paths and no comment
        // search (never set by the route; since DG-481 find sends them with
        // a ranked search). The old search's second pass
        // (`withoutTitleHits`, `excludeIds`) has no caller since DG-481.
        ...(Array.isArray(filters.kinds) ? { kinds: filters.kinds } : {}),
        ...(typeof filters.withinFolderId === "string"
          ? { withinFolderId: filters.withinFolderId }
          : {}),
        ...(filters.folderPaths === true ? { folderPaths: true } : {}),
        ...(filters.withoutTitleHits === true
          ? { withoutTitleHits: true }
          : {}),
        ...(Array.isArray(filters.excludeIds)
          ? { excludeIds: filters.excludeIds }
          : {}),
        ...(filters.withoutComments === true ? { withoutComments: true } : {}),
        // DG-480: the route's ranked search and its arguments (contract 3).
        ...(filters.ranked === true
          ? {
              ranked: true,
              ...Object.fromEntries(
                RANKED_FILTERS.filter((key) => filters[key] !== undefined).map(
                  (key) => [key, filters[key]],
                ),
              ),
            }
          : {}),
        position,
        limit,
      }),
  });
}

/** DG-480: the ranked search's arguments the route passes on as given. */
const RANKED_FILTERS = Object.freeze([
  "objective",
  "mode",
  "literal",
  "typing",
  "partTypes",
  "target",
  "area",
  "tags",
  "dateField",
  "from",
  "to",
  "sort",
]);

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/**
 * Presents `dependencies.proposals` as the shared wrappers' service for
 * `slot`, so their ordered checks (cookie 401, then services 503, then CSRF,
 * identity, parameters, headers) apply unchanged and a missing or incomplete
 * adapter fails closed as 503. The proposal routes never fall back to the
 * read or write adapters.
 */
function withProposals(slot, handler) {
  return (context) => {
    const proposals = context.dependencies?.proposals;
    const usable =
      proposals &&
      ADAPTER_METHODS.every((name) => typeof proposals[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        [slot]: usable ? proposals : undefined,
      },
    });
  };
}

const page = { cursor: queryValue.cursor, limit: queryValue.limit };

/**
 * GET /api/v1/proposals?view=mine|reviewable[&status] (listProposals).
 * `mine` lists the caller's own proposals, optionally of one status.
 * `reviewable` lists the proposals the caller may decide now: those whose
 * target's folder the caller currently owns or whose target the caller is
 * the assigned owner of, their own included only on that ground. Its status
 * defaults to `submitted`. Each candidate is authorized by the policy
 * (`proposal.read` with `reviewer: true`), so hidden proposals add neither
 * items nor counts, and the cursor binds the effective view and status.
 */
const listProposals = withProposals(
  "reads",
  protectedRead(
    {
      query: {
        ...page,
        view: queryValue.oneOf("mine", "reviewable"),
        status: queryValue.oneOf(
          "submitted",
          "changes-requested",
          "rejected",
          "withdrawn",
          "approved",
        ),
      },
      required: ["view"],
    },
    async ({ actor, query, reads: proposals }) => {
      const status =
        query.status ?? (query.view === "reviewable" ? "submitted" : null);
      const filters = { view: query.view, status };
      return {
        body: await paginate({
          actor,
          reads: proposals,
          purpose: "proposals.list",
          filters,
          query,
          list: ({ position, limit }) =>
            proposals.listProposals({
              actor,
              view: query.view,
              status: status ?? undefined,
              position,
              limit,
            }),
        }),
      };
    },
  ),
);

/**
 * POST /api/v1/proposals (submitProposal): strict CreateProposal. 201
 * Proposal, no ETag (the contract declares none; a client reads the
 * proposal for the If-Match of a decision or approval). A changed target
 * publication is 409.
 */
const submitProposal = withProposals(
  "writes",
  protectedWrite(
    { status: 201 },
    async ({ actor, body, requestId, writes: proposals }) => {
      const { value } = await proposals.submitProposal({
        actor,
        input: body,
        requestId,
      });
      return { body: value };
    },
  ),
);

/** GET /api/v1/proposals/{proposalId} (getProposal): ReviewProposal + ETag. */
const getProposal = withProposals(
  "reads",
  protectedRead({}, async ({ actor, params, reads: proposals }) => {
    const { value, etag } = await proposals.getProposal({
      actor,
      proposalId: params.proposalId,
    });
    return { body: value, etag };
  }),
);

/**
 * POST /api/v1/proposals/{proposalId}/decision (decideProposal): strict
 * DecisionRequest (withdraw by the author; reject or request-changes by a
 * current reviewer) under the proposal If-Match. 200 ReviewProposal with
 * the new proposal ETag. The shared diagram is never modified.
 */
const decideProposal = withProposals(
  "writes",
  protectedWrite(
    { ifMatch: "required" },
    async ({ actor, params, body, ifMatch, requestId, writes: proposals }) => {
      const { value, etag } = await proposals.decideProposal({
        actor,
        proposalId: params.proposalId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

/**
 * POST /api/v1/proposals/{proposalId}/reconcile (reconcileProposal): strict
 * ReconcileProposal `{expectedRevisionId}` under the proposal If-Match. The
 * author's stale proposal is merged three ways (pinned base, submitted
 * snapshot, current publication); a clean result becomes a new revision of
 * the author's private copy, conflicts are returned and nothing is written.
 * 200 ProposalReconciliation without an ETag (the proposal is unchanged).
 * An adapter without `reconcileProposal` is 503.
 */
const reconcileProposal = (context) => {
  const proposals = context.dependencies?.proposals;
  const usable =
    proposals &&
    typeof proposals.reconcileProposal === "function" &&
    ADAPTER_METHODS.every((name) => typeof proposals[name] === "function");
  return protectedWrite(
    { ifMatch: "required" },
    async ({ actor, params, body, ifMatch, requestId, writes }) => ({
      body: await writes.reconcileProposal({
        actor,
        proposalId: params.proposalId,
        input: body,
        ifMatch,
        requestId,
      }),
    }),
  )({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes: usable ? proposals : undefined,
    },
  });
};

/**
 * GET /api/v1/proposals/{proposalId}/whiteboard-combine (getWhiteboardCombine, DG-567): the
 * author's preview of combining a stale whiteboard proposal with the board Public holds now,
 * with the proposal ETag (read first). An adapter without `getWhiteboardCombine` is 503.
 */
const getWhiteboardCombine = (context) => {
  const proposals = context.dependencies?.proposals;
  const usable =
    proposals &&
    typeof proposals.getWhiteboardCombine === "function" &&
    ADAPTER_METHODS.every((name) => typeof proposals[name] === "function");
  return protectedRead({}, async ({ actor, params, reads }) => {
    const { value, etag } = await reads.getWhiteboardCombine({
      actor,
      proposalId: params.proposalId,
    });
    return { body: value, etag };
  })({
    ...context,
    dependencies: {
      ...context.dependencies,
      reads: usable ? proposals : undefined,
    },
  });
};

/**
 * POST /api/v1/proposals/{proposalId}/whiteboard-combine (combineWhiteboardProposal, DG-567):
 * strict CombineWhiteboardProposal `{expectedRevisionId, resolutions}` under the stale
 * proposal's If-Match, with an optional Idempotency-Key. 200 WhiteboardCombination: combined
 * and proposed again (the stale proposal withdrawn, in one transaction), or the open conflicts
 * with nothing written. An adapter without `combineWhiteboard` is 503.
 */
const combineWhiteboardProposal = (context) => {
  const proposals = context.dependencies?.proposals;
  const usable =
    proposals &&
    typeof proposals.combineWhiteboard === "function" &&
    ADAPTER_METHODS.every((name) => typeof proposals[name] === "function");
  return protectedWrite(
    { ifMatch: "required", idempotency: "optional" },
    async ({
      actor,
      params,
      body,
      ifMatch,
      idempotencyKey,
      requestId,
      writes,
    }) => ({
      body: await writes.combineWhiteboard({
        actor,
        proposalId: params.proposalId,
        input: body,
        ifMatch,
        idempotencyKey,
        requestId,
      }),
    }),
  )({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes: usable ? proposals : undefined,
    },
  });
};

/**
 * POST /api/v1/design-systems/{systemId}/publish (publishFolderDesignSystem, DG-611, owner
 * decision 2026-12-19): strict PublishFolderDesignSystem `{submittedRevisionId,
 * expectedPublicationId, summary}` for a design system in a Personal or team folder, with a
 * required Idempotency-Key and no If-Match (nothing was submitted yet, so there is no proposal
 * ETag to name). The review service submits the package draft to itself and approves it in one
 * transaction; who may is the policy's reviewer rule (whoever may edit every changed member's
 * folder, and its folder unless they are its owner of record; a changed member always needs edit
 * rights on its folder). 201 PublicPublication with the approved proposal's ETag;
 * an official or Public package is 400. An adapter without `publishFolderSystem` is 503.
 */
const publishFolderDesignSystem = (context) => {
  const proposals = context.dependencies?.proposals;
  const usable =
    proposals &&
    typeof proposals.publishFolderSystem === "function" &&
    ADAPTER_METHODS.every((name) => typeof proposals[name] === "function");
  return protectedWrite(
    {
      status: 201,
      ifMatch: "forbidden",
      idempotency: "required",
      mapError: approvalError,
    },
    async ({ actor, params, body, idempotencyKey, requestId, writes }) => {
      const { value, etag } = await writes.publishFolderSystem({
        actor,
        systemId: params.systemId,
        input: validateRequest("PublishFolderDesignSystem", body),
        idempotencyKey,
        requestId,
      });
      return { body: value, etag };
    },
  )({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes: usable ? proposals : undefined,
    },
  });
};

/**
 * Approval command wrapper. The same order as `protectedWrite`, except that
 * this is the one command that requires `Idempotency-Key`:
 *
 * 1. session cookie (absent 401 before any service);
 * 2. identity and proposal adapter present, route body limit set (else 503);
 * 3. exact Origin plus session-bound `X-CSRF-Token` (403 `csrf-invalid`);
 * 4. identity recheck;
 * 5. canonical UUID path parameter and an empty query (400);
 * 6. `If-Match` present (absent 428; format and freshness are the
 *    service's: malformed 400, stale 412), then exactly one canonical
 *    lowercase UUID `Idempotency-Key` (absent or malformed 400);
 * 7. JSON content type and the byte-bounded body;
 * 8. the review service, which authorizes, replays a stored same-payload
 *    result before evaluating the now-stale precondition, refuses a
 *    different payload under the same key (409) and otherwise publishes
 *    atomically.
 *
 * 201 PublicPublication with the approved proposal's ETag; a replay answers
 * the same body and ETag.
 */
function protectedApprove(run) {
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, proposals } = dependencies ?? {};
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      !proposals ||
      !ADAPTER_METHODS.every((name) => typeof proposals[name] === "function") ||
      !Number.isSafeInteger(bodyLimit)
    )
      throw unavailable();
    try {
      const actor = await identity.authenticateUnsafe({
        origin: singleHeader(req, "origin"),
        sessionToken: cookies.session,
        csrfToken: singleHeader(req, "x-csrf-token"),
      });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      parseQuery(req.url);
      const precondition = singleHeader(req, "if-match");
      if (precondition === undefined)
        throw writeError({ name: "StoreError", code: "precondition-required" });
      const idempotencyKey = singleHeader(req, "idempotency-key");
      if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey))
        throw invalid();
      requireJsonContentType(req);
      const body = await readJsonBody(req, bodyLimit);
      const auditRequestId = randomUUID();
      const result = await run({
        actor,
        params,
        body,
        ifMatch: precondition,
        idempotencyKey,
        requestId: auditRequestId,
        proposals,
      });
      if (logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      res.setHeader("ETag", result.etag);
      json(req, res, 201, result.body);
    } catch (error) {
      const mapped = approvalError(error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

/** POST /api/v1/proposals/{proposalId}/approve (approveProposal). */
const approveProposal = protectedApprove(
  async ({
    actor,
    params,
    body,
    ifMatch,
    idempotencyKey,
    requestId,
    proposals,
  }) => {
    const {
      value,
      etag,
      migrationReport,
      designMigrationReport,
      namesWritten,
    } = await proposals.approveProposal({
      actor,
      proposalId: params.proposalId,
      input: body,
      ifMatch,
      idempotencyKey,
      requestId,
    });
    // DG-222-D: a brand template's major publication carries its migration report; DG-326: a
    // theme's or document design's carries its own.
    return {
      body: {
        ...value,
        ...(migrationReport ? { migrationReport } : {}),
        ...(designMigrationReport ? { designMigrationReport } : {}),
        ...(namesWritten ? { namesWritten } : {}),
      },
      etag,
    };
  },
);

/**
 * GET /api/v1/proposals/{proposalId}/snapshot (getProposalSnapshot): the
 * submitted RenderSnapshot under proposal scope. It grants no access to the
 * private submitted document or its history. DG-338: conditional, under the
 * tag of this reader's body. That replaces the proposal ETag it carried: the
 * snapshot's parts vary by reader and change without the proposal's version,
 * so the proposal ETag never validated this body; decisions keep taking the
 * proposal ETag from the proposal or its review.
 */
const getProposalSnapshot = withProposals(
  "reads",
  protectedRead(
    { conditional: true },
    async ({ actor, params, reads: proposals }) => {
      const { value } = await proposals.getProposalSnapshot({
        actor,
        proposalId: params.proposalId,
        convertCharts: true,
      });
      return { body: value };
    },
  ),
);

/**
 * GET /api/v1/proposals/{proposalId}/review (getReview): Review (proposal,
 * submitted and base snapshots, comparison, access) with the proposal ETag.
 */
const getReview = withProposals(
  "reads",
  protectedRead({}, async ({ actor, params, reads: proposals }) => {
    const { value, etag } = await proposals.getReview({
      actor,
      proposalId: params.proposalId,
      convertCharts: true,
    });
    return { body: value, etag };
  }),
);

/**
 * GET /api/v1/proposals/{proposalId}/merge (getProposalMerge, DG-315): the
 * ProposalMerge with the proposal ETag (read first, as for the review):
 * whether a stale suggestion merges cleanly with the target's current
 * publication, with the merged text and its diff, or the clashes. An
 * adapter without `getProposalMerge` is 503.
 */
const getProposalMerge = (context) => {
  const proposals = context.dependencies?.proposals;
  const usable =
    proposals &&
    typeof proposals.getProposalMerge === "function" &&
    ADAPTER_METHODS.every((name) => typeof proposals[name] === "function");
  return protectedRead({}, async ({ actor, params, reads }) => {
    const { value, etag } = await reads.getProposalMerge({
      actor,
      proposalId: params.proposalId,
    });
    return { body: value, etag };
  })({
    ...context,
    dependencies: {
      ...context.dependencies,
      reads: usable ? proposals : undefined,
    },
  });
};

/** The `from` of a charts read (DG-557): a position in the answer before. */
export function chartPosition(value) {
  if (!/^(0|[1-9][0-9]{0,4})$/.test(value)) throw invalid();
  return Number(value);
}

/**
 * GET /api/v1/proposals/{proposalId}/charts (getProposalCharts, DG-557): the
 * charts an approval of a submitted proposal would publish or show, for its
 * reviewers and its author. Without an ETag: what it answers changes with
 * the charts, not with the proposal. An adapter without `getProposalCharts`
 * is 503.
 */
const getProposalCharts = (context) => {
  const proposals = context.dependencies?.proposals;
  return protectedRead(
    { query: { from: chartPosition } },
    async ({ actor, params, query, reads }) => ({
      body: await reads.getProposalCharts({
        actor,
        proposalId: params.proposalId,
        from: query.from,
      }),
    }),
  )({
    ...context,
    dependencies: {
      ...context.dependencies,
      reads:
        typeof proposals?.getProposalCharts === "function" &&
        ADAPTER_METHODS.every((name) => typeof proposals[name] === "function")
          ? proposals
          : undefined,
    },
  });
};

/**
 * GET /api/v1/documents/{documentId}/publications (listPublications): the
 * readable publication history of one governed document. The scan first
 * authorizes `publication.read` on the document's current publication, so
 * an unknown, unpublished or unreadable document is the same 404 before any
 * publication candidate is read or charged.
 */
const listPublications = withProposals(
  "reads",
  protectedRead(
    { query: page },
    async ({ actor, params, query, reads: proposals }) => ({
      body: await paginate({
        actor,
        reads: proposals,
        purpose: "publications.list",
        filters: { documentId: params.documentId },
        query,
        list: ({ position, limit }) =>
          proposals.listPublications({
            actor,
            documentId: params.documentId,
            position,
            limit,
          }),
      }),
    }),
  ),
);

/** GET /api/v1/publications/{publicationId} (getPublication). No ETag. */
const getPublication = withProposals(
  "reads",
  protectedRead({}, async ({ actor, params, reads: proposals }) => ({
    body: await proposals.getPublication({
      actor,
      publicationId: params.publicationId,
    }),
  })),
);

/**
 * GET /api/v1/publications/{publicationId}/snapshot. DG-338: conditional, under
 * the tag of this reader's body (parts and access model vary by reader).
 */
const getPublicationSnapshot = withProposals(
  "reads",
  protectedRead(
    { conditional: true },
    async ({ actor, params, reads: proposals }) => ({
      body: await proposals.getPublicationSnapshot({
        actor,
        publicationId: params.publicationId,
        convertCharts: true,
      }),
    }),
  ),
);

/**
 * GET /api/v1/documents/{documentId}/published (getPublishedDocument): the
 * current publication of a governed document. A document without a
 * publication is the same 404 as an unknown or unreadable one. DG-338:
 * conditional, under the tag of this reader's body.
 */
const getPublishedDocument = withProposals(
  "reads",
  protectedRead(
    { conditional: true },
    async ({ actor, params, reads: proposals }) => ({
      body: await proposals.getPublishedDocument({
        actor,
        documentId: params.documentId,
        convertCharts: true,
      }),
    }),
  ),
);

/**
 * The `query` of listLibrary: at most 256 code points as sent, matched
 * trimmed; nothing left after trimming, or a control character in what is
 * left, is 400.
 */
const libraryQuery = (value) => {
  const text = value.trim();
  if (
    [...value].length > 256 ||
    !text ||
    Array.from(text).some((c) => c < " " || c === "\u007f")
  )
    throw invalid();
  return text;
};

/**
 * GET /api/v1/library[?folderId][&query] (listLibrary): current publications
 * the caller may read. `folderId` keeps the documents directly in that
 * folder; it is a read of the folder first, so an unknown or unreadable
 * folder is 404 before any candidate is read. `query` keeps the documents
 * whose shown title contains the trimmed text, ignoring case; it is matched
 * only against already authorized items, never as a candidate filter. Every
 * item is still authorized one by one; a continuation is bound to both
 * filters.
 */
const listLibrary = withProposals(
  "reads",
  protectedRead(
    {
      query: { ...page, folderId: queryValue.uuid, query: libraryQuery },
    },
    async ({ actor, query, reads: proposals }) => {
      // Only the filters sent, so an unfiltered cursor keeps its binding.
      const filters = {
        ...(query.folderId === undefined ? {} : { folderId: query.folderId }),
        ...(query.query === undefined ? {} : { query: query.query }),
      };
      return {
        body: await paginate({
          actor,
          reads: proposals,
          purpose: "library.list",
          filters,
          query,
          list: ({ position, limit }) =>
            proposals.listLibrary({ actor, filters, position, limit }),
        }),
      };
    },
  ),
);

/** At most this many words in a search query (`SEARCH_MAX_WORDS` of the engine). */
export const SEARCH_MAX_WORDS = 16;

/**
 * The `query` of searchDocuments: at most 256 code points as sent, matched
 * trimmed, at most 16 whitespace-separated words; nothing left is 400.
 */
const searchQuery = (value) => {
  const text = value.trim();
  if (
    [...value].length > 256 ||
    !text ||
    text.split(/\s+/).length > SEARCH_MAX_WORDS
  )
    throw invalid();
  return text;
};

/**
 * GET /api/v1/search?query= (searchDocuments, DG-111 step 6): the documents
 * whose current text the caller may read and that match every query word in
 * their title, node ids, references, icons, titles, subtitles or
 * descriptions. Each candidate is authorized in the server before its text
 * is matched: the head revision for a person who may author it, otherwise
 * the current publication for a person who may read it. A continuation is
 * bound to the query. The first page also lists, as `comments`, the comment
 * threads the caller may read whose text holds every word (DG-216).
 *
 * DG-284 (owner decision Q7, 2026-10-31): `titleOnly=true` keeps only the
 * documents whose authorized title alone holds every word, under the same
 * authorization, and carries no comments; the cursor is bound to it. A client
 * reads every title hit this way before ranking, so a title hit is never lost
 * past the pages it reads of the whole search.
 *
 * DG-480 (RS-38 contract 3): the route asks for the ranked search. Its
 * arguments (objective, mode, literal, typing, partTypes, target, area,
 * tags, dateField, from, to, sort, kinds, withinFolderId) are bound into the
 * cursor with the query; a page holds at most 50 hits whatever `limit`
 * asks for. The answer adds the stage that answered, the correction, the
 * bounds reached and, on a first page, the counts, the timeline and the tag
 * counts; `indexed` is false while the part index is not built and the old
 * search answers. An objective `reference` item carries the directive the
 * picker writes.
 */
/** A comma list of 1 to `max` distinct non-empty values, each passing `ok`. */
const commaList = (max, ok) => (value) => {
  const items = value.split(",").map((item) => item.trim());
  if (
    items.length < 1 ||
    items.length > max ||
    new Set(items).size !== items.length ||
    items.some((item) => !item || !ok(item))
  )
    throw invalid();
  return items;
};
/** A bounded text value (dates are checked by the search service). */
const shortText = (max) => (value) => {
  if (!value || [...value].length > max) throw invalid();
  return value;
};
const searchFlag = queryValue.oneOf("true", "false");

/**
 * DG-480: the directive that inserts a reference item, as the MCP find
 * writes it. DG-515 (RS-38 contract 3, section 3): the part's own line (an
 * element's `::element` with `node`, a section's `::include` or story
 * `::section` with `section`, a step's `::story` with `step`, a scene's
 * `::scene`), else its document's (`referenceItemDirective`), in the bytes
 * the reference picker writes for the same choice.
 */
const referenceDirective = (item) => referenceItemDirective(item);

/** DG-480: the answer fields a ranked search adds to the page. */
const SEARCH_EXTRAS = Object.freeze([
  "comments",
  "stage",
  "corrected",
  "capped",
  "partial",
  "counts",
  "timeline",
  "tagCounts",
  "indexed",
]);

const searchDocuments = withProposals(
  "reads",
  protectedRead(
    {
      query: {
        ...page,
        query: searchQuery,
        titleOnly: searchFlag,
        typing: searchFlag,
        literal: searchFlag,
        objective: queryValue.oneOf("find", "jump", "reference"),
        mode: queryValue.oneOf("all", "any"),
        area: queryValue.oneOf("public", "shared", "personal"),
        dateField: queryValue.oneOf("updated", "created"),
        sort: queryValue.oneOf("relevance", "updated"),
        from: shortText(64),
        to: shortText(64),
        kinds: commaList(16, (kind) => /^[a-z][a-z0-9-]{0,63}$/.test(kind)),
        partTypes: commaList(16, (type) => /^[a-z]{1,32}$/.test(type)),
        tags: commaList(8, (tag) => [...tag].length <= 160),
        withinFolderId: queryValue.uuid,
        // DG-515: the document a reference goes into (objective reference).
        target: queryValue.uuid,
      },
    },
    async ({ actor, query, reads: proposals }) => {
      if (query.query === undefined) throw invalid();
      // Only the arguments sent, so a cursor is bound to exactly them.
      const filters = { query: query.query, ranked: true };
      for (const key of ["titleOnly", "typing", "literal"])
        if (query[key] === "true") filters[key] = true;
      for (const key of [
        "objective",
        "mode",
        "area",
        "dateField",
        "sort",
        "from",
        "to",
        "kinds",
        "partTypes",
        "tags",
        "withinFolderId",
        "target",
      ])
        if (query[key] !== undefined) filters[key] = query[key];
      // DG-216 and DG-480: the fields the service adds beside the page.
      let extras = {};
      const body = await paginate({
        actor,
        reads: proposals,
        purpose: "documents.search",
        filters,
        query,
        list: async ({ position, limit }) => {
          const answer = await proposals.searchDocuments({
            actor,
            filters,
            position,
            limit,
          });
          extras = {};
          for (const key of SEARCH_EXTRAS)
            if (answer[key] !== undefined) extras[key] = answer[key];
          const { items, nextPosition, exhausted, policyVersion } = answer;
          return { items, nextPosition, exhausted, policyVersion };
        },
      });
      if (filters.objective === "reference")
        body.items = body.items.map((item) => {
          const directive = referenceDirective(item);
          return directive ? { ...item, directive } : item;
        });
      return { body: { ...body, ...extras } };
    },
  ),
);

/** Proposal, review and publication routes (DG-76). */
export const proposalRoutes = defineRoutes([
  {
    name: "proposals-list",
    method: "GET",
    path: "/api/v1/proposals",
    handler: listProposals,
  },
  {
    name: "proposals-submit",
    method: "POST",
    path: "/api/v1/proposals",
    maxBodyBytes: PROPOSAL_BODY_BYTES,
    handler: submitProposal,
  },
  {
    name: "proposals-get",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}",
    handler: getProposal,
  },
  {
    name: "proposals-decide",
    method: "POST",
    path: "/api/v1/proposals/{proposalId}/decision",
    maxBodyBytes: PROPOSAL_BODY_BYTES,
    handler: decideProposal,
  },
  {
    name: "proposals-approve",
    method: "POST",
    path: "/api/v1/proposals/{proposalId}/approve",
    maxBodyBytes: PROPOSAL_BODY_BYTES,
    handler: approveProposal,
  },
  {
    name: "proposals-reconcile",
    method: "POST",
    path: "/api/v1/proposals/{proposalId}/reconcile",
    maxBodyBytes: PROPOSAL_BODY_BYTES,
    handler: reconcileProposal,
  },
  {
    name: "proposals-snapshot",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/snapshot",
    handler: getProposalSnapshot,
  },
  {
    name: "proposals-review",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/review",
    handler: getReview,
  },
  {
    name: "proposals-merge",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/merge",
    handler: getProposalMerge,
  },
  {
    name: "proposals-charts",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/charts",
    handler: getProposalCharts,
  },
  {
    name: "proposals-whiteboard-combine-preview",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/whiteboard-combine",
    handler: getWhiteboardCombine,
  },
  {
    name: "proposals-whiteboard-combine",
    method: "POST",
    path: "/api/v1/proposals/{proposalId}/whiteboard-combine",
    maxBodyBytes: PROPOSAL_BODY_BYTES,
    handler: combineWhiteboardProposal,
  },
  {
    name: "design-systems-publish",
    method: "POST",
    path: "/api/v1/design-systems/{systemId}/publish",
    maxBodyBytes: PROPOSAL_BODY_BYTES,
    handler: publishFolderDesignSystem,
  },
  {
    name: "publications-list",
    method: "GET",
    path: "/api/v1/documents/{documentId}/publications",
    handler: listPublications,
  },
  {
    name: "publications-get",
    method: "GET",
    path: "/api/v1/publications/{publicationId}",
    handler: getPublication,
  },
  {
    name: "publications-snapshot",
    method: "GET",
    path: "/api/v1/publications/{publicationId}/snapshot",
    handler: getPublicationSnapshot,
  },
  {
    name: "documents-published",
    method: "GET",
    path: "/api/v1/documents/{documentId}/published",
    handler: getPublishedDocument,
  },
  {
    name: "library-list",
    method: "GET",
    path: "/api/v1/library",
    handler: listLibrary,
  },
  {
    name: "documents-search",
    method: "GET",
    path: "/api/v1/search",
    handler: searchDocuments,
  },
]);
