// DG-592 slice D1: an Excel or CSV file sent in parts, its plan, stopping and expiry, over the
// real services, authentication and policy (helpers/table-import-world.mjs; the SQL is proven by
// scripts/integration/managed-table-imports.test.mjs).
//
// "Reverts" above each test names the line of server/managed/table-import-services.mjs (or the
// named file) without which it fails.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  IMPORT_LIFE_MS,
  IMPORT_PART_BYTES as PART,
  importKind,
} from "../../server/managed/table-import-limits.mjs";
import {
  CLEAN_UP,
  INTERRUPTED,
  PLANNING_TIMES,
  cleanTableImportsDaily,
  createTableImportServices,
  removeExpiredImports,
} from "../../server/managed/table-import-services.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { tableImportRepositories } from "../../server/managed/repositories/table-imports.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import { importWorld } from "./helpers/table-import-world.mjs";

const NAME = "Secret plans 2027.xlsx";
const SIZE = 2 * PART + 100;
const PLAN = { version: 1, tables: { count: 0, items: [] } };
const bytesOf = (number, size = SIZE, seed = 0) =>
  Buffer.alloc(Math.min(PART, size - (number - 1) * PART), number + seed);

/** The refusal of `run`; it never names the file or a byte of it. */
async function refused(run, code, more = {}) {
  let failure;
  try {
    await run();
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof StoreError, String(failure?.stack));
  const { status, upload = code, details } = more;
  assert.equal(failure.code, status ? "invalid-upload" : code);
  if (status) {
    assert.equal(failure.upload.status, status);
    assert.equal(failure.upload.code, upload);
    if (details) assert.deepEqual(failure.upload.details, details);
  }
  const told = `${failure.stack} ${JSON.stringify(failure)}`;
  assert.ok(!told.includes("Secret"), told);
  return failure;
}

const begin = (w, name = "bob", more = {}) =>
  w.imports.start({
    actor: w.person(name),
    folderId: w.ids.team,
    fileName: NAME,
    bytes: SIZE,
    idempotencyKey: randomUUID(),
    ...more,
  });
const at = (w, one, name = "bob") => ({
  actor: w.person(name),
  folderId: one.folderId,
  importId: one.importId,
});
const send = (w, one, number, bytes = bytesOf(number), name = "bob") =>
  w.imports.part({ ...at(w, one, name), number, bytes });
async function sent(w, name = "bob", more = {}) {
  const one = await begin(w, name, more);
  for (let number = 1; number <= one.parts; number += 1)
    await send(w, one, number, bytesOf(number, one.bytes), name);
  return one;
}
async function planning(w, name = "bob") {
  const one = await sent(w, name);
  const answer = await w.imports.finish(at(w, one, name));
  assert.equal(answer.state, "planning");
  return one;
}
async function ready(w, name = "bob") {
  const one = await planning(w, name);
  w.workers.at(-1).end({ view: PLAN });
  await w.imports.idle();
  return one;
}
/** The question for the workbook of `key`'s import. */
const asked = (key) => ({
  ...key,
  choices: { name: "Secret budget" },
  idempotencyKey: randomUUID(),
});

// Reverts: the `importKind` and `limits.fileBytes` checks before the transaction.
test("another type and a larger file are refused before anything is read", async () => {
  const w = importWorld();
  for (const fileName of [
    "a.xls",
    "a.xlsb",
    "a.pdf",
    "xlsx",
    ".csv",
    "a.csv.zip",
  ])
    await refused(() => begin(w, "bob", { fileName }), "invalid-upload", {
      status: 415,
      upload: "unsupported-media-type",
    });
  const large = await refused(
    () => begin(w, "bob", { bytes: 200 * 1024 * 1024 + 1 }),
    "invalid-upload",
    { status: 413, upload: "request-too-large" },
  );
  assert.equal(large.upload.message, "Atlas imports files of at most 200 MiB.");
  for (const more of [{ bytes: 0 }, { bytes: 1.5 }, { fileName: "a/b.csv" }])
    await refused(() => begin(w, "bob", more), "invalid-input");
  assert.equal(w.db.transactions, 0);
  assert.deepEqual(
    ["A.XLSX", "b.xlsm", "c.Csv", "d.constructor"].map(importKind),
    ["workbook", "workbook", "csv", null],
  );
  const most = await begin(w, "bob", { bytes: 200 * 1024 * 1024 });
  assert.equal(most.parts, 200);
});

