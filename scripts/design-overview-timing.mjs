/**
 * DG-625, milestone 1: times the Design overview's read chain as the page
 * waits on it (`loadHostedDesign`, src/design/design-source.ts), request by
 * request, through the same read services its routes call. A measurement,
 * not a gate, and not HTTP: each request is its service call, in its own
 * read transaction, so a request's statements leave out only the route's own
 * credential check.
 *
 * The chain, in the order the page waits:
 *   1. the area read (`GET /api/v1/design-area`, `designArea`, limit 100);
 *   2. one library list per section folder (`GET /api/v1/library?folderId=`,
 *      `scan` of the `library` collection, limit 100), in parallel;
 *   3. one published read per listed design of the section's kind
 *      (`GET /api/v1/documents/{documentId}/published`, `publishedDocument`),
 *      in parallel.
 * Each request is counted by the store's own statement counter
 * (server/managed/request-cost.mjs): its statements and its time. Each stage
 * prints its wall time and its statements, and the whole chain its median and
 * p95. An empty read transaction (`store.read` with nothing in it) is timed
 * too: the setup every request pays (connection, BEGIN, the policy lock,
 * COMMIT), which a chain of fewer requests pays fewer times.
 *
 * The fixture is the walk's: a fresh tenant, the Design area provisioned and
 * the release's starter designs seeded and published by an administrator
 * (`seedStarterDesigns`), read by a signed-in person who is not an
 * administrator. ATLAS_OVERVIEW_COPIES=N publishes N more copies of each
 * starter design under other names, so a test of growth can compare one
 * section size with another.
 *
 *   node scripts/design-overview-timing.mjs postgresql://postgres:x@127.0.0.1:PORT/postgres
 *
 * The URL must name a throwaway PostgreSQL on 127.0.0.1. The script creates
 * its own database there, migrates it, seeds, times, and drops the database.
 * It needs the content engine bundle (`node scripts/ensure-managed-engine.mjs`).
 * Environment: ATLAS_OVERVIEW_ROUNDS (default 20), ATLAS_OVERVIEW_COPIES
 * (default 0, at most 20), ATLAS_OVERVIEW_LOAD_LIMIT (default 4, as
 * scripts/search-timing.mjs: the 1-minute load average is sampled over the
 * timed rounds, and a peak above the limit prints NOT QUIET and exits 4),
 * ATLAS_OVERVIEW_CHAIN (default `old`: the chain above; `a`: DG-625 Option A,
 * the area read with `include: "designs"` and, for a section it did not
 * answer in full, that section's list and published reads as the page falls
 * back to them; `both`: the two alternating round by round under the same
 * load watch, each reported on its own, ROUNDS rounds each).
 *
 * Exit: 0 a quiet run, 4 not quiet.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { parseDocument } from "yaml";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { createManagedReadServices } from "../server/managed/read-services.mjs";
import { createGroupAdministratorEvidence } from "../server/managed/facts.mjs";
import { IdentityError } from "../server/managed/identity-errors.mjs";
import {
  STARTER_DESIGN_GROUPS,
  readStarterDesigns,
  seedStarterDesigns,
} from "../server/managed/starter-seed.mjs";
import {
  requestCost,
  withRequestCost,
} from "../server/managed/request-cost.mjs";
import { stageStarterContent } from "./build-managed.mjs";
import { migrateManaged } from "./migrate-managed.mjs";
import { loadLine, loadWatch } from "./load-watch.mjs";

const ROUNDS = Number(process.env.ATLAS_OVERVIEW_ROUNDS ?? 20);
const COPIES = Number(process.env.ATLAS_OVERVIEW_COPIES ?? 0);
const LOAD_LIMIT = Number(process.env.ATLAS_OVERVIEW_LOAD_LIMIT ?? 4);
const CHAIN = process.env.ATLAS_OVERVIEW_CHAIN ?? "old";
const WARMUP = 3;
// As the page asks (`loadHostedDesign`, `sectionDocuments`).
const AREA_LIMIT = 100;
const DOCUMENT_LIMIT = 100;
// src/design/design-source.ts SECTION_SLOTS and SECTION_KINDS.
const SECTIONS = Object.freeze([
  ["themes", "design-themes", "theme"],
  ["stories", "design-stories", "story-template"],
  ["documents", "design-documents", "document-design"],
]);
const HOUR_MS = 60 * 60 * 1000;

let base;
try {
  base = new URL(process.argv[2] ?? "");
} catch {
  base = null;
}
if (
  !base ||
  !/^postgres(?:ql)?:$/.test(base.protocol) ||
  base.hostname !== "127.0.0.1"
) {
  console.error(
    "usage: node scripts/design-overview-timing.mjs postgresql://user:pass@127.0.0.1:PORT/db (a throwaway PostgreSQL)",
  );
  process.exit(2);
}
if (!Number.isInteger(ROUNDS) || ROUNDS < 5 || ROUNDS > 1000)
  throw Error("ATLAS_OVERVIEW_ROUNDS must be 5 to 1000");
if (!Number.isInteger(COPIES) || COPIES < 0 || COPIES > 20)
  throw Error("ATLAS_OVERVIEW_COPIES must be 0 to 20");
if (!Number.isFinite(LOAD_LIMIT) || LOAD_LIMIT <= 0)
  throw Error("ATLAS_OVERVIEW_LOAD_LIMIT must be a positive number");
if (!["old", "a", "both"].includes(CHAIN))
  throw Error("ATLAS_OVERVIEW_CHAIN must be old, a or both");
// The chains timed, in the order each round runs them.
const CHAINS = Object.freeze(
  [
    ["old", "the overview's chain", chain],
    ["a", "Option A (the area read with its designs)", chainA],
  ].filter(([key]) => CHAIN === "both" || CHAIN === key),
);
const timedLoad = loadWatch({ limit: LOAD_LIMIT });

const name = `atlas_overview_timing_${process.pid}`;
const admin = new pg.Client({ connectionString: base.href });
await admin.connect();
await admin.query(`CREATE DATABASE ${name}`);
const url = new URL(base.href);
url.pathname = `/${name}`;
const starter = await mkdtemp(join(tmpdir(), "atlas-overview-timing-"));
let store;
let quiet = true;
try {
  await migrateManaged({ connectionString: url.href, ssl: false });
  store = createPostgresStore({ connectionString: url.href, ssl: false });
  const { reads, administrator, reader } = await fixture(store, starter);

  // Warm-up rounds first, then the timed ones under the load watch; with
  // both chains, each round runs them in turn, so both meet the same load.
  for (let i = 0; i < WARMUP; i += 1)
    for (const [, , run] of CHAINS) await run(reads, reader);
  const rounds = new Map(CHAINS.map(([key]) => [key, []]));
  timedLoad.start();
  for (let i = 0; i < ROUNDS; i += 1)
    for (const [key, , run] of CHAINS) {
      const empty = await cost(() => store.read(async () => undefined));
      rounds.get(key).push({ ...(await run(reads, reader)), empty });
    }
  const measured = timedLoad.stop();
  for (const [key, title, run] of CHAINS) {
    report(rounds.get(key), title);
    const asAdministrator = await run(reads, administrator);
    console.log(
      `  the administrator's round (one, not timed): ${asAdministrator.statements} statements over ${asAdministrator.requests.length} requests`,
    );
  }
  console.log(loadLine(measured));
  quiet = measured?.quiet ?? true;
} finally {
  timedLoad.stop();
  await store?.close();
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.end();
  await rm(starter, { recursive: true, force: true });
}
process.exit(quiet ? 0 : 4);

/**
 * The walk's fixture on a fresh tenant: an administrator provisions the
 * Design area and seeds the starter designs (and COPIES more of each under
 * other names); `reader` is a signed-in person with no other rights.
 */
