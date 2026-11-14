import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { createServiceContext, commandAudit } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { commentAccess } from "./comment-policy.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { storedFolderRole } from "./policy.mjs";
import { registerRevisionHook } from "./revision-hooks.mjs";
import { historySchema } from "./repositories/common.mjs";

/**
 * DG-204 draft lock and presence (schema 43, migration 043).
 *
 * One person at a time edits a document's draft. Their editor acquires the
 * lock and heartbeats it every `heartbeatSeconds`; each heartbeat moves
 * `expires_at` to now plus `expirySeconds`. A lock past `expires_at` is free:
 * anyone who may write acquires it, and a save by anyone is allowed. Every
 * time is the database clock (`now()`), so app replicas agree and the
 * revision hook needs no service clock.
 *
 * The lock covers new revisions only: a save, a restore, an MCP write, an
 * approval or folder publication that appends a revision to the document
 * (`refuseLockedRevision`). Rename, move, trash and the document's Media
 * (image assets and uploads) are not locked.
 *
 * - Reading the lock (`get`) is open to anyone who may read the asset (the
 *   comment read rule: draft access, or the current publication) and
 *   records their presence; viewers are the people seen in the last
 *   `presenceSeconds`. A session in read-only grace still reads it, without
 *   presence. Only an editor (owner decision 2026-10-25 "Editors only": a
 *   caller who passes the save's write check) sees the holder, the pending
 *   request and the viewers; anyone else gets the same shape with no
 *   holder, no request and no viewers, and is still recorded as a viewer.
 * - `acquire`, `release`, `requestTakeover`, `answer` and `takeover` need
 *   write access as a save does (`document.write`, plus `catalog.write` for
 *   a shared catalog asset); a reader who may not write gets `forbidden`, a
 *   non-reader `not-found` (existence never leaks).
 * - `acquire` is one upsert: it inserts, renews the caller's own live lock,
 *   or replaces an expired one, and refuses (`locked`, naming the holder)
 *   while another person's lock is live. Two simultaneous acquirers: the
 *   primary key serializes them and exactly one wins.
 * - `release` deletes only the caller's own row; a free lock is already
 *   released; another person's live lock is `locked`.
 * - `requestTakeover` records a pending request on another person's live
 *   lock (the latest request wins); the holder's next heartbeat returns it.
 *   Only the holder and the requester see it.
 * - `answer` is the holder's reply: `handOver: true` moves the lock to the
 *   requester in one statement, `false` keeps it and clears the request. A
 *   hand-over first rechecks, from what Atlas stores, that the requester
 *   may still edit, and refuses only on proof that they may not: a
 *   suspended or ineligible person; for a private document anyone but its
 *   author; for a shared one, no user, everyone-signed-in or group grant of
 *   contributor or owner on the folder chain (any such group grant counts,
 *   since Atlas does not store who is in a group), or in the Public area
 *   neither a co-owner grant nor administrator rights (an Atlas
 *   administrator grant; anyone may be one while an administrator group is
 *   configured). Refused: `conflict`, and the lock stays with the holder,
 *   the request pending. A requester let through who in fact lost access
 *   saves nothing (every save is authorized on its own) and, failing their
 *   own write check on every heartbeat, loses the lock within one lease.
 * - `takeover` claims a free or expired lock, or confirms a lock already
 *   handed over to the caller; it is `locked` while another person's lock
 *   is live.
 *
 * Change notice (owner decision 2026-11-13, "Live lock notice"): every
 * change of the lock's holder enqueues one `lock.changed` event naming the
 * document, in the same transaction (`changedHolder`): an acquire or
 * takeover of a free or expired lock, a release that deleted the caller's
 * row, and a hand-over. A heartbeat renewing the caller's own live lock,
 * the confirmation of a lock already handed over, a takeover request and a
 * kept lock write none. A lock that simply expires writes none either: the
 * viewer's page finds it free on its 60 s fallback read. The event reaches
 * editors who may read and write the document now (event-services.mjs),
 * matching the holder visibility of `get`.
 *
 * Audit rows: `document.lock.takeover` (an expired lock of someone else
 * claimed, by `acquire` or `takeover` alike) and `document.lock.handover`
 * (the holder handed over). The heartbeat, a claim of a free or the
 * caller's own lock, release, request and presence write none.
 *
 * Below schema 43 there is no lock table: every method is
 * `store-unavailable` (503) and the revision hook allows every save.
 */
