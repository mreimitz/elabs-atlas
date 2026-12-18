import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  RenderJobError,
  planRenderPages,
} from "../../server/managed/render-jobs.mjs";
import {
  createExportRecords,
  storyPdfParts,
} from "../../server/managed/export-records.mjs";
import {
  RENDER_JOBS_PER_PERSON,
  RENDER_JOBS_WAITING_PER_PERSON,
  STORY_PRINT_VIEW,
  createStoryExports,
  storyPdfFilename,
  storyPrintPageUrl,
} from "../../server/managed/story-exports.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

// DG-226 milestones 3 and 5: the story PDF and scene thumbnails over the render grant and the
// render service client. Fake manifest service, grants and service; the real server and routes.

const fixture = JSON.parse(
  await readFile(
    new URL(
      "../../tests/fixtures/story-player/print-plan-parity.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const STORY = fixture.manifest.story;
const ORIGIN = "https://atlas.example.test";
const HOST = "atlas.example.test";
const CSRF = "c".repeat(43);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(32, 1)]);

const person = () => ({ id: randomUUID(), objectId: randomUUID() });

/** The manifest service: `readable(actor)` decides; every read is counted. */
function manifestService({
  readable = () => true,
  manifest = fixture.manifest,
} = {}) {
  const reads = [];
  return {
    reads,
    manifest: async ({ actor, documentId, view }) => {
      reads.push({ actor: actor.id, documentId, view });
      if (documentId !== STORY || !readable(actor))
        throw new StoreError("not-found");
      return structuredClone(manifest);
    },
  };
}

function fakeGrants() {
  const minted = [];
  // DG-575: the placed assets of each minted manifest.
  const placed = [];
  const ended = [];
  return {
    minted,
    placed,
    ended,
    grants: {
      origin: ORIGIN,
      mint: ({ jobId, actor, manifest, deadlineMs }) => {
        minted.push({
          jobId,
          actor: actor.id,
          story: manifest.story,
          deadlineMs,
        });
        placed.push(manifest.placedAssets ?? null);
        return { grant: `grant-${jobId}`, expiresAt: Date.now() + 60_000 };
      },
      end: (jobId) => ended.push(jobId),
    },
  };
}

/** The service: answers the plan's pages (or what `answer` says), PNG bytes name the job. */
function fakeService({ answer } = {}) {
  const jobs = [];
  return {
    jobs,
    service: {
      run: async (job) => {
        jobs.push(job);
        if (answer) return answer(job, jobs.length);
        if (job.kind === "pdf")
          return { pdf: PDF, pageCount: fixture.pages.length };
        return {
          pages: fixture.pages.map((page, index) => ({
            index,
            scene: page.key,
            kind: page.kind,
            png: Buffer.from(`png-${jobs.length}-${index}-${job.width}`),
            width: job.width,
            height: Math.round((job.width * 9) / 16),
          })),
        };
      },
    },
  };
}

function fakeRecords() {
  const calls = [];
  return {
    calls,
    records: {
      recordStoryPdf: async (input) => {
        calls.push(input);
        return { id: randomUUID(), route: input.route };
      },
    },
  };
}

function setup(options = {}) {
  const manifests = manifestService(options);
  const grants = fakeGrants();
  const service = fakeService(options);
  const records = fakeRecords();
  const logs = [];
  let now = 1_000_000;
  const exports = createStoryExports({
    manifests,
    renderGrants: grants.grants,
    renderService: service.service,
    records: records.records,
    logger: (entry) => logs.push(entry),
    clock: () => now,
    ...options.exportOptions,
  });
  return {
    manifests,
    grants,
    service,
    records,
    logs,
    exports,
    advance: (ms) => (now += ms),
  };
}

/**
 * DG-64: the number of service jobs run at each manifest read, so a test pins that the recheck
 * read comes after the drawing (`reads` and `jobs` are a test's own arrays).
 */
function jobsAtEachRead(reads, jobs) {
  const at = [];
  const push = reads.push.bind(reads);
  Object.defineProperty(reads, "push", {
    value: (...entries) => {
      at.push(jobs.length);
      return push(...entries);
    },
  });
  return at;
}

const failsWith = (code, status) => (error) => {
  assert.ok(error instanceof RenderJobError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.status, status);
  return true;
};

test("without grants or the service every call is 503 render-unavailable", async () => {
  const exports = createStoryExports({ manifests: manifestService() });
  assert.equal(exports.configured, false);
  const actor = person();
  await assert.rejects(
    exports.pdf({ actor, storyId: STORY }),
    failsWith("render-unavailable", 503),
  );
  await assert.rejects(
    exports.thumbnail({ actor, storyId: STORY, scene: "s-open" }),
    failsWith("render-unavailable", 503),
  );
});

test("pdf: reads as the person, draws the print page under its own grant, records, then answers", async () => {
  const t = setup();
  const actor = person();
  const readAfter = jobsAtEachRead(t.manifests.reads, t.service.jobs);
  const result = await t.exports.pdf({
    actor,
    storyId: STORY,
    requestId: "r1",
  });
  // DG-64: read before drawing, and again as the person once drawn (the access recheck).
  assert.deepEqual(t.manifests.reads, [
    { actor: actor.id, documentId: STORY, view: STORY_PRINT_VIEW },
    { actor: actor.id, documentId: STORY, view: STORY_PRINT_VIEW },
  ]);
  assert.deepEqual(readAfter, [0, 1], "the recheck read follows the job");
  assert.equal(STORY_PRINT_VIEW, "publication-live");
  assert.equal(t.grants.minted.length, 1);
  assert.equal(t.grants.minted[0].actor, actor.id);
  const [job] = t.service.jobs;
  assert.equal(job.kind, "pdf");
  assert.equal(job.origin, ORIGIN);
  assert.equal(job.pageUrl, storyPrintPageUrl(STORY));
  assert.equal(job.pageUrl, `/#story/${STORY}&print-pdf&render`);
  assert.equal(job.jobId, t.grants.minted[0].jobId);
  assert.equal(job.grant, `grant-${job.jobId}`);
  assert.deepEqual(t.grants.ended, [job.jobId], "the grant ends with the job");
  // The record names the requester's manifest and its plan: one part per page.
  assert.equal(t.records.calls.length, 1);
  const [record] = t.records.calls;
  assert.equal(record.actor, actor);
  assert.equal(record.storyId, STORY);
  assert.equal(record.manifest.revisionId, fixture.manifest.revisionId);
  assert.deepEqual(
    record.plan.map((page) => page.key),
    fixture.pages.map((page) => page.key),
  );
  assert.ok(result.pdf.equals(PDF));
  assert.equal(result.pageCount, fixture.pages.length);
  assert.equal(result.filename, "parity.pdf");
  const log = t.logs.find((entry) => entry.event === "story-export");
  assert.equal(log.outcome, "ok");
  assert.equal(
    JSON.stringify(t.logs).includes("grant-"),
    false,
    "no grant logged",
  );
});

test("pdf: no record and no file when the page count differs or the service fails", async () => {
  const short = setup({
    answer: () => ({ pdf: PDF, pageCount: fixture.pages.length - 1 }),
  });
  await assert.rejects(
    short.exports.pdf({ actor: person(), storyId: STORY }),
    failsWith("render-failed", 500),
  );
  assert.equal(short.records.calls.length, 0);
  assert.equal(short.grants.ended.length, 1, "the grant ends anyway");

  const down = setup({
    answer: () => {
      throw new RenderJobError("render-unavailable", 503, { retryable: true });
    },
  });
  await assert.rejects(
    down.exports.pdf({ actor: person(), storyId: STORY }),
    failsWith("render-unavailable", 503),
  );
  assert.equal(down.records.calls.length, 0);
  assert.equal(down.grants.ended.length, 1);
});

test("pdf: a story the person may not read, or a personal API key, never reaches a grant", async () => {
  const t = setup({ readable: () => false });
  await assert.rejects(
    t.exports.pdf({ actor: person(), storyId: STORY }),
    failsWith("not-found", 404),
  );
  const open = setup();
  await assert.rejects(
    open.exports.pdf({
      actor: { ...person(), credential: { kind: "api-key" } },
      storyId: STORY,
    }),
    failsWith("not-found", 404),
  );
  assert.equal(open.manifests.reads.length, 0);
  for (const each of [t, open]) {
    assert.equal(each.grants.minted.length, 0);
    assert.equal(each.service.jobs.length, 0);
  }
});

test("thumbnail: one route job per person and access, kept for 5 minutes, read checked each time", async () => {
  const t = setup();
  const alice = person();
  const first = await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-map",
  });
  assert.equal(first.kind, "static-fallback");
  assert.equal(first.png.toString(), "png-1-1-480", "the default width is 480");
  assert.equal(t.service.jobs[0].kind, "png");
  assert.equal(t.service.jobs[0].width, 480);
  // A placeholder scene answers its placeholder page.
  const secret = await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-secret",
  });
  assert.equal(secret.kind, "placeholder");
  assert.equal(
    t.service.jobs.length,
    1,
    "the second scene came from the kept route",
  );
  assert.equal(
    t.manifests.reads.length,
    2,
    "the manifest is read before every lookup",
  );

  // Another person, or another width, is another key.
  const bob = person();
  await t.exports.thumbnail({ actor: bob, storyId: STORY, scene: "s-map" });
  await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-map",
    width: 320,
  });
  assert.equal(t.service.jobs.length, 3);

  // Past five minutes the route is drawn again.
  t.advance(5 * 60_000);
  await t.exports.thumbnail({ actor: alice, storyId: STORY, scene: "s-map" });
  assert.equal(t.service.jobs.length, 4);

  const logs = t.logs.filter((entry) => entry.event === "story-thumbnail");
  assert.deepEqual(
    logs.map((entry) => entry.cache),
    ["miss", "hit", "miss", "miss", "miss"],
  );
  assert.equal(logs.at(-1).cacheHits, 1);
  assert.equal(logs.at(-1).cacheMisses, 4);
});

test("thumbnail: a person who lost read access gets 404, never the kept image", async () => {
  let allowed = true;
  const t = setup({ readable: () => allowed });
  const actor = person();
  await t.exports.thumbnail({ actor, storyId: STORY, scene: "s-open" });
  allowed = false;
  await assert.rejects(
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-open" }),
    failsWith("not-found", 404),
  );
  assert.equal(t.service.jobs.length, 1);
});

test("thumbnail: a changed access (a scene now restricted) is a new key", async () => {
  let manifest = fixture.manifest;
  const manifests = {
    manifest: async () => structuredClone(manifest),
  };
  const service = fakeService({
    answer: (_job, n) => {
      const plan =
        manifest === fixture.manifest ? fixture.pages : restrictedPages;
      return {
        pages: plan.map((page, index) => ({
          index,
          scene: page.key,
          kind: page.kind,
          png: Buffer.from(`png-${n}-${index}`),
          width: 480,
          height: 270,
        })),
      };
    },
  });
  const restricted = structuredClone(fixture.manifest);
  restricted.scenes[0] = { id: "s-open", status: "restricted", fallback: "" };
  const restrictedPages = fixture.pages.map((page) =>
    page.key === "s-open"
      ? {
          key: "s-open",
          kind: "placeholder",
          status: "restricted",
          fallback: "",
        }
      : page,
  );
  const exports = createStoryExports({
    manifests,
    renderGrants: fakeGrants().grants,
    renderService: service.service,
    records: fakeRecords().records,
  });
  const actor = person();
  assert.equal(
    (await exports.thumbnail({ actor, storyId: STORY, scene: "s-open" })).kind,
    "slide",
  );
  manifest = restricted;
  const after = await exports.thumbnail({
    actor,
    storyId: STORY,
    scene: "s-open",
  });
  assert.equal(after.kind, "placeholder");
  assert.equal(service.jobs.length, 2);
});

