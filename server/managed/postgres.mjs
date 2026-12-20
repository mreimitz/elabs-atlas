import pg from "pg";
import { randomUUID } from "node:crypto";
import { attachRepositories } from "./repositories/index.mjs";
import {
  dropSharedReads,
  markPolicyWrite,
  mayWrite,
} from "./repositories/read-models.mjs";
import {
  changesPlannerSettings,
  prepared,
  statementName,
} from "./statement-names.mjs";
import { STORE_SCHEMA } from "./repositories/common.mjs";
import { measureStatement } from "./request-cost.mjs";
import { currentCallScope, outsideCallScope } from "./call-scope.mjs";
import { StoreError, storeError } from "./store-errors.mjs";
import { postgresPoolOptions } from "./postgres-options.mjs";
import {
  SUPPORTED_SCHEMA_VERSION,
  schemaServable,
  schemaStateColumns,
} from "./schema-version.mjs";
export { SUPPORTED_SCHEMA_VERSION };
/**
 * DG-152: how often one transaction asks for the policy row lock before its 55P03 lock timeout
 * reaches the caller. Each ask waits up to the lock timeout (2 s by default); between asks a short
 * random pause lets the readers queued behind a waiting policy change through.
 */
export const POLICY_LOCK_ATTEMPTS = 3;
const POLICY_LOCK_PAUSE_MS = 50;
/**
 * DG-582: a policy change (`policyMutation` or `registry`) waits for the
 * policy queue (`policyLockStatement`) at most POLICY_CHANGE_LOCK_MS per
 * attempt, and asks up to POLICY_CHANGE_ATTEMPTS times with the same random
 * pause. While it waits, every transaction that asked after it waits behind
 * it, so each such wait ends well inside the 1000 ms lock wait of the
 * requests that fail fast (`bounds`: comment search, MCP view writes), even
 * after the change, once served, holds the lock for its own work (about
 * 300 ms). Its whole budget, about 6 s, stays that of the three 2-second
 * attempts before; a long holder (a read of another process) is outwaited
 * between attempts, while everyone else flows.
 */
export const POLICY_CHANGE_LOCK_MS = 500;
export const POLICY_CHANGE_ATTEMPTS = 10;
/**
 * DG-582: policy changes take their connection from a pool of their own,
 * so they never wait in the queue of a process whose saves use every
 * connection of the main pool. Its connections carry the change's short
 * lock wait (POLICY_CHANGE_LOCK_MS) as their lock timeout, so the wait
 * costs no statement. It bounds every lock wait of a change, also inside
 * its callback: while a change holds the policy queue alone no other
 * transaction of the store holds a lock, so a wait there is for work
 * outside the store (a migration, an operator job) and fails fast.
 */
export const POLICY_POOL_MAX = 2;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A lock timeout on the policy row itself: nothing of the callback has run yet. */
const policyLockTimeout = (error) =>
  error instanceof StoreError &&
  error.code === "transaction-retry-required" &&
  error.stage === "policy-lock" &&
  error.cause?.code === "55P03";
/**
 * DG-582: the fair queue in front of the policy row. PostgreSQL lets a new
 * row lock FOR SHARE join the holders of the row while a FOR UPDATE already
 * waits for it, so under a steady stream of transactions a policy change
 * never got its turn. A transaction advisory lock waits in the lock
 * manager's queue instead: a new request that conflicts with one already
 * waiting waits behind it. Every transaction therefore first takes this
 * lock, shared, or alone (`exclusive`) for a policy change, and then the
 * policy row as before; a change is served before every transaction that
 * asked after it. Both locks are taken in the one statement that read the
 * epoch before (no added round trip): the advisory lock in its filter, on
 * the row the scan found, before the row is locked above the scan. Nothing
 * else is locked before it, so a wait for it can close no cycle inside the
 * database; it ends at commit or rollback with the row lock. The key is
 * derived from a name, as the store's other advisory locks derive theirs.
 */
/**
 * DG-602: the policy lock of a `genericPlans` transaction. The same lock and
 * row, and in the same statement (no extra round trip) `plan_cache_mode`
 * set to `force_generic_plan` for this transaction only (`set_config`'s
 * third argument, as `SET LOCAL`): its commit or rollback restores the
 * connection's own setting, so nothing outlives the transaction, also
 * behind a pooler in transaction mode. Under it PostgreSQL runs every named
 * statement of the transaction on the generic plan it keeps for the
 * connection instead of planning it anew on each call: in `auto` mode the
 * facts' set statement and the guarded row write never take their generic
 * plan, whose estimate counts every partition of `table_rows` and ten
 * elements for each bound array, although it runs as fast as the custom
 * one (planning was about 1.4 ms of an edit's 4 ms of database time,
 * planning/Roadmap/DG-602-table-edit-rate-1000/log.md). The setting changes
 * which cached plan runs, not how a plan is made, so a generic plan made
 * under it is the one `auto` would make: no other transaction inherits a
 * plan shaped by it.
 * One text builds all four statements, so the lock is one reviewed site
 * (managed-db-roles.test.mjs, LOCK_SITES).
 */
const policyLockText = (exclusive, generic) =>
  `SELECT epoch${generic ? ",set_config('plan_cache_mode','force_generic_plan',true) AS plan_cache_mode" : ""} FROM policy_state WHERE singleton=true AND pg_advisory_xact_lock${exclusive ? "" : "_shared"}(hashtextextended('atlas.policy-queue',0)) IS NOT NULL FOR ${exclusive ? "UPDATE" : "SHARE"}`;
