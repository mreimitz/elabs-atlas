/**
 * DG-592: the import services for real (authentication, policy, limits, leases) over the policy
 * fixture's people and folders, with a store in memory. The store's transactions run one after
 * another and are undone when they fail, and only StoreErrors leave it, as in PostgreSQL
 * (`storeError`). Clock, timers and the worker are the test's. The workbook itself is a double
 * (`prepareImportedWorkbook`); the stores its rows wait in are kept by `waitingStores`.
 */
import { randomUUID } from "node:crypto";
import { storeError } from "../../../server/managed/store-errors.mjs";
import {
  PLANNING_TIMES,
  createTableImportServices,
} from "../../../server/managed/table-import-services.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../../server/managed/table-rows.mjs";
import { NOW, fixture } from "../managed-policy-fixtures.mjs";

const iso = (ms) => new Date(ms).toISOString();

/** The fixture with a UUID in place of every name of a person, a folder and the tenant. */
function identified() {
  const base = fixture();
  const ids = Object.fromEntries(
    ["T", ...Object.keys(base.actors), ...Object.keys(base.facts.folders)].map(
      (name) => [name, randomUUID()],
    ),
  );
  const named = (value) => {
    if (typeof value === "string")
      return Object.hasOwn(ids, value) ? ids[value] : value;
    if (Array.isArray(value)) return value.map(named);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, one]) => [
        Object.hasOwn(ids, key) ? ids[key] : key,
        // Its values are words of the policy ("restricted"), not a folder's name.
        key === "accessMode" ? one : named(one),
      ]),
    );
  };
  const actors = Object.fromEntries(
    Object.entries(base.actors).map(([name, one]) => [name, named(one)]),
  );
  return { ids, facts: named(base.facts), actors };
}