// Reverts: the `byKey` answer, the fingerprint comparison, `createdBy` in the key.
test("the same key answers the same import, and another file under it is refused", async () => {
  const w = importWorld({ limits: { runningPerPerson: 9 } });
  const key = { idempotencyKey: randomUUID() };
  const first = await begin(w, "bob", key);
  assert.equal(first.state, "uploading");
  assert.equal(first.partBytes, PART);
  assert.equal(first.parts, 3);
  assert.equal(first.replayed, undefined);
  await send(w, first, 2);
  const again = await begin(w, "bob", key);
  assert.equal(again.importId, first.importId);
  assert.equal(again.replayed, true);
  assert.deepEqual(again.progress.partsReceived, [2]);
  for (const more of [{ bytes: SIZE + 1 }, { fileName: "other.xlsx" }])
    await refused(
      () => begin(w, "bob", { ...key, ...more }),
      "idempotency-conflict",
    );
  const other = await begin(w, "dana", key);
  assert.notEqual(other.importId, first.importId);
});

// Reverts: `target(...)` in start, in `own`, in finish; `forbidden` instead of `not-found`.
test("the folder is visible and open to new documents, asked again at every step", async () => {
  const w = importWorld();
  await refused(
    () => begin(w, "bob", { folderId: w.ids.restricted }),
    "not-found",
  );
  await refused(() => begin(w, "bob", { folderId: randomUUID() }), "not-found");
  await refused(() => begin(w, "alice"), "forbidden");
  assert.equal(w.db.imports.size, 0);

  const one = await sent(w);
  const steps = (actorName = "bob") => {
    const key = () => at(w, one, actorName);
    return {
      expectPart: () => w.imports.expectPart({ ...key(), number: 1 }),
      part: () => send(w, one, 1, bytesOf(1), actorName),
      finish: () => w.imports.finish(key()),
      read: () => w.imports.read(key()),
      commit: () => w.imports.commit(asked(key())),
    };
  };
  w.role("bob", "reader");
  for (const run of Object.values(steps())) await refused(run, "forbidden");
  w.role("bob", null);
  for (const run of Object.values(steps())) await refused(run, "not-found");
  // A person may always take back their own file.
  assert.equal(w.db.imports.size, 1);
  assert.deepEqual(await w.imports.stop(at(w, one)), {
    importId: one.importId,
    stopped: true,
  });
  await w.imports.idle();
  assert.equal(w.db.imports.size, 0);
  assert.equal(w.workers.length, 0);
});

// Reverts: `createdBy: actor.id` in `own` and in stop; `found.folderId !== folderId`.
test("another person's import is not found, for the owner and the administrator too", async () => {
  const w = importWorld();
  w.role("erin", "contributor");
  const one = await ready(w);
  for (const name of ["dana", "erin"]) {
    const key = at(w, one, name);
    for (const run of [
      () => w.imports.expectPart({ ...key, number: 1 }),
      () => send(w, one, 1, bytesOf(1), name),
      () => w.imports.finish(key),
      () => w.imports.read(key),
      () => w.imports.commit(asked(key)),
      () => w.imports.stop(key),
    ])
      await refused(run, "not-found");
  }
  const elsewhere = { ...at(w, one), folderId: w.ids.sibling };
  await refused(() => w.imports.read(elsewhere), "not-found");
  await refused(() => w.imports.stop(elsewhere), "not-found");
  assert.equal((await w.imports.read(at(w, one))).state, "ready");
});

// Reverts: each of the five refusals in `expected` and `part`; `there ? row`.
test("parts come in any order, twice if need be, and never more than was said", async () => {
  const w = importWorld();
  const one = await begin(w);
  assert.deepEqual(await w.imports.expectPart({ ...at(w, one), number: 3 }), {
    bytes: 100,
  });
  await send(w, one, 3);
  const once = await send(w, one, 1);
  assert.equal(once.progress.bytesReceived, PART + 100);
  assert.deepEqual(once.progress.partsReceived, [1, 3]);
  const twice = await send(w, one, 1);
  assert.deepEqual(twice.progress, once.progress);
  const conflict = { status: 409, upload: "conflict" };
  const large = { status: 413, upload: "request-too-large" };
  await refused(() => send(w, one, 1, bytesOf(1, SIZE, 7)), "", conflict);
  await refused(() => send(w, one, 4, Buffer.alloc(1)), "", large);
  await refused(
    () => w.imports.expectPart({ ...at(w, one), number: 4 }),
    "",
    large,
  );
  await refused(() => send(w, one, 2, Buffer.alloc(PART + 1)), "", large);
  await refused(() => send(w, one, 3, Buffer.alloc(101)), "", large);
  await refused(() => send(w, one, 2, Buffer.alloc(PART - 1)), "", {
    status: 422,
    upload: "validation-failed",
  });
  await refused(() => send(w, one, 0), "invalid-input");
  const after = await w.imports.read(at(w, one));
  assert.equal(after.progress.bytesReceived, PART + 100);
  // Two parts at once: both count.
  await Promise.all([send(w, one, 2), send(w, one, 2)]);
  assert.equal((await w.imports.read(at(w, one))).progress.bytesReceived, SIZE);
  await w.imports.finish(at(w, one));
  await send(w, one, 2);
  await refused(() => send(w, one, 2, bytesOf(2, SIZE, 1)), "", conflict);
  // A failed import takes none, not even one that is still to be deleted, and hands out none.
  w.db.refuseClean = "now";
  w.workers[0].end({ error: { code: "file-unreadable", message: "No." } });
  await w.imports.idle();
  assert.equal(w.db.parts.get(one.importId).size, 3);
  await refused(() => send(w, one, 2), "", conflict);
  await refused(() => w.workers[0].options.readPart(2), "not-found");
});

