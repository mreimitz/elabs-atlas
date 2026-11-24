import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  FILE_FETCH_LIMITS,
  FILE_FETCH_TYPES,
  FILE_IMPORT_JOB_LIMITS,
  INTERRUPTED,
  createFileImportJobs,
} from "../../server/managed/file-import-jobs.mjs";
import {
  StoreError,
  limitReasonOf,
} from "../../server/managed/store-errors.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { ImageFetchError } from "../../server/managed/image-fetch.mjs";
import { ConvertError } from "../../server/managed/convert-service-client.mjs";
import {
  fileImportError,
  fileImportFailure,
} from "../../server/managed/routes/file-imports.mjs";
import {
  FILE_DATA_MAX_BYTES,
  fileImportTools,
  fileSource,
} from "../../server/managed/mcp/file-import-tools.mjs";
import { ToolArgumentError } from "../../server/managed/mcp/errors.mjs";

/*
 * DG-388 milestone 5: the file import job service (file-import-jobs.mjs) over an in-memory
 * store with the repository's semantics (conditional writes on a running job), the tool's
 * argument checks (file-import-tools.mjs) and the public error of a failed job
 * (routes/file-imports.mjs `fileImportFailure`). The PostgreSQL path, the composition and /mcp
 * are scripts/integration/managed-mcp-file-import.test.mjs.
 */

const PDF = new Uint8Array(Buffer.from("%PDF-1.7\n%%EOF\n"));

/** An in-memory `fileImportJobs` with the repository's rules, and a store over it. */
function memoryStore(clock) {
  const rows = new Map();
  const writes = [];
  const fileImportJobs = {
    async create(input) {
      for (const row of rows.values())
        if (
          row.createdBy === input.createdBy &&
          row.idempotencyKey === input.idempotencyKey
        )
          return null;
      const row = {
        ...input,
        state: "running",
        documentId: null,
        revisionId: null,
        result: null,
        error: null,
        createdAt: new Date(clock()).toISOString(),
        finishedAt: null,
      };
      rows.set(row.id, row);
      return { ...row };
    },
    async byKey({ createdBy, idempotencyKey }) {
      for (const row of rows.values())
        if (
          row.createdBy === createdBy &&
          row.idempotencyKey === idempotencyKey
        )
          return { ...row };
      return null;
    },
    async get({ id, createdBy }) {
      const row = rows.get(id);
      return row && row.createdBy === createdBy ? { ...row } : null;
    },
    async countRunning({ createdBy, now }) {
      return [...rows.values()].filter(
        (row) =>
          row.createdBy === createdBy &&
          row.state === "running" &&
          row.leaseUntil > now,
      ).length;
    },
    async renew({ id, leaseUntil }) {
      writes.push(["renew", id]);
      const row = rows.get(id);
      if (row?.state !== "running") return false;
      row.leaseUntil = leaseUntil;
      return true;
    },
    async finish({ id, documentId, revisionId, result, error, finishedAt }) {
      writes.push(["finish", id]);
      const row = rows.get(id);
      if (row?.state !== "running") return false;
      Object.assign(
        row,
        error === undefined
          ? { state: "done", documentId, revisionId, result, finishedAt }
          : { state: "failed", error, finishedAt },
      );
      return true;
    },
    async expire({ id, now, error }) {
      writes.push(["expire", id]);
      const row = rows.get(id);
      if (row?.state !== "running" || !(row.leaseUntil < now)) return false;
      Object.assign(row, { state: "failed", error, finishedAt: now });
      return true;
    },
    async purge({ before }) {
      let n = 0;
      for (const [id, row] of rows)
        if (row.createdAt < before) {
          rows.delete(id);
          n += 1;
        }
      return n;
    },
  };
  const tx = { fileImportJobs };
  return {
    rows,
    writes,
    store: {
      transaction: async (work) => work(tx),
      read: async (work) => work(tx),
    },
  };
}