/** `tx.tableImports` in memory: the SQL of repositories/table-imports.mjs, in words. */
function tableImports(db) {
  const found = ({ id, createdBy, now }) => {
    const row = db.imports.get(id);
    return row && row.createdBy === createdBy && row.expiresAt > now
      ? row
      : null;
  };
  const facts = (row) => {
    if (!row) return null;
    const { plan: _plan, idempotencyKey: _key, ...rest } = row;
    return structuredClone(rest);
  };
  const change = (id, state, values) => {
    const row = db.imports.get(id);
    if (!row || ![state].flat().includes(row.state)) return null;
    Object.assign(row, structuredClone(values));
    return row;
  };
  const over = (row, now) => row.expiresAt <= now;
  const working = (row) => ["planning", "committing"].includes(row.state);
  const ended = (row) => ["failed", "done"].includes(row.state);
  const waiting = (id) =>
    [...db.stores.values()].filter((one) => one.importId === id);
  /** Whether the lease of an import that is worked on holds. */
  const held = (id, now) => {
    const row = db.imports.get(id);
    return Boolean(row) && row.leaseUntil > now && !over(row, now);
  };
  return {
    lockStarts: async () => {},
    get: async (key) => facts(found(key)),
    async lock(key) {
      // What another transaction committed while this one waited for the row.
      const before = db.beforeLock;
      db.beforeLock = null;
      before?.(key);
      return facts(found(key));
    },
    plan: async (key) => structuredClone(found(key)?.plan ?? null),
    byKey: async ({ createdBy, idempotencyKey, now }) =>
      facts(
        [...db.imports.values()].find(
          (row) =>
            row.createdBy === createdBy &&
            row.idempotencyKey === idempotencyKey &&
            row.expiresAt > now,
        ),
      ),
    async create(input) {
      const row = {
        ...input,
        receivedBytes: 0,
        state: "uploading",
        leaseUntil: null,
        stage: null,
        rowsRead: 0,
        rowsCompared: 0,
        error: null,
        finishedAt: null,
        plan: null,
        commitKey: null,
        commitFingerprint: null,
        rowsWritten: 0,
        result: null,
      };
      db.imports.set(row.id, row);
      db.parts.set(row.id, new Map());
      return facts(row);
    },
    async usage({ createdBy, now }) {
      const all = [...db.imports.values()];
      const open = all
        .filter(
          (row) =>
            row.createdBy === createdBy &&
            row.expiresAt > now &&
            (row.state === "uploading" ||
              (working(row) && row.leaseUntil > now)),
        )
        .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
      const sum = (rows) =>
        rows
          .filter((row) => !ended(row) && !over(row, now))
          .reduce((total, row) => total + row.byteSize, 0);
      // What is left of finished imports until the clean-up has been there.
      const left = (mine) =>
        all
          .filter(
            (row) =>
              (mine || row.createdBy !== createdBy) &&
              (ended(row) || over(row, now)),
          )
          .flatMap((row) => [...db.parts.get(row.id).values()])
          .reduce((total, one) => total + one.bytes.length, 0);
      return {
        unfinished: open.length,
        newest: open[0] ? { id: open[0].id, folderId: open[0].folderId } : null,
        bytes: sum(all.filter((row) => row.createdBy === createdBy)),
        allBytes: sum(all) + left(false),
        stored: sum(all) + left(true),
      };
    },
    countPlanning: async ({ now }) =>
      [...db.imports.values()].filter(
        (row) => working(row) && row.leaseUntil > now,
      ).length,
    partHash: async ({ id, number }) =>
      db.parts.get(id)?.get(number)?.contentHash ?? null,
    async addPart({ id, number, contentHash, bytes, expiresAt }) {
      db.parts.get(id).set(number, { contentHash, bytes: Buffer.from(bytes) });
      const { receivedBytes } = db.imports.get(id);
      return facts(
        change(id, "uploading", {
          receivedBytes: receivedBytes + bytes.length,
          expiresAt,
        }),
      );
    },
    async parts({ id }) {
      const parts = db.parts.get(id) ?? new Map();
      return {
        numbers: [...parts.keys()].sort((a, b) => a - b),
        bytes: [...parts.values()].reduce((n, one) => n + one.bytes.length, 0),
      };
    },
    async part({ number, ...key }) {
      const row = found(key);
      return row && !ended(row)
        ? (db.parts.get(row.id).get(number)?.bytes ?? null)
        : null;
    },
    beginPlanning: async ({ id, leaseUntil, expiresAt }) =>
      facts(
        change(id, "uploading", {
          state: "planning",
          stage: "reading",
          leaseUntil,
          expiresAt,
        }),
      ),
    progress: async ({ id, now, ...values }) =>
      held(id, now) && Boolean(change(id, "planning", values)),
    async finish({ id, plan, error, finishedAt, expiresAt }) {
      const ready = error === undefined;
      if (ready && db.refusePlans) {
        const failure = new Error("check constraint");
        failure.code = "23514";
        throw failure;
      }
      if (!held(id, finishedAt)) return false;
      return Boolean(
        change(id, "planning", {
          state: ready ? "ready" : "failed",
          plan: ready ? plan : null,
          error: ready ? null : error,
          leaseUntil: null,
          stage: null,
          finishedAt,
          expiresAt,
        }),
      );
    },
    async interrupt({ id, error, now, expiresAt }) {
      const row = db.imports.get(id);
      if (!row || !working(row) || row.leaseUntil > now) return false;
      return Boolean(
        change(id, row.state, {
          state: "failed",
          error,
          plan: null,
          leaseUntil: null,
          stage: null,
          finishedAt: now,
          expiresAt,
        }),
      );
    },
    beginCommit: async ({ id, key, fingerprint, leaseUntil, expiresAt }) =>
      facts(
        change(id, "ready", {
          state: "committing",
          stage: "writing",
          commitKey: key,
          commitFingerprint: fingerprint,
          leaseUntil,
          expiresAt,
        }),
      ),
    async writing({ id, rows, now, leaseUntil, expiresAt }) {
      if (!held(id, now)) return false;
      const rowsWritten = db.imports.get(id).rowsWritten + rows;
      return Boolean(
        change(id, "committing", { rowsWritten, leaseUntil, expiresAt }),
      );
    },
    done: async ({ id, result, finishedAt, expiresAt }) =>
      held(id, finishedAt) &&
      Boolean(
        change(id, "committing", {
          state: "done",
          result,
          plan: null,
          fileName: null,
          leaseUntil: null,
          stage: null,
          finishedAt,
          expiresAt,
        }),
      ),
    giveUp: async ({ id, error, finishedAt, expiresAt }) =>
      held(id, finishedAt) &&
      Boolean(
        change(id, "committing", {
          state: "failed",
          error,
          plan: null,
          leaseUntil: null,
          stage: null,
          finishedAt,
          expiresAt,
        }),
      ),
    erasedSince: async ({ at }) => db.erasures.some((one) => one > at),
    async retire({ id, createdBy }) {
      const row = db.imports.get(id);
      if (row?.createdBy !== createdBy) return false;
      Object.assign(row, { expiresAt: row.createdAt, idempotencyKey: null });
      return true;
    },
    async release({ id, createdBy, now }) {
      const row = db.imports.get(id);
      if (
        row?.createdBy !== createdBy ||
        !working(row) ||
        !over(row, now) ||
        row.leaseUntil <= row.createdAt
      )
        return false;
      row.leaseUntil = row.createdAt;
      return true;
    },
    async freeKey({ createdBy, idempotencyKey, now }) {
      for (const row of db.imports.values())
        if (
          row.createdBy === createdBy &&
          row.idempotencyKey === idempotencyKey &&
          over(row, now)
        )
          row.idempotencyKey = null;
    },
    async removeGone({ now, parts, rows, except = [], onFound = () => {} }) {
      if (db.refuseClean) throw new Error(`no time for ${db.refuseClean}`);
      const [gone] = [...db.imports.values()]
        .filter(
          (row) =>
            !except.includes(row.id) &&
            ((over(row, now) && (!working(row) || row.leaseUntil <= now)) ||
              (ended(row) &&
                (db.parts.get(row.id).size > 0 || waiting(row.id).length > 0))),
        )
        .sort((a, b) =>
          a.expiresAt === b.expiresAt ? 0 : a.expiresAt < b.expiresAt ? -1 : 1,
        );
      if (!gone) return null;
      onFound(gone.id);
      if (db.stuck.has(gone.id)) throw new Error(`no end of ${gone.fileName}`);
      let entries = 0;
      for (const one of waiting(gone.id))
        entries += one.rows.splice(0, rows - entries).length;
      if (entries < rows)
        for (const one of waiting(gone.id)) db.stores.delete(one.id);
      const stored = db.parts.get(gone.id);
      const numbers =
        entries < rows
          ? [...stored.keys()].sort((a, b) => a - b).slice(0, parts)
          : [];
      for (const number of numbers) stored.delete(number);
      const removed =
        over(gone, now) && entries < rows && numbers.length < parts;
      if (removed) {
        db.parts.delete(gone.id);
        db.imports.delete(gone.id);
        db.importLinks.delete(gone.id);
      } else if (over(gone, now))
        Object.assign(gone, {
          expiresAt: gone.createdAt,
          idempotencyKey: null,
        });
      db.steps.push({
        id: gone.id,
        rows: entries,
        parts: numbers.length,
        removed,
      });
      return { rows: entries, parts: numbers.length, removed };
    },
  };
}

