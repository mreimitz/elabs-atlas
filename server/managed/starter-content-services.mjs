import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
  loadAdministrationFacts,
} from "./facts.mjs";
import { EVERYONE_SIGNED_IN, evaluateAdministration } from "./policy.mjs";
import { logSafely } from "./http.mjs";
import { validateManagedModel } from "./projections.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import {
  deliverNewStarters,
  republishStarterTemplates,
  starterTemplatesWaiting,
  retriedLater,
  readStarterContent,
  readStarterDesigns,
  seedStarterDesigns,
  starterDesignsWaiting,
  STARTER_FOLDERS,
  STARTER_GROUPS,
  seedStarterContent,
  starterContentRoot,
  findStarterInFolder,
} from "./starter-seed.mjs";
import { StoreError } from "./store-errors.mjs";
import { foldDesignArtwork, foldDesignLayouts } from "./design-fold.mjs";
import {
  backfillDesignPackages,
  designPackagesWaiting,
} from "./design-package-backfill.mjs";
import {
  moveStarterStoryDesigns,
  starterStoryDesignMoveWaiting,
} from "./design-story-move.mjs";

/**
 * DG-109 step 2b (owner decisions 2026-10-10, second round): an administrator
 * adds the starter Examples, Templates and Components with one click on hosted
 * Home. The run is the shared seed (`starter-seed.mjs`) acting as that
 * administrator, so the folders are theirs, every starter is created, submitted
 * and approved by them (the history is truthful), and every signed-in person
 * reads the folders through the built-in grant "everyone signed in to Atlas".
 *
 * The lasting marker is the tenant's `starter_content` row (migration 018).
 * Claiming it is one transaction under its row lock and yields a run token;
 * the lease is renewed before every item, and renewing, recording a folder,
 * completing and releasing all name that token, so a run that lost its lease
 * changes nothing more. A concurrent request finds a live run and gets
 * `conflict`, so two administrators clicking at once yield one set of folders.
 * The marker records the folders the runs created; the seed reuses only those.
 *
 * A run that stopped early (a failure, or an item whose dependency was not
 * published) releases its token: its administrator may resume at once. A run
 * whose process died keeps the lease until it expires. Once the lease has
 * ended, any administrator may finish the run: another one takes it over
 * (audited as `admin.starter-content.takeover`). A takeover keeps the history
 * truthful: the recorded folders keep their creator as owner and gain the
 * taking-over administrator as a further owner, in the claim transaction, so
 * everything created from then on is created, submitted and approved by that
 * administrator. A recorded folder is handed over only while it is a top-level
 * team folder that still carries the reader grant for everyone signed in to
 * Atlas, so a takeover never opens content its new owner could not already
 * read. A complete marker is permanent: a later request changes nothing, so a
 * starter the owner deleted never returns.
 *
 * A full seed outlives the server's request timeout, so the hosted run is
 * driven by its administrator's browser in batches (`batch`): every request
 * claims the run (start, resume or takeover, as above), publishes as many
 * starters as fit its budget (well under the request timeout), and releases
 * the run again before it answers. Nothing runs on anyone's behalf outside a
 * live, authenticated request, and no session is kept for later. `status`
 * reports the progress (the starters published in the recorded folders, of
 * the release's starter files). A browser that stops mid-run leaves the run
 * `incomplete`: its administrator resumes it at once, anyone else once the
 * lease has ended.
 *
 * Every method rechecks the session and administrator authority (the group
 * seam or an active Atlas grant) in its own transaction; anyone else gets
 * `not-found`, before the marker is read. Administrator authority grants no
 * content access here either, except the audited takeover hand-over and the
 * local stack's upgrade record (`recordLegacyRun`): the seed's own services
 * decide every write.
 *
 * A stack seeded before the marker existed (the local Docker stack's DG-104
 * seed, finished before 2026-10-10) has its three top-level starter folders
 * but no `starter_content` row. Its start records the marker from them
 * (`recordLegacyRun`, under the evidence of its completion file), so the
 * DG-126 Public area adopts them with their ids instead of creating empty
 * fixed children next to them.
 */
export const STARTER_CONTENT_ACTION = "admin.starter-content.manage";
export const STARTER_CONTENT_LEASE_MS = 10 * 60 * 1000;
/** A hosted batch starts no further starter after this (request timeout 15 s). */
export const STARTER_CONTENT_BATCH_MS = 6000;
/** A batch starts no further starter once its actor's evidence ends this soon. */
export const STARTER_CONTENT_EVIDENCE_MARGIN_MS = 2000;
export const STARTER_CONTENT_AUDIT_ACTIONS = Object.freeze({
  start: "admin.starter-content.start",
  takeover: "admin.starter-content.takeover",
  complete: "admin.starter-content.complete",
  record: "admin.starter-content.record",
});

/**
 * Contract `StarterContent` for the caller `actorId`: `state` (`absent`,
 * `running`, `incomplete` or `complete`) and `canAdd`, whether this caller may
 * add or finish it now (absent; or incomplete and either their own run or
 * one whose lease has ended). `progress` (`{published, total}`), when given,
 * is reported only while the run is `running` or `incomplete`.
 */
