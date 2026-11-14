import { createServiceContext, requireDecision } from "./service-context.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  evaluatePolicy,
} from "./policy.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { validateManagedModel } from "./projections.mjs";
import { StoreError } from "./store-errors.mjs";

/** Largest outbox page one call scans (the outbox repository's own bound). */
export const EVENT_PAGE_LIMIT = 100;

/**
 * DG-339: the reader rule of each delivered event type. A type not listed
 * here reaches no one (fail closed): `folder.policy.changed` and
 * `access.revoked` stay withheld for good (owner decision 2026-11-12: a page
 * sees a sharing change on its next navigation or fallback read, and a
 * revoked reader's next read is refused), and so does anything unknown.
 * - "head": the reader may read the named document's head now
 *   (`event.subscribe` on the head revision), as `document.changed` always
 *   had. A plain reader passes this when the head is the published revision.
 * - "draft": the "head" rule, and the reader has draft access now
 *   (`draftAccess` is not null, the authoring rule of GET /documents/{id}).
 *   A reader who sees only the publication sees only publication threads,
 *   so draft-thread activity must not reach them.
 * - "write": the "head" rule, and the reader may edit the document now:
 *   policy `document.write` on its head (plus `catalog.write` for a shared
 *   catalog asset), decided on the facts already loaded, exactly as
 *   lock-services.mjs `requireWriter` decides who sees a lock's holder.
 * - "published": the reader may read the named document's head, or failing
 *   that its current publication (`publication.read`), now.
 * - "publication": the reader may read the named document's current
 *   publication (`publication.read`) now; the head is not consulted, so a
 *   head reader who may not read the publication gets nothing. A document
 *   without a current publication (withdrawn, never published) or one that
 *   is gone reaches no one.
 * - "signed-in": the event names no resource (`resourceId` null) and says
 *   only that a tenant-wide value every signed-in person reads changed; the
 *   page's own session check is the rule.
 * - "self": the event names a person (`resourceId` is a subject id) and
 *   reaches only that person: the reader whose id equals it. An event naming
 *   no one reaches no one.
 */
const EVENT_RULES = Object.freeze({
  "document.changed": "head",
  // The holder of the document's draft lock changed (owner decisions
  // 2026-11-13, "Live lock notice" and "Only editors"; lock-services.mjs):
  // only the people who see the holder in GET .../lock, its editors.
  "lock.changed": "write",
  // A thread or entry of the document changed. Narrower than reading the
  // comments: a publication reader sees publication threads too, but gets
  // no notice, even when the head is the published revision.
  "comment.changed": "draft",
  // A design document became a tenant default (design-default-services.mjs;
  // publishing a design commits none).
  "design.changed": "published",
  // A document was published (owner decision 2026-11-12): only the readers
  // of its publication learn of it. `resourceId` is the document.
  "publication.created": "publication",
  // The hosted catalog version advanced (`GET /api/catalog/revision`, which
  // every signed-in person reads).
  "catalog.changed": "signed-in",
  // A new release started (owner decision 2026-11-12): payload-free, no
  // resource, to every signed-in person (release-announcement.mjs).
  "release.available": "signed-in",
  // An inbox entry of the named person was written or marked read: only
  // that person learns of it (`GET /api/v1/me/inbox` is theirs alone).
  "inbox.changed": "self",
});

/** The event types the change stream may deliver: those with a rule. */
export const DELIVERED_EVENT_TYPES = Object.freeze(Object.keys(EVENT_RULES));

/** Per-document facts failures that withhold one event instead of the page. */
const WITHHELD_FAILURES = new Set(["not-found", "policy-unavailable"]);
/** Facts failures that mean the read budget ran out (loader or members cap). */
const BUDGET_FAILURES = new Set(["read-budget-exceeded", "capacity-exceeded"]);

/**
 * Per-actor filtering of the transactional event outbox (DG-73 step 1,
 * "filtered events"). The one filter every consumer delivers through; DG-338
 * mounts it as the change stream `GET /api/v1/events` (event-stream.mjs,
 * routes/events.mjs), which seals its positions before handing them out.
 *
 * Every event is evaluated on its own, at delivery time, with the
 * `event.subscribe` action against current facts, exactly like a read of the
 * resource: a `document.changed` event (content, rename, move, deletion,
 * owner change, ...) reaches only an actor who can read that document's head
 * now. A former owner who lost folder access, a reader of the parent of a
 * restricted child, and anyone else without access never see it; ownership
 * is no bypass. DG-339 adds `lock.changed` (the head rule plus
 * `document.write`: editors only), `comment.changed` (the head rule plus draft
 * access), `design.changed` (the head, or else the current publication),
 * `publication.created` (the current publication only), `catalog.changed`
 * and `release.available` (no resource; any signed-in reader) and
 * `inbox.changed` (only the person it names), see `EVENT_RULES`.
 * Every type shares the event time fence below. Types without a rule
 * (`folder.policy.changed`, `access.revoked`, anything unknown) are withheld
 * (fail closed); the owner decided on 2026-11-12 that the first two stay so.
 * A hidden document and a deleted one look the same (skipped).
 *
 * Event time (DG-339, owner decision 2026-11-12): a reader is shown only
 * events written after their access began. An event's time is its outbox
 * sequence (commit order on the event clock); every change that may widen
 * someone's access records an access mark at the clock value it held
 * (migration 087: tenant-wide for every policy epoch advance and every new
 * publication, per person for a new session and for changed directory group
 * evidence). An event at or below the newest mark that concerns the reader
 * is withheld even when the reader may read the document now: it may
 * predate their access, and the filter keeps no history of who could read
 * what. Withheld this way, it still advances the cursor. The marks are read
 * once per page with an item, after every facts load: a policy mark cannot
 * commit while the page holds the policy state lock, and any other change
 * the facts loads already saw committed with its mark.
 *
 * Failures split by scope. Actor-level ones (authentication, session,
 * the tenant's policy state) fail the whole page closed: nothing is
 * delivered and the cursor does not move. A per-document failure (missing,
 * policy facts unavailable, read budget exceeded for that document) withholds
 * only that event, fail closed, and the page goes on, so one bad document can
 * neither stall every subscriber at its sequence nor reveal itself through a
 * page that fails only for readers it is hidden from.
 */