test("thumbnail: unknown scene 404, bad width 400, service pages checked against the plan", async () => {
  const t = setup();
  await assert.rejects(
    t.exports.thumbnail({ actor: person(), storyId: STORY, scene: "s-nope" }),
    failsWith("not-found", 404),
  );
  for (const width of [319, 961, 480.5])
    await assert.rejects(
      t.exports.thumbnail({
        actor: person(),
        storyId: STORY,
        scene: "s-open",
        width,
      }),
      failsWith("invalid-request", 400),
    );
  assert.equal(t.service.jobs.length, 0);

  for (const bend of [
    (pages) => pages.slice(1),
    (pages) => pages.map((p, i) => (i === 2 ? { ...p, kind: "slide" } : p)),
    (pages) => pages.map((p, i) => (i === 0 ? { ...p, scene: "s-end" } : p)),
  ]) {
    const off = setup({
      answer: () => ({
        pages: bend(
          fixture.pages.map((page, index) => ({
            index,
            scene: page.key,
            kind: page.kind,
            png: Buffer.from("x"),
            width: 480,
            height: 270,
          })),
        ),
      }),
    });
    await assert.rejects(
      off.exports.thumbnail({
        actor: person(),
        storyId: STORY,
        scene: "s-open",
      }),
      failsWith("render-failed", 500),
    );
    // Nothing is kept: the next call draws again.
    await assert.rejects(
      off.exports.thumbnail({
        actor: person(),
        storyId: STORY,
        scene: "s-open",
      }),
      failsWith("render-failed", 500),
    );
    assert.equal(off.service.jobs.length, 2);
  }
});

test("thumbnail: a requested width snaps up to 320, 480, 640 or 960; one bucket is one job", async () => {
  // Every width 320..960 as its own key would let one reader keep the shared service busy.
  const t = setup();
  const actor = person();
  const draw = (width) =>
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-map", width });
  const a = await draw(481);
  assert.equal(t.service.jobs.length, 1);
  assert.equal(t.service.jobs[0].width, 640, "481 is drawn at 640");
  assert.equal(a.width, 640);
  const b = await draw(600);
  assert.equal(t.service.jobs.length, 1, "481 and 600 share one kept route");
  assert.equal(b.png.toString(), a.png.toString());
  await draw(640);
  assert.equal(t.service.jobs.length, 1, "640 is the same bucket");
  await draw(321);
  assert.equal(t.service.jobs.length, 2);
  assert.equal(t.service.jobs[1].width, 480);
  await draw(400);
  assert.equal(t.service.jobs.length, 2, "321 and 400 share the 480 bucket");
  await draw(320);
  await draw(641);
  await draw(959);
  assert.deepEqual(
    t.service.jobs.map((job) => job.width),
    [640, 480, 320, 960],
  );
  // Concurrent misses in one bucket share the job too.
  const other = person();
  await Promise.all([
    t.exports.thumbnail({
      actor: other,
      storyId: STORY,
      scene: "s-map",
      width: 700,
    }),
    t.exports.thumbnail({
      actor: other,
      storyId: STORY,
      scene: "s-map",
      width: 900,
    }),
  ]);
  assert.equal(t.service.jobs.length, 5);
  assert.equal(t.service.jobs[4].width, 960);
});

test("thumbnail: concurrent misses share one job", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const t = setup({
    answer: async (job, n) => {
      await gate;
      return {
        pages: fixture.pages.map((page, index) => ({
          index,
          scene: page.key,
          kind: page.kind,
          png: Buffer.from(`png-${n}-${index}`),
          width: 480,
          height: 270,
        })),
      };
    },
  });
  const actor = person();
  const both = Promise.all([
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-open" }),
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-end" }),
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  const [open, end] = await both;
  assert.equal(t.service.jobs.length, 1);
  assert.equal(open.png.toString(), "png-1-0");
  assert.equal(end.png.toString(), `png-1-${fixture.pages.length - 1}`);
});

test("F2: one person runs one render job at a time; the next four wait in turn, one more is 429", async () => {
  // DG-226 F2: the service draws two jobs at once and answers busy beyond them, so a person
  // repeating PDF or thumbnail requests must not hold both (security review 2026-11-23).
  assert.equal(RENDER_JOBS_PER_PERSON, 1);
  assert.equal(RENDER_JOBS_WAITING_PER_PERSON, 4);
  const holds = [];
  const running = new Map();
  let most = 0;
  let owner;
  const t = setup({
    answer: async (job) => {
      const who = owner(job.jobId);
      running.set(who, (running.get(who) ?? 0) + 1);
      most = Math.max(most, running.get(who));
      await new Promise((resolve) => holds.push(resolve));
      running.set(who, running.get(who) - 1);
      if (job.kind === "pdf")
        return { pdf: PDF, pageCount: fixture.pages.length };
      return {
        pages: fixture.pages.map((page, index) => ({
          index,
          scene: page.key,
          kind: page.kind,
          png: Buffer.from(`png-${job.jobId}-${index}`),
          width: job.width,
          height: Math.round((job.width * 9) / 16),
        })),
      };
    },
  });
  owner = (jobId) =>
    t.grants.minted.find((grant) => grant.jobId === jobId).actor;
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await tick();
  };
  const ana = person();
  const ben = person();
  const thumb = (actor, width) =>
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-open", width });
  // Ana: four thumbnail buckets and a PDF, so five jobs; Ben one thumbnail.
  const asked = [
    thumb(ana, 320),
    thumb(ana, 480),
    thumb(ana, 640),
    thumb(ana, 960),
    t.exports.pdf({ actor: ana, storyId: STORY, requestId: "r1" }),
    thumb(ben, 480),
  ];
  await settle();
  assert.equal(t.service.jobs.length, 2, "one job of Ana's, Ben's beside it");
  assert.deepEqual(
    t.service.jobs.map((job) => owner(job.jobId)),
    [ana.id, ben.id],
  );
  assert.equal(t.grants.minted.length, 2, "a waiting job has no grant yet");
  // A sixth of Ana's (one running, four waiting) is refused before any grant, retryable.
  await assert.rejects(
    t.exports.pdf({ actor: ana, storyId: STORY, requestId: "r2" }),
    (error) =>
      failsWith("capacity-exceeded", 429)(error) && error.retryable === true,
  );
  assert.equal(t.grants.minted.length, 2);
  // A waiting job whose caller leaves gives its place back.
  const leave = new AbortController();
  // Ana's queue is full; Ben's is not: his second job waits behind his first.
  const benPdf = t.exports.pdf({
    actor: ben,
    storyId: STORY,
    requestId: "r3",
    signal: leave.signal,
  });
  await settle();
  assert.equal(t.service.jobs.length, 2);
  leave.abort();
  await assert.rejects(benPdf, failsWith("render-cancelled", 503));
  // Each finished job hands the person's slot to their next, in the order asked.
  while (holds.length) {
    holds.shift()();
    await settle();
  }
  await Promise.all(asked);
  assert.equal(most, 1, "nobody ever had two jobs on the service");
  assert.equal(t.service.jobs.length, 6, "the cancelled job never ran");
  assert.deepEqual(
    t.service.jobs.map((job) => [owner(job.jobId), job.kind, job.width]),
    [
      [ana.id, "png", 320],
      [ben.id, "png", 480],
      [ana.id, "png", 480],
      [ana.id, "png", 640],
      [ana.id, "png", 960],
      [ana.id, "pdf", undefined],
    ],
  );
  // Every slot was given back: Ana's next job runs at once.
  const next = t.exports.pdf({ actor: ana, storyId: STORY, requestId: "r4" });
  await settle();
  assert.equal(t.service.jobs.length, 7);
  holds.shift()();
  await next;
});

test("story PDF parts: one per page, ids only where the scene was read", () => {
  const plan = [
    {
      key: "a",
      page: "slide",
      entry: {
        documentId: STORY,
        revisionId: fixture.manifest.revisionId,
        publicationId: fixture.manifest.publicationId,
      },
    },
    {
      key: "b",
      page: "native",
      entry: { documentId: STORY, revisionId: fixture.manifest.revisionId },
    },
    { key: "c", page: "placeholder", status: "withdrawn", fallback: "" },
    { key: "d", page: "placeholder", status: "missing", fallback: "" },
    { key: "e", page: "placeholder", status: "cycle", fallback: "" },
  ];
  assert.deepEqual(
    storyPdfParts(plan).map((part) => [
      part.status,
      part.publicationId !== null,
      part.documentId !== null,
    ]),
    [
      ["published", true, true],
      ["draft", false, true],
      ["restricted", false, false],
      ["restricted", false, false],
      ["cycle", false, false],
    ],
  );
  assert.ok(
    storyPdfParts(plan).every(
      (part) => part.depth === 0 && part.name === "story",
    ),
  );
  assert.throws(() => storyPdfParts([{ key: "x", page: "slide", entry: {} }]), {
    name: "StoreError",
  });
});

test("story PDF file names are ASCII slugs", () => {
  assert.equal(storyPdfFilename("Parity"), "parity.pdf");
  assert.equal(storyPdfFilename('Q3 "Plan" / Ünïcode'), "q3-plan-unicode.pdf");
  assert.equal(storyPdfFilename(""), "story.pdf");
  assert.equal(storyPdfFilename("日本"), "story.pdf");
  assert.ok(storyPdfFilename("a".repeat(500)).length <= 84);
});

// ---- the routes, on the real server ----