function harness(overrides = {}) {
  let now = Date.parse("2026-11-24T10:00:00.000Z");
  const clock = () => now;
  const memory = memoryStore(clock);
  const calls = { authorize: [], importFile: [], fetch: [], authenticate: [] };
  const revoked = new Set();
  const intervals = [];
  let importAnswer = async () => ({
    documentId: randomUUID(),
    revisionId: randomUUID(),
    title: "Quarterly review",
    report: { pages: 3 },
  });
  let fetchAnswer = async () => ({ bytes: PDF });
  const jobs = createFileImportJobs({
    context: {
      store: memory.store,
      clock,
      authenticate: async (tx, who) => {
        calls.authenticate.push(who);
        if (revoked.has(who?.id))
          throw new StoreError("authentication-required");
        return { now: clock() };
      },
    },
    authorize: async (input) => {
      calls.authorize.push(input);
      if (input.folderId === FORBIDDEN) throw new StoreError("forbidden");
    },
    importFile: async (input) => {
      calls.importFile.push(input);
      return importAnswer(input);
    },
    fileImportType: (name) => /\.(pdf|docx|pptx|xlsx)$/i.test(name),
    maxBytes: 16,
    unavailable: () => undefined,
    fetchFile: {
      checkAddress(url) {
        if (!url.startsWith("https://"))
          throw new ImageFetchError("disallowed");
      },
      fetchImage: async (input) => {
        calls.fetch.push(input);
        return fetchAnswer(input);
      },
    },
    describeFailure: fileImportFailure,
    timers: {
      setInterval(fn, ms) {
        const handle = { fn, ms, cleared: false };
        intervals.push(handle);
        return handle;
      },
      clearInterval(handle) {
        handle.cleared = true;
      },
    },
    ...overrides,
  });
  return {
    jobs,
    memory,
    calls,
    intervals,
    advance: (ms) => {
      now += ms;
    },
    setImport: (fn) => {
      importAnswer = fn;
    },
    setFetch: (fn) => {
      fetchAnswer = fn;
    },
    revoke: (who) => revoked.add(who.id),
  };
}

const FORBIDDEN = randomUUID();
const actor = Object.freeze({ id: randomUUID() });
const other = Object.freeze({ id: randomUUID() });
const folderId = randomUUID();
const data = (bytes = PDF) => ({ kind: "data", bytes });
const startInput = (extra = {}) => ({
  actor,
  folderId,
  fileName: "Q3 review.pdf",
  source: data(),
  idempotencyKey: randomUUID(),
  ...extra,
});

async function rejectsWith(promise, check) {
  await assert.rejects(promise, (error) => {
    check(error);
    return true;
  });
}
const upload = (status, code) => (error) => {
  assert.ok(error instanceof StoreError, String(error));
  assert.equal(error.code, "invalid-upload");
  assert.equal(error.upload.status, status);
  assert.equal(error.upload.code, code);
};
const store = (code) => (error) => {
  assert.ok(error instanceof StoreError, String(error));
  assert.equal(error.code, code);
};

test("the reviewed limits and the download's types", () => {
  assert.deepEqual(FILE_IMPORT_JOB_LIMITS, {
    leaseMs: 90_000,
    renewMs: 30_000,
    maxRunning: 3,
    retentionMs: 7 * 24 * 60 * 60 * 1000,
  });
  assert.deepEqual(FILE_FETCH_LIMITS, {
    timeoutMs: 30_000,
    maxBytes: 16 * 1024 * 1024,
    maxRedirects: 3,
    rateCapacity: 5,
    rateRefillPerMinute: 5,
    maxInFlight: 2,
  });
  assert.equal(FILE_FETCH_TYPES.length, 5);
  assert.ok(FILE_FETCH_TYPES.includes("application/octet-stream"));
  assert.throws(
    () => createFileImportJobs({ context: { store: {} } }),
    /require the file import services/,
  );
});

