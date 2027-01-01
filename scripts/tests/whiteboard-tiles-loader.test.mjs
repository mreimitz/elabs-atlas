/**
 * DG-537: the previews of a board's tiles, without a browser: how they are asked for and what is
 * kept. The reads, the pictures and the clock are fakes the test answers by hand.
 *
 * - One read per source and one content per revision, however often it is placed (A4).
 * - At most six requests at once; only tiles near the viewport load.
 * - A refused read drops everything held of the source at once and revokes its pictures (A8).
 * - `missing` only when the board's placement states say so; no answer there means restricted (A6, A9).
 * - A new version replaces the shown one when it is whole; a failed one leaves it.
 * - A story's scene without the render service shows its own title and words, never nothing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { ROWS_NOT_LOADED } from "./helpers/table-chart.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const { createTileLoader, TILE_REQUESTS, TILE_FRESH_MS, TILE_REST_MS, GONE } =
  await load("src/whiteboard/tiles/tile-loader.ts");
const { hostedTileContent } = await load(
  "src/whiteboard/tiles/tile-content.ts",
);
const { fitWidth, shapeAspect, tileName, tileOpens, tileShape } = await load(
  "src/whiteboard/tiles/tile-model.ts",
);
const { tilePlace, cameraOf, SMALL_TILE_PX } = await load(
  "src/whiteboard/tiles/tile-camera.ts",
);

const REFUSED = Object.assign(new Error("not found"), { status: 404 });
const OFFLINE = new Error("offline");
const live = (asset, part = null) => ({
  type: "placement",
  asset,
  part,
  resolution: "live",
});
const approved = (asset) => ({ ...live(asset), resolution: "approved" });
const settle = async () => {
  for (let i = 0; i < 12; i += 1)
    await new Promise((done) => setImmediate(done));
};

/** A loader whose requests wait in `calls` until the test answers them. */
function rig({ content, later = (task) => task() } = {}) {
  const calls = [];
  const urls = new Set();
  let made = 0;
  let clock = 1_000_000;
  let open = 0;
  const state = { most: 0 };
  const ask = (name, signal) =>
    new Promise((resolve, reject) => {
      open += 1;
      state.most = Math.max(state.most, open);
      const end = (how) => (value) => {
        if (call.done) return;
        call.done = true;
        open -= 1;
        how(value);
      };
      const call = { name, done: false, ok: end(resolve), fail: end(reject) };
      signal?.addEventListener("abort", () => call.fail(signal.reason));
      calls.push(call);
    });
  const loader = createTileLoader({
    read: (asset, signal) => ask(`read ${asset}`, signal),
    refused: (error) => error?.status === 404 || error?.status === 403,
    content: async (source, part, tools) => {
      if (content) return content(source, part, tools);
      const name = `content ${source.asset} ${part ?? "-"} ${source.revisionId}`;
      const answer = await tools.request(() => ask(name, tools.signal));
      if (answer === GONE) return GONE;
      const draw = async (by) => ({
        kind: "picture",
        picture: await by.hold({ name, theme: by.theme }),
      });
      return { body: await draw(tools), redraw: draw };
    },
    boardImage: (media) => `/board/${media}`,
    fetchBlob: (address, signal) => ask(`fetch ${address}`, signal),
    states: (signal) => ask("states", signal),
    createUrl: (blob) => {
      made += 1;
      const url = `blob:${made}:${blob.theme ?? ""}`;
      urls.add(url);
      return url;
    },
    revokeUrl: (url) => urls.delete(url),
    measure: async () => ({ width: 10, height: 5 }),
    later,
    now: () => clock,
  });
  return {
    loader,
    urls,
    state,
    names: () => calls.map((call) => call.name),
    waiting: () => calls.filter((c) => !c.done).map((c) => c.name),
    async answer(name, value) {
      const call = calls.find((c) => !c.done && c.name === name);
      assert.ok(call, `${name} is waiting (${JSON.stringify(this.waiting())})`);
      if (value instanceof Error) call.fail(value);
      else call.ok(value);
      await settle();
    },
    tick: (ms) => {
      clock += ms;
    },
  };
}

const doc = (asset, revisionId = "r1", more = {}) => ({
  asset,
  title: `Title of ${asset}`,
  kind: "diagram",
  revisionId,
  publicationId: null,
  ...more,
});

/** `asset` read and its preview shown. */
async function shown(r, asset, id = asset) {
  r.loader.near(id, live(asset), "near");
  await settle();
  await r.answer(`read ${asset}`, doc(asset));
  await r.answer(`content ${asset} - r1`, {});
  const view = r.loader.view(live(asset));
  assert.equal(view.status, "ready");
  return view.body.picture.url;
}