export const LOCK_TIMING = Object.freeze({
  heartbeatSeconds: 20,
  expirySeconds: 120,
  presenceSeconds: 60,
});
export const LOCK_AUDIT_ACTIONS = Object.freeze({
  takeover: "document.lock.takeover",
  handover: "document.lock.handover",
});
const MAX_VIEWERS = 50;
const NAME_CHARS = 200;

/**
 * Whether this database has the lock tables (schema 43). DG-337: answered by
 * the transaction's one presence probe (`historySchema`, which other
 * repositories of the same transaction share and which a store keeps once
 * every probed table exists), not by a probe of its own.
 */
export async function lockSchema(tx) {
  return (await historySchema(tx)).editingLocks === true;
}

/** A display name as user data: control and format characters gone, bounded. */
export function holderName(value) {
  if (typeof value !== "string") return null;
  const name = [...value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")]
    .slice(0, NAME_CHARS)
    .join("")
    .trim();
  return name.length ? name : null;
}

/** The store error a write refused by a live lock carries; `holderName` names the holder. */
export function lockedError(name) {
  const error = new StoreError("locked");
  error.holderName = holderName(name);
  return error;
}

const LIVE_HOLDER =
  "SELECT s.display_name FROM public.editing_locks l JOIN public.subjects s ON s.id = l.holder_id WHERE l.document_id = $1 AND l.expires_at > now() AND l.holder_id <> $2";

/**
 * The `beforeRevision` hook: a revision by anyone but the live holder is
 * refused with `locked`. It runs inside the save transaction after the
 * save's own authorization, so only a writer ever learns the holder.
 */
export async function refuseLockedRevision(tx, event) {
  if (!(await lockSchema(tx))) return;
  const { rows } = await tx.query(LIVE_HOLDER, [
    event.documentId,
    event.actorId,
  ]);
  if (rows.length) throw lockedError(rows[0].display_name);
}
registerRevisionHook({
  name: "editing.lock",
  beforeRevision: refuseLockedRevision,
});

function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
function exactInput(input, required, optional = []) {
  if (!plain(input)) throw new StoreError("invalid-input");
  for (const key of Object.keys(input))
    if (!required.includes(key) && !optional.includes(key))
      throw new StoreError("invalid-input");
  for (const key of required)
    if (!Object.hasOwn(input, key)) throw new StoreError("invalid-input");
}
const iso = (value) =>
  value === null || value === undefined ? null : new Date(value).toISOString();

const EDIT_ROLES = Object.freeze(["contributor", "folder-owner"]);
const LOCK_COLUMNS =
  "holder_id, acquired_at, heartbeat_at, expires_at, takeover_requested_by, takeover_requested_at";
// One statement: insert, renew the caller's live lock (keeping when it was
// acquired and any pending request), or replace an expired lock. Another
// person's live lock matches no row: nothing is written and nothing returned.
const ACQUIRE = `INSERT INTO public.editing_locks(document_id, holder_id, acquired_at, heartbeat_at, expires_at)
  VALUES ($1, $2, now(), now(), now() + make_interval(secs => $3))
  ON CONFLICT (document_id) DO UPDATE SET
    acquired_at = CASE WHEN editing_locks.holder_id = EXCLUDED.holder_id AND editing_locks.expires_at > now() THEN editing_locks.acquired_at ELSE EXCLUDED.acquired_at END,
    takeover_requested_by = CASE WHEN editing_locks.holder_id = EXCLUDED.holder_id AND editing_locks.expires_at > now() THEN editing_locks.takeover_requested_by ELSE NULL END,
    takeover_requested_at = CASE WHEN editing_locks.holder_id = EXCLUDED.holder_id AND editing_locks.expires_at > now() THEN editing_locks.takeover_requested_at ELSE NULL END,
    holder_id = EXCLUDED.holder_id,
    heartbeat_at = EXCLUDED.heartbeat_at,
    expires_at = EXCLUDED.expires_at
  WHERE editing_locks.holder_id = EXCLUDED.holder_id OR editing_locks.expires_at <= now()
  RETURNING holder_id`;
const PRESENCE = `INSERT INTO public.asset_presence(document_id, subject_id, seen_at)
  VALUES ($1, $2, now())
  ON CONFLICT (document_id, subject_id) DO UPDATE SET seen_at = EXCLUDED.seen_at`;
// DG-337: what an editor sees of the lock, in one statement: the lock row
// (`l`), the live viewers (`s`, newest first, at most MAX_VIEWERS) and the
// people they name (the live holder and requester and every viewer), as
// typed rows tagged by `part`. A UNION takes its column names from its
// first branch, so a person's ID arrives as `subject_id`, as a viewer's
// does. With `record`, the caller's presence is
// written in the same statement (`ins`, the PRESENCE upsert): the viewers
// are then everyone else's rows plus the one just written, which is what
// a separate PRESENCE followed by the viewer read returns (one `now()` per
// transaction). A transaction that may not write never sends that form.
const viewSql = (record) => {
  const nulls = (n) => Array(n).fill("NULL").join(", ");
  const viewers = record
    ? `SELECT subject_id, seen_at FROM public.asset_presence WHERE document_id = $1::uuid AND subject_id <> $4::uuid UNION ALL SELECT subject_id, seen_at FROM ins`
    : `SELECT subject_id, seen_at FROM public.asset_presence WHERE document_id = $1::uuid`;
  return `WITH ${
    record
      ? `ins AS (INSERT INTO public.asset_presence(document_id, subject_id, seen_at)
  VALUES ($1::uuid, $4::uuid, now())
  ON CONFLICT (document_id, subject_id) DO UPDATE SET seen_at = EXCLUDED.seen_at
  RETURNING subject_id, seen_at), `
      : ""
  }l AS (SELECT ${LOCK_COLUMNS}, expires_at > now() AS live FROM public.editing_locks WHERE document_id = $1::uuid),
  s AS (SELECT subject_id, seen_at FROM (${viewers}) a WHERE seen_at > now() - make_interval(secs => $2) ORDER BY seen_at DESC, subject_id LIMIT $3)
SELECT 'lock' AS part, NULL::bigint AS position, l.holder_id, l.acquired_at, l.heartbeat_at, l.expires_at, l.takeover_requested_by, l.takeover_requested_at, l.live, NULL::uuid AS subject_id, NULL::timestamptz AS seen_at, NULL::text AS display_name, NULL::smallint AS marker_color FROM l
UNION ALL SELECT 'seen', row_number() OVER (ORDER BY s.seen_at DESC, s.subject_id), ${nulls(7)}, s.subject_id, s.seen_at, NULL, NULL FROM s
UNION ALL SELECT 'person', NULL, ${nulls(7)}, p.id, NULL, p.display_name, p.marker_color FROM public.subjects p WHERE p.id IN (SELECT holder_id FROM l WHERE live UNION SELECT takeover_requested_by FROM l WHERE live UNION SELECT subject_id FROM s)`;
};
const VIEW = viewSql(false),
  VIEW_SEEN = viewSql(true);

export function createLockServices(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    notifier = config.notifier ?? null;

  /**
   * Authenticated, schema 43, and the caller may read (and for `write`,
   * write) the document. Returns the session `state` and, for `write`, the
   * write facts (`writer`: `{ f, d }`, see `requireWriter`), else null.
   */
  async function enter(tx, actor, documentId, { write }) {
    const state = await c.authenticate(tx, actor);
    if (!(await lockSchema(tx))) throw new StoreError("store-unavailable");
    const access = await commentAccess(sources, tx, actor, state, documentId);
    const writer = write
      ? await requireWriter(tx, actor, state, documentId, access)
      : null;
    return { state, writer, access };
  }
  /**
   * Whether the caller passes the save's write check: who sees the lock.
   * `access` is the caller's `commentAccess` of this request (DG-337: its
   * draft facts decide the write too, so a lock read loads them once).
   */
  async function editor(tx, actor, state, documentId, access = null) {
    try {
      await requireWriter(tx, actor, state, documentId, access);
      return true;
    } catch (error) {
      if (error instanceof StoreError && error.code === "forbidden")
        return false;
      throw error;
    }
  }
  async function requireWriter(tx, actor, state, documentId, access = null) {
    try {
      // DG-337: the draft facts the caller's read access loaded in this
      // transaction are the facts a `document.write` load reads (the loader
      // reads the same rows for both actions), so the write is decided on
      // them, as `sources.load` decides it, instead of loading them again.
      const f = access?.draft
        ? decideWrite(access.facts, actor, state, documentId)
        : await sources.load(tx, actor, state, "document.write", {
            kind: "document",
            id: documentId,
          });
      const d = f.documents[documentId];
      if (assetKind(d.kind)?.catalog && d.visibility === "shared")
        c.decide(f, actor, state.now, "catalog.write", {
          kind: "document",
          id: documentId,
          revisionId: d.headRevisionId,
        });
      return { f, d };
    } catch (error) {
      // The caller reads the document (checked first): a refused write is
      // forbidden, not a missing document.
      if (error instanceof StoreError && error.code === "not-found")
        throw new StoreError("forbidden");
      throw error;
    }
  }
  function decideWrite(f, actor, state, documentId) {
    const d = f.documents[documentId];
    if (!d) throw new StoreError("not-found");
    c.decide(f, actor, state.now, "document.write", {
      kind: "document",
      id: documentId,
      revisionId: d.headRevisionId,
    });
    return f;
  }
  async function current(tx, documentId) {
    const { rows } = await tx.query(
      `SELECT ${LOCK_COLUMNS}, expires_at > now() AS live FROM public.editing_locks WHERE document_id = $1`,
      [documentId],
    );
    return rows[0] ?? null;
  }
  function people(found) {
    return new Map(
      found.map((p) => [
        p.subject_id,
        {
          id: p.subject_id,
          displayName: holderName(p.display_name) ?? "",
          markerColor: p.marker_color ?? null,
        },
      ]),
    );
  }
  /**
   * The `DocumentLock` the caller sees; a caller who may not edit
   * (`canEdit` false) sees no holder, request or viewers.
   */
  async function view(tx, actor, documentId, canEdit, { record = false } = {}) {
    if (!canEdit) {
      if (record) await seen(tx, actor, documentId);
      return {
        documentId,
        holder: null,
        mine: false,
        acquiredAt: null,
        heartbeatAt: null,
        expiresAt: null,
        takeoverRequest: null,
        viewers: [],
        heartbeatSeconds: LOCK_TIMING.heartbeatSeconds,
        expirySeconds: LOCK_TIMING.expirySeconds,
      };
    }
    // DG-337: one statement (VIEW) instead of the lock, viewer and people
    // reads, and with `record` the caller's presence too.
    if (record) tx.write();
    const { rows } = await tx.query(
      record ? VIEW_SEEN : VIEW,
      record
        ? [documentId, LOCK_TIMING.presenceSeconds, MAX_VIEWERS, actor.id]
        : [documentId, LOCK_TIMING.presenceSeconds, MAX_VIEWERS],
    );
    const lockRows = rows.filter((r) => r.part === "lock");
    if (lockRows.length > 1) throw new StoreError("store-unavailable");
    const row = lockRows[0] ?? null;
    const live = row?.live === true ? row : null;
    const seenRows = rows
      .filter((r) => r.part === "seen")
      .sort((a, b) => Number(a.position) - Number(b.position));
    const request =
      live?.takeover_requested_by &&
      (live.holder_id === actor.id || live.takeover_requested_by === actor.id)
        ? live
        : null;
    const ids = [
      ...(live ? [live.holder_id] : []),
      ...(request ? [request.takeover_requested_by] : []),
      ...seenRows.map((v) => v.subject_id),
    ];
    const who = people(
      rows.filter((r) => r.part === "person" && ids.includes(r.subject_id)),
    );
    const person = (id) =>
      who.get(id) ?? { id, displayName: "", markerColor: null };
    return {
      documentId,
      holder: live ? person(live.holder_id) : null,
      mine: live?.holder_id === actor.id,
      acquiredAt: iso(live?.acquired_at),
      heartbeatAt: iso(live?.heartbeat_at),
      expiresAt: iso(live?.expires_at),
      takeoverRequest: request
        ? {
            requestedBy: person(request.takeover_requested_by),
            requestedAt: iso(request.takeover_requested_at),
          }
        : null,
      viewers: seenRows.map((v) => ({
        ...person(v.subject_id),
        seenAt: iso(v.seen_at),
      })),
      heartbeatSeconds: LOCK_TIMING.heartbeatSeconds,
      expirySeconds: LOCK_TIMING.expirySeconds,
    };
  }
  const seen = (tx, actor, documentId) =>
    tx.query(PRESENCE, [documentId, actor.id]);
  async function refuseLive(tx, documentId, actor) {
    const { rows } = await tx.query(LIVE_HOLDER, [documentId, actor.id]);
    if (rows.length) throw lockedError(rows[0].display_name);
  }
  /**
   * A lock change that lets a person save serializes with saves: a save
   * holds the document row FOR UPDATE from before its lock check
   * (`refuseLockedRevision`) to its commit, and this waits for it (FOR
   * SHARE, so acquirers do not wait on each other). Without it, an acquire
   * could commit between another person's passed check and that save's
   * commit. A save that starts while this is held waits, and its check then
   * reads the committed lock (READ COMMITTED: a new snapshot per statement).
   */
  const serializeWithSaves = (tx, documentId) =>
    tx.documents.lockShared(documentId);
  /** One `lock.changed` notice for the document, committed with the change. */
  const changedHolder = (tx, documentId, requestId) =>
    tx.outbox.enqueue({
      type: "lock.changed",
      resourceId: documentId,
      requestId,
    });
  /**
   * Acquire (see ACQUIRE). Claiming another person's expired lock is
   * audited as `document.lock.takeover` with the displaced holder; the
   * row read here is the one the upsert replaces (the document row is held,
   * and a live lock of anyone else makes the upsert match nothing).
   */
  async function claim(tx, actor, documentId, audit) {
    await serializeWithSaves(tx, documentId);
    const before = await current(tx, documentId);
    const { rows } = await tx.query(ACQUIRE, [
      documentId,
      actor.id,
      LOCK_TIMING.expirySeconds,
    ]);
    if (!rows.length) {
      await refuseLive(tx, documentId, actor);
      // The live lock ended between the upsert and the read: retry later.
      throw new StoreError("conflict");
    }
    if (before && before.holder_id !== actor.id)
      await tx.audit.append({
        ...audit,
        resourceId: documentId,
        details: { previousHolderId: before.holder_id },
      });
    // A renewal of the caller's own live lock (the heartbeat) changes no
    // holder that anyone else can see: no notice.
    if (!before || before.live !== true || before.holder_id !== actor.id)
      changedHolder(tx, documentId, audit.requestId);
  }
  /**
   * Whether `personId` may still edit the document, from stored state (see
   * the module comment): `f` and `d` are the holder's write facts. False
   * only on proof of lost access; where stored state cannot tell (a group
   * grant, whose members Atlas does not store; an administrator group in
   * the Public area), the person may still edit.
   */
  async function requesterMayEdit(tx, actor, state, { f, d }, personId) {
    // Suspended, no longer eligible, or not of this tenant.
    const [person] = await tx.comments.subjects(c.settings.tenantId, [
      personId,
    ]);
    if (!person) return false;
    if (d.visibility === "private") return person.id === d.authorId;
    const stored = storedFolderRole({
      actor,
      facts: f,
      now: state.now,
      folderId: d.folderId,
      objectId: person.objectId,
    });
    if (!stored.allowed) return false;
    if (EDIT_ROLES.includes(stored.role)) return true;
    // The Public area: an administrator owns all of it.
    if (stored.publicArea)
      return (
        c.administratorGroupConfigured !== false ||
        (await tx.subjects.get(person.id)).atlasAdministrator === true
      );
    return EDIT_ROLES.includes(stored.groupRole);
  }
  return Object.freeze({
    /**
     * The lock, its pending request (holder and requester only) and the
     * viewers; records presence. A session in directory-outage grace may
     * not write, so it reads the lock in a read transaction and is not
     * recorded as a viewer.
     */
    async get(input) {
      exactInput(input, ["actor", "documentId"]);
      const { actor } = input,
        documentId = requireUuid(input.documentId);
      try {
        return await c.store.transaction(async (tx) => {
          const { state, access } = await enter(tx, actor, documentId, {
            write: false,
          });
          return view(
            tx,
            actor,
            documentId,
            await editor(tx, actor, state, documentId, access),
            { record: true },
          );
        });
      } catch (error) {
        if (error?.code !== "session-read-only") throw error;
        return c.store.read(async (tx) => {
          const { state, access } = await enter(tx, actor, documentId, {
            write: false,
          });
          return view(
            tx,
            actor,
            documentId,
            await editor(tx, actor, state, documentId, access),
          );
        });
      }
    },
    /**
     * Acquire, or heartbeat the caller's own lock. Another person's expired
     * lock is claimed as `takeover` claims it, and audited the same way.
     */
    async acquire(input) {
      exactInput(input, ["actor", "documentId", "requestId"]);
      const { actor } = input,
        documentId = requireUuid(input.documentId);
      const audit = commandAudit(
        actor,
        LOCK_AUDIT_ACTIONS.takeover,
        input.requestId,
      );
      return c.store.transaction(async (tx) => {
        await enter(tx, actor, documentId, { write: true });
        await claim(tx, actor, documentId, audit);
        return view(tx, actor, documentId, true, { record: true });
      });
    },
    /** Release the caller's own lock; nothing to release is success. */
    async release(input) {
      exactInput(input, ["actor", "documentId"], ["requestId"]);
      const { actor } = input,
        documentId = requireUuid(input.documentId);
      // The route passes the request's id; an internal caller gets one.
      const { requestId } = commandAudit(
        actor,
        "document.lock.release",
        input.requestId ?? `lock-${randomUUID()}`,
      );
      return c.store.transaction(async (tx) => {
        await enter(tx, actor, documentId, { write: true });
        const { rows } = await tx.query(
          "DELETE FROM public.editing_locks WHERE document_id = $1 AND holder_id = $2 RETURNING document_id",
          [documentId, actor.id],
        );
        if (!rows.length) await refuseLive(tx, documentId, actor);
        else changedHolder(tx, documentId, requestId);
        return null;
      });
    },
    /** Ask the live holder to hand over. Free or own lock: `conflict`. */
    async requestTakeover(input) {
      exactInput(input, ["actor", "documentId"]);
      const { actor } = input,
        documentId = requireUuid(input.documentId);
      let holder = null;
      const result = await c.store.transaction(async (tx) => {
        holder = null;
        await enter(tx, actor, documentId, { write: true });
        const { rows } = await tx.query(
          "UPDATE public.editing_locks SET takeover_requested_by = $2, takeover_requested_at = now() WHERE document_id = $1 AND expires_at > now() AND holder_id <> $2 RETURNING holder_id",
          [documentId, actor.id],
        );
        if (!rows.length) throw new StoreError("conflict");
        holder = rows[0].holder_id;
        return view(tx, actor, documentId, true, { record: true });
      });
      // DG-210: the holder hears about it in the inbox, after the commit.
      if (holder && notifier)
        await notifier.deliver({
          event: "lock-takeover-request",
          actorId: actor.id,
          documentId,
          recipientIds: [holder],
        });
      return result;
    },
    /**
     * The holder's answer to the pending request of `requestedBy`:
     * `handOver: true` moves the lock to them, `false` keeps it. Not the
     * live holder, no such pending request, or (hand-over only) a requester
     * who may no longer edit: `conflict`, and nothing changes.
     */
    async answer(input) {
      exactInput(input, [
        "actor",
        "documentId",
        "requestedBy",
        "handOver",
        "requestId",
      ]);
      const { actor, handOver } = input,
        documentId = requireUuid(input.documentId),
        requestedBy = requireUuid(input.requestedBy);
      if (typeof handOver !== "boolean") throw new StoreError("invalid-input");
      const audit = commandAudit(
        actor,
        LOCK_AUDIT_ACTIONS.handover,
        input.requestId,
      );
      return c.store.transaction(async (tx) => {
        const { state, writer } = await enter(tx, actor, documentId, {
          write: true,
        });
        if (handOver) {
          await serializeWithSaves(tx, documentId);
          if (!(await requesterMayEdit(tx, actor, state, writer, requestedBy)))
            throw new StoreError("conflict");
        }
        const { rows } = await tx.query(
          handOver
            ? "UPDATE public.editing_locks SET holder_id = $3, acquired_at = now(), heartbeat_at = now(), expires_at = now() + make_interval(secs => $4), takeover_requested_by = NULL, takeover_requested_at = NULL WHERE document_id = $1 AND holder_id = $2 AND expires_at > now() AND takeover_requested_by = $3 RETURNING document_id"
            : "UPDATE public.editing_locks SET takeover_requested_by = NULL, takeover_requested_at = NULL WHERE document_id = $1 AND holder_id = $2 AND expires_at > now() AND takeover_requested_by = $3 RETURNING document_id",
          [
            documentId,
            actor.id,
            requestedBy,
            ...(handOver ? [LOCK_TIMING.expirySeconds] : []),
          ],
        );
        if (!rows.length) throw new StoreError("conflict");
        if (handOver) {
          await tx.audit.append({
            ...audit,
            resourceId: documentId,
            details: { toSubjectId: requestedBy },
          });
          changedHolder(tx, documentId, audit.requestId);
        }
        return view(tx, actor, documentId, true);
      });
    },
    /**
     * Take over a free or expired lock, or confirm one handed over to the
     * caller. Another person's live lock: `locked`.
     */
    async takeover(input) {
      exactInput(input, ["actor", "documentId", "requestId"]);
      const { actor } = input,
        documentId = requireUuid(input.documentId);
      const audit = commandAudit(
        actor,
        LOCK_AUDIT_ACTIONS.takeover,
        input.requestId,
      );
      return c.store.transaction(async (tx) => {
        await enter(tx, actor, documentId, { write: true });
        await claim(tx, actor, documentId, audit);
        return view(tx, actor, documentId, true, { record: true });
      });
    },
  });
}
