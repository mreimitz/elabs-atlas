import { createMcpRetries } from "./mcp-retries.mjs";
import { StoreError } from "./store-errors.mjs";
import { createPostgresStore } from "./postgres.mjs";
import { createPrincipalSearchLimit } from "./principal-search.mjs";
import { createCredentialRevocations } from "./identity.mjs";
import { selectIdentityAdapter } from "./identity-port/index.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { createManagedReadServices } from "./read-services.mjs";
import { LISTING_DESIGN_KINDS } from "./listing-designs.mjs";
import { roleMapsFor } from "./service-context.mjs";
import { createHistoryServices } from "./history-services.mjs";
import { createFolderServices } from "./folder-services.mjs";
import { createContentServices } from "./content-services.mjs";
import {
  copyRows,
  createStore as createTableStore,
  TableRowsError,
} from "./table-rows.mjs";
import {
  columnsOfCopy,
  definitionColumns,
  readOtherwise,
  retypedColumns,
} from "./table-in-public.mjs";
import { createDeletionServices } from "./deletion-services.mjs";
import { createReviewServices, stayedDraftFor } from "./review-services.mjs";
import { createMoveServices } from "./move-services.mjs";
import { createAdminServices } from "./admin-services.mjs";
import {
  createStarterContentServices,
  publicStarterCheck,
} from "./starter-content-services.mjs";
import { createDesignDefaultServices } from "./design-default-services.mjs";
import { createFolderDesignSystemServices } from "./folder-design-system-services.mjs";
import { createSignInSettingsServices } from "./sign-in-settings.mjs";
import { createProvisioningTokenServices } from "./provisioning-tokens.mjs";
import { createContentQueryServices } from "./content-query-services.mjs";
import {
  apiKeyPepperFrom,
  createApiKeyAuthentication,
  createApiKeyToolGroups,
  createApiKeyServices,
  registerApiKeyRevocation,
} from "./api-keys.mjs";
import { historyAdapter, historyTimelineAdapter } from "./routes/history.mjs";
import { referencesAdapter } from "./routes/references.mjs";
import { createDocumentResolution } from "./document-resolution.mjs";
import { createStoryResolution } from "./story-resolution.mjs";
import { createStoryReadiness } from "./story-readiness.mjs";
import { createStoryConsumers } from "./story-consumers.mjs";
import { storyConsumersAdapter } from "./routes/story-consumers.mjs";
import { storyManifestAdapter } from "./routes/story-manifest.mjs";
import { storyReadinessAdapter } from "./routes/story-readiness.mjs";
import { usedInAdapter } from "./routes/used-in.mjs";
import { createUsedIn } from "./used-in-services.mjs";
import { createWhiteboardScopes } from "./whiteboard-scope.mjs";
import { createWhiteboardMerges } from "./whiteboard-merge-services.mjs";
import { projectAdapter } from "./routes/projects.mjs";
import { productAdapter } from "./routes/products.mjs";
import {
  createProductFromCatalogService,
  releaseIconReader,
  shippedIconReader,
} from "./product-from-catalog.mjs";
import { createProjectServices } from "./project-services.mjs";
import { homeAdapter, inboxAdapter, mcpInboxAdapter } from "./routes/inbox.mjs";
import { createHomeNeeds } from "./home-needs-services.mjs";
import { createHomeSince } from "./home-since-services.mjs";
import { createHomePins } from "./home-pins-services.mjs";
import { createHomePublished } from "./home-published-services.mjs";
import { homePublishedAdapter } from "./routes/home-published.mjs";
import { createHomeFeatured } from "./home-featured-services.mjs";
import { homeFeaturedAdapter } from "./routes/home-featured.mjs";
import { createBrandSettings } from "./brand-settings-services.mjs";
import { brandSettingsAdapter } from "./routes/brand-settings.mjs";
import { createHomeSetup } from "./home-setup-services.mjs";
import { homeSetupAdapter } from "./routes/home-setup.mjs";
import { createEventServices } from "./event-services.mjs";
import { createEventStreamHub } from "./event-stream.mjs";
import {
  createInbox,
  createNotifier,
  drainPartNotices,
  sendChangeDigests,
} from "./notification-services.mjs";
import {
  mcpReaderMarksAdapter,
  readerMarksAdapter,
} from "./routes/reader-marks.mjs";
import { createReaderMarks } from "./reader-marks-services.mjs";
import { commentsAdapter } from "./routes/comments.mjs";
import { createCommentServices } from "./comment-services.mjs";
import { createViewServices } from "./view-services.mjs";
import { viewsAdapter } from "./routes/views.mjs";
import { createStatsServices } from "./stats-rollup.mjs";
import { statsAdapter } from "./routes/stats.mjs";
import { createFeedbackServices } from "./feedback-services.mjs";
import { createInvitationEmailLimit } from "./invitation-email.mjs";
import { createGitHubClient, githubApiBase } from "./feedback-github.mjs";
import { feedbackAdapter } from "./routes/feedback.mjs";
import {
  announcementAdapter,
  homeAnnouncementAdapter,
} from "./routes/announcements.mjs";
import { createAnnouncementServices } from "./announcement-services.mjs";
import { tagsAdapter } from "./routes/tags.mjs";
import { themeArtworkAdapter } from "./routes/theme-artwork.mjs";
import { createThemeArtworkServices } from "./theme-artwork-services.mjs";
import { themeFontsAdapter } from "./routes/theme-fonts.mjs";
import { createThemeFontServices } from "./theme-font-services.mjs";
import { designTransfersAdapter } from "./routes/design-transfers.mjs";
import { tableImportTransfersAdapter } from "./routes/table-import-transfers.mjs";
import { createDesignBundleServices } from "./design-bundle-services.mjs";
import { createDesignTransferServices } from "./design-transfer-services.mjs";
import { createTagServices } from "./tag-services.mjs";
import { createDatabaseJobLedger } from "./daily-jobs.mjs";
import { createScheduler } from "./scheduler.mjs";
import { pruneAccessMarks } from "./access-mark-prune.mjs";
import { pruneRequestAnswers } from "./request-answer-prune.mjs";
import {
  pruneTableChanges,
  TABLE_CHANGES_DAYS,
} from "./table-changes-prune.mjs";
import { recordDatabaseTelemetry } from "./db-telemetry.mjs";
import { recordRestoreTestStatus } from "./restore-test-status.mjs";
import { createChartConversionServices } from "./chart-conversion-services.mjs";
import { runChartConversion } from "./chart-conversion-run.mjs";
import { announceRelease as announceReleaseOnce } from "./release-announcement.mjs";
import { locksAdapter } from "./routes/locks.mjs";
import { tableRowsAdapter } from "./routes/table-rows.mjs";
import { storeBehind } from "./table-published.mjs";
import { createTableRowServices } from "./table-row-services.mjs";
import { formsAdapter } from "./routes/forms.mjs";
import { tableHistoryAdapter } from "./routes/table-history.mjs";
import { configureTableGraph } from "./table-graph.mjs";
import { createFormServices } from "./form-services.mjs";
import { createTableHistoryServices } from "./table-history.mjs";
import { tableLiveAdapter } from "./routes/table-live.mjs";
import { createTableDownloadServices } from "./table-downloads.mjs";
import { tableDownloadsAdapter } from "./routes/table-downloads.mjs";
import { createTableLiveServices } from "./table-live-services.mjs";
import { createTableLiveHub, wakingOn } from "./table-live.mjs";
// Also registers the DG-204 `editing.lock` revision hook.
import { createLockServices } from "./lock-services.mjs";
import { exportRecordsAdapter } from "./routes/export-records.mjs";
import { createExportRecords } from "./export-records.mjs";
import { deletionAdapter } from "./routes/deleted.mjs";
import { personalAdapter } from "./routes/personal.mjs";
import { sharedArrangementAdapter } from "./routes/shared-arrangement.mjs";
import { createSharedArrangement } from "./shared-arrangement-services.mjs";
import { proposalAdapter } from "./routes/proposals.mjs";
import { createReconcileServices } from "./reconcile-services.mjs";
import { createWhiteboardCombineServices } from "./whiteboard-combine-services.mjs";
import { moveAdapter } from "./routes/moves.mjs";
import { folderPublicationAdapter } from "./routes/folder-publications.mjs";
import { createFolderPublicationServices } from "./folder-publication-services.mjs";
import { copyAdapter } from "./routes/copies.mjs";
import { adminAdapter } from "./routes/admin.mjs";
import { apiKeyAdapter } from "./routes/api-keys.mjs";
import {
  flowAdapter,
  layoutAdapter,
  mcpAdapter,
  mcpStatus,
  validationAdapter,
} from "./routes/mcp.mjs";
import {
  createMcpConnectGate,
  mcpEarlyCheck,
  mcpBearerAuthentication,
} from "./mcp/connect.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import {
  createCursorCodec,
  createCursorPagination,
  parseCursorKeyring,
} from "./cursors.mjs";
import { logSafely } from "./http.mjs";
import { createPublicCatchUp } from "./public-catch-up.mjs";
import { createGroupAdministratorEvidence } from "./facts.mjs";
import { createCatalogCompatibility } from "./catalog-compatibility.mjs";
import { createHostedCatalogServices } from "./catalog-services.mjs";
import {
  CONVERT_READ_BUDGET_MS,
  createCatalogPublisher,
} from "./catalog-publisher.mjs";
import { createAuthoringServices } from "./authoring-services.mjs";
import { createHostedCatalogProvider } from "./hosted-catalog-provider.mjs";
import { seedCatalogIfEmpty } from "./hosted-catalog-seed.mjs";
import {
  backfillSearchText,
  retrySearchRepair,
  SEARCH_REPAIR_DAILY_BATCHES,
} from "./search-text.mjs";
import { adoptProjectTags } from "./tag-adoption.mjs";
import { createProfileServices } from "./profile-services.mjs";
import { createComponentServices } from "./component-services.mjs";
import { componentAdapter, replaceFailure } from "./routes/components.mjs";
import { createAssetServices } from "./asset-services.mjs";
import { createByteStore } from "./byte-store.mjs";
import { createMail } from "./mail.mjs";
import { createImageAssetServices } from "./image-asset-services.mjs";
import { createImageFetch } from "./image-fetch.mjs";
import { createTemplateImportServices } from "./template-import-services.mjs";
import { createMarkdownImportServices } from "./markdown-import-services.mjs";
import { createFileImportServices } from "./file-import-services.mjs";
import {
  cleanTableImportsDaily,
  createTableImportServices,
} from "./table-import-services.mjs";
import { FILE_FETCH_LIMITS, FILE_FETCH_TYPES } from "./file-import-jobs.mjs";
import { fileImportFailure } from "./routes/file-imports.mjs";
import { createPresentationContractServices } from "./story-contract-services.mjs";
import { createLinkInfo } from "./link-info.mjs";
import { createContentCompatibility } from "./content-compatibility.mjs";
import { imageAssetAdapter } from "./routes/image-assets.mjs";
import { createMediaServices } from "./media-services.mjs";
import { mediaAdapter } from "./routes/media.mjs";
import { createBlockServices } from "./block-services.mjs";
import { blockAdapter } from "./routes/blocks.mjs";
import { createRenderGrants } from "./render-grant.mjs";
import { reasonForRenderStatus } from "./render-reasons.mjs";
import {
  createRenderServiceClient,
  renderServiceConfigFrom,
} from "./render-service-client.mjs";
import {
  convertServiceConfigFrom,
  createConvertService,
  createConvertServiceClient,
} from "./convert-service-client.mjs";
import { createStoryExports } from "./story-exports.mjs";
import { createChartRenderImages } from "./chart-render-images.mjs";
import { createDiagramRenderImages } from "./diagram-render-images.mjs";
import { createWhiteboardExports } from "./whiteboard-exports.mjs";
import { createStoryRenderImages } from "./story-render-images.mjs";
import { renderSetupError } from "./render-jobs.mjs";
import { createRenderStatus } from "./render-status.mjs";
import { createSkillService } from "./mcp/skill-service.mjs";
import { STORY_TEMPLATE_METHODS } from "./mcp/story-tools.mjs";
import { createSetupService } from "./setup.mjs";
import { setOrganizationOverride } from "./organization.mjs";

/**
 * The G-RESTRICTED-ADMIN company administrator group seam (owner decisions
 * of 2026-10-03 and 2026-10-04). Composition builds it once and passes the
 * same instance to the read services (Session v2 `deploymentRole`), the
 * folder services (root bootstrap, orphaned folders and orphan-owner
 * recovery) and the administration services, so all of them agree on who is
 * an administrator: a member of this group, or a holder of an active Atlas
 * administrator grant, which each service reads in its own transaction (never
 * while suspended). The group itself waits on G-IDENTITY, so no
 * configuration names it yet and, in a deployment, only Atlas grants make
 * administrators (the first one through the operator bootstrap,
 * scripts/admin-managed.mjs). Tests and the development harness may inject
 * `seams.administratorEvidence`. Never derived from a title, header, request
 * body or configuration flag.
 *
 * An identity adapter whose capability `administratorEvidence` is true and
 * that names an `administratorGroupId` supplies the group (DG-397: the
 * Better Auth owner's one eligibility group, so the deployment's first
 * account is its administrator, owner decision 2026-11-21); everyone else
 * there is an administrator only through an Atlas grant.
 */
export function administratorEvidenceFrom({
  tenantId,
  seams = {},
  identity,
} = {}) {
  if (seams.administratorEvidence) return seams.administratorEvidence;
  const groupObjectId =
    identity?.capabilities?.administratorEvidence === true &&
    typeof identity.administratorGroupId === "string"
      ? identity.administratorGroupId
      : null;
  return createGroupAdministratorEvidence({ tenantId, groupObjectId });
}

/**
 * The identity adapter (identity port, DG-395, docs/managed-identity.md "Identity
 * port"): `services.identityProvider` names the kind (ATLAS_IDENTITY_PROVIDER) and
 * `seams.identityProvider` is the development sign-in, which only the local
 * development harness passes: scripts/dev-managed.mjs hands in the adapter that
 * server/managed/dev-identity.mjs builds after its own guards (refused in
 * production, on a non-loopback listen host, or without the harness's flag). That
 * module is never staged into the runtime image and start.mjs never passes seams.
 * With no kind configured the seam, else Entra, serves: today's configuration. An
 * unknown kind, a malformed seam, or a kind the seam does not match fails
 * composition (selectIdentityAdapter).
 */
function identityAdapterFrom(services, seams) {
  const adapter = selectIdentityAdapter({
    kind: services?.identityProvider,
    seam: seams.identityProvider,
  });
  // `provider` stays the development seam only: the composed log and the
  // editable profile name name it, exactly as before the port.
  return { adapter, provider: adapter.kind === "development" ? adapter : null };
}

// Probes report only true/false; failures never carry details to readiness.
const probe = async (check) => {
  try {
    return (await check()) === true;
  } catch {
    return false;
  }
};

/**
 * One in-flight probe shared by concurrent callers; its settled result
 * (success or failure) is reused for ttlMs so anonymous readiness traffic
 * cannot multiply database or provider load.
 */
export function sharedProbe(check, { ttlMs = 10000, clock = Date.now } = {}) {
  let current;
  return () => {
    const now = clock();
    if (
      current &&
      (!current.settled ||
        (now >= current.settledAt && now - current.settledAt < ttlMs))
    )
      return current.promise;
    const entry = { settled: false, settledAt: 0 };
    entry.promise = probe(check).finally(() => {
      entry.settledAt = clock();
      entry.settled = true;
    });
    current = entry;
    return entry.promise;
  };
}

/** Store readiness: database reachable, schema at the supported migration. */
export function storeAdapter(store, options) {
  return { health: sharedProbe(() => store.ready(), options) };
}

/**
 * Policy readiness: the shared policy epoch is readable in a real transaction
 * and the pure evaluator still denies a request without facts or actor. When
 * `cursorsReady` is false (no valid ATLAS_CURSOR_KEYS) policy-bound
 * pagination cannot be served, so readiness fails closed as well.
 */
export function policyAdapter(
  store,
  clock = Date.now,
  options = {},
  cursorsReady = true,
) {
  return {
    health: sharedProbe(
      async () => {
        if (!cursorsReady) return false;
        const epoch = await store.read(async (tx) => tx.policyEpoch);
        if (epoch === undefined || epoch === null) return false;
        const decision = evaluatePolicy({
          facts: {},
          actor: null,
          now: clock(),
          action: "session.read",
          resource: { kind: "session" },
        });
        return decision?.allowed === false;
      },
      { clock, ...options },
    ),
  };
}