test("a start answers a running job at once; the import ends done and the lease timer stops", async () => {
  const h = harness();
  const input = startInput();
  const job = await h.jobs.start(input);
  assert.equal(job.state, "running");
  assert.equal(job.folderId, folderId);
  assert.equal(job.fileName, "Q3 review.pdf");
  assert.equal(job.startedAt, "2026-11-24T10:00:00.000Z");
  assert.equal(job.replayed, undefined);
  const row = h.memory.rows.get(job.jobId);
  assert.equal(row.leaseUntil, "2026-11-24T10:01:30.000Z");
  assert.match(row.fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(row).includes("PDF-1.7"), false);
  assert.deepEqual(h.calls.authorize, [{ actor, folderId }]);
  await h.jobs.idle();
  assert.equal(h.calls.importFile.length, 1);
  assert.deepEqual(h.calls.importFile[0].bytes, PDF);
  assert.equal(h.calls.importFile[0].actor, actor);
  assert.equal(h.intervals.length, 1);
  assert.equal(h.intervals[0].ms, 30_000);
  assert.equal(h.intervals[0].cleared, true);
  const done = await h.jobs.status({ actor, jobId: job.jobId });
  assert.equal(done.state, "done");
  assert.equal(done.title, "Quarterly review");
  assert.deepEqual(done.report, { pages: 3 });
  assert.equal(typeof done.documentId, "string");
  assert.equal(typeof done.finishedAt, "string");
});

test("the renew timer extends the lease while the import runs", async () => {
  const h = harness();
  let release;
  h.setImport(
    () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            documentId: randomUUID(),
            revisionId: randomUUID(),
            title: "T",
            report: {},
          });
      }),
  );
  const job = await h.jobs.start(startInput());
  h.advance(30_000);
  h.intervals[0].fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    h.memory.rows.get(job.jobId).leaseUntil,
    "2026-11-24T10:02:00.000Z",
  );
  release();
  await h.jobs.idle();
  assert.equal(h.memory.rows.get(job.jobId).state, "done");
});

test("the job writes as its person: a person who lost access gets no renewal and no outcome", async () => {
  const h = harness();
  let release;
  h.setImport(
    () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            documentId: randomUUID(),
            revisionId: randomUUID(),
            title: "T",
            report: {},
          });
      }),
  );
  const job = await h.jobs.start(startInput());
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  // Eligible: the renewal passes the gate as the person and extends the lease.
  h.calls.authenticate.length = 0;
  h.advance(30_000);
  h.intervals[0].fn();
  await settle();
  assert.deepEqual(h.calls.authenticate, [actor]);
  assert.equal(
    h.memory.rows.get(job.jobId).leaseUntil,
    "2026-11-24T10:02:00.000Z",
  );
  // Access lost mid-import: no renewal, and the outcome is not written.
  h.revoke(actor);
  h.advance(30_000);
  h.intervals[0].fn();
  await settle();
  assert.equal(
    h.memory.rows.get(job.jobId).leaseUntil,
    "2026-11-24T10:02:00.000Z",
  );
  release();
  await h.jobs.idle();
  assert.equal(h.memory.rows.get(job.jobId).state, "running");
  assert.deepEqual(h.calls.authenticate, [actor, actor, actor]);
  assert.equal(
    h.memory.writes.some(([kind]) => kind === "finish"),
    false,
  );
});

test("refusals before any job: type, size, source, address, convert service, folder", async () => {
  const h = harness();
  await rejectsWith(
    h.jobs.start(startInput({ fileName: "notes.txt" })),
    upload(415, "unsupported-media-type"),
  );
  await rejectsWith(
    h.jobs.start(startInput({ source: data(new Uint8Array(17)) })),
    upload(413, "request-too-large"),
  );
  for (const source of [
    data(new Uint8Array(0)),
    { kind: "data", bytes: "text" },
    { kind: "path", path: "/etc/passwd" },
    undefined,
  ])
    await rejectsWith(
      h.jobs.start(startInput({ source })),
      store("invalid-input"),
    );
  await rejectsWith(
    h.jobs.start(
      startInput({ source: { kind: "url", url: "http://x/a.pdf" } }),
    ),
    (error) => {
      assert.ok(error instanceof ImageFetchError);
      assert.equal(error.code, "disallowed");
    },
  );
  await rejectsWith(
    h.jobs.start(startInput({ folderId: "not-a-uuid" })),
    store("invalid-input"),
  );
  await rejectsWith(
    h.jobs.start({ ...startInput(), extra: true }),
    store("invalid-input"),
  );
  await rejectsWith(
    h.jobs.start(startInput({ folderId: FORBIDDEN })),
    store("forbidden"),
  );
  // Without a usable convert service: its error, before the folder is even asked about.
  const setup = new Error("not configured");
  const bare = harness({ unavailable: () => setup });
  await rejectsWith(bare.jobs.start(startInput()), (error) =>
    assert.equal(error, setup),
  );
  assert.equal(bare.calls.authorize.length, 0);
  // Without a downloader, a url is refused.
  const noFetch = harness({ fetchFile: undefined });
  await rejectsWith(
    noFetch.jobs.start(
      startInput({ source: { kind: "url", url: "https://x/a.pdf" } }),
    ),
    store("invalid-input"),
  );
  assert.equal(h.memory.rows.size + bare.memory.rows.size, 0);
  assert.equal(h.calls.importFile.length, 0);
});