async function fixture(target, folder) {
  const tenantId = randomUUID();
  const adminGroup = randomUUID();
  const now = Date.now();
  const evidence = new Map();
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const opaque = () => randomBytes(32).toString("base64url");
  async function person(displayName, groupIds = []) {
    const subject = await target.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await target.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 4 * HOUR_MS),
        idleExpiresAt: new Date(now + 4 * HOUR_MS),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 4 * HOUR_MS,
      writableUntil: now + 4 * HOUR_MS,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const administrator = await person("Administrator", [adminGroup]);
  const reader = await person("Reader");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store: target, tenantId, clock: Date.now };
  // The seed provisions the Design area itself (`ensureDesignArea`).

  const staged = join(folder, "starter-content");
  await stageStarterContent({
    from: fileURLToPath(new URL("../", import.meta.url)),
    outDir: staged,
  });
  const designs = await readStarterDesigns(staged);
  const files = [...designs.files];
  for (let copy = 1; copy <= COPIES; copy += 1)
    for (const file of designs.files) files.push(copyOf(file, copy));
  const seeded = await seedStarterDesigns({
    store: target,
    tenantId,
    directory,
    administratorEvidence,
    actor: administrator,
    designs: { ...designs, files },
  });
  const failed = seeded.items.filter((item) => item.result !== "published");
  console.log(
    `seeded ${files.length} designs (${designs.files.length} starter designs, ${COPIES} more cop${COPIES === 1 ? "y" : "ies"} of each)${failed.length ? `; not seeded: ${failed.map((item) => `${item.path} ${item.result}`).join(", ")}` : ""}`,
  );
  return {
    reads: createManagedReadServices({ ...settings, administratorEvidence }),
    administrator,
    reader,
  };
}