/** Narrow transport-facing view of the identity adapter. */
export function identityAdapter(identity, config) {
  const origin = config.origin;
  return Object.freeze({
    origin,
    // identity.ready() shares and caches its own outbound Entra/Graph probe.
    health: () => probe(() => identity.ready()),
    // Rebuild the callback from the configured origin and the raw request
    // target; the Host header never contributes to the provider callback.
    callbackUrl: (target) =>
      typeof target === "string" && target.startsWith("/api/auth/callback")
        ? `${origin}${target}`
        : `${origin}/invalid-callback`,
    beginLogin: (input) => identity.beginLogin(input),
    completeLogin: (input) => identity.completeLogin(input),
    authenticate: (input) => identity.authenticate(input),
    csrf: (input) => identity.csrf(input),
    // Exact Origin + session-bound CSRF for every mounted unsafe route,
    // checked inside the authentication transaction (DG-342).
    authenticateUnsafe: (input) => identity.authenticateUnsafe(input),
    // DG-584: the session check a service runs in its own transaction
    // (routes/table-rows.mjs); absent where the identity has none.
    ...(typeof identity.deferSession === "function"
      ? { deferSession: (input) => identity.deferSession(input) }
      : {}),
    // The same check alone, in its own transaction (operations gateway).
    assertUnsafe: (input) => identity.assertUnsafe(input),
    logout: (input) => identity.logout(input),
  });
}

/**
 * Session v2 through the policy-checked read service, never a local DTO. The
 * read service decides `deploymentRole` in its own transaction:
 * `platform-administrator` for an administrator, `employee` otherwise.
 */
export function sessionAdapter(readServices, profiles) {
  return Object.freeze({
    read: async (actor) => {
      const session = await readServices.session({ actor });
      // The person's own name replaces the directory name only where that is allowed.
      const name = profiles ? await profiles.sessionName({ actor }) : null;
      return name
        ? { ...session, subject: { ...session.subject, displayName: name } }
        : session;
    },
  });
}

/**
 * Transport-facing read adapter for the mounted `/api/v1` read slice. Every
 * method delegates to the policy-checked read and history services; nothing
 * here evaluates policy. List methods return the internal
 * `{items,nextPosition,exhausted,policyVersion}` page (the policy epoch the
 * service's own transaction evaluated) that routes wrap in public cursors
 * through `pagination`.
 */
export function domainReadAdapter({
  tenantId,
  pagination,
  readServices,
  historyServices,
  forwardOf,
}) {
  if (typeof readServices?.revisionAuthors !== "function")
    throw new Error("Revision reads require the revision author projection.");
  return Object.freeze({
    tenantId,
    pagination,
    listFolders: ({ actor, position, limit }) =>
      readServices.scan({
        actor,
        collection: "folders",
        filters: {},
        position,
        limit,
      }),
    getFolder: ({ actor, folderId }) =>
      readServices.folder({ actor, folderId }),
    listDocuments: ({ actor, view, folderId, position, limit }) =>
      readServices.scan({
        actor,
        collection: "documents",
        filters: {
          ...(view === "mine"
            ? { visibility: "private", authorId: actor.id }
            : { visibility: "shared" }),
          ...(folderId ? { folderId } : {}),
        },
        position,
        limit,
      }),
    // DG-543: with `forward`, a whiteboard retired by a merge answers the board it went into,
    // read with the caller's own rights (`value.id` names it). Only reads ask: a write to a
    // retired board stays not-found.
    getDocument: async ({ actor, documentId, forward = false }) => {
      let value;
      try {
        value = await readServices.authoringDocument({ actor, documentId });
      } catch (error) {
        const target =
          forward &&
          error?.code === "not-found" &&
          typeof forwardOf === "function"
            ? await forwardOf({ documentId })
            : null;
        if (!target) throw error;
        value = await readServices.authoringDocument({
          actor,
          documentId: target.documentId,
        });
      }
      return {
        value,
        etag: aggregateEtag({
          tenantId,
          kind: "document",
          id: value.id,
          version: value.version,
        }),
      };
    },
    // DG-611 (milestone 6): the design of `document`, an answer of `getDocument`, and where it
    // comes from, in a read of its own; null when it is not told. Only the reads that answer it
    // ask, so every other use of `getDocument` costs what it did. Never throws.
    getDocumentDesign: async ({ actor, document }) =>
      LISTING_DESIGN_KINDS.includes(document.kind) &&
      typeof readServices.documentDesign === "function"
        ? readServices.documentDesign({
            actor,
            documentId: document.id,
            headRevisionId: document.headRevisionId,
          })
        : null,
    listRevisions: async ({ actor, documentId, position, limit }) => {
      const page = await historyServices.scan({
        actor,
        documentId,
        position,
        limit,
      });
      return {
        ...page,
        items: await withAuthors(readServices, actor, documentId, page.items),
      };
    },
    // DG-337: the revision and its author in one read transaction.
    getRevision: ({ actor, documentId, revisionId }) =>
      historyServices.revisionWithAuthor({ actor, documentId, revisionId }),
    // DG-332: component_list's kind-selected candidate query.
    listByKind: ({ actor, kinds, position, limit }) =>
      readServices.listByKind({ actor, kinds, position, limit }),
  });
}

/**
 * Adds `author` (SubjectDisplay) to revisions the history service returned.
 * The read service authorizes every revision again in its own transaction
 * before it reads a display name, so a policy change between the two reads
 * fails the request closed (404) rather than naming an unreadable author.
 */
async function withAuthors(readServices, actor, documentId, revisions) {
  if (revisions.length === 0) return revisions;
  const authors = await readServices.revisionAuthors({
    actor,
    documentId,
    revisionIds: revisions.map((revision) => revision.id),
  });
  if (authors.length !== revisions.length)
    throw new Error("Revision author projection is incomplete.");
  return revisions.map((revision, index) => ({
    ...revision,
    author: authors[index],
  }));
}

/**
 * Transport-facing command adapter for the mounted `/api/v1` write slice
 * (DG-57 step 2). Each method delegates to the policy-checked folder or
 * content service, which authenticates, authorizes, validates the strict
 * request model and audits in its own transaction; nothing here evaluates
 * policy. Only these operations are reachable from HTTP. Principal
 * search returns the service's internal page (with its `policyVersion`)
 * for the route's cursor pagination.
 */