// Reverts: the `missing.length` refusal; the `bytes !== row.byteSize` half (second world).
test("finish needs every part, then works the file out once", async () => {
  const w = importWorld({ tableLimits: { mark: 1 } });
  const one = await begin(w);
  await send(w, one, 2);
  await refused(() => w.imports.finish(at(w, one)), "", {
    status: 409,
    upload: "conflict",
    details: { missingParts: [1, 3] },
  });
  await send(w, one, 1);
  await send(w, one, 3);
  const begun = await w.imports.finish(at(w, one));
  assert.equal(begun.state, "planning");
  assert.equal(begun.plan, null);
  const [worker] = w.workers;
  const { readPart, onProgress, ...options } = worker.options;
  assert.deepEqual(options, {
    size: SIZE,
    parts: 3,
    kind: "workbook",
    fileName: NAME,
    tableLimits: { ...TABLE_LIMIT_DEFAULTS, mark: 1 },
    memoryMb: 1024,
  });
  assert.deepEqual(await readPart(3), bytesOf(3));
  await refused(() => readPart(4), "not-found");
  // Again while it runs: how far it is, and no second worker.
  onProgress({ stage: "comparing", rowsRead: 40, rowsCompared: 12 });
  await w.advance(PLANNING_TIMES.tickMs);
  const far = await w.imports.finish(at(w, one));
  assert.equal(far.state, "planning");
  assert.deepEqual(far.progress, {
    bytesReceived: SIZE,
    stage: "comparing",
    rowsRead: 40,
    rowsCompared: 12,
    rowsWritten: 0,
  });
  worker.end({ view: PLAN });
  await w.imports.idle();
  const done = await w.imports.read(at(w, one));
  assert.equal(done.state, "ready");
  assert.deepEqual(done.plan, PLAN);
  assert.equal(done.error, null);
  assert.equal(w.workers.length, 1);
  assert.equal(w.ticks.size, 0);
  assert.equal(done.result, null);

  const short = importWorld();
  const two = await sent(short);
  short.db.parts.get(two.importId).get(1).bytes = Buffer.alloc(1);
  await refused(() => short.imports.finish(at(short, two)), "", {
    status: 409,
    upload: "conflict",
  });
});

// Reverts: the three limits in start, `countPlanning` in finish, `row.state !== 'failed'` in the SQL.
test("one import a person, the stored bytes and the files worked out are limited", async () => {
  const w = importWorld({
    limits: { storedBytesPerPerson: 2 * SIZE, storedBytes: 3 * SIZE },
  });
  const limit = { status: 429, upload: "capacity-exceeded" };
  const first = await planning(w);
  const second = await refused(() => begin(w), "", {
    ...limit,
    details: { import: { importId: first.importId, folderId: w.ids.team } },
  });
  assert.match(second.upload.message, /another import running/);
  // Somebody else's file arrives, but is worked out later; its parts stay.
  const other = await sent(w, "dana");
  const busy = await refused(() => w.imports.finish(at(w, other, "dana")), "", {
    ...limit,
    details: { retryAfterSeconds: 10 },
  });
  assert.match(busy.upload.message, /another file/);
  w.workers[0].end({ view: PLAN });
  await w.imports.idle();
  assert.equal(
    (await w.imports.finish(at(w, other, "dana"))).state,
    "planning",
  );
  // A plan nobody used still holds its file.
  const own = await refused(
    () => begin(w, "bob", { bytes: SIZE + 1 }),
    "",
    limit,
  );
  assert.match(own.upload.message, /Your unfinished imports/);
  await begin(w, "bob", { bytes: SIZE });
  w.role("carol", "contributor");
  const all = await refused(() => begin(w, "carol", { bytes: 1 }), "", limit);
  assert.match(all.upload.message, /Too many files/);
  // A failed one holds none.
  w.workers[1].end({ error: { code: "file-unreadable", message: "No." } });
  await w.imports.idle();
  await begin(w, "carol", { bytes: SIZE });
});