export function starterContentView(record, now, actorId, progress = null) {
  let state, canAdd;
  if (!record) [state, canAdd] = ["absent", true];
  else if (record.state === "complete") [state, canAdd] = ["complete", false];
  else {
    const live = Date.parse(record.leaseExpiresAt) > now;
    if (record.active && live) [state, canAdd] = ["running", false];
    else [state, canAdd] = ["incomplete", !live || record.ownerId === actorId];
  }
  const value = { state, canAdd };
  if (progress && (state === "running" || state === "incomplete"))
    value.progress = {
      published: Math.min(progress.published, progress.total),
      total: progress.total,
    };
  validateManagedModel("StarterContent", value);
  return value;
}

/**
 * The batch budget of one hosted request as `actor` (the seed's `run.pause`):
 * asked before every starter the batch is about to publish, it answers true
 * when that starter must wait for the next request. The first one always
 * proceeds, so every batch makes progress; a further one waits once
 * `batchItems` were started, `batchMs` has passed since the budget was made,
 * or the actor's identity evidence (its writable window) ends within
 * `STARTER_CONTENT_EVIDENCE_MARGIN_MS`.
 */
export function starterBatchBudget({
  actor,
  clock = Date.now,
  batchMs = STARTER_CONTENT_BATCH_MS,
  batchItems = Infinity,
}) {
  const evidenceEnds =
    Math.min(
      actor.expiresAt,
      Number.isFinite(actor.writableUntil) ? actor.writableUntil : Infinity,
    ) - STARTER_CONTENT_EVIDENCE_MARGIN_MS;
  const ends = Math.min(clock() + batchMs, evidenceEnds);
  let begun = 0;
  return async () => {
    if (begun > 0 && (begun >= batchItems || !(clock() < ends))) return true;
    begun += 1;
    return false;
  };
}

/**
 * DG-323: the delivery's once-per-process check flags after its first read (pure, so the
 * order is tested on its own). `pending` whether a starter is still to add, `waiting` whether
 * a template republish may be due, `designsWaiting` whether a design default or the fold still
 * needs an administrator. The template check is done once nothing is pending or waiting; the
 * design check only once no design waits and the template check is done, since a republish
 * still to run needs the design seed's answer (whether every shipped theme has a live
 * publication). `done`: nothing is left for this process.
 */
/**
 * DG-337 (owner decision 2026-11-11): the Public page's starter check over
 * `services.deliveryCheck` (the composition's `starterCheck`, see
 * routes/personal.mjs). Resolves null when there is nothing to check (the
 * page then delivers as before), else `{read(tx), deliver(actor)}`: `read`
 * reads the delivery's facts in the page's read transaction (a failure is
 * left to the delivery, which reads them itself); `deliver` resolves true
 * when the page must be read again: the delivery may have written (an
 * administrator's), it failed (logged `starter-delivery-failed`), or the
 * page's facts were stale (`stale`). Neither throws.
 */
export function publicStarterCheck(services, logger = () => {}) {
  const failed = (error) =>
    logSafely(logger, {
      event: "starter-delivery-failed",
      code: typeof error?.code === "string" ? error.code : "failed",
    });
  return async () => {
    if (typeof services?.deliveryCheck !== "function") return null;
    let check;
    try {
      check = await services.deliveryCheck();
    } catch (error) {
      failed(error);
      return null;
    }
    if (!check) return null;
    return Object.freeze({
      async read(tx) {
        try {
          await check.read(tx);
        } catch {
          // The delivery reads its facts itself (and logs a failure).
        }
      },
      async deliver(actor) {
        try {
          const { administered, stale } = await check.deliver({ actor });
          return administered || stale === true;
        } catch (error) {
          failed(error);
          return true;
        }
      },
    });
  };
}
export function deliveryChecks({
  pending,
  waiting,
  designsWaiting,
  templatesChecked,
  designsChecked,
}) {
  const templates = templatesChecked || (!pending && !waiting);
  const designs = designsChecked || (!designsWaiting && templates);
  return {
    templatesChecked: templates,
    designsChecked: designs,
    done: !pending && templates && designs,
  };
}

