/**
 * DG-226 milestone 5 (history and compare): the thumbnail client and the scene pairing.
 *
 * - The client (src/history/story-thumbnails.ts): the route's address; at most two renders at
 *   once, the rest in order; a request left while waiting never reaches the server; nothing is
 *   cached (`no-store`); a slot asks nothing until shown and asks once; its URL is revoked when
 *   it goes, also when the answer comes after; a 503, a network error or an answer that is no
 *   image is a failure (the tile's sketch), with its status.
 * - The scenes (src/history/story-scenes.ts): a revision's default route in order with owned
 *   sections expanded to their scenes (the keys the service plans) and a shared section as one
 *   key; two revisions paired by key, added, removed and changed marked, in the newer order with
 *   a removed scene after the one it followed.
 * - The marks (src/history/compare/compare-marks.ts): changed is amber (warning), never the
 *   added green or the removed red, in its outline, a flow's stroke and its badge (owner decision
 *   2026-11-07); the browser test measures the drawn colours.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const client = await server.ssrLoadModule("/src/history/story-thumbnails.ts");
const scenes = await server.ssrLoadModule("/src/history/story-scenes.ts");
const marks = await server.ssrLoadModule(
  "/src/history/compare/compare-marks.ts",
);
const fixtures = await server.ssrLoadModule(
  "/tests/story-player/studio-harness/map-fixtures.ts",
);
const { createThumbnailQueue, createThumbnailSlot, thumbnailPath } = client;
const { routeScenes, pairScenes, changedPairs } = scenes;

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MIXED = read("tests/fixtures/stories/minimal-mixed.md");
const LINKED = read("tests/fixtures/stories/linked-section-host.md");

const DOC = "33333333-3333-4333-8333-333333333333";
const REV = "44444444-4444-4444-8444-444444444444";
const request = (scene, width = 320) => ({
  documentId: DOC,
  revisionId: REV,
  scene,
  width,
});
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A fetch whose answers the test hands out one by one. */
function manualFetch() {
  const calls = [];
  const fetch = (url, init) =>
    new Promise((resolve, reject) => {
      const call = { url, init, resolve, reject };
      calls.push(call);
      init.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  return { calls, fetch };
}
const png = () =>
  new Response(
    new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    {
      status: 200,
      headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
    },
  );
function urls() {
  let n = 0;
  const live = new Set();
  const revoked = [];
  return {
    live,
    revoked,
    createObjectURL: () => {
      const url = `blob:test/${++n}`;
      live.add(url);
      return url;
    },
    revokeObjectURL: (url) => {
      live.delete(url);
      revoked.push(url);
    },
  };
}

test("the address names the scene, the revision and a width the route accepts", () => {
  const url = new URL(
    thumbnailPath({
      ...request("in-plat/s-how", 2000),
      revisionId: REV.toUpperCase(),
    }),
    "http://x",
  );
  assert.equal(url.pathname, `/api/v1/stories/${DOC}/thumbnail`);
  assert.equal(url.searchParams.get("scene"), "in-plat/s-how");
  assert.equal(url.searchParams.get("revision"), REV);
  assert.equal(url.searchParams.get("width"), "960");
  assert.equal(
    new URL(thumbnailPath(request("s", 100)), "http://x").searchParams.get(
      "width",
    ),
    "320",
  );
});

test("at most two renders run at once; the rest wait in the order asked", async () => {
  const { calls, fetch } = manualFetch();
  const u = urls();
  const queue = createThumbnailQueue({ fetch, ...u });
  const signal = new AbortController().signal;
  const results = ["a", "b", "c", "d", "e"].map((key) =>
    queue.load(request(key), signal),
  );
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(queue.running(), 2);
  assert.equal(queue.waiting(), 3);
  for (const call of calls) {
    assert.equal(call.init.cache, "no-store");
    assert.equal(call.init.credentials, "same-origin");
  }
  calls[1].resolve(png());
  await flush();
  assert.equal(calls.length, 3, "a finished render lets the next one start");
  assert.equal(
    new URL(calls[2].url, "http://x").searchParams.get("scene"),
    "c",
  );
  assert.equal(queue.running(), 2);
  for (let i = 0; i < 5; i += 1) {
    calls[i]?.resolve(png());
    await flush();
  }
  assert.equal(calls.length, 5);
  const settled = await Promise.all(results);
  assert.ok(settled.every((r) => typeof r.url === "string"));
  assert.equal(queue.running(), 0);
  assert.equal(queue.waiting(), 0);
});

test("a request left while it waits never reaches the server", async () => {
  const { calls, fetch } = manualFetch();
  const queue = createThumbnailQueue({ fetch, ...urls(), limit: 1 });
  const busy = new AbortController();
  const waiting = new AbortController();
  void queue.load(request("first"), busy.signal);
  const left = queue.load(request("second"), waiting.signal);
  await flush();
  waiting.abort();
  assert.equal(await left, null);
  assert.equal(queue.waiting(), 0);
  calls[0].resolve(png());
  await flush();
  assert.equal(calls.length, 1);
});

test("a slot asks nothing until shown, asks once, and revokes its picture when it goes", async () => {
  const { calls, fetch } = manualFetch();
  const u = urls();
  const queue = createThumbnailQueue({ fetch, ...u });
  const states = [];
  const slot = createThumbnailSlot(queue, request("s-open"), (s) =>
    states.push(s),
  );
  await flush();
  assert.equal(
    calls.length,
    0,
    "lazy: not asked before it is near the viewport",
  );
  assert.deepEqual(states, []);
  slot.show();
  slot.show();
  await flush();
  assert.equal(calls.length, 1, "shown twice, asked once");
  calls[0].resolve(png());
  await flush();
  await flush();
  assert.deepEqual(
    states.map((s) => s.status),
    ["loading", "ready"],
  );
  const url = states[1].url;
  assert.ok(u.live.has(url));
  slot.dispose();
  assert.deepEqual(u.revoked, [url]);
  assert.equal(u.live.size, 0);
});

test("a slot that goes before its answer keeps no URL", async () => {
  const fetch = async () => png();
  const u = urls();
  const queue = createThumbnailQueue({ fetch, ...u });
  const states = [];
  const slot = createThumbnailSlot(queue, request("s-open"), (s) =>
    states.push(s),
  );
  slot.show();
  slot.dispose();
  await flush();
  await flush();
  assert.equal(u.live.size, 0);
  assert.deepEqual(
    states.map((s) => s.status),
    ["loading"],
  );
});

test("a 503, a network error or an answer that is no image is a failure", async () => {
  const cases = [
    [
      async () =>
        new Response('{"error":"render-unavailable"}', { status: 503 }),
      503,
    ],
    [async () => new Response("", { status: 404 }), 404],
    [
      async () => {
        throw new TypeError("offline");
      },
      0,
    ],
    [
      async () =>
        new Response("<html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      200,
    ],
  ];
  for (const [fetch, code] of cases) {
    const u = urls();
    const queue = createThumbnailQueue({ fetch, ...u });
    const states = [];
    createThumbnailSlot(queue, request("s-open"), (s) => states.push(s)).show();
    await flush();
    await flush();
    assert.deepEqual(states.at(-1), { status: "failed", code });
    assert.equal(u.live.size, 0);
  }
});

test("a revision's scenes are its default route, owned sections expanded", () => {
  assert.deepEqual(
    routeScenes(MIXED).map((s) => [s.key, s.index, s.face.typeName]),
    [
      ["s-open", 0, "Slide"],
      ["sc-arch", 1, "Diagram"],
      ["sc-demo", 2, "Web demo"],
      ["s-end", 3, "Slide"],
    ],
  );
  assert.equal(routeScenes(MIXED)[1].face.title, "The architecture");
  // "The core" holds the architecture and the nested "The live part"; details are not stops.
  assert.deepEqual(
    routeScenes(fixtures.BRANCH).map((s) => s.key),
    ["s-open", "sc-arch", "sc-demo", "s-end"],
  );
  // A shared section's members live in the other story: the instance stays one key.
  assert.deepEqual(
    routeScenes(LINKED).map((s) => s.key),
    ["s-open", "in-first", "s-close", "in-recap"],
  );
  assert.deepEqual(routeScenes("not a story"), []);
});

test("two revisions pair by scene key: added, removed and changed, in route order", () => {
  const older = MIXED;
  const newer = MIXED
    // sc-demo leaves the route, sc-detail joins it after the cover, the end slide is reworded.
    .replace(
      "stops: [s-open, sc-arch, sc-demo, s-end]",
      "stops: [s-open, sc-detail, sc-arch, s-end]",
    )
    .replace("# Thank you", "# Thank you, and questions");
  const pairs = pairScenes(routeScenes(older), routeScenes(newer));
  assert.deepEqual(
    pairs.map((p) => [p.key, p.change, Boolean(p.before), Boolean(p.after)]),
    [
      ["s-open", null, true, true],
      ["sc-detail", "added", false, true],
      ["sc-arch", null, true, true],
      ["sc-demo", "removed", true, false],
      ["s-end", "changed", true, true],
    ],
  );
  assert.deepEqual(
    changedPairs(pairs).map((p) => p.key),
    ["sc-detail", "sc-demo", "s-end"],
  );
  // A diagram's own entry changing (its lens) marks it changed; the same text marks nothing.
  const relens = pairScenes(
    routeScenes(older),
    routeScenes(older.replace("lens: technical", "lens: visual")),
  );
  assert.deepEqual(
    changedPairs(relens).map((p) => [p.key, p.change]),
    [["sc-arch", "changed"]],
  );
  assert.deepEqual(
    changedPairs(pairScenes(routeScenes(older), routeScenes(older))),
    [],
  );
});

test("changed is amber, apart from added and removed, in outline, stroke and badge", () => {
  const { COMPARE_BADGE, COMPARE_MARK_CLASS } = marks;
  assert.deepEqual(COMPARE_BADGE, {
    added: "success",
    changed: "warning",
    removed: "destructive",
  });
  const classes = COMPARE_MARK_CLASS.split(" ");
  for (const [change, token] of [
    ["added", "success"],
    ["changed", "warning"],
    ["removed", "destructive"],
  ]) {
    assert.ok(
      classes.includes(`[&_[data-compare-mark=${change}]]:outline-${token}`),
      `${change} outline is ${token}`,
    );
    assert.ok(
      classes.includes(
        String.raw`[&_[data-compare-mark=${change}]_.react-flow\_\_edge-path]:stroke-${token}!`,
      ),
      `${change} flow stroke is ${token}`,
    );
  }
  const changed = classes.filter((c) =>
    c.includes("data-compare-mark=changed"),
  );
  assert.ok(changed.length >= 2);
  for (const c of changed)
    assert.ok(
      !/(success|primary|destructive)$/.test(c),
      `${c} is not green or red`,
    );
});