async function startServer(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-story-exports-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"), { recursive: true });
  await writeFile(
    join(dir, "dist", "index.html"),
    "<!doctype html><title>Atlas</title>",
  );
  await writeFile(
    join(dir, "dist", ".atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          host: HOST,
          ...(body === undefined
            ? {}
            : { "content-length": String(Buffer.byteLength(body)) }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(bytes.toString("utf8"));
          } catch {
            /* not JSON */
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            bytes,
            json,
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** Sessions `s-<name>` authenticate as `people[name]`. */
function routeDependencies(people, storyExports) {
  return {
    identity: {
      origin: ORIGIN,
      authenticate: async ({ sessionToken }) => {
        const who = people[String(sessionToken).replace(/^s-/, "")];
        if (!who) throw new IdentityError("authentication-required");
        return who;
      },
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe: async ({ origin, csrfToken }) => {
        if (origin !== ORIGIN || csrfToken !== CSRF)
          throw new IdentityError("csrf-invalid");
      },
      csrf: async () => ({ token: CSRF }),
    },
    ...(storyExports ? { storyExports } : {}),
  };
}

const cookie = (name) => ({ cookie: `__Host-atlas_session=s-${name}` });
const unsafe = (name) => ({
  ...cookie(name),
  origin: ORIGIN,
  "x-csrf-token": CSRF,
  "content-type": "application/json",
});

test("route: the PDF is sent after its record, no-store, as an attachment", async (t) => {
  const s = setup();
  const alice = person();
  const port = await startServer(t, routeDependencies({ alice }, s.exports));
  const body = JSON.stringify({ acknowledgeUngoverned: true });
  const ok = await call(port, `/api/v1/stories/${STORY}/pdf`, {
    method: "POST",
    headers: unsafe("alice"),
    body,
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "application/pdf");
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.equal(ok.headers["x-content-type-options"], "nosniff");
  assert.equal(
    ok.headers["content-disposition"],
    'attachment; filename="parity.pdf"',
  );
  assert.match(ok.headers["x-atlas-export-record"], /^[0-9a-f-]{36}$/);
  assert.ok(ok.bytes.equals(PDF));
  assert.equal(s.records.calls.length, 1);

  // CSRF, body, query and session are checked before anything is drawn.
  const before = s.service.jobs.length;
  for (const [headers, payload, path, status] of [
    [{ ...unsafe("alice"), "x-csrf-token": "x".repeat(43) }, body, "", 403],
    [
      unsafe("alice"),
      JSON.stringify({ acknowledgeUngoverned: false }),
      "",
      400,
    ],
    // Only `route` (a story id) and `revisionId` (a lowercase UUID) may join the ack.
    ...[
      { route: "Main" },
      { route: "" },
      { route: 7 },
      { route: null },
      { route: "main&print-pdf" },
      { route: "a".repeat(65) },
      { revisionId: "head" },
      { revisionId: "AAAAAAAA-2222-4222-8222-222222222222" },
      { revisionId: null },
      { scene: "s-open" },
      { route: "main", draft: true },
    ].map((extra) => [
      unsafe("alice"),
      JSON.stringify({ acknowledgeUngoverned: true, ...extra }),
      "",
      400,
    ]),
    [unsafe("alice"), JSON.stringify({ route: "main" }), "", 400],
    [unsafe("alice"), body, "?route=main", 400],
    [unsafe("nobody"), body, "", 401],
    [{ ...unsafe("alice"), cookie: "" }, body, "", 401],
  ]) {
    const refused = await call(port, `/api/v1/stories/${STORY}/pdf${path}`, {
      method: "POST",
      headers,
      body: payload,
    });
    assert.equal(refused.status, status, `${status} ${path} ${payload}`);
  }
  assert.equal(s.service.jobs.length, before);
});

test("route: without the render service both routes are 503 render-unavailable", async (t) => {
  const alice = person();
  const port = await startServer(t, routeDependencies({ alice }, null));
  const pdf = await call(port, `/api/v1/stories/${STORY}/pdf`, {
    method: "POST",
    headers: unsafe("alice"),
    body: JSON.stringify({ acknowledgeUngoverned: true }),
  });
  assert.equal(pdf.status, 503);
  assert.equal(pdf.json.code, "render-unavailable");
  const thumb = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-open`,
    {
      headers: cookie("alice"),
    },
  );
  assert.equal(thumb.status, 503);
  assert.equal(thumb.json.code, "render-unavailable");
  // Readiness never waits for the render service.
  const ready = await call(port, "/health/live");
  assert.equal(ready.status, 200);
});

test("DG-382 route: without a render service every render route says so, not retryable, without Retry-After", async (t) => {
  const alice = person();
  const routes = [
    [
      "pdf",
      `/api/v1/stories/${STORY}/pdf`,
      {
        method: "POST",
        headers: unsafe("alice"),
        body: JSON.stringify({ acknowledgeUngoverned: true }),
      },
    ],
    [
      "thumbnail",
      `/api/v1/stories/${STORY}/thumbnail?scene=s-open`,
      { headers: cookie("alice") },
    ],
    // The pictures of history and compare: a revision's thumbnail.
    [
      "revision thumbnail",
      `/api/v1/stories/${STORY}/thumbnail?scene=s-open&revision=${randomUUID()}`,
      { headers: cookie("alice") },
    ],
    // story verb render's image links.
    [
      "render image",
      `/api/v1/stories/${STORY}/render-image?token=t`,
      { headers: cookie("alice") },
    ],
    // chart verb render's image links (DG-560).
    [
      "chart render image",
      `/api/v1/charts/${STORY}/render-image?token=t`,
      { headers: cookie("alice") },
    ],
  ];
  for (const [renderStatus, message] of [
    [undefined, "This deployment has no render service"],
    [
      { absentReason: "not-configured" },
      "This deployment has no render service",
    ],
    [
      { absentReason: "config-invalid" },
      "This deployment's render service settings are not valid",
    ],
    [
      { absentReason: "keys-required" },
      "This deployment's render service is missing the keys it needs",
    ],
  ]) {
    const port = await startServer(t, {
      ...routeDependencies({ alice }, null),
      ...(renderStatus ? { renderStatus } : {}),
    });
    for (const [name, path, init] of routes) {
      const answer = await call(port, path, init);
      const what = `${name} ${renderStatus?.absentReason ?? "none"}`;
      assert.equal(answer.status, 503, what);
      assert.equal(answer.json.code, "render-unavailable", what);
      assert.equal(answer.json.error, message, what);
      assert.equal(answer.headers["retry-after"], undefined, what);
    }
  }
  // An export service without grants or a client answers the same.
  const bare = createStoryExports({ manifests: manifestService() });
  const port = await startServer(t, routeDependencies({ alice }, bare));
  for (const [name, path, init] of routes.slice(0, 2)) {
    const answer = await call(port, path, init);
    assert.equal(answer.status, 503, name);
    assert.equal(answer.json.error, "This deployment has no render service");
    assert.equal(answer.headers["retry-after"], undefined, name);
  }
});

test("DG-382 route: a busy or unreachable render service stays retryable, with Retry-After", async (t) => {
  const alice = person();
  for (const reason of ["unreachable", "browser-unavailable"]) {
    const s = setup({
      answer: () => {
        throw new RenderJobError("render-unavailable", 503, {
          retryable: true,
          reason,
        });
      },
    });
    const port = await startServer(t, routeDependencies({ alice }, s.exports));
    const thumb = await call(
      port,
      `/api/v1/stories/${STORY}/thumbnail?scene=s-open`,
      { headers: cookie("alice") },
    );
    assert.equal(thumb.status, 503, reason);
    assert.equal(thumb.json.code, "render-unavailable", reason);
    assert.equal(thumb.json.error, "The render service is unavailable.");
    assert.equal(thumb.headers["retry-after"], "5", reason);
    const pdf = await call(port, `/api/v1/stories/${STORY}/pdf`, {
      method: "POST",
      headers: unsafe("alice"),
      body: JSON.stringify({ acknowledgeUngoverned: true }),
    });
    assert.equal(pdf.status, 503, reason);
    assert.equal(pdf.headers["retry-after"], "5", reason);
  }
  // A slow service too.
  const slow = setup({
    answer: () => {
      throw new RenderJobError("render-timeout", 503, { retryable: true });
    },
  });
  const port = await startServer(t, routeDependencies({ alice }, slow.exports));
  const late = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-open`,
    { headers: cookie("alice") },
  );
  assert.equal(late.status, 503);
  assert.equal(late.json.code, "render-timeout");
  assert.equal(late.headers["retry-after"], "5");
});

test("route: thumbnails are no-store PNGs; a non-reader gets 404, never a kept image", async (t) => {
  const alice = person();
  const bob = person();
  const s = setup({ readable: (actor) => actor.id === alice.id });
  const port = await startServer(
    t,
    routeDependencies({ alice, bob }, s.exports),
  );
  const ok = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-open&width=320`,
    {
      headers: cookie("alice"),
    },
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "image/png");
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.equal(ok.headers["x-content-type-options"], "nosniff");
  assert.equal(ok.bytes.toString(), "png-1-0-320");
  const placeholder = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-secret`,
    {
      headers: cookie("alice"),
    },
  );
  assert.equal(placeholder.status, 200);
  assert.equal(placeholder.bytes.toString(), "png-2-2-480");

  const denied = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-open&width=320`,
    {
      headers: cookie("bob"),
    },
  );
  assert.equal(denied.status, 404);
  assert.equal(
    denied.headers["content-type"].startsWith("application/json"),
    true,
  );
  assert.equal(denied.json.code, "not-found");
  const unknown = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-nope`,
    {
      headers: cookie("alice"),
    },
  );
  assert.equal(unknown.status, 404);
  for (const query of [
    "",
    "?scene=S-OPEN",
    "?scene=s-open&width=2000",
    "?scene=s-open&x=1",
    "?scene=s-open&scene=s-end",
  ]) {
    const bad = await call(port, `/api/v1/stories/${STORY}/thumbnail${query}`, {
      headers: cookie("alice"),
    });
    assert.equal(bad.status, 400, query);
  }
  assert.equal(s.service.jobs.length, 2);
});

test("route: a retryable render failure carries Retry-After; the service's text is never echoed", async (t) => {
  const alice = person();
  const s = setup({
    answer: () => {
      throw new RenderJobError("capacity-exceeded", 429, { retryable: true });
    },
  });
  const port = await startServer(t, routeDependencies({ alice }, s.exports));
  const busy = await call(
    port,
    `/api/v1/stories/${STORY}/thumbnail?scene=s-open`,
    {
      headers: cookie("alice"),
    },
  );
  assert.equal(busy.status, 429);
  assert.equal(busy.json.code, "capacity-exceeded");
  assert.equal(busy.headers["retry-after"], "5");
  const too = setup({
    answer: () => {
      throw new RenderJobError("render-scope-too-large", 413);
    },
  });
  const port2 = await startServer(t, routeDependencies({ alice }, too.exports));
  const large = await call(port2, `/api/v1/stories/${STORY}/pdf`, {
    method: "POST",
    headers: unsafe("alice"),
    body: JSON.stringify({ acknowledgeUngoverned: true }),
  });
  assert.equal(large.status, 413);
  assert.equal(large.json.code, "render-scope-too-large");
  assert.equal(large.headers["retry-after"], undefined);
  assert.equal(too.records.calls.length, 0);
});

// ---- Revision thumbnails (owner decision 2026-11-07: the draft and older revisions) -----------

/** The head is the published revision; an older revision's default route is shorter. */
const PUBLISHED_REV = fixture.manifest.revisionId;
const OLD_REV = randomUUID();
const PAGE_KIND = {
  slide: "slide",
  native: "static-fallback",
  placeholder: "placeholder",
};

/**
 * Story exports over a manifest service that reads a revision for its authors only (the
 * revision read's rule) and the publication for everyone, grants that record the revision they
 * seal, and a service that draws the plan of the manifest each grant was minted from.
 */
function revisionSetup() {
  const authors = new Set();
  const reads = [];
  const minted = [];
  const jobs = [];
  const older = structuredClone(fixture.manifest);
  older.revisionId = OLD_REV;
  older.routes = older.routes.map((route) =>
    route.default ? { ...route, stops: ["s-open", "s-end"] } : route,
  );
  // The older revision had no `s-map` yet; its other scenes are off its route.
  older.scenes = older.scenes.filter((scene) => scene.id !== "s-map");
  const manifests = {
    manifest: async ({ actor, documentId, view, revisionId }) => {
      reads.push({ actor: actor.id, view, revisionId });
      if (documentId !== STORY) throw new StoreError("not-found");
      if (revisionId === undefined) return structuredClone(fixture.manifest);
      if (!authors.has(actor.id)) throw new StoreError("not-found");
      // The head read as a revision is the very manifest the publication answers, so only
      // the revision in the key keeps the two apart.
      if (revisionId === PUBLISHED_REV)
        return structuredClone(fixture.manifest);
      if (revisionId === OLD_REV) return structuredClone(older);
      throw new StoreError("not-found");
    },
  };
  const renderGrants = {
    origin: ORIGIN,
    mint: ({ jobId, actor, manifest, revisionId }) => {
      minted.push({ jobId, actor: actor.id, revisionId, manifest });
      return { grant: `grant-${jobId}`, expiresAt: Date.now() + 60_000 };
    },
    end: () => {},
  };
  const renderService = {
    run: async (job) => {
      jobs.push(job);
      const grant = minted.find(
        (entry) => `grant-${entry.jobId}` === job.grant,
      );
      const plan = planRenderPages(grant.manifest, { scenes: null });
      return {
        pages: plan.map((page, index) => ({
          index,
          scene: page.key,
          kind: PAGE_KIND[page.page],
          png: Buffer.from(`png-${jobs.length}-${index}-${job.width}`),
          width: job.width,
          height: Math.round((job.width * 9) / 16),
        })),
      };
    },
  };
  const exports = createStoryExports({
    manifests,
    renderGrants,
    renderService,
    records: fakeRecords().records,
  });
  return { authors, reads, minted, jobs, exports };
}

test("thumbnail: a revision is drawn as that revision, under a grant sealing it, kept apart", async () => {
  const t = revisionSetup();
  const alice = person();
  t.authors.add(alice.id);
  const draft = await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-map",
    revisionId: PUBLISHED_REV,
  });
  assert.equal(draft.png.toString(), "png-1-1-480");
  assert.deepEqual(t.reads.at(-1), {
    actor: alice.id,
    view: "revision-live",
    revisionId: PUBLISHED_REV,
  });
  assert.equal(t.minted.at(-1).revisionId, PUBLISHED_REV, "the grant seals it");
  assert.equal(t.jobs[0].pageUrl, storyPrintPageUrl(STORY, { draft: true }));

  // The publication's picture of the same scene is its own job: draft and published never mix.
  const published = await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-map",
  });
  assert.equal(published.png.toString(), "png-2-1-480");
  assert.deepEqual(t.reads.at(-1), {
    actor: alice.id,
    view: STORY_PRINT_VIEW,
    revisionId: undefined,
  });
  assert.equal(t.minted.at(-1).revisionId, undefined);
  assert.equal(t.jobs[1].pageUrl, storyPrintPageUrl(STORY));
  // Each is kept under its own key.
  const again = await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-open",
    revisionId: PUBLISHED_REV,
  });
  assert.equal(again.png.toString(), "png-1-0-480");
  assert.equal(t.jobs.length, 2);

  // An older revision: the scene key is resolved on that revision's own manifest.
  const old = await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-end",
    revisionId: OLD_REV.toUpperCase(),
  });
  assert.equal(old.png.toString(), "png-3-1-480");
  assert.equal(t.minted.at(-1).revisionId, OLD_REV, "canonical lowercase");
  assert.equal(t.reads.at(-1).revisionId, OLD_REV);
  await assert.rejects(
    t.exports.thumbnail({
      actor: alice,
      storyId: STORY,
      scene: "s-map",
      revisionId: OLD_REV,
    }),
    failsWith("not-found", 404),
  );
  for (const revisionId of ["head", "", 7, null])
    await assert.rejects(
      t.exports.thumbnail({
        actor: alice,
        storyId: STORY,
        scene: "s-open",
        revisionId,
      }),
      failsWith("invalid-request", 400),
      String(revisionId),
    );
  assert.equal(t.jobs.length, 3);
});

