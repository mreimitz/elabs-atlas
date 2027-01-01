import {
  recheckInvitation,
  recheckSession,
  rememberedValidSession,
  resolveCredential,
  sessionAccess,
  takeCheckedSession,
} from "./identity.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { rememberSubjectRow } from "./repositories/identity.mjs";
import { StoreError, isRefusal } from "./store-errors.mjs";
import {
  createFactsLoader,
  normalizeFactsConfig,
  createAdministratorAuthority,
  bindAdministratorEvidence,
  touchesPublicArea,
  transactionFolderMembers,
} from "./facts.mjs";
import { designDraftDecision, evaluatePolicy } from "./policy.mjs";
import { ownedRefusal } from "./owned-charts.mjs";
import { proposalOpenRefusal } from "./archived-drafts.mjs";
import { actorDigest, createRoleMapCache } from "./role-map-cache.mjs";
import { canWrite, writeGeneration } from "./repositories/read-models.mjs";
// DG-337: the Public-area administrator evidence of one transaction, by
// actor and time, while the transaction has not written since it was read.
const administratorReads = new WeakMap();
// DG-337: one tree and role map cache per store (so per process), whatever
// number of service contexts a composition builds over it. A composition
// passes its own (`roleMaps`) to every service; this is the fallback.
const storeRoleMaps = new WeakMap();
/**
 * DG-337: the key a request's administrator evidence memo answers under:
 * every piece of the actor's evidence (session, identity version, groups,
 * times, as the role maps are keyed) and the decision time, so a request
 * never reuses one answer for other evidence.
 */
export const administratorMemoKey = (actor, now) =>
  JSON.stringify([actorDigest(actor), now]);
/** The tree and role map cache every context over `store` shares. */
export function roleMapsFor(store) {
  if (!store || (typeof store !== "object" && typeof store !== "function"))
    return createRoleMapCache();
  let cache = storeRoleMaps.get(store);
  if (!cache) storeRoleMaps.set(store, (cache = createRoleMapCache()));
  return cache;
}
import {
  validateManagedModel,
  ProjectionValidationError,
} from "./projections.mjs";

/**
 * Whether the operation running in `tx` can change state. Every store write
 * requires a write transaction (`tx.write()` refuses inside `store.read`), so
 * the transaction mode is the single place a new write service cannot forget.
 * `effect: "mutation"` marks effects that are not store writes (a download).
 * A transaction whose mode cannot be determined counts as mutating.
 */
export function operationMutates(tx, effect) {
  if (effect === "mutation") return true;
  if (effect !== undefined) throw new StoreError("invalid-input");
  if (typeof tx?.write !== "function") return true;
  return canWrite(tx);
}
/**
 * G-REVOCATION: during directory-outage grace the session is read-only. The
 * refusal is the sanitized 503 `session-read-only` (published under that code,
 * distinct from an identity outage's `service-unavailable`) and happens before
 * the service touches anything else. The error carries only its code.
 */
export function requireSessionAccess(tx, actor, now, effect) {
  if (operationMutates(tx, effect) && sessionAccess(actor, now) !== "full")
    throw new IdentityError("session-read-only");
}
/** The `credential` of an actor authenticated with a personal API key. */
export const API_KEY_CREDENTIAL = "api-key";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION = /^[1-9][0-9]{0,18}$/;
/** The in-memory part of recheckApiKey: the actor's shape and its time. */
function requireApiKeyActor(actor, now) {
  if (
    !actor ||
    actor.credential !== API_KEY_CREDENTIAL ||
    !Number.isFinite(now) ||
    actor.eligible !== true ||
    actor.complete !== true ||
    !Number.isFinite(actor.verifiedAt) ||
    actor.verifiedAt > now ||
    !Number.isFinite(actor.expiresAt) ||
    actor.expiresAt <= now ||
    typeof actor.sessionId !== "string" ||
    !UUID.test(actor.sessionId) ||
    typeof actor.sessionVersion !== "string" ||
    !VERSION.test(actor.sessionVersion) ||
    typeof actor.identityVersion !== "string" ||
    !Number.isFinite(actor.writableUntil) ||
    actor.writableUntil > actor.expiresAt
  )
    throw new IdentityError("authentication-required");
}
/**
 * How long one hosted MCP call's credential check is reused by the call's
 * later read transactions: past the 11-second call budget and the 15-second
 * socket timeout, so only work kept after a `timed-out` answer checks again.
 */