const POLICY_LOCK_STATEMENTS = [false, true].map((generic) =>
  [false, true].map((exclusive) =>
    prepared(policyLockText(exclusive, generic)),
  ),
);
const policyLockStatement = (exclusive, generic = false) =>
  POLICY_LOCK_STATEMENTS[generic ? 1 : 0][exclusive ? 1 : 0];
/**
 * DG-584: a named statement whose prepared form this connection can no
 * longer run: its result columns changed under it (an add-only migration
 * added a column to a table it reads with `*`: "cached plan must not change
 * result type"), or the statement is gone (a pooler handed another server
 * connection). The connection is discarded instead of going back to the
 * pool, so the next transaction prepares the statement again.
 */
const PREPARED_STATEMENT_LOST = ["0A000", "26000"];
/**
 * DG-601: a prepared statement whose result columns changed under it
 * (PostgreSQL 0A000 "cached plan must not change result type"), on `error`
 * or a cause below it. A read that meets one runs once more (`read`).
 */
export function planChanged(error) {
  for (let e = error, n = 0; e && n < 8; e = e.cause, n++)
    if (
      e.code === "0A000" &&
      /cached plan must not change result type/.test(String(e.message))
    )
      return true;
  return false;
}
/**
 * DG-332: the read transaction a hosted MCP read call shares
 * (call-scope.mjs) lives at most as long as the call (which its 11-second
 * budget ends) and is released once idle for SHARED_READ_IDLE_MS, well inside
 * the server's idle-in-transaction limit (10 s), so the policy row it holds
 * shared (FOR SHARE) stays bounded; an exclusive policy writer of this
 * process releases it at once. Idle gaps are the call's own computation
 * (a layout) between two reads, normally milliseconds.
 */
export const SHARED_READ_IDLE_MS = 2000;
// The number of statements a transaction's callback started and has not
// awaited, for the shared read transaction's per-use check.
const UNSETTLED = Symbol("unsettled statements");
// Whether a statement of the transaction failed: PostgreSQL then refuses
// every later statement of it (25P02), so a shared read transaction whose
// callback caught such a failure is not used again.
const STATEMENT_FAILED = Symbol("statement failed");
/** Whether `error` is a statement's timeout (PostgreSQL 57014). */
const statementTimedOut = (error) =>
  error?.code === "57014" || error?.cause?.code === "57014";
/** DG-574: the savepoint of `tx.attempt`. */
const ATTEMPT_SAVEPOINT = "atlas_attempt";
/** DG-480: the savepoint of `tx.bounded`. */
const BOUNDED_SAVEPOINT = "atlas_bounded";
/**
 * DG-503: a setting `tx.bounded` read from the transaction, inlined into
 * the restore that rides with its RELEASE only in these plain forms (a
 * timeout as PostgreSQL shows it, a switch as on or off); any other value
 * is restored as a parameter, in a statement of its own.
 */
const PLAIN_TIMEOUT = /^\d{1,10}(?:ms|s|min|h|d)?$/;
const PLAIN_SWITCH = /^(?:on|off)$/;
const plainSettings = (s) =>
  typeof s?.statement_timeout === "string" &&
  typeof s?.enable_seqscan === "string" &&
  PLAIN_TIMEOUT.test(s.statement_timeout) &&
  PLAIN_SWITCH.test(s.enable_seqscan);