test("thumbnail: a publication reader who may not read the revision gets the uniform 404", async () => {
  const t = revisionSetup();
  const alice = person();
  const bob = person();
  t.authors.add(alice.id);
  // Bob reads the publication.
  await t.exports.thumbnail({ actor: bob, storyId: STORY, scene: "s-open" });
  const jobs = t.jobs.length;
  const unknown = await t.exports
    .thumbnail({ actor: bob, storyId: randomUUID(), scene: "s-open" })
    .catch((error) => error);
  for (const revisionId of [PUBLISHED_REV, OLD_REV, randomUUID()]) {
    const refused = await t.exports
      .thumbnail({ actor: bob, storyId: STORY, scene: "s-open", revisionId })
      .catch((error) => error);
    failsWith("not-found", 404)(refused);
    assert.equal(refused.message, unknown.message, "nothing about it leaks");
  }
  assert.equal(t.jobs.length, jobs, "no job for a refused revision");

  // Alice's kept draft is never served once she may no longer read the revision.
  await t.exports.thumbnail({
    actor: alice,
    storyId: STORY,
    scene: "s-open",
    revisionId: OLD_REV,
  });
  t.authors.delete(alice.id);
  await assert.rejects(
    t.exports.thumbnail({
      actor: alice,
      storyId: STORY,
      scene: "s-open",
      revisionId: OLD_REV,
    }),
    failsWith("not-found", 404),
  );
  assert.equal(t.jobs.length, jobs + 1);
});