export const CALL_CHECK_REUSE_MS = 15000;
// Call-scoped API-key actors (callScopedActor) and the last successful
// credential check of each: null until the first one.
const callChecks = new WeakMap();
/**
 * A fresh copy of an API-key actor for one hosted MCP call (one request,
 * mcp/connect.mjs). Its first transaction rechecks the key as always
 * (recheckApiKey: row, version, expiry, suspension, recorded loss, evidence,
 * invitation); the call's later READ transactions reuse that check for at
 * most CALL_CHECK_REUSE_MS and never past the key's or the evidence's
 * expiry, so a call no longer re-reads the same key and person rows in each
 * of its transactions (production 2026-11-03: heavy tools timed out at the
 * 11-second budget). Every write transaction still rechecks in full and binds
 * the key for audit, so no write of a revoked key, a suspended person or a
 * signed-out person commits; a revocation that commits while a call runs
 * ends that call's reads at its next request. The copy belongs to one call
 * only: a new request authenticates and gets a new copy. Any other actor is
 * returned unchanged.
 */
export function callScopedActor(actor) {
  if (actor?.credential !== API_KEY_CREDENTIAL) return actor;
  const scoped = { ...actor };
  callChecks.set(scoped, null);
  return scoped;
}
/**
 * The call's earlier check, when this read transaction may reuse it; null
 * means check in full. The read-only grace gate still runs on every reuse.
 */
function reusableCallCheck(tx, actor, settings, now, effect) {
  if (!callChecks.has(actor) || operationMutates(tx, effect)) return null;
  const check = callChecks.get(actor);
  if (
    check === null ||
    check.tenantId !== settings.tenantId ||
    !(now >= check.at) ||
    !(now - check.at < CALL_CHECK_REUSE_MS) ||
    !(now < check.ends)
  )
    return null;
  requireApiKeyActor(actor, now);
  return check;
}
// DG-332: the key row the API-key authentication just read in a read
// transaction (api-keys.mjs, rememberAuthenticatedKey), by transaction.
const authenticatedKeys = new WeakMap();
/**
 * Lets the first credential recheck of `tx` (a read transaction) take the
 * key row the API-key authentication read in that same transaction instead
 * of reading it again (`apiKeys.getValid`), so an MCP call reads its key row
 * once. The row must still pass everything getValid's query asks (same id
 * and version, unrevoked, unexpired at the recheck's time) and then every
 * check recheckApiKey makes of a row; the person is still read as before.
 * A write transaction, or a recheck with a mutation effect, always reads the
 * key. Returns `forget`, which the authentication calls when its admission
 * ended, so the row is never used later in the transaction.
 */
export function rememberAuthenticatedKey(tx, row) {
  if (!tx || typeof tx !== "object" || !row || typeof row !== "object")
    return () => {};
  authenticatedKeys.set(tx, row);
  return () => {
    if (authenticatedKeys.get(tx) === row) authenticatedKeys.delete(tx);
  };
}
/**
 * The getValid answer for `args` from a remembered key row, or null.
 * Exported for the test that holds it to getValid's own answer, the stored
 * groups included (DG-458: a render grant admits a key only when the groups
 * its row holds hash to the grant's sealed digest).
 */
export function rememberedValidKey(row, args) {
  if (
    !args ||
    row.id !== args.id ||
    String(row.version) !== args.version ||
    row.revokedAt !== null ||
    !(args.now instanceof Date) ||
    !Number.isFinite(args.now.getTime()) ||
    (row.expiresAt !== null &&
      !(Date.parse(row.expiresAt) > args.now.getTime()))
  )
    return null;
  // Exactly the fields getValid answers (repositories/api-keys.mjs).
  return {
    id: row.id,
    tenantId: row.tenantId,
    subjectId: row.subjectId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    version: row.version,
    eligibilityCheckedAt: row.eligibilityCheckedAt,
    eligibilityIdentityVersion: row.eligibilityIdentityVersion,
    eligibilityGroupIds: row.eligibilityGroupIds,
    subjectSuspendedAt: row.subjectSuspendedAt,
    subjectEligibilityRevokedAt: row.subjectEligibilityRevokedAt,
  };
}
/**
 * Recheck of an actor authenticated with a personal API key (api-keys.mjs),
 * the counterpart of identity.recheckSession for that credential. For such
 * an actor `sessionId`/`sessionVersion` name the key and its version, so
 * every binding services keep per credential (cursors, move previews,
 * prepared commands) binds to the key. Inside the caller's transaction the
 * key must still be the same version, unrevoked and unexpired; its person
 * not suspended, with no loss of eligibility recorded since the actor's
 * evidence or the key's creation; and the key's persisted evidence must be
 * the actor's (same identity version, checked no earlier). In a write
 * transaction it then binds the key for audit attribution, so every audit
 * row the service writes names the key and the database refuses one for
 * anyone else (migration 010); a transaction serves one actor. Returns a
 * session-like record whose expiry is the earlier of the key's expiry and
 * the actor's evidence, for services that bound work by their credential.
 */