test("a story placed twice is read once and drawn once per revision; a scene of it once more", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  r.loader.near("p2", live("a"), "near");
  r.loader.near("p3", live("a", "s1"), "near");
  await settle();
  assert.deepEqual(r.names(), ["read a"]);
  await r.answer("read a", doc("a", "r1", { kind: "story" }));
  assert.deepEqual(r.names(), ["read a", "content a - r1", "content a s1 r1"]);
  await r.answer("content a - r1", {});
  // Coming back into view asks nothing while the answer is fresh.
  r.loader.near("p1", live("a"), "far");
  r.loader.near("p1", live("a"), "near");
  await settle();
  assert.equal(r.names().length, 3);
  r.tick(TILE_FRESH_MS);
  r.loader.near("p1", live("a"), "near");
  await settle();
  assert.deepEqual(r.waiting(), ["content a s1 r1", "read a"]);
  // The same revision is not drawn again.
  await r.answer("read a", doc("a", "r1", { kind: "story" }));
  assert.equal(r.names().filter((n) => n === "content a - r1").length, 1);
});

test("at most six requests run at once, and every tile gets its turn", async () => {
  assert.equal(TILE_REQUESTS, 6);
  const r = rig();
  for (let i = 0; i < 20; i += 1) r.loader.near(`p${i}`, live(`a${i}`), "near");
  r.loader.near("img", { type: "image", media: "m1" }, "near");
  await settle();
  assert.equal(r.waiting().length, 6);
  for (let turn = 0; turn < 200 && r.waiting().length > 0; turn += 1) {
    const name = r.waiting()[0];
    await r.answer(name, name.startsWith("read ") ? doc(name.slice(5)) : {});
  }
  assert.equal(r.state.most, 6);
  for (let i = 0; i < 20; i += 1)
    assert.equal(r.loader.view(live(`a${i}`)).status, "ready");
  assert.equal(r.loader.view({ type: "image", media: "m1" }).status, "ready");
});

test("a tile that left before its turn is never asked for", async () => {
  const r = rig();
  for (let i = 0; i < 8; i += 1) r.loader.near(`p${i}`, live(`a${i}`), "near");
  r.loader.near("p7", live("a7"), "far");
  await settle();
  for (let i = 0; i < 7; i += 1) await r.answer(`read a${i}`, doc(`a${i}`));
  assert.ok(!r.names().includes("read a7"));
});

test("nothing about a source is known before its own read answers", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  const before = r.loader.view(live("a"));
  assert.deepEqual(before, {
    status: "loading",
    kind: null,
    title: null,
    scene: null,
  });
  assert.equal(tileOpens(live("a"), before), false);
  assert.equal(tileName(before), null);
  await settle();
  await r.answer("read a", doc("a"));
  const named = r.loader.view(live("a"));
  assert.equal(named.status, "loading");
  assert.equal(named.title, "Title of a");
  assert.equal(tileOpens(live("a"), named), true);
});

test("a refused refresh drops the preview at once and revokes its picture", async () => {
  const r = rig();
  const url = await shown(r, "a");
  assert.ok(r.urls.has(url));
  let heard = 0;
  r.loader.subscribe(live("a"), () => (heard += 1));
  r.loader.refresh();
  await settle();
  assert.equal(r.loader.view(live("a")).status, "ready");
  await r.answer("read a", REFUSED);
  // Before the placement states answer: nothing of the source is left.
  assert.deepEqual(r.loader.view(live("a")), { status: "restricted" });
  assert.equal(r.urls.size, 0);
  assert.equal(heard, 1);
  assert.equal(tileOpens(live("a"), r.loader.view(live("a"))), false);
  assert.deepEqual(r.waiting(), ["states"]);
});

test("access lost while the preview is still loading shows nothing of it either", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", doc("a"));
  // The content is refused: the source is asked again, and refuses too.
  await r.answer("content a - r1", REFUSED);
  await r.answer("read a", REFUSED);
  assert.deepEqual(r.loader.view(live("a")), { status: "restricted" });
  assert.equal(r.urls.size, 0);
});

test("missing and restricted are told apart by the placement states alone", async () => {
  const r = rig();
  for (const asset of ["gone", "secret", "unsaid"])
    r.loader.near(`p-${asset}`, live(asset), "near");
  await settle();
  for (const asset of ["gone", "secret", "unsaid"])
    await r.answer(`read ${asset}`, REFUSED);
  await r.answer("states", [
    { id: "p-gone", access: "missing" },
    { id: "p-secret", access: "restricted" },
  ]);
  if (r.waiting().includes("states"))
    await r.answer("states", [
      { id: "p-gone", access: "missing" },
      { id: "p-secret", access: "restricted" },
    ]);
  assert.deepEqual(r.loader.view(live("gone")), { status: "missing" });
  assert.deepEqual(r.loader.view(live("secret")), { status: "restricted" });
  assert.deepEqual(r.loader.view(live("unsaid")), { status: "restricted" });
});