/** `tx.tableImportLinks` in memory: the SQL of repositories/table-import-links.mjs, in words. */
function tableImportLinks(db) {
  return {
    async replace({ importId, tokenHash, since, ...link }) {
      for (const [id, one] of db.importLinks)
        if (one.now <= since) db.importLinks.delete(id);
      db.importLinks.set(
        importId,
        structuredClone({ importId, tokenHash, ...link }),
      );
    },
    async find({ tokenHash, now }) {
      db.linkReads += 1;
      const link = [...db.importLinks.values()].find(
        (one) => one.tokenHash === tokenHash && one.expiresAt > now,
      );
      const row = link && db.imports.get(link.importId);
      if (
        row?.createdBy !== link?.subjectId ||
        row?.state !== "uploading" ||
        !(row.expiresAt > iso(+now))
      )
        return null;
      const { importId, tenantId, subjectId, apiKeyId, actor } = link;
      return {
        ...{ importId, tenantId, subjectId, apiKeyId, folderId: row.folderId },
        actor: JSON.parse(JSON.stringify(actor)),
      };
    },
    end: async ({ importId }) => void db.importLinks.delete(importId),
  };
}

/** `tx.query` for the three waiting-store writes of table-rows.mjs: their SQL, in words. */
function waitingStores(db) {
  const committing = (importId, actorId) => {
    const row = db.imports.get(importId);
    return row?.createdBy === actorId && row.state === "committing";
  };
  const all = () =>
    [...db.stores.values()].reduce((sum, one) => sum + one.rows.length, 0);
  return async function query(given, values) {
    const text = typeof given === "string" ? given : given.text;
    if (db.failures.length) {
      const failure = new Error("the database asks again");
      failure.code = db.failures.shift();
      throw failure;
    }
    if (text.startsWith("INSERT INTO table_stores")) {
      const [importId, actorId, ids] = values;
      if (!committing(importId, actorId)) return { rows: [] };
      for (const id of ids)
        db.stores.set(id, { id, importId, documentId: null, rows: [] });
      return { rows: ids.map((id) => ({ id })) };
    }
    if (text.startsWith("WITH s AS MATERIALIZED")) {
      const [storeId, importId, actorId, rows, count, links] = values;
      const [, , , , , , widest, perTable, perStore, perWorkspace] = values;
      const store = db.stores.get(storeId);
      if (store?.importId !== importId || !committing(importId, actorId))
        return { rows: [{ chk: null, applied: 0 }] };
      const more = JSON.parse(rows);
      const sizes = more.map(({ cells }) => JSON.stringify(cells).length);
      const chk = {
        n: more.length,
        widest: Math.max(0, ...sizes),
        row_count: store.rows.length,
        bytes_after: sizes.reduce((sum, one) => sum + one, 0),
        workspace_rows: all() + db.otherRows,
      };
      if (
        chk.n !== count ||
        chk.widest > widest ||
        chk.row_count + count > perTable ||
        chk.bytes_after > perStore ||
        chk.workspace_rows + count > perWorkspace
      )
        return { rows: [{ chk, applied: 0 }] };
      store.rows.push(...more);
      for (const link of JSON.parse(links)) db.links.push({ storeId, ...link });
      return { rows: [{ chk, applied: 1 }] };
    }
    if (text.startsWith("SELECT st.id")) {
      const held = [...db.stores.values()].filter(
        (one) => one.importId === values[0],
      );
      return {
        rows: held.map(({ id }) => ({
          id,
          workspace_rows: all() + db.otherRows,
        })),
      };
    }
    if (text.startsWith("UPDATE table_stores st SET kind='table'")) {
      const [importId, actorId, storeIds, documentIds] = values;
      if (!committing(importId, actorId)) return { rows: [] };
      return {
        rows: storeIds.flatMap((id, at) => {
          const store = db.stores.get(id);
          if (store?.importId !== importId) return [];
          Object.assign(store, { importId: null, documentId: documentIds[at] });
          return [{ id }];
        }),
      };
    }
    throw new Error(`no such statement here: ${text.slice(0, 60)}`);
  };
}

