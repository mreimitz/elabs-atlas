// DG-582: the load harness for "Sharing changes get their turn under load". It drives the real
// hosted store and services, not raw SQL: saves go through the composed write adapter
// (`writes.saveRevision`, the route's own call into the content services), sharing changes through
// `writes.setFolderGrants` (the folder services' policy mutation, `policy_state FOR UPDATE`). What
// it leaves out, as the research measurement did (RS-45 study 2, section 4): HTTP and the identity
// transaction before each request (sessions are stored rows the services recheck), and the network,
// which it simulates by delaying every statement by a round trip (2.2 ms by default, as measured in
// production) on the PostgreSQL driver itself.
//
// One "load node" is one server process: its own store, its own pool (the production default of 10
// connections and the default timeouts) and its own composed services. `measureSharingUnderLoad`
// runs a node in this process and, for two or more processes, the others as child processes
// (sharing-load-worker.mjs) against the same database. Saves are either a steady paced stream (a
// rate per second, split evenly over the processes) or N typists who each save their own document
// again as soon as the last save returned. Sharing changes run one after another while the saves
// go on, alternating between the processes, and each toggles a reader grant on the folder every
// saved document lives in.
//
// Reports: sharing changes succeeded and refused (with each refusal's code, store stage and
// PostgreSQL cause), the median and slowest sharing change, saves offered, done, refused and
// skipped (no document free for a paced save), and the database round trips of each save
// (the request cost the access log reports, `dbStatements`), alone and under load.
import { fork } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../../server/managed/composition.mjs";
import { aggregateEtag } from "../../../server/managed/preconditions.mjs";
import {
  requestCost,
  withRequestCost,
} from "../../../server/managed/request-cost.mjs";
import { migrateManaged } from "../../migrate-managed.mjs";
import {
  configInput,
  tenantId,
} from "../../tests/helpers/identity-harness.mjs";

/** The simulated round trip to the database, as measured in production (RS-45 study 2). */
export const DEFAULT_RTT_MS = 2.2;
/** The item's bound on one sharing change under load. */
export const SHARING_LIMIT_MS = 2000;

const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (value) => createHash("sha256").update(value).digest("hex");
const round = (value) => Math.round(value * 10) / 10;
export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return round(
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))],
  );
}

// --- the simulated round trip, on the driver every store of this process uses
const roundTrip = { ms: 0 };
let driverPatched = false;
function patchDriver() {
  if (driverPatched) return;
  driverPatched = true;
  const original = pg.Client.prototype.query;
  pg.Client.prototype.query = function delayed(...args) {
    // Callback style (pool internals) and submittables (cursors) pass through unchanged.
    if (
      !roundTrip.ms ||
      typeof args.at(-1) === "function" ||
      typeof args[0]?.submit === "function"
    )
      return original.apply(this, args);
    const half = roundTrip.ms / 2;
    return (async () => {
      await nap(half);
      try {
        return await original.apply(this, args);
      } finally {
        await nap(half);
      }
    })();
  };
}

/** What a refused call tells: its code, the store stage and the PostgreSQL cause. */
function refusal(error) {
  return {
    code: error?.code ?? error?.name ?? "error",
    stage: error?.stage ?? null,
    cause: error?.cause?.code ?? null,
    message: error?.code ? undefined : String(error?.message ?? error),
  };
}
const refusalKey = (r) =>
  [r.code, r.stage, r.cause].filter(Boolean).join("/") || "error";

/**
 * A scratch database in the PostgreSQL that `adminUrl` reaches (loopback only), migrated to the
 * current schema. Returns `{ url, drop }`; `drop` removes it.
 */