export function createStarterContentServices(config) {
  const {
    administratorEvidence = createGroupAdministratorEvidence({
      tenantId: config.tenantId,
    }),
    directory,
    root = starterContentRoot(),
    logger = () => {},
    leaseMs = STARTER_CONTENT_LEASE_MS,
    seed = seedStarterContent,
    // DG-323: the release design seed (a test makes it fail).
    designSeed = seedStarterDesigns,
    designFold = foldDesignArtwork,
    layoutFold = foldDesignLayouts,
    // DG-547: the theme package backfill, after the designs and the folds (a test replaces it).
    packageBackfill = backfillDesignPackages,
    // DG-323: the move of a tenant's release story design into Design › Story designs.
    storyDesignMove = moveStarterStoryDesigns,
    batchMs = STARTER_CONTENT_BATCH_MS,
    batchItems = Infinity,
    // DG-259: the release icon reader the seed's catalog projection compares with.
    shippedIcon = null,
    ...serviceConfig
  } = config;
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000)
    throw new Error("Invalid starter content lease.");
  if (
    !Number.isSafeInteger(batchMs) ||
    batchMs < 1 ||
    batchMs > STARTER_CONTENT_BATCH_MS ||
    !(
      batchItems === Infinity ||
      (Number.isSafeInteger(batchItems) && batchItems >= 1)
    )
  )
    throw new Error("Invalid starter content batch.");
  const c = createServiceContext({ ...serviceConfig, administratorEvidence }),
    { store, settings, clock } = c,
    tenantId = settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: administratorEvidence,
    });

  // `admin.starter-content.manage` through the administration evaluator:
  // anyone without current administrator evidence gets `not-found`.
  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action: STARTER_CONTENT_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: STARTER_CONTENT_ACTION,
      facts,
      now: state.now,
    });
    if (!decision.allowed)
      throw new StoreError(
        decision.code === "authentication-required"
          ? "authentication-required"
          : decision.code === "policy-unavailable"
            ? "unavailable"
            : "not-found",
      );
    return state;
  }
  /**
   * Takeover hand-over, inside the claim transaction (policy mutation): every
   * recorded folder that is still a top-level team folder carrying the reader
   * grant for everyone signed in gains `actor` as a further explicit owner (a
   * folder-owner grant). Existing owners and every other grant stay; each
   * change is audited on its folder. Returns the folder ids handed over.
   * A recorded folder that is a fixed Public child (DG-126: its parent is the
   * Public root) is skipped: administrators act there through their bound
   * evidence, and the fixed children keep their one creator grant.
   */
  async function handOver(tx, actor, recorded, previousOwnerId, audit) {
    const folderIds = [];
    for (const id of [...new Set(Object.values(recorded))].sort()) {
      const locked = await tx.folders.get(id, { lock: true }).catch((error) => {
        if (error?.code === "not-found") return null;
        throw error;
      });
      if (!locked || locked.parentId !== null || locked.personalOwnerId)
        continue;
      const current = await tx.grants.list(id);
      // Never more than every signed-in person may already read.
      if (
        !current.some(
          (g) =>
            g.principalType === "everyone-signed-in" &&
            g.objectId === tenantId &&
            g.role === "reader",
        )
      )
        continue;
      folderIds.push(id);
      if (locked.ownerIds.includes(actor.id)) continue;
      const grants = current
        .filter(
          (g) => !(g.principalType === "user" && g.objectId === actor.objectId),
        )
        .map((g) => ({
          principal: {
            tenantId: g.tenantId,
            type: g.principalType,
            objectId: g.objectId,
          },
          role: g.role,
        }));
      grants.push({
        principal: { tenantId, type: "user", objectId: actor.objectId },
        role: "folder-owner",
      });
      await tx.folders.replacePolicy({
        id,
        expectedVersion: locked.version,
        accessMode: locked.accessMode,
        ownerIds: [...locked.ownerIds, actor.id],
        grants,
        tenantId,
        audit: { ...audit, details: { previousOwnerId } },
      });
    }
    return folderIds;
  }
  /** Claims the run as `actor` (start, resume or takeover), with its audit. */
  function claim(actor, requestId, takeover) {
    const start = commandAudit(
        actor,
        STARTER_CONTENT_AUDIT_ACTIONS.start,
        requestId,
      ),
      handed = commandAudit(
        actor,
        STARTER_CONTENT_AUDIT_ACTIONS.takeover,
        requestId,
      );
    return store.transaction(
      async (tx) => {
        const state = await administrator(tx, actor);
        const result = await tx.starterContent.claim({
          tenantId,
          ownerId: actor.id,
          now: state.now,
          leaseMs,
          takeover,
        });
        if (result.claimed && result.previousOwnerId) {
          const folderIds = await handOver(
            tx,
            actor,
            result.record.folderIds,
            result.previousOwnerId,
            handed,
          );
          await tx.audit.append({
            ...handed,
            resourceId: tenantId,
            details: { previousOwnerId: result.previousOwnerId, folderIds },
          });
        } else if (result.claimed)
          await tx.audit.append({
            ...start,
            resourceId: tenantId,
            details: {},
          });
        return { ...result, now: state.now };
      },
      // A takeover changes folder grants in the same transaction.
      { policyMutation: true },
    );
  }
  /** Completes the run holding `token`, with its audit row; null when it lost it. */
  function complete(actor, token, requestId, items) {
    const audit = commandAudit(
      actor,
      STARTER_CONTENT_AUDIT_ACTIONS.complete,
      requestId,
    );
    return store.transaction(async (tx) => {
      const state = await administrator(tx, actor);
      if (
        !(await tx.starterContent.complete({ tenantId, token, now: state.now }))
      )
        return null;
      await tx.audit.append({
        ...audit,
        resourceId: tenantId,
        details: { items },
      });
      return starterContentView(
        await tx.starterContent.get({ tenantId }),
        state.now,
        actor.id,
      );
    });
  }
  // Ends the run so its administrator can resume at once. A failure here
  // (also a revoked session) leaves the lease to expire on its own.
  async function release(actor, token) {
    await store
      .transaction(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.starterContent.release({ tenantId, token });
      })
      .catch(() => {});
  }
  // The number of starter files the release carries (the progress total),
  // read once; null when it cannot be read (the view then has no progress).
  // DG-263: the starter projects are not counted, since the progress counts
  // the published documents of the recorded folders and a project is in
  // Public › Projects. DG-259: nor the starter products (Public › Products).
  let releaseFiles = null;
  function starterFiles() {
    releaseFiles ??= readStarterContent(root).catch(() => {
      releaseFiles = null;
      return null;
    });
    return releaseFiles;
  }
  // DG-323: the release's shipped designs (theme, document designs, first defaults).
  let releaseDesigns = null;
  function starterDesigns() {
    releaseDesigns ??= readStarterDesigns(root).catch(() => {
      releaseDesigns = null;
      return null;
    });
    return releaseDesigns;
  }
  const totalFiles = () =>
    starterFiles().then((files) =>
      files
        ? files.filter((f) => !["projects", "products"].includes(f.group))
            .length
        : null,
    );
  // Records a starter the seed published or found as delivered (migration
  // 034), rechecking the administrator like every other step of the run.
  const recordDelivered = (actor) => (key, outcome, documentId) =>
    store.transaction(async (tx) => {
      const state = await administrator(tx, actor);
      return tx.starterDeliveries.record({
        tenantId,
        key,
        outcome,
        documentId: documentId ?? null,
        now: state.now,
      });
    });
  // The delivery's claim steps as `actor`: each rechecks the session and the
  // administrator in its own transaction.
  const deliveriesAs = (actor) => {
    const step = (fn) =>
      store.transaction(async (tx) => {
        const state = await administrator(tx, actor);
        return fn(tx, state);
      });
    return {
      claim: (key) =>
        step((tx, state) =>
          tx.starterDeliveries.claim({
            tenantId,
            key,
            now: state.now,
            leaseMs,
          }),
        ),
      attach: (key, token, documentId) =>
        step((tx) =>
          tx.starterDeliveries.attach({ tenantId, key, token, documentId }),
        ),
      finish: (key, token, outcome, documentId) =>
        step((tx, state) =>
          tx.starterDeliveries.finish({
            tenantId,
            key,
            token,
            outcome,
            documentId: documentId ?? null,
            now: state.now,
          }),
        ),
      release: (key, token) =>
        step((tx, state) =>
          tx.starterDeliveries.release({
            tenantId,
            key,
            token,
            now: state.now,
          }),
        ),
      find: ({ folderId, title, source }) =>
        store.read(async (tx) => {
          await administrator(tx, actor);
          return findStarterInFolder(
            await tx.starterDeliveries.findInFolder({
              folderId,
              title,
              source,
            }),
            { title, source },
          );
        }),
    };
  };
  // Starters added by a later release (owner decision 2026-10-19): one
  // delivery at a time in this process; `deliveryDone` once nothing is left,
  // and an item that could not be added (invalid, missing dependency or
  // folder) is not retried until the next start, except a starter product
  // skipped for a dependency (DG-259, `retriedLater`).
  let deliveryDone = false;
  let deliveryChain = Promise.resolve();
  const notRetried = new Set();
  // DG-228 D3: a shipped brand template newer than the tenant's published one is
  // republished (`republishStarterTemplates`) once per process, by the first
  // administrator's delivery after the starters it adds.
  let templatesChecked = false;
  // DG-323: set when this process's design seed failed or left a shipped theme unpublished:
  // a shipped story design names that theme, and a publication's theme record is sealed with
  // it, so the republish waits for the next start (after the theme is published).
  let templatesHeld = false;
  async function republishTemplates(actor, files, folderIds) {
    if (templatesChecked) return;
    // DG-323: the release story design a tenant has in Public › Templates moves into Design ›
    // Story designs first (design-story-move.mjs; its marker makes it once per document), so
    // the republish appends its patch in its new home. Not held by the theme: a move changes
    // no revision. A failure is logged and waits for the next start.
    await storyDesignMove({
      store,
      tenantId,
      administratorEvidence,
      directory,
      actor,
      files,
      folderIds,
      logger,
      clock,
    }).catch((error) => {
      logSafely(logger, {
        event: "starter-design-move-failed",
        code: error?.code ?? "internal",
      });
    });
    if (templatesHeld) {
      templatesChecked = true;
      logSafely(logger, { event: "starter-templates-held", reason: "theme" });
      return;
    }
    const republished = await republishStarterTemplates({
      store,
      tenantId,
      administratorEvidence,
      directory,
      actor,
      files,
      folderIds,
      logger,
      shippedIcon,
      clock,
    });
    templatesChecked = true;
    // DG-547: a republished story design was published alone, after the designs' own pass.
    if (republished.items.some((item) => item.result === "republished"))
      await completePackages(actor);
  }
  /**
   * DG-547: each theme, story design and document design joins its theme package, and a package
   * whose member the release published alone gets its next version (design-package-backfill.mjs;
   * idempotent, it appends what a package does not hold yet). A pass cut short by its version
   * cap or deadline that published something leaves the designs unchecked, so the next delivery
   * resumes it; a failure is logged and, like a pass that published nothing, waits for the next
   * start.
   */
  async function completePackages(actor) {
    const packages = await packageBackfill({
      store,
      tenantId,
      directory,
      administratorEvidence,
      actor,
      logger,
      clock,
      shippedIcon,
    }).catch((error) => {
      logSafely(logger, {
        event: "design-package-backfill-failed",
        code: error?.code ?? "internal",
      });
      return null;
    });
    if (packages?.complete === false && packages.published > 0)
      designsChecked = false;
  }
  // DG-323: what a tenant's completed starter run did not record (an upgraded tenant, a failed
  // write at the end of the run, a story design published later): the release's designs are
  // seeded (`seedStarterDesigns`) once per process, by the first administrator's delivery
  // (`designsChecked` is set before it runs), before the starters it adds and the template
  // check, so a republished story design that names the theme finds it published; when the
  // theme is not published, the republish is held.
  let designsChecked = false;
  async function seedDesigns(actor, designs) {
    if (designsChecked) return;
    // A failure is logged and waits for the next start: it never holds back the starters,
    // and the seed is not retried on every read.
    designsChecked = true;
    const summary = await designSeed({
      store,
      tenantId,
      directory,
      administratorEvidence,
      actor,
      designs,
      logger,
      clock,
      shippedIcon,
    }).catch((error) => {
      logSafely(logger, {
        event: "starter-designs-failed",
        code: error?.code ?? "internal",
      });
      return null;
    });
    if (summary?.themesPublished !== true) templatesHeld = true;
    // DG-323 deliverable B: the frozen DG-178 changes fold into the default theme once the
    // designs are seeded (design-fold.mjs; its marker makes it once per tenant). A failure is
    // logged and waits for the next start like the seed's.
    if (summary) {
      await designFold({
        store,
        tenantId,
        administratorEvidence,
        actor,
        logger,
        clock,
        shippedIcon,
      }).catch((error) => {
        logSafely(logger, {
          event: "design-fold-failed",
          code: error?.code ?? "internal",
        });
      });
      // DG-328 F: the frozen DG-178 page layouts fold into the stored document designs once per
      // design (design-fold.mjs `foldDesignLayouts`, its marker per design), logged the same way.
      await layoutFold({
        store,
        tenantId,
        administratorEvidence,
        actor,
        logger,
        clock,
        shippedIcon,
      }).catch((error) => {
        logSafely(logger, {
          event: "design-layout-fold-failed",
          code: error?.code ?? "internal",
        });
      });
      await completePackages(actor);
    }
  }
  // DG-682: once per process, by the delivery's first read: a default kind whose every choice
  // lies outside the Design area (or in the Trash) is logged. The seed skips a kind that has a
  // row, so without this entry nothing would say that no default applies.
  let defaultsReported = false;
  async function reportDefaultsWithoutEffect(tx) {
    if (defaultsReported) return;
    const kinds = await tx.designRecords.defaultKindsWithoutEffect(tenantId);
    if (defaultsReported) return;
    defaultsReported = true;
    for (const kind of kinds)
      logSafely(logger, {
        event: "design-default-without-effect",
        kind,
        result: "no-default-applies",
      });
  }
  // DG-337 (owner decision 2026-11-11): how often a delivery started or ended in this
  // process. Facts read in another transaction (the Public page's own read) are used only
  // while it is unchanged; otherwise the delivery reads them again (`deliver`).
  let deliveryRuns = 0;
  // The delivery's reads, in a transaction that has already rechecked the actor's session
  // (`deliver`'s own, or the Public page's read, DG-337). Null while the tenant's starter
  // content is not complete.
  async function deliveryFacts(tx, files, designs) {
    const record = await tx.starterContent.get({ tenantId });
    if (record?.state !== "complete") return null;
    await reportDefaultsWithoutEffect(tx);
    const delivered = new Set(
      await tx.starterDeliveries.delivered({ tenantId }),
    );
    // Whether the template check still needs an administrator: once nothing is waiting, a
    // process with nothing pending stops here for everyone (no administrator read).
    const waiting =
      !templatesChecked &&
      files.every((f) => delivered.has(f.path) || notRetried.has(f.path)) &&
      ((await starterTemplatesWaiting(tx, { tenantId, files })) ||
        // DG-323: a release story design still in Public › Templates is moved.
        (await starterStoryDesignMoveWaiting(tx, {
          tenantId,
          files,
          folderIds: record.folderIds,
        })));
    // DG-323: whether the designs still need an administrator (one statement, none
    // when the release ships no designs or this process has checked them).
    // DG-547: or a theme package still to write or to complete (design-package-backfill.mjs).
    const designsWaiting =
      !designsChecked &&
      ((await starterDesignsWaiting(tx, { tenantId, designs })) ||
        (await designPackagesWaiting(tx)));
    return { record, delivered, waiting, designsWaiting };
  }
  // The release's starter files and designs, or null while they cannot be read.
  async function releaseContent() {
    const files = await starterFiles();
    if (!files) return null;
    return {
      files,
      designs: (await starterDesigns()) ?? { files: [], defaults: {} },
    };
  }
  // One delivery (one at a time per process, `deliveryChain`): `{result, administered}`,
  // `administered` once the administrator check passed (so the delivery may have written).
  // `known` is facts another transaction of this request read (`deliveryCheck`).
  async function deliver(actor, known = null) {
    deliveryRuns++;
    try {
      return await deliverOnce(actor, known);
    } finally {
      deliveryRuns++;
    }
  }
  async function deliverOnce(actor, known) {
    const outcome = (result, administered = false) => ({
      result,
      administered,
    });
    if (deliveryDone) return outcome({ added: 0, skipped: "done" });
    const release = known?.release ?? (await releaseContent());
    if (!release) return outcome({ added: 0, skipped: "unavailable" });
    const { files, designs } = release;
    const facts = known
      ? known.facts
      : await store.read(async (tx) => {
          await c.authenticate(tx, actor);
          return deliveryFacts(tx, files, designs);
        });
    if (!facts) return outcome({ added: 0, skipped: "not-complete" });
    const pending = files.filter(
      (f) => !facts.delivered.has(f.path) && !notRetried.has(f.path),
    );
    // DG-323 carry-over: a republish still to run needs the design seed's answer (whether
    // every shipped theme has a live publication), so the seed's check runs first even when
    // no default is missing; only a process with nothing left to republish skips it.
    const checks = deliveryChecks({
      pending: pending.length > 0,
      waiting: facts.waiting,
      designsWaiting: facts.designsWaiting,
      templatesChecked,
      designsChecked,
    });
    ({ templatesChecked, designsChecked } = checks);
    if (checks.done) {
      if (!notRetried.size) deliveryDone = true;
      return outcome({ added: 0, skipped: "done" });
    }
    const allowed = await store
      .read((tx) => administrator(tx, actor))
      .then(
        () => true,
        (error) => {
          if (error?.code === "not-found") return false;
          throw error;
        },
      );
    if (!allowed)
      return outcome(
        pending.length
          ? { added: 0, skipped: "not-administrator" }
          : { added: 0, skipped: "done" },
      );
    await seedDesigns(actor, designs);
    if (!pending.length) {
      await republishTemplates(actor, files, facts.record.folderIds);
      // A package backfill left to resume (`seedDesigns`) keeps the delivery open.
      if (!notRetried.size && designsChecked) deliveryDone = true;
      return outcome({ added: 0, skipped: "done" }, true);
    }
    const summary = await deliverNewStarters({
      store,
      tenantId,
      administratorEvidence,
      directory,
      actor,
      files,
      pending,
      folderIds: facts.record.folderIds,
      deliveries: deliveriesAs(actor),
      pause: batchPause(actor),
      logger,
      shippedIcon,
      clock,
      // DG-323: while a shipped theme is unpublished, a story design naming it is held.
      designs,
      themesPublished: !templatesHeld,
    });
    let added = 0;
    for (const item of summary.items)
      if (item.result === "published") added++;
      else if (
        [
          "invalid",
          "skipped-dependency",
          "no-folder",
          "held",
          "edited",
          "decided",
        ].includes(item.result)
      ) {
        // DG-259: a starter product skipped for a dependency is retried on
        // the next read (a concurrent catalog change, its parent product).
        if (item.result !== "skipped-dependency" || !retriedLater(item.path))
          notRetried.add(item.path);
        logSafely(logger, {
          event: "starter-item-not-added",
          path: item.path,
          result: item.result,
        });
      }
    if (!summary.paused)
      await republishTemplates(actor, files, facts.record.folderIds);
    return outcome({ added, skipped: summary.paused ? "paused" : null }, true);
  }
  // The view with the run's progress while it is running or incomplete.
  async function viewOf(tx, record, now, actorId, files) {
    if (!record || record.state === "complete" || files === null)
      return starterContentView(record, now, actorId);
    const published = await tx.starterContent.published({
      tenantId,
      folderIds: Object.values(record.folderIds),
    });
    return starterContentView(record, now, actorId, {
      published,
      total: files,
    });
  }
  async function current(actor) {
    const files = await totalFiles();
    return store.read(async (tx) =>
      viewOf(
        tx,
        await tx.starterContent.get({ tenantId }),
        clock(),
        actor.id,
        files,
      ),
    );
  }
  const seedOptions = (signIn) => ({
    store,
    tenantId,
    directory,
    administratorEvidence,
    signIn,
    root,
    logger,
    clock,
    shippedIcon,
  });
  // The seed's session for a hosted batch: the request's own actor, no
  // sign-out (the session is the caller's).
  const sessionOf = (actor) => async () => ({
    actor: async () => actor,
    signOut: async () => {},
  });
  const batchPause = (actor) =>
    starterBatchBudget({ actor, clock, batchMs, batchItems });

  /**
   * One run as `actor`. `takeover`: may take over another administrator's
   * run whose lease has ended (hosted). `rerunComplete`: with a complete
   * marker, seed into the recorded folders anyway without touching the marker
   * (the local stack's start, whose file marker decides). `onComplete` runs
   * after the marker completed (or, rerunning, when nothing was left).
   * `pause`: the hosted batch budget (`batchPause`); without it the run goes
   * to its end. Resolves to `{view, summary, more}`.
   */
  async function runAs({
    actor,
    signIn,
    requestId,
    takeover,
    rerunComplete,
    onComplete,
    pause = null,
  }) {
    const claimed = await claim(actor, requestId, takeover);
    if (!claimed.claimed) {
      if (claimed.record.state !== "complete") throw new StoreError("conflict");
      const view = starterContentView(claimed.record, claimed.now, actor.id);
      if (!rerunComplete) return { view, summary: null, more: false };
      const summary = await seed({
        ...seedOptions(signIn),
        completion: {
          done: async () => false,
          record: async (s) => onComplete?.(s),
        },
        run: {
          folders: async () => claimed.record.folderIds,
          recordFolder: null,
          heartbeat: async () => {},
          delivered: recordDelivered(actor),
        },
      });
      return { view, summary, more: false };
    }
    const { token } = claimed;
    let completed = null;
    let summary;
    try {
      summary = await seed({
        ...seedOptions(signIn),
        completion: {
          done: async () => false,
          record: async (s) => {
            completed = await complete(actor, token, requestId, s.items.length);
            if (completed) await onComplete?.(s);
            return Boolean(completed);
          },
        },
        run: {
          folders: async () => claimed.record.folderIds,
          // Each rechecks the administrator, so a revoked one's run stops.
          recordFolder: (group, folderId) =>
            store.transaction(async (tx) => {
              await administrator(tx, actor);
              return tx.starterContent.recordFolder({
                tenantId,
                token,
                group,
                folderId,
              });
            }),
          heartbeat: async () => {
            const held = await store.transaction(async (tx) => {
              const state = await administrator(tx, actor);
              return tx.starterContent.renew({
                tenantId,
                token,
                now: state.now,
                leaseMs,
              });
            });
            if (!held) throw new StoreError("conflict");
          },
          delivered: recordDelivered(actor),
          ...(pause ? { pause } : {}),
        },
      });
    } catch (error) {
      await release(actor, token);
      throw error;
    }
    if (completed) return { view: completed, summary, more: false };
    if (summary.paused) {
      // Starters are left: the answer reports the run as it stands (running,
      // with its progress), then the run is released, so its administrator's
      // next request continues it at once and anyone else waits for the lease.
      const view = await current(actor);
      await release(actor, token);
      return { view, summary, more: true };
    }
    logSafely(logger, { event: "starter-content-incomplete" });
    await release(actor, token);
    return { view: await current(actor), summary, more: false };
  }

  return Object.freeze({
    /**
     * Starters a later release added (owner decision 2026-10-19, "add
     * missing ones on update"): once the tenant's starter content is
     * complete, each starter file of this release whose key was never
     * delivered to the tenant is delivered once as `actor`, an administrator
     * (`deliverNewStarters`), into its group's recorded folder, within one
     * request's batch budget; the rest waits for the next call. A key once
     * delivered is never created again, also after its document was deleted
     * or renamed. Anyone else, an absent or unfinished marker, or nothing
     * left changes nothing. Resolves `{added, skipped}`; rejects on a store
     * failure (the caller logs it and goes on). One at a time per process.
     */
    deliverNew({ actor }) {
      if (deliveryDone) return Promise.resolve({ added: 0, skipped: "done" });
      const run = deliveryChain.then(() => deliver(actor));
      deliveryChain = run.catch(() => {});
      return run.then(({ result }) => result);
    },
    /**
     * DG-337 (owner decision 2026-11-11): `deliverNew` in two steps, so the
     * Public page reads the delivery's facts inside its own read transaction
     * instead of a transaction of their own. Resolves null when nothing is
     * left for this process or the release's files cannot be read (then
     * `deliverNew` changes nothing either). Otherwise `{read(tx), deliver({actor})}`:
     * `read(tx)` reads the facts in a transaction that has already rechecked
     * `actor`'s session (it rejects on a store failure, and the transaction
     * is then failed); `deliver` resolves `{result, administered}` as
     * `deliverNew` delivers (`result` its answer), one at a time per process,
     * from those facts while no delivery started or ended since they were
     * read, else (also without them) from facts it reads itself.
     * `administered`: the administrator check passed, so it may have written.
     * `stale`: `read` ran, but a delivery was in progress when the check was
     * made (before the page's read began), or one started or ended between
     * then and this one's turn; the page read beside those
     * facts may predate that delivery's writes (a request that came while
     * another delivered waited for it before its page read, so it showed
     * the starters just added).
     */
    async deliveryCheck() {
      if (deliveryDone) return null;
      const release = await releaseContent();
      if (!release) return null;
      // Taken before the caller opens its page read: a delivery in progress
      // now (odd), or one that starts or ends before this request's turn,
      // may write after the page's answer was built, so the facts are not
      // kept and the page is reported stale. While a delivery is still
      // pending, every first page's own delivery moves `deliveryRuns` too,
      // so concurrent Public pages mark each other stale and read again:
      // the same answers as before the fold, and nothing once it is done.
      const at = deliveryRuns;
      let known = null,
        readRan = false;
      return Object.freeze({
        async read(tx) {
          known = null;
          readRan = true;
          const facts = await deliveryFacts(tx, release.files, release.designs);
          if (at % 2 === 0 && at === deliveryRuns)
            known = { at, release, facts };
        },
        deliver({ actor }) {
          const read = known,
            ran = readRan;
          known = null;
          readRan = false;
          const run = deliveryChain.then(async () => {
            const current = read !== null && at === deliveryRuns;
            const outcome = await deliver(actor, current ? read : null);
            return { ...outcome, stale: ran && !current };
          });
          deliveryChain = run.catch(() => {});
          return run;
        },
      });
    },
    /** The tenant's starter content state (with the run's progress) for this administrator. */
    async status({ actor }) {
      const files = await totalFiles();
      return store.read(async (tx) => {
        const state = await administrator(tx, actor);
        return viewOf(
          tx,
          await tx.starterContent.get({ tenantId }),
          state.now,
          actor.id,
          files,
        );
      });
    },
    /**
     * One hosted request's batch as `actor`: claims the run (start, resume of
     * their own run, or takeover once another one's lease has ended),
     * publishes as many starters as the batch budget allows, and returns
     * `{more, view}`. With `more` starters are left and `view` is `running`
     * with its progress: the caller continues the run with its next request.
     * Otherwise `view` is `complete`, or `incomplete` when an item could not
     * be published yet. A complete marker returns `complete` and changes
     * nothing; a live run, or another administrator's run whose lease has not
     * ended, is `conflict`. Nothing keeps running after this settles.
     */
    async batch({ actor, requestId }) {
      commandAudit(actor, STARTER_CONTENT_AUDIT_ACTIONS.start, requestId);
      const { view, more } = await runAs({
        actor,
        signIn: sessionOf(actor),
        requestId,
        takeover: true,
        pause: batchPause(actor),
      });
      return { more, view };
    },
    /**
     * The whole run in one call as `actor` (no batch budget): returns the
     * resulting `StarterContent` (`complete`, or `incomplete` when an item
     * could not be published yet) and rejects when the run failed.
     */
    async add({ actor, requestId }) {
      const { view } = await runAs({
        actor,
        signIn: sessionOf(actor),
        requestId,
        takeover: true,
      });
      return view;
    },
    /**
     * The upgrade path of a stack whose seed finished before the marker
     * existed (DG-104's completion file on the local Docker stack, seeded
     * before DG-109): records the tenant's marker, complete, from the
     * top-level starter folders `actor` owns, so `ensurePublicArea` adopts
     * them with their ids like any recorded folder (DG-126). The caller holds
     * the evidence that the seed ran here (the local start's completion
     * file); this method rechecks what the database shows: `actor` is an
     * administrator (else `not-found`), no marker exists yet (else null and
     * nothing changes), and for a group exactly one top-level team folder of
     * its fixed name, without a slot, owned by `actor` (a group without one
     * stays unrecorded and gets a fresh fixed child). A recorded folder gains
     * the reader grant for everyone signed in when it lacks one: the shape
     * the DG-109 seed gives its folders and adoption requires, which on the
     * single-user local stack widens nothing. One policy transaction; audit
     * `admin.starter-content.record` on each folder whose grants changed and
     * on the tenant with the recorded ids. Returns `{ folderIds }` by group.
     */
    async recordLegacyRun({ actor, requestId }) {
      const audit = commandAudit(
        actor,
        STARTER_CONTENT_AUDIT_ACTIONS.record,
        requestId,
      );
      return store.transaction(
        async (tx) => {
          const state = await administrator(tx, actor);
          if (await tx.starterContent.get({ tenantId })) return null;
          const all = await tx.folders.list();
          const folderIds = {};
          for (const group of STARTER_GROUPS) {
            const candidates = all.filter(
              (f) =>
                f.parentId === null &&
                f.deletedAt == null &&
                f.slot === null &&
                f.personalOwnerId === null &&
                f.name === STARTER_FOLDERS[group],
            );
            if (candidates.length !== 1) continue;
            const locked = await tx.folders.get(candidates[0].id, {
              lock: true,
            });
            if (
              locked.parentId !== null ||
              locked.slot !== null ||
              locked.personalOwnerId !== null ||
              !locked.ownerIds.includes(actor.id)
            )
              continue;
            const current = await tx.grants.list(locked.id);
            if (
              !current.some(
                (g) =>
                  g.principalType === EVERYONE_SIGNED_IN &&
                  g.objectId === tenantId &&
                  g.role === "reader",
              )
            )
              await tx.folders.replacePolicy({
                id: locked.id,
                expectedVersion: locked.version,
                accessMode: locked.accessMode,
                ownerIds: locked.ownerIds,
                grants: [
                  ...current.map((g) => ({
                    principal: {
                      tenantId: g.tenantId,
                      type: g.principalType,
                      objectId: g.objectId,
                    },
                    role: g.role,
                  })),
                  {
                    principal: {
                      tenantId,
                      type: EVERYONE_SIGNED_IN,
                      objectId: tenantId,
                    },
                    role: "reader",
                  },
                ],
                tenantId,
                audit: {
                  ...audit,
                  details: { group, grant: EVERYONE_SIGNED_IN },
                },
              });
            folderIds[group] = locked.id;
          }
          const claimed = await tx.starterContent.claim({
            tenantId,
            ownerId: actor.id,
            now: state.now,
            leaseMs,
          });
          if (!claimed.claimed) throw new StoreError("conflict");
          for (const [group, folderId] of Object.entries(folderIds))
            await tx.starterContent.recordFolder({
              tenantId,
              token: claimed.token,
              group,
              folderId,
            });
          if (
            !(await tx.starterContent.complete({
              tenantId,
              token: claimed.token,
              now: state.now,
            }))
          )
            throw new StoreError("conflict");
          await tx.audit.append({
            ...audit,
            resourceId: tenantId,
            details: { folderIds },
          });
          return { folderIds };
        },
        { policyMutation: true },
      );
    },
    /**
     * The local stack's start seed as the person `signIn()` signs in: the same
     * run and marker (its own run only, no takeover). `done()` (the file
     * marker) skips it before anyone signs in; with a complete database marker
     * the seed still runs into the recorded folders and changes nothing
     * there. `onComplete(summary)` records the file marker. Returns the seed
     * summary.
     */
    async seedAs({ signIn, requestId, done, onComplete }) {
      if (done && (await done())) {
        logSafely(logger, {
          event: "starter-seed-skipped",
          reason: "complete",
        });
        return { folders: {}, items: [] };
      }
      const session = await signIn();
      try {
        const { summary } = await runAs({
          actor: await session.actor(),
          signIn,
          requestId,
          takeover: false,
          rerunComplete: true,
          onComplete,
        });
        return summary;
      } finally {
        await session.signOut().catch(() => {});
      }
    },
  });
}