// Reverts: `worker.stop()` in stop; `outcome.stopped` return; `if (!alive) worker.stop()`.
test("stop ends the work and leaves nothing", async () => {
  const w = importWorld();
  const one = await planning(w);
  await w.imports.stop(at(w, one));
  assert.equal(w.workers[0].stopped, true);
  await w.imports.idle();
  assert.equal(w.db.imports.size + w.db.parts.size, 0);
  await refused(() => w.imports.read(at(w, one)), "not-found");
  await refused(() => w.imports.stop(at(w, one)), "not-found");
  // Stopped through another server process: this one notices at its next tick.
  const two = await planning(w);
  const elsewhere = w.services();
  await elsewhere.stop(at(w, two));
  assert.equal(w.workers[1].stopped, false);
  w.workers[1].options.onProgress({
    stage: "reading",
    rowsRead: 1,
    rowsCompared: 0,
  });
  await w.advance(PLANNING_TIMES.tickMs);
  assert.equal(w.workers[1].stopped, true);
  await w.imports.idle();
  // A plan nobody wants.
  const three = await ready(w);
  await w.imports.stop(at(w, three));
  await w.imports.idle();
  assert.equal(w.db.parts.size, 0);
  assert.equal(w.ticks.size, 0);
});

// Reverts: `renewed(state)` in part, finish and settle; `freeKey`; `steps` in the clean-up.
test("an import is not found half an hour after its last step, and is then removed", async () => {
  const w = importWorld();
  const key = { idempotencyKey: randomUUID() };
  const one = await begin(w, "bob", key);
  w.clock.now += IMPORT_LIFE_MS - 1;
  await send(w, one, 1);
  w.clock.now += IMPORT_LIFE_MS - 1;
  const row = await w.imports.read(at(w, one));
  assert.equal(row.expiresAt, w.iso(w.clock.now + 1));
  w.clock.now += 1;
  for (const run of [
    () => w.imports.read(at(w, one)),
    () => send(w, one, 2),
    () => w.imports.finish(at(w, one)),
    () => w.imports.stop(at(w, one)),
  ])
    await refused(run, "not-found");
  const again = await begin(w, "bob", key);
  assert.notEqual(again.importId, one.importId);
  assert.equal(w.db.imports.size, 1);

  const many = importWorld({ limits: { runningPerPerson: 99 } });
  for (let i = 0; i < 7; i += 1) await begin(many, "bob", { bytes: 1 });
  many.clock.now += IMPORT_LIFE_MS - 1;
  const kept = await begin(many, "dana", { bytes: 1 });
  many.clock.now += 1;
  many.db.steps.length = 0;
  const clean = (more) =>
    removeExpiredImports({
      store: many.store,
      clock: () => many.clock.now,
      ...more,
    });
  assert.deepEqual(await clean({ steps: 2 }), {
    removed: 2,
    failed: 0,
    left: true,
  });
  assert.deepEqual(await clean({ runMs: 0 }), {
    removed: 0,
    failed: 0,
    left: true,
  });
  assert.deepEqual(await clean(), { removed: 5, failed: 0, left: false });
  assert.equal(many.db.steps.length, 7);
  assert.deepEqual([...many.db.imports.keys()], [kept.importId]);
});

// Reverts: the `lost` branch of read; the lease in `progress` (renewal) and in usage.
test("a lost process reads as interrupted once its lease is over", async () => {
  const w = importWorld();
  const one = await planning(w);
  // Working without news for longer than a lease: the timer renews it.
  for (let i = 0; i < 4; i += 1) {
    await w.imports.read(at(w, one));
    await w.advance(900);
    w.clock.now += PLANNING_TIMES.renewMs;
    await w.imports.read(at(w, one));
    await w.advance(PLANNING_TIMES.tickMs);
  }
  assert.equal((await w.imports.read(at(w, one))).state, "planning");
  // The process is gone; another one answers.
  w.ticks.clear();
  const other = w.services();
  w.clock.now += PLANNING_TIMES.leaseMs - 100;
  assert.equal((await other.read(at(w, one))).state, "planning");
  w.clock.now += PLANNING_TIMES.leaseMs;
  const lost = await other.read(at(w, one));
  assert.equal(lost.state, "failed");
  assert.deepEqual(lost.error, INTERRUPTED);
  await other.idle();
  assert.equal(w.db.parts.get(one.importId).size, 0);
  // Nothing the old process still says changes that, and the person may start again.
  w.workers[0].end({ view: PLAN });
  await w.imports.idle();
  assert.equal((await other.read(at(w, one))).state, "failed");
  await begin(w);
});