test("the same key answers the same job; another import under it is conflict", async () => {
  const h = harness();
  const input = startInput();
  const first = await h.jobs.start(input);
  await h.jobs.idle();
  const replay = await h.jobs.start({ ...input });
  assert.equal(replay.replayed, true);
  assert.equal(replay.jobId, first.jobId);
  assert.equal(replay.state, "done");
  for (const change of [
    { fileName: "Q4 review.pdf" },
    { folderId: randomUUID() },
    { source: data(new Uint8Array(Buffer.from("%PDF-1.6\n"))) },
    { source: { kind: "url", url: "https://x/Q3 review.pdf" } },
  ])
    await rejectsWith(h.jobs.start({ ...input, ...change }), store("conflict"));
  // Another person's same key is their own job.
  const theirs = await h.jobs.start({ ...input, actor: other });
  assert.notEqual(theirs.jobId, first.jobId);
  assert.equal(h.calls.importFile.length, 2);
});

test("a fourth running job of a person is 429; another person is not held", async () => {
  const h = harness();
  h.setImport(() => new Promise(() => {}));
  for (let n = 0; n < 3; n += 1) await h.jobs.start(startInput());
  let capped;
  await rejectsWith(h.jobs.start(startInput()), (error) => {
    upload(429, "capacity-exceeded")(error);
    capped = error;
  });
  // A stored limit, not a read budget: the tool answers limit-reached with its own advice.
  assert.equal(limitReasonOf(capped), "file-imports-running");
  const answered = toolError(capped, {
    requestId: "r",
    mapError: fileImportError,
  });
  const body = JSON.parse(answered.content[0].text);
  assert.equal(body.code, "limit-reached");
  assert.match(body.hint, /file_import_status until one of them/);
  assert.equal(h.memory.rows.size, 3);
  await h.jobs.start(startInput({ actor: other }));
  // A job whose lease ended no longer counts.
  h.advance(FILE_IMPORT_JOB_LIMITS.leaseMs + 1);
  await h.jobs.start(startInput());
});

test("jobs older than seven days are deleted at a start", async () => {
  const h = harness();
  const old = await h.jobs.start(startInput());
  await h.jobs.idle();
  h.advance(FILE_IMPORT_JOB_LIMITS.retentionMs + 1);
  await h.jobs.start(startInput());
  assert.equal(h.memory.rows.has(old.jobId), false);
  await rejectsWith(
    h.jobs.status({ actor, jobId: old.jobId }),
    store("not-found"),
  );
});

test("a job whose lease ended is failed interrupted; a late finish changes nothing", async () => {
  const h = harness();
  let release;
  h.setImport(
    () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            documentId: randomUUID(),
            revisionId: randomUUID(),
            title: "T",
            report: {},
          });
      }),
  );
  const job = await h.jobs.start(startInput());
  // Within the lease the job is running, and nothing is written.
  h.advance(FILE_IMPORT_JOB_LIMITS.leaseMs);
  assert.equal(
    (await h.jobs.status({ actor, jobId: job.jobId })).state,
    "running",
  );
  assert.equal(h.memory.writes.filter(([kind]) => kind === "expire").length, 0);
  h.advance(1);
  const lost = await h.jobs.status({ actor, jobId: job.jobId });
  assert.equal(lost.state, "failed");
  assert.deepEqual(lost.error, INTERRUPTED);
  release();
  await h.jobs.idle();
  const after = await h.jobs.status({ actor, jobId: job.jobId });
  assert.equal(after.state, "failed");
  assert.equal(after.error.code, "interrupted");
});

