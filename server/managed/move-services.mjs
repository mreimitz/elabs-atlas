import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid } from "./facts.mjs";
import { hashMetadata } from "./content-compatibility.mjs";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
  requireDecision,
} from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import * as tags from "./preconditions.mjs";
import { validateManagedModel } from "./projections.mjs";
import { folderDto, authoringDto, withProfile } from "./folder-services.mjs";
import { withOwner } from "./item-fields.mjs";
import {
  areaSlotsOf,
  catalogPlace,
  mayBePublic,
  requireKindsPlaceable,
} from "./catalog-documents.mjs";
import { PUBLIC_MOVE_RULE, requireMoveIntoPublic } from "./brand-public.mjs";
import { goneOriginals, goneOriginalRefusal } from "./table-publishing.mjs";
import { DESIGN_ROOT_SLOT } from "./area-slots.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import {
  folderProfilesMovable,
  profilesPlaceable,
} from "./profile-placement.mjs";
import { isProfileKind, profileRule } from "./profile-checks.mjs";
import { productChildrenText } from "./product-text.mjs";
import { computeLockout } from "./move-lockout.mjs";
import { lockDocument, moveOwned } from "./owned-chart-cascade.mjs";
import { ownedRefusal } from "./owned-charts.mjs";
/**
 * DG-593: the documents that move and show a fixed copy, for
 * `requireOriginals`: the moved one, or all in the moved folder and below it,
 * each with the documents inside it, at any depth. What is in the Trash there
 * moves along, so it counts.
 */
const MOVED_COPIES = `WITH RECURSIVE places AS (
    SELECT id FROM folders WHERE $1='folder' AND id=$2::uuid
    UNION SELECT f.id FROM folders f JOIN places p ON f.parent_id=p.id
  ), moved AS (
    SELECT d.id FROM documents d WHERE ($1='document' AND d.id=$2::uuid) OR d.folder_id IN (SELECT id FROM places)
    UNION SELECT d.id FROM documents d JOIN moved m ON d.parent_document_id=m.id
  )
  SELECT DISTINCT s.shown_in AS id FROM moved m JOIN table_stores s ON s.shown_in=m.id WHERE s.source_store_id IS NOT NULL`;
/** Live previews one actor may hold at once (429 `capacity-exceeded` beyond). */
export const MAX_LIVE_MOVE_PREVIEWS_PER_ACTOR = 50;
/** The refused documents a move asks for one the mover may see. */
const MOST_ASKED = 50;
/** The refusals that leave a document unnamed: the mover does not see it, or that cannot be decided. */
const NOT_SEEN = Object.freeze([
  "not-found",
  "forbidden",
  "invalid-scope",
  "dependency-denied",
  "read-budget-exceeded",
  "capacity-exceeded",
]);
/**
 * The exposure the policy computed (whether the move widens access, the exact
 * principals and roles gained, whether another person's unpublished drafts
 * block it, and whether it opens the mover's own) is part of the proof, so a
 * commit is bound to the exposure its preview showed. MovePreview has no field
 * for the gained principals.
 */
function digest(facts, exposure) {
  // Complete trusted selected facts; exclude budget counters and timestamped session evidence.
  const clean = (value) => {
    if (Buffer.isBuffer(value)) return { byteLength: value.length };
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([k, v]) => v !== undefined && !["sourceBytes", "yaml"].includes(k),
          )
          .map(([k, v]) => [k, clean(v)]),
      );
    return value;
  };
  if (
    typeof exposure?.broadensAccess !== "boolean" ||
    typeof exposure.blockedRestrictedHistory !== "boolean" ||
    typeof exposure.opensDrafts !== "boolean" ||
    !Array.isArray(exposure.gained)
  )
    throw new StoreError("unavailable");
  return `sha256:${hashMetadata(
    clean({
      ...Object.fromEntries(
        [
          "tenantId",
          "policyVersion",
          "folders",
          "grants",
          "documents",
          "revisions",
          "publications",
          "subtrees",
          "history",
          "publicationHistory",
        ].map((k) => [k, facts[k] ?? null]),
      ),
      exposure: {
        broadensAccess: exposure.broadensAccess,
        blockedRestrictedHistory: exposure.blockedRestrictedHistory,
        opensDrafts: exposure.opensDrafts,
        gained: exposure.gained,
      },
    }),
  )}`;
}
/**
 * Policy decision for a move. The two exposure refusals are reachable only by
 * a caller who owns the moved content and may add to the destination, after
 * every other check passed, and repeat what that caller's preview showed:
 * 409 `conflict`. Every other refusal stays the non-leaking mapping (404).
 */