// Reverts: the lease in `progress`, in `finish` and in the tick's `now`.
test("a lease that is over is not renewed: the import ends as interrupted", async () => {
  const w = importWorld();
  const one = await planning(w);
  w.workers[0].options.onProgress({
    stage: "reading",
    rowsRead: 5,
    rowsCompared: 0,
  });
  // The process slept longer than its lease; its first tick comes after that.
  w.clock.now += PLANNING_TIMES.leaseMs;
  await Promise.all([...w.ticks].map((tick) => tick.run()));
  assert.equal(w.workers[0].stopped, true);
  await w.imports.idle();
  assert.equal(w.db.imports.get(one.importId).rowsRead, 0);
  const lost = await w.imports.read(at(w, one));
  assert.deepEqual([lost.state, lost.error], ["failed", INTERRUPTED]);

  // Nor is a plan kept that comes too late.
  const two = await planning(w);
  w.clock.now += PLANNING_TIMES.leaseMs;
  w.workers[1].end({ view: PLAN });
  await w.imports.idle();
  const late = await w.imports.read(at(w, two));
  assert.deepEqual([late.state, late.error], ["failed", INTERRUPTED]);
});

// Reverts: `row.expiresAt` in the sums of `usage` (here and in the SQL); `left` of other people;
// the catch in `clean`.
test("expired files are not held against their person, and the clean-up refuses nobody", async () => {
  const w = importWorld({
    limits: {
      runningPerPerson: 99,
      storedBytesPerPerson: 4 * PART,
      storedBytes: 4 * PART,
    },
  });
  // Seven imports, the large one expiring last, so a start does not get as far as that one.
  for (let i = 0; i < 6; i += 1) {
    await begin(w, "bob", { bytes: 1 });
    w.clock.now += 1;
  }
  const large = await sent(w, "bob", { bytes: 3 * PART });
  w.clock.now += IMPORT_LIFE_MS;
  w.db.refuseClean = NAME;
  // Its bytes are still stored: they count for everybody else, as they fill the same disk.
  const all = await refused(() => begin(w, "dana", { bytes: 2 * PART }), "", {
    status: 429,
    upload: "capacity-exceeded",
  });
  assert.match(all.upload.message, /Too many files/);
  const next = await begin(w, "bob", { bytes: 2 * PART });
  assert.equal(next.state, "uploading");
  assert.equal(w.db.parts.get(large.importId).size, 3);
  assert.deepEqual(w.events[0], {
    event: "table-import-clean-failed",
    code: "store-unavailable",
  });
  assert.ok(!JSON.stringify(w.events).includes("Secret"));
  // Once the clean-up works again, one refused start is enough to make room.
  await w.imports.idle();
  w.db.refuseClean = null;
  await refused(() => begin(w, "dana", { bytes: 2 * PART }), "", {
    status: 429,
    upload: "capacity-exceeded",
  });
  await w.imports.idle();
  await begin(w, "dana", { bytes: 2 * PART });
  assert.equal(w.db.imports.size, 2);
});

// Reverts: `steps: CLEAN_UP.atStart` in start; `sweep()` after it.
test("a start deletes a bounded amount first; the rest goes beside the requests", async () => {
  const w = importWorld({ limits: { runningPerPerson: 99 } });
  for (let i = 0; i < 20; i += 1) await begin(w, "bob", { bytes: 1 });
  w.clock.now += IMPORT_LIFE_MS;
  const { imports, steps } = w.db;
  let before;
  const set = imports.set.bind(imports);
  imports.set = (...entry) => {
    before = steps.length;
    return set(...entry);
  };
  const made = await begin(w, "dana", { bytes: 1 });
  // One more may slip in between: the first step of the run beside the requests.
  assert.ok(before >= CLEAN_UP.atStart && before <= CLEAN_UP.atStart + 1);
  await w.imports.idle();
  assert.deepEqual([...imports.keys()], [made.importId]);
});

// Reverts: `retire` in stop; `sweep()` in stop and settle; `parts` in the clean-up.
test("a stopped import is gone at once; its file goes a few parts at a time", async () => {
  const w = importWorld();
  const key = { idempotencyKey: randomUUID(), bytes: 70 * PART };
  const fill = (one) => {
    const parts = w.db.parts.get(one.importId);
    for (let number = 1; number <= 70; number += 1)
      parts.set(number, { contentHash: "x", bytes: Buffer.alloc(1) });
  };
  const one = await begin(w, "bob", key);
  fill(one);
  w.db.refuseClean = "now";
  await w.imports.stop(at(w, one));
  await w.imports.idle();
  assert.equal(w.db.parts.get(one.importId).size, 70);
  await refused(() => w.imports.read(at(w, one)), "not-found");
  await refused(() => w.imports.stop(at(w, one)), "not-found");
  // The person goes on at once, with the same key if they like.
  const two = await begin(w, "bob", key);
  assert.notEqual(two.importId, one.importId);
  await w.imports.idle();
  w.db.refuseClean = null;
  const run = (more) =>
    removeExpiredImports({
      store: w.store,
      clock: () => w.clock.now,
      ...more,
    });
  assert.deepEqual(await run({ steps: 1 }), {
    removed: 0,
    failed: 0,
    left: true,
  });
  // What a run that ended early has deleted stays deleted.
  assert.equal(w.db.parts.get(one.importId).size, 38);
  assert.deepEqual(await run(), { removed: 1, failed: 0, left: false });
  const sizes = () => w.db.steps.splice(0).map((step) => step.parts);
  assert.deepEqual(sizes(), [32, 32, 6]);
  fill(two);
  await w.imports.stop(at(w, two));
  await w.imports.idle();
  assert.deepEqual(sizes(), [32, 32, 6]);
  assert.equal(w.db.imports.size, 0);
  // A failed one keeps its error and loses its file the same way.
  const three = await planning(w);
  fill(three);
  w.workers[0].end({ error: { code: "file-unreadable", message: "No." } });
  await w.imports.idle();
  assert.deepEqual(sizes(), [32, 32, 6]);
  assert.equal((await w.imports.read(at(w, three))).state, "failed");
});