test("only the person who started a job reads it", async () => {
  const h = harness();
  const job = await h.jobs.start(startInput());
  await rejectsWith(
    h.jobs.status({ actor: other, jobId: job.jobId }),
    store("not-found"),
  );
  await rejectsWith(
    h.jobs.status({ actor, jobId: randomUUID() }),
    store("not-found"),
  );
  await rejectsWith(
    h.jobs.status({ actor, jobId: "nope" }),
    store("invalid-input"),
  );
});

test("a url is downloaded by the job, as the person, within the import's size", async () => {
  const h = harness();
  const job = await h.jobs.start(
    startInput({ source: { kind: "url", url: "https://files.example/a.pdf" } }),
  );
  await h.jobs.idle();
  assert.deepEqual(h.calls.fetch, [
    { actor, url: "https://files.example/a.pdf", maxBytes: 16 },
  ]);
  assert.deepEqual(h.calls.importFile[0].bytes, PDF);
  assert.equal(
    (await h.jobs.status({ actor, jobId: job.jobId })).state,
    "done",
  );
});

test("a failed download or import is the job's public error", async () => {
  const cases = [
    [
      () => {
        throw new ImageFetchError("not-image");
      },
      { status: 422, code: "validation-failed", retryable: false },
    ],
    [
      () => {
        throw new ImageFetchError("rate-limited");
      },
      { status: 429, code: "capacity-exceeded", retryable: true },
    ],
    [
      () => {
        throw new ImageFetchError("too-large");
      },
      { status: 413, code: "request-too-large", retryable: false },
    ],
  ];
  for (const [fetch, expected] of cases) {
    const h = harness();
    h.setFetch(fetch);
    const job = await h.jobs.start(
      startInput({
        source: { kind: "url", url: "https://files.example/a.pdf" },
      }),
    );
    await h.jobs.idle();
    const failed = await h.jobs.status({ actor, jobId: job.jobId });
    assert.equal(failed.state, "failed");
    const { message, ...rest } = failed.error;
    assert.deepEqual(rest, expected);
    assert.match(message, /\.$/);
    assert.equal(h.calls.importFile.length, 0);
  }
  // An import refusal is the upload route's public error.
  const h = harness();
  h.setImport(async () => {
    throw new StoreError("forbidden");
  });
  const job = await h.jobs.start(startInput());
  await h.jobs.idle();
  const failed = await h.jobs.status({ actor, jobId: job.jobId });
  assert.equal(failed.error.status, 403);
  assert.equal(failed.error.code, "forbidden");
  assert.equal(failed.error.retryable, false);
});

test("fileImportFailure: a convert service's own retryable flag; any other 429 or 503 retries", () => {
  const busy = new ConvertError("busy", { retryable: true });
  const failure = fileImportFailure(busy);
  assert.equal(failure.retryable, busy.retryable === true);
  const unavailable = fileImportFailure(new StoreError("unavailable"));
  assert.equal(unavailable.retryable, unavailable.status === 503);
  // Never an internal message.
  const internal = fileImportFailure(new Error("secret detail at /srv/x"));
  assert.equal(internal.message.includes("secret detail"), false);
  // An unknown failure is the transport's non-leaking 503, as the upload route answers it.
  assert.equal(internal.status, 503);
  assert.equal(internal.code, "service-unavailable");
  // The MCP tool's mapping is the upload route's.
  assert.equal(typeof fileImportError, "function");
});