export async function createLoadDatabase(adminUrl) {
  const admin = new URL(adminUrl);
  if (admin.hostname !== "127.0.0.1")
    throw new Error("The load harness runs against a loopback database only");
  const name = `atlas_load_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  return {
    url: url.href,
    async drop() {
      const c = new pg.Client({ connectionString: adminUrl });
      await c.connect();
      try {
        await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await c.end();
      }
    },
  };
}

const diagram = (n) =>
  `diagram: "1"\nnodes:\n  - id: save${n}\n  - id: fixed\nedges: []\n`;
const selection = (person) => ({
  type: "user",
  tenantId,
  objectId: person.objectId,
});

/**
 * One server process: a store with its own pool and the composed hosted services over it.
 * `seed` writes the fixture (people with stored sessions, one restricted folder, documents);
 * `use` loads a fixture's document state; `start`/`stop` run saves; `share` makes one sharing
 * change; `aloneCost` measures saves one at a time; `close` ends everything this node opened.
 */
export async function openLoadNode({ url }) {
  patchDriver();
  const store = createPostgresStore({ connectionString: url, ssl: false });
  // Directory answers for every person of the fixture, from memory.
  const evidence = new Map();
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: configInput,
      cursorKeys: `it:${Buffer.alloc(32, 58).toString("base64url")}`,
    },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no identity provider in the load harness");
      },
      directory: {
        operationTimeoutMs: 1000,
        async inspect(objectId) {
          const e = evidence.get(objectId);
          return e ? { ...e, verifiedAt: Date.now() - 1 } : undefined;
        },
        async inspectGroup() {
          return undefined;
        },
      },
    },
  });
  const writes = composed.dependencies.writes;
  if (!writes?.saveRevision || !writes?.setFolderGrants)
    throw new Error("The composed services have no write adapter");
  let fixture = null;
  let mine = [];
  const docs = new Map();
  let stats = null;
  let running = false;
  let timer = null;
  const inflight = new Set();
  let counter = 0;

  const fresh = (person) => {
    // One reading of the clock: a session writable past its end is refused.
    const now = Date.now();
    return {
      ...person,
      verifiedAt: now - 1,
      expiresAt: now + 3_600_000,
      writableUntil: now + 3_600_000,
    };
  };
  function remember(people) {
    for (const p of people)
      evidence.set(p.objectId, {
        tenantId,
        objectId: p.objectId,
        displayName: p.displayName,
        eligible: true,
        complete: true,
        groupIds: [],
        identityVersion: "1",
        expiresAt: Date.now() + 3_600_000,
      });
  }
  async function readDocument(id) {
    const record = await store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
    return {
      head: record.headRevisionId,
      etag: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: String(record.version),
      }),
    };
  }
  async function save(doc, actor) {
    doc.busy = true;
    const n = ++counter;
    const started = performance.now();
    try {
      const [result, cost] = await withRequestCost(async () => {
        const value = await writes.saveRevision({
          actor: fresh(actor),
          documentId: doc.id,
          input: {
            expectedRevisionId: doc.head,
            yaml: diagram(n),
            schemaVersion: "1",
            summary: "load",
          },
          ifMatch: doc.etag,
          requestId: randomUUID(),
        });
        return [value, requestCost()];
      });
      doc.etag = result.etag;
      // The answer is the saved revision (revisionDto): its id is the new head.
      if (result.value?.documentId !== doc.id || !result.value?.id)
        throw new Error("a save answered no revision of its document");
      doc.head = result.value.id;
      if (stats) {
        stats.done++;
        stats.statements.push(cost.dbStatements);
        stats.ms.push(performance.now() - started);
      }
    } catch (error) {
      if (stats) {
        stats.refused++;
        const key = refusalKey(refusal(error));
        stats.refusals[key] = (stats.refusals[key] ?? 0) + 1;
      }
      Object.assign(doc, await readDocument(doc.id).catch(() => ({})));
    } finally {
      doc.busy = false;
    }
  }
  const track = (promise) => {
    inflight.add(promise);
    promise.finally(() => inflight.delete(promise));
    return promise;
  };

  return {
    /** Writes the fixture and returns it (plain data, sent to the other processes). */
    async seed({ people = 20, documents = 120 } = {}) {
      const now = Date.now();
      async function person(displayName) {
        const subject = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName,
          }),
        );
        const session = await store.transaction((tx) =>
          tx.sessions.create({
            subjectId: subject.id,
            tokenHash: sha(randomBytes(16)),
            csrfHash: sha(randomBytes(16)),
            absoluteExpiresAt: new Date(now + 3_600_000),
            idleExpiresAt: new Date(now + 3_600_000),
          }),
        );
        return {
          id: subject.id,
          tenantId,
          objectId: subject.objectId,
          displayName: subject.displayName,
          eligible: true,
          complete: true,
          groupIds: [],
          identityVersion: "1",
          sessionId: session.id,
          sessionVersion: String(session.version),
        };
      }
      const owner = await person("Load owner");
      const typists = [];
      for (let i = 0; i < people; i++)
        typists.push(await person(`Load typist ${i + 1}`));
      const visitor = await person("Load visitor");
      const folder = await store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            audit: {
              actorId: owner.id,
              action: "fixture.folder",
              requestId: randomUUID(),
            },
            name: "Sharing under load",
            ownerIds: [owner.id],
            accessMode: "restricted",
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: owner.objectId,
            role: "folder-owner",
          });
          for (const p of typists)
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: p.objectId,
              role: "contributor",
            });
          return f;
        },
        { policyMutation: true },
      );
      remember([owner, ...typists, visitor]);
      const ids = [];
      for (let i = 0; i < documents; i += 8)
        ids.push(
          ...(await Promise.all(
            Array.from(
              { length: Math.min(8, documents - i) },
              async (_, j) =>
                (
                  await writes.createDocument({
                    actor: fresh(owner),
                    input: {
                      folderId: folder.id,
                      title: `Load document ${i + j + 1}`,
                      kind: "diagram",
                      yaml: diagram(0),
                      schemaVersion: "1",
                      dependencySelections: [],
                    },
                    requestId: randomUUID(),
                  })
                ).value.id,
            ),
          )),
        );
      return {
        owner,
        typists,
        visitor,
        folderId: folder.id,
        documents: ids,
      };
    },
    /**
     * Takes `fixture` for slot `slot` of `processes`: this process saves the documents whose
     * index modulo `processes` is `slot`, as the typists whose index modulo `processes` is `slot`.
     */
    async use(next, { slot = 0, processes = 1 } = {}) {
      fixture = next;
      remember([fixture.owner, ...fixture.typists, fixture.visitor]);
      mine = fixture.documents.filter((_, i) => i % processes === slot);
      docs.clear();
      for (const id of mine)
        docs.set(id, { id, busy: false, ...(await readDocument(id)) });
      this.slot = slot;
      this.processes = processes;
      return { documents: mine.length };
    },
    /**
     * Starts saving: `rate` saves a second as a paced stream (due saves start on a 5 ms tick, so
     * the stream keeps its rate when the event loop lags), and `typists` people who save without
     * pause, each their own document. Paced saves use the documents the typists do not.
     */
    async start({ rate = 0, typists = [], rttMs = DEFAULT_RTT_MS } = {}) {
      if (running) throw new Error("already running");
      if (typists.length > docs.size)
        throw new Error("more typists than documents in this process");
      stats = {
        offered: 0,
        done: 0,
        refused: 0,
        skipped: 0,
        refusals: {},
        statements: [],
        ms: [],
        startedAt: performance.now(),
      };
      roundTrip.ms = rttMs;
      running = true;
      const all = [...docs.values()];
      const typed = all.slice(0, typists.length);
      const paced = all.slice(typists.length);
      typed.forEach((doc, i) => {
        const actor = fixture.typists[typists[i] % fixture.typists.length];
        track(
          (async () => {
            while (running) {
              stats.offered++;
              await save(doc, actor);
            }
          })(),
        );
      });
      if (rate > 0) {
        if (!paced.length) throw new Error("no documents left for paced saves");
        const begun = performance.now();
        let launched = 0;
        let next = 0;
        timer = setInterval(() => {
          const due = Math.floor(((performance.now() - begun) * rate) / 1000);
          while (running && launched < due) {
            launched++;
            stats.offered++;
            let doc = null;
            for (let k = 0; k < paced.length && !doc; k++) {
              const candidate = paced[(next + k) % paced.length];
              if (!candidate.busy) doc = candidate;
            }
            if (!doc) {
              stats.skipped++;
              continue;
            }
            next = (paced.indexOf(doc) + 1) % paced.length;
            const actor = fixture.typists[launched % fixture.typists.length];
            track(save(doc, actor));
          }
        }, 5);
      }
      return { typists: typed.length, pacedDocuments: paced.length };
    },
    /** Stops saving, waits for the saves in flight and returns this process's save numbers. */
    async stop() {
      running = false;
      clearInterval(timer);
      timer = null;
      while (inflight.size) await Promise.allSettled([...inflight]);
      roundTrip.ms = 0;
      const s = stats;
      stats = null;
      return {
        offered: s.offered,
        done: s.done,
        refused: s.refused,
        skipped: s.skipped,
        refusals: s.refusals,
        statements: s.statements,
        ms: s.ms.map(round),
        seconds: (performance.now() - s.startedAt) / 1000,
      };
    },
    /**
     * One sharing change by the folder's owner: the visitor becomes a reader (`add`) or loses the
     * grant again. `etag` is the folder's current ETag (null: read it here).
     */
    async share({ add, etag = null, rttMs = DEFAULT_RTT_MS }) {
      if (!etag) {
        const folder = await store.read((tx) =>
          tx.folders.get(fixture.folderId),
        );
        etag = aggregateEtag({
          tenantId,
          kind: "folder",
          id: fixture.folderId,
          version: String(folder.version),
        });
      }
      const grants = [
        { principal: selection(fixture.owner), role: "folder-owner" },
        ...fixture.typists.map((p) => ({
          principal: selection(p),
          role: "contributor",
        })),
        ...(add
          ? [{ principal: selection(fixture.visitor), role: "reader" }]
          : []),
      ];
      const previous = roundTrip.ms;
      roundTrip.ms = rttMs;
      const started = performance.now();
      try {
        const [result, cost] = await withRequestCost(async () => {
          const value = await writes.setFolderGrants({
            actor: fresh(fixture.owner),
            folderId: fixture.folderId,
            input: {
              accessMode: "restricted",
              owners: [selection(fixture.owner)],
              grants,
            },
            ifMatch: etag,
            requestId: randomUUID(),
          });
          return [value, requestCost()];
        });
        return {
          ok: true,
          ms: round(performance.now() - started),
          statements: cost.dbStatements,
          etag: result.etag,
        };
      } catch (error) {
        return {
          ok: false,
          ms: round(performance.now() - started),
          ...refusal(error),
          etag,
        };
      } finally {
        roundTrip.ms = previous;
      }
    },
    /** `count` saves one after another with nothing else running: round trips and time of each. */
    async aloneCost({ count = 10, rttMs = DEFAULT_RTT_MS } = {}) {
      const doc = docs.values().next().value;
      stats = {
        offered: 0,
        done: 0,
        refused: 0,
        skipped: 0,
        refusals: {},
        statements: [],
        ms: [],
        startedAt: performance.now(),
      };
      roundTrip.ms = rttMs;
      try {
        for (let i = 0; i < count; i++) {
          stats.offered++;
          await save(doc, fixture.typists[0]);
        }
      } finally {
        roundTrip.ms = 0;
      }
      const s = stats;
      stats = null;
      return {
        done: s.done,
        refusals: s.refusals,
        statements: s.statements,
        ms: s.ms.map(round),
      };
    },
    async close() {
      running = false;
      clearInterval(timer);
      while (inflight.size) await Promise.allSettled([...inflight]);
      roundTrip.ms = 0;
      await composed.close?.();
      await store.close();
    },
  };
}

const WORKER = fileURLToPath(
  new URL("./sharing-load-worker.mjs", import.meta.url),
);

/** A load node in a child process (its own store, pool and services); same methods. */
export async function forkLoadNode({ url }) {
  const child = fork(WORKER, [], {
    serialization: "advanced",
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const waiting = new Map();
  let exited = null;
  child.on("message", ({ id, ok, value, error }) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (ok) w.resolve(value);
    else w.reject(Object.assign(new Error(error.message), error));
  });
  child.on("exit", (code, signal) => {
    exited = { code, signal };
    for (const w of waiting.values())
      w.reject(new Error(`load worker ended (${code ?? signal})`));
    waiting.clear();
  });
  let next = 0;
  const call = (op, args) =>
    new Promise((resolve, reject) => {
      if (exited) return reject(new Error("load worker has ended"));
      const id = ++next;
      waiting.set(id, { resolve, reject });
      child.send({ id, op, args });
    });
  await call("open", { url });
  return {
    pid: child.pid,
    seed: (args) => call("seed", args),
    use: (fixture, opts) => call("use", { fixture, opts }),
    start: (args) => call("start", args),
    stop: () => call("stop"),
    share: (args) => call("share", args),
    aloneCost: (args) => call("aloneCost", args),
    async close() {
      if (exited) return;
      const gone = new Promise((resolve) => child.once("exit", resolve));
      await call("close").catch(() => {});
      await gone;
    },
  };
}

/**
 * Seeds a fixture and opens `processes` load nodes on `url` (this process first, the others as
 * child processes). Returns `{ fixture, nodes, close }`.
 */
export async function openLoadCluster({
  url,
  processes = 1,
  people = 20,
  documentsPerProcess = 60,
}) {
  const nodes = [await openLoadNode({ url })];
  try {
    for (let p = 1; p < processes; p++) nodes.push(await forkLoadNode({ url }));
    const fixture = await nodes[0].seed({
      people,
      documents: documentsPerProcess * processes,
    });
    return {
      fixture,
      nodes,
      async close() {
        for (const node of nodes.slice(1).reverse()) await node.close();
        await nodes[0].close();
      },
    };
  } catch (error) {
    for (const node of nodes.reverse()) await node.close().catch(() => {});
    throw error;
  }
}

/**
 * The measurement. Starts the saves on every node (`rate` saves a second in all, split evenly;
 * `typists` people saving without pause, spread over the processes), waits `warmupMs`, then makes
 * `changes` sharing changes one after another, `gapMs` apart, the i-th in process i modulo the
 * process count. `stopOnFailure`: stop making changes after the first one refused or slower
 * than `limitMs` (a test that already failed need not wait for the rest).
 */
export async function measureSharingUnderLoad({
  cluster,
  processes = cluster.nodes.length,
  rate = 0,
  typists = 0,
  changes = 20,
  rttMs = DEFAULT_RTT_MS,
  warmupMs = 500,
  gapMs = 100,
  limitMs = SHARING_LIMIT_MS,
  stopOnFailure = false,
}) {
  const { fixture } = cluster;
  const nodes = cluster.nodes.slice(0, processes);
  if (nodes.length !== processes)
    throw new Error(`the cluster has ${cluster.nodes.length} processes`);
  if (typists > fixture.typists.length)
    throw new Error(`the fixture has ${fixture.typists.length} typists`);
  for (let p = 0; p < processes; p++)
    await nodes[p].use(fixture, { slot: p, processes });
  const started = performance.now();
  await Promise.all(
    nodes.map((node, p) =>
      node.start({
        rate: rate / processes,
        typists: Array.from({ length: typists }, (_, t) => t).filter(
          (t) => t % processes === p,
        ),
        rttMs,
      }),
    ),
  );
  const results = [];
  let saves;
  try {
    await nap(warmupMs);
    let etag = null;
    for (let i = 0; i < changes; i++) {
      const process = i % processes;
      const r = await nodes[process].share({ add: i % 2 === 0, etag, rttMs });
      etag = r.etag;
      results.push({ index: i, process, ...r });
      if (stopOnFailure && (!r.ok || r.ms > limitMs)) break;
      await nap(gapMs);
    }
  } finally {
    saves = await Promise.all(nodes.map((node) => node.stop()));
  }
  const seconds = (performance.now() - started) / 1000;
  const ok = results.filter((r) => r.ok);
  const statements = saves.flatMap((s) => s.statements);
  const saveMs = saves.flatMap((s) => s.ms);
  const refusals = {};
  for (const s of saves)
    for (const [k, v] of Object.entries(s.refusals))
      refusals[k] = (refusals[k] ?? 0) + v;
  return {
    config: { rate, typists, processes, changes, rttMs, warmupMs, gapMs },
    sharing: {
      made: results.length,
      succeeded: ok.length,
      refused: results.length - ok.length,
      overLimit: ok.filter((r) => r.ms > limitMs).length,
      medianMs: quantile(
        results.map((r) => r.ms),
        0.5,
      ),
      slowestMs: results.length ? Math.max(...results.map((r) => r.ms)) : null,
      refusals: results
        .filter((r) => !r.ok)
        .map(({ index, process, ms, code, stage, cause }) => ({
          index,
          process,
          ms,
          code,
          stage,
          cause,
        })),
      statements: quantile(
        ok.map((r) => r.statements),
        0.5,
      ),
      times: results.map((r) => r.ms),
    },
    saves: {
      offered: saves.reduce((n, s) => n + s.offered, 0),
      done: saves.reduce((n, s) => n + s.done, 0),
      refused: saves.reduce((n, s) => n + s.refused, 0),
      skipped: saves.reduce((n, s) => n + s.skipped, 0),
      refusals,
      perSecond: round(saves.reduce((n, s) => n + s.done, 0) / seconds),
      roundTrips: {
        median: quantile(statements, 0.5),
        mean: statements.length
          ? round(statements.reduce((a, b) => a + b, 0) / statements.length)
          : null,
        max: statements.length ? Math.max(...statements) : null,
      },
      medianMs: quantile(saveMs, 0.5),
      p95Ms: quantile(saveMs, 0.95),
    },
    seconds: round(seconds),
  };
}

/** Round trips of one save with nothing else running (`count` saves, this process). */
export async function measureSaveAlone({
  cluster,
  count = 10,
  rttMs = DEFAULT_RTT_MS,
}) {
  await cluster.nodes[0].use(cluster.fixture, { slot: 0, processes: 1 });
  const r = await cluster.nodes[0].aloneCost({ count, rttMs });
  return {
    done: r.done,
    refusals: r.refusals,
    roundTrips: {
      median: quantile(r.statements, 0.5),
      min: r.statements.length ? Math.min(...r.statements) : null,
      max: r.statements.length ? Math.max(...r.statements) : null,
    },
    medianMs: quantile(r.ms, 0.5),
  };
}