// Reverts: the UPDATE at the end of `removeGone` (here in the double; in the SQL two tests below).
test("somebody who waited for a half deleted import finds nothing", async () => {
  const w = importWorld();
  const one = await sent(w);
  const earlier = w.clock.now;
  w.clock.now += IMPORT_LIFE_MS;
  const clean = (steps) =>
    removeExpiredImports({
      store: w.store,
      clock: () => w.clock.now,
      parts: 2,
      steps,
    });
  await clean(1);
  assert.equal(w.db.parts.get(one.importId).size, 1);
  // The request took its time before the import expired, and got the row only now.
  const later = w.clock.now;
  w.clock.now = earlier;
  for (const run of [
    () => send(w, one, 1),
    () => w.imports.finish(at(w, one)),
    () => w.imports.read(at(w, one)),
    () => w.imports.stop(at(w, one)),
  ])
    await refused(run, "not-found");
  w.clock.now = later;
  assert.deepEqual(await clean(1), { removed: 1, failed: 0, left: true });
  assert.equal(w.db.imports.size + w.db.parts.size, 0);
});

// Reverts: in repositories/table-imports.mjs the UPDATE at the end of `removeGone`, its condition
// `gone.over`, `onFound`; `expires_at` back in `countPlanning`; the lease in `removeGone`;
// `waiting < rows` before the parts and before the end.
test("the statements of a clean-up step and of the count", async () => {
  const id = randomUUID();
  const now = new Date(0).toISOString();
  const step = async (found, deleted, waiting = 0) => {
    const asked = [];
    const heard = [];
    const { tableImports } = tableImportRepositories({
      write() {},
      async query(sql, values) {
        asked.push({ sql, values });
        if (asked.length === 1) return { rows: found ? [found] : [] };
        return asked.length === 2
          ? { rows: [{ n: waiting }] }
          : { rows: [], rowCount: deleted };
      },
    });
    const answer = await tableImports.removeGone({
      now,
      parts: 2,
      rows: 5,
      onFound: (one) => heard.push(one),
    });
    return { asked, heard, answer };
  };
  const stays = await step({ id, over: true }, 2);
  assert.deepEqual(stays.answer, { rows: 0, parts: 2, removed: false });
  assert.deepEqual(stays.heard, [id]);
  assert.equal(stays.asked.length, 4);
  assert.match(stays.asked[1].sql, /^SELECT drop_import_rows\(\$1,\$2\)/);
  assert.deepEqual(stays.asked[1].values, [id, 5]);
  assert.match(
    stays.asked[3].sql,
    /^UPDATE table_imports SET expires_at=created_at, idempotency_key=NULL WHERE id=\$1$/,
  );
  assert.deepEqual(stays.asked[3].values, [id]);
  // One whose thread may still be at work is not deleted, so it goes on counting.
  assert.match(
    stays.asked[0].sql,
    /i\.state NOT IN \('planning','committing'\) OR i\.lease_until<=\$1/,
  );
  const goes = await step({ id, over: true }, 1);
  assert.deepEqual(goes.answer, { rows: 0, parts: 1, removed: true });
  assert.match(goes.asked[3].sql, /^DELETE FROM table_imports /);
  // While rows wait, neither a part nor the import itself goes.
  const waits = await step({ id, over: true }, 0, 5);
  assert.deepEqual(waits.answer, { rows: 5, parts: 0, removed: false });
  assert.match(waits.asked[2].sql, /^UPDATE table_imports /);
  assert.equal(waits.asked.length, 3);
  // A failed one keeps its time: its person still reads why.
  assert.equal((await step({ id, over: false }, 2)).asked.length, 3);
  assert.equal((await step(null, 0)).answer, null);

  let count;
  await tableImportRepositories({
    async query(sql) {
      count = sql;
      return { rows: [{ n: 0 }] };
    },
  }).tableImports.countPlanning({ now });
  assert.match(count, /lease_until>\$1/);
  assert.doesNotMatch(count, /expires_at/);
});