export async function recheckApiKey(tx, actor, now = Date.now()) {
  requireApiKeyActor(actor, now);
  const key = await tx.apiKeys.getValid({
    id: actor.sessionId,
    version: actor.sessionVersion,
    now: new Date(now),
  });
  const lostAt =
    key?.subjectEligibilityRevokedAt == null
      ? -Infinity
      : Date.parse(key.subjectEligibilityRevokedAt);
  if (
    !key ||
    key.subjectId !== actor.id ||
    key.tenantId !== actor.tenantId ||
    key.subjectSuspendedAt != null ||
    !(lostAt < actor.verifiedAt) ||
    !(lostAt < Date.parse(key.createdAt)) ||
    key.eligibilityIdentityVersion !== actor.identityVersion ||
    !(Date.parse(key.eligibilityCheckedAt) >= actor.verifiedAt)
  )
    throw new IdentityError("authentication-required");
  const subject = await tx.subjects.get(actor.id);
  if (
    subject.tenantId !== actor.tenantId ||
    subject.objectId !== actor.objectId ||
    subject.suspendedAt != null
  )
    throw new IdentityError("authentication-required");
  await recheckInvitation(tx, actor);
  // Reads write no audit rows and cannot bind; a write transaction can.
  if (operationMutates(tx)) await tx.apiKeys.bindAudit({ id: key.id });
  const ends = new Date(
    Math.min(
      key.expiresAt === null ? Infinity : Date.parse(key.expiresAt),
      actor.expiresAt,
    ),
  ).toISOString();
  return {
    id: key.id,
    subjectId: key.subjectId,
    version: key.version,
    credential: API_KEY_CREDENTIAL,
    absoluteExpiresAt: ends,
    idleExpiresAt: ends,
  };
}
/**
 * The recheck for the actor's credential: a browser session (no
 * `credential`) goes to identity.recheckSession unchanged, a personal API
 * key to recheckApiKey; any other credential is refused. Exported for the
 * render grant (render-grant.mjs), which rechecks the requester's own
 * credential before every grant-authenticated request.
 */
export function recheckCredential(tx, actor, now) {
  if (actor?.credential === undefined) return recheckSession(tx, actor, now);
  if (actor.credential === API_KEY_CREDENTIAL)
    return recheckApiKey(tx, actor, now);
  throw new IdentityError("authentication-required");
}
/**
 * Authentication authority remains identity.recheckSession for sessions and
 * recheckApiKey for API keys; both are followed by the same read-only grace
 * gate. The subject read is charged to the read budget; the session or key
 * row read is not.
 */
// DG-584: the budgeted read models a deferred session check opened in this
// transaction (combinedSessionRead), taken once by its recheck, so the
// person's row it read is charged to the one budget the recheck returns.
const openedReads = new WeakMap();
function budgetedReads(tx, settings) {
  const opened = openedReads.get(tx);
  if (opened) {
    openedReads.delete(tx);
    return opened;
  }
  return tx.readModels.withMetadataBudget({
    maxBytes: settings.readBudget.metadataBytes,
  });
}
/**
 * DG-584: a deferred session check's second read (resolveCredential's
 * `withSession`): the session row again, the person's subject row as the
 * policy facts read it and as `subjects.get` reads it, in one statement
 * (read models getWithSession, DG-337), the subject row remembered for
 * `tx.subjects.get` while the transaction has not written. Null when the
 * read models cannot answer it (the check then reads the person itself).
 */