function moveDecision(decision, facts, r) {
  if (
    !decision.allowed &&
    ["exposure-blocked", "exposure-unacknowledged"].includes(decision.code)
  )
    throw new StoreError("conflict");
  requireDecision(decision, {
    refusal: () => ownedRefusal(facts, "resource.move", r.id),
  });
  return decision.exposure;
}
export function createMoveServices(config) {
  const {
      previewTtlMs = 120000,
      maxLivePreviews = MAX_LIVE_MOVE_PREVIEWS_PER_ACTOR,
      preconditions = tags,
    } = config,
    c = createServiceContext(config),
    { store, settings } = c,
    // DG-256: the content services that write a sub-product move's
    // `children` revisions (composition passes them; a seam without them
    // moves the folder alone).
    content = config.content ?? null;
  if (
    !Number.isInteger(previewTtlMs) ||
    previewTtlMs < 1 ||
    previewTtlMs > 300000 ||
    !Number.isInteger(maxLivePreviews) ||
    maxLivePreviews < 1 ||
    maxLivePreviews > 1000
  )
    throw new StoreError("invalid-input");
  function resource(kind, id) {
    if (!["folder", "document"].includes(kind))
      throw new StoreError("invalid-input");
    return { kind, id: requireUuid(id) };
  }
  async function inspect(
    tx,
    actor,
    r,
    destinationFolderId,
    phase = "preview",
    preview,
  ) {
    const state = await c.authenticate(tx, actor),
      operation = {
        movePhase: phase,
        destinationFolderId,
        ...(preview ? { preview } : {}),
      };
    const facts = await c.load(tx, actor, state, "resource.move", r, operation);
    const exposure = moveDecision(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "resource.move",
        resource: r,
        operation,
      }),
      facts,
      r,
    );
    return { state, facts, operation, exposure };
  }
  /**
   * DG-593 (supervisor decision 2027-01-02): a move from outside Public into
   * it is refused while something that moves shows a fixed copy whose table was
   * deleted for good: single rows could no longer be removed from it there. The
   * same question and the same words as when it is sent or approved
   * (`goneOriginals`, table-publishing.mjs). One the mover may not see is not
   * named; one they may see is named before it.
   */
  async function requireOriginals(
    tx,
    actor,
    state,
    { facts, resource: r, destinationFolderId },
  ) {
    const inPublic = async (folderId) =>
      mayBePublic(facts, folderId) &&
      (await catalogPlace(tx, c, state, folderId)) === "public";
    const from = r.kind === "folder" ? r.id : facts.documents[r.id].folderId;
    if (!(await inPublic(destinationFolderId)) || (await inPublic(from)))
      return;
    const { rows } = await tx.query(MOVED_COPIES, [r.kind, r.id]);
    const gone = rows.length
      ? await goneOriginals(tx, {
          documentIds: rows.map(({ id }) => id),
          charts: true,
        })
      : [];
    if (!gone.length) return;
    for (const one of gone.slice(0, MOST_ASKED)) {
      const seen = await seenByMover(tx, actor, state, one);
      if (seen)
        throw goneOriginalRefusal(
          { ...one, title: one.titles[seen] },
          { moving: true },
        );
    }
    throw Object.assign(new StoreError("invalid-input"), {
      rule: PUBLIC_MOVE_RULE,
    });
  }
  /** Which title of the document `id` the mover sees: the one of today (`now`) who may read it, or see it in the Trash; the one in Public (`published`) who may only read that; else null. What cannot be decided is not seen, nor is what lies in a folder that is in the Trash itself. */
  async function seenByMover(tx, actor, state, { id, inTrash }) {
    const may = async (action, resource, more = () => ({})) => {
      try {
        const facts = await c.load(
          tx,
          actor,
          { ...state, readBudget: { ...state.readBudget } },
          action,
          resource,
        );
        const asked = { ...resource, ...more(facts) };
        return {
          facts,
          allowed: evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action,
            resource: asked,
          }).allowed,
        };
      } catch (error) {
        if (error instanceof StoreError && NOT_SEEN.includes(error.code))
          return { facts: null, allowed: false };
        throw error;
      }
    };
    const document = { kind: "document", id };
    if (inTrash)
      return (await may("document.deleted.read", document)).allowed
        ? "now"
        : null;
    const read = await may("document.read", document, (facts) => ({
      revisionId: facts.documents?.[id]?.headRevisionId,
    }));
    if (read.allowed) return "now";
    const publication = read.facts?.documents?.[id]?.publicationId ?? null;
    return publication !== null &&
      (await may("publication.read", { kind: "publication", id: publication }))
        .allowed
      ? "published"
      : null;
  }
  async function lock(tx, r, destinationFolderId, owned) {
    const lockedFolders = new Map();
    for (const id of [
      ...new Set([...(r.kind === "folder" ? [r.id] : []), destinationFolderId]),
    ].sort())
      lockedFolders.set(id, await tx.folders.get(id, { lock: true }));
    const source =
      r.kind === "folder"
        ? lockedFolders.get(r.id)
        : await lockDocument(tx, r.id, owned);
    return { source, destination: lockedFolders.get(destinationFolderId) };
  }
  /**
   * DG-132: whether the move locks people out of diagrams that use what
   * moves, from the current pins in `tx` (move-lockout.mjs).
   */
  const lockout = (tx, r, destinationFolderId) =>
    computeLockout(
      tx,
      settings.tenantId,
      r.kind === "folder"
        ? { kind: "folder", folderId: r.id, destinationFolderId }
        : { kind: "document", documentId: r.id, destinationFolderId },
    );
  const valueFor = (r, facts) =>
    r.kind === "folder" ? facts.folders[r.id] : facts.documents[r.id];
  /**
   * A catalog entry never moves into or out of the Catalog area (DG-129,
   * DG-299), nor into the Public area: it reaches the Catalog by approval or
   * creation there, and leaves by the trash, which releases its slot. Inside
   * the Catalog it moves freely (its slot belongs to the document, wherever
   * it sits), and outside both areas as any document. `invalid-input`
   * otherwise.
   */
  async function catalogMove(tx, state, facts, r, destinationFolderId) {
    const ids =
      r.kind === "document"
        ? [r.id]
        : (facts.subtrees?.[r.id]?.documentIds ?? []);
    if (!ids.some((id) => facts.documents[id]?.kind === "catalog-entry"))
      return;
    const from = r.kind === "document" ? facts.documents[r.id].folderId : r.id;
    const to = await catalogPlace(tx, c, state, destinationFolderId),
      at = await catalogPlace(tx, c, state, from);
    if (to === "public" || at === "public" || to !== at)
      throw new StoreError("invalid-input");
  }
  /**
   * A document never moves below a fixed folder that refuses its kind
   * (DG-136: a Markdown document stays out of the Components and Catalog
   * folders), alone or inside a moved folder: `invalid-input`, as
   * `catalogMove`. The moved folder's own sub-folders carry no area slot, so
   * the destination's slots decide. DG-343: a document moved alone to the
   * top of Public/Projects is refused naming its rule (`rule`
   * `public-projects-only`); a folder moved there is the folder rules'
   * (`profileMove`: only a project folder), its documents keeping their own
   * folder.
   */
  async function kindMove(tx, state, facts, r, destinationFolderId) {
    const ids =
      r.kind === "document"
        ? [r.id]
        : (facts.subtrees?.[r.id]?.documentIds ?? []);
    const kinds = [
      ...new Set(ids.map((id) => facts.documents[id]?.kind).filter(Boolean)),
    ];
    await requireKindsPlaceable(tx, c, state, destinationFolderId, kinds, {
      folderMove: r.kind === "folder",
    });
    const designs = await defaultMove(
      tx,
      state,
      facts,
      r,
      destinationFolderId,
      ids,
      kinds,
    );
    await profileMove(tx, state, facts, r, destinationFolderId);
    return designs;
  }
  /**
   * DG-325: the current default of its kind stays in the Design area, alone
   * or inside a moved folder (`design-default-in-use`, 409 "This design is the
   * default..."), until another design is made the default. A move inside the
   * area is free, as is a design that is no default. Deleting one is not a
   * move: the resolver falls back to the previous default.
   *
   * DG-682: answers the designs that move from outside the Design area. Only
   * such a move can change a default (a former one that comes back into the
   * area counts again): what leaves the area was no default, and a move
   * inside it changes none. The release story design awaiting its move
   * counts wherever it lies, so moving it changes none either. Whether the new place is in the area is not asked
   * here: the one statement `commit` then sends answers that as well.
   */
  async function defaultMove(
    tx,
    state,
    facts,
    r,
    destinationFolderId,
    ids,
    kinds,
  ) {
    if (!kinds.some((kind) => DESIGN_RECORD_KINDS.includes(kind))) return [];
    const from = r.kind === "document" ? facts.documents[r.id].folderId : r.id;
    const inArea = async (folderId) =>
      (await areaSlotsOf(tx, c, state, folderId)).includes(DESIGN_ROOT_SLOT);
    if (!(await inArea(from)))
      return ids.filter((id) =>
        DESIGN_RECORD_KINDS.includes(facts.documents[id]?.kind),
      );
    if (await inArea(destinationFolderId)) return [];
    const defaults = Object.values(
      await tx.designRecords.defaults(settings.tenantId),
    );
    if (ids.some((id) => defaults.includes(id)))
      throw new StoreError("design-default-in-use");
    return [];
  }
  /**
   * DG-260 (RS-22 §5 applied to projects): a moved project file lands only
   * where one may be placed (`profilesPlaceable`), and leaves its folder
   * alone only when the folder holds nothing else (`project-file-move`,
   * 409 "Move the project folder instead."); a moved folder keeps the
   * profile rules (`folderProfilesMovable`).
   */
  async function profileMove(tx, state, facts, r, destinationFolderId) {
    if (r.kind === "folder")
      return folderProfilesMovable(tx, c, state, r.id, destinationFolderId);
    const d = facts.documents[r.id];
    if (!isProfileKind(d?.kind) || d.folderId === destinationFolderId) return;
    const rule = profileRule(d.kind);
    if (await tx[rule.repo].othersInFolder(d.folderId, r.id))
      throw new StoreError(`${rule.code}-file-move`);
    await profilesPlaceable(tx, c, state, destinationFolderId, [d.kind]);
  }
  /**
   * DG-256 (RS-22 contract §5): after a product folder moved from below a
   * product folder or into one, the old parent's `children` drops the
   * moved product file and the new parent's appends it, as new revisions by
   * the mover with summary "Sub-product moved". Each save runs after the
   * move commits, so its checks see the folder in its new place (a save
   * prepared before the move would store a "not a direct sub-product"
   * warning on the new parent); one the mover may not make, or that meets a
   * newer head, is left out: a stale or missing child is a warning at the
   * parent's next save (contract §3).
   */
  async function subProductChildren({ actor, folderId, fromId, requestId }) {
    if (!content?.preparedCommands?.prepareSave) return;
    const plan = await store.read(async (tx) => {
      if (!tx.products) return [];
      const moved = await tx.products.inFolder(folderId);
      const folder = moved ? await tx.folders.get(folderId) : null;
      if (!folder?.parentId || folder.parentId === fromId) return [];
      const edits = [];
      for (const [parentId, edit] of [
        [fromId, { drop: moved.id }],
        [folder.parentId, { add: moved.id }],
      ]) {
        const file = parentId ? await tx.products.inFolder(parentId) : null;
        if (!file) continue;
        const d = await tx.documents.get(file.id);
        const r = await tx.revisions.get(d.headRevisionId);
        const yaml = productChildrenText(
          Buffer.from(r.sourceBytes).toString("utf8"),
          edit,
        );
        if (yaml !== null) edits.push({ d, r, yaml });
      }
      return edits;
    });
    for (const { d, r, yaml } of plan) {
      try {
        const handle = await content.preparedCommands.prepareSave(
          {
            actor,
            documentId: d.id,
            input: {
              expectedRevisionId: d.headRevisionId,
              yaml,
              schemaVersion: r.schemaVersion,
              summary: "Sub-product moved",
            },
            ifMatch: preconditions.aggregateEtag({
              tenantId: settings.tenantId,
              kind: "document",
              id: d.id,
              version: d.version,
            }),
            requestId,
          },
          // DG-408: a product file is YAML, so no heading gets an id; Markdown would.
          { action: "document.write", headingIds: true },
        );
        await store.transaction(
          (tx) =>
            content.preparedCommands.execute(tx, { actor, prepared: handle }),
          {
            policyMutation:
              content.preparedCommands.requiresPolicyMutation(handle),
          },
        );
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
      }
    }
  }
  return {
    async preview({ actor, kind, resourceId, destinationFolderId, requestId }) {
      const r = resource(kind, resourceId);
      requireUuid(destinationFolderId);
      commandAudit(actor, "resource.move.preview", requestId);
      return store.transaction(async (tx) => {
        const { state, facts, exposure } = await inspect(
            tx,
            actor,
            r,
            destinationFolderId,
          ),
          source = valueFor(r, facts),
          destination = facts.folders[destinationFolderId];
        await catalogMove(tx, state, facts, r, destinationFolderId);
        await kindMove(tx, state, facts, r, destinationFolderId);
        // DG-610: what is published keeps its publication when it moves, so the brand rules of
        // Public are asked here, and again by the commit, which decides.
        await requireMoveIntoPublic(tx, c, actor, state, {
          facts,
          resource: r,
          destinationFolderId,
        });
        await requireOriginals(tx, actor, state, {
          facts,
          resource: r,
          destinationFolderId,
        });
        const locksOutDiagramUsers = await lockout(tx, r, destinationFolderId);
        await c.refresh(tx, actor, state);
        const expiresAt = Math.min(
          state.now + previewTtlMs,
          actor.expiresAt,
          Date.parse(state.session.absoluteExpiresAt),
          Date.parse(state.session.idleExpiresAt),
        );
        if (expiresAt <= state.now)
          throw new StoreError("authentication-required");
        const id = randomUUID();
        await tx.movePreviews.deleteExpired({ now: state.now, limit: 100 });
        if (
          !(await tx.movePreviews.admit({
            tenantId: settings.tenantId,
            actorId: actor.id,
            now: state.now,
            maxLive: maxLivePreviews,
          }))
        )
          throw new StoreError("capacity-exceeded", {
            reason: "move-previews",
          });
        await tx.movePreviews.insert({
          id,
          tenantId: settings.tenantId,
          actorId: actor.id,
          sessionId: actor.sessionId,
          sessionVersion: actor.sessionVersion,
          identityVersion: actor.identityVersion,
          policyEpoch: facts.policyVersion,
          resourceKind: kind,
          resourceId,
          resourceVersion: source.version,
          destinationFolderId,
          destinationVersion: destination.version,
          proofDigest: digest(facts, exposure),
          expiresAt: new Date(expiresAt),
        });
        const value = {
          id,
          sourceId: resourceId,
          destinationFolderId,
          sourceEtag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind,
            id: resourceId,
            version: source.version,
          }),
          destinationEtag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind: "folder",
            id: destinationFolderId,
            version: destination.version,
          }),
          expiresAt: new Date(expiresAt).toISOString(),
          broadensAccess: exposure.broadensAccess,
          blockedRestrictedHistory: exposure.blockedRestrictedHistory,
          // Sent only when true: an answer without it reads as before.
          ...(exposure.opensDrafts ? { opensDrafts: true } : {}),
          locksOutDiagramUsers,
        };
        validateManagedModel("MovePreview", value);
        return value;
      });
    },
    async commit({ actor, kind, resourceId, input, ifMatch, requestId }) {
      const r = resource(kind, resourceId);
      validateRequest("MoveRequest", input);
      preconditions.validateIfMatch(ifMatch);
      preconditions.validateIfMatch(input.expectedDestinationEtag);
      const audit = commandAudit(actor, "resource.move", requestId);
      let fromId = null;
      const moved = await store.transaction(
        async (tx) => {
          // Current authority is checked before looking up a caller-supplied preview.
          const { state, facts, exposure } = await inspect(
            tx,
            actor,
            r,
            input.destinationFolderId,
          );
          // DG-574: the charts of a moved document move with it.
          const owned = facts.ownedCharts?.[resourceId] ?? [];
          const locked = await lock(tx, r, input.destinationFolderId, owned);
          await catalogMove(tx, state, facts, r, input.destinationFolderId);
          const designs = await kindMove(
            tx,
            state,
            facts,
            r,
            input.destinationFolderId,
          );
          // DG-610: under the locks and before the preview is looked at: a setting or a
          // publication changed since then is refused by its rule.
          await requireMoveIntoPublic(tx, c, actor, state, {
            facts,
            resource: r,
            destinationFolderId: input.destinationFolderId,
          });
          await requireOriginals(tx, actor, state, {
            facts,
            resource: r,
            destinationFolderId: input.destinationFolderId,
          });
          await c.refresh(tx, actor, state);
          const p = await tx.movePreviews.get({
            tenantId: settings.tenantId,
            id: input.previewId,
          });
          if (
            !p ||
            p.actorId !== actor.id ||
            p.sessionId !== actor.sessionId ||
            p.sessionVersion !== actor.sessionVersion ||
            p.identityVersion !== actor.identityVersion ||
            p.policyEpoch !== facts.policyVersion ||
            p.resourceKind !== kind ||
            p.resourceId !== resourceId ||
            p.destinationFolderId !== input.destinationFolderId ||
            Date.parse(p.expiresAt) <= state.now
          )
            throw new StoreError("stale-base");
          const source = locked.source,
            destination = locked.destination;
          if (kind === "folder") fromId = source.parentId ?? null;
          if (
            source.version !== valueFor(r, facts).version ||
            destination.version !==
              facts.folders[input.destinationFolderId].version
          )
            throw new StoreError("stale-base");
          const expectedVersion = preconditions.requireIfMatch({
            ifMatch,
            tenantId: settings.tenantId,
            kind,
            id: resourceId,
            lockedVersion: source.version,
          });
          preconditions.requireIfMatch({
            ifMatch: input.expectedDestinationEtag,
            tenantId: settings.tenantId,
            kind: "folder",
            id: input.destinationFolderId,
            lockedVersion: destination.version,
          });
          // Binds the commit to the exposure its preview showed: a preview
          // that did not widen can never commit a move that now widens.
          if (p.proofDigest !== digest(facts, exposure))
            throw new StoreError("stale-base");
          const operation = {
            movePhase: "commit",
            destinationFolderId: input.destinationFolderId,
            acknowledgeExposure: input.acknowledgeExposure,
            preview: {
              ...p,
              policyVersion: p.policyEpoch,
              complete: true,
              expiresAt: Date.parse(p.expiresAt),
            },
          };
          moveDecision(
            evaluatePolicy({
              facts,
              actor,
              now: state.now,
              action: "resource.move",
              resource: r,
              operation,
            }),
            facts,
            r,
          );
          // DG-132: decided again on the state this transaction changes, so
          // a lockout that appeared after the preview is refused too.
          if (
            input.acknowledgeLockout !== true &&
            (await lockout(tx, r, input.destinationFolderId))
          )
            throw new StoreError("lockout-unacknowledged");
          const value =
            kind === "folder"
              ? await tx.folders.move({
                  id: resourceId,
                  expectedVersion,
                  parentId: input.destinationFolderId,
                  audit,
                })
              : await tx.documents.move({
                  id: resourceId,
                  expectedVersion,
                  folderId: input.destinationFolderId,
                  audit,
                });
          await moveOwned(tx, {
            parentId: resourceId,
            ids: owned,
            folderId: input.destinationFolderId,
            audit,
          });
          if (designs.length)
            await tx.documents.enteredDesignArea({
              documentIds: designs,
              requestId,
            });
          if (
            !(await tx.movePreviews.consume({
              tenantId: settings.tenantId,
              id: p.id,
            }))
          )
            throw new StoreError("stale-base");
          return {
            value:
              kind === "folder"
                ? await withProfile(
                    tx,
                    actor,
                    folderDto(value, facts, actor, state.now),
                  )
                : authoringDto(
                    await withOwner(tx, settings.tenantId, value),
                    facts,
                  ),
            etag: preconditions.aggregateEtag({
              tenantId: settings.tenantId,
              kind,
              id: resourceId,
              version: value.version,
            }),
          };
        },
        { policyMutation: true },
      );
      if (kind === "folder")
        await subProductChildren({
          actor,
          folderId: resourceId,
          fromId,
          requestId,
        });
      return moved;
    },
  };
}