test("without an answer about the placements a refused source is restricted", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", REFUSED);
  await r.answer("states", REFUSED);
  assert.deepEqual(r.loader.view(live("a")), { status: "restricted" });
});

test("a source that may be read again comes back on the next refresh", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", REFUSED);
  await r.answer("states", []);
  r.loader.refresh({ assets: ["a"] });
  await settle();
  await r.answer("read a", doc("a"));
  await r.answer("content a - r1", {});
  assert.equal(r.loader.view(live("a")).status, "ready");
});

test("a new version swaps in whole; the old picture stays until then and is revoked after", async () => {
  const r = rig();
  const old = await shown(r, "a");
  r.loader.refresh({ assets: ["a"] });
  await settle();
  await r.answer("read a", doc("a", "r2"));
  assert.equal(r.loader.view(live("a")).body.picture.url, old);
  await r.answer("content a - r2", {});
  const next = r.loader.view(live("a"));
  assert.equal(next.status, "ready");
  assert.notEqual(next.body.picture.url, old);
  assert.deepEqual([...r.urls], [next.body.picture.url]);
});

test("a failed update and a lost connection leave the preview shown", async () => {
  const r = rig();
  const url = await shown(r, "a");
  r.loader.refresh();
  await settle();
  await r.answer("read a", OFFLINE);
  assert.equal(r.loader.view(live("a")).body.picture.url, url);
  r.loader.refresh();
  await settle();
  await r.answer("read a", doc("a", "r2"));
  await r.answer("content a - r2", OFFLINE);
  assert.equal(r.loader.view(live("a")).body.picture.url, url);
  // The next refresh tries the new version again.
  r.loader.refresh();
  await settle();
  await r.answer("read a", doc("a", "r2"));
  assert.deepEqual(r.waiting(), ["content a - r2"]);
});

test("a refresh that arrives during a read asks once more: that answer may be too old", async () => {
  const r = rig();
  await shown(r, "a");
  r.loader.refresh();
  await settle();
  r.loader.refresh();
  r.loader.refresh();
  await settle();
  assert.deepEqual(r.waiting(), ["read a"]);
  await r.answer("read a", doc("a"));
  assert.deepEqual(r.waiting(), ["read a"]);
  await r.answer("read a", REFUSED);
  assert.deepEqual(r.loader.view(live("a")), { status: "restricted" });
});

test("a failed source and a failed preview each load again on Try again", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", OFFLINE);
  assert.equal(r.loader.view(live("a")).status, "error");
  assert.equal(r.loader.view(live("a")).title, null);
  r.loader.retry(live("a"));
  assert.equal(r.loader.view(live("a")).status, "loading");
  await settle();
  await r.answer("read a", doc("a"));
  await r.answer("content a - r1", OFFLINE);
  const failed = r.loader.view(live("a"));
  assert.equal(failed.status, "error");
  assert.equal(failed.title, "Title of a");
  r.loader.retry(live("a"));
  assert.equal(r.loader.view(live("a")).status, "loading");
  await settle();
  await r.answer("content a - r1", {});
  assert.equal(r.loader.view(live("a")).status, "ready");
});

test("a picture the board owns loads from the board's route, fails and loads again", async () => {
  const r = rig();
  const image = { type: "image", media: "m1" };
  r.loader.near("i1", image, "small");
  await settle();
  assert.deepEqual(r.waiting(), ["fetch /board/m1"]);
  await r.answer("fetch /board/m1", REFUSED);
  assert.equal(r.loader.view(image).status, "error");
  r.loader.retry(image);
  await settle();
  await r.answer("fetch /board/m1", {});
  assert.equal(r.loader.view(image).body.kind, "picture");
  assert.equal(tileOpens(image, r.loader.view(image)), false);
});

test("an approved placement never asks for the live content", async () => {
  const r = rig();
  r.loader.near("p1", approved("a"), "near");
  await settle();
  await r.answer("read a", doc("a"));
  assert.deepEqual(r.names(), ["read a"]);
  const view = r.loader.view(approved("a"));
  assert.equal(view.status, "ready");
  assert.deepEqual(view.body, { kind: "card" });
});

test("a tile too small for its preview asks for the name only, until it is large enough", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "small");
  await settle();
  await r.answer("read a", doc("a"));
  assert.deepEqual(r.names(), ["read a"]);
  r.loader.near("p1", live("a"), "near");
  await settle();
  assert.deepEqual(r.waiting(), ["content a - r1"]);
});

test("the outline reads a source for its name, and nothing more", async () => {
  const r = rig();
  r.loader.identify("p1", live("a"));
  await settle();
  await r.answer("read a", doc("a"));
  assert.equal(tileName(r.loader.view(live("a"))), "Title of a");
  assert.deepEqual(r.names(), ["read a"]);
});