async function combinedSessionRead(tx, settings, session, now) {
  const reads = budgetedReads(tx, settings);
  openedReads.set(tx, reads);
  if (typeof reads.subjects?.getWithSession !== "function") return null;
  const found = await reads.subjects.getWithSession({
    tenantId: settings.tenantId,
    id: session.subjectId,
    sessionId: session.id,
    version: String(session.version),
    now,
  });
  if (!found) return null;
  const at = found.generation;
  if (
    found.identitySubject?.id === session.subjectId &&
    at !== undefined &&
    writeGeneration(tx) === at
  )
    rememberSubjectRow(
      tx,
      found.identitySubject,
      () => writeGeneration(tx) === at,
    );
  return found;
}
export async function recheckServiceSession(tx, actor, settings, now, effect) {
  if (actor?.tenantId !== settings.tenantId)
    throw new StoreError("authentication-required");
  const earlier = reusableCallCheck(tx, actor, settings, now, effect);
  if (earlier) {
    requireSessionAccess(tx, actor, now, effect);
    // Nothing read: the whole budget, in the shape a full check returns.
    return {
      session: { ...earlier.session },
      readBudget: {
        ...settings.readBudget,
        metadataBytes: BigInt(settings.readBudget.metadataBytes).toString(),
      },
    };
  }
  const reads = budgetedReads(tx, settings);
  // DG-337: a browser session's row and its subject are read in one
  // statement (`subjects.getWithSession`); identity.recheckSession checks
  // both exactly as before, in the same order, and the subject is decided
  // and charged only when it asks for it.
  let combined = null,
    folded = null;
  // DG-584: the session and subject rows the request's own session check
  // read in this transaction (identity.mjs resolveCredential), taken once;
  // recheckSession checks them again here, at this recheck's time.
  const checked = takeCheckedSession(tx, actor);
  if (checked?.found?.session) combined = folded = checked.found;
  const sessions = checked
    ? {
        ...tx.sessions,
        async getValid(args) {
          const known = rememberedValidSession(checked.session, args);
          if (known) return known;
          combined = null;
          folded = null;
          return tx.sessions.getValid(args);
        },
      }
    : actor?.credential === undefined &&
        typeof tx.sessions?.getValid === "function" &&
        typeof reads.subjects?.getWithSession === "function" &&
        typeof actor?.id === "string" &&
        UUID.test(actor.id)
      ? {
          ...tx.sessions,
          async getValid(args) {
            combined = null;
            folded = null;
            if (
              args &&
              typeof args.id === "string" &&
              UUID.test(args.id) &&
              typeof args.version === "string" &&
              VERSION.test(args.version) &&
              args.now instanceof Date &&
              Number.isFinite(args.now.getTime())
            ) {
              const found = await reads.subjects.getWithSession({
                tenantId: settings.tenantId,
                id: actor.id,
                sessionId: args.id,
                version: args.version,
                now: args.now,
              });
              if (found) {
                combined = found;
                folded = found.session ? found : null;
                return found.session;
              }
            }
            return tx.sessions.getValid(args);
          },
        }
      : tx.sessions;
  // DG-332: the key row the authentication read in this read transaction,
  // taken once (rememberAuthenticatedKey); a write reads the key again.
  const remembered = authenticatedKeys.get(tx);
  if (remembered !== undefined) authenticatedKeys.delete(tx);
  const apiKeys =
    remembered !== undefined &&
    actor?.credential === API_KEY_CREDENTIAL &&
    typeof tx.apiKeys?.getValid === "function" &&
    !operationMutates(tx, effect)
      ? {
          ...tx.apiKeys,
          async getValid(args) {
            const known = rememberedValidKey(remembered, args);
            return known ?? tx.apiKeys.getValid(args);
          },
        }
      : tx.apiKeys;
  // DG-332: a refused full check forgets the call's earlier one, so no later
  // read of the same call reuses a check the credential has since failed.
  let session;
  try {
    session = await recheckCredential(
      {
        ...tx,
        // The read models observe this transaction's writes by replacing
        // `tx.query` on first use (`writeGeneration`), which may be after
        // this facade is built: a statement sent through the facade goes to
        // the current `tx.query`, never a copy taken before. (Today the
        // recheck sends none itself; its repositories call `tx.query` of
        // `tx`.)
        ...(typeof tx.query === "function"
          ? { query: (...args) => tx.query(...args) }
          : {}),
        apiKeys,
        sessions,
        subjects: {
          ...tx.subjects,
          get: (id) => {
            if (checked?.subject && !checked.found && id === actor.id) {
              const known = checked.subject;
              checked.subject = null;
              return known;
            }
            const found = combined;
            combined = null;
            if (found?.session && id === actor.id) return found.subject();
            return reads.subjects.get({ tenantId: settings.tenantId, id });
          },
        },
      },
      actor,
      now,
    );
    requireSessionAccess(tx, actor, now, effect);
  } catch (error) {
    if (callChecks.has(actor)) callChecks.set(actor, null);
    throw error;
  }
  if (callChecks.has(actor))
    callChecks.set(actor, {
      tenantId: settings.tenantId,
      at: now,
      ends: Date.parse(session.absoluteExpiresAt),
      session: Object.freeze({ ...session }),
    });
  // DG-337: the session statement also read the actor's subject row as the
  // identity repository's `subjects.get` reads it; once the session is
  // accepted, that `get` of this transaction answers from it until the
  // transaction writes (the administrator evidence reads it again
  // otherwise). Only while the statement's generation is still current.
  //
  // How fresh the remembered row is (checked 2026-11-11): every own write
  // of the transaction goes through its observed `tx.query` (UPDATE,
  // INSERT, a locking SELECT; triggers such as the sign-in's
  // `last_sign_in_at` fire inside such a statement), which advances the
  // generation, so `get` reads again after it. When the writes are not
  // observed, `writeGeneration` is null and differs from the statement's
  // generation (0), so nothing is remembered. Another transaction cannot
  // change a security column meanwhile: suspension, administrator grant and
  // removal, invitations, the positive-loss revocation and the sign-in
  // (`display_name`, `last_sign_in_at`) all run under the exclusive policy
  // lock, which waits for this transaction's policy lock (taken at BEGIN,
  // before the session statement). A column written without that lock
  // (`marker_color` on a first comment) can be newer in a fresh read than
  // here, as it could be one statement later in READ COMMITTED; no
  // decision reads it.
  const at = folded?.generation;
  if (
    folded?.identitySubject?.id === actor.id &&
    at !== undefined &&
    writeGeneration(tx) === at
  )
    rememberSubjectRow(
      tx,
      folded.identitySubject,
      () => writeGeneration(tx) === at,
    );
  return {
    session,
    readBudget: {
      ...settings.readBudget,
      metadataBytes: (
        BigInt(settings.readBudget.metadataBytes) -
        BigInt(reads.metadataConsumption().total)
      ).toString(),
    },
  };
}
export function validateRequest(name, input) {
  try {
    validateManagedModel(name, input);
  } catch (e) {
    if (e instanceof ProjectionValidationError)
      throw new StoreError("invalid-input");
    throw e;
  }
  return input;
}
/**
 * Whether the actor may change the designs of section `folderId` (`designDraftDecision`).
 * `authorized(action, resource)` decides one action and answers its facts.
 */