/** A worker the test ends: `worker.options`, `worker.end(outcome)`, `worker.stopped`. */
function handWorker(started) {
  return (options) => {
    let settle;
    const worker = {
      options,
      stopped: false,
      done: new Promise((resolve) => {
        settle = resolve;
      }),
      end: (outcome) => settle(outcome),
      stop() {
        worker.stopped = true;
        settle({ stopped: true });
      },
    };
    started.push(worker);
    return worker;
  };
}

/** `signedInMs`: how long a person's sign-in check holds. `linkLimiter`: that of upload links. */
export function importWorld({
  limits = {},
  startWorker,
  tableLimits,
  signedInMs = 10 * 60_000,
  linkLimiter,
} = {}) {
  const { ids, facts, actors } = identified();
  const clock = { now: NOW };
  const db = {
    imports: new Map(),
    parts: new Map(),
    /** Upload links by import, and how often one was looked for. */
    importLinks: new Map(),
    linkReads: 0,
    /** Personal API keys by id, as their rows are. */
    apiKeys: new Map(),
    /** Events of the store: `access.revoked`. */
    outbox: [],
    /** Runs once, when an import's row is locked next. */
    beforeLock: null,
    /** Waiting stores and those handed over: `{ id, importId, documentId, rows }`. */
    stores: new Map(),
    links: [],
    /** The workbooks made: `{ id, folderId, title, tables }`. */
    workbooks: [],
    /** The times of erasures in the workspace. */
    erasures: [],
    /** Rows of other tables in the workspace. */
    otherRows: 0,
    /** Codes the next statements about stores fail with, one each. */
    failures: [],
    /** What each step of the clean-up did: `{ id, rows, parts, removed }`. */
    steps: [],
    /** Words for an error every step of the clean-up ends with, or null. */
    refuseClean: null,
    /** Imports whose deletion fails. */
    stuck: new Set(),
    refusePlans: false,
    revoked: new Set(),
    transactions: 0,
  };
  const workers = [];
  const events = [];
  const ticks = new Set();
  let queue = Promise.resolve();
  const transact = (fn) => {
    const run = queue.then(async () => {
      db.transactions += 1;
      const { imports, parts, stores, links, workbooks, importLinks } = db;
      const before = structuredClone({
        imports,
        parts,
        stores,
        links,
        workbooks,
        importLinks,
      });
      const tx = {
        policyEpoch: 9,
        canWrite: () => true,
        write: () => {},
        sessions: {
          getValid: async ({ id }) =>
            db.revoked.has(id) ? null : { id, subjectId: id },
          revokeSubject: async ({ subjectId }) =>
            void db.revoked.add(subjectId),
        },
        readModels: {
          withMetadataBudget: () => ({
            metadataConsumption: () => ({ total: 0 }),
            subjects: {
              get: async (key) => {
                const id = key?.id ?? key;
                const one = Object.values(actors).find((a) => a.id === id);
                return { id, tenantId: ids.T, objectId: one.objectId };
              },
            },
          }),
        },
        apiKeys: {
          async getValid({ id, version, now }) {
            const key = db.apiKeys.get(id);
            return key?.version === version &&
              !db.revoked.has(id) &&
              key.expiresAt > iso(+now)
              ? structuredClone(key)
              : null;
          },
          bindAudit: async () => {},
          // What the key's own authentication reads and writes (managed-api-keys.test.mjs).
          find: async ({ id }) => structuredClone(db.apiKeys.get(id) ?? null),
          async recordUse({ id, version, now, evidence }) {
            const key = db.apiKeys.get(id);
            if (key?.version !== version || db.revoked.has(id)) return null;
            key.lastUsedAt = iso(+now);
            if (
              evidence &&
              iso(+evidence.checkedAt) >= key.eligibilityCheckedAt
            )
              Object.assign(key, {
                eligibilityCheckedAt: iso(+evidence.checkedAt),
                eligibilityIdentityVersion: evidence.identityVersion,
                eligibilityGroupIds: [...evidence.groupIds],
              });
            return structuredClone(key);
          },
          async revokeAll({ subjectId, now }) {
            for (const key of db.apiKeys.values())
              if (key.subjectId === subjectId) {
                key.revokedAt = iso(+now);
                db.revoked.add(key.id);
              }
          },
        },
        outbox: { enqueue: (event) => db.outbox.push(event) },
        subjects: {
          async get(id) {
            const one = Object.values(actors).find((a) => a.id === id);
            return {
              ...{ id, tenantId: ids.T, objectId: one.objectId },
              suspendedAt: null,
            };
          },
        },
        tableImports: tableImports(db),
        tableImportLinks: tableImportLinks(db),
        query: waitingStores(db),
      };
      try {
        return await fn(tx);
      } catch (error) {
        Object.assign(db, before);
        throw storeError(error);
      }
    });
    queue = run.catch(() => {});
    return run;
  };
  const store = { read: transact, transaction: transact };
  const services = () =>
    createTableImportServices({
      store,
      tenantId: ids.T,
      clock: () => clock.now,
      factsLoader: {
        async load(_tx, { actor }) {
          const now = structuredClone(facts);
          const { verifiedAt, expiresAt, writableUntil } = actor;
          for (const one of Object.values(now.subjects))
            Object.assign(one, { verifiedAt, expiresAt, writableUntil });
          if (actor.credential) {
            const { groupIds, identityVersion } = actor;
            Object.assign(now.subjects[actor.id], {
              groupIds,
              identityVersion,
            });
          }
          return { ...now, readRemaining: {} };
        },
      },
      importLimits: limits,
      origin: "https://atlas.example.test",
      linkLimiter,
      tableLimits: { ...TABLE_LIMIT_DEFAULTS, ...tableLimits },
      prepareImportedWorkbook({ title, tables }) {
        const named = tables.map(({ key }) => ({
          key,
          id: randomUUID(),
          title: key,
        }));
        return {
          tables: named,
          async make(_tx, { actor, folderId, requestId }) {
            const id = randomUUID();
            const ownerId = actor.id;
            db.workbooks.push({ id, ownerId, folderId, title, requestId });
            return id;
          },
        };
      },
      logger: (event) => events.push(event),
      startWorker: startWorker ?? handWorker(workers),
      timers: {
        setInterval(run, every) {
          const tick = { run, every };
          ticks.add(tick);
          return tick;
        },
        clearInterval: (tick) => ticks.delete(tick),
      },
    });
  /** The person as signed in now; their session's id is their own. */
  const person = (name, lasts = signedInMs) => ({
    ...actors[name],
    sessionId: actors[name].id,
    verifiedAt: clock.now - 10,
    expiresAt: clock.now + lasts,
    writableUntil: clock.now + lasts,
  });
  /** The person with a personal API key made now: an assistant's request. */
  const withKey = (name, { groupIds = [], lasts = signedInMs } = {}) => {
    const key = {
      id: randomUUID(),
      tenantId: ids.T,
      subjectId: actors[name].id,
      createdAt: iso(clock.now - 10),
      expiresAt: iso(clock.now + 24 * 60 * 60_000),
      version: "1",
      eligibilityCheckedAt: iso(clock.now - 10),
      eligibilityIdentityVersion: "1",
      eligibilityGroupIds: groupIds,
      subjectSuspendedAt: null,
      subjectEligibilityRevokedAt: null,
    };
    db.apiKeys.set(key.id, key);
    return {
      ...person(name, lasts),
      groupIds,
      credential: "api-key",
      sessionId: key.id,
      sessionVersion: key.version,
    };
  };
  return {
    ids,
    facts,
    store,
    db,
    clock,
    workers,
    events,
    ticks,
    services,
    imports: services(),
    person,
    withKey,
    iso,
    /** Gives `name` the role in the team folder, or none. */
    role(name, role) {
      const grants = facts.grants[ids.team].filter(
        (one) => one.principal.objectId !== actors[name].objectId,
      );
      if (role)
        grants.push({
          principal: {
            tenantId: ids.T,
            type: "user",
            objectId: actors[name].objectId,
          },
          role,
        });
      facts.grants[ids.team] = grants;
    },
    signOut: (name) => db.revoked.add(actors[name].id),
    /** Moves the clock on, a tick of the import's timer at a time. */
    async advance(ms) {
      for (let left = ms; left > 0; left -= PLANNING_TIMES.tickMs) {
        clock.now += Math.min(left, PLANNING_TIMES.tickMs);
        await Promise.all([...ticks].map((tick) => tick.run()));
      }
    },
  };
}