/** A starter design under another name (`<name>-copy-<n>`), the same text. */
function copyOf(file, copy) {
  const key = STARTER_DESIGN_GROUPS.find(
    (group) => group.kind === file.kind,
  )?.nameKey;
  if (!key || !file.name)
    throw Error(`${file.path}: a starter design without a name`);
  const text = parseDocument(file.yaml);
  const renamed = `${file.name}-copy-${copy}`;
  text.set(key, renamed);
  return {
    ...file,
    path: file.path.replace(/(\.ya?ml)$/, `-copy-${copy}$1`),
    name: renamed,
    title: `${file.title} (copy ${copy})`,
    yaml: String(text),
  };
}

/** `fn` in a request cost scope of its own: its value, time and statements. */
function cost(fn) {
  return withRequestCost(async () => {
    const from = performance.now();
    const value = await fn();
    return {
      value,
      ms: performance.now() - from,
      statements: requestCost().dbStatements,
    };
  });
}

/**
 * One round of the overview's chain for `actor`, as the page runs it: each
 * request with its time and statements, each stage's wall time.
 */
async function chain(reads, actor) {
  const requests = [];
  const stages = [];
  const started = performance.now();
  const stage = async (label, calls) => {
    const from = performance.now();
    const answers = await Promise.all(
      calls.map(async ([request, fn]) => {
        const answer = await cost(fn);
        requests.push({ stage: label, request, ...answer });
        return answer.value;
      }),
    );
    stages.push({ label, ms: performance.now() - from, count: calls.length });
    return answers;
  };

  const [area] = await stage("area", [
    [
      "design-area-get",
      () => reads.designArea({ actor, position: null, limit: AREA_LIMIT }),
    ],
  ]);
  const folders = SECTIONS.map(([section, slot, kind]) => ({
    section,
    kind,
    folder: area.items.find((item) => item.slot === slot) ?? null,
  })).filter((entry) => entry.folder);
  const pages = await stage(
    "lists",
    folders.map(({ section, folder }) => [
      `library-list ${section}`,
      () =>
        reads.scan({
          actor,
          collection: "library",
          filters: { folderId: folder.id },
          position: null,
          limit: DOCUMENT_LIMIT,
        }),
    ]),
  );
  const designs = folders.flatMap(({ section, kind }, i) =>
    pages[i].items
      .filter((document) => document.kind === kind)
      .map((document) => ({ section, id: document.id })),
  );
  await stage(
    "published",
    designs.map(({ section, id }) => [
      `documents-published ${section}`,
      () => reads.publishedDocument({ actor, documentId: id }),
    ]),
  );
  return {
    ms: performance.now() - started,
    stages,
    requests,
    statements: requests.reduce((sum, r) => sum + r.statements, 0),
  };
}

/**
 * DG-625 Option A, as `loadHostedDesign` runs it: the area read with its
 * sections' designs; a section it did not answer in full (`complete:
 * false`, or absent) falls back to its list and published reads.
 */