// Reverts: `used.stored` in start; STORED_CEILING.
test("files that cannot be deleted end even their own person's starts at twice the limit", async () => {
  const w = importWorld({
    limits: { storedBytesPerPerson: 4 * PART, storedBytes: 4 * PART },
  });
  w.db.refuseClean = NAME;
  for (let i = 0; i < 2; i += 1)
    await w.imports.stop(at(w, await sent(w, "bob", { bytes: 3 * PART })));
  await w.imports.idle();
  const full = await refused(
    () => begin(w, "bob", { bytes: 2 * PART + 1 }),
    "",
    {
      status: 429,
      upload: "capacity-exceeded",
    },
  );
  assert.match(full.upload.message, /Too many files/);
  const last = await begin(w, "bob", { bytes: 2 * PART });
  w.db.refuseClean = null;
  await w.imports.stop(at(w, last));
  await w.imports.idle();
  // Once deleting works again nothing of it is left.
  await begin(w, "bob", { bytes: 4 * PART });
});

// Reverts: `except.push(id)`; `inARow = 0`; `if (inARow >= failures) break`; `failures: 1` in
// start; the throw in `cleanTableImportsDaily`.
test("an import that cannot be deleted does not keep the others", async () => {
  const w = importWorld({ limits: { runningPerPerson: 99 } });
  const ids = [];
  for (let i = 0; i < 8; i += 1) {
    ids.push((await begin(w, "bob", { bytes: 1 })).importId);
    w.clock.now += 1;
  }
  w.clock.now += IMPORT_LIFE_MS;
  const logged = [];
  const run = {
    store: w.store,
    clock: () => w.clock.now,
    logger: (event) => logged.push(event),
  };
  // Three failures in all, never one after another.
  for (const n of [0, 2, 4]) w.db.stuck.add(ids[n]);
  assert.deepEqual(await removeExpiredImports(run), {
    removed: 5,
    failed: 3,
    left: false,
  });
  assert.deepEqual([...w.db.imports.keys()], [ids[0], ids[2], ids[4]]);
  assert.deepEqual(
    logged,
    Array(3).fill({
      event: "table-import-clean-failed",
      code: "store-unavailable",
    }),
  );
  // The same three one after another: the run ends.
  await assert.rejects(cleanTableImportsDaily(run), {
    code: "store-unavailable",
  });
  assert.equal(logged.length, 6);
  assert.deepEqual(await removeExpiredImports(run), {
    removed: 0,
    failed: 3,
    left: true,
  });
  // The daily job deletes what it can and still counts as failed.
  w.db.stuck.delete(ids[2]);
  await assert.rejects(cleanTableImportsDaily(run), {
    code: "store-unavailable",
  });
  assert.deepEqual([...w.db.imports.keys()], [ids[0], ids[4]]);
  // A start tries once and leaves the others to the run beside it.
  w.db.stuck.delete(ids[4]);
  const made = await begin(w, "dana", { bytes: 1 });
  await w.imports.idle();
  assert.deepEqual([...w.db.imports.keys()], [ids[0], made.importId]);
  w.db.stuck.clear();
  assert.deepEqual(await cleanTableImportsDaily(run), {
    removed: 1,
    failed: 0,
    left: false,
  });
});

test("a start that finds an import it cannot delete waits for no second one", async () => {
  const w = importWorld({ limits: { runningPerPerson: 99 } });
  for (let i = 0; i < 2; i += 1)
    w.db.stuck.add((await begin(w, "bob", { bytes: 1 })).importId);
  w.clock.now += IMPORT_LIFE_MS;
  await begin(w, "dana", { bytes: 1 });
  await w.imports.idle();
  // One try by the start itself, then both by the run beside it. A start that went on after its
  // failure would have tried both itself and left nothing to that run: two in all.
  const failed = {
    event: "table-import-clean-failed",
    code: "store-unavailable",
  };
  assert.deepEqual(w.events, [failed, failed, failed]);
});