export async function mayChangeDesigns(authorized, { actor, state, folderId }) {
  try {
    const facts = await authorized("folder.read", {
      kind: "folder",
      id: folderId,
    });
    requireDecision(
      designDraftDecision({ actor, folderId, facts, now: state.now }),
    );
    return true;
  } catch (error) {
    if (isRefusal(error)) return false;
    throw error;
  }
}
export function requireDecision(
  decision,
  { tombstone = false, refusal = null } = {},
) {
  if (decision.allowed) return;
  const code =
    decision.code === "authentication-required"
      ? decision.code
      : tombstone
        ? "not-found"
        : // These are reached only by a caller who may do this to the
          // document (DG-574: to the parent of an owned chart; DG-570: trash
          // a design draft), so they name the cause.
          ["document-in-use", "owned-by-parent", "proposal-open"].includes(
              decision.code,
            )
          ? decision.code
          : ["policy-unavailable", "capacity-exceeded"].includes(decision.code)
            ? "unavailable"
            : "not-found";
  // DG-574: `refusal(code)` says which document the chart belongs to;
  // DG-570: which design the draft is proposed to.
  if ((code === "owned-by-parent" || code === "proposal-open") && refusal)
    throw Object.assign(new StoreError(code), refusal(code));
  if (code !== "unavailable") throw new StoreError(code);
  // A fail-closed decision keeps what failed (the policy's own failure, if
  // any, else the decision code) for the request-failed log (DG-61).
  const error = new StoreError(code, {
    cause: {
      name: decision.failure?.name ?? "PolicyDecision",
      code: decision.failure?.code ?? decision.code,
      site: decision.failure?.site,
    },
  });
  Error.captureStackTrace?.(error, requireDecision);
  throw error;
}
/**
 * Whether the facts loads of `tx` share their reads. DG-337: every
 * transaction does; a write transaction drops what it shared whenever it
 * writes (read-models `sharedSeen`). A closed transaction still fails here.
 */