test("fileSource: exactly one of data and url, well-formed base64, a file name not a path", () => {
  const base64 = Buffer.from(PDF).toString("base64");
  const issue = (args, pattern) =>
    assert.throws(
      () => fileSource(args),
      (error) =>
        error instanceof ToolArgumentError &&
        pattern.test(error.issues.join(" ")),
      JSON.stringify(args).slice(0, 80),
    );
  issue({}, /as data .* or as url/);
  issue(
    { data: base64, url: "https://x/a.pdf", fileName: "a.pdf" },
    /not both/,
  );
  issue({ data: base64 }, /fileName: required with data/);
  issue(
    { data: `data:application/pdf;base64,${base64}`, fileName: "a.pdf" },
    /without a data: URL prefix/,
  );
  issue({ data: "abc", fileName: "a.pdf" }, /standard base64/);
  issue({ data: "ab\ncd==", fileName: "a.pdf" }, /standard base64/);
  issue({ data: "a-b_", fileName: "a.pdf" }, /standard base64/);
  issue({ data: "====", fileName: "a.pdf" }, /standard base64|empty/);
  issue(
    {
      data: "A".repeat(4 * Math.ceil((FILE_DATA_MAX_BYTES + 3) / 3)),
      fileName: "a.pdf",
    },
    /at most/,
  );
  for (const fileName of ["../a.pdf", "a\\b.pdf", " a.pdf", "a\u0000.pdf"])
    issue({ data: base64, fileName }, /not a path/);
  issue({ url: "https://x/" }, /fileName: required when the address/);
  issue({ url: "not an address" }, /fileName: required when the address/);

  const sent = fileSource({ data: base64, fileName: "Q3 review.pdf" });
  assert.equal(sent.fileName, "Q3 review.pdf");
  assert.equal(sent.source.kind, "data");
  assert.deepEqual(new Uint8Array(sent.source.bytes), PDF);
  // Exactly the cap decodes.
  const atCap = Buffer.alloc(FILE_DATA_MAX_BYTES, 1).toString("base64");
  assert.equal(
    fileSource({ data: atCap, fileName: "a.pdf" }).source.bytes.length,
    FILE_DATA_MAX_BYTES,
  );
  assert.deepEqual(
    fileSource({ url: "https://x/reports/Q3%20review.pdf?v=2" }),
    {
      fileName: "Q3 review.pdf",
      source: { kind: "url", url: "https://x/reports/Q3%20review.pdf?v=2" },
    },
  );
  assert.equal(
    fileSource({ url: "https://x/view", fileName: "a.docx" }).fileName,
    "a.docx",
  );
});

test("the tools: file_import starts with a generated key and answers next; a refused address is an argument issue", async () => {
  const started = [];
  const fileImports = {
    async start(input) {
      started.push(input);
      if (input.source.kind === "url" && input.source.url.includes("private"))
        throw new ImageFetchError("disallowed");
      return {
        jobId: randomUUID(),
        state: "running",
        folderId: input.folderId,
        fileName: input.fileName,
        startedAt: "2026-11-24T10:00:00.000Z",
      };
    },
    async status({ jobId }) {
      return {
        jobId,
        state: "failed",
        error: { ...INTERRUPTED },
      };
    },
  };
  const tools = fileImportTools({
    tool: (definition) => definition,
    envelope: (bytes) => bytes + 1,
    fileImports,
  });
  assert.deepEqual(
    tools.map((entry) => entry.name),
    ["file_import", "file_import_status"],
  );
  const [importTool, statusTool] = tools;
  assert.equal(importTool.kind, "write");
  assert.deepEqual(importTool.required, ["folderId"]);
  assert.equal(importTool.mapError, fileImportError);
  const state = {};
  const answer = await importTool.run({
    actor,
    args: { folderId, url: "https://files.example/a.pdf" },
    state,
  });
  assert.equal(answer.state, "running");
  assert.match(answer.next, /file_import_status/);
  assert.match(answer.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.equal(state.idempotencyKey, answer.idempotencyKey);
  assert.equal(started[0].idempotencyKey, answer.idempotencyKey);
  assert.deepEqual(importTool.errorExtra(state), {
    idempotencyKey: answer.idempotencyKey,
  });
  await assert.rejects(
    importTool.run({
      actor,
      args: { folderId, url: "https://private.example/a.pdf" },
      state: {},
    }),
    (error) =>
      error instanceof ToolArgumentError &&
      /url: use a public https/.test(error.issues[0]),
  );
  const status = await statusTool.run({ actor, args: { jobId: randomUUID() } });
  assert.equal(status.state, "failed");
  assert.match(status.next, /new idempotencyKey/);
});