test("route: revision thumbnails; the draft asked by a publication reader is the unknown story's 404", async (t) => {
  const alice = person();
  const bob = person();
  const s = revisionSetup();
  s.authors.add(alice.id);
  const port = await startServer(
    t,
    routeDependencies({ alice, bob }, s.exports),
  );
  const path = (query, story = STORY) =>
    `/api/v1/stories/${story}/thumbnail?scene=s-open${query}`;
  const ok = await call(port, path(`&revision=${OLD_REV}&width=320`), {
    headers: cookie("alice"),
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "image/png");
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.equal(ok.bytes.toString(), "png-1-0-320");
  assert.equal(s.minted.at(-1).revisionId, OLD_REV);
  assert.deepEqual(s.reads.at(-1), {
    actor: alice.id,
    view: "revision-live",
    revisionId: OLD_REV,
  });
  // Without the parameter the answer is unchanged: the publication.
  const published = await call(port, path(""), { headers: cookie("bob") });
  assert.equal(published.status, 200);
  assert.equal(s.reads.at(-1).revisionId, undefined);

  const unknown = await call(port, path("", randomUUID()), {
    headers: cookie("bob"),
  });
  assert.equal(unknown.status, 404);
  for (const revision of [PUBLISHED_REV, OLD_REV]) {
    const denied = await call(port, path(`&revision=${revision}`), {
      headers: cookie("bob"),
    });
    assert.equal(denied.status, 404);
    assert.equal(denied.json.code, unknown.json.code);
    assert.equal(denied.json.message, unknown.json.message);
    const text = denied.bytes.toString("utf8");
    for (const leak of [revision, STORY, fixture.manifest.title])
      assert.ok(!text.includes(leak), `no ${leak} in the refusal`);
  }
  const jobs = s.jobs.length;
  for (const query of [
    "&revision=head",
    "&revision=",
    `&revision=${OLD_REV.toUpperCase()}`,
    `&revision=${OLD_REV}&revision=${PUBLISHED_REV}`,
    `&revision=${OLD_REV.slice(0, 35)}`,
  ]) {
    const bad = await call(port, path(query), { headers: cookie("alice") });
    assert.equal(bad.status, 400, query);
  }
  assert.equal(s.jobs.length, jobs);
});

test("contract: getStoryThumbnail declares the optional revision query parameter", async () => {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const operation =
    contract.paths["/api/v1/stories/{documentId}/thumbnail"].get;
  assert.equal(operation.operationId, "getStoryThumbnail");
  assert.deepEqual(
    operation.parameters.map((parameter) => [
      parameter.name,
      parameter.in,
      parameter.required,
    ]),
    [
      ["documentId", "path", true],
      ["scene", "query", true],
      ["width", "query", false],
      ["revision", "query", false],
    ],
  );
  const revision = operation.parameters.find(
    (parameter) => parameter.name === "revision",
  );
  assert.deepEqual(revision.schema, {
    type: "string",
    format: "uuid",
    maxLength: 36,
  });
  assert.match(revision.description, /getRevision/);
  assert.match(revision.description, /404/);
  assert.match(operation.description, /seals that revision/);
});

/**
 * The fixture plus scenes off its default route: `s-alt` on the named route `detour` only, a
 * detail scene `lib/s-more` of the routed section reached by an authored link only, the member
 * `aside/s-c` of the section `aside` that only `detour` stops at, the unrouted `s-hidden`, and
 * `s-locked`, off every route and unreadable to the reader.
 */
function offRouteManifest() {
  const manifest = structuredClone(fixture.manifest);
  const open = manifest.scenes.find((s) => s.id === "s-open");
  const libB = manifest.scenes.find((s) => s.id === "lib/s-b");
  const lib = manifest.sections.find((s) => s.id === "lib");
  manifest.scenes.push(
    { ...structuredClone(open), id: "s-alt", title: "Alt", beats: 2 },
    { ...structuredClone(open), id: "lib/s-more", title: "More" },
    { ...structuredClone(libB), id: "aside/s-c", title: "Aside C" },
    { id: "s-locked", status: "restricted", fallback: "Ask Ana." },
  );
  lib.details = ["lib/s-more"];
  manifest.sections.push({
    ...structuredClone(lib),
    id: "aside",
    title: "Aside",
    scenes: ["aside/s-c"],
    details: [],
  });
  manifest.connections = [
    ...(manifest.connections ?? []),
    { from: "lib/s-a", to: "lib/s-more", label: "More" },
  ];
  manifest.routes.push({
    id: "detour",
    title: "Detour",
    default: false,
    stops: ["s-alt", "aside"],
  });
  return manifest;
}

/** The scene the job's print page draws alone (`&scene=<key>`), or undefined for the route. */
const pageScene = (pageUrl) => /&scene=([^&]+)$/.exec(pageUrl)?.[1];

/**
 * Story exports over `offRouteManifest()` (or `current.manifest`), grants that keep the
 * manifest they were minted from, and a service that draws what the job's print page plans:
 * the default route, or the one scene its URL names.
 */
function offRouteSetup({ readable = () => true } = {}) {
  const current = { manifest: offRouteManifest() };
  const minted = [];
  const ended = [];
  const jobs = [];
  const manifests = {
    manifest: async ({ actor, documentId }) => {
      if (documentId !== STORY || !readable(actor))
        throw new StoreError("not-found");
      return structuredClone(current.manifest);
    },
  };
  const renderGrants = {
    origin: ORIGIN,
    mint: ({ jobId, actor, manifest, revisionId }) => {
      minted.push({ jobId, actor: actor.id, revisionId, manifest });
      return { grant: `grant-${jobId}`, expiresAt: Date.now() + 60_000 };
    },
    end: (jobId) => ended.push(jobId),
  };
  const renderService = {
    run: async (job) => {
      jobs.push(job);
      const grant = minted.find(
        (entry) => `grant-${entry.jobId}` === job.grant,
      );
      const scene = pageScene(job.pageUrl);
      const plan = planRenderPages(grant.manifest, {
        scenes: scene === undefined ? null : [scene],
      });
      return {
        pages: plan.map((page, index) => ({
          index,
          scene: page.key,
          kind: PAGE_KIND[page.page],
          png: Buffer.from(`png-${jobs.length}-${index}-${page.key}`),
          width: job.width,
          height: Math.round((job.width * 9) / 16),
        })),
      };
    },
  };
  const logs = [];
  const exports = createStoryExports({
    manifests,
    renderGrants,
    renderService,
    records: fakeRecords().records,
    logger: (entry) => logs.push(entry),
  });
  return { current, minted, ended, jobs, logs, exports };
}

test("thumbnail: a scene off the default route is drawn alone, one grant per job, kept per scene", async () => {
  const t = offRouteSetup();
  const actor = person();
  const cases = [
    ["s-alt", "slide", "a scene of another route"],
    ["lib/s-more", "slide", "a detail scene reached by a link only"],
    ["aside/s-c", "static-fallback", "a member of a section off the route"],
    ["s-hidden", "slide", "a scene on no route"],
  ];
  for (const [scene, kind, what] of cases) {
    const before = t.jobs.length;
    const page = await t.exports.thumbnail({ actor, storyId: STORY, scene });
    assert.equal(page.kind, kind, what);
    assert.equal(page.png.toString(), `png-${before + 1}-0-${scene}`, what);
    assert.equal(t.jobs.length, before + 1, `${what}: one job`);
    const job = t.jobs.at(-1);
    assert.equal(job.kind, "png");
    assert.equal(job.width, 480);
    assert.equal(job.pageUrl, storyPrintPageUrl(STORY, { scene }), what);
    assert.equal(
      job.pageUrl,
      `/#story/${STORY}&print-pdf&render&scene=${scene}`,
    );
  }
  // One grant per job, each ended; every grant reads as the requester.
  assert.equal(t.minted.length, t.jobs.length);
  assert.deepEqual(
    t.ended,
    t.minted.map((entry) => entry.jobId),
  );
  assert.ok(t.minted.every((entry) => entry.actor === actor.id));

  // Kept per scene: asked again, no job.
  const jobs = t.jobs.length;
  for (const [scene] of cases)
    await t.exports.thumbnail({ actor, storyId: STORY, scene });
  assert.equal(t.jobs.length, jobs, "each off-route scene was kept");

  // The route's order is not part of an off-route scene's key.
  t.current.manifest.routes = t.current.manifest.routes.map((route) =>
    route.default ? { ...route, stops: [...route.stops].reverse() } : route,
  );
  const again = await t.exports.thumbnail({
    actor,
    storyId: STORY,
    scene: "s-alt",
  });
  assert.equal(again.png.toString(), "png-1-0-s-alt");
  assert.equal(t.jobs.length, jobs, "a reordered route keeps the scene's key");

  // A scene on the default route is still one page of the whole route's job.
  const routed = await t.exports.thumbnail({
    actor,
    storyId: STORY,
    scene: "s-map",
  });
  assert.equal(routed.kind, "static-fallback");
  assert.equal(t.jobs.length, jobs + 1);
  assert.equal(t.jobs.at(-1).pageUrl, storyPrintPageUrl(STORY));
  assert.equal(
    routed.png.toString(),
    `png-${jobs + 1}-${fixture.pages.length - 1}-s-map`,
    "the reversed route's page of s-map",
  );
  const logs = t.logs.filter((entry) => entry.event === "story-thumbnail");
  assert.ok(logs.every((entry) => entry.outcome === "ok"));
});

test("thumbnail: off the route, an unreadable scene is its placeholder; a non-reader, a section or an unknown key is 404", async () => {
  let allowed = true;
  const t = offRouteSetup({ readable: () => allowed });
  const actor = person();
  const locked = await t.exports.thumbnail({
    actor,
    storyId: STORY,
    scene: "s-locked",
  });
  assert.equal(locked.kind, "placeholder");
  assert.equal(t.jobs.length, 1);
  assert.equal(
    t.jobs[0].pageUrl,
    storyPrintPageUrl(STORY, { scene: "s-locked" }),
  );
  // Not a scene the manifest lists: an off-route section's key, an unknown key, a bad key.
  for (const scene of [
    "aside",
    "detour",
    "s-nope",
    "lib/s-nope",
    "S-ALT",
    "",
    undefined,
  ])
    await assert.rejects(
      t.exports.thumbnail({ actor, storyId: STORY, scene }),
      failsWith("not-found", 404),
      String(scene),
    );
  assert.equal(t.jobs.length, 1, "no job for a key the manifest does not list");
  // A person who may not read the story: 404 before any job, never the kept page.
  allowed = false;
  for (const scene of ["s-locked", "s-alt"])
    await assert.rejects(
      t.exports.thumbnail({ actor, storyId: STORY, scene }),
      failsWith("not-found", 404),
    );
  assert.equal(t.jobs.length, 1);
});

test("thumbnail: an off-route page the service answers wrongly is render-failed", async () => {
  const actor = person();
  for (const bend of [
    () => [],
    (page) => [page, { ...page, index: 1 }],
    (page) => [{ ...page, kind: "placeholder" }],
    (page) => [{ ...page, scene: "s-open" }],
  ]) {
    const exports = createStoryExports({
      manifests: { manifest: async () => offRouteManifest() },
      renderGrants: {
        origin: ORIGIN,
        mint: ({ jobId }) => ({ grant: `grant-${jobId}`, expiresAt: 0 }),
        end: () => {},
      },
      renderService: {
        run: async (job) => ({
          pages: bend({
            index: 0,
            scene: pageScene(job.pageUrl),
            kind: "slide",
            png: Buffer.from("x"),
            width: 480,
            height: 270,
          }),
        }),
      },
      records: fakeRecords().records,
    });
    await assert.rejects(
      exports.thumbnail({ actor, storyId: STORY, scene: "s-alt" }),
      failsWith("render-failed", 500),
    );
  }
});

test("thumbnail: a revision's off-route scene is drawn alone as that revision", async () => {
  const t = offRouteSetup();
  const actor = person();
  const revisionId = fixture.manifest.revisionId;
  const draft = await t.exports.thumbnail({
    actor,
    storyId: STORY,
    scene: "aside/s-c",
    revisionId,
  });
  assert.equal(draft.kind, "static-fallback");
  assert.equal(t.minted.at(-1).revisionId, revisionId, "the grant seals it");
  assert.equal(
    t.jobs.at(-1).pageUrl,
    storyPrintPageUrl(STORY, { draft: true, scene: "aside/s-c" }),
  );
  assert.equal(
    t.jobs.at(-1).pageUrl,
    `/#story/${STORY}&print-pdf&render&draft&scene=aside/s-c`,
  );
  // The publication's page of the same scene is its own job and key.
  await t.exports.thumbnail({ actor, storyId: STORY, scene: "aside/s-c" });
  assert.equal(t.jobs.length, 2);
  assert.equal(
    t.jobs.at(-1).pageUrl,
    storyPrintPageUrl(STORY, { scene: "aside/s-c" }),
  );
});

test("thumbnail: a story without exactly one default route draws each listed scene alone", async () => {
  for (const [what, defaults] of [
    ["no default route", []],
    ["two default routes", ["main", "detour"]],
  ]) {
    const t = offRouteSetup();
    t.current.manifest.routes = t.current.manifest.routes.map((route) => ({
      ...route,
      default: defaults.includes(route.id),
    }));
    const actor = person();
    for (const [scene, kind] of [
      ["s-open", "slide"],
      ["s-map", "static-fallback"],
      ["s-alt", "slide"],
      ["s-secret", "placeholder"],
    ]) {
      const page = await t.exports.thumbnail({ actor, storyId: STORY, scene });
      assert.equal(page.kind, kind, `${what}: ${scene}`);
      assert.equal(
        t.jobs.at(-1).pageUrl,
        storyPrintPageUrl(STORY, { scene }),
        `${what}: ${scene} drawn alone`,
      );
    }
    assert.equal(t.jobs.length, 4, what);
    assert.equal(t.minted.length, 4, `${what}: one grant per job`);
    for (const scene of ["s-nope", "lib", "closed"])
      await assert.rejects(
        t.exports.thumbnail({ actor, storyId: STORY, scene }),
        failsWith("not-found", 404),
        `${what}: ${scene}`,
      );
    assert.equal(t.jobs.length, 4, `${what}: no job for an unlisted key`);
  }
});

test("storyPrintPageUrl refuses a scene that is not a runtime scene key", () => {
  assert.equal(
    storyPrintPageUrl(STORY, { scene: "lib/s-a" }),
    `/#story/${STORY}&print-pdf&render&scene=lib/s-a`,
  );
  for (const scene of ["s-a&draft", "s-a#x", "S-A", "", "s-a/", 7, null])
    assert.throws(
      () => storyPrintPageUrl(STORY, { scene }),
      TypeError,
      String(scene),
    );
});

test("storyPrintPageUrl names a route before &print-pdf, and refuses one that is not a story id", () => {
  assert.equal(
    storyPrintPageUrl(STORY, { route: "short" }),
    `/#story/${STORY}&route=short&print-pdf&render`,
  );
  assert.equal(
    storyPrintPageUrl(STORY, { route: "rt-main", draft: true }),
    `/#story/${STORY}&route=rt-main&print-pdf&render&draft`,
  );
  for (const route of ["short&draft", "a#x", "Short", "", "a/b", 7, null])
    assert.throws(
      () => storyPrintPageUrl(STORY, { route }),
      TypeError,
      String(route),
    );
});

// ---- Any route, in the version the person is viewing (owner decision 2026-11-20) ------------

/** The pages of the route a job's print page draws (`&route=`, else the default route). */
const routeOf = (job) => /&route=([a-z][a-z0-9-]*)&/.exec(job.pageUrl)?.[1];

test("pdf: a named route is drawn and recorded by its id; no route records the default route's id", async () => {
  const t = setup({
    answer: (job) => ({
      pdf: PDF,
      pageCount: planRenderPages(fixture.manifest, {
        scenes: null,
        ...(routeOf(job) === undefined ? {} : { route: routeOf(job) }),
      }).length,
    }),
  });
  const actor = person();
  const readAfter = jobsAtEachRead(t.manifests.reads, t.service.jobs);
  const named = await t.exports.pdf({
    actor,
    storyId: STORY,
    route: "short",
    requestId: "r1",
  });
  assert.equal(named.pageCount, 1);
  const [job] = t.service.jobs;
  assert.equal(job.kind, "pdf");
  assert.equal(job.pageUrl, `/#story/${STORY}&route=short&print-pdf&render`);
  assert.deepEqual(t.manifests.reads, [
    { actor: actor.id, documentId: STORY, view: STORY_PRINT_VIEW },
    { actor: actor.id, documentId: STORY, view: STORY_PRINT_VIEW },
  ]);
  assert.deepEqual(readAfter, [0, 1], "the recheck read follows the job");
  const [record] = t.records.calls;
  assert.equal(record.route, "short");
  assert.equal(Object.hasOwn(record, "revisionId"), false, "a publication");
  assert.deepEqual(
    record.plan.map((page) => page.key),
    ["s-end"],
  );

  // No route: the default route, unchanged, recorded by its own id (not the word "default").
  const plain = await t.exports.pdf({ actor, storyId: STORY });
  assert.equal(plain.pageCount, fixture.pages.length);
  assert.equal(t.service.jobs[1].pageUrl, storyPrintPageUrl(STORY));
  assert.equal(t.records.calls[1].route, "main");
  assert.deepEqual(
    t.records.calls[1].plan.map((page) => page.key),
    fixture.pages.map((page) => page.key),
  );
});

test("pdf: a route the story does not list is 422 unknown-route before any grant; a malformed one is 400", async () => {
  const t = setup();
  for (const route of ["nope", "default"])
    await assert.rejects(
      t.exports.pdf({ actor: person(), storyId: STORY, route }),
      failsWith("unknown-route", 422),
      route,
    );
  for (const extra of [
    { route: "Short" },
    { route: "" },
    { route: 7 },
    { revisionId: "head" },
    { revisionId: "AAAAAAAA-2222-4222-8222-222222222222" },
  ])
    await assert.rejects(
      t.exports.pdf({ actor: person(), storyId: STORY, ...extra }),
      failsWith("invalid-request", 400),
      JSON.stringify(extra),
    );
  assert.equal(t.grants.minted.length, 0);
  assert.equal(t.service.jobs.length, 0);
  assert.equal(t.records.calls.length, 0);
  const log = t.logs.filter((entry) => entry.event === "story-export");
  assert.equal(log[0].outcome, "unknown-route");
});

/** The story's head draft: a scene and a route the publication does not have. */
const HEAD_REV = randomUUID();
const draftManifest = () => {
  const draft = structuredClone(fixture.manifest);
  draft.revisionId = HEAD_REV;
  delete draft.publicationId;
  const open = draft.scenes.find((scene) => scene.id === "s-open");
  draft.scenes.push({ ...structuredClone(open), id: "s-new", title: "New" });
  draft.routes.push({
    id: "rt-new",
    title: "New",
    default: false,
    stops: ["s-new", "s-end"],
  });
  return draft;
};

/**
 * Story exports over a manifest service whose head draft (`revision-live`) only the story's
 * authors read, grants that record the revision they seal, and a service that draws the plan of
 * the manifest its grant was minted from, on the route its page URL names.
 */
function draftSetup() {
  const authors = new Set();
  const reads = [];
  const minted = [];
  const jobs = [];
  const recorded = [];
  let head = HEAD_REV;
  const manifests = {
    manifest: async ({ actor, documentId, view, revisionId }) => {
      reads.push({ actor: actor.id, view, revisionId });
      if (documentId !== STORY) throw new StoreError("not-found");
      if (view === STORY_PRINT_VIEW) return structuredClone(fixture.manifest);
      if (!authors.has(actor.id)) throw new StoreError("not-found");
      const draft = draftManifest();
      draft.revisionId = revisionId ?? head;
      return draft;
    },
  };
  const renderGrants = {
    origin: ORIGIN,
    mint: ({ jobId, actor, manifest, revisionId }) => {
      minted.push({ jobId, actor: actor.id, revisionId, manifest });
      return { grant: `grant-${jobId}`, expiresAt: Date.now() + 60_000 };
    },
    end: () => {},
  };
  const renderService = {
    run: async (job) => {
      jobs.push(job);
      const grant = minted.find(
        (entry) => `grant-${entry.jobId}` === job.grant,
      );
      const route = routeOf(job);
      const plan = planRenderPages(grant.manifest, {
        scenes: null,
        ...(route === undefined ? {} : { route }),
      });
      return { pdf: PDF, pageCount: plan.length };
    },
  };
  const exports = createStoryExports({
    manifests,
    renderGrants,
    renderService,
    records: {
      recordStoryPdf: async (input) => {
        recorded.push(input);
        return { id: randomUUID(), route: input.route };
      },
    },
  });
  return {
    authors,
    reads,
    minted,
    jobs,
    recorded,
    exports,
    moveHead: (to) => (head = to),
  };
}

test("pdf: the head draft of a named route, read as its author and drawn under a grant sealing it", async () => {
  const t = draftSetup();
  const alice = person();
  t.authors.add(alice.id);
  const readAfter = jobsAtEachRead(t.reads, t.jobs);
  const result = await t.exports.pdf({
    actor: alice,
    storyId: STORY,
    route: "rt-new",
    revisionId: HEAD_REV,
    requestId: "r1",
  });
  assert.equal(result.pageCount, 2);
  // The head read (revision-live, unpinned), whose root must be the revision asked for; DG-64:
  // read again as her once drawn (the access recheck), pinned to the revision drawn.
  assert.deepEqual(t.reads, [
    { actor: alice.id, view: "revision-live", revisionId: undefined },
    { actor: alice.id, view: "revision-live", revisionId: HEAD_REV },
  ]);
  assert.deepEqual(readAfter, [0, 1], "the recheck read follows the job");
  assert.equal(t.minted.length, 1);
  assert.equal(t.minted[0].revisionId, HEAD_REV, "the grant seals the draft");
  assert.equal(
    t.jobs[0].pageUrl,
    `/#story/${STORY}&route=rt-new&print-pdf&render&draft`,
  );
  const [record] = t.recorded;
  assert.equal(record.revisionId, HEAD_REV);
  assert.equal(record.route, "rt-new");
  assert.equal(record.manifest.revisionId, HEAD_REV);
  assert.deepEqual(
    record.plan.map((page) => page.key),
    ["s-new", "s-end"],
  );

  // The draft's default route: recorded by its id, page URL without `&route=`.
  await t.exports.pdf({ actor: alice, storyId: STORY, revisionId: HEAD_REV });
  assert.equal(t.jobs[1].pageUrl, storyPrintPageUrl(STORY, { draft: true }));
  assert.equal(t.recorded[1].route, "main");
  assert.equal(t.recorded[1].revisionId, HEAD_REV);
});

test("pdf: DG-64 a draft whose head moves while drawing (an autosave) is still exported, as drawn", async () => {
  const t = draftSetup();
  const alice = person();
  t.authors.add(alice.id);
  const AUTOSAVED = randomUUID();
  // The service is drawing when another tab saves: the head moves on.
  const push = t.jobs.push.bind(t.jobs);
  Object.defineProperty(t.jobs, "push", {
    value: (...jobs) => {
      t.moveHead(AUTOSAVED);
      return push(...jobs);
    },
  });
  const result = await t.exports.pdf({
    actor: alice,
    storyId: STORY,
    revisionId: HEAD_REV,
    requestId: "r1",
  });
  assert.ok(result.pdf.equals(PDF));
  // The recheck reads the revision drawn, not the new head.
  assert.deepEqual(t.reads, [
    { actor: alice.id, view: "revision-live", revisionId: undefined },
    { actor: alice.id, view: "revision-live", revisionId: HEAD_REV },
  ]);
  assert.equal(t.recorded.length, 1);
  assert.equal(t.recorded[0].revisionId, HEAD_REV);
  assert.equal(t.recorded[0].manifest.revisionId, HEAD_REV);
});

test("pdf: DG-64 a draft's author who loses access while drawing gets 404, no record", async () => {
  const t = draftSetup();
  const alice = person();
  t.authors.add(alice.id);
  // The service is drawing when Alice loses the story's folder.
  const push = t.jobs.push.bind(t.jobs);
  Object.defineProperty(t.jobs, "push", {
    value: (...jobs) => {
      t.authors.delete(alice.id);
      return push(...jobs);
    },
  });
  await assert.rejects(
    t.exports.pdf({
      actor: alice,
      storyId: STORY,
      revisionId: HEAD_REV,
      requestId: "r1",
    }),
    failsWith("not-found", 404),
  );
  assert.equal(t.jobs.length, 1, "it was drawn");
  assert.deepEqual(t.recorded, [], "no record");
});

test("pdf: DG-64 a drawn page that is a placeholder once drawn is 409 export-parts-changed, no record", async () => {
  const t = setup();
  const actor = person();
  const drawn = planRenderPages(fixture.manifest, { scenes: null }).find(
    (page) => page.page !== "placeholder",
  );
  assert.ok(drawn, "the fixture draws a readable scene");
  // Once drawn, the person may no longer read that scene: the reread plans its placeholder.
  const read = t.manifests.manifest;
  t.manifests.manifest = async (input) => {
    const manifest = await read(input);
    if (t.service.jobs.length === 0) return manifest;
    const scene = manifest.scenes.find((entry) => entry.id === drawn.key);
    scene.status = "restricted";
    return manifest;
  };
  const error = await t.exports
    .pdf({ actor, storyId: STORY, requestId: "r1" })
    .then(
      () => assert.fail("no PDF is answered"),
      (caught) => caught,
    );
  assert.ok(
    error instanceof RenderJobError || error instanceof StoreError,
    String(error),
  );
  assert.equal(error.code, "export-parts-changed");
  assert.equal(t.service.jobs.length, 1, "it was drawn");
  assert.deepEqual(t.records.calls, [], "no record");
  const log = t.logs.find((entry) => entry.event === "story-export");
  assert.equal(log.outcome, "export-parts-changed");
});

test("pdf: a draft that is no longer the head is 409; a publication reader asking for it is 404", async () => {
  const t = draftSetup();
  const alice = person();
  const bob = person();
  t.authors.add(alice.id);
  // Someone saved again since Alice opened the draft: never draw a version she did not see.
  t.moveHead(randomUUID());
  await assert.rejects(
    t.exports.pdf({ actor: alice, storyId: STORY, revisionId: HEAD_REV }),
    failsWith("revision-changed", 409),
  );
  // An unknown route of a stale draft: the stale draft is what she must reload first.
  await assert.rejects(
    t.exports.pdf({
      actor: alice,
      storyId: STORY,
      revisionId: HEAD_REV,
      route: "nope",
    }),
    failsWith("revision-changed", 409),
  );
  t.moveHead(HEAD_REV);
  // A route only the draft has is unknown on the publication.
  await assert.rejects(
    t.exports.pdf({ actor: alice, storyId: STORY, route: "rt-new" }),
    failsWith("unknown-route", 422),
  );
  // Bob reads the publication, not the draft: the unknown story's 404, no job, no record.
  await assert.rejects(
    t.exports.pdf({ actor: bob, storyId: STORY, revisionId: HEAD_REV }),
    failsWith("not-found", 404),
  );
  const unknown = await t.exports
    .pdf({ actor: bob, storyId: randomUUID() })
    .catch((error) => error);
  failsWith("not-found", 404)(unknown);
  assert.equal(t.minted.length, 0);
  assert.equal(t.jobs.length, 0);
  assert.equal(t.recorded.length, 0);
});

test("route: the PDF body passes route and revisionId; unknown-route is 422 and a moved draft 409 conflict", async (t) => {
  const s = draftSetup();
  const alice = person();
  const bob = person();
  s.authors.add(alice.id);
  const port = await startServer(
    t,
    routeDependencies({ alice, bob }, s.exports),
  );
  const pdf = (who, extra) =>
    call(port, `/api/v1/stories/${STORY}/pdf`, {
      method: "POST",
      headers: unsafe(who),
      body: JSON.stringify({ acknowledgeUngoverned: true, ...extra }),
    });
  const ok = await pdf("alice", { route: "rt-new", revisionId: HEAD_REV });
  assert.equal(ok.status, 200, ok.bytes.toString());
  assert.equal(ok.headers["content-type"], "application/pdf");
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.match(ok.headers["x-atlas-export-record"], /^[0-9a-f-]{36}$/);
  assert.equal(s.recorded.at(-1).route, "rt-new");
  assert.equal(s.recorded.at(-1).revisionId, HEAD_REV);
  assert.equal(
    s.jobs.at(-1).pageUrl,
    `/#story/${STORY}&route=rt-new&print-pdf&render&draft`,
  );
  const published = await pdf("bob", { route: "short" });
  assert.equal(published.status, 200, published.bytes.toString());
  assert.equal(s.recorded.at(-1).route, "short");
  assert.equal(Object.hasOwn(s.recorded.at(-1), "revisionId"), false);

  const jobs = s.jobs.length;
  const unknown = await pdf("alice", { route: "nope" });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.json.code, "unknown-route");
  s.moveHead(randomUUID());
  const moved = await pdf("alice", { revisionId: HEAD_REV });
  assert.equal(moved.status, 409);
  assert.equal(moved.json.code, "conflict");
  assert.equal(moved.headers["retry-after"], undefined);
  const denied = await pdf("bob", { revisionId: HEAD_REV });
  assert.equal(denied.status, 404);
  assert.equal(denied.json.code, "not-found");
  for (const leak of [HEAD_REV, STORY, fixture.manifest.title])
    assert.ok(!denied.bytes.toString().includes(leak), `no ${leak}`);
  assert.equal(s.jobs.length, jobs, "no job for a refused request");
});