test("another theme draws again from what is held, without a request", async () => {
  const r = rig();
  await shown(r, "a");
  const asked = r.names().length;
  r.loader.setTheme("dark");
  await settle();
  assert.match(r.loader.view(live("a")).body.picture.url, /:dark$/);
  assert.equal(r.names().length, asked);
  assert.equal(r.urls.size, 1);
});

test("a placed scene its story no longer has is missing", async () => {
  const r = rig();
  r.loader.near("p1", live("a", "s9"), "near");
  await settle();
  await r.answer("read a", doc("a", "r1", { kind: "story" }));
  await r.answer("content a s9 r1", GONE);
  assert.deepEqual(r.loader.view(live("a", "s9")), { status: "missing" });
});

test("leaving the board ends every request and revokes every picture", async () => {
  const r = rig();
  await shown(r, "a");
  r.loader.near("p2", live("b"), "near");
  await settle();
  r.loader.reset();
  await settle();
  assert.deepEqual(r.waiting(), []);
  assert.equal(r.urls.size, 0);
});

// ── Where a tile is ─────────────────────────────────────────────────────────────────────

test("tiles within one viewport load; one under 120 pixels wide is small", () => {
  assert.equal(SMALL_TILE_PX, 120);
  const at = (x, y, k = 1, w = 480) =>
    tilePlace({ x, y, w, h: 320 }, { x: 0, y: 0, k }, 1000, 800);
  assert.equal(at(0, 0), "near");
  assert.equal(at(1999, 0), "near");
  assert.equal(at(2001, 0), "far");
  assert.equal(at(-1479, 0), "near");
  assert.equal(at(-1481, 0), "far");
  assert.equal(at(0, 1601), "far");
  assert.equal(at(0, 0, 0.25), "near");
  assert.equal(at(0, 0, 0.24), "small");
  assert.equal(
    tilePlace({ x: 0, y: 0, w: 9, h: 9 }, { x: 0, y: 0, k: 1 }, 0, 0),
    "far",
  );
  assert.deepEqual(cameraOf("translate(-12.5 3e-7) scale(0.75)"), {
    x: -12.5,
    y: 3e-7,
    k: 0.75,
  });
  assert.equal(cameraOf(null), null);
});

// ── The content of each kind ────────────────────────────────────────────────────────────

/** Runs the hosted content of one source with a fake client; `pictures` answers addresses. */
async function content(
  source,
  part,
  { yaml = "", pictures, client = {}, drawing } = {},
) {
  const early = [];
  const asked = [];
  const result = await hostedTileContent(
    { snapshot: null, ...source },
    part,
    {
      signal: new AbortController().signal,
      theme: "light",
      request: (task) => task(),
      fetchPicture: async (address) => {
        asked.push(address);
        const answer = pictures?.(address);
        if (!answer || answer instanceof Error) throw answer ?? REFUSED;
        return answer;
      },
      hold: async (blob) => ({ url: `blob:${blob}`, width: 4, height: 3 }),
      show: (body, scene) => early.push({ body, scene }),
    },
    {
      client: { getRevision: async () => ({ yaml }), ...client },
      drawing: async () => drawing,
    },
  );
  return { result, early, asked };
}
const PICTURE = { url: "blob:p", width: 4, height: 3 };
const STORY = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const story = doc("s", "r1", { kind: "story", title: "Data platform" });

test("a chart and a diagram are drawn as one picture; one with nothing to draw is a card", async () => {
  const drawing = {
    chart: async (text, theme) => (text ? `chart-${text}-${theme}` : null),
    diagram: async (figure) => `diagram-${figure.yaml}`,
  };
  const chart = doc("c", "r1", { kind: "chart" });
  const drawn = await content(chart, null, { yaml: "c1", drawing });
  assert.equal(drawn.result.body.picture.url, "blob:chart-c1-light");
  assert.equal(typeof drawn.result.redraw, "function");
  const empty = await content(chart, null, { yaml: "", drawing });
  assert.deepEqual(empty.result.body, { kind: "card" });
});

test("a chart whose rows are not loaded shows the sentence on its tile", async () => {
  const drawing = { chart: async () => ({ note: ROWS_NOT_LOADED }) };
  const chart = doc("c", "r1", { kind: "chart" });
  const drawn = await content(chart, null, { yaml: "c1", drawing });
  assert.deepEqual(drawn.result.body, {
    kind: "excerpt",
    text: ROWS_NOT_LOADED,
  });
});

test("a document shows its first text at once and its first picture when it comes", async () => {
  const source = doc("d", "r1", { kind: "doc", title: "Plan" });
  const plain = await content(source, null, {
    yaml: "# Plan\n\nMove the store first.\n",
  });
  assert.equal(plain.result.body.kind, "excerpt");
  assert.match(plain.result.body.text, /Move the store first\./);
  assert.equal("picture" in plain.result.body, false);
  assert.equal(plain.early.length, 0);
});