async function chainA(reads, actor) {
  const requests = [];
  const stages = [];
  const started = performance.now();
  const stage = async (label, calls) => {
    const from = performance.now();
    const answers = await Promise.all(
      calls.map(async ([request, fn]) => {
        const answer = await cost(fn);
        requests.push({ stage: label, request, ...answer });
        return answer.value;
      }),
    );
    stages.push({ label, ms: performance.now() - from, count: calls.length });
    return answers;
  };

  const [area] = await stage("area", [
    [
      "design-area-get include=designs",
      () =>
        reads.designArea({
          actor,
          position: null,
          limit: AREA_LIMIT,
          include: "designs",
        }),
    ],
  ]);
  const left = SECTIONS.map(([section, slot, kind]) => ({
    section,
    kind,
    folder: area.items.find((item) => item.slot === slot) ?? null,
  })).filter(
    (entry) =>
      entry.folder &&
      !area.designs?.find((d) => d.folderId === entry.folder.id)?.complete,
  );
  if (left.length) {
    const pages = await stage(
      "lists",
      left.map(({ section, folder }) => [
        `library-list ${section}`,
        () =>
          reads.scan({
            actor,
            collection: "library",
            filters: { folderId: folder.id },
            position: null,
            limit: DOCUMENT_LIMIT,
          }),
      ]),
    );
    const designs = left.flatMap(({ section, kind }, i) =>
      pages[i].items
        .filter((document) => document.kind === kind)
        .map((document) => ({ section, id: document.id })),
    );
    await stage(
      "published",
      designs.map(({ section, id }) => [
        `documents-published ${section}`,
        () => reads.publishedDocument({ actor, documentId: id }),
      ]),
    );
  }
  return {
    ms: performance.now() - started,
    stages,
    requests,
    statements: requests.reduce((sum, r) => sum + r.statements, 0),
    fellBack: left.length,
  };
}

/** The `q` quantile of ascending `sorted` (the nearest rank). */
function quantile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}
const median = (values) =>
  quantile(
    values.toSorted((a, b) => a - b),
    0.5,
  );
const range = (values) => {
  const low = Math.min(...values),
    high = Math.max(...values);
  return low === high ? `${low}` : `${low} to ${high}`;
};

/** The timed rounds as medians: per stage, per kind of request, whole. */
function report(rounds, title) {
  const whole = rounds.map((r) => r.ms).toSorted((a, b) => a - b);
  console.log(
    `${title}, ${rounds.length} rounds: median ${median(whole).toFixed(1)} ms, p95 ${quantile(whole, 0.95).toFixed(1)} ms; ${range(rounds.map((r) => r.statements))} statements over ${range(rounds.map((r) => r.requests.length))} requests in ${range(rounds.map((r) => r.stages.length))} stages`,
  );
  const fellBack = rounds.filter((r) => r.fellBack);
  if (fellBack.length)
    console.log(
      `  ${fellBack.length} of ${rounds.length} rounds fell back to lists for ${range(fellBack.map((r) => r.fellBack))} sections; the stages below are the first round's`,
    );
  for (const [i, { label, count }] of rounds[0].stages.entries()) {
    const ofStage = (r) => r.requests.filter((q) => q.stage === label);
    console.log(
      `  stage ${i + 1} ${label.padEnd(9)} ${String(count).padStart(3)} requests, wall median ${median(rounds.flatMap((r) => (r.stages[i] ? [r.stages[i].ms] : []))).toFixed(1)} ms, ${range(rounds.map((r) => ofStage(r).reduce((sum, q) => sum + q.statements, 0)))} statements`,
    );
  }
  const kinds = [...new Set(rounds[0].requests.map((r) => r.request))];
  for (const kind of kinds) {
    const of = rounds.flatMap((r) =>
      r.requests.filter((q) => q.request === kind),
    );
    console.log(
      `    ${kind.padEnd(32)} ${String(of.length / rounds.length).padStart(3)} a round, each median ${median(of.map((q) => q.ms)).toFixed(1)} ms, ${range(of.map((q) => q.statements))} statements`,
    );
  }
  const empty = rounds.map((r) => r.empty);
  console.log(
    `  an empty read transaction (the setup each request pays): median ${median(empty.map((e) => e.ms)).toFixed(2)} ms, ${range(empty.map((e) => e.statements))} statements`,
  );
}