test("contract: CreateStoryPdfRequest takes route and revisionId; a record's route is a route id", async () => {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  // 1.9.0 added the optional route and revisionId; 1.10.0 (DG-367) the manifest's motion;
  // 1.11.0 (DG-379) the changed-since-visit read; 1.12.0 (DG-370) the manifest's derived links;
  // 1.13.0 (DG-165) the references answer's diagram view blocks; 1.14.0 (DG-386) the story PDF
  // record's stamp.
  // 1.15.0 (DG-388) the file import routes.
  // 1.16.0 (DG-388) the imported document's source file download.
  // 1.17.0 (DG-333) the MCP skill list and skill download.
  // 1.18.0 (DG-333) every skill at once as one zip (the bundle).
  // 1.19.0 (DG-224) a story's ::slide in its references.
  // 1.20.0 (DG-343) the named rule on a refusal's error body; 1.21.0 (DG-371) a scene's and the story default's autoplay duration.
  // 1.22.0 (DG-389) the release (version, build, commit) of GET /api/version.
  // 1.23.0 (DG-469) the stale pins of the references answer and of a review.
  // 1.24.0 (DG-403) email off: the invitation email's not-sent answer, the fix notice's email off, the announcement 409.
  // 1.25.0 (DG-397) the Better Auth adapter's sign-in, engine sign-out and bridge routes.
  // 1.26.0 (DG-397 B1) sign-in with Google (start, callback) and the adapter's error answer.
  // 1.27.0 (DG-397 B1b) passkey: sign-in (options, verify) and the owner's registration (options, verify).
  // 1.28.0 (DG-477) a folder's listDocuments and listLibrary pages A to Z by title.
  // 1.29.0 (DG-397 B2) the Better Auth sign-in methods route, the error finish as a 303,
  // the fixed {} sign-in answers and 403 for a refused passkey registration.
  // 1.30.0 (DG-397 B3) invitations by email address (listEmailInvitations, inviteEmail,
  // cancelEmailInvitation) and the bridge's 400 for a duplicated cookie.
  // 1.31.0 (DG-113) the old local paths' inventory is x-operation-inventory, no longer
  // x-local-operation-inventory.
  // 1.32.0 (DG-403) the external scheduler trigger runDueJobs, mounted and
  // excluded from MCP (owner 2026-11-30).
  // 1.33.0 (DG-399, landed after 1.40.0) the single sign-on start and OIDC callback routes,
  // inside the auth MCP exclusion.
  // 1.40.0 (DG-401) the setup wizard routes (exchangeSetupToken, getSetupState,
  // putSetupOrganization), mounted and excluded from MCP (owner 2026-11-30).
  // 1.34.0 (DG-487, landed after 1.40.0) listMyRecent, the person's recent work, and
  // its MCP verb activity recent.
  // 1.41.0 (DG-401 slice B) the setup wizard's sign-in and mail tests and saves
  // (startSetupSignInTest, putSetupSignIn, testSetupMail, putSetupMail).
  // 1.36.0 (DG-398, landed after 1.41.0) the invitation accept route, the
  // password reset pair and the methods answer's passwordReset, inside the
  // auth MCP exclusion, and the invitation create answer's delivery and link.
  // 1.42.0 is DG-399 B1's. 1.43.0 (DG-401 slice C1) finishing setup
  // (completeSetup) and the tested administrator in the setup state.
  // 1.44.0 (DG-488) the Home reads listNeeds, listSince and markHomeSeen;
  // markHomeSeen excluded from MCP (family home-mark, owner 2026-11-30).
  // 1.45.0 (DG-480, landed after DG-488's 1.44.0; 1.33.0 became DG-399 A's)
  // the ranked search answer: stage, counts, timeline, tagCounts, evidence.
  // 1.46.0 (DG-401 slice C2) the setup test's callback returns to /setup;
  // 1.47.0 (DG-504 milestone 1) the optional Idempotency-Key of the three
  // email writes; 1.48.0 (DG-399 B2) the methods answer names sso, and
  // inviteEmail answers 409 email-invitations-off under single sign-on
  // without Google.
  // 1.49.0 (DG-401) email and password name the first administrator.
  // 1.50.0 (DG-504 milestone 2) the optional Idempotency-Key of the five creates.
  // 1.51.0 (DG-508) the sharing summary on listed folders and documents.
  // 1.52.0 (DG-507) the people list carries the stored sign-in address.
  // 1.53.0 (DG-506) inherited grants and General access.
  // 1.54.0 (DG-399) the sign-in settings routes; the methods answer names the protocol.
  // 1.55.0 (DG-509) the methods answer says whether email and password are
  // offered to everyone.
  // 1.56.0 (DG-499) the audit record export.
  // 1.57.0 (DG-400 S0) reserves the SCIM provisioning token scheme and models.
  // 1.58.0 (DG-502) the Home row details.
  // 1.59.0 (DG-493) getMyPins and setMyPins.
  // 1.60.0 (DG-515) the reference search's target.
  // 1.61.0 (DG-495) the Home read listMyPublished; excluded from MCP (family home-published).
  // 1.62.0 (DG-522) the version answer names the edition; no new operation.
  // 1.63.0 (DG-514) find's timeline counted before the range, per kind.
  // 1.64.0 (DG-494) the Home featured publications and announcement.
  // 1.65.0 (DG-486) comment hits carry the ladder's stage, marked ranges, part, thread link and folder.
  // 1.72.0 (DG-534) the save's optional Idempotency-Key.
  // 1.73.0 (DG-534) a whiteboard revision's highestRetiredIds,
  // 1.74.0 (DG-537) the placement states of a whiteboard,
  // 1.75.0 (DG-536) the pictures a whiteboard owns.
  // 1.76.0 (DG-558) the story scene type chart.
  // 1.77.0 (DG-560) the picture link of a chart (getChartRenderImage).
  // 1.78.0 (DG-560) that link opens with a personal API key too.
  // 1.79.0 (DG-574) charts that belong to a document, story or whiteboard.
  // 1.80.0 (DG-579) the browser's first workspace visit.
  // 1.81.0 (DG-537) the asset search finds whiteboards.
  // 1.82.0 (DG-547) theme packages.
  // 1.83.0 (DG-548) designs and packages started empty or as a separate copy.
  // 1.84.0 (DG-536) a Media picture imported from a link.
  // 1.85.0 (DG-551) a theme package's files over a link, a new design in an open package draft.
  // 1.86.0 (DG-541) a whiteboard's comment anchors, Used in for one part, links to a place.
  // 1.87.0 (DG-552) what a design proposal looks like, for who decides on it (getDesignPreview).
  // 1.88.0 (DG-539) a story's whiteboard scene pins its board.
  // 1.89.0 (DG-552) a design draft's preview and its chosen samples (getDesignDraftPreview).
  // 1.90.0 (DG-552 V4) a personal API key opens a draft's preview pictures (owner 2026-12-18).
  // 1.91.0 (DG-540) a document shows a whiteboard by ::whiteboard.
  // 1.92.0 (DG-549) a theme's own font files (uploadThemeFont, getThemeFont).
  // 1.93.0 (DG-570) an approved design draft leaves the lists; an open proposal keeps its draft out of the Trash.
  // 1.94.0 (DG-542) copying a whiteboard (copyWhiteboard).
  // 1.95.0 (DG-581) a document design zone takes on: closing, the closing band.
  // 1.96.0 (DG-557) a history entry that Atlas wrote itself says so.
  // 1.97.0 (DG-542) exporting a whiteboard as a PNG or PDF (createWhiteboardExport, getWhiteboardExport).
  assert.equal(contract.info.version, "1.97.0");
  const body = contract.components.schemas.CreateStoryPdfRequest;
  assert.deepEqual(Object.keys(body.properties), [
    "acknowledgeUngoverned",
    "route",
    "revisionId",
  ]);
  assert.deepEqual(body.required, ["acknowledgeUngoverned"]);
  assert.equal(body.additionalProperties, false);
  assert.equal(body.properties.route.pattern, "^[a-z][a-z0-9-]{0,63}$");
  assert.equal(
    body.properties.revisionId.pattern,
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
  );
  const route = contract.components.schemas.ExportRecord.properties.route;
  assert.equal(route.enum, undefined);
  assert.equal(route.pattern, "^[a-z][a-z0-9-]{0,63}$");
  // DG-386: a story PDF's record names its stamp, or null.
  const stamp = contract.components.schemas.ExportRecord.properties.stamp;
  assert.deepEqual(stamp.type, ["string", "null"]);
  assert.equal(stamp.maxLength, 40);
});