test("a document's picture has its place from the start; one that does not come leaves it", async () => {
  const source = doc("d", "22222222-2222-4222-8222-222222222222", {
    kind: "doc",
    title: "Plan",
  });
  const yaml =
    "# Plan\n\nMove the store first.\n\n![Rack](asset:11111111-1111-4111-8111-111111111111)\n";
  const came = await content(source, null, { yaml, pictures: () => PICTURE });
  assert.equal(came.early.length, 1);
  assert.equal(came.early[0].body.picture, null);
  assert.equal(came.asked.length, 1);
  assert.match(came.asked[0], /11111111-1111-4111-8111-111111111111/);
  assert.deepEqual(came.result.body.picture, PICTURE);
  const none = await content(source, null, { yaml, pictures: () => REFUSED });
  assert.equal(none.result.partial, true);
  assert.equal(none.result.body.picture, null);
  assert.match(none.result.body.text, /Move the store first\./);
});

test("a story and a single scene show their title and words without the render service", async () => {
  const none = Object.assign(new Error("no service"), { status: 503 });
  const cover = await content(story, null, {
    yaml: STORY,
    pictures: () => none,
  });
  assert.equal(cover.result.body.kind, "scene");
  assert.ok(cover.result.body.title.length > 0);
  // It was there before the service answered.
  assert.deepEqual(cover.early[0].body, cover.result.body);
  assert.equal(cover.result.scene, null);
  const scene = await content(story, "sc-arch", {
    yaml: STORY,
    pictures: () => none,
  });
  assert.equal(scene.result.body.kind, "scene");
  assert.equal(scene.result.scene, scene.result.body.title);
  assert.match(scene.asked[0], /sc-arch/);
});

test("with the render service the scene's picture replaces its words", async () => {
  const { result, early } = await content(story, "sc-arch", {
    yaml: STORY,
    pictures: () => PICTURE,
  });
  assert.deepEqual(result.body, { kind: "picture", picture: PICTURE });
  assert.equal(early[0].scene, result.scene);
});

test("a story placed whole and as a scene is read once; a tile that left ends only its own read", async () => {
  const none = Object.assign(new Error("no service"), { status: 503 });
  const reads = [];
  const ask = (source, part, signal, client) =>
    hostedTileContent(
      source,
      part,
      {
        signal,
        theme: "light",
        request: (task) => task(),
        fetchPicture: async () => {
          throw none;
        },
        hold: async () => PICTURE,
        show: () => {},
      },
      { client, drawing: async () => null },
    );
  const stays = new AbortController().signal;
  const client = {
    getRevision: async (asset, revision) => {
      reads.push(`${asset}@${revision}`);
      return { yaml: STORY };
    },
  };
  const placed = { snapshot: null, ...story };
  // Both at once, then one that comes later.
  const [cover, scene] = await Promise.all([
    ask(placed, null, stays, client),
    ask(placed, "sc-arch", stays, client),
  ]);
  await ask(placed, "sc-arch", stays, client);
  assert.equal(reads.length, 1);
  assert.equal(cover.body.kind, "scene");
  assert.equal(scene.scene, scene.body.title);

  // The tile that asked leaves before the answer: the other one asks itself.
  const leaves = new AbortController();
  const slow = {
    getRevision: (_asset, _revision, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        if (signal === stays) resolve({ yaml: STORY });
      }),
  };
  const other = { snapshot: null, ...story };
  const left = ask(other, null, leaves.signal, slow);
  const kept = ask(other, "sc-arch", stays, slow);
  leaves.abort();
  await assert.rejects(left, { name: "AbortError" });
  assert.equal((await kept).body.kind, "scene");
});

test("a placed scene that neither the story nor the service knows is gone", async () => {
  const known = await content(story, "nowhere", {
    yaml: STORY,
    pictures: () => REFUSED,
  });
  assert.equal(known.result, GONE);
});

test("a kind without a preview is the typed card and asks for nothing more", async () => {
  const { result, asked } = await content(
    doc("w", "r1", { kind: "whiteboard" }),
    null,
    { client: { getRevision: () => assert.fail("no read") } },
  );
  assert.deepEqual(result, { body: { kind: "card" } });
  assert.deepEqual(asked, []);
});

// ── One read and one drawing per source, with the real content (A4) ─────────────────────

/** The loader with the hosted content over a client and a drawing that count. */
function counted() {
  const calls = [];
  const snapshot = (yaml) => ({
    root: { yaml },
    components: [],
    catalog: [],
    assets: [],
  });
  const ask = (name, value) => async () => {
    calls.push(name);
    return value;
  };
  const client = {
    getRevision: ask("text", { yaml: "c1" }),
    getRevisionSnapshot: ask("snapshot", snapshot("d1")),
    revisionImages: ask("images", []),
  };
  const drawing = {
    diagram: async (_figure, theme) => {
      calls.push(`draw diagram ${theme}`);
      return { theme };
    },
    chart: async (_text, theme, _signal, aspect) => {
      calls.push(`draw chart ${aspect.toFixed(2)}`);
      return { theme };
    },
  };
  const r = rig({
    content: (source, part, tools) =>
      hostedTileContent(source, part, tools, {
        client,
        drawing: async () => drawing,
      }),
  });
  return { ...r, calls };
}