function sharedReads(tx) {
  canWrite(tx);
  return true;
}
/**
 * `administratorEvidence` is the composition's group seam
 * (`createGroupAdministratorEvidence`); without it only an active Atlas
 * grant proves an administrator. The context consults it only when loaded
 * facts reach the Public area, where the policy's Public rule needs to know
 * whether the actor is an administrator (owner decision 2026-10-10).
 */
export function createServiceContext({
  store,
  tenantId,
  limits,
  readBudget,
  clock = Date.now,
  factsLoader,
  administratorEvidence,
  roleMaps = roleMapsFor(store),
}) {
  // DG-337: the tree's access shape and role maps of this store, kept
  // between requests by policy epoch (`role-map-cache.mjs`), one cache for
  // every context of the process (the composition's, else the store's).
  const settings = normalizeFactsConfig({
    tenantId,
    ...(limits ? { limits } : {}),
    ...(readBudget ? { readBudget } : {}),
    treeCache: roleMaps,
  });
  const administrators = createAdministratorAuthority({
    tenantId: settings.tenantId,
    groupEvidence: administratorEvidence,
  });
  return {
    store,
    settings,
    clock,
    // DG-337: the cache this context answers role maps from (shared).
    roleMaps,
    // Whether an administrator group is configured: then whether someone
    // other than the actor is an administrator is not provable from stored
    // state (only the actor's own session carries group evidence).
    administratorGroupConfigured: administrators.groupConfigured,
    // Every service authenticates through here; a write transaction (or an
    // explicit { effect: "mutation" }) is refused during outage grace.
    // DG-584: `deferred: true` (the table rows services) first checks a
    // browser request's deferred session in this transaction
    // (identity.mjs resolveCredential) and answers its actor as `actor`;
    // without it such a credential is refused like any unknown one.
    async authenticate(tx, actor, { effect, deferred = false } = {}) {
      const checked = deferred
        ? await resolveCredential(tx, actor, {
            withSession: (session, at) =>
              combinedSessionRead(tx, settings, session, at),
          })
        : actor;
      const now = clock();
      return {
        now,
        ...(await recheckServiceSession(tx, checked, settings, now, effect)),
        ...(deferred ? { actor: checked } : {}),
      };
    },
    async refresh(tx, actor, state, { effect } = {}) {
      const now = clock(),
        checked = await recheckServiceSession(
          tx,
          actor,
          { ...settings, readBudget: state.readBudget },
          now,
          effect,
        );
      Object.assign(state, { now, ...checked });
      return state;
    },
    async load(
      tx,
      actor,
      state,
      action,
      resource,
      operation = {},
      assignmentEvidence,
    ) {
      // DG-332: nothing left is refused before loading only while this
      // transaction charged nothing: after that, a load whose folders its
      // earlier loads charged costs nothing, and the loader itself refuses
      // the first member not yet charged (its code unchanged: folder
      // publication batches record this one as their failure).
      if (
        state.readBudget.folderMembers < 1 &&
        transactionFolderMembers(tx) === 0
      )
        throw new StoreError("capacity-exceeded");
      // The loads of one transaction share their folder, subject and area
      // reads (production 2026-10-22: a document's embeds each re-read the
      // same folder chain, one statement at a time; DG-337: a write
      // transaction's two decisions read everything twice).
      const facts = await (
        factsLoader ??
        createFactsLoader({
          ...settings,
          readBudget: state.readBudget,
          sharedReads: sharedReads(tx),
        })
      ).load(tx, {
        actor,
        now: state.now,
        action,
        resource,
        operation,
        ...(assignmentEvidence ? { assignmentEvidence } : {}),
      });
      // What this load consumed is gone for the request's next one. `depth`
      // is not consumed: it limits how deep each single load may go, and a
      // sum refused a design's seventh proposal from a draft, because every
      // release through a draft makes the copy history one level deeper.
      state.readBudget = {
        ...state.readBudget,
        ...Object.fromEntries(
          Object.entries(facts.readRemaining).filter(
            ([k]) => k !== "depth" && Object.hasOwn(state.readBudget, k),
          ),
        ),
      };
      await bindPublicAreaAdministrator(tx, facts, actor, state.now, action);
      return facts;
    },
    /**
     * DG-337: every folder's `effectiveFolderAccess` for `actor` at `now`
     * (a Map of folder ID to the policy's answer), computed in memory from
     * the tree's access shape of this transaction's epoch and cached by
     * epoch and the actor's evidence. `facts` is a facts load of this
     * request for `actor` (its subject and any administrator evidence). A
     * folder missing from the map, or null for the whole tree (a tenant
     * past the cache's folders, a write transaction that has written), is
     * decided by its own load as before.
     */
    async roleMap(tx, actor, now, facts) {
      const actorSubject = facts?.subjects?.[actor?.id];
      if (!actorSubject || facts.policyVersion !== String(tx.policyEpoch))
        return null;
      const snapshot = await tx.readModels
        .withMetadataBudget({ maxBytes: "0" })
        .folders.accessTree({
          tenantId: settings.tenantId,
          maxFolders: roleMaps.maxFolders,
          cache: roleMaps,
        });
      if (!snapshot) return null;
      return roleMaps.roleMap(snapshot, tx.policyEpoch, {
        tenantId: settings.tenantId,
        policyVersion: facts.policyVersion,
        limits: facts.limits,
        actor,
        actorSubject,
        now,
        administrator: facts.administrator ?? null,
      });
    },
    decide(facts, actor, now, action, resource, operation = {}) {
      requireDecision(
        evaluatePolicy({ facts, actor, now, action, resource, operation }),
        {
          refusal: (code) =>
            code === "proposal-open"
              ? proposalOpenRefusal(facts, resource.id, actor)
              : ownedRefusal(facts, action, resource.id),
        },
      );
    },
  };
  // Facts that reach the Public area get the actor's administrator evidence
  // bound (when there is any), so the policy can recognise an administrator
  // there. Evidence a service bound itself is kept; everyone else's facts are
  // untouched.
  // Every load that reaches the Public area asks for the same evidence; a
  // request reads it once (DG-337), again after its transaction writes.
  async function administratorEvidenceOnce(tx, actor, now) {
    if (writeGeneration(tx) === null)
      return administrators.evidence(tx, { actor, now });
    let memo = administratorReads.get(tx);
    if (!memo || memo.generation !== writeGeneration(tx))
      administratorReads.set(
        tx,
        (memo = { generation: writeGeneration(tx), answers: new Map() }),
      );
    const key = administratorMemoKey(actor, now);
    if (!memo.answers.has(key))
      memo.answers.set(key, administrators.evidence(tx, { actor, now }));
    try {
      return await memo.answers.get(key);
    } catch (error) {
      memo.answers.delete(key);
      throw error;
    }
  }
  async function bindPublicAreaAdministrator(tx, facts, actor, now, action) {
    if (facts.administrator !== undefined || !touchesPublicArea(facts)) return;
    const evidence = await administratorEvidenceOnce(tx, actor, now);
    if (evidence) bindAdministratorEvidence(facts, { action, evidence });
  }
}
export function commandAudit(actor, action, requestId) {
  if (
    typeof requestId !== "string" ||
    !requestId.length ||
    requestId.length > 128 ||
    [...requestId].some(
      (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
    )
  )
    throw new StoreError("invalid-input");
  return { actorId: actor.id, action, requestId };
}

/**
 * Who may move a document to the Trash: `deleteDocument`'s own facts and
 * decision. Throws that command's refusal, else answers the facts. DG-593: a
 * table's Used in asks it too (used-in-services.mjs).
 */
export async function decideTrash(
  c,
  tx,
  actor,
  state,
  documentId,
  operationOf = () => ({}),
) {
  const resource = { kind: "document", id: documentId },
    facts = await c.load(tx, actor, state, "document.delete", resource);
  c.decide(
    facts,
    actor,
    state.now,
    "document.delete",
    resource,
    operationOf(facts),
  );
  return facts;
}