// DG-440: the story PDF record's own transaction is the authority on every drawn part's access.
// The real export records over a fake context: transactions commit only when their body
// resolves, and the policy refuses an `action:id` that `revoked` holds.
const STORY_REV = fixture.manifest.revisionId;
const STORY_PUB = fixture.manifest.publicationId;
const MAP_PUB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LIB_PUB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STORY_PUBLICATIONS = {
  [STORY_PUB]: [STORY, STORY_REV],
  [MAP_PUB]: [
    "55555555-5555-4555-8555-555555555555",
    "66666666-6666-4666-8666-666666666666",
  ],
  [LIB_PUB]: [
    "33333333-3333-4333-8333-333333333333",
    "44444444-4444-4444-8444-444444444444",
  ],
};

/**
 * The fixture with every drawn scene read through a publication (`STORY_PUBLICATIONS`), except
 * the scenes `drafts` names, which stay draft parts.
 */
function publishedManifest(drafts = []) {
  const manifest = structuredClone(fixture.manifest);
  const by = Object.fromEntries(
    Object.entries(STORY_PUBLICATIONS).map(([id, [documentId]]) => [
      documentId,
      id,
    ]),
  );
  for (const scene of manifest.scenes) {
    if (scene.status !== "ok" || !scene.revisionId) continue;
    if (drafts.includes(scene.id)) delete scene.publicationId;
    else scene.publicationId = by[scene.documentId];
  }
  return manifest;
}

function recordContext(yaml = "---\ntitle: Story\n---\n") {
  const committed = { exports: [], parts: [], audit: [] };
  const revoked = new Set();
  const decisions = [];
  const publications = Object.fromEntries(
    Object.entries(STORY_PUBLICATIONS).map(([id, [documentId, revisionId]]) => [
      id,
      { id, documentId, revisionDocumentId: documentId, revisionId },
    ]),
  );
  const revisions = {
    [STORY_REV]: {
      id: STORY_REV,
      documentId: STORY,
      yaml,
    },
  };
  const harness = {
    committed,
    revoked,
    decisions,
    transactions: 0,
    beforeTransaction: null,
  };
  const context = {
    store: {
      async transaction(body) {
        const hook = harness.beforeTransaction;
        harness.beforeTransaction = null;
        if (hook) await hook();
        harness.transactions += 1;
        const pending = { exports: [], parts: [], audit: [] };
        const tx = {
          async query(sql, params) {
            if (sql.includes("FROM public.publications")) {
              const p = publications[params[0]];
              return {
                rows:
                  p && p.documentId === params[1]
                    ? [
                        {
                          revision_document_id: p.revisionDocumentId,
                          revision_id: p.revisionId,
                        },
                      ]
                    : [],
              };
            }
            if (sql.includes("INSERT INTO public.exports")) {
              pending.exports.push(params);
              return { rows: [] };
            }
            if (sql.includes("INSERT INTO public.export_parts")) {
              pending.parts.push(params);
              return { rows: [] };
            }
            throw new Error(`unexpected query: ${sql}`);
          },
          audit: { append: async (row) => pending.audit.push(row) },
        };
        const value = await body(tx);
        for (const key of Object.keys(pending))
          committed[key].push(...pending[key]);
        return value;
      },
    },
    authenticate: async () => ({ now: Date.now() }),
    load: async () => ({ publications, revisions, documents: {} }),
    decide(facts, actor, now, action, resource) {
      decisions.push(`${action}:${resource.id}`);
      if (revoked.has(`${action}:${resource.id}`))
        throw new StoreError("not-found");
    },
  };
  harness.records = createExportRecords({
    context,
    sources: {},
    resolution: {},
  });
  return harness;
}

/** A story PDF over the real export records; `harness.beforeTransaction` runs after the reread. */
function recordSetup(manifest, yaml) {
  const harness = recordContext(yaml);
  const t = setup({ manifest });
  const exports = createStoryExports({
    manifests: t.manifests,
    renderGrants: t.grants.grants,
    renderService: t.service.service,
    records: harness.records,
    logger: (entry) => t.logs.push(entry),
  });
  return { ...t, harness, exports };
}

test("pdf: DG-440 control, every drawn part still readable in the record's transaction: recorded", async () => {
  const t = recordSetup(publishedManifest());
  const result = await t.exports.pdf({
    actor: person(),
    storyId: STORY,
    requestId: "r1",
  });
  assert.equal(result.record.view, "publication");
  assert.equal(t.harness.committed.exports.length, 1);
  assert.equal(t.harness.committed.audit.length, 1);
  // Each distinct drawn publication decided once, in the record's transaction.
  assert.deepEqual(
    t.harness.decisions.filter((d) => d.startsWith("publication.read:")).sort(),
    [STORY_PUB, MAP_PUB, LIB_PUB].map((id) => `publication.read:${id}`).sort(),
  );
  assert.ok(
    result.record.parts.some((part) => part.publicationId === LIB_PUB),
    "the library's pages are drawn parts",
  );
});

test("pdf: DG-386 the record and its audit row name the story's stamp", async () => {
  const t = recordSetup(
    publishedManifest(),
    '---\ntitle: Story\nstamp: " Confidential "\n---\n',
  );
  const result = await t.exports.pdf({
    actor: person(),
    storyId: STORY,
    requestId: "r1",
  });
  assert.equal(result.record.stamp, "Confidential");
  assert.equal(t.harness.committed.audit[0].details.stamp, "Confidential");
});

test("pdf: DG-386 a story without a stamp records null", async () => {
  const t = recordSetup(publishedManifest());
  const result = await t.exports.pdf({
    actor: person(),
    storyId: STORY,
    requestId: "r1",
  });
  assert.equal(result.record.stamp, null);
  assert.equal(t.harness.committed.audit[0].details.stamp, null);
});

test("pdf: DG-440 a drawn part's access removed after the reread, before the record: 409, no record", async () => {
  const t = recordSetup(publishedManifest());
  t.harness.beforeTransaction = () => {
    // Drawn and read again as the person, both before the grant change commits.
    assert.equal(t.service.jobs.length, 1, "it was drawn");
    assert.equal(t.manifests.reads.length, 2, "the plan was read again");
    t.harness.revoked.add(`publication.read:${LIB_PUB}`);
  };
  const error = await t.exports
    .pdf({ actor: person(), storyId: STORY, requestId: "r1" })
    .then(
      () => assert.fail("no PDF is answered"),
      (caught) => caught,
    );
  assert.ok(error instanceof StoreError, String(error));
  assert.equal(error.code, "export-parts-changed");
  assert.equal(
    t.harness.transactions,
    1,
    "refused inside the record's transaction",
  );
  assert.deepEqual(t.harness.committed, { exports: [], parts: [], audit: [] });
  const log = t.logs.find((entry) => entry.event === "story-export");
  assert.equal(log.outcome, "export-parts-changed");
});