test("a diagram, a chart, an image and a document placed whole and with a part load once", async () => {
  const expected = {
    diagram: ["snapshot", "draw diagram light"],
    chart: ["text", "draw chart 1.00"],
    image: ["images"],
    doc: ["text"],
  };
  for (const [kind, calls] of Object.entries(expected)) {
    const r = counted();
    r.loader.near("p1", live("a"), "near");
    r.loader.near("p2", live("a", "s1"), "near");
    r.loader.near("p3", live("a"), "near");
    await settle();
    await r.answer("read a", doc("a", "r1", { kind, snapshot: null }));
    assert.deepEqual(r.calls, calls, kind);
    assert.equal(r.loader.view(live("a")).status, "ready", kind);
    assert.deepEqual(r.loader.view(live("a", "s1")), r.loader.view(live("a")));
  }
});

test("a chart is drawn once per shape of tile, from one read; a resize keeps the old drawing until the new one is there", async () => {
  const r = counted();
  const wide = tileShape(960, 320);
  const usual = tileShape(480, 320);
  const chart = () => doc("a", "r1", { kind: "chart", snapshot: null });
  r.loader.near("p1", live("a"), "near", usual);
  r.loader.near("p2", live("a", "s1"), "near", usual);
  await settle();
  await r.answer("read a", chart());
  const drawn = (shape) => `draw chart ${shapeAspect(shape).toFixed(2)}`;
  assert.deepEqual(r.calls, ["text", drawn(usual)]);
  const first = r.loader.view(live("a"), usual).body.picture.url;

  // The other tile keeps its drawing. An unchanged source read again is not read for its text.
  r.tick(TILE_FRESH_MS);
  r.loader.refresh();
  await settle();
  await r.answer("read a", chart());
  assert.equal(r.loader.view(live("a"), wide).body.picture.url, first);
  r.loader.near("p1", live("a"), "near", wide);
  await settle();
  assert.deepEqual(r.calls, ["text", drawn(usual), drawn(wide)]);
  assert.notEqual(r.loader.view(live("a"), wide).body.picture.url, first);
  assert.equal(r.loader.view(live("a"), usual).body.picture.url, first);
  assert.equal(r.urls.size, 2);

  // No tile has the first shape any more: its drawing goes.
  r.loader.near("p2", live("a", "s1"), "near", wide);
  await settle();
  assert.equal(r.calls.length, 3);
  assert.deepEqual(
    [...r.urls],
    [r.loader.view(live("a"), wide).body.picture.url],
  );
});

test("a read that fails rests before a tile coming near asks again; Try again asks at once", async () => {
  const r = rig();
  const near = async () => {
    r.loader.near("p1", live("a"), "near");
    await settle();
  };
  await near();
  await r.answer("read a", OFFLINE);
  await near();
  await near();
  assert.deepEqual(r.names(), ["read a"]);
  r.loader.retry(live("a"));
  await settle();
  assert.deepEqual(r.waiting(), ["read a"]);
  await r.answer("read a", OFFLINE);
  r.tick(TILE_REST_MS - 1);
  await near();
  assert.deepEqual(r.waiting(), []);
  r.tick(1);
  await near();
  assert.deepEqual(r.waiting(), ["read a"]);
  // The same for a source already shown whose answer is old.
  await r.answer("read a", doc("a"));
  await r.answer("content a - r1", {});
  r.tick(TILE_FRESH_MS);
  await near();
  await r.answer("read a", OFFLINE);
  await near();
  assert.deepEqual(r.waiting(), []);
});

test("Try again, away before the answer and back: the source is asked for at once", async () => {
  const r = rig();
  const move = async (place) => {
    r.loader.near("p1", live("a"), place);
    await settle();
  };
  await move("near");
  await r.answer("read a", OFFLINE);
  r.loader.retry(live("a"));
  await settle();
  await move("far");
  assert.deepEqual(r.waiting(), []);
  await move("near");
  assert.equal(r.loader.view(live("a")).status, "loading");
  assert.deepEqual(r.waiting(), ["read a"]);
});