// Reverts: `letGo` after plan; its `sweep()`; the lease in the double's `removeGone`.
test("a stopped file holds up the next one until its thread has ended, and no longer", async () => {
  const busy = { status: 429, upload: "capacity-exceeded" };
  for (const elsewhere of [false, true]) {
    const w = importWorld();
    const one = await planning(w);
    const next = await sent(w, "dana");
    const finish = () => w.imports.finish(at(w, next, "dana"));
    const [worker] = w.workers;
    // The thread does not end at once.
    worker.stop = () => {
      worker.stopped = true;
    };
    const other = w.services();
    await (elsewhere ? other : w.imports).stop(at(w, one));
    await other.idle();
    assert.equal(worker.stopped, !elsewhere);
    await refused(finish, "", busy);
    assert.equal(w.db.imports.has(one.importId), true);
    if (elsewhere) {
      w.clock.now += PLANNING_TIMES.renewMs;
      await Promise.all([...w.ticks].map((tick) => tick.run()));
      assert.equal(worker.stopped, true);
      await refused(finish, "", busy);
    }
    worker.end({ stopped: true });
    await w.imports.idle();
    assert.equal(w.db.imports.has(one.importId), false);
    assert.equal((await finish()).state, "planning");
  }
});

// Reverts: `job.actor = actor` in read; `authentication-required` in the tick's catch.
test("the work goes on with the newest sign-in check and ends with the person's access", async () => {
  const w = importWorld({ signedInMs: 1000 });
  const one = await planning(w);
  w.clock.now += 900;
  await w.imports.read(at(w, one));
  w.clock.now += 900;
  w.workers[0].options.onProgress({
    stage: "reading",
    rowsRead: 5,
    rowsCompared: 0,
  });
  await Promise.all([...w.ticks].map((tick) => tick.run()));
  assert.equal(w.workers[0].stopped, false);
  assert.equal(w.db.imports.get(one.importId).rowsRead, 5);
  w.signOut("bob");
  w.workers[0].options.onProgress({
    stage: "reading",
    rowsRead: 6,
    rowsCompared: 0,
  });
  await Promise.all([...w.ticks].map((tick) => tick.run()));
  assert.equal(w.workers[0].stopped, true);
  await w.imports.idle();
  assert.equal(w.db.imports.get(one.importId).rowsRead, 5);
  assert.equal(w.db.imports.get(one.importId).state, "planning");
});

// Reverts: `if (!stored && outcome.view)`; the catch around `startWorker`; both `closed` in finish.
test("a plan that cannot be kept and a worker that cannot start end as a plain error", async () => {
  const w = importWorld();
  w.db.refusePlans = true;
  const one = await ready(w);
  const kept = await w.imports.read(at(w, one));
  assert.equal(kept.state, "failed");
  assert.deepEqual(kept.error, {
    code: "import-failed",
    message: "Atlas could not work out this file.",
  });
  await refused(() => w.imports.commit(asked(at(w, one))), "", {
    status: 409,
    upload: "conflict",
  });

  const none = importWorld({
    startWorker() {
      throw new Error("no threads");
    },
  });
  const two = await sent(none);
  await none.imports.finish(at(none, two));
  await none.imports.idle();
  assert.equal((await none.imports.read(at(none, two))).state, "failed");

  const down = importWorld();
  const three = await planning(down);
  await down.imports.close();
  assert.equal(down.workers[0].stopped, true);
  await refused(
    () => down.imports.finish(at(down, three)),
    "capacity-exceeded",
  );
  // Closed while the finish is being written: no worker starts after that.
  const late = importWorld();
  const four = await sent(late);
  const finishing = late.imports.finish(at(late, four));
  await late.imports.close();
  await finishing;
  await late.imports.idle();
  assert.equal(late.workers.length, 0);
});

// Reverts: `tableImportLimits` in config.mjs; `importLimits` in composition.mjs.
test("ATLAS_TABLE_IMPORT_* reach the import services through config and composition", async () => {
  const composedWith = async (env) => {
    const { tableImportLimits } = loadManagedConfig(env, {
      requireDist: false,
    }).services;
    let given;
    const composed = composeManagedServices({
      services: {
        identity: configInput,
        cursorKeys: `k1:${"A".repeat(43)}`,
        ...(tableImportLimits ? { tableImportLimits } : {}),
      },
      logger: () => {},
      seams: {
        store: {
          ready: async () => true,
          read: async () => ({ rows: [] }),
          transaction: async () => ({ rows: [] }),
          close: async () => {},
        },
        createTableImportServices(config) {
          given = config;
          return createTableImportServices(config);
        },
      },
    });
    await composed.close();
    assert.ok(given);
    return given.importLimits;
  };
  assert.equal(await composedWith({}), undefined);
  assert.deepEqual(
    await composedWith({
      ATLAS_TABLE_IMPORT_FILE_BYTES: "1048576",
      ATLAS_TABLE_IMPORT_MEMORY_MB: "2048",
    }),
    { fileBytes: 1048576, memoryMb: 2048 },
  );
  for (const value of ["0", "-1", "1.5", "99999999999"])
    assert.throws(
      () =>
        loadManagedConfig(
          { ATLAS_TABLE_IMPORT_FILE_BYTES: value },
          { requireDist: false },
        ),
      /ATLAS_TABLE_IMPORT_FILE_BYTES must be a positive whole number/,
      value,
    );
});
