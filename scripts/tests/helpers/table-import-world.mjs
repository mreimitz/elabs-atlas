/**
 * DG-592: the import services for real (authentication, policy, limits, leases) over the policy
 * fixture's people and folders, with a store in memory. The store's transactions run one after
 * another and are undone when they fail, and only StoreErrors leave it, as in PostgreSQL
 * (`storeError`). Clock, timers and the worker are the test's.
 */
import { randomUUID } from "node:crypto";
import { storeError } from "../../../server/managed/store-errors.mjs";
import {
  PLANNING_TIMES,
  createTableImportServices,
} from "../../../server/managed/table-import-services.mjs";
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
    if (!row || row.state !== state) return null;
    Object.assign(row, structuredClone(values));
    return row;
  };
  const over = (row, now) => row.expiresAt <= now;
  /** Whether the lease of a planning import holds. */
  const held = (id, now) => {
    const row = db.imports.get(id);
    return Boolean(row) && row.leaseUntil > now && !over(row, now);
  };
  return {
    lockStarts: async () => {},
    get: async (key) => facts(found(key)),
    lock: async (key) => facts(found(key)),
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
              (row.state === "planning" && row.leaseUntil > now)),
        )
        .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
      const sum = (rows) =>
        rows
          .filter((row) => row.state !== "failed" && !over(row, now))
          .reduce((total, row) => total + row.byteSize, 0);
      // What is left of finished imports until the clean-up has been there.
      const left = (mine) =>
        all
          .filter(
            (row) =>
              (mine || row.createdBy !== createdBy) &&
              (row.state === "failed" || over(row, now)),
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
        (row) => row.state === "planning" && row.leaseUntil > now,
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
      return row && row.state !== "failed"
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
      if (!(row?.state === "planning" && row.leaseUntil <= now)) return false;
      return Boolean(
        change(id, "planning", {
          state: "failed",
          error,
          leaseUntil: null,
          stage: null,
          finishedAt: now,
          expiresAt,
        }),
      );
    },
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
        row.state !== "planning" ||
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
    async removeGone({ now, parts, except = [], onFound = () => {} }) {
      if (db.refuseClean) throw new Error(`no time for ${db.refuseClean}`);
      const [gone] = [...db.imports.values()]
        .filter(
          (row) =>
            !except.includes(row.id) &&
            ((over(row, now) &&
              (row.state !== "planning" || row.leaseUntil <= now)) ||
              (row.state === "failed" && db.parts.get(row.id).size > 0)),
        )
        .sort((a, b) =>
          a.expiresAt === b.expiresAt ? 0 : a.expiresAt < b.expiresAt ? -1 : 1,
        );
      if (!gone) return null;
      onFound(gone.id);
      if (db.stuck.has(gone.id)) throw new Error(`no end of ${gone.fileName}`);
      const stored = db.parts.get(gone.id);
      const numbers = [...stored.keys()].sort((a, b) => a - b).slice(0, parts);
      for (const number of numbers) stored.delete(number);
      const removed = over(gone, now) && numbers.length < parts;
      if (removed) {
        db.parts.delete(gone.id);
        db.imports.delete(gone.id);
      } else if (over(gone, now))
        Object.assign(gone, {
          expiresAt: gone.createdAt,
          idempotencyKey: null,
        });
      db.steps.push({ id: gone.id, parts: numbers.length, removed });
      return { parts: numbers.length, removed };
    },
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

/** `signedInMs`: how long a person's sign-in check holds. */
export function importWorld({
  limits = {},
  startWorker,
  tableLimits,
  signedInMs = 10 * 60_000,
} = {}) {
  const { ids, facts, actors } = identified();
  const clock = { now: NOW };
  const db = {
    imports: new Map(),
    parts: new Map(),
    /** What each step of the clean-up did: `{ id, parts, removed }`. */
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
      const before = structuredClone({ imports: db.imports, parts: db.parts });
      const tx = {
        policyEpoch: 9,
        canWrite: () => true,
        write: () => {},
        sessions: {
          getValid: async ({ id }) =>
            db.revoked.has(id) ? null : { id, subjectId: id },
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
        tableImports: tableImports(db),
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
          return { ...now, readRemaining: {} };
        },
      },
      importLimits: limits,
      ...(tableLimits ? { tableLimits } : {}),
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