test("author access lost, the published version still readable: the draft goes at once, also when the published one fails", async () => {
  for (const answer of [{}, OFFLINE]) {
    const waits = [];
    const r = rig({ later: (task) => waits.push(task) });
    await shown(r, "a");
    // A newer draft is on its way, and the first draft's picture was drawn again in another theme.
    r.loader.setTheme("dark");
    await settle();
    r.loader.refresh();
    await settle();
    await r.answer("read a", doc("a", "r2"));
    assert.ok(r.urls.size === 2 && r.waiting().includes("content a - r2"));

    r.loader.refresh();
    await settle();
    const published = doc("a", "r0", { publicationId: "pub", title: "Public" });
    await r.answer("read a", published);
    assert.equal(r.urls.size, 0, "every picture of the draft is released");
    const { status, body, title } = r.loader.view(live("a"));
    assert.deepEqual([status, body, title], ["loading", undefined, "Public"]);
    assert.deepEqual(r.waiting(), ["content a - r0"]);
    await r.answer("content a - r0", answer);
    const after = r.loader.view(live("a"));
    assert.equal(after.status, answer === OFFLINE ? "error" : "ready");
    assert.equal(r.urls.size, answer === OFFLINE ? 0 : 1);

    // A newer published version still waits behind the one shown.
    if (answer === OFFLINE) continue;
    r.loader.refresh();
    await settle();
    await r.answer("read a", { ...published, publicationId: "pub-2" });
    assert.equal(r.loader.view(live("a")).status, "ready");
  }
});

test("the published version and the document's own state never stand in for each other, loading or failed", async () => {
  const own = doc("a", "r1");
  const published = doc("a", "r1", { publicationId: "pub", title: "Public" });
  for (const [from, to] of [
    [published, own],
    [own, published],
  ])
    for (const fails of [false, true]) {
      const r = rig();
      r.loader.near("p1", live("a"), "near");
      await settle();
      await r.answer("read a", from);
      await r.answer("content a - r1", {});
      const old = r.loader.view(live("a")).body.picture.url;
      r.loader.refresh();
      await settle();
      await r.answer("read a", to);
      const seen = () => {
        const { status, body, title } = r.loader.view(live("a"));
        return [status, body?.picture.url, title];
      };
      assert.deepEqual(seen(), ["loading", undefined, to.title]);
      assert.equal(r.urls.has(old), false, "the old picture is released");
      if (fails) {
        await r.answer("content a - r1", OFFLINE);
        assert.deepEqual(seen(), ["error", undefined, to.title]);
        r.loader.near("p1", live("a"), "near");
        await settle();
        assert.deepEqual(r.waiting(), [], "a tile coming near does not ask");
        // Each later refresh asks once; the sentence stays until the content is whole.
        for (const answer of [OFFLINE, {}]) {
          r.loader.refresh();
          await settle();
          await r.answer("read a", to);
          assert.deepEqual(r.waiting(), ["content a - r1"]);
          assert.deepEqual(seen(), ["error", undefined, to.title]);
          await r.answer("content a - r1", answer);
          assert.deepEqual(r.waiting(), []);
        }
      } else await r.answer("content a - r1", {});
      const [status, url] = seen();
      assert.equal(status, "ready");
      assert.deepEqual([...r.urls], [url]);
    }
});

test("after a retry that failed, a tile coming near asks for nothing until the next refresh", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", doc("a"));
  await r.answer("content a - r1", OFFLINE);
  for (let refresh = 0; refresh < 2; refresh += 1) {
    r.loader.refresh();
    await settle();
    await r.answer("read a", doc("a"));
    await r.answer("content a - r1", OFFLINE);
    for (const id of ["p1", "p2"]) {
      r.loader.near(id, live("a"), "near");
      await settle();
      assert.deepEqual(r.waiting(), [], `${id} coming near`);
    }
    assert.equal(r.loader.view(live("a")).status, "error");
  }
});

test("Try again while a refresh already tries again: one request goes on, one picture is held", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", doc("a"));
  await r.answer("content a - r1", OFFLINE);
  r.loader.refresh();
  await settle();
  await r.answer("read a", doc("a"));
  r.loader.retry(live("a"));
  await settle();
  assert.equal(r.loader.view(live("a")).status, "loading");
  assert.deepEqual(r.waiting(), ["content a - r1"]);
  await r.answer("content a - r1", {});
  assert.equal(r.loader.view(live("a")).status, "ready");
  assert.equal(r.urls.size, 1);
  // What is shown is not asked for again.
  r.loader.refresh();
  await settle();
  await r.answer("read a", doc("a"));
  assert.deepEqual(r.waiting(), []);
});

test("a refresh that joins a read still waiting for its turn tries a failed preview again", async () => {
  const r = rig();
  const story = doc("a", "r1", { kind: "story" });
  r.loader.near("p1", live("a"), "near");
  await settle();
  await r.answer("read a", story);
  await r.answer("content a - r1", OFFLINE);
  r.loader.near("p2", live("a", "s1"), "near");
  for (let i = 0; i < TILE_REQUESTS; i += 1)
    r.loader.near(`x${i}`, live(`x${i}`), "near");
  await settle();
  // The refused scene has its source read once more; that read waits behind the six others.
  await r.answer("content a s1 r1", REFUSED);
  assert.ok(!r.waiting().includes("read a"));
  r.loader.refresh({ assets: ["a"] });
  await r.answer("read x0", OFFLINE);
  await r.answer("read a", story);
  assert.ok(r.waiting().includes("content a - r1"));
  await r.answer("content a - r1", {});
  assert.equal(r.loader.view(live("a")).status, "ready");
});