function boundMs(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 60000)
    throw new StoreError("invalid-input");
  return value;
}
export function createPostgresStore(options = {}) {
  const poolOptions = postgresPoolOptions(options);
  // DG-584: whether the constant statements code marks (`prepared`) are
  // sent with their name, so each connection parses them once and
  // PostgreSQL caches their plans. Off for a transaction-mode pooler that
  // does not keep prepared statements (ATLAS_DATABASE_NAMED_STATEMENTS).
  const namedStatements = options.namedStatements ?? true;
  if (typeof namedStatements !== "boolean")
    throw new StoreError("invalid-store-config");
  const named = (text, values) => {
    const name = namedStatements ? statementName(text) : undefined;
    return name
      ? { name, text, values, queryMode: "extended" }
      : { text, values, queryMode: "extended" };
  };
  const pool = poolOptions
    ? new pg.Pool({ ...poolOptions, application_name: "atlas-managed" })
    : null;
  const policyPool = poolOptions
    ? new pg.Pool({
        ...poolOptions,
        max: POLICY_POOL_MAX,
        lock_timeout: Math.min(POLICY_CHANGE_LOCK_MS, poolOptions.lock_timeout),
        application_name: "atlas-managed",
      })
    : null;
  // DG-601: the store's log (a named statement whose result changed), JSON
  // lines, and how many such statements it met.
  const logger =
    typeof options.logger === "function"
      ? options.logger
      : (entry) => console.log(JSON.stringify(entry));
  let stalePlans = 0;
  // Pool errors contain infrastructure details; keep them out of logs and readiness DTOs.
  pool?.on("error", () => {});
  policyPool?.on("error", () => {});
  // DG-337: this store's (this pool's) presence probe answer, once every
  // probed table is present (`historySchema`); never shared between stores.
  const storeSchema = {};
  let closed = false;
  // `registry` (DG-275): the exclusive policy lock for the catalog registry alone. A registry
  // transaction may register or release a catalog slot (`tx.registryWrite`) but makes no policy
  // write (`tx.policyWrite` is refused) and never advances the policy epoch: live registrations
  // are no authorization fact (the policy reads each revision's own registration snapshot, and a
  // new revision's namespace is rechecked exactly), so previews and cursors bound to the epoch
  // stay valid while the catalog converts.
  // DG-152: a lock timeout while waiting for the policy row is asked again, up to
  // POLICY_LOCK_ATTEMPTS times. The callback runs only once the lock is held, so nothing ran
  // and nothing is repeated. A transaction with its own `bounds` chose to fail fast and is not
  // asked again, nor is one on a closing store.
  // Production incident 2026-11-07: how many transactions that take the policy row exclusively
  // (`policyMutation` or `registry`) are waiting for it or holding it in this process, from
  // their first ask to their commit or last failure. Background work that holds the row shared
  // for long (the Public catch-up) waits on `exclusiveIdle()` between its transactions, so an
  // approval or a folder change is never starved by it.
  let exclusive = 0;
  const idleWaiters = [];
  function exclusiveIdle() {
    return exclusive === 0
      ? Promise.resolve()
      : new Promise((resolve) => idleWaiters.push(resolve));
  }
  async function run(fn, options = {}) {
    const exclusiveRun = Boolean(options.policyMutation || options.registry);
    if (exclusiveRun) {
      exclusive++;
      // An exclusive policy writer never waits for a call's shared read.
      for (const session of liveSessions) retire(session);
    }
    let settled = false;
    const settle = () => {
      if (!exclusiveRun || settled) return;
      settled = true;
      if (--exclusive === 0)
        for (const resolve of idleWaiters.splice(0)) resolve();
    };
    try {
      return await runExclusiveAware(fn, options, settle);
    } finally {
      settle();
    }
  }
  async function runExclusiveAware(fn, options, settle) {
    for (let attempt = 1; ; attempt++) {
      const after = [];
      let value;
      try {
        value = await once(fn, options, after);
      } catch (error) {
        if (
          !policyLockTimeout(error) ||
          options.bounds ||
          closed ||
          attempt >=
            (options.policyMutation || options.registry
              ? POLICY_CHANGE_ATTEMPTS
              : POLICY_LOCK_ATTEMPTS)
        )
          throw error;
        await pause(Math.random() * POLICY_LOCK_PAUSE_MS * attempt);
        continue;
      }
      // Committed: the policy row is free again before the after-commit work runs.
      settle();
      // Work registered with `tx.afterCommit` runs once the transaction has
      // committed and its client is released, in registration order. It
      // never fails the committed transaction: each callback owns its errors.
      // They belong to the committed write, not to the call that wrote it,
      // so a timed-out call's abort never cuts their reads (call-scope.mjs).
      // Each gets this store, so a module without one (the search index's
      // retry, DG-501) opens its own transaction on the store that wrote.
      for (const callback of after)
        try {
          await outsideCallScope(() => callback(store));
        } catch {
          // Deliberately ignored; the callback logs its own failure.
        }
      return value;
    }
  }
  async function once(
    fn,
    {
      readOnly = false,
      policyMutation = false,
      registry = false,
      bounds,
      genericPlans = false,
    } = {},
    after = [],
  ) {
    if (!pool || closed) throw new StoreError("store-unavailable");
    // DG-332: the read transactions of a hosted MCP call whose answer timed
    // out send no further statement (only their ROLLBACK), so the abandoned
    // work stops and frees its request's slots. Writes are never cut.
    const scope = readOnly ? currentCallScope() : undefined;
    if (scope?.signal.aborted) throw new StoreError("transaction-closed");
    let client;
    let active = true;
    let terminal = false;
    let changed = false;
    let pending = 0;
    let discard = false;
    let statementFailed = false;
    // DG-584: whether this transaction sent a statement that may change a
    // row (`mayWrite`, read-models.mjs) through `tx.query`, set before it is
    // sent and never cleared (not by a rolled-back `tx.attempt` either).
    let wrote = false;
    // DG-584: whether this transaction changed a setting that shapes a plan
    // (`changesPlannerSettings`, a whole-table read's nested loops and JIT
    // off) through `tx.query`; from then on it sends every statement
    // unnamed, as a `bounded` step does, so no generic plan built under
    // those settings stays with the connection. Never cleared.
    let plannerChanged = false;
    // DG-480: whether a `tx.bounded` step is running (one at a time).
    let bounding = false;
    // DG-574: whether a `tx.attempt` step is running (one at a time).
    let attempting = false;
    const staged = [];
    const events = [];
    // DG-479: work registered with `tx.beforeCommit`, run once the callback returned.
    const before = [];
    // DG-339: a change in this transaction may let a reader see a document
    // they could not see before (a new publication); see `markAccess`.
    let accessMark = false;
    // A checked-out client that loses its connection emits "error"; unhandled, that
    // ends the process. The pending query still rejects, so only mark it for discard.
    const onClientError = () => {
      discard = true;
    };
    // The step a failure happened in, kept on the mapped StoreError for the
    // request-failed log (DG-61): a lock wait at "policy-lock" differs from
    // one on a row inside the callback.
    let stage = "connect";
    // Every statement of this transaction, counted for the request's log line
    // (DG-336). Waiting for a pool connection is no statement. `dbStatements`
    // counts round trips: a multi-statement string (`bounded`) counts once.
    const send = (...statement) =>
      scope?.signal.aborted && statement[0] !== "ROLLBACK"
        ? Promise.reject(new StoreError("transaction-closed"))
        : measureStatement(() => client.query(...statement)).catch((error) => {
            statementFailed = true;
            if (
              statement[0]?.name &&
              PREPARED_STATEMENT_LOST.includes(error?.code)
            ) {
              discard = true;
              // DG-601: counted and logged; `read` runs once more.
              if (planChanged(error))
                logger({
                  level: "warn",
                  event: "store-plan-stale",
                  statement: statement[0].name,
                  stalePlans: ++stalePlans,
                });
            }
            throw error;
          });
    // DG-332: a connection held by an idle shared read of a call is the
    // first to go back when the pool has none left to give or requests are
    // already waiting for one.
    if (liveSessions.size && poolNeedsConnection())
      for (const session of liveSessions) if (!session.busy) retire(session);
    const exclusiveLock = policyMutation || registry;
    try {
      client = await (exclusiveLock ? policyPool : pool).connect();
      client.on("error", onClientError);
      stage = "begin";
      await send("BEGIN");
      // Tighter waits for this one transaction (DG-205 view writes), set
      // before the policy lock so every wait in it is bounded.
      if (bounds) {
        stage = "bounds";
        await send(
          "SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)",
          [
            `${exclusiveLock ? Math.min(POLICY_CHANGE_LOCK_MS, boundMs(bounds.lockMs)) : boundMs(bounds.lockMs)}ms`,
            `${boundMs(bounds.statementMs)}ms`,
          ],
        );
      }
      stage = "policy-lock";
      // DG-602: a `genericPlans` transaction takes the lock with the
      // statement that also keeps its named statements on their cached
      // generic plans; only while statements are named (without names
      // every statement is planned on each call anyway, and a generic plan
      // made anew would only lose what the values tell the planner).
      const policy = (
        await send(
          named(
            policyLockStatement(exclusiveLock, genericPlans && namedStatements),
            [],
          ),
        )
      ).rows[0];
      if (!policy) throw new StoreError("store-unavailable");
      const guard = () => {
        if (!active || terminal) throw new StoreError("transaction-closed");
      };
      // The write guard. DG-498: `beforeCommit` calls it directly, not
      // through `this`, so a callback is refused in a read transaction
      // however the method is called.
      const write = () => {
        guard();
        if (readOnly) throw new StoreError("read-only-transaction");
      };
      // DG-479: the work registered with `tx.beforeCommit`, in registration
      // order, each callback once (DG-498: a dry run's constraint check runs
      // it early, so the commit finds it done). A callback registered while
      // these run joins the queue. Callers skip it when nothing is queued, so
      // a transaction without such work takes no extra turn of the event loop.
      const runBeforeCommit = async () => {
        if (pending) throw new StoreError("transaction-unawaited-query");
        while (before.length) await before.shift()();
      };
      const tx = attachRepositories({
        [UNSETTLED]: () => pending,
        [STATEMENT_FAILED]: () => statementFailed,
        policyEpoch: policy.epoch,
        [STORE_SCHEMA]: storeSchema,
        write() {
          write();
        },
        /**
         * DG-503: whether this transaction may write, without an exception
         * (`write` refuses a read with `read-only-transaction`). A closed
         * transaction throws `transaction-closed`, as `write` does.
         */
        canWrite() {
          guard();
          return !readOnly;
        },
        /**
         * DG-584: whether this transaction has sent a statement through
         * `query` that may change a row (`mayWrite`), counted before it is
         * sent; false in a read transaction. A closed transaction throws
         * `transaction-closed`.
         */
        hasWritten() {
          guard();
          return wrote;
        },
        policyWrite() {
          this.write();
          if (!policyMutation) throw new StoreError("policy-lock-required");
          // DG-342: every later write of this transaction drops every
          // shared read (read-models.mjs, `dropShared`).
          markPolicyWrite(this);
        },
        registryWrite() {
          this.write();
          if (!policyMutation && !registry)
            throw new StoreError("policy-lock-required");
        },
        enqueue(event) {
          guard();
          events.push({ ...event, id: randomUUID() });
        },
        // DG-339 (event time): records a tenant-wide access mark at the
        // outbox step, at the clock value before this transaction's own
        // events, so the change stream withholds every earlier event from
        // every reader (event-services.mjs, `listVisible`). A policy epoch
        // advance writes its own mark (migration 087); this is for a change
        // that widens access without one.
        markAccess() {
          this.write();
          accessMark = true;
        },
        // Owner decision 2026-11-04 (Public auto-publish): `callback` runs
        // after this transaction commits, in its own transactions. A read,
        // a rollback or a dry run never runs it.
        afterCommit(callback) {
          guard();
          if (typeof callback !== "function")
            throw new StoreError("invalid-input");
          if (!readOnly) after.push(callback);
        },
        // DG-479: `callback` runs inside this write transaction, once the
        // transaction's callback has returned and before the policy epoch,
        // the outbox and COMMIT, in registration order; its failure fails
        // the transaction. A write that a transaction gathers from several
        // steps (the search index's part rows and lexicon words) runs here
        // as one statement. A callback that throws, or a rollback, skips the
        // rest.
        beforeCommit(callback) {
          write();
          if (typeof callback !== "function")
            throw new StoreError("invalid-input");
          before.push(callback);
        },
        // A dry run's last step before it rolls back: the deferred constraint triggers that
        // COMMIT would fire run now, so the dry run fails exactly where the save would.
        // DG-498: the `beforeCommit` work runs first, as COMMIT would run it, so the
        // staged search part rows and lexicon words are written and checked too.
        async checkDeferredConstraints() {
          guard();
          if (before.length) await runBeforeCommit();
          pending++;
          try {
            await send("SET CONSTRAINTS ALL IMMEDIATE");
          } finally {
            pending--;
          }
        },
        /**
         * DG-480: runs `fn(tx)` inside a savepoint of this transaction
         * whose statements end after `ms` (1 to 60000) and plan without
         * sequential scans. Resolves `{ finished: true, value }`, or
         * `{ finished: false }` when a statement ran out of time
         * (PostgreSQL 57014): the savepoint is rolled back and the
         * transaction stays usable. Any other failure rolls the savepoint
         * back too and is thrown. Both settings are the transaction's own
         * again afterwards: a rollback restores them, and after a release
         * (where SET LOCAL survives until the transaction ends) they are
         * set back. One step at a time; no connection of its own.
         * DG-503: two round trips when `fn` finishes: the savepoint with the
         * read of both settings and their change, then the release with
         * the restore, each one simple-protocol string. Only the validated
         * bound and the settings just read in their plain forms
         * (`plainSettings`) are inlined; any other read value is restored
         * as a parameter, in a third round trip.
         */
        async bounded(ms, fn) {
          guard();
          if (bounding || typeof fn !== "function")
            throw new StoreError("invalid-input");
          const limit = `${boundMs(ms)}ms`;
          bounding = true;
          // A timeout the savepoint absorbed is no failed statement: the
          // transaction goes on, and a shared read session is not retired.
          const failedBefore = statementFailed;
          const own = async (statement) => {
            pending++;
            try {
              return await send(statement);
            } finally {
              pending--;
            }
          };
          try {
            // The settings before, read ahead of the change (OFFSET 0), in
            // the savepoint's round trip. `limit` is `boundMs`'s integer.
            const opened = await own(
              `SAVEPOINT ${BOUNDED_SAVEPOINT};SELECT o.statement_timeout,o.enable_seqscan,set_config('statement_timeout','${limit}',true),set_config('enable_seqscan','off',true) FROM (SELECT current_setting('statement_timeout') AS statement_timeout,current_setting('enable_seqscan') AS enable_seqscan OFFSET 0) o`,
            );
            const before = opened[1].rows[0];
            let value;
            try {
              value = await fn(tx);
            } catch (error) {
              try {
                await own(`ROLLBACK TO SAVEPOINT ${BOUNDED_SAVEPOINT}`);
                await own(`RELEASE SAVEPOINT ${BOUNDED_SAVEPOINT}`);
              } catch {
                throw error;
              }
              if (statementTimedOut(error)) {
                statementFailed = failedBefore;
                return { finished: false };
              }
              throw error;
            }
            if (plainSettings(before))
              await own(
                `RELEASE SAVEPOINT ${BOUNDED_SAVEPOINT};SELECT set_config('statement_timeout','${before.statement_timeout}',true),set_config('enable_seqscan','${before.enable_seqscan}',true)`,
              );
            else {
              await own(`RELEASE SAVEPOINT ${BOUNDED_SAVEPOINT}`);
              await own({
                text: "SELECT set_config('statement_timeout',$1,true),set_config('enable_seqscan',$2,true)",
                values: [before.statement_timeout, before.enable_seqscan],
              });
            }
            return { finished: true, value };
          } finally {
            bounding = false;
          }
        },
        /**
         * DG-574: `snapshot()` is called when an `attempt` starts and returns
         * the function that puts back what the caller gathered in memory for
         * this transaction, called when the step is rolled back.
         */
        onAttempt(snapshot) {
          staged.push(snapshot);
        },
        /**
         * DG-574: runs `fn(tx)` inside a savepoint of this write
         * transaction and returns its value. When `fn` fails, everything it
         * wrote is rolled back, the events and the `beforeCommit` and
         * `afterCommit` work it registered are dropped, the shared reads are
         * read again, and its error is thrown: a caller that catches it goes
         * on with the transaction as it was before the step. One step at a
         * time, never inside `bounded`.
         */
        async attempt(fn) {
          write();
          if (attempting || bounding || typeof fn !== "function")
            throw new StoreError("invalid-input");
          attempting = true;
          const failedBefore = statementFailed,
            kept = [events, before, after].map((list) => [list, [...list]]),
            restores = staged.map((snapshot) => snapshot());
          const own = async (statement) => {
            pending++;
            try {
              return await send(statement);
            } finally {
              pending--;
            }
          };
          try {
            await own(`SAVEPOINT ${ATTEMPT_SAVEPOINT}`);
            let value;
            try {
              value = await fn(tx);
            } catch (error) {
              for (const [list, items] of kept)
                list.splice(0, list.length, ...items);
              for (const restore of restores) restore();
              dropSharedReads(tx);
              try {
                await own(
                  `ROLLBACK TO SAVEPOINT ${ATTEMPT_SAVEPOINT};RELEASE SAVEPOINT ${ATTEMPT_SAVEPOINT}`,
                );
              } catch {
                // The transaction is lost; its next statement says so.
                throw error;
              }
              statementFailed = failedBefore;
              throw error;
            }
            await own(`RELEASE SAVEPOINT ${ATTEMPT_SAVEPOINT}`);
            return value;
          } finally {
            attempting = false;
          }
        },
        async query(sql, values = []) {
          guard();
          if (
            typeof sql !== "string" ||
            !/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(sql)
          )
            throw new StoreError("invalid-input");
          // Internal raw SQL is still subject to mode. Read callbacks cannot commit DML.
          let result;
          if (!readOnly && mayWrite(sql)) wrote = true;
          if (changesPlannerSettings(sql)) plannerChanged = true;
          pending++;
          try {
            // Extended protocol makes PostgreSQL parse exactly one statement even
            // with no values. Comments or trailing transaction control cannot
            // escape this checked-out client's transaction boundary. DG-584:
            // a text marked `prepared` goes with its name (`named`), except
            // in a `bounded` step (its plan, made without sequential scans,
            // would be kept for the connection's later statements) and once
            // the transaction changed a planner setting (`plannerChanged`).
            result = await send(
              bounding || plannerChanged
                ? { text: sql, values, queryMode: "extended" }
                : named(sql, values),
            );
          } finally {
            pending--;
          }
          if (
            ["INSERT", "UPDATE", "DELETE"].includes(result.command) &&
            result.rowCount > 0
          ) {
            if (readOnly) throw new StoreError("read-only-transaction");
            changed = true;
          }
          return result;
        },
      });
      stage = "callback";
      const value = await fn(tx);
      // Still the callback's work: a failure here reports stage "callback".
      if (before.length) await runBeforeCommit();
      terminal = true;
      if (pending) throw new StoreError("transaction-unawaited-query");
      if (readOnly) {
        stage = "rollback";
        await send("ROLLBACK");
        return value;
      }
      stage = "policy-epoch";
      if (policyMutation && changed)
        await send(
          "UPDATE policy_state SET epoch=epoch+1 WHERE singleton=true",
        );
      // Final lock only after every domain/audit write. No callback/repository may run after it.
      terminal = true;
      stage = "outbox";
      if (events.length) {
        // DG-342: the clock moves and every event is written in one
        // statement; the events take the clock's last `events.length`
        // sequence numbers in enqueue order. DG-339: an access mark rides in
        // the same statement, at the clock value before those events.
        const written = await send(
          `WITH c AS (UPDATE event_clock SET sequence=sequence+$1 WHERE singleton=true RETURNING sequence)${accessMark ? ", m AS (INSERT INTO access_marks(clock_sequence) SELECT c.sequence-$1 FROM c)" : ""} INSERT INTO event_outbox(sequence,id,type,resource_id,request_id) SELECT c.sequence-$1+e.n,e.id,e.type,e.resource_id,e.request_id FROM c CROSS JOIN unnest($2::uuid[],$3::text[],$4::uuid[],$5::text[]) WITH ORDINALITY AS e(id,type,resource_id,request_id,n) RETURNING sequence`,
          [
            events.length,
            events.map((event) => event.id),
            events.map((event) => event.type),
            events.map((event) => event.resourceId ?? null),
            events.map((event) => event.requestId),
          ],
        );
        if (written.rowCount !== events.length)
          throw new Error("event outbox write incomplete");
      } else if (accessMark) {
        const marked = await send(
          "WITH c AS (UPDATE event_clock SET sequence=sequence WHERE singleton=true RETURNING sequence) INSERT INTO access_marks(clock_sequence) SELECT c.sequence FROM c",
        );
        if (marked.rowCount !== 1)
          throw new Error("access mark write incomplete");
      }
      stage = "commit";
      await send("COMMIT");
      return value;
    } catch (error) {
      terminal = true;
      if (client)
        try {
          await send("ROLLBACK");
        } catch {
          discard = true;
        }
      throw storeError(error, stage);
    } finally {
      active = false;
      client?.off("error", onClientError);
      client?.release(discard);
    }
  }
  // DG-332: the shared read transaction of each open hosted MCP read call
  // (call-scope.mjs). The call's sequential reads use it one at a time; a
  // read that finds it in use, or with `bounds`, gets its own transaction as
  // before. It is released when the call ends or is aborted, when it is idle
  // (SHARED_READ_IDLE_MS), after a failed use or a use in which a statement
  // failed, when the call writes (`transaction`), when an exclusive policy
  // writer of this process asks, and whenever the pool needs its connection:
  // at the end of each use, and before it is used again, while other
  // requests wait for a connection (`waitingCount`), and when a new
  // transaction finds the pool full. A read transaction runs at READ COMMITTED, so each of
  // its statements sees what a new transaction would; what it shares beyond
  // a statement (the read models' per-transaction answers) rests on its
  // policy lock, which it holds until it is released, exactly as each of the
  // separate transactions held it.
  const callSessions = new WeakMap();
  const liveSessions = new Set();
  // Whether a connection should go back to the pool: requests are waiting
  // for one (pg-pool's queue), or none is idle and no more may be opened.
  function poolNeedsConnection() {
    return (
      pool.waitingCount > 0 ||
      (pool.idleCount === 0 && pool.totalCount >= pool.options.max)
    );
  }
  function retire(session) {
    session.retired = true;
    if (callSessions.get(session.scope) === session)
      callSessions.delete(session.scope);
    if (session.busy) return session.done;
    clearTimeout(session.timer);
    liveSessions.delete(session);
    session.release();
    return session.done;
  }
  function openSession(scope) {
    let release, opened;
    const released = new Promise((resolve) => (release = resolve));
    const ready = new Promise(
      (resolve, reject) => (opened = { resolve, reject }),
    );
    // Nobody may wait on a failed open but its first user.
    ready.catch(() => {});
    const session = {
      scope,
      ready,
      release,
      busy: false,
      retired: false,
      timer: undefined,
    };
    session.done = run(
      async (tx) => {
        opened.resolve(tx);
        await released;
      },
      { readOnly: true },
    ).then(
      () => {},
      (error) => {
        opened.reject(error);
        retire(session);
      },
    );
    callSessions.set(scope, session);
    liveSessions.add(session);
    scope.onEnd(() => retire(session));
    return session;
  }
  async function readShared(session, fn) {
    session.busy = true;
    clearTimeout(session.timer);
    let failed = false;
    let statementFailed = false;
    try {
      const tx = await session.ready;
      let value;
      try {
        value = await fn(tx);
      } catch (error) {
        throw storeError(error, "callback");
      } finally {
        statementFailed = tx[STATEMENT_FAILED]();
      }
      if (tx[UNSETTLED]()) throw new StoreError("transaction-unawaited-query");
      return value;
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      session.busy = false;
      if (
        failed ||
        statementFailed ||
        session.retired ||
        !session.scope.shares ||
        exclusive > 0 ||
        pool.waitingCount > 0
      ) {
        const done = retire(session);
        // A failed use rolls back before its error reaches the caller, as
        // its own transaction would have.
        if (failed) await done;
      } else {
        session.timer = setTimeout(() => retire(session), SHARED_READ_IDLE_MS);
        session.timer.unref?.();
      }
    }
  }
  function sharedRead(fn) {
    const scope = currentCallScope();
    if (!scope?.shares || exclusive > 0 || !pool || closed) return null;
    let session = callSessions.get(scope);
    if (session?.busy) return null;
    // Requests wait for a connection: the idle shared read gives its own
    // back, and this read takes its turn in its own transaction.
    if (pool.waitingCount > 0) {
      if (session && !session.retired) retire(session);
      return null;
    }
    if (!session || session.retired) session = openSession(scope);
    return readShared(session, fn);
  }
  // A readiness request's statements count like a transaction's (DG-336).
  const probe = (sql) => measureStatement(() => pool.query(sql));
  const store = {
    async ready() {
      if (!pool || closed) return false;
      try {
        await probe(
          "SELECT d.version,r.source_bytes,r.content_hash,s.token_hash,f.policy_revision,f.personal_owner_id FROM documents d JOIN revisions r ON r.id=d.head_revision_id CROSS JOIN sessions s CROSS JOIN folders f LIMIT 0",
        );
        await probe(
          "SELECT p.creation_xid,p.decision_comment,m.submitted_title,pub.title FROM proposals p CROSS JOIN proposal_display_metadata m CROSS JOIN publication_display_metadata pub LIMIT 0",
        );
        await probe(
          "SELECT tenant_id,actor_id,session_id,proof_digest,expires_at FROM move_previews LIMIT 0",
        );
        await probe(
          "SELECT proposal_id,proposal_version,approver_id FROM review_approval_receipts LIMIT 0",
        );
        await probe(
          "SELECT s.admin_version,s.atlas_administrator,s.suspended_at,s.last_sign_in_at,g.subject_id,g.revoked_at FROM subjects s CROSS JOIN administrator_grants g LIMIT 0",
        );
        await probe(
          "SELECT id,subject_id,secret_hash,expires_at,last_used_at,revoked_at,version,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids FROM api_keys LIMIT 0",
        );
        // Schema 10's triggers run with the runtime role's rights: every
        // suspension, forced sign-out and recorded loss of eligibility
        // updates api_keys, and every move preview reads it. Each privilege
        // is checked on its own; a comma list would accept any one of them.
        const keyGrant = await probe(
          "SELECT has_table_privilege(current_user,'public.api_keys','SELECT') AND has_table_privilege(current_user,'public.api_keys','INSERT') AND has_table_privilege(current_user,'public.api_keys','UPDATE') AS granted",
        );
        if (keyGrant.rows[0]?.granted !== true) return false;
        // Schema 161 (DG-400): provisioning tokens are created, read and
        // revoked by the administration and read and marked used by every
        // SCIM request; each privilege is checked on its own. Schema 163
        // (DG-617): a successful SCIM write records first_write_at.
        await probe(
          "SELECT id,tenant_id,name,prefix,secret_hash,created_by,created_at,expires_at,last_used_at,revoked_at,first_write_at FROM provisioning_tokens LIMIT 0",
        );
        const tokenGrant = await probe(
          "SELECT has_table_privilege(current_user,'public.provisioning_tokens','SELECT') AND has_table_privilege(current_user,'public.provisioning_tokens','INSERT') AND has_table_privilege(current_user,'public.provisioning_tokens','UPDATE') AS granted",
        );
        if (tokenGrant.rows[0]?.granted !== true) return false;
        // Schema 162 (DG-400): a SCIM deactivation inserts a directory
        // block, a reactivation deletes it, and sign-in reads it.
        await probe(
          "SELECT subject_id,tenant_id,token_id,blocked_at FROM subject_directory_blocks LIMIT 0",
        );
        const blockGrant = await probe(
          "SELECT has_table_privilege(current_user,'public.subject_directory_blocks','SELECT') AND has_table_privilege(current_user,'public.subject_directory_blocks','INSERT') AND has_table_privilege(current_user,'public.subject_directory_blocks','DELETE') AS granted",
        );
        if (blockGrant.rows[0]?.granted !== true) return false;
        // Schema 38: held directory tokens are read, stored and deleted,
        // and its triggers delete them on every suspension, forced sign-out
        // and recorded loss of eligibility with the runtime role's rights.
        const heldGrant = await probe(
          "SELECT has_table_privilege(current_user,'public.held_directory_tokens','SELECT') AND has_table_privilege(current_user,'public.held_directory_tokens','INSERT') AND has_table_privilege(current_user,'public.held_directory_tokens','DELETE') AND has_column_privilege(current_user,'public.held_directory_tokens','sealed','UPDATE') AS granted",
        );
        if (heldGrant.rows[0]?.granted !== true) return false;
        const coverage = await probe(
          "SELECT EXISTS(SELECT 1 FROM documents d LEFT JOIN document_manifest_seals s ON s.document_id=d.id WHERE s.document_id IS NULL) OR EXISTS(SELECT 1 FROM revisions r LEFT JOIN revision_manifest_seals s ON s.revision_id=r.id WHERE s.revision_id IS NULL) OR EXISTS(SELECT 1 FROM proposals p LEFT JOIN proposal_manifest_seals s ON s.proposal_id=p.id LEFT JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE s.proposal_id IS NULL OR m.proposal_id IS NULL) OR EXISTS(SELECT 1 FROM publications p LEFT JOIN publication_manifest_seals s ON s.publication_id=p.id LEFT JOIN publication_display_metadata m ON m.publication_id=p.id WHERE s.publication_id IS NULL OR m.publication_id IS NULL) AS missing",
        );
        if (coverage.rows[0]?.missing) return false;
        // DG-457: exactly this build's schema, or a newer one whose every
        // newer migration is marked add-only (schemaServable). The version is
        // passed explicitly, never left to the helpers' default, so this
        // module's own binding is the one that decides (DG-496). The mark is
        // read through to_jsonb so a table the migrator has not yet given
        // the rollback column still answers (every newer row then counts as
        // unmarked).
        const result = await probe(
          `SELECT ${schemaStateColumns(SUPPORTED_SCHEMA_VERSION)},(SELECT epoch FROM policy_state WHERE singleton=true) AS epoch,(SELECT sequence FROM event_clock WHERE singleton=true) AS sequence`,
        );
        return (
          schemaServable(result.rows[0] ?? {}, SUPPORTED_SCHEMA_VERSION) &&
          result.rows[0]?.epoch != null &&
          result.rows[0]?.sequence != null
        );
      } catch {
        return false;
      }
    },
    /**
     * DG-531: only the schema part of `ready()`, in one statement: true when
     * this build can serve the database's schema now (schemaServable). The
     * background writers (the feedback filing worker, the daily jobs) ask it
     * before each run, so a replica an upgrade's fence missed writes nothing
     * on a schema it cannot serve. It skips `ready()`'s grant and coverage
     * probes, which scan whole tables; `/health/ready` keeps `ready()`. Any
     * failure answers false.
     */
    async schemaServableNow() {
      if (!pool || closed) return false;
      try {
        const result = await probe(
          `SELECT ${schemaStateColumns(SUPPORTED_SCHEMA_VERSION)}`,
        );
        return schemaServable(result.rows[0] ?? {}, SUPPORTED_SCHEMA_VERSION);
      } catch {
        return false;
      }
    },
    /**
     * `bounds`, optional: `{ lockMs, statementMs }` (each 1 to 60000) replace
     * the pool's lock and statement timeouts for this transaction only,
     * from its first statement on (`read` too: DG-216's comment search).
     */
    async read(fn, { bounds } = {}) {
      const once = () => {
        if (!bounds) {
          const shared = sharedRead(fn);
          if (shared) return shared;
        }
        return run(fn, { readOnly: true, bounds });
      };
      // DG-601: a read that met a named statement whose result changed is
      // read once more, in a new transaction: its connection was discarded
      // (PREPARED_STATEMENT_LOST), so the next one prepares it afresh.
      try {
        return await once();
      } catch (error) {
        if (!planChanged(error)) throw error;
        return once();
      }
    },
    /**
     * `genericPlans`, optional (DG-602): the transaction runs its named
     * statements on their cached generic plans (`plan_cache_mode` set to
     * `force_generic_plan` for this transaction only, with its policy lock).
     * For a hot path whose statements were each checked to run as fast on
     * the generic plan as on a custom one; it changes cost only, never an
     * answer.
     */
    async transaction(
      fn,
      {
        policyMutation = false,
        registry = false,
        bounds,
        genericPlans = false,
      } = {},
    ) {
      if (typeof genericPlans !== "boolean")
        throw new StoreError("invalid-input");
      // A call that writes first ends its shared read: its policy lock would
      // hold off the write's own exclusive one, and the write's reads must
      // not answer from before it.
      const scope = currentCallScope();
      const session = scope && callSessions.get(scope);
      // (A write inside the shared read's own callback cannot wait for it;
      // the shared read then ends after that callback.)
      if (session) {
        const done = retire(session);
        if (!session.busy) await done;
      }
      return run(fn, { policyMutation, registry, bounds, genericPlans });
    },
    /**
     * Resolves once no transaction of this process waits for or holds the
     * policy row exclusively (production incident 2026-11-07). Background
     * work calls it between its transactions to let such writers go first.
     */
    exclusiveIdle,
    async close() {
      closed = true;
      await Promise.all([pool?.end(), policyPool?.end()]);
    },
  };
  return store;
}
