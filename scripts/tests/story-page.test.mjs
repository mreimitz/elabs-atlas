/**
 * DG-289: the story page's route, its manifest client and the U3 recheck, in Node. The page's
 * browser behaviour (keys, entrance, tab state, strip) is proven by
 * `ATLAS_STORY_HARNESS=page node scripts/tests/story-chrome-browser.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const {
  manifestUrl,
  fetchStoryManifest,
  fetchStoryManifestForReader,
  createManifestRecheck,
  endOnLoss,
} = await load("src/story-player/page/manifest-client.ts");
const { ManagedApiError } = await load("src/managed/client.ts");
const { modeSuffix, storyHashBody } = await load(
  "src/story-player/page/story-session.ts",
);

const ID = "11111111-1111-4111-8111-111111111111";

test("the page writes its mode into the hash and reads the scene without it", () => {
  assert.equal(modeSuffix("present"), "&present");
  assert.equal(modeSuffix("explore"), "");
  assert.equal(
    storyHashBody(`#story/${ID}/s-value/2&present`),
    `#story/${ID}/s-value/2`,
  );
  assert.equal(storyHashBody(`#story/${ID}`), `#story/${ID}`);
});

test("the manifest address sends mode and view only when named", () => {
  const base = `/api/v1/stories/${ID}/manifest`;
  assert.equal(manifestUrl(ID), base);
  assert.equal(manifestUrl(ID, { mode: "present" }), `${base}?mode=present`);
  assert.equal(manifestUrl(ID, { mode: "explore" }), `${base}?mode=explore`);
  assert.equal(manifestUrl(ID, { view: "publication-live" }), base);
});

const manifest = {
  story: "doc-1",
  title: "A story",
  scenes: [],
  routes: [],
  connections: [],
  sections: [],
};
const respond = (status, body) => async (url, init) => {
  respond.last = { url, init };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
};

test("the manifest read is a no-store same-origin GET and checks the answer's shape", async () => {
  const read = await fetchStoryManifest(ID, {
    mode: "present",
    fetch: respond(200, manifest),
  });
  assert.deepEqual(read, manifest);
  assert.equal(respond.last.url, `/api/v1/stories/${ID}/manifest?mode=present`);
  assert.equal(respond.last.init.method, "GET");
  assert.equal(respond.last.init.cache, "no-store");
  assert.equal(respond.last.init.credentials, "same-origin");
  await assert.rejects(
    fetchStoryManifest(ID, { fetch: respond(200, { story: "x" }) }),
    (error) => error.status === 200 && error.code === "invalid-response",
  );
});

test("a refused manifest read throws the server's code and message", async () => {
  await assert.rejects(
    fetchStoryManifest(ID, {
      fetch: respond(403, {
        error: { code: "forbidden", message: "You cannot read this story." },
        requestId: "req-1",
      }),
    }),
    (error) =>
      error.status === 403 &&
      error.code === "forbidden" &&
      error.message === "You cannot read this story." &&
      error.requestId === "req-1",
  );
});

test("the recheck re-reads on its timer and at an overdue step, and stops when disposed", async () => {
  let clock = 0;
  const timers = [];
  let reads = 0;
  const recheck = createManifestRecheck({
    read: async () => {
      reads++;
    },
    now: () => clock,
    intervalMs: 100,
    setTimer: (run, ms) => {
      const timer = { run, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      timer.cleared = true;
    },
  });
  const armed = () => timers.filter((t) => !t.cleared);
  assert.equal(armed().length, 1);
  assert.equal(armed()[0].ms, 100);

  clock = 50;
  recheck.step();
  await Promise.resolve();
  assert.equal(reads, 0, "a step before the interval reads nothing");

  clock = 120;
  recheck.step();
  await new Promise((done) => setImmediate(done));
  assert.equal(reads, 1, "an overdue step re-reads (the timer was missed)");
  assert.equal(armed().length, 1, "the timer is re-armed after a read");

  clock = 230;
  armed()[0].run();
  await new Promise((done) => setImmediate(done));
  assert.equal(reads, 2, "the timer re-reads");

  recheck.dispose();
  assert.equal(armed().length, 0);
  clock = 1000;
  recheck.step();
  await new Promise((done) => setImmediate(done));
  assert.equal(reads, 2, "a disposed recheck never reads");
});

test("a recheck that finds the story lost (403, 404) ends the session; others keep it", async () => {
  for (const status of [403, 404]) {
    let lost = 0;
    await assert.rejects(
      endOnLoss(
        () => Promise.reject(new ManagedApiError(status, "forbidden", "no")),
        () => lost++,
      ),
    );
    assert.equal(lost, 1, `${status} ends the session`);
  }
  for (const failure of [
    new ManagedApiError(401, "unauthenticated", "signed out"),
    new ManagedApiError(503, "unavailable", "down"),
    new TypeError("network"),
  ]) {
    let lost = 0;
    await assert.rejects(
      endOnLoss(
        () => Promise.reject(failure),
        () => lost++,
      ),
    );
    assert.equal(lost, 0, "401, a server error and a network error keep it");
  }
  const kept = { story: "doc-1" };
  assert.equal(
    await endOnLoss(
      async () => kept,
      () => assert.fail(),
    ),
    kept,
  );
});

/** A fetch that answers each address by its `view` query key (none = the default view). */
const byView = (answers) => {
  const seen = [];
  const run = async (url, init) => {
    seen.push({ url, init });
    const view =
      new URL(url, "http://x").searchParams.get("view") ?? "publication-live";
    const [status, body] = answers[view];
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  run.seen = seen;
  return run;
};
const refused = (code) => ({ error: { code, message: code } });

test("the reader's read asks the published story first and keeps that view", async () => {
  const run = byView({
    "publication-live": [200, manifest],
    "revision-live": [200, { ...manifest, title: "draft" }],
  });
  const read = await fetchStoryManifestForReader(ID, {
    mode: "explore",
    fetch: run,
  });
  assert.equal(read.view, "publication-live");
  assert.equal(read.manifest.title, "A story");
  assert.equal(run.seen.length, 1);
});

test("a 404 on the published story retries the author's draft view", async () => {
  const run = byView({
    "publication-live": [404, refused("not-found")],
    "revision-live": [200, { ...manifest, title: "draft" }],
  });
  const controller = new AbortController();
  const read = await fetchStoryManifestForReader(ID, {
    mode: "present",
    signal: controller.signal,
    fetch: run,
  });
  assert.equal(read.view, "revision-live");
  assert.equal(read.manifest.title, "draft");
  assert.deepEqual(
    run.seen.map((r) => r.url),
    [
      `/api/v1/stories/${ID}/manifest?mode=present`,
      `/api/v1/stories/${ID}/manifest?view=revision-live&mode=present`,
    ],
  );
  assert.ok(run.seen.every((r) => r.init.signal === controller.signal));
});

test("a reader who is no author keeps the 404; 403, 401 and server errors are never retried", async () => {
  const both404 = byView({
    "publication-live": [404, refused("not-found")],
    "revision-live": [404, refused("not-found")],
  });
  await assert.rejects(
    fetchStoryManifestForReader(ID, { fetch: both404 }),
    (error) => error.status === 404,
  );
  assert.equal(both404.seen.length, 2);
  for (const status of [401, 403, 500]) {
    const run = byView({
      "publication-live": [status, refused("nope")],
      "revision-live": [200, manifest],
    });
    await assert.rejects(
      fetchStoryManifestForReader(ID, { fetch: run }),
      (error) => error.status === status,
    );
    assert.equal(run.seen.length, 1, `${status} is not retried`);
  }
});