test("pdf: DG-440 a drawn draft part refused in the record's transaction: 409; the story's own: 404", async () => {
  // A draft part of another document: document.read of the drawn revision refused.
  const other = recordSetup(publishedManifest(["s-map"]));
  other.harness.beforeTransaction = () =>
    other.harness.revoked.add(
      "document.read:55555555-5555-4555-8555-555555555555",
    );
  await assert.rejects(
    other.exports.pdf({ actor: person(), storyId: STORY, requestId: "r1" }),
    (error) =>
      error instanceof StoreError && error.code === "export-parts-changed",
  );
  assert.deepEqual(other.harness.committed, {
    exports: [],
    parts: [],
    audit: [],
  });
  // A draft part of the story itself: the story became unreadable, the reread's 404.
  const own = recordSetup(publishedManifest(["s-end"]));
  own.harness.beforeTransaction = () =>
    own.harness.revoked.add(`document.read:${STORY}`);
  await assert.rejects(
    own.exports.pdf({ actor: person(), storyId: STORY, requestId: "r1" }),
    (error) => error instanceof StoreError && error.code === "not-found",
  );
  assert.deepEqual(own.harness.committed, {
    exports: [],
    parts: [],
    audit: [],
  });
});

test("exports scope theme artwork to the authorized template and invalidate cached pixels on image change", async () => {
  const actor = person();
  const template = {
    name: "comparison",
    version: "1.0.0",
    publicationId: randomUUID(),
  };
  let hash = "a".repeat(64);
  const reads = [];
  const minted = [];
  const f = setup({
    manifest: { ...fixture.manifest, template },
    exportOptions: {
      presentationContracts: {
        contract: async (input) => {
          reads.push(input);
          return {
            publicationId: template.publicationId,
            theme: {
              effective: {
                artwork: { layer: { image: `sha256:${hash}` }, retired: null },
              },
            },
          };
        },
      },
      renderGrants: {
        origin: ORIGIN,
        mint: ({ manifest }) => {
          minted.push(manifest.themeArtwork);
          return { grant: "grant" };
        },
        end: () => {},
      },
    },
  });
  const input = {
    actor,
    storyId: STORY,
    scene: fixture.pages[0].key,
    width: 480,
  };
  await f.exports.thumbnail(input);
  await f.exports.thumbnail(input);
  assert.equal(f.service.jobs.length, 1);
  hash = "b".repeat(64);
  await f.exports.thumbnail(input);
  assert.equal(
    f.service.jobs.length,
    2,
    "the changed theme picture is not a stale cached thumbnail",
  );
  assert.deepEqual(minted, [["a".repeat(64)], ["b".repeat(64)]]);
  assert.ok(
    reads.every(
      (input) =>
        input.actor === actor &&
        input.template === template.name &&
        input.version === template.version,
    ),
  );
});

for (const method of ["thumbnail", "renderImages"]) {
  test(`${method} caches artwork mappings independently of hash grants and key order`, async () => {
    const actor = person();
    const template = {
      name: "comparison",
      version: "1.0.0",
      publicationId: randomUUID(),
    };
    const a = { image: `sha256:${"a".repeat(64)}` };
    const b = { image: `sha256:${"b".repeat(64)}` };
    let artwork = { cover: a, divider: b };
    const minted = [];
    const f = setup({
      manifest: { ...fixture.manifest, template },
      exportOptions: {
        presentationContracts: {
          contract: async () => ({
            publicationId: template.publicationId,
            theme: { effective: { artwork } },
          }),
        },
        renderGrants: {
          origin: ORIGIN,
          mint: ({ manifest }) => {
            minted.push(manifest.themeArtwork);
            return { grant: "grant" };
          },
          end: () => {},
        },
      },
    });
    const input = {
      actor,
      storyId: STORY,
      scene: fixture.pages[0].key,
      width: 480,
    };
    await f.exports[method](input);
    artwork = { divider: b, cover: a };
    await f.exports[method](input);
    assert.equal(f.service.jobs.length, 1, "key order does not change pixels");
    artwork = { cover: b, divider: a };
    await f.exports[method](input);
    assert.equal(
      f.service.jobs.length,
      2,
      "swapping artwork invalidates pixels",
    );
    artwork = { ...artwork, retired: null };
    await f.exports[method](input);
    assert.equal(
      f.service.jobs.length,
      3,
      "retiring a catalog fallback invalidates pixels without changing image grants",
    );
    assert.deepEqual(
      minted,
      Array.from({ length: 3 }, () => ["a".repeat(64), "b".repeat(64)]),
      "each grant keeps only the same unique image permissions",
    );
  });
}

// DG-575: charts and diagrams placed on a slide. The fixture's s-open is a slide of a published
// story; `chartOf(actor)` is its chart's target for that person, a refusing status, or null for
// restricted.
const OPEN_PUB = fixture.manifest.scenes.find(
  (scene) => scene.id === "s-open",
).publicationId;
const chartVersion = () => ({
  documentId: CHART_DOC,
  revisionId: randomUUID(),
  publicationId: randomUUID(),
  kind: "chart",
  title: "Placed chart",
});
const CHART_DOC = randomUUID();

function placedSetup(chartOf, options = {}) {
  const asked = [];
  const t = setup({
    ...options,
    exportOptions: {
      references: {
        slideReferences: async (input) => {
          asked.push(input);
          if (input.publicationId !== OPEN_PUB) return [];
          const target = chartOf(input.actor);
          return ["s-open", "s-hidden"].map((slide) => ({
            slide,
            embed: {
              directive: 0,
              name: "chart-asset",
              reference: `ws/${CHART_DOC}`,
              ...(target?.documentId
                ? { status: "published", target }
                : { status: target ?? "restricted" }),
            },
          }));
        },
      },
    },
  });
  return { ...t, asked };
}

test("DG-575 pdf: the placed chart is resolved as the person, granted and recorded under its page", async () => {
  const chart = chartVersion();
  const t = placedSetup(() => chart);
  const actor = person();
  await t.exports.pdf({ actor, storyId: STORY, requestId: "r1" });
  assert.ok(t.asked.length > 0);
  assert.ok(t.asked.every((input) => input.actor === actor));
  assert.deepEqual(t.grants.placed[0].publications, [chart.publicationId]);
  const [{ plan, manifest }] = t.records.calls;
  const parts = storyPdfParts(plan, manifest.placedAssets);
  const charts = parts.filter((part) => part.name === "chart-asset");
  // Once: s-hidden, which the route skips, places it too.
  assert.equal(charts.length, 1);
  assert.equal(charts[0].publicationId, chart.publicationId);
  assert.equal(
    parts.indexOf(charts[0]),
    plan.findIndex((page) => page.key === "s-open") + 1,
  );
});

test("DG-575 pdf: a chart the person may not read is in no grant and named by no record", async () => {
  const t = placedSetup(() => null);
  await t.exports.pdf({ actor: person(), storyId: STORY, requestId: "r1" });
  assert.deepEqual(
    [t.grants.placed[0].publications, t.grants.placed[0].revisions],
    [[], []],
  );
  const [{ plan, manifest }] = t.records.calls;
  const parts = storyPdfParts(plan, manifest.placedAssets);
  assert.equal(
    parts.find((part) => part.name === "chart-asset").status,
    "restricted",
  );
  assert.equal(JSON.stringify(parts).includes(CHART_DOC), false);
});

test("DG-575 pdf: a placed chart that changes or is refused while drawing is 409, no file, no record", async () => {
  const before = chartVersion();
  for (const after of [null, chartVersion()]) {
    let jobs = null;
    const t = placedSetup(() => (jobs?.length ? after : before));
    jobs = t.service.jobs;
    const error = await t.exports
      .pdf({ actor: person(), storyId: STORY, requestId: "r1" })
      .then(
        () => assert.fail("no PDF is answered"),
        (caught) => caught,
      );
    assert.equal(error.code, "export-parts-changed");
    assert.equal(t.service.jobs.length, 1, "it was drawn");
    assert.deepEqual(t.records.calls, []);
  }
});

test("DG-575 pdf: a failed read of what the slides place fails the job before any grant", async () => {
  const t = setup({
    exportOptions: {
      references: {
        slideReferences: async () => {
          throw new StoreError("unavailable");
        },
      },
    },
  });
  await assert.rejects(t.exports.pdf({ actor: person(), storyId: STORY }));
  assert.equal(t.grants.minted.length, 0);
  assert.equal(t.service.jobs.length, 0);
});

test("DG-575 thumbnail: a kept picture is never answered once its placed chart's access changed", async () => {
  let chart = chartVersion();
  const t = placedSetup(() => chart);
  const actor = person();
  const draw = () =>
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-open" });
  await draw();
  await draw();
  assert.equal(t.service.jobs.length, 1, "the same chart is a hit");
  const first = chart;
  chart = null;
  await draw();
  assert.equal(t.service.jobs.length, 2, "refused: drawn again");
  assert.deepEqual(t.grants.placed[1].publications, []);
  // Another refusal reads the same (nothing) but prints another sentence.
  chart = "withdrawn";
  await draw();
  assert.equal(t.service.jobs.length, 3, "another state: drawn again");
  chart = chartVersion();
  await draw();
  assert.equal(t.service.jobs.length, 4, "a new version: drawn again");
  chart = first;
  await draw();
  assert.equal(t.service.jobs.length, 4, "readable again as before: a hit");
});

test("DG-575 thumbnail: a picture whose placed chart changed while drawing is not kept", async () => {
  const versions = [chartVersion(), chartVersion()];
  let jobs = null;
  // The chart moves while the first job draws, and is back for the next request.
  let moved = false;
  const t = placedSetup(() => {
    if (jobs?.length === 1 && !moved) {
      moved = true;
      return versions[1];
    }
    return versions[0];
  });
  jobs = t.service.jobs;
  const actor = person();
  const draw = () =>
    t.exports.thumbnail({ actor, storyId: STORY, scene: "s-open" });
  assert.ok((await draw()).png.length > 0, "answered once");
  await draw();
  assert.equal(t.service.jobs.length, 2, "not kept");
  await draw();
  assert.equal(t.service.jobs.length, 2, "the second one is");
});

test("DG-575 render images: a chart that changed while drawing gives no link, and an old link ends", async () => {
  const versions = [chartVersion(), chartVersion()];
  let chart = versions[0];
  let jobs = null;
  let moves = true;
  const t = placedSetup(() =>
    moves && jobs?.length === 1 ? versions[1] : chart,
  );
  jobs = t.service.jobs;
  const actor = person();
  const draw = () => t.exports.renderImages({ actor, storyId: STORY });
  const first = await draw();
  assert.equal(first.pages, null);
  assert.equal(first.expiresAt, null);
  moves = false;
  const second = await draw();
  assert.equal(t.service.jobs.length, 2, "not kept: drawn again");
  assert.ok(second.pages.length > 0);
  const image = () =>
    t.exports.keptImage({
      actor,
      storyId: STORY,
      revisionId: second.manifest.revisionId,
      slideId: "s-open",
    });
  assert.ok((await image()).png.length > 0);
  for (const after of [versions[1], null]) {
    chart = after;
    await assert.rejects(image(), (error) => error.code === "not-found");
  }
  assert.equal(t.service.jobs.length, 2, "an image link draws nothing");
});

test("DG-575 measure: what was measured while a chart changed is not kept", async () => {
  const versions = [chartVersion(), chartVersion()];
  let jobs = null;
  let moves = true;
  const t = placedSetup(() => versions[moves && jobs?.length === 1 ? 1 : 0], {
    answer: () => ({ diagnostics: [] }),
  });
  jobs = t.service.jobs;
  const actor = person();
  const measure = () => t.exports.measure({ actor, storyId: STORY });
  assert.equal((await measure()).cache, "miss");
  moves = false;
  assert.equal((await measure()).cache, "miss", "not kept");
  assert.equal((await measure()).cache, "hit");
  assert.equal(t.service.jobs.length, 2);
});