export function createEventServices({
  store,
  tenantId,
  limits,
  readBudget,
  clock = Date.now,
  factsLoader,
  administratorEvidence,
  roleMaps,
}) {
  // DG-338: the composition's administrator seam and role map cache, as
  // every other service context gets them (inside the Public area the
  // policy needs to know whether the reader is an administrator).
  const c = createServiceContext({
    store,
    tenantId,
    limits,
    readBudget,
    clock,
    factsLoader,
    administratorEvidence,
    ...(roleMaps ? { roleMaps } : {}),
  });
  /**
   * "visible", "withheld", or "budget" when the facts load ran out of read
   * budget (the caller decides whether that is the page's or the document's).
   * `page` is the page's shared state; its read budget shrinks with every
   * successful load.
   */
  async function documentVisible(tx, actor, page, documentId, rule) {
    const loaded = await load(tx, actor, page, "event.subscribe", {
      kind: "document",
      id: documentId,
    });
    if (typeof loaded === "string") return loaded;
    const d = loaded.documents?.[documentId];
    if (!d) return "withheld";
    // DG-339 "publication": only the current publication decides.
    if (rule === "publication")
      return publicationVisible(tx, actor, page, d.publicationId);
    const head = decide(loaded, actor, page, "event.subscribe", {
      kind: "document",
      id: documentId,
      revisionId: d.headRevisionId,
    });
    if (rule === "write")
      return head && editor(loaded, actor, page, documentId, d)
        ? "visible"
        : "withheld";
    if (rule === "draft")
      return head &&
        draftAccess(
          effectiveDocumentAccess({
            facts: loaded,
            actor,
            now: page.now,
            documentId,
          }),
          d,
          actor.id,
        ) !== null
        ? "visible"
        : "withheld";
    if (head || rule !== "published") return head ? "visible" : "withheld";
    // DG-339 "published": failing the head, the document's current
    // publication.
    return publicationVisible(tx, actor, page, d.publicationId);
  }
  /**
   * DG-339 "write": whether `actor` may edit document `d` now, on the facts
   * this event already loaded (lock-services.mjs `requireWriter` and
   * `decideWrite` decide a lock read's editor on its read facts the same
   * way, DG-337): `document.write` on the head and, for a shared catalog
   * asset, `catalog.write`. No further load.
   */
  function editor(facts, actor, page, documentId, d) {
    const resource = {
      kind: "document",
      id: documentId,
      revisionId: d.headRevisionId,
    };
    if (!decide(facts, actor, page, "document.write", resource)) return false;
    return assetKind(d.kind)?.catalog && d.visibility === "shared"
      ? decide(facts, actor, page, "catalog.write", resource)
      : true;
  }
  /**
   * Whether `actor` may read publication `publicationId` now, exactly as
   * reading it (`publication.read`) decides; "withheld" without one.
   */
  async function publicationVisible(tx, actor, page, publicationId) {
    if (typeof publicationId !== "string") return "withheld";
    const resource = { kind: "publication", id: publicationId };
    const published = await load(tx, actor, page, "publication.read", resource);
    if (typeof published === "string") return published;
    return decide(published, actor, page, "publication.read", resource)
      ? "visible"
      : "withheld";
  }
  /** Facts for one decision, or "budget" / "withheld" for a per-event failure. */
  async function load(tx, actor, page, action, resource) {
    try {
      return await c.load(tx, actor, page, action, resource);
    } catch (error) {
      if (error?.name === "StoreError" && BUDGET_FAILURES.has(error.code))
        return "budget";
      if (error?.name === "StoreError" && WITHHELD_FAILURES.has(error.code))
        return "withheld";
      throw error;
    }
  }
  /** Whether `facts` allow `action`; only an authentication refusal throws. */
  function decide(facts, actor, page, action, resource) {
    const decision = evaluatePolicy({
      facts,
      actor,
      now: page.now,
      action,
      resource,
      operation: {},
    });
    if (decision.allowed) return true;
    // Only the actor's own authentication fails the page; any other refusal
    // (including policy-unavailable for this document) withholds the event.
    if (decision.code === "authentication-required") requireDecision(decision);
    return false;
  }
  return Object.freeze({
    /**
     * One page of the outbox after sequence `after` (a decimal string),
     * filtered for `actor`: `{items: Event[], nextAfter}`. `nextAfter` is the
     * last scanned sequence (hidden events included, so a caller resumes
     * after them); a transport must seal it before handing it out, because
     * gaps between visible IDs would otherwise count hidden events. A page
     * whose shared read budget runs out ends early, with `nextAfter` before
     * the event it could not evaluate.
     *
     * With `positions: true` the page also carries `positions`, the outbox
     * sequence of each delivered item in order (the change stream seals
     * each into that event's resume ID).
     */
    async listVisible({ actor, after = "0", limit = 50, positions = false }) {
      if (
        typeof after !== "string" ||
        !/^\d{1,19}$/.test(after) ||
        // The outbox sequence is a PostgreSQL bigint.
        BigInt(after) > 9223372036854775807n ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > EVENT_PAGE_LIMIT ||
        typeof positions !== "boolean"
      )
        throw new StoreError("invalid-input");
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        // The tenant's policy state is actor-level: if it is unreadable every
        // event would fail alike, so the page fails instead of skipping all.
        if (!/^(0|[1-9][0-9]*)$/.test(String(tx.policyEpoch)))
          throw new StoreError("policy-unavailable");
        // One read budget for the whole page (it runs inside one read
        // transaction that holds the policy state lock), not one per event.
        const shared = { now: state.now, readBudget: { ...state.readBudget } },
          page = await tx.outbox.list({ after, limit }),
          items = [],
          sequences = [];
        let scanned = after,
          loads = 0;
        for (const event of page) {
          const rule = Object.hasOwn(EVENT_RULES, event.type)
            ? EVENT_RULES[event.type]
            : null;
          if (rule === "signed-in" && event.resourceId === null) {
            // The page's session check above is this rule.
            scanned = String(event.sequence);
          } else if (
            rule === "self" &&
            typeof event.resourceId === "string" &&
            typeof actor?.id === "string" &&
            event.resourceId === actor.id
          ) {
            // The reader is the person the event names; the page's session
            // check above authenticated them. No facts load.
            scanned = String(event.sequence);
          } else if (
            (rule === "head" ||
              rule === "write" ||
              rule === "draft" ||
              rule === "published" ||
              rule === "publication") &&
            typeof event.resourceId === "string"
          ) {
            const verdict = await documentVisible(
              tx,
              actor,
              shared,
              event.resourceId,
              rule,
            );
            // Out of budget on the page's first load means the document
            // alone exceeds a full budget: withhold it for good. Later, it
            // means the page budget is spent: stop before this event so the
            // next page evaluates it with a fresh budget. Either way a page
            // costs at most two budgets and the cursor always advances.
            if (verdict === "budget" && loads > 0) break;
            loads++;
            scanned = String(event.sequence);
            if (verdict !== "visible") continue;
          } else {
            scanned = String(event.sequence);
            continue;
          }
          const dto = {
            id: event.id,
            type: event.type,
            resourceId: event.resourceId,
            occurredAt: event.occurredAt,
            requestId: event.requestId,
          };
          validateManagedModel("Event", dto);
          items.push(dto);
          sequences.push(String(event.sequence));
        }
        // DG-339: drop what may predate the reader's access (see above).
        // Only after every facts load of the page, so no mark a load relied
        // on is missed.
        if (items.length) {
          const fence = await tx.outbox.accessFence({
            from: sequences[0],
            subjectId: actor.id,
          });
          if (fence !== null) {
            // Sequences ascend: everything up to the first later one goes.
            const first = sequences.findIndex(
              (sequence) => BigInt(sequence) > BigInt(fence),
            );
            const dropped = first === -1 ? sequences.length : first;
            items.splice(0, dropped);
            sequences.splice(0, dropped);
          }
        }
        return {
          items,
          nextAfter: scanned,
          ...(positions ? { positions: sequences } : {}),
        };
      });
    },
    /**
     * DG-338: the outbox head (the last sequence handed out, a decimal
     * string) after rechecking `actor`'s session, in one read transaction.
     * Actor-level failures throw as in `listVisible`. A new change stream
     * starts here, so it never replays history it was not asked for.
     */
    async head({ actor }) {
      return store.read(async (tx) => {
        await c.authenticate(tx, actor);
        if (!/^(0|[1-9][0-9]*)$/.test(String(tx.policyEpoch)))
          throw new StoreError("policy-unavailable");
        return tx.outbox.head();
      });
    },
    /**
     * DG-338: the outbox head for the process's outbox tail, which only
     * learns that something was written. It names no event, type or
     * resource and authorizes nothing; every delivery still goes through
     * `listVisible` for its reader.
     */
    async tail() {
      return store.read((tx) => tx.outbox.head());
    },
  });
}