test("a new version that failed is not asked for again by a tile coming near", async () => {
  const r = rig();
  await shown(r, "a");
  r.loader.refresh();
  await settle();
  await r.answer("read a", doc("a", "r2"));
  await r.answer("content a - r2", OFFLINE);
  r.loader.near("a", live("a"), "near");
  await settle();
  assert.deepEqual(r.waiting(), []);
});

test("a refresh during the first read asks once more, and sees access withdrawn at that moment", async () => {
  const r = rig();
  r.loader.near("p1", live("a"), "near");
  await settle();
  r.loader.refresh({ assets: ["a"] });
  await r.answer("read a", doc("a"));
  assert.ok(r.waiting().includes("read a"));
  await r.answer("read a", REFUSED);
  assert.deepEqual(r.loader.view(live("a")), { status: "restricted" });
});

test("a refresh does not double a read that still waits for its turn", async () => {
  const r = rig();
  for (let i = 0; i < 8; i += 1) r.loader.near(`p${i}`, live(`a${i}`), "near");
  await settle();
  r.loader.refresh();
  for (let turn = 0; turn < 60 && r.waiting().length > 0; turn += 1) {
    const name = r.waiting()[0];
    await r.answer(name, name.startsWith("read ") ? doc(name.slice(5)) : {});
  }
  const reads = (asset) => r.names().filter((n) => n === `read ${asset}`);
  assert.equal(reads("a0").length, 2);
  assert.equal(reads("a7").length, 1);
});

test("a refusal also revokes pictures replaced a moment ago, by an update and by a theme", async () => {
  const waits = [];
  for (const replace of ["update", "theme"]) {
    const r = rig({ later: (task) => waits.push(task) });
    const old = await shown(r, "a");
    if (replace === "theme") r.loader.setTheme("dark");
    else {
      r.loader.refresh();
      await settle();
      await r.answer("read a", doc("a", "r2"));
      await r.answer("content a - r2", {});
    }
    await settle();
    assert.ok(r.urls.has(old) && r.urls.size === 2, replace);
    r.loader.refresh();
    await settle();
    await r.answer("read a", REFUSED);
    assert.equal(r.urls.size, 0, replace);
  }
});

test("a reader of the published version gets the pictures of a story, its scenes and a linked scene", async () => {
  const published = {
    ...story,
    publicationId: "33333333-3333-4333-8333-333333333333",
    snapshot: { root: { yaml: STORY } },
  };
  // As the server answers: naming a revision needs the right to author the story.
  const pictures = (address) =>
    new URL(address, "http://atlas.test").searchParams.has("revision")
      ? REFUSED
      : PICTURE;
  for (const part of [null, "sc-arch", "section/linked"]) {
    const { result, asked } = await content(published, part, { pictures });
    assert.deepEqual(result.body, { kind: "picture", picture: PICTURE });
    assert.equal(asked.length, 1);
  }
  const author = await content(story, "sc-arch", {
    yaml: STORY,
    pictures: () => PICTURE,
  });
  assert.match(author.asked[0], /[?&]revision=r1(&|$)/);
});

test("a sheet is laid out at the narrowest width that gives it the tile's shape", () => {
  // Text that breaks into more lines the narrower it is, over a plot of a fixed height.
  const height = (width) => 320 + 24 * Math.ceil(900 / width);
  for (const [w, h] of [
    [480, 320],
    [1200, 320],
    [320, 480],
  ]) {
    const aspect = shapeAspect(tileShape(w, h));
    const width = fitWidth(height, aspect, 300);
    assert.ok(width >= height(width) * aspect, `${w}x${h} is cut off nowhere`);
    assert.ok(
      width === 300 || width - 3 < height(width - 3) * aspect,
      `${w}x${h} is no wider than it must be`,
    );
  }
  assert.equal(tileShape(480, 320), tileShape(481, 320));
  assert.notEqual(tileShape(480, 320), tileShape(480, 480));
  const exact = 480 / 320;
  assert.ok(Math.abs(shapeAspect(tileShape(480, 320)) / exact - 1) < 0.016);
});

test("a document's headings are told from its text", async () => {
  const { result } = await content(
    doc("d", "r1", { kind: "doc", title: "Plan" }),
    null,
    { yaml: "# Plan\n\nMove.\n\n## Order\n\nIngest first.\n" },
  );
  assert.equal(result.body.text, "Move.\nOrder\nIngest first.");
  assert.deepEqual(result.body.headings, [1]);
});