export function domainWriteAdapter({
  folderServices,
  contentServices,
  readFolder,
  folderDesignSystems = null,
}) {
  // DG-611: a folder's design system; unavailable where the composition gives none.
  const designSystems = () => {
    if (!folderDesignSystems) throw new StoreError("unavailable");
    return folderDesignSystems;
  };
  return Object.freeze({
    // DG-611-c (F-a2): `include` (["counts"]) adds the folder's counts.
    getFolderDesignSystem: async ({ actor, folderId, include }) =>
      designSystems().get({
        actor,
        folderId,
        ...(include === undefined ? {} : { include }),
      }),
    setFolderDesignSystem: async ({ actor, folderId, input, requestId }) =>
      designSystems().set({ actor, folderId, input, requestId }),
    clearFolderDesignSystem: async ({ actor, folderId, requestId }) =>
      designSystems().clear({ actor, folderId, requestId }),
    // DG-504: with an optional key, a repeat replays the first folder, read
    // again as the caller (`readFolder`, GET /api/v1/folders/{folderId}).
    createFolder: async ({ actor, input, requestId, idempotencyKey }) => {
      const result = await folderServices.create({
        actor,
        input,
        requestId,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      if (result?.replayedFolderId === undefined) return result;
      if (typeof readFolder !== "function") throw new StoreError("unavailable");
      return readFolder({ actor, folderId: result.replayedFolderId });
    },
    setFolderGrants: ({ actor, folderId, input, ifMatch, requestId }) =>
      folderServices.setGrants({ actor, folderId, input, ifMatch, requestId }),
    listFolderGrants: ({ actor, folderId }) =>
      folderServices.inspectGrants({ actor, folderId }),
    previewFolderGrants: ({ actor, folderId, input }) =>
      folderServices.previewGrants({ actor, folderId, input }),
    sendShareEmail: ({ actor, folderId, input, requestId, idempotencyKey }) =>
      folderServices.sendShareEmail({
        actor,
        folderId,
        input,
        requestId,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }),
    // DG-301: one document's own sharing.
    getAssetGrants: ({ actor, documentId }) =>
      folderServices.getAssetGrants({ actor, documentId }),
    setAssetGrants: ({ actor, documentId, input, ifMatch, requestId }) =>
      folderServices.setAssetGrants({
        actor,
        documentId,
        input,
        ifMatch,
        requestId,
      }),
    unreadableParts: ({ actor, documentId, input }) =>
      folderServices.unreadableParts({ actor, documentId, input }),
    sendAssetShareEmail: ({
      actor,
      documentId,
      input,
      requestId,
      idempotencyKey,
    }) =>
      folderServices.sendAssetShareEmail({
        actor,
        documentId,
        input,
        requestId,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }),
    searchPrincipals: ({
      actor,
      folderId,
      documentId,
      query,
      type,
      position,
      limit,
    }) =>
      folderServices.searchPrincipals({
        actor,
        folderId,
        ...(documentId === undefined ? {} : { documentId }),
        query,
        ...(type === undefined ? {} : { type }),
        position,
        limit,
      }),
    deleteFolder: ({ actor, folderId, ifMatch, requestId }) =>
      folderServices.deleteFolder({ actor, folderId, ifMatch, requestId }),
    renameFolder: ({ actor, folderId, input, ifMatch, requestId }) =>
      folderServices.rename({ actor, folderId, input, ifMatch, requestId }),
    renameDocument: ({ actor, documentId, input, ifMatch, requestId }) =>
      contentServices.rename({ actor, documentId, input, ifMatch, requestId }),
    // DG-574: a chart into a document, story or whiteboard, and out of it.
    // revisionKind (MCP only): the stored kind of the copy's first revision.
    makeLocalCopy: ({ actor, documentId, input, requestId, revisionKind }) =>
      contentServices.localCopy({
        actor,
        documentId,
        input,
        requestId,
        ...(revisionKind === undefined ? {} : { revisionKind }),
      }),
    // DG-542: a whiteboard copied into its reader's Personal area.
    copyWhiteboard: ({ actor, documentId, input, requestId }) =>
      contentServices.copyWhiteboard({ actor, documentId, input, requestId }),
    moveToLibrary: ({ actor, documentId, input, ifMatch, requestId }) =>
      contentServices.moveToLibrary({
        actor,
        documentId,
        input,
        ifMatch,
        requestId,
      }),
    // DG-587: tables that belong together (workbook-services.mjs).
    createWorkbook: (args) => contentServices.createWorkbook(args),
    addTables: (args) => contentServices.addTables(args),
    workbookAroundTable: (args) => contentServices.aroundTable(args),
    tableStandAlone: (args) => contentServices.standAlone(args),
    describeTables: (args) => contentServices.describeTables(args),
    saveTableTemplate: (args) => contentServices.saveTableTemplate(args),
    ownTableTemplates: (args) => contentServices.ownTableTemplates(args),
    // DG-276: who owns a shared document now and its ETag, for whoever may change it.
    getDocumentOwner: ({ actor, documentId }) =>
      folderServices.getDocumentOwner({ actor, documentId }),
    // DG-73: the one owner-change path (folder-services changeDocumentOwner).
    setDocumentOwner: ({ actor, documentId, input, ifMatch, requestId }) =>
      folderServices.setDocumentOwner({
        actor,
        documentId,
        input,
        ifMatch,
        requestId,
      }),
    // dryRun (MCP only): the whole save, rolled back; no HTTP route passes it.
    // revisionKind (DG-212, MCP only): the stored kind of the revision.
    // idempotencyKey (DG-343; DG-504 the optional HTTP header too): a safe
    // retry replays the first answer;
    // idempotencyRequest (MCP only): the tool arguments its fingerprint covers.
    createDocument: ({
      actor,
      input,
      requestId,
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
    }) =>
      contentServices.create({
        actor,
        input,
        requestId,
        ...(dryRun === undefined ? {} : { dryRun }),
        ...(revisionKind === undefined ? {} : { revisionKind }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        ...(idempotencyRequest === undefined ? {} : { idempotencyRequest }),
      }),
    // DG-557: a document from a template's ID; `kind` (MCP only) as the service says.
    createFromTemplate: ({
      actor,
      templateDocumentId,
      input,
      requestId,
      kind,
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
    }) =>
      contentServices.createFromTemplate({
        actor,
        templateDocumentId,
        input,
        requestId,
        ...(kind === undefined ? {} : { kind }),
        ...(dryRun === undefined ? {} : { dryRun }),
        ...(revisionKind === undefined ? {} : { revisionKind }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        ...(idempotencyRequest === undefined ? {} : { idempotencyRequest }),
      }),
    // DG-227: POST /api/v1/stories and the MCP story verbs create and validate.
    createStory: ({
      actor,
      input,
      requestId,
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
    }) =>
      contentServices.createStory({
        actor,
        input,
        requestId,
        ...(dryRun === undefined ? {} : { dryRun }),
        ...(revisionKind === undefined ? {} : { revisionKind }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        ...(idempotencyRequest === undefined ? {} : { idempotencyRequest }),
      }),
    saveRevision: ({
      actor,
      documentId,
      input,
      ifMatch,
      requestId,
      dryRun,
      revisionKind,
      idempotencyKey,
      idempotencyRequest,
    }) =>
      contentServices.save({
        actor,
        documentId,
        input,
        ifMatch,
        requestId,
        ...(dryRun === undefined ? {} : { dryRun }),
        ...(revisionKind === undefined ? {} : { revisionKind }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        ...(idempotencyRequest === undefined ? {} : { idempotencyRequest }),
      }),
  });
}

/**
 * Parses ATLAS_CURSOR_KEYS into public cursor pagination. Rejections are
 * logged with only the internal reason and purpose.
 */
function cursorsFrom(text, logger, clock) {
  if (!text) return { status: "unconfigured", pagination: null };
  try {
    const keys = parseCursorKeyring(text);
    const codec = createCursorCodec({
      keys,
      clock,
      onReject: ({ reason, purpose }) =>
        logSafely(logger ?? (() => {}), {
          event: "cursor-rejected",
          reason,
          purpose,
        }),
    });
    // `keys` also seal held directory tokens (token-seal.mjs, own subkeys).
    return {
      status: "configured",
      pagination: createCursorPagination(codec),
      // DG-338: the change stream seals its resume IDs with the same codec.
      codec,
      keys,
    };
  } catch {
    return { status: "invalid", pagination: null };
  }
}

// GitHub #25: a Public save that stayed a draft names what held it back, so
// the log says which part to publish. Only a workspace reference (`ws/<id>`)
// and a fixed reason word are copied; titles and free text never reach it.
const WORKSPACE_REFERENCE = /^ws\/[0-9a-f-]{36}$/i;
const REASON_WORD = /^[a-z][a-z0-9-]{0,63}$/;
export function publishBlock(error) {
  const code =
    typeof error?.code === "string" && REASON_WORD.test(error.code)
      ? error.code
      : "publish-failed";
  const details = error ?? {};
  const reference =
    typeof details.reference === "string" &&
    WORKSPACE_REFERENCE.test(details.reference)
      ? details.reference
      : undefined;
  const reason =
    typeof details.reason === "string" && REASON_WORD.test(details.reason)
      ? details.reason
      : undefined;
  return {
    code,
    ...(reference ? { reference } : {}),
    ...(reason ? { reason } : {}),
  };
}

function storeFrom(input, createStore) {
  if (!input) return { status: "unconfigured", store: null };
  try {
    if (!["verify", "disable"].includes(input.tls)) throw new Error();
    // DG-584: named prepared statements, on unless set to `off`.
    if (![undefined, "on", "off"].includes(input.namedStatements))
      throw new Error();
    const store = createStore({
      connectionString: input.connectionString,
      // Disabled TLS is accepted only for loopback hosts by createPostgresStore.
      ssl: input.tls === "disable" ? false : { rejectUnauthorized: true },
      poolMax: input.poolMax,
      ...(input.namedStatements === "off" ? { namedStatements: false } : {}),
    });
    return { status: "configured", store };
  } catch {
    return { status: "invalid", store: null };
  }
}

/**
 * Composition root. Validates service inputs and builds the PostgreSQL store,
 * Entra identity, policy, read services and public cursor pagination. Missing
 * or invalid inputs leave the matching dependency absent: readiness stays 503
 * and routes refuse. A missing or invalid ATLAS_CURSOR_KEYS fails the policy
 * readiness probe and leaves the `/api/v1` read routes without services. Nothing
 * here imports local middleware or filesystem services. If construction fails
 * after the store was created, the store (and its pool) is closed and the
 * error rethrown.
 *
 * Personal API keys and hosted MCP (DG-82, owner decisions 2026-10-04):
 * `services.apiKeyPepper` (ATLAS_API_KEY_PEPPER) is decoded once with
 * `apiKeyPepperFrom`; only its sanitized status is reported. With a valid
 * pepper the key routes get their services (`dependencies.apiKeys`);
 * without one they answer 503. The hosted MCP endpoint (`dependencies.mcp`)
 * is composed only when the operator switch is on (`services.mcpEnabled`,
 * ATLAS_MCP_ENABLED exactly `true`; owner decision 2026-10-04) and the
 * `/api/v1` adapters exist. Off, no MCP adapter and no key authentication
 * is built, so `/mcp` answers 503 `mcp-disabled` before any credential is
 * read, while the key routes stay as they are. On, its bearer
 * authentication is the personal API key authentication followed by the
 * `mcp.connect` policy decision, so without a valid pepper every key is 503
 * and a missing or malformed bearer 401. Neither the pepper nor the switch
 * changes readiness.
 *
 * `seams` is a programmatic test hook only: a caller-owned prebuilt `store`,
 * composition-owned `createStore`/`createReadServices` factories, and the
 * identity seams the Entra adapter accepts (`oidcConfigurationFactory`, a
 * prebuilt `directory`, or `directoryFetch`, the Graph transport of the
 * identity's own directory), the administrator group seam
 * `administratorEvidence` (see administratorEvidenceFrom), the
 * `createHistoryServices`, `createContentServices`, `createFolderServices`,
 * `createDeletionServices`, `createReviewServices`, `createMoveServices`,
 * `createAdminServices`, `createApiKeyServices`, `createApiKeyAuthentication`,
 * `createContentQueryServices`, `createLinkInfo`, `createImageFetch`, `createSetupService` and `createSignInSettingsServices` factories (each called at most once;
 * routes only ever receive the adapters), and `mcpRateLimit`, the MCP
 * endpoint's limits (rate-limit.mjs). The development harness
 * (scripts/dev-managed.mjs) also uses it, for `store`,
 * `administratorEvidence` and `identityProvider` (see identityAdapterFrom),
 * and, for the setup walk, `setupProbes` and `createSetupService`.
 * start.mjs never passes it and no environment variable can select it.
 *
 * Hosted catalog (DG-108): with a store and identity, `dependencies.catalog` serves
 * `/api/catalog/*` from the tenant's database catalog (catalog-services.mjs), and one
 * `createCatalogCompatibility` whose built-in base is that catalog (hosted-catalog-provider.mjs;
 * the engine's release catalog until the tenant is seeded) goes to every service that validates
 * content. `seams.loadEngine` replaces the default engine loader and
 * `seams.catalogVersionCheckMs` the provider's version re-check interval and
 * `seams.catalogConvertBudgetMs` how long one Public read converts the catalog (tests only).
 * `seedCatalog()` fills an empty tenant catalog once from the release; the entry points call it
 * before they serve, and a failure only logs a code.
 *
 * `convertCatalog({ actor })` turns the catalog files without a Public/Catalog document into
 * published documents once (DG-129) when `actor` is an administrator; the local stack calls it
 * at start, and an administrator's first Public area read does it on a hosted server.
 *
 * `indexSearchText()` writes the search index rows of documents that predate it (DG-245); the
 * entry points start it after composing and never wait for it to serve.
 *
 * `announceFeedbackFixes()` (DG-309) marks the feedback that the release note of
 * `releaseVersion` (ATLAS_RELEASE_VERSION; the entry carrying that name, else the newest entry
 * without a name) names as fixed in it and tells each submitter in the inbox, once; start.mjs
 * runs it in the background after composing. Without `releaseVersion` (the development
 * harness) it does nothing. It never throws: a failure only logs a code and the next start of
 * the same release tries again.
 *
 * `announceRelease()` (DG-339) writes one payload-free `release.available` event the first
 * time any server starts `releaseVersion` (release-announcement.mjs); start.mjs runs it in the
 * background after composing. Without `releaseVersion` it does nothing; it never throws.
 *
 * `iconRoot` (DG-259) is the folder of the shipped catalog icons (the built frontend's
 * `icons/`) from which a product created from a catalog entry copies its icon; without it
 * such a product shows the entry's icon instead of an Image asset of its own.
 *
 * The result is `{dependencies, status, close, credentialRevocations, seedCatalog,
 * convertCatalog, indexSearchText, announceFeedbackFixes, announceRelease, publicCatchUpIdle}`.
 * `dependencies` is what the routes receive. `credentialRevocations` is the
 * one `createCredentialRevocations()` registry, with the personal API key
 * hook registered, that the administration services call on suspension and
 * forced sign-out and the key services and key authentication require. It
 * is never part of `dependencies`, so no route can reach it. `status`
 * reports `store`, `identity`, `cursors` and `apiKeys` as `unconfigured`,
 * `invalid`, `configured` (or `store-required`), never a value, and `mcp`
 * as `enabled` exactly when the MCP endpoint was composed, else `disabled`.
 */
/**
 * DG-584: the rows a table's copy gets, run by the content services inside the copy's own
 * write transaction (`tx`, which holds the policy lock) once the copy's document row exists.
 * `rows` "with" copies the source table's rows as they are now; "empty" copies none.
 *
 * A table's row store is made at its first row, never by a create, a save or an empty copy:
 * the definition and the rows stay separate (a save of the definition never touches rows), a
 * table that never held a row has nothing in the row store, and the Trash purge, which keeps a
 * table with a row store, still removes it. So "empty", and "with" from a table without a row,
 * write nothing in the row store; "with" from a table with rows makes the copy's store and
 * copies them, and a refusal of the row store (a workspace past its row limit) rolls the whole
 * copy back.
 */
export async function copyTableRows({
  tx,
  actor,
  fromDocumentId,
  toDocumentId,
  rows,
  tenantId,
  limits,
  applyDefinition = null,
}) {
  if (rows !== "with") return;
  const { rows: own } = await tx.query(
    "SELECT id FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid AND row_count > 0",
    [fromDocumentId, tenantId],
  );
  // DG-588: a table that moved to Public, or a fixed copy, shows another store's rows.
  const behind = own.length
    ? null
    : await storeBehind(tx, { documentId: fromDocumentId, tenantId });
  const from = own[0]?.id ?? behind?.id;
  if (!from) return;
  const { storeId } = await createTableStore(tx, {
    tenantId,
    documentId: toDocumentId,
  });
  // DG-593: the cells are as the document the rows belong to reads them, in
  // Public for a draft whose rows are there. Its definition says which cells
  // are people, and the copy's cells then follow the copy's own definition. A
  // column Public does not have is as it last had it, or the draft's own. The
  // cells of a fixed copy, people among them, are as the text it was taken by
  // reads them, whichever publication is copied here.
  const headOf = async (id) => {
    const { rows: made } = await tx.query(
      "SELECT r.id, r.source_bytes FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1::uuid",
      [id],
    );
    return made[0]
      ? {
          revisionId: made[0].id,
          bytes: made[0].source_bytes,
          columns: definitionColumns(made[0].source_bytes),
        }
      : null;
  };
  const fixed = behind?.kind === "copy";
  const home = fixed
    ? null
    : await headOf(own.length ? fromDocumentId : behind.ownerId);
  const made = await headOf(toDocumentId);
  let columns = (home ?? made)?.columns ?? [];
  if (fixed && made) {
    const taken = await columnsOfCopy(tx, behind.id, async (revisionId, id) => {
      const { rows: text } = await tx.query(
        "SELECT source_bytes FROM revisions WHERE id=$1::uuid AND document_id=$2::uuid",
        [revisionId, id],
      );
      return { table: { columns: definitionColumns(text[0]?.source_bytes) } };
    });
    // A link of the copy to itself, or to a table by its other name, is no other link.
    const apart = new Set(
      (
        await readOtherwise(
          tx,
          taken,
          made,
          new Map([[toDocumentId, fromDocumentId]]),
        )
      ).map(({ key }) => key),
    );
    const then = new Map(taken.map((column) => [column.key, column]));
    columns = [
      ...made.columns.map((column) =>
        apart.has(column.key) ? then.get(column.key) : column,
      ),
      ...taken.filter(
        ({ key }) => !made.columns.some((column) => column.key === key),
      ),
    ];
  }
  if (home && behind) {
    const draft = (await headOf(fromDocumentId))?.columns ?? [];
    const has = new Set(columns.map(({ key }) => key));
    const retyped = await retypedColumns(
      tx,
      { columns: draft },
      {
        documentId: behind.ownerId,
        revisionId: home.revisionId,
        columns,
      },
    );
    columns = [
      ...columns,
      ...draft
        .filter(({ key }) => !has.has(key))
        .map((column) => retyped.get(column.key)?.shown ?? column),
    ];
  }
  try {
    await copyRows(tx, {
      ...(columns.length ? { columns } : {}),
      fromStoreId: from,
      toStoreId: storeId,
      actorId: actor.id,
      via: actor.credential === "api-key" ? "mcp" : "browser",
      // The operator's limits (`services.tableLimits`), else the defaults.
      ...(limits ? { limits } : {}),
    });
    if (made)
      await applyDefinition?.(tx, {
        actor,
        documentId: toDocumentId,
        writtenAs: columns,
        yaml: Buffer.from(made.bytes).toString("utf8"),
        // The rows are this person's new copy: nothing of them is refused.
        approval: true,
      });
  } catch (error) {
    // The contract's 429 for a workspace past its row limit; anything else stays a failure.
    if (error instanceof TableRowsError && error.code === "capacity-exceeded")
      throw new StoreError("capacity-exceeded", { cause: error });
    throw error;
  }
}

export function composeManagedServices({
  services,
  clock = Date.now,
  logger,
  readinessCacheMs = 10000,
  iconRoot = null,
  releaseVersion = null,
  seams = {},
} = {}) {
  const storeResult = seams.store
    ? { status: "configured", store: seams.store }
    : storeFrom(services?.store, seams.createStore ?? createPostgresStore);
  const store = storeResult.store;
  const ownsStore = Boolean(store) && !seams.store;
  try {
    return composeWith({
      services,
      clock,
      logger,
      readinessCacheMs,
      iconRoot,
      releaseVersion,
      seams,
      storeResult,
      ownsStore,
    });
  } catch (error) {
    if (ownsStore) void Promise.resolve(store.close?.()).catch(() => {});
    throw error;
  }
}

function composeWith({
  services,
  clock,
  logger,
  readinessCacheMs,
  iconRoot,
  releaseVersion,
  seams,
  storeResult,
  ownsStore,
}) {
  const store = storeResult.store;
  const probeOptions = { ttlMs: readinessCacheMs, clock };
  const { adapter: selectedIdentity, provider } = identityAdapterFrom(
    services,
    seams,
  );
  let identityStatus = services?.identity ? "configured" : "unconfigured";
  let identityConfig = null;
  if (services?.identity)
    try {
      identityConfig = selectedIdentity.validateConfig(services.identity);
    } catch {
      identityStatus = "invalid";
    }
  if (identityConfig && !store) identityStatus = "store-required";
  const cursors = cursorsFrom(services?.cursorKeys, logger, clock);
  // Sanitized: the decoded pepper is non-enumerable and never reported.
  const apiKeys = apiKeyPepperFrom(services?.apiKeyPepper);
  const dependencies = {};
  // DG-397: the identity's own resources (the Better Auth engine pool).
  let closeIdentity = () => {};
  // The one-time Public catch-up (public-catch-up.mjs), once composed.
  let publicCatchUp = null;
  let seedCatalog = async () => ({ seeded: false, skipped: true });
  // DG-217: the shared daily scheduler; services register their jobs while
  // composing, the entry points start it (startDailyJobs), close() stops it.
  // DG-308: the feedback filing worker, started with the daily jobs.
  let feedbackWorker = null;
  // DG-589: the table streams' hub, built only with ATLAS_TABLE_LIVE=on.
  let tableStreams = null;
  // DG-338: the change stream hub, built only when its server setting is on.
  let eventHub = null;
  // DG-309: set once the feedback services are composed.
  let feedbackServices = null;
  // DG-403: the scheduler port, its adapter chosen by ATLAS_SCHEDULER
  // (unset: in-process, the DG-217 timer). Its jobs register only where the
  // services compose (an identity and a store), so only there does it get
  // the database job ledger every process of the deployment shares. The
  // run-due trigger (POST /internal/jobs/run-due, app.mjs) is mounted (owner
  // 2026-11-30) and reads this scheduler as `dependencies.scheduler`.
  const dailyJobs = (seams.createDailyJobs ?? createScheduler)({
    config: services?.scheduler,
    triggerMounted: true,
    clock,
    logger: (event) => logSafely(logger ?? (() => {}), event),
    ...(identityConfig && store
      ? {
          ledger: createDatabaseJobLedger({ store }),
          // DG-531: no job runs on a schema this build cannot serve.
          ...(typeof store.schemaServableNow === "function"
            ? { ready: () => store.schemaServableNow() }
            : {}),
        }
      : {}),
  });
  // The run-due trigger reads it (adapter, status, acceptsToken, runDue),
  // only for an `external` setting; otherwise it is absent and the route
  // answers 404, so an in-process deployment never runs a job twice.
  if (dailyJobs.adapter === "external") dependencies.scheduler = dailyJobs;
  // DG-501: set where the daily jobs register (the search repair retry).
  let searchRetry = null;
  /**
   * DG-245: search index rows for documents that predate it (and rows
   * stored without the content engine), in bounded batches; the entry
   * points call it at start. Never throws: a failure only logs a code and a
   * later start resumes.
   */
  const indexSearchText = async () => {
    if (!store) return { done: false, skipped: "unavailable" };
    // DG-319: the project files' YAML tags become their folders' tags once,
    // before the search backfill (never throws; it logs its own outcome).
    await adoptProjectTags(store, {
      logger: (event) => logSafely(logger ?? (() => {}), event),
    });
    try {
      const result = await backfillSearchText(store);
      logSafely(logger ?? (() => {}), {
        event: "search-index-backfill",
        ...result,
      });
      return result;
    } catch (error) {
      logSafely(logger ?? (() => {}), {
        event: "search-index-backfill-failed",
        code: typeof error?.code === "string" ? error.code : "backfill-failed",
      });
      return { done: false, failed: true };
    }
  };
  /**
   * DG-309: the feedback the running release's note names as fixed is
   * marked fixed in it, and each submitter told in the inbox, once (see the
   * composeManagedServices comment). Never throws.
   */
  const announceFeedbackFixes = async () => {
    if (!feedbackServices || !releaseVersion)
      return { marked: 0, notified: 0, skipped: "unconfigured" };
    try {
      const engine = await loadEngine();
      const notes = engine.RELEASE_NOTES ?? [];
      const note = notes[engine.currentNoteIndex(notes, releaseVersion)];
      const ids = (note?.fixedFeedback ?? []).map((item) => item.feedbackId);
      const result = await feedbackServices.announceRelease({
        version: releaseVersion,
        ids,
      });
      logSafely(logger ?? (() => {}), {
        event: "feedback-fixes-announced",
        ...result,
      });
      return result;
    } catch (error) {
      logSafely(logger ?? (() => {}), {
        event: "feedback-fixes-announce-failed",
        code: typeof error?.code === "string" ? error.code : "announce-failed",
      });
      return { marked: 0, notified: 0, failed: true };
    }
  };
  /**
   * DG-339 (owner decision 2026-11-12): the running release is announced to
   * every signed-in page once, by a payload-free `release.available` event
   * (release-announcement.mjs). Without `releaseVersion` it does nothing.
   * Never throws: a failure only logs a code and the next start of the same
   * release tries again.
   */
  const announceRelease = async () => {
    if (!releaseVersion) return { announced: false, skipped: "unconfigured" };
    try {
      const result = await announceReleaseOnce({
        store,
        version: releaseVersion,
      });
      logSafely(logger ?? (() => {}), {
        event: "release-announced",
        ...result,
      });
      return result;
    } catch (error) {
      logSafely(logger ?? (() => {}), {
        event: "release-announce-failed",
        code: typeof error?.code === "string" ? error.code : "announce-failed",
      });
      return { announced: false, failed: true };
    }
  };
  /**
   * DG-129: turns the catalog files without a Public/Catalog document into
   * published documents, once, as `actor` when that person is an
   * administrator. Never throws: a failure only logs a code.
   */
  const convertCatalog = async ({ actor, budgetMs }) => {
    if (!catalogPublisher) return { converted: 0, skipped: "unavailable" };
    try {
      const result = await catalogPublisher.ensureConverted({
        actor,
        budgetMs,
      });
      if (result.converted) catalogChanged();
      return result;
    } catch (error) {
      logSafely(logger ?? (() => {}), {
        event: "catalog-convert-failed",
        code: typeof error?.code === "string" ? error.code : "convert-failed",
      });
      return { converted: 0, skipped: "failed" };
    }
  };
  let catalogCompatibility;
  // DG-129: a commit that rewrote the hosted catalog outside the catalog
  // routes (an approval into Public/Catalog, a deletion) refreshes it.
  let catalogChanged = () => {};
  // DG-129: administrator catalog writes publish Public/Catalog documents
  // through the policy-checked content and review services, built below.
  let catalogPublisher = null;
  // DG-575: the resolution the render jobs ask what a story's slides place.
  let storySlideReferences = null;
  // The private content engine loader shared by the catalog and the MCP authoring tools.
  const loadEngine =
    seams.loadEngine ?? (() => import("../../.managed/content-engine.mjs"));
  /**
   * DG-312: the release notes an announcement may include, newest first as
   * About Atlas lists them: every note with a version, and the running
   * release's note when it has none yet. Each as `{version, date, title,
   * paragraphs, changes}`.
   */
  const announcementReleases = async () => {
    const engine = await loadEngine();
    const notes = engine.RELEASE_NOTES ?? [];
    const current = engine.currentNoteIndex(notes, releaseVersion ?? null);
    return notes.flatMap((note, index) => {
      const version =
        note.version ?? (index === current ? releaseVersion : null);
      if (!version || !/^[a-zA-Z0-9._+-]{1,128}$/.test(version)) return [];
      return [
        {
          version,
          date: note.date ?? null,
          title: note.title,
          paragraphs: engine.releaseNoteParagraphs(note),
          changes: note.changes.map((change) => ({
            type: change.type,
            text: change.text,
          })),
        },
      ];
    });
  };
  // One registry of credential revocation hooks for the whole composition,
  // with the personal API key hook: suspension and forced sign-out revoke
  // and count keys through it, and the key services and key authentication
  // refuse any registry without it. Registered whatever the pepper: keys
  // created under an earlier pepper still end with their person's access.
  const credentialRevocations = registerApiKeyRevocation(
    createCredentialRevocations(),
  );
  if (store) {
    dependencies.store = storeAdapter(store, probeOptions);
    dependencies.policy = policyAdapter(
      store,
      clock,
      probeOptions,
      Boolean(cursors.pagination),
    );
    // DG-401: the setup wizard's server side on an empty database. Its
    // routes answer 404 unless setup is open and the caller holds the
    // one-time token's session (setup.mjs); secrets are sealed under the
    // cursor keyring, refused without it. `seams.createSetupService` (DG-399
    // D6) is the development walk's factory, which wraps this one for the
    // stand-in single sign-on provider on 127.0.0.1; production passes none.
    dependencies.setup = (seams?.createSetupService ?? createSetupService)({
      store,
      setup: services?.setup,
      keys: cursors.keys ?? null,
      clock,
      logger: (event) => logSafely(logger ?? (() => {}), event),
      // DG-505: finishing setup puts the stored organization names in effect at once.
      applyOrganization: setOrganizationOverride,
      // DG-401 slice C2: the development walk's stand-in provider network
      // (scripts/dev-entra-fake.mjs); production passes no seam.
      ...(seams?.setupProbes ? { probes: seams.setupProbes } : {}),
    });
  }
  // DG-388: the convert service's settings, read once; its status is reported below.
  const convertConfig = convertServiceConfigFrom(services?.convertService);
  if (identityConfig && store) {
    // DG-403: the byte store port, its adapter chosen by ATLAS_STORAGE
    // (unset: database, the only adapter; config.mjs refuses any other).
    const byteStore = createByteStore({ config: services?.storage, store });
    const scimLog = (event) => logSafely(logger ?? (() => {}), event);
    const identity = provider
      ? provider.createIdentity({
          config: identityConfig,
          store,
          clock,
          readinessCacheMs,
          scimLog,
          credentialRevocations,
        })
      : selectedIdentity.createIdentity({
          config: identityConfig,
          store,
          clock,
          readinessCacheMs,
          // DG-400 S1: the SCIM adapter's `scim-request` and
          // `scim-unavailable` lines (Better Auth with single sign-on only).
          scimLog,
          // DG-400 S2: a SCIM deactivation revokes API keys through the
          // shared registry, as an administrator's suspension does.
          credentialRevocations,
          ...(seams.oidcConfigurationFactory
            ? { oidcConfigurationFactory: seams.oidcConfigurationFactory }
            : {}),
          ...(seams.directory ? { directory: seams.directory } : {}),
          ...(seams.directoryFetch
            ? { directoryFetch: seams.directoryFetch }
            : {}),
          // Delegated access keeps each person's refresh token sealed in the
          // database (owner decision 2026-10-21); without cursor keys it
          // stays in this process only.
          ...(cursors.keys ? { heldTokenKeys: cursors.keys } : {}),
          // How long session directory checks take, and whether a request
          // waited for one (directory-check entries).
          logger: (event) => logSafely(logger ?? (() => {}), event),
          // DG-397: the Better Auth engine's own pool reaches the store's
          // database (its schema `auth`); `seams.identityEngine` replaces
          // the engine in tests.
          ...(selectedIdentity.kind === "better-auth"
            ? {
                database: {
                  connectionString: services.store?.connectionString,
                  ssl:
                    services.store?.tls === "disable"
                      ? false
                      : { rejectUnauthorized: true },
                },
                ...(seams.identityEngine
                  ? { engine: seams.identityEngine }
                  : {}),
                // DG-521: single sign-on requests reach private networks
                // under the connection tests' policy
                // (ATLAS_PROBE_PRIVATE_NETWORKS, sso-network.mjs).
                privateNetworks:
                  services?.setup?.probePrivateNetworks ?? "allow",
              }
            : {}),
        });
    closeIdentity = () => identity.close?.();
    dependencies.identity = identityAdapter(identity, identityConfig);
    // Contract D1 `routes`: the adapter's own paths, mounted by app.mjs
    // before every other /api route (the development sign-in mounts its
    // routes through its harness instead).
    if (!provider && selectedIdentity.routes)
      dependencies.identityRoutes = Object.freeze({
        prefix: selectedIdentity.routes.prefix,
        handle: ({ req, res, requestId }) =>
          selectedIdentity.routes.handle({ req, res, identity, requestId }),
      });
    // DG-333 "Served skill": the Atlas skills for an MCP client, stamped with the tool
    // contract version and this release: the settings MCP tab downloads them
    // (GET /api/v1/mcp-skills, one skill or all at once) and a connected assistant reads
    // the same files through guide (owner decision 2026-11-24).
    dependencies.skills = createSkillService({
      build: releaseVersion ?? "development",
    });
    // DG-388 convert service (protocol v1): both settings or neither. Without a
    // usable service every import feature answers 503 convert-unavailable, not
    // retryable; web readiness never waits for it (readiness.mjs probes identity,
    // policy and store only), and its URL and token never reach a log. Only
    // beside the signed-in routes that will use it (none without identity).
    dependencies.convertService = createConvertService({
      status: convertConfig.status,
      client:
        convertConfig.status === "configured"
          ? createConvertServiceClient({
              config: convertConfig,
              logger: (event) => logSafely(logger ?? (() => {}), event),
              clock,
            })
          : undefined,
    });
    // One administrator group seam for every service that decides who is an
    // administrator (see administratorEvidenceFrom).
    const administratorEvidence = administratorEvidenceFrom({
      tenantId: identityConfig.tenantId,
      seams,
      identity,
    });
    // DG-337: one tree and role map cache for the process: every service
    // context and the read services decide from the same cached tree.
    const roleMaps = roleMapsFor(store);
    const readServices = (
      seams.createReadServices ?? createManagedReadServices
    )({
      store,
      clock,
      tenantId: identityConfig.tenantId,
      administratorEvidence,
      roleMaps,
      // DG-111 step 6: full-text search matches with the content engine.
      loadEngine,
      // DG-510: a failed sharing names read is logged, never swallowed.
      logger: (event) => logSafely(logger ?? (() => {}), event),
    });
    // Personal profile: the name is the person's own only where the provider allows it.
    dependencies.profiles = createProfileServices({
      store,
      clock,
      tenantId: identityConfig.tenantId,
      nameEditable: provider?.kind === "development",
      // Delegated directory access: the company photo fills an empty picture.
      ...(typeof identity.ownPhoto === "function"
        ? { directoryPhoto: identity.ownPhoto }
        : {}),
    });
    dependencies.sessions = sessionAdapter(readServices, dependencies.profiles);
    // DG-108 hosted catalog: routes, validation base and startup seeding share one provider.
    {
      const tenantId = identityConfig.tenantId;
      const provider = createHostedCatalogProvider({
        store,
        tenantId,
        clock,
        ...(seams.catalogVersionCheckMs === undefined
          ? {}
          : { checkMs: seams.catalogVersionCheckMs }),
      });
      catalogCompatibility = createCatalogCompatibility({
        loadEngine,
        currentCatalog: provider,
      });
      dependencies.catalog = createHostedCatalogServices({
        store,
        clock,
        tenantId,
        administratorEvidence,
        loadEngine,
        publisher: () => catalogPublisher,
        onChange: () => provider.invalidate(),
        logger: (event) => logSafely(logger ?? (() => {}), event),
      });
      catalogChanged = () => provider.invalidate();
      seedCatalog = async () => {
        try {
          const engine = await loadEngine();
          // DG-347: the pack's curated collection and entry upgrade travel with the release
          // they upgrade.
          const release = engine.RELEASE_CATALOG && {
            ...engine.RELEASE_CATALOG,
            curation: engine.RELEASE_CURATION ?? null,
            entryUpgrade: engine.RELEASE_ENTRY_UPGRADE ?? null,
          };
          if (!release)
            throw Object.assign(new Error(), { code: "no-release" });
          const result = await seedCatalogIfEmpty(store, release, { tenantId });
          provider.invalidate();
          logSafely(logger ?? (() => {}), {
            event: "catalog-seed",
            seeded: result.seeded,
            version: result.version,
            // DG-443: corrections skipped for a stored file past a YAML bound (names only).
            ...(result.skipped ? { skipped: result.skipped } : {}),
          });
          return result;
        } catch (error) {
          logSafely(logger ?? (() => {}), {
            event: "catalog-seed-failed",
            code: typeof error?.code === "string" ? error.code : "seed-failed",
          });
          return { seeded: false, failed: true };
        }
      };
    }
    // Every `/api/v1` adapter below needs policy-bound cursor pagination;
    // without valid ATLAS_CURSOR_KEYS none is built and the routes are 503.
    // One instance of each policy-checked service is shared by all adapters,
    // so reads, writes, history and deletion see the same configuration.
    if (cursors.pagination) {
      const tenantId = identityConfig.tenantId;
      // Every service context gets the administrator seam: inside the Public
      // area the policy needs to know whether the actor is an administrator.
      const serviceConfig = {
        store,
        clock,
        tenantId,
        administratorEvidence,
        roleMaps,
        onCatalogChange: () => catalogChanged(),
      };
      // DG-403: the mail port, its adapter chosen by ATLAS_MAIL (unset:
      // graph-delegated with Entra sign-in, else none). The services send
      // invitation, share, fix notice and announcement emails through it.
      const mail = (seams.createMail ?? createMail)({
        config: services?.mail,
        identityKind: selectedIdentity.kind,
        directory: identity.principals,
        logger: (event) => logSafely(logger ?? (() => {}), event),
        // DG-521: every SMTP connection under the connection tests'
        // address policy (ATLAS_PROBE_PRIVATE_NETWORKS).
        privateNetworks: services?.setup?.probePrivateNetworks ?? "allow",
      });
      // DG-398: the Better Auth engine sends its password reset (and any
      // address confirmation) through the same port, from the system sender.
      identity.attachMail?.(mail);
      // DG-150: an approval (review services) or a trash (deletion and
      // folder services) queues its part change; the drain after the commit
      // logs the cut of a capped fan-out here and, S2, emails the people who
      // chose an email for each change, from the system sender, linking the
      // configured public origin.
      const partNotices = {
        logger: (event) => logSafely(logger ?? (() => {}), event),
        mail,
        origin: identityConfig.origin,
      };
      // DG-259: a product icon its catalog entry draws already writes no
      // catalog revision; only the review services and the starter seed
      // project a product's icon, so only they receive the reader.
      const shippedIcon = shippedIconReader({
        loadEngine,
        releaseIcon: releaseIconReader(iconRoot),
      });
      // The services that validate content against the catalog share the hosted-catalog base.
      const catalogConfig = {
        ...serviceConfig,
        catalogCompatibility,
        // DG-258: the save of a product checks its entry against the
        // release's icons too.
        loadEngine,
      };
      // DG-210: one notifier for comment, take-over and review notes; each
      // delivery runs after its command committed and never fails it.
      const notifier = (seams.createNotifier ?? createNotifier)({
        store,
        tenantId,
        administratorEvidence,
        logger: (event) => logSafely(logger ?? (() => {}), event),
      });
      // Owner decision 2026-11-04: an owner's create or save in the Public
      // area publishes that revision once it has committed, so every
      // signed-in reader sees it. The review services are made further down;
      // a publish they refuse (or that fails) leaves the write a draft and
      // is logged, never raised. DG-593: when a table the chart reads is why,
      // the answer is `{ stayedDraft }`, for the save's own answer.
      let publishPublicHead = null;
      const publishPublic = async ({ actor, documentId, requestId }) => {
        if (typeof publishPublicHead !== "function") return null;
        try {
          return await publishPublicHead({ actor, documentId, requestId });
        } catch (error) {
          logSafely(logger ?? (() => {}), {
            event: "public-auto-publish-failed",
            requestId,
            documentId,
            ...publishBlock(error),
          });
          const stayedDraft = stayedDraftFor(error);
          return stayedDraft && { stayedDraft };
        }
      };
      // DG-574: an owned chart's save in Public publishes its parent again in
      // the save's own transaction. A refused publication leaves the save a
      // draft and is logged; what must fail the save is raised. DG-593: answers
      // `{ stayedDraft }` as `publishPublic` does.
      let publishSaved = null;
      const publishSavedOwned = async (tx, args) => {
        if (typeof publishSaved !== "function") return null;
        let stayedDraft = null;
        const published = await publishSaved(tx, {
          ...args,
          refused: (error) => {
            logSafely(logger ?? (() => {}), {
              event: "public-auto-publish-failed",
              requestId: args.requestId,
              documentId: args.documentId,
              ...publishBlock(error),
            });
            stayedDraft = stayedDraftFor(error);
          },
        });
        return published ?? (stayedDraft && { stayedDraft });
      };
      // DG-585: a choice rename's rows, in the table save's own transaction. The row services
      // are made further down; until then (and in a wiring without them) a save naming
      // `renameOptions` is refused before anything is written.
      let renameChoiceCells = null;
      // DG-586: the same services apply a table's new version to its links and cells, for a
      // save and for an approval, and name a refused circle.
      let tableRowsOfSaves = null;
      const applyTableDefinition = async (tx, args) =>
        tableRowsOfSaves?.applyDefinition?.(tx, args);
      const nameTableCircle = async (tx, actor, error) =>
        tableRowsOfSaves?.nameCircle?.(tx, actor, error) ?? error;
      configureTableGraph(services?.tableLimits);
      const contentServices = (
        seams.createContentServices ?? createContentServices
      )({
        ...catalogConfig,
        publishPublic,
        publishSavedOwned,
        renameTableOptions: (tx, args) => {
          if (typeof renameChoiceCells !== "function")
            throw new StoreError("invalid-input");
          return renameChoiceCells(tx, args);
        },
        applyTableDefinition,
        nameTableCircle,
        // DG-587: example rows of new tables, one table as a workbook's map shows it, and the
        // rows a template takes from it.
        seedTableRows: async (tx, args) =>
          tableRowsOfSaves?.seedRows?.(tx, args),
        tableOverview: async (tx, args) => {
          if (!tableRowsOfSaves) throw new StoreError("unavailable");
          return tableRowsOfSaves.overview(tx, args);
        },
        tableExampleRows: async (tx, args) => {
          if (!tableRowsOfSaves) throw new StoreError("unavailable");
          return tableRowsOfSaves.examples(tx, args);
        },
        // DG-331: a document save checks its ::catalog lines against the saver's catalog.
        catalogEntries: async ({ actor }) =>
          typeof dependencies.catalog?.readEntries === "function"
            ? dependencies.catalog.readEntries({ actor, scope: "mine" })
            : null,
        // DG-609 D5: a PDF design system import reads its file through the convert service.
        convertService: dependencies.convertService,
        // DG-584: a table copy's rows, in the copy's own transaction.
        copyTableRows: (args) =>
          copyTableRows({
            ...args,
            tenantId,
            applyDefinition: (tx, change) =>
              tableRowsOfSaves?.applyDefinition?.(tx, change),
            ...(services?.tableLimits ? { limits: services.tableLimits } : {}),
          }),
      });
      const historyServices = (
        seams.createHistoryServices ?? createHistoryServices
      )({ ...catalogConfig, contentServices });
      // DG-543: merging whiteboards; a read of a retired board answers the board it went into.
      dependencies.whiteboardMerges = (
        seams.createWhiteboardMerges ?? createWhiteboardMerges
      )({ ...serviceConfig, contentServices });
      dependencies.reads = domainReadAdapter({
        tenantId,
        pagination: cursors.pagination,
        readServices,
        historyServices,
        forwardOf: dependencies.whiteboardMerges.forwardOf,
      });
      // DG-57 step 2 write slice. Folder commands inspect selected principals
      // through the identity's own directory (identity.principals: the same
      // Graph client, bounds and fail-closed errors as sign-in), narrowed to
      // inspection and search and never handed to routes. People search
      // (DG-74) runs only when ATLAS_ENTRA_PRINCIPAL_SEARCH is "true" (else
      // 503). Group principals need the directory's group read, which no
      // variable enables, so a group selection fails closed (503) and a
      // group search finds nothing. Folder deletion (empty folders only)
      // needs no directory work. Root bootstrap,
      // the orphaned-folder list and orphan-owner recovery are for
      // administrators only (the shared group seam or an active Atlas grant;
      // see administratorEvidenceFrom); anyone else's root bootstrap is 403.
      // One per-credential and process-wide directory search limit, shared by
      // people search and the administration directory search (DG-130).
      const principalSearchLimiter = createPrincipalSearchLimit(
        {},
        serviceConfig.clock ?? Date.now,
      );
      // DG-130/DG-309: one invitation email limit for invitations and the
      // feedback fix notice email.
      const invitationEmailLimit = createInvitationEmailLimit({
        clock: serviceConfig.clock ?? Date.now,
      });
      const folderServices = (
        seams.createFolderServices ?? createFolderServices
      )({
        ...serviceConfig,
        partNotices,
        directory: identity.principals,
        mail,
        administratorEvidence,
        principalSearchLimiter,
        // DG-397 (DG-396 carry-over 4): a person a grant creates is recorded
        // under the composed provider, so their sign-in matches the key.
        identityProvider: selectedIdentity.kind,
        // Owner decision 2026-10-11 (DG-133): the sharing email links the
        // configured public origin, like the invitation email.
        shareEmailOrigin: identityConfig.origin,
        // DG-276: the new owner of a handed-over document is told.
        notifier,
      });
      dependencies.writes = domainWriteAdapter({
        folderServices,
        contentServices,
        // DG-611: a folder names a design system for everything below it.
        folderDesignSystems: (
          seams.createFolderDesignSystemServices ??
          createFolderDesignSystemServices
        )(serviceConfig),
        readFolder: ({ actor, folderId }) =>
          readServices.folder({ actor, folderId }),
      });
      // DG-109 step 1 private copies (G-CAPACITY copy part, 2026-10-10: no
      // per-person limit) over the write adapter's content services. The copy
      // route runs only over this adapter, never over `writes`.
      dependencies.copies = copyAdapter({ contentServices });
      // DG-110 step 1b component lifecycle over the same content services
      // (prepared saves with component.write), the hosted catalog and the
      // shared read services. Without the hosted catalog the routes are 503.
      // A seam without prepared commands or the scan (test doubles) leaves
      // the component routes unmounted-equivalent: 503, never a partial adapter.
      if (
        dependencies.catalog &&
        contentServices.preparedCommands &&
        typeof readServices.scan === "function"
      )
        dependencies.components = componentAdapter({
          componentServices: (
            seams.createComponentServices ?? createComponentServices
          )({
            ...catalogConfig,
            contentServices,
            catalog: dependencies.catalog,
            loadEngine,
            readServices,
            publicError: replaceFailure,
          }),
          reads: dependencies.reads,
        });
      // DG-77 history routes: compare, revision snapshot and restore over the
      // same history, content and read services. historyAdapter throws when
      // one is incomplete, so a broken seam fails composition (store closed).
      dependencies.history = historyAdapter({
        historyServices,
        contentServices,
        readServices,
      });
      // DG-212 history timeline: list with filters, summary edits and the
      // history compare, over the same history services. A history seam
      // without them (an older test double) leaves the routes 503.
      if (typeof historyServices.list === "function")
        dependencies.historyTimeline = historyTimelineAdapter({
          historyServices,
          tenantId: dependencies.reads.tenantId,
          pagination: dependencies.reads.pagination,
        });
      // DG-137 D5 reference routes: a document's parts resolved for the
      // reader over the same policy-checked source selection.
      const documentResolution = (
        seams.createDocumentResolution ?? createDocumentResolution
      )(catalogConfig);
      dependencies.references = referencesAdapter({
        resolution: documentResolution,
      });
      storySlideReferences = documentResolution;
      // DG-288 story session manifest: a story resolved for the reader over
      // the same policy-checked source selection, nothing stored.
      dependencies.storyManifests = storyManifestAdapter({
        resolution: (seams.createStoryResolution ?? createStoryResolution)(
          catalogConfig,
        ),
      });
      // DG-139 step 5 document images: staged uploads and the authorized
      // byte reads, with the bytes in the database (owner decision
      // 2026-10-15), the only adapter of the byte store port (DG-403).
      dependencies.assets = (seams.createAssetServices ?? createAssetServices)({
        ...serviceConfig,
        byteStore,
      });
      // DG-157 document Media: the pictures and folders of a Markdown
      // document, stored as the image uploads above store their bytes.
      dependencies.media = mediaAdapter(
        (seams.createMediaServices ?? createMediaServices)({
          ...serviceConfig,
          byteStore,
        }),
      );
      // DG-313 and DG-335: one guarded picture downloader (image-fetch.mjs:
      // its SSRF checks, byte cap and per-person download bucket), shared by
      // image_create's service, the MCP media facade's uploads by url and the
      // browser's "From link" (DG-536), so all count against the same
      // per-person limit.
      const imageFetch = (seams.createImageFetch ?? createImageFetch)()
        .fetchImage;
      dependencies.imageFetch = imageFetch;
      // DG-165 document Blocks: the chart, table and other block assets of
      // a Markdown document, each with its own revision log.
      dependencies.blocks = blockAdapter(
        (seams.createBlockServices ?? createBlockServices)(serviceConfig),
      );
      // DG-145 step 2: promote an image a Markdown document uses to an Image
      // asset document over the same content and read services. A seam
      // without prepared commands (test doubles) leaves the route 503.
      // DG-313: the same services add a picture from MCP `image_create`
      // (bytes into the database byte store, or a guarded download through
      // image-fetch.mjs).
      if (
        contentServices.preparedCommands?.prepareCreateImage &&
        typeof readServices.authoringDocument === "function"
      )
        dependencies.imageAssets = imageAssetAdapter({
          imageAssets: (
            seams.createImageAssetServices ?? createImageAssetServices
          )({
            ...serviceConfig,
            contentServices,
            readServices,
            byteStore,
            fetchImage: imageFetch,
          }),
        });
      // DG-222-C: a brand template imported from a PowerPoint template, created as an
      // unpublished draft over the same content services. A seam without the template create
      // (test doubles) leaves the route 503.
      if (
        typeof contentServices.createTemplate === "function" &&
        typeof contentServices.authorizeCreate === "function"
      )
        dependencies.templateImports = (
          seams.createTemplateImportServices ?? createTemplateImportServices
        )({ contentServices });
      // DG-201: a Markdown folder import, over the same content and folder services. A seam
      // without prepared commands or folder creation (test doubles) leaves the route 503.
      if (
        typeof contentServices.preparedCommands?.prepareCreate === "function" &&
        typeof folderServices?.create === "function"
      )
        dependencies.markdownImports = (
          seams.createMarkdownImportServices ?? createMarkdownImportServices
        )({ ...catalogConfig, contentServices, folderServices });
      // DG-388: a PDF or Office file imported as a private draft through the convert service;
      // without a usable service the import answers 503 convert-unavailable and the
      // availability read says so. Milestone 5: the same import as a job for MCP file_import,
      // the file sent as bytes or downloaded by its own guarded downloader (image-fetch.mjs
      // with the import's types, limits and per-person bucket).
      dependencies.fileImports = (
        seams.createFileImportServices ?? createFileImportServices
      )({
        ...catalogConfig,
        convertService: dependencies.convertService,
        byteStore,
        fetchFile: (seams.createFileFetch ?? createImageFetch)({
          contentTypes: FILE_FETCH_TYPES,
          limits: FILE_FETCH_LIMITS,
        }),
        describeFailure: fileImportFailure,
      });
      // DG-592: an Excel or CSV file sent in parts, its plan, worked out in a worker thread,
      // and the workbook made from both. Expired files and rows go with the daily jobs.
      dependencies.tableImports = (
        seams.createTableImportServices ?? createTableImportServices
      )({
        ...catalogConfig,
        ...(services?.tableImportLimits
          ? { importLimits: services.tableImportLimits }
          : {}),
        ...(services?.tableLimits ? { tableLimits: services.tableLimits } : {}),
        prepareImportedWorkbook: (given) =>
          contentServices.prepareImportedWorkbook(given),
        // Of a part's link: the configured public origin, never a request header.
        origin: identityConfig.origin,
        logger: (event) => logSafely(logger ?? (() => {}), event),
      });
      dependencies.tableImportTransfers = tableImportTransfersAdapter({
        imports: dependencies.tableImports,
      });
      // DG-222-D: the compiler contract of a published brand template the
      // caller may read, by name and optional version, over the shared engine.
      dependencies.presentationContracts = (
        seams.createPresentationContractServices ??
        createPresentationContractServices
      )({
        ...serviceConfig,
        contentCompatibility: createContentCompatibility({ loadEngine }),
      });
      // DG-283: outside-link details through the guarded server fetch
      // (link-info.mjs); no store access, signed-in sessions only.
      dependencies.linkInfo = (seams.createLinkInfo ?? createLinkInfo)();
      // DG-295 readiness: the story resolved in check mode for the reader,
      // demo framing through link-info; computed per request, nothing stored.
      // A resolution without check mode (a test seam) leaves the route 503.
      const readinessResolution = (
        seams.createStoryResolution ?? createStoryResolution
      )(catalogConfig);
      if (typeof readinessResolution?.inspect === "function") {
        dependencies.storyReadiness = storyReadinessAdapter({
          readiness: (seams.createStoryReadiness ?? createStoryReadiness)({
            resolution: readinessResolution,
            linkInfo: dependencies.linkInfo,
          }),
        });
        // DG-335 E3: the MCP story facade's verb readiness, the same service without
        // link-info: Atlas makes no outside fetch on an assistant's behalf (owner decision
        // 2026-11-23, link preview), so a story's demo framing is reported notChecked.
        dependencies.mcpStoryReadiness = storyReadinessAdapter({
          readiness: (seams.createStoryReadiness ?? createStoryReadiness)({
            resolution: readinessResolution,
          }),
        });
      }
      // DG-294 "Used by": the stories linking a section of a story, for a
      // person who may author it; readable consumers named, the rest counted.
      dependencies.storyConsumers = storyConsumersAdapter({
        consumers: (seams.createStoryConsumers ?? createStoryConsumers)(
          serviceConfig,
        ),
      });
      // DG-319 tags on documents and folders: read and changed through the
      // tag services (edit right to change, read right to see), suggested
      // from the items the caller's folder roles let it read.
      if (typeof readServices.tagSuggestions === "function")
        dependencies.tags = tagsAdapter({
          tags: (seams.createTagServices ?? createTagServices)(serviceConfig),
          reads: readServices,
        });
      // DG-328 theme artwork: the pictures a theme draft names, uploaded by
      // whoever may write that theme and read by anyone signed in.
      dependencies.themeArtwork = themeArtworkAdapter({
        themeArtwork: (
          seams.createThemeArtworkServices ?? createThemeArtworkServices
        )(serviceConfig),
      });
      // DG-549: the font files a theme draft's typefaces name, uploaded by
      // whoever may write that theme and read by anyone signed in.
      dependencies.themeFonts = themeFontsAdapter({
        themeFonts: (seams.createThemeFontServices ?? createThemeFontServices)(
          serviceConfig,
        ),
      });
      // DG-551: a whole theme package in and out as one bundle, its files over
      // links of their own. Both go through the content services' design
      // drafts, so a composition whose content services have none offers neither.
      let designBundles = null;
      if (contentServices.designDrafts) {
        const bundles = (
          seams.createDesignBundleServices ?? createDesignBundleServices
        )({ ...serviceConfig, content: contentServices });
        const transfers = (
          seams.createDesignTransferServices ?? createDesignTransferServices
        )({
          ...serviceConfig,
          content: contentServices,
          bundles,
          // The configured public origin, never a request header.
          origin: identityConfig.origin,
        });
        dependencies.designTransfers = designTransfersAdapter({ transfers });
        designBundles = {
          uploadLink: (args) => transfers.uploadLink(args),
          uploadedBundle: (args) => transfers.uploadedBundle(args),
          importBundle: (args) => bundles.importBundle(args),
          exportBundle: (args) => transfers.downloadLink(args),
        };
      }
      // DG-335: the design facade's services, the ones the Design routes
      // use: the impact report (getDesignImpact) and the theme artwork
      // upload (uploadThemeArtwork); DG-547: the version a theme package
      // draft needs (packageBump, a design write's dry run). Built here once so the MCP adapter and
      // anything composing from these dependencies share the same object.
      // DG-610: the workspace's brand settings, for their admin routes and the design facade's
      // brand-settings verb (read only over MCP; the change stays browser-only).
      const brandSettingsServices = createBrandSettings(catalogConfig);
      if (
        typeof dependencies.presentationContracts?.designImpact ===
          "function" &&
        typeof dependencies.presentationContracts.packageBump === "function" &&
        typeof dependencies.themeArtwork?.upload === "function"
      )
        dependencies.design = Object.freeze({
          impact: (args) =>
            dependencies.presentationContracts.designImpact(args),
          packageBump: (args) =>
            dependencies.presentationContracts.packageBump(args),
          uploadArtwork: (args) => dependencies.themeArtwork.upload(args),
          // DG-610: the brand settings, as their admin read answers an administrator.
          brandSettings: (args) => brandSettingsServices.mcpSettings(args),
          // DG-549: the font verbs upload and look up font files the same way.
          uploadFont: (args) => dependencies.themeFonts.upload(args),
          knownFonts: (args) => dependencies.themeFonts.known(args),
          // DG-552: a draft's preview and its sample set, and a proposal's preview, as their
          // routes serve them.
          ...(typeof dependencies.presentationContracts.designPreview ===
          "function"
            ? {
                proposalPreview: (args) =>
                  dependencies.presentationContracts.designPreview(args),
              }
            : {}),
          ...(typeof dependencies.presentationContracts.draftPreview ===
          "function"
            ? {
                draftPreview: (args) =>
                  dependencies.presentationContracts.draftPreview(args),
              }
            : {}),
          // DG-608 (C7): a draft's impact counts, as its route serves them.
          ...(typeof dependencies.presentationContracts.draftImpact ===
          "function"
            ? {
                draftImpact: (args) =>
                  dependencies.presentationContracts.draftImpact(args),
              }
            : {}),
          ...(typeof dependencies.presentationContracts.setDesignSamples ===
          "function"
            ? {
                setSamples: (args) =>
                  dependencies.presentationContracts.setDesignSamples(args),
              }
            : {}),
          ...designBundles,
        });
      // DG-143 "Used in": the documents that pin a document, filtered for
      // the caller, paged with the read adapter's cursor pagination.
      dependencies.usedIn = usedInAdapter({
        usedIn: (seams.createUsedIn ?? createUsedIn)(serviceConfig),
        pagination: cursors.pagination,
        tenantId,
      });
      // DG-533, DG-537: a whiteboard's scopes and placement states, for the
      // placements route and the MCP whiteboard tool.
      dependencies.whiteboards = (
        seams.createWhiteboardScopes ?? createWhiteboardScopes
      )(serviceConfig);
      // DG-76: the one review service instance (proposals, review and
      // publication reads below; the project stage move's publication).
      // DG-315: an approval that merges a stale proposal saves the merged
      // text through the content services' prepared save.
      const reviewServices = (
        seams.createReviewServices ?? createReviewServices
      )({
        ...serviceConfig,
        notifier,
        shippedIcon,
        contentServices,
        partNotices,
        // DG-586: an approval into a table moves its rows' links as a save of it does.
        applyTableDefinition,
        // DG-588: the rows, copies and answers that go to Public with a table.
        tablePublishing: () => tableRowsOfSaves?.publishing ?? null,
      });
      if (typeof reviewServices.publishPublicHead === "function")
        publishPublicHead = reviewServices.publishPublicHead;
      if (typeof reviewServices.publishSavedOwned === "function")
        publishSaved = reviewServices.publishSavedOwned;
      // DG-260 projects: the list, the resolved project, create and the
      // key-by-key edit over the content and folder services, and a
      // project's uses, paged with the read adapter's cursor pagination.
      // DG-261: the stage move publishes through the review services and
      // notifies through the notifier. A test seam whose content or folder
      // services lack the project methods leaves the routes 503.
      // DG-488: the project services' application listing, for Home's needs.
      let homeProjectServices = null;
      if (
        typeof contentServices.prepareProjectFile === "function" &&
        typeof folderServices.createProjectFolder === "function"
      ) {
        const projectServices = (
          seams.createProjectServices ?? createProjectServices
        )({
          ...serviceConfig,
          content: contentServices,
          folders: folderServices,
          loadEngine,
          reviewServices,
          notifier,
        });
        homeProjectServices = projectServices;
        const usedIn = (seams.createUsedIn ?? createUsedIn)(serviceConfig);
        dependencies.projects = projectAdapter({
          projects: projectServices,
          usedIn,
          pagination: cursors.pagination,
          tenantId,
        });
        // DG-256 products: the tree, the resolved product and create, over
        // the same instance, and DG-258 their uses (a test seam without them
        // leaves the routes 503). DG-259: and the create from a catalog entry,
        // over the same project services, the hosted catalog and its own
        // Image asset services.
        if (typeof projectServices.listProducts === "function")
          dependencies.products = productAdapter({
            products: projectServices,
            usedIn,
            pagination: cursors.pagination,
            tenantId,
            fromCatalog:
              typeof dependencies.catalog?.readEntry === "function" &&
              contentServices.preparedCommands?.prepareCreateImage
                ? createProductFromCatalogService({
                    store,
                    tenantId,
                    loadEngine,
                    catalog: dependencies.catalog,
                    projects: projectServices,
                    images: (
                      seams.createImageAssetServices ?? createImageAssetServices
                    )({
                      ...serviceConfig,
                      contentServices,
                      readServices,
                      byteStore,
                    }),
                    releaseIcon: releaseIconReader(iconRoot),
                  })
                : null,
          });
      }
      // DG-143 owner inbox: the signed-in person's entries, each checked
      // again at read time, paged with the read adapter's cursor pagination.
      // DG-150: the settings say whether change email can go.
      const inboxServices = (seams.createInbox ?? createInbox)({
        ...catalogConfig,
        mail,
        changeEmailOrigin: identityConfig.origin,
      });
      dependencies.inbox = inboxAdapter({
        inbox: inboxServices,
        pagination: cursors.pagination,
        tenantId,
      });
      // DG-338 change stream (`GET /api/v1/events`): only when the server
      // setting is on (`services.eventStreamEnabled`, config.mjs); off, the
      // route answers 503 `events-disabled`. Every event is filtered for the
      // stream's reader at delivery (event-services.mjs `listVisible`).
      if (services?.eventStreamEnabled === true) {
        eventHub = createEventStreamHub({
          events: createEventServices(serviceConfig),
          codec: cursors.codec,
          tenantId,
          clock,
          logger,
          // ATLAS_EVENT_STREAM_LIFETIME_MS (config.mjs, already bounded)
          // shortens a stream's life below a host's request cut.
          limits:
            services.eventStreamLifetimeMs === undefined
              ? seams.eventStreamLimits
              : {
                  ...seams.eventStreamLimits,
                  lifetimeMs: services.eventStreamLifetimeMs,
                },
        });
        dependencies.events = eventHub;
      }
      // DG-143 reader change marks: the parts of a document's live view
      // that changed since the reader's last visit, resolved as the
      // references routes resolve them.
      // DG-205 asset views: the visit writes its view through the same
      // service the views routes and asset_stats read.
      const viewServices = (seams.createViewServices ?? createViewServices)(
        catalogConfig,
      );
      // DG-487: the same adapter serves GET /me/recent, paged with the read
      // adapter's cursor pagination.
      dependencies.viewStats = viewsAdapter({
        views: viewServices,
        pagination: cursors.pagination,
        tenantId,
      });
      // DG-217 collaboration statistics: daily rollups of views, comments
      // and revisions, authorized as the views; the daily job rolls up every
      // missing completed day (startDailyJobs).
      const statsServices = (seams.createStatsServices ?? createStatsServices)({
        ...catalogConfig,
        views: viewServices,
      });
      dependencies.activity = statsAdapter({ stats: statsServices });
      dailyJobs.register("stats-rollup", () => statsServices.catchUp());
      // DG-339: access marks that can no longer change what any reader is
      // shown (not the newest of their group, older than a resume ID lives)
      // are deleted here, never on a request (access-mark-prune.mjs).
      dailyJobs.register("access-marks", () =>
        pruneAccessMarks({ store, clock }),
      );
      // DG-592: an Excel or CSV file nobody finished importing, and its plan, are deleted
      // half an hour after the last step; here the ones no later start or stop removed.
      dailyJobs.register("table-imports", () =>
        cleanTableImportsDaily({
          store,
          clock,
          logger: (event) => logSafely(logger ?? (() => {}), event),
        }),
      );
      // DG-521: stored request answers older than the 7-day replay window
      // are deleted here in bounded batches, never on a request; the window
      // is fixed in the database (migration 126, request-answer-prune.mjs).
      dailyJobs.register("request-answers", () =>
        pruneRequestAnswers({ store }),
      );
      // DG-594: a table's changes older than the kept days (the operator
      // setting ATLAS_TABLE_CHANGES_DAYS, 90 by default and at least) are
      // deleted here in bounded batches, never on a request; the floor is
      // fixed in the database (migration 160, table-changes-prune.mjs).
      dailyJobs.register("table-changes", () =>
        pruneTableChanges({
          store,
          keepDays: services?.tableChangesDays ?? TABLE_CHANGES_DAYS.default,
          log: (event) => logSafely(logger ?? (() => {}), event),
        }),
      );
      // DG-81: one db-telemetry line a day with the database's and the
      // growing tables' sizes and row estimates, no row content
      // (db-telemetry.mjs).
      dailyJobs.register("db-telemetry", () =>
        recordDatabaseTelemetry({
          store,
          log: (event) => logSafely(logger ?? (() => {}), event),
        }),
      );
      // DG-501: a search row stored without the content engine is rebuilt
      // without a restart: one bounded repair pass shortly after the write
      // commits, and this daily pass, under the repair's advisory lock, for
      // what that one left (counts only in the log; search-text.mjs).
      searchRetry = retrySearchRepair(store, {
        log: (event) => logSafely(logger ?? (() => {}), event),
      });
      dailyJobs.register("search-index-repair", async () => {
        const result = await backfillSearchText(store, {
          maxBatches: SEARCH_REPAIR_DAILY_BATCHES,
        });
        logSafely(logger ?? (() => {}), {
          event: "search-index-repair",
          ...result,
        });
      });
      // DG-150: a part change still queued (the server stopped between the
      // approval or trash and its drain) reaches the inboxes here, oldest
      // first, each in its own transaction; also at every start.
      dailyJobs.register("part-change-drain", async () => {
        const result = await drainPartNotices(store, {
          content: createContentCompatibility({ loadEngine }),
          logger: partNotices.logger,
        });
        logSafely(logger ?? (() => {}), {
          event: "part-change-drain",
          ...result,
        });
      });
      // DG-150: the daily summary email of part changes, for the people who
      // chose one a day; claimed once per person even with several
      // processes, and at most about once a day although it also runs at
      // every start (CHANGE_DIGEST_GAP_HOURS).
      dailyJobs.register("change-digest", async ({ now } = {}) => {
        const result = await sendChangeDigests(store, {
          mail,
          origin: identityConfig.origin,
          logger: partNotices.logger,
          ...(now ? { now } : {}),
        });
        logSafely(logger ?? (() => {}), { event: "change-digest", ...result });
      });
      // DG-557: the one-time conversion of the older charts in documents and
      // stories, only when the operator turned it on (ATLAS_CHART_CONVERSION,
      // off by default until they reviewed it on copies). At every start and
      // once a day; a run that finds another converting (another replica)
      // stops (chart-conversion-services.mjs, its advisory lock). Once nothing
      // is left it looks and converts nothing. The totals line names ids and
      // codes only.
      if (services?.chartConversion === true)
        dailyJobs.register("chart-conversion", async () => {
          const totals = await runChartConversion({
            conversion: createChartConversionServices({ store }),
            apply: true,
          });
          logSafely(logger ?? (() => {}), {
            event: "chart-conversion",
            status:
              totals.stopped === "busy"
                ? "busy"
                : Object.keys(totals.failed).length
                  ? "incomplete"
                  : "complete",
            ...totals,
          });
        });
      else
        logSafely(logger ?? (() => {}), {
          event: "chart-conversion",
          status: "off",
        });
      // DG-572: one line a day on how the operator's restore tests stand; the
      // recovery-test alert reads it (restore-test-status.mjs).
      dailyJobs.register("restore-test", () =>
        recordRestoreTestStatus({
          store,
          tenantId,
          clock,
          limitDays: services?.restoreTestDays ?? null,
          log: (event) => logSafely(logger ?? (() => {}), event),
        }),
      );
      // DG-308 user feedback: always saved; filed to GitHub by the worker
      // once an administrator set a repository and token. A GitHub API base
      // other than the default or a loopback test server disables filing
      // (submissions are still saved).
      let feedbackGitHub = null;
      try {
        feedbackGitHub = createGitHubClient({
          fetch: seams.feedbackFetch ?? globalThis.fetch,
          base: githubApiBase(services?.feedbackGitHubApi ?? undefined),
        });
      } catch {
        logSafely(logger ?? (() => {}), {
          event: "feedback-github-disabled",
          code: "invalid-api-base",
        });
      }
      // DG-309: the fix notice email goes out through the identity's own
      // directory, links the configured public origin and shares the
      // invitation email limit (one email per person per 10 minutes, 30
      // per administrator per hour across both).
      feedbackServices = (
        seams.createFeedbackServices ?? createFeedbackServices
      )({
        ...serviceConfig,
        keys: cursors.keys,
        github: feedbackGitHub,
        directory: identity.principals,
        mail,
        origin: identityConfig.origin,
        emailLimit: invitationEmailLimit,
        logger: (event) => logSafely(logger ?? (() => {}), event),
        ...(seams.feedbackWorker ? { worker: seams.feedbackWorker } : {}),
      });
      feedbackWorker = feedbackServices.worker ?? null;
      dependencies.feedback = feedbackAdapter({
        feedback: feedbackServices,
        pagination: cursors.pagination,
        tenantId,
      });
      // DG-312 announcement emails: sent from the administrator's own
      // mailbox through the identity's directory, linking the configured
      // public origin, with the release notes About Atlas shows.
      const announcementServices = (
        seams.createAnnouncementServices ?? createAnnouncementServices
      )({
        ...serviceConfig,
        directory: identity.principals,
        mail,
        origin: identityConfig.origin,
        releases: announcementReleases,
        logger: (event) => logSafely(logger ?? (() => {}), event),
      });
      dependencies.announcements = announcementAdapter({
        announcements: announcementServices,
      });
      // DG-494: the announcement Home shows each person, and their
      // dismissals, from the same services.
      dependencies.homeAnnouncement = homeAnnouncementAdapter({
        announcements: announcementServices,
      });
      const readerMarks = (seams.createReaderMarks ?? createReaderMarks)({
        ...catalogConfig,
        views: viewServices,
      });
      dependencies.readerMarks = readerMarksAdapter({ marks: readerMarks });
      // DG-335 E2a: the same services for the hosted MCP activity facade's
      // visit alone; this adapter admits the personal API key as its own
      // person (the route above never does). No route reads it; mcpAdapter
      // takes it as `mcpReaderMarks`.
      dependencies.mcpReaderMarks = mcpReaderMarksAdapter({
        marks: readerMarks,
      });
      // DG-203 comments: threads, entries, participants and pictures, each
      // call decided by comment-policy.mjs as reading the document. DG-209:
      // accepting a suggestion saves through the content services.
      dependencies.comments = commentsAdapter({
        comments: (seams.createCommentServices ?? createCommentServices)({
          ...catalogConfig,
          notifier,
          contentServices,
        }),
      });
      // DG-204 draft lock and presence: holder, heartbeat, takeover and
      // viewers, each call decided as reading (and for a change, writing)
      // the document. Saves meet the lock through the revision hook.
      dependencies.locks = locksAdapter({
        locks: (seams.createLockServices ?? createLockServices)({
          ...catalogConfig,
          notifier,
        }),
      });
      // DG-584 rows API: pages, query, add, change, delete of a table's
      // rows, each decided on the table's head and written in the row
      // store's one guarded statement. The limits are the operator's
      // (`services.tableLimits`, else the defaults).
      const tableRowServices = (
        seams.createTableRowServices ?? createTableRowServices
      )({
        ...serviceConfig,
        logger: (event) => logSafely(logger ?? (() => {}), event),
        cursorCodec: cursors.codec,
        // DG-585: the people search counts against the principal search's limit.
        principalSearchLimiter,
        ...(services?.tableLimits ? { tableLimits: services.tableLimits } : {}),
        // DG-615 (slice S5): erasure is on only with the operator's
        // ATLAS_TABLE_ERASURE=on (config.mjs); absent, it answers
        // `erasure-off`.
        ...(services?.tableErasure === true ? { tableErasure: true } : {}),
        // DG-590: how long a deleted answer's changes are kept, as "My
        // answers" says it; the same setting the daily job prunes by.
        ...(services?.tableChangesDays
          ? { tableChangesDays: services.tableChangesDays }
          : {}),
      });
      if (typeof tableRowServices.renameChoiceCells === "function")
        renameChoiceCells = tableRowServices.renameChoiceCells;
      tableRowsOfSaves = tableRowServices;
      dependencies.tableRows = tableRowsAdapter({
        // DG-589: a write here reaches this process's open tables at once.
        tableRows: wakingOn(
          tableRowServices,
          ["add", "change", "remove", "erase"],
          () => tableStreams,
        ),
      });
      // DG-590: answering a form, over the same row store and limits. Whoever
      // has the table open learns of an answer at the live page's next look,
      // not at once: nothing here may name the row's table to a respondent.
      dependencies.forms = formsAdapter({
        forms: (seams.createFormServices ?? createFormServices)({
          ...serviceConfig,
          ...(services?.tableLimits
            ? { tableLimits: services.tableLimits }
            : {}),
        }),
      });
      // DG-594: a row's changes (90 days) and restore, over the same row
      // store and limits (the restore limits among them:
      // ATLAS_TABLE_*_PER_RESTORE), written as new changes.
      const tableHistoryServices = (
        seams.createTableHistoryServices ?? createTableHistoryServices
      )({
        ...serviceConfig,
        ...(services?.tableLimits ? { tableLimits: services.tableLimits } : {}),
      });
      dependencies.tableHistory = tableHistoryAdapter({
        tableHistory: wakingOn(
          tableHistoryServices,
          ["restore", "undelete"],
          () => tableStreams,
        ),
      });
      // DG-589: what others changed in a table and who is in it, by the
      // history's own access rules. The page is always served; the stream
      // only with the operator's ATLAS_TABLE_LIVE=on (`services.tableLive`,
      // its limits), else that form answers 503 `table-live-disabled`.
      if (tableHistoryServices.live) {
        const tableLive = createTableLiveServices({
          ...serviceConfig,
          live: tableHistoryServices.live,
        });
        dependencies.tableLive = tableLiveAdapter({ tableLive });
        if (services?.tableLive) {
          tableStreams = createTableLiveHub({
            live: tableLive,
            clock,
            logger,
            limits: { ...services.tableLive, ...seams.tableLiveLimits },
          });
          dependencies.tableStreams = tableStreams;
        }
      }
      // DG-591: what a file made of a table or a workbook may hold, its
      // rows, and the owner's download switch, over the same row store.
      const tableDownloads = (
        seams.createTableDownloadServices ?? createTableDownloadServices
      )({
        ...serviceConfig,
        cursorCodec: cursors.codec,
        ...(services?.tableLimits ? { tableLimits: services.tableLimits } : {}),
      });
      dependencies.tableDownloads = tableDownloadsAdapter({ tableDownloads });
      // DG-141 export records: one record per document export, written
      // before the browser hands the file over, resolved as the references
      // routes resolve the document. DG-591: a table's or a workbook's with
      // the plan of what it holds.
      dependencies.exportRecords = exportRecordsAdapter({
        records: (seams.createExportRecords ?? createExportRecords)({
          ...catalogConfig,
          tableDownloads,
        }),
      });
      // DG-65 step 2 deletion routes over the policy-checked deletion
      // services and the read adapter's cursor pagination.
      dependencies.deletions = deletionAdapter({
        deletionServices: (
          seams.createDeletionServices ?? createDeletionServices
        )({ ...serviceConfig, partNotices }),
        pagination: cursors.pagination,
        tenantId,
      });
      // DG-75 step 2 Personal and Shared areas over the write adapter's
      // folder services (Personal root provisioning) and the shared read
      // services. personalAdapter throws when one is incomplete.
      // DG-109 step 2b: an administrator adds the starter content with one
      // click; the seed acts as that person through the same directory and
      // administrator seam as the folder services. One instance serves the
      // administration routes and the Public area's delivery below.
      const starterContentServices = (
        seams.createStarterContentServices ?? createStarterContentServices
      )({
        ...serviceConfig,
        directory: identity.principals,
        administratorEvidence,
        logger,
        shippedIcon,
      });
      // Owner decision 2026-10-19: starters a later release added reach a
      // tenant whose starter content is complete on an administrator's first
      // Public read, as that administrator. Never fails the read.
      const deliverStarters = async (actor) => {
        if (typeof starterContentServices?.deliverNew !== "function") return;
        try {
          await starterContentServices.deliverNew({ actor });
        } catch (error) {
          logSafely(logger ?? (() => {}), {
            event: "starter-delivery-failed",
            code: typeof error?.code === "string" ? error.code : "failed",
          });
        }
      };
      // DG-337 (owner decision 2026-11-11): the same delivery in two steps,
      // its facts read in the Public page's own read transaction; the page
      // is read again when the delivery may have written, failed (logged as
      // above) or found the page's facts stale. Never throws.
      const starterCheck = publicStarterCheck(
        starterContentServices,
        logger ?? (() => {}),
      );
      // Owner decision 2026-11-04: what owners left unpublished in Public
      // is published once per server start, on an administrator's first
      // Public read after the starter delivery, as that administrator. The
      // read waits only for the decision, never for the publishing, and one
      // run at a time (production incident 2026-11-07, public-catch-up.mjs).
      publicCatchUp = createPublicCatchUp({
        reviewServices,
        logger,
        publishBlock,
      });
      // DG-300: each person's own arrangement of Shared with me, private
      // to that person (no audit, events, search or backup).
      const sharedArrangement = (
        seams.createSharedArrangement ?? createSharedArrangement
      )(serviceConfig);
      dependencies.sharedArrangement = sharedArrangementAdapter({
        arrangement: sharedArrangement,
      });
      dependencies.personal = personalAdapter({
        arrangement: sharedArrangement,
        folderServices,
        readServices,
        pagination: cursors.pagination,
        tenantId,
        // DG-129: an administrator's Public read converts the catalog once,
        // a few seconds per read (DG-220).
        convertCatalog: (actor) =>
          convertCatalog({
            actor,
            budgetMs: seams.catalogConvertBudgetMs ?? CONVERT_READ_BUDGET_MS,
          }),
        deliverStarters,
        starterCheck,
        publishUnpublishedPublic: publicCatchUp.start,
      });
      // DG-76 proposals, review and publication reads use the one review
      // service instance created above the project services, with the
      // shared read services and cursors. Stale-proposal reconcile (DG-76
      // step 5) reads through the same review and read services and saves
      // through the content services.
      // DG-129 (owner decisions 2026-10-11): the catalog routes and MCP
      // catalog_update publish an administrator's change as a new version of
      // that catalog file's Catalog-area document. Test doubles without
      // these services leave catalog text writes unavailable (503).
      if (
        dependencies.catalog &&
        typeof contentServices.save === "function" &&
        typeof reviewServices.approve === "function" &&
        typeof folderServices.ensureCatalogArea === "function"
      )
        catalogPublisher = createCatalogPublisher({
          ...serviceConfig,
          contentServices,
          reviewServices,
          folderServices,
          logger: (event) => logSafely(logger ?? (() => {}), event),
        });
      dependencies.proposals = proposalAdapter({
        reviewServices,
        readServices,
        reconcileServices: createReconcileServices({
          reviewServices,
          readServices,
          contentServices,
          tenantId,
        }),
        // DG-567: review test doubles without the combine leave its routes unavailable (503).
        ...(typeof reviewServices.combinePlan === "function" &&
        typeof contentServices?.preparedCommands?.prepareSave === "function"
          ? {
              whiteboardCombineServices: createWhiteboardCombineServices({
                reviewServices,
                contentServices,
                tenantId,
              }),
            }
          : {}),
        pagination: cursors.pagination,
        tenantId,
        // DG-469: a document proposal's review lists its stale pins.
        ...(typeof documentResolution?.proposalStalePins === "function"
          ? { resolution: documentResolution }
          : {}),
      });
      // DG-181 folder publications: each document publishes through the
      // same review service instance, the copies' text through the engine.
      // Review test doubles without the publication step leave the routes
      // unavailable (503).
      let folderPublicationServices = null;
      if (
        seams.createFolderPublicationServices ||
        typeof reviewServices.publishDocumentProposal === "function"
      ) {
        folderPublicationServices = (
          seams.createFolderPublicationServices ??
          createFolderPublicationServices
        )({
          ...serviceConfig,
          loadEngine,
          reviewServices,
          // Owner request 2026-11-06: the people a published folder is
          // limited to are asked about and mapped as a sharing change is.
          people: folderServices.people,
        });
        dependencies.folderPublications = folderPublicationAdapter({
          folderPublicationServices,
        });
      }
      // DG-488 Home reads: what needs the caller (each kind from the
      // service that owns its rule) and what changed since their mark.
      const method = (service, name) =>
        typeof service?.[name] === "function"
          ? (input) => service[name](input)
          : undefined;
      const homeServices = {
        needs: createHomeNeeds({
          ...catalogConfig,
          peers: {
            proposals: ({ actor }) =>
              readServices.scan({
                actor,
                collection: "proposals",
                filters: { reviewer: true, status: "submitted" },
                position: null,
                limit: 50,
              }),
            folderPublications: folderPublicationServices
              ? ({ actor }) =>
                  folderPublicationServices.list({ actor, role: "reviewer" })
              : undefined,
            starterContent: method(starterContentServices, "status"),
            orphanedFolders:
              typeof folderServices.listOrphanedFolders === "function"
                ? ({ actor }) =>
                    folderServices.listOrphanedFolders({
                      actor,
                      position: null,
                      limit: 100,
                    })
                : undefined,
            projectApplications: homeProjectServices
              ? ({ actor, documentId }) =>
                  homeProjectServices.listApplications({
                    actor,
                    documentId,
                    status: "open",
                  })
              : undefined,
          },
        }),
        // DG-502: a product-update row's headline is its release note's title.
        since: createHomeSince({
          ...catalogConfig,
          releases: announcementReleases,
        }),
      };
      dependencies.home = homeAdapter(homeServices);
      // DG-493: the caller's pins on Home (GET and PUT /api/v1/me/pins).
      dependencies.homePins = createHomePins(catalogConfig);
      // DG-495: the person's published work on Home (browser session only).
      dependencies.homePublished = homePublishedAdapter({
        published: createHomePublished(catalogConfig),
      });
      // DG-494: the publications featured on Home (read; administrators set).
      dependencies.homeFeatured = homeFeaturedAdapter({
        featured: createHomeFeatured(catalogConfig),
      });
      // DG-610: the workspace's brand settings (administrators read and change them).
      dependencies.brandSettings = brandSettingsAdapter({
        settings: brandSettingsServices,
      });
      // DG-491 Home setup facts: derived at read time, plus the one stored
      // choice that the person hid the list.
      const homeSetupServices = createHomeSetup(catalogConfig);
      dependencies.homeSetup = homeSetupAdapter({ setup: homeSetupServices });
      // DG-335: the inbox services for the hosted MCP inbox facade alone; this
      // adapter admits the personal API key as its own person (the routes
      // above never do). No route reads it; mcpAdapter takes it as `mcpInbox`.
      // DG-488: it also carries the Home reads (needs, since), never the mark.
      // DG-491: and the Home setup facts (setup), never the hide.
      dependencies.mcpInbox = mcpInboxAdapter({
        inbox: inboxServices,
        pagination: cursors.pagination,
        tenantId,
        home: homeServices,
        // DG-493: and the caller's own pins (inbox verbs pins, set-pins).
        pins: dependencies.homePins,
        setup: homeSetupServices,
      });
      // DG-73 step 4 move preview and commit over one move service instance.
      dependencies.moves = moveAdapter({
        // DG-256: a sub-product move writes its parents' `children` through
        // the same content services.
        moveServices: (seams.createMoveServices ?? createMoveServices)({
          ...serviceConfig,
          content: contentServices,
        }),
      });
      // DG-72/DG-73 administration (owner decisions 2026-10-04): people,
      // suspension, forced sign-out and the Atlas administrator role, plus the
      // orphaned-folder list and recovery of the shared folder services. Same
      // administrator group seam as the read and folder services, and the
      // composition's one credential revocation registry. adminAdapter throws
      // when one is incomplete, so a broken seam fails composition.
      // DG-399 D7a: an administrator changes the single sign-on settings
      // after setup; the test sign-in's return reaches it through
      // dependencies.signInSettings (signInSettingsCallback).
      const signInSettingsServices = (
        seams?.createSignInSettingsServices ?? createSignInSettingsServices
      )({
        ...serviceConfig,
        administratorEvidence,
        setup: services?.setup,
        storedSetupKeys: services?.storedSetupKeys ?? [],
        keys: cursors.keys ?? null,
        ...(seams?.setupProbes ? { probes: seams.setupProbes } : {}),
      });
      dependencies.signInSettings = signInSettingsServices;
      dependencies.admin = adminAdapter({
        adminServices: (seams.createAdminServices ?? createAdminServices)({
          ...serviceConfig,
          administratorEvidence,
          credentialRevocations,
          // DG-397 (DG-396 carry-over 4): a person an invitation creates is
          // recorded under the composed provider.
          identityProvider: selectedIdentity.kind,
          // DG-130 invitations: the same directory as sign-in and sharing.
          directory: identity.principals,
          mail,
          principalSearchLimiter,
          // Owner decision 2026-10-11: the invitation email names the
          // configured public origin (the callback's), never a request header.
          invitationOrigin: identityConfig.origin,
          // DG-398: an email invitation carries a link only when the
          // deployment admits by invitation.
          admissionPolicy: identityConfig.admissionPolicy,
          // DG-399 B2: with single sign-on, an email invitation is usable
          // only through a Google sign-in; without one it is refused (409).
          googleSignIn: !!identityConfig.google,
          // DG-509: without single sign-on, email and password may be the
          // owner's alone; an email invitation then carries no link.
          passwordSignIn:
            identityConfig.emailPassword !== false || !!identityConfig.sso,
          // DG-309: one limit shared with the fix notice email.
          invitationEmailLimit,
          // DG-597: only the development harness's seam shortens the audit
          // export's settle time; start.mjs passes no seams.
          ...(seams.auditExportSettleMs === undefined
            ? {}
            : { auditExportSettleMs: seams.auditExportSettleMs }),
        }),
        folderServices,
        pagination: cursors.pagination,
        tenantId,
        // DG-109 step 2b: the starter content services built above.
        starterContentServices,
        // DG-325: an administrator sets the tenant's design defaults.
        designDefaultServices: (
          seams.createDesignDefaultServices ?? createDesignDefaultServices
        )({ ...serviceConfig, administratorEvidence }),
        signInSettingsServices,
        // DG-400 S1: the SCIM provisioning tokens, only where SCIM is mounted
        // (Better Auth with single sign-on); elsewhere the routes answer 404.
        ...(selectedIdentity.kind === "better-auth" && identityConfig.sso
          ? {
              provisioningTokenServices: createProvisioningTokenServices({
                ...serviceConfig,
                administratorEvidence,
              }),
            }
          : {}),
        // DG-615 (milestone 4): one person's answers, counted and erased by
        // an administrator through the table row services (a services
        // double without them leaves the routes 503).
        ...(typeof tableRowServices.userAnswers === "function" &&
        typeof tableRowServices.eraseUserAnswers === "function"
          ? { answerServices: tableRowServices }
          : {}),
      });
      // DG-82 personal API keys (owner decisions 2026-10-04): the person's
      // own keys over the same store, tenant and clock and the one
      // credential registry administration revokes through. Built only with
      // a valid pepper; without one the key routes answer 503.
      if (apiKeys.status === "configured")
        dependencies.apiKeys = apiKeyAdapter({
          apiKeyServices: (seams.createApiKeyServices ?? createApiKeyServices)({
            ...serviceConfig,
            pepper: apiKeys.pepper,
            credentialRevocations,
          }),
        });
      // DG-82 hosted MCP, only behind the operator switch (off unless
      // ATLAS_MCP_ENABLED is exactly "true"): the same adapters as the HTTP
      // routes, plus validateYaml over the content query services (the same
      // store, tenant, clock and default content engine as the content
      // services). A request authenticates only with a personal API key:
      // key authentication (G-REVOCATION through the identity's own
      // directory; 503 for every key without a valid pepper), then the
      // mcp.connect decision in its own transaction. No browser origin is
      // allowed. Off, nothing here is built and /mcp is 503 mcp-disabled.
      if (services?.mcpEnabled === true) {
        const keyAuthentication = (
          seams.createApiKeyAuthentication ?? createApiKeyAuthentication
        )({
          store,
          config: identityConfig,
          principals: identity.principals,
          pepper: apiKeys.pepper,
          credentialRevocations,
          clock,
        });
        const contentQueryServices = (
          seams.createContentQueryServices ?? createContentQueryServices
        )(catalogConfig);
        const connect = createMcpConnectGate(serviceConfig).authorize;
        dependencies.mcp = mcpAdapter({
          // The configured public origin (never a request header): tool
          // results name where a document opens in the web app.
          appOrigin: identityConfig.origin,
          reads: dependencies.reads,
          writes: dependencies.writes,
          history: dependencies.history,
          deletions: dependencies.deletions,
          personal: dependencies.personal,
          proposals: dependencies.proposals,
          moves: dependencies.moves,
          folderPublications: dependencies.folderPublications,
          admin: dependencies.admin,
          // DG-494: admin_home_featured, beside the administration tools.
          homeFeatured: dependencies.homeFeatured,
          sessions: dependencies.sessions,
          catalog: dependencies.catalog,
          // DG-112 step 3: the component tools over DG-110's adapter (absent,
          // and the tools not offered, without the hosted catalog).
          components: dependencies.components,
          references: dependencies.references,
          // DG-205: view recording after MCP reads, and asset_stats.
          views: viewServices,
          // DG-211: the comment tools over the same comment adapter as the routes.
          comments: dependencies.comments,
          // DG-335: the lock facade over the lock routes' adapter.
          locks: dependencies.locks,
          // DG-335: the inbox facade over the MCP inbox adapter (its watch
          // and settings verbs too, E2a).
          mcpInbox: dependencies.mcpInbox,
          // DG-335 E2a: the activity facade over the routes' adapters (the
          // statistics, the batch view counts and Used in) and, for visit,
          // the MCP reader mark adapter; the trash facade's folder verbs use
          // the deletion adapter above.
          activity: dependencies.activity,
          viewStats: dependencies.viewStats,
          usedIn: dependencies.usedIn,
          mcpReaderMarks: dependencies.mcpReaderMarks,
          // DG-335: the history facade over the history timeline routes' adapter.
          historyTimeline: dependencies.historyTimeline,
          // DG-335: the media facade over the same Media adapter as the
          // routes; uploads by url through the shared picture downloader.
          media: dependencies.media,
          imageFetch,
          // DG-335 E3: media verb stage over the same asset services as the
          // upload route (promote uses `images` below, the promote route's).
          assets: dependencies.assets,
          // DG-335 E3: story verbs readiness and import-template. Readiness
          // is its own instance without link-info: Atlas makes no outside
          // fetch on an assistant's behalf (owner decision 2026-11-23), so
          // demo framing is reported notChecked there.
          mcpStoryReadiness: dependencies.mcpStoryReadiness,
          // DG-294: story verb used-by over the Used by route's service.
          storyConsumers: dependencies.storyConsumers,
          templateImports: dependencies.templateImports,
          // DG-335: the design facade over the Design routes' services
          // (built once with the theme artwork adapter above); the Design
          // area and design drafts come from the personal and copy adapters.
          design: dependencies.design,
          // DG-260: the project tools over the same project adapter as the routes
          // (DG-335 E3: and the project facade's uses, applications and people verbs).
          projects: dependencies.projects,
          // DG-256: the product tools over the same product adapter as the routes
          // (DG-335 E3: and the product facade's from-catalog verb).
          products: dependencies.products,
          // DG-313: image_create over the image asset adapter's add; DG-335 E3:
          // the media facade's verb promote over its promoteImage. Each is
          // offered by its own method, so a service without add still promotes.
          images:
            typeof dependencies.imageAssets?.addImage === "function" ||
            typeof dependencies.imageAssets?.promoteImage === "function"
              ? dependencies.imageAssets
              : undefined,
          // DG-300: the person's own Shared with me arrangement tools.
          sharedArrangement: dependencies.sharedArrangement,
          // DG-315: document_copy and the Personal copy of a Public save.
          copies: dependencies.copies,
          // DG-165: the document_block_* tools over the block routes' adapter.
          blocks: dependencies.blocks,
          // DG-533: the whiteboard tool's scope reads and, DG-537, the states
          // of its placements (whiteboard-scope.mjs).
          whiteboards: dependencies.whiteboards,
          // DG-543: a read of a merged board answers the board it went into.
          whiteboardMerges: dependencies.whiteboardMerges,
          // DG-388 milestone 5: file_import and file_import_status over the file import
          // services' jobs (present only when the services were built with describeFailure).
          fileImports:
            typeof dependencies.fileImports?.start === "function"
              ? dependencies.fileImports
              : undefined,
          // DG-592: the spreadsheet tool over the import services; only its
          // calls may ask for an early sign-in check (mcp/connect.mjs).
          ...(dependencies.tableImports &&
          typeof keyAuthentication.refreshEarly === "function"
            ? {
                tableImports: dependencies.tableImports,
                importCheck: mcpEarlyCheck({
                  refreshEarly: keyAuthentication.refreshEarly,
                  connect,
                }),
              }
            : {}),
          // DG-333 "Served skill": guide's skill package verbs (owner decision
          // 2026-11-24, "Assistants too").
          skills: dependencies.skills,
          // DG-227: the story tools over the story-contract and manifest services.
          ...(typeof dependencies.presentationContracts?.contract ===
            "function" &&
          typeof dependencies.storyManifests?.manifest === "function"
            ? {
                stories: Object.freeze({
                  contract: (args) =>
                    dependencies.presentationContracts.contract(args),
                  manifest: (args) =>
                    dependencies.storyManifests.manifest(args),
                  // DG-227 story (verb render): read at call time, because the render
                  // service is composed below; 503 render-unavailable without it.
                  measure: (args) => {
                    if (
                      typeof dependencies.storyExports?.measure !== "function"
                    )
                      // DG-419: the refusal names which precondition failed
                      // (render-reasons.mjs), set once composition ends.
                      // DG-382: a missing service is not retryable.
                      throw renderSetupError(
                        reasonForRenderStatus(renderStatus),
                      );
                    return dependencies.storyExports.measure(args);
                  },
                  // DG-227 story (verb render) image links (owner decision 2026-11-07):
                  // composed with the render service below; without it every
                  // render's imageUrl stays null.
                  renderImages: async (args) =>
                    typeof dependencies.storyRenderImages?.render === "function"
                      ? dependencies.storyRenderImages.render(args)
                      : args.slides.map(() => null),
                  // DG-227: DG-228's template version operations, the methods the
                  // HTTP routes (routes/story-contracts.mjs) call, as the person.
                  ...Object.fromEntries(
                    STORY_TEMPLATE_METHODS.filter(
                      (method) =>
                        typeof dependencies.presentationContracts[method] ===
                        "function",
                    ).map((method) => [
                      method,
                      (args) =>
                        dependencies.presentationContracts[method](args),
                    ]),
                  ),
                }),
              }
            : {}),
          // DG-560 chart (verb render): read at call time like the story's, because the
          // render service is composed below.
          charts: Object.freeze({
            render: async (args) => {
              if (typeof dependencies.chartRenderImages?.render !== "function")
                throw renderSetupError(reasonForRenderStatus(renderStatus));
              return dependencies.chartRenderImages.render(args);
            },
          }),
          // DG-343 diagram_render (picture): read at call time like the chart's.
          diagrams: Object.freeze({
            render: async (args) => {
              if (
                typeof dependencies.diagramRenderImages?.render !== "function"
              )
                throw renderSetupError(reasonForRenderStatus(renderStatus));
              return dependencies.diagramRenderImages.render(args);
            },
          }),
          // DG-542 whiteboard (verbs render, export): read at call time like the chart's,
          // because the render service is composed below.
          whiteboardExports: Object.freeze({
            link: async (args) => {
              if (typeof dependencies.whiteboardExports?.link !== "function")
                throw renderSetupError(reasonForRenderStatus(renderStatus));
              return dependencies.whiteboardExports.link(args);
            },
          }),
          // DG-319: tags_get, tags_set and tags_suggest over the tag adapter.
          tags: dependencies.tags,
          // DG-584: the table tool's rows (the rows API's own services).
          tableRows: dependencies.tableRows,
          // DG-594: the table tool's history and restore (the history
          // routes' own services).
          tableHistory: dependencies.tableHistory,
          // DG-589: the table tool's changes, and who is in a table.
          tableLive: dependencies.tableLive,
          // DG-591: download plans and the owner's download switch (the
          // download routes' own services).
          tableDownloads: dependencies.tableDownloads,
          // DG-334: the tool groups remembered on the request's API key
          // (tools/list reads them, tools_enable writes them).
          toolGroups: createApiKeyToolGroups(serviceConfig),
          // DG-343 (D4c): the generic retry key of the MCP writes without
          // their own (idempotency_results, operation mcp.write).
          retries: (seams.createMcpRetries ?? createMcpRetries)(serviceConfig),
          // DG-112: the validation adapter also carries the authoring helpers of
          // spec_compile and compose_* (the content engine over the authorized
          // hosted catalog read); they decide nothing and write nothing.
          validation: Object.freeze({
            ...validationAdapter({ contentQueryServices }),
            ...createAuthoringServices({
              loadEngine,
              catalog: dependencies.catalog,
            }),
          }),
          // DG-117: layout_report, the diagram_write layout summary and guide's Layout section (verb write).
          ...(typeof contentQueryServices.layoutReport === "function"
            ? { layout: layoutAdapter({ contentQueryServices }) }
            : {}),
          // DG-122 B: a nested zone direction is saved as flow (owner decision).
          flow: flowAdapter({ loadEngine }),
          allowedOrigins: [],
          clock,
          ...(seams.mcpRateLimit ? { rateLimit: seams.mcpRateLimit } : {}),
          authenticateBearer: mcpBearerAuthentication({
            authenticateApiKey: keyAuthentication.authenticateApiKey,
            connect,
          }),
        });
      }
    }
  }
  // DG-226 render grant and service (owner decision 2026-11-06): both or
  // neither. Grants are sealed with the cursor keyring under their own HKDF
  // info and recheck the requester's credential, so they need the keys, the
  // identity configuration and the store. Without them the render features
  // answer 503 render-unavailable; web readiness never waits for the
  // service, and its URL and token never reach a log.
  const renderConfig = renderServiceConfigFrom(services?.renderService);
  let renderStatus = renderConfig.status;
  if (renderConfig.status === "configured") {
    if (!(cursors.keys && identityConfig && store))
      renderStatus = "keys-required";
    else {
      dependencies.renderGrants = createRenderGrants({
        keys: cursors.keys,
        tenantId: identityConfig.tenantId,
        origin: identityConfig.origin,
        store,
        clock,
      });
      dependencies.renderService = createRenderServiceClient({
        config: renderConfig,
        logger: (event) => logSafely(logger ?? (() => {}), event),
        clock,
      });
      // DG-226 story PDF and thumbnails: the manifest read as the person,
      // drawn by the service under a one-job grant, the PDF recorded first.
      if (dependencies.storyManifests)
        dependencies.storyExports = createStoryExports({
          manifests: dependencies.storyManifests,
          references: storySlideReferences,
          presentationContracts: dependencies.presentationContracts,
          // DG-552: a design draft's preview, which its samples are drawn in.
          draftPreviews: dependencies.presentationContracts,
          renderGrants: dependencies.renderGrants,
          renderService: dependencies.renderService,
          records: dependencies.exportRecords,
          logger: (event) => logSafely(logger ?? (() => {}), event),
          clock,
        });
      // DG-227 story (verb render) image links: sealed under the cursor keyring (own
      // HKDF info), bound to the tenant and the asking person, answered from
      // the kept route renders only.
      if (dependencies.storyExports?.configured && dependencies.reads)
        dependencies.storyRenderImages = createStoryRenderImages({
          keys: cursors.keys,
          tenantId: identityConfig.tenantId,
          origin: identityConfig.origin,
          exports: dependencies.storyExports,
          reads: dependencies.reads,
          logger: (event) => logSafely(logger ?? (() => {}), event),
          clock,
        });
      // DG-560 chart (verb render): a chart's picture link, sealed and bound the same way
      // under its own HKDF info.
      if (dependencies.storyExports?.configured && dependencies.reads)
        dependencies.chartRenderImages = createChartRenderImages({
          keys: cursors.keys,
          tenantId: identityConfig.tenantId,
          origin: identityConfig.origin,
          exports: dependencies.storyExports,
          reads: dependencies.reads,
          proposals: dependencies.proposals,
          logger: (event) => logSafely(logger ?? (() => {}), event),
          clock,
        });
      // DG-343 diagram_render (picture): a diagram's picture link, sealed and bound the
      // same way under its own HKDF info; it opens in the signed-in browser only
      // (diagram-picture-keys.mjs).
      if (dependencies.storyExports?.configured && dependencies.reads)
        dependencies.diagramRenderImages = createDiagramRenderImages({
          keys: cursors.keys,
          tenantId: identityConfig.tenantId,
          origin: identityConfig.origin,
          exports: dependencies.storyExports,
          reads: dependencies.reads,
          proposals: dependencies.proposals,
          logger: (event) => logSafely(logger ?? (() => {}), event),
          clock,
        });
      // DG-542: whiteboard export, drawn by the service for the browser's download and the
      // whiteboard tool's links (sealed and bound like a chart's, under its own HKDF info).
      if (
        dependencies.storyExports?.configured &&
        dependencies.reads &&
        typeof dependencies.whiteboards?.version === "function" &&
        typeof dependencies.exportRecords?.recordWhiteboardExport === "function"
      )
        dependencies.whiteboardExports = createWhiteboardExports({
          exports: dependencies.storyExports,
          scopes: dependencies.whiteboards,
          records: dependencies.exportRecords,
          reads: dependencies.reads,
          proposals: dependencies.proposals,
          keys: cursors.keys,
          tenantId: identityConfig.tenantId,
          origin: identityConfig.origin,
          logger: (event) => logSafely(logger ?? (() => {}), event),
          clock,
        });
      // Owner decisions 2026-11-07 (story) and 2026-12-07 (chart): a picture link also
      // opens with the asking person's personal API key, checked exactly as /mcp checks it and
      // counted against the same per-key limiter. Without hosted MCP no key
      // is accepted there either.
      if (
        (dependencies.storyRenderImages ||
          dependencies.chartRenderImages ||
          dependencies.diagramRenderImages ||
          dependencies.whiteboardExports) &&
        dependencies.mcp
      )
        dependencies.renderImageKeys = Object.freeze({
          authenticate: dependencies.mcp.authenticate,
          actorShaped: dependencies.mcp.actorShaped,
          originAllowed: dependencies.mcp.originAllowed,
          limiter: dependencies.mcp.limiter,
        });
    }
  }
  // DG-584: the rows API also opens with a personal API key, checked and
  // limited exactly as /mcp checks it. Without hosted MCP no key.
  if (dependencies.tableRows && dependencies.mcp)
    dependencies.tableRowKeys = Object.freeze({
      authenticate: dependencies.mcp.authenticate,
      actorShaped: dependencies.mcp.actorShaped,
      originAllowed: dependencies.mcp.originAllowed,
      limiter: dependencies.mcp.limiter,
    });
  // DG-382: the render service's state, for the render routes' refusal and the
  // administrators' read (GET /api/v1/admin/render-service); never a URL or token.
  // Only beside the signed-in routes that read it (none without identity).
  if (dependencies.identity)
    dependencies.renderStatus = createRenderStatus({
      status: renderStatus,
      service: dependencies.renderService,
    });
  const status = Object.freeze({
    store: storeResult.status,
    identity: identityStatus,
    cursors: cursors.status,
    apiKeys: apiKeys.status,
    mcp: mcpStatus(dependencies),
    // Reported only once a render service is configured (unchanged otherwise).
    ...(renderStatus === "unconfigured" ? {} : { render: renderStatus }),
    // Reported only once a convert service is set (unchanged otherwise).
    ...(convertConfig.status === "unconfigured"
      ? {}
      : { convert: convertConfig.status }),
  });
  logSafely(logger ?? (() => {}), {
    event: "managed-services-composed",
    ...status,
    // DG-338: whether the change stream is served (`enabled` exactly when its
    // server setting is on and the stream hub was composed), as `mcp` is.
    events: dependencies.events ? "enabled" : "disabled",
    // DG-589: only where an open table streams others' changes.
    ...(dependencies.tableStreams ? { tableStreams: "enabled" } : {}),
    // Only the development harness sets a provider; production logs are unchanged.
    ...(provider ? { identityProvider: provider.kind } : {}),
  });
  let closing;
  return {
    dependencies: Object.freeze(dependencies),
    status,
    // Composition-internal (never in `dependencies`): see composeManagedServices.
    credentialRevocations,
    seedCatalog: () => seedCatalog(),
    /** DG-401: at start, a one-time setup token while setup is open. */
    issueSetupToken: () =>
      dependencies.setup?.issueToken() ?? Promise.resolve({ issued: false }),
    indexSearchText,
    convertCatalog,
    announceFeedbackFixes,
    announceRelease,
    /** Resolves when no Public catch-up run is in progress (tests). */
    publicCatchUpIdle: () => publicCatchUp?.idle() ?? Promise.resolve(),
    /** DG-217: runs the daily jobs now (catch-up), then once per UTC day. */
    startDailyJobs: () => {
      // DG-308: the feedback worker files what is due now, then every minute.
      feedbackWorker?.start();
      return dailyJobs.start();
    },
    close() {
      // Open change streams end first (they read the store); the daily jobs
      // and the feedback worker stop next; a prebuilt seam store belongs to
      // its caller.
      eventHub?.close();
      tableStreams?.close();
      closing ??= Promise.all([
        dailyJobs.stop(),
        searchRetry?.stop(),
        feedbackWorker?.stop(),
        dependencies.tableImports?.close?.(),
        Promise.resolve().then(() => closeIdentity()),
      ]).then(() => (ownsStore ? store.close?.() : undefined));
      return closing.catch(() => {});
    },
  };
}
