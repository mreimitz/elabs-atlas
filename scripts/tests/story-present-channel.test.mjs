/**
 * DG-291: the Present window channel (src/story-player/present/channel.ts) over Node's own
 * BroadcastChannel, with a manual clock: the message contract carries ids and state only (a
 * field with content is refused), a reopened audience gets the current frame by `hello`, stale
 * frames are dropped, the newer presenter tab wins and the older one is told, audience keys reach
 * the presenter once, `bye` and silence update both sides (RS-26 study 4 decision).
 *
 * Run: node --test scripts/tests/story-present-channel.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const SESSION = "11111111-1111-4111-8111-111111111111";
const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  parsePresentMessage,
  createPresenterLink,
  createAudienceLink,
  nativeFromCapture,
  captureFromNative,
  presentChannelName,
  SILENCE_MS,
  LOST_MS,
  HELLO_MS,
} = (
  await runnerImport(`${root}src/story-player/present/channel.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** A manual clock and interval list shared by every window of one test. */
function world() {
  let now = 1000;
  const timers = new Set();
  /** Windows whose timers do not fire: a hidden tab the browser throttles (DG-380). */
  const stalled = new Set();
  let n = 0;
  const env = (name) => ({
    now: () => now,
    setInterval: (run, ms) => {
      const t = { run, ms, name };
      timers.add(t);
      return t;
    },
    clearInterval: (t) => timers.delete(t),
    id: () => `${name}-${++n}`,
    // A unique channel per test, so parallel tests never hear each other.
    open: (channel) => {
      // Unref'd: a failing test must not keep the process alive on an open channel.
      const port = new BroadcastChannel(`${channel}:${testId}`);
      port.unref();
      return port;
    },
  });
  const testId = Math.random().toString(36).slice(2);
  return {
    env,
    raw: (storyId, sessionId = SESSION) =>
      new BroadcastChannel(
        `${presentChannelName(storyId, sessionId)}:${testId}`,
      ),
    advance(ms) {
      now += ms;
      for (const t of [...timers]) if (!stalled.has(t.name)) t.run();
    },
    stall: (name) => stalled.add(name),
    resume: (name) => stalled.delete(name),
    now: () => now,
    tick: () => new Promise((r) => setTimeout(r, 15)),
  };
}

const frame = (sceneId, beat = 0, extra = {}) => ({
  revisionId: "rev-1",
  sceneId,
  beat,
  blank: false,
  ...extra,
});

test("parse: the contract's shapes pass; a field carrying content is refused", () => {
  const state = {
    type: "state",
    storyId: "story-1",
    sessionId: SESSION,
    revisionId: "rev-1",
    sceneId: "in-plat/s-how",
    beat: 2,
    native: { camera: { x: 1, y: 2, zoom: 0.5 }, step: 2 },
    blank: false,
    presenter: "p-1",
    seq: 3,
  };
  assert.deepEqual(parsePresentMessage(state), state);
  assert.equal(
    parsePresentMessage({ ...state, notes: "Name their numbers." }),
    null,
  );
  assert.equal(
    parsePresentMessage({ ...state, title: "Business value" }),
    null,
  );
  assert.equal(
    parsePresentMessage({ ...state, sceneId: "Business value" }),
    null,
  );
  assert.equal(parsePresentMessage({ ...state, beat: -1 }), null);
  assert.equal(
    parsePresentMessage({
      ...state,
      native: { camera: { x: 1, y: 2, zoom: 1 }, url: "https://x" },
    }),
    null,
  );
  assert.equal(
    parsePresentMessage({
      ...state,
      native: { media: { position: 3, paused: "no" } },
    }),
    null,
  );
  assert.equal(
    parsePresentMessage({
      type: "key",
      storyId: "story-1",
      sessionId: SESSION,
      audience: "a-1",
      op: "map",
    }),
    null,
    "only Continue, Back, Return, Explore and Blank are forwarded",
  );
  assert.ok(
    parsePresentMessage({
      type: "key",
      storyId: "story-1",
      sessionId: SESSION,
      audience: "a-1",
      op: "blank",
    }),
  );
  assert.equal(
    parsePresentMessage({
      type: "other",
      storyId: "story-1",
      sessionId: SESSION,
    }),
    null,
  );
  assert.equal(parsePresentMessage("state"), null);
  assert.equal(
    presentChannelName("story-1", SESSION),
    `atlas.story.present:story-1:${SESSION}`,
  );
});

test("native state: canvas and video captures map to camera/step and media, and back", () => {
  const canvas = {
    kind: "canvas",
    scene: "s-arch",
    beat: 2,
    viewport: { x: 10, y: -4, zoom: 1.5 },
  };
  const native = nativeFromCapture(canvas);
  assert.deepEqual(native, { step: 2, camera: { x: 10, y: -4, zoom: 1.5 } });
  assert.deepEqual(captureFromNative("s-arch", native), canvas);
  assert.deepEqual(nativeFromCapture({ kind: "video", position: 12.5 }), {
    media: { position: 12.5, paused: true },
  });
  assert.deepEqual(
    captureFromNative("s-v", { media: { position: 12.5, paused: true } }),
    {
      kind: "video",
      position: 12.5,
    },
  );
  // An adapter's private capture (a slide's, a scroll offset) never crosses the channel.
  assert.equal(
    nativeFromCapture({ kind: "slide", beat: 1, html: "<p>x</p>" }),
    undefined,
  );
  assert.equal(nativeFromCapture(undefined), undefined);
});

test("the audience follows: frames carry ids and state only; reopen gets the current frame", async () => {
  const w = world();
  const presenter = createPresenterLink("story-1", SESSION, w.env("p"));
  const seen = [];
  const audience = createAudienceLink("story-1", SESSION, w.env("a"));
  audience.onState((m) => seen.push(m));
  await w.tick();
  presenter.publish(frame("s-open"));
  presenter.publish(frame("s-overview", 1, { native: { step: 1 } }));
  await w.tick();
  assert.deepEqual(
    seen.map((m) => [m.sceneId, m.beat]),
    [
      ["s-open", 0],
      ["s-overview", 1],
    ],
  );
  const allowed = new Set([
    "type",
    "storyId",
    "sessionId",
    "revisionId",
    "publicationId",
    "sceneId",
    "beat",
    "native",
    "blank",
    "presenter",
    "seq",
  ]);
  for (const m of seen) {
    for (const key of Object.keys(m))
      assert.ok(allowed.has(key), `${key} is in the contract`);
    assert.ok(!JSON.stringify(m).includes(" "), "no free text in a frame");
  }
  assert.equal(audience.connection(), "connected");
  audience.ready("s-overview", 1);
  await w.tick();
  assert.deepEqual(presenter.audience(), { open: true, sceneId: "s-overview" });

  // The audience window closes: `bye`, and the presenter says so at once.
  audience.close();
  await w.tick();
  assert.equal(presenter.audience().open, false);

  // Reopened: `hello` brings the current frame, without the presenter stepping.
  const again = [];
  const reopened = createAudienceLink("story-1", SESSION, w.env("a"));
  reopened.onState((m) => again.push(m));
  await w.tick();
  assert.deepEqual(
    again.map((m) => m.sceneId),
    ["s-overview"],
  );
  assert.equal(presenter.audience().open, true);
  reopened.close();
  presenter.close();
});

test("a stale frame is dropped; a key in the audience reaches the presenter once", async () => {
  const w = world();
  const presenter = createPresenterLink("story-1", SESSION, w.env("p"));
  const audience = createAudienceLink("story-1", SESSION, w.env("a"));
  const seen = [];
  audience.onState((m) => seen.push(m.seq));
  await w.tick();
  presenter.publish(frame("s-open"));
  await w.tick();
  // Replay an older frame of the same presenter by hand: it is not applied.
  const raw = w.raw("story-1");
  raw.postMessage({
    type: "state",
    storyId: "story-1",
    sessionId: SESSION,
    sceneId: "s-stale",
    beat: 0,
    blank: false,
    presenter: presenter.id,
    seq: 0,
  });
  await w.tick();
  raw.close();
  assert.deepEqual(seen, [1], "the stale frame (seq 0) was dropped");
  const keys = [];
  presenter.onKey((op) => keys.push(op));
  audience.key("continue");
  audience.key("blank");
  await w.tick();
  assert.deepEqual(keys, ["continue", "blank"]);
  const before = seen.length;
  presenter.publish(frame("s-overview"));
  await w.tick();
  assert.equal(seen.length, before + 1);
  assert.ok(
    seen.every((s, i) => i === 0 || s > seen[i - 1]),
    "sequence only grows",
  );
  audience.close();
  presenter.close();
});

test("one presentation reconnects: its newer owner replaces the older controller", async () => {
  const w = world();
  const first = createPresenterLink("story-1", SESSION, w.env("p"));
  const audience = createAudienceLink("story-1", SESSION, w.env("a"));
  const seen = [];
  audience.onState((m) => seen.push(m.sceneId));
  await w.tick();
  first.publish(frame("s-open"));
  await w.tick();
  w.advance(10);
  const second = createPresenterLink("story-1", SESSION, w.env("q"));
  let told = 0;
  first.onChange(() => told++);
  await w.tick();
  assert.equal(first.displaced(), true);
  assert.ok(told >= 1, "the displaced tab is told");
  assert.equal(second.displaced(), false);
  second.publish(frame("s-value"));
  first.publish(frame("s-demo"));
  await w.tick();
  assert.deepEqual(seen.slice(-1), ["s-value"]);
  assert.ok(!seen.includes("s-demo"), "the displaced tab steers nothing");
  audience.close();
  first.close();
  second.close();
});

test("silence: Reconnecting after 3 s without a presenter, No audience window after 1.5 s without an answer", async () => {
  const w = world();
  const presenter = createPresenterLink("story-1", SESSION, w.env("p"));
  const audience = createAudienceLink("story-1", SESSION, w.env("a"));
  await w.tick();
  presenter.publish(frame("s-open"));
  await w.tick();
  assert.equal(audience.connection(), "connected");
  assert.equal(presenter.audience().open, true);
  // The presenter tab goes away without a word (a crash): the audience keeps the scene, says Reconnecting.
  presenter.close();
  w.advance(LOST_MS + 1);
  assert.equal(audience.connection(), "reconnecting");
  // A new presenter tab (a reload) re-attaches it to the frame it publishes.
  const reloaded = createPresenterLink("story-1", SESSION, w.env("p"));
  const seen = [];
  audience.onState((m) => seen.push(m.sceneId));
  reloaded.publish(frame("s-open"));
  await w.tick();
  assert.equal(audience.connection(), "connected");
  assert.deepEqual(seen, ["s-open"]);
  // The audience goes silent (no pong): No audience window.
  audience.close();
  await w.tick();
  assert.equal(reloaded.audience().open, false);
  reloaded.close();
});

test("DG-380: a hidden presenter (its timer stopped for 90 s, its messages still answered) keeps the audience connected and open", async () => {
  const w = world();
  const p = createPresenterLink("hidden-story", SESSION, w.env("p"));
  const a = createAudienceLink("hidden-story", SESSION, w.env("a"));
  const raw = w.raw("hidden-story");
  const area = { x: 0, y: 0, width: 800, height: 450 };
  const states = [];
  const views = [];
  const connections = [];
  /** When the presenter last heard the audience: any audience message counts (its `lastHeard`). */
  const heardAt = [];
  raw.onmessage = (event) => {
    if (event.data?.audience === a.id) heardAt.push(w.now());
  };
  a.onState((m) => states.push(m.seq));
  a.onView((m) => views.push(m.viewSeq));
  a.onConnection((c) => connections.push(c));
  try {
    await w.tick();
    p.publish(frame("s-diagram"));
    await w.tick();
    p.view({ frame: area, card: null });
    await w.tick();
    assert.equal(a.connection(), "connected");
    assert.equal(p.audience().open, true);
    // The control window goes behind the fullscreen audience window: no more pings.
    w.stall("p");
    heardAt.length = 0;
    connections.length = 0;
    const start = w.now();
    while (w.now() - start < 90_000) {
      w.advance(HELLO_MS);
      await w.tick();
      assert.equal(
        a.connection(),
        "connected",
        `still connected ${w.now() - start} ms after the presenter's timer stopped`,
      );
    }
    assert.deepEqual(connections, [], "the label never appeared");
    assert.deepEqual(states, [1], "the repeated frame is not applied again");
    assert.equal(views.length, 1, "the repeated view is not applied again");
    // The presenter's own rule: "No audience window" after 1.5 s without a message.
    const gaps = heardAt.slice(1).map((at, i) => at - heardAt[i]);
    assert.ok(heardAt.length > 0, "the audience kept talking");
    assert.ok(
      Math.max(...gaps) <= SILENCE_MS,
      `the audience is heard at least every ${SILENCE_MS} ms (longest gap ${Math.max(...gaps)} ms)`,
    );
    // The control window comes back: its first timer turn still sees the audience.
    w.resume("p");
    w.advance(HELLO_MS);
    assert.equal(p.audience().open, true, "no 'No audience window' on return");
  } finally {
    raw.close();
    a.close();
    p.close();
  }
});

test("DG-380: a presenter that is gone shows Reconnecting within 3.5 s; its first answer clears it without applying the frame again", async () => {
  const w = world();
  const p = createPresenterLink("gone-story", SESSION, w.env("p"));
  const a = createAudienceLink("gone-story", SESSION, w.env("a"));
  const raw = w.raw("gone-story");
  const states = [];
  a.onState((m) => states.push(m));
  try {
    await w.tick();
    p.publish(frame("s-open"));
    await w.tick();
    assert.equal(a.connection(), "connected");
    const held = states.at(-1);
    // The presenter stops answering altogether (a frozen or closed tab).
    p.close();
    const start = w.now();
    let shownAfter = null;
    while (w.now() - start < 5_000 && shownAfter === null) {
      w.advance(HELLO_MS);
      await w.tick();
      const quiet = w.now() - start;
      if (a.connection() === "reconnecting") shownAfter = quiet;
      else if (quiet <= LOST_MS)
        assert.equal(
          a.connection(),
          "connected",
          `probing at ${quiet} ms, no label yet`,
        );
    }
    assert.ok(shownAfter !== null, "the label appears");
    assert.ok(
      shownAfter <= 3_500,
      `the label appears within 3.5 s (${shownAfter} ms)`,
    );
    assert.ok(shownAfter > LOST_MS, "not on the first silence: it asks first");
    // The tab answers again with the frame it holds: connected, and nothing applied twice.
    raw.postMessage(held);
    await w.tick();
    assert.equal(
      a.connection(),
      "connected",
      "a repeated frame counts as heard",
    );
    assert.equal(states.length, 1, "the repeat is not applied again");
    // Silent again, then only a ping: with a frame held, that is enough.
    for (let quiet = 0; quiet <= LOST_MS; quiet += HELLO_MS)
      w.advance(HELLO_MS);
    w.advance(HELLO_MS);
    assert.equal(a.connection(), "reconnecting");
    raw.postMessage({
      type: "ping",
      storyId: "gone-story",
      sessionId: SESSION,
      presenter: held.presenter,
    });
    await w.tick();
    assert.equal(
      a.connection(),
      "connected",
      "a ping restores it when a frame is held",
    );
    assert.equal(states.length, 1);
  } finally {
    raw.close();
    a.close();
  }
});

test("pointer packets are bounded, frame-specific, ordered, leased and never replayed", async () => {
  const w = world();
  const p = createPresenterLink("pointer-story", SESSION, w.env("presenter"));
  const a = createAudienceLink("pointer-story", SESSION, w.env("audience"));
  const raw = w.raw("pointer-story");
  const points = [];
  const states = [];
  a.onPointer((m) => points.push(m));
  a.onState((m) => states.push(m));
  const point = { x: 0.25, y: 0.75, color: "#00aa66" };
  try {
    p.publish(frame("s-open"));
    await w.tick();
    p.pointer(point);
    await w.tick();
    assert.deepEqual(points.at(-1).point, point);
    const packet = points.at(-1);
    assert.equal(
      states.length,
      1,
      "pointing does not publish navigation frames",
    );
    for (const invalid of [
      { ...packet, point: { ...point, x: -0.01 } },
      { ...packet, point: { ...point, y: NaN } },
      { ...packet, point: { ...point, color: "url(https://example.test)" } },
      { ...packet, point: { ...point, notes: "secret" } },
    ])
      assert.equal(parsePresentMessage(invalid), null);
    const before = points.length;
    for (const invalid of [
      { ...packet, pointerSeq: packet.pointerSeq - 1 },
      { ...packet, frameSeq: packet.frameSeq + 1, pointerSeq: 90 },
      { ...packet, sceneId: "other", pointerSeq: 91 },
      { ...packet, presenter: "other", pointerSeq: 92 },
    ])
      raw.postMessage(invalid);
    await w.tick();
    assert.equal(
      points.length,
      before,
      "stale/wrong owner/frame/scene packets are ignored",
    );
    const reopened = createAudienceLink(
      "pointer-story",
      SESSION,
      w.env("reopened"),
    );
    const replay = [];
    reopened.onPointer((m) => {
      if (m?.point) replay.push(m);
    });
    await w.tick();
    assert.deepEqual(replay, [], "hello only replays the frame");
    reopened.close();
    w.advance(950);
    assert.equal(
      points.at(-1),
      null,
      "a stalled gesture expires before connection loss",
    );
    p.pointer(point);
    await w.tick();
    assert.deepEqual(points.at(-1).point, point);
    p.pointer(null);
    await w.tick();
    assert.equal(points.at(-1).point, null);
    p.pointer(point);
    await w.tick();
    p.publish(frame("s-open", 1));
    await w.tick();
    assert.equal(points.at(-1), null, "build changes clear the gesture");
    raw.postMessage({ ...packet, pointerSeq: 100 });
    await w.tick();
    assert.equal(
      points.at(-1),
      null,
      "prior frame cannot resurrect its pointer",
    );
    p.pointer(point);
    await w.tick();
    p.end("ended");
    await w.tick();
    assert.equal(points.at(-1), null);
  } finally {
    p.close();
    a.close();
    raw.close();
  }
});

test("a diagram's live view (frame and open card) reaches the audience: ids and numbers only, current frame only, replayed after hello", async () => {
  const w = world();
  const p = createPresenterLink("view-story", SESSION, w.env("presenter"));
  const a = createAudienceLink("view-story", SESSION, w.env("audience"));
  const raw = w.raw("view-story");
  const views = [];
  a.onView((m) => views.push(m));
  const area = { x: -40, y: 12.5, width: 900, height: 506.25 };
  try {
    p.view({ frame: area, card: "api" });
    await w.tick();
    assert.deepEqual(views, [], "no view before a frame");
    p.publish(frame("s-diagram"));
    await w.tick();
    p.view({ frame: area, card: "api" });
    await w.tick();
    assert.equal(views.length, 1);
    const packet = views[0];
    assert.deepEqual(packet.frame, area);
    assert.equal(packet.card, "api");
    assert.equal(packet.sceneId, "s-diagram");
    for (const invalid of [
      { ...packet, frame: { ...area, width: 0 } },
      { ...packet, frame: { ...area, x: Infinity } },
      { ...packet, frame: { ...area, label: "Payments" } },
      { ...packet, card: "has space" },
      { ...packet, title: "Payments" },
    ])
      assert.equal(parsePresentMessage(invalid), null);
    for (const stale of [
      { ...packet, viewSeq: packet.viewSeq },
      { ...packet, frameSeq: packet.frameSeq + 1, viewSeq: 90 },
      { ...packet, sceneId: "other", viewSeq: 91 },
      { ...packet, presenter: "other", viewSeq: 92 },
    ])
      raw.postMessage(stale);
    await w.tick();
    assert.equal(views.length, 1, "stale or foreign views are ignored");
    p.view({ frame: null, card: "not an id!" });
    await w.tick();
    assert.equal(
      views.at(-1).card,
      null,
      "a card outside the id shape is not sent",
    );
    p.view({ frame: area, card: null });
    await w.tick();
    const reopened = createAudienceLink(
      "view-story",
      SESSION,
      w.env("reopened"),
    );
    const replay = [];
    reopened.onView((m) => replay.push(m));
    await w.tick();
    await w.tick();
    assert.equal(
      replay.length,
      1,
      "hello replays the latest view after the frame",
    );
    assert.deepEqual(replay[0].frame, area);
    reopened.close();
    p.publish(frame("s-diagram", 1));
    await w.tick();
    const heard = views.length;
    raw.postMessage({ ...packet, viewSeq: 200 });
    await w.tick();
    assert.equal(
      views.length,
      heard,
      "a view of the previous frame is dropped",
    );
    p.view({ frame: area, card: "api" });
    await w.tick();
    assert.equal(views.at(-1).frameSeq, packet.frameSeq + 1);
  } finally {
    p.close();
    a.close();
    raw.close();
  }
});

test("a demo's Start reaches the audience as one boolean, never the address (DG-291 milestone 3)", async () => {
  const w = world();
  const p = createPresenterLink("demo-story", SESSION, w.env("presenter"));
  const a = createAudienceLink("demo-story", SESSION, w.env("audience"));
  const views = [];
  a.onView((m) => views.push(m));
  try {
    p.publish(frame("s-demo"));
    await w.tick();
    p.view({ frame: null, card: null, started: false });
    await w.tick();
    p.view({ frame: null, card: null, started: true });
    await w.tick();
    assert.deepEqual(
      views.map((m) => m.started),
      [false, true],
    );
    const packet = views.at(-1);
    assert.equal(packet.sceneId, "s-demo");
    assert.equal(packet.frame, null);
    assert.equal(packet.card, null);
    assert.equal(
      parsePresentMessage({ ...packet, viewSeq: packet.viewSeq + 1 })?.started,
      true,
    );
    for (const invalid of [
      { ...packet, started: "yes" },
      { ...packet, started: 1 },
      { ...packet, started: null },
      { ...packet, url: "https://demo.example.test/" },
    ])
      assert.equal(parsePresentMessage(invalid), null);
    p.view({ frame: null, card: null });
    await w.tick();
    assert.equal(
      "started" in views.at(-1),
      false,
      "a scene that is not a demo sends no started key",
    );
  } finally {
    p.close();
    a.close();
  }
});

test("independent presentations of one story isolate frames, controls, pointer and End", async () => {
  const w = world();
  const second = "22222222-2222-4222-8222-222222222222";
  const p1 = createPresenterLink("story-1", SESSION, w.env("p1"));
  const a1 = createAudienceLink("story-1", SESSION, w.env("a1"));
  const p2 = createPresenterLink("story-1", second, w.env("p2"));
  const a2 = createAudienceLink("story-1", second, w.env("a2"));
  const seen1 = [],
    seen2 = [],
    keys1 = [],
    keys2 = [],
    media1 = [],
    media2 = [],
    end1 = [],
    end2 = [],
    points1 = [],
    points2 = [];
  const raw = w.raw("story-1");
  a1.onState((m) => seen1.push(m));
  a2.onState((m) => seen2.push(m));
  a1.onEnd((m) => end1.push(m));
  a2.onEnd((m) => end2.push(m));
  a1.onPointer((m) => points1.push(m));
  a2.onPointer((m) => points2.push(m));
  p1.onKey((op) => keys1.push(op));
  p2.onKey((op) => keys2.push(op));
  p1.onMedia((m) => media1.push(m));
  p2.onMedia((m) => media2.push(m));
  try {
    p1.publish(
      frame("s-open", 1, { native: { camera: { x: 10, y: 20, zoom: 2 } } }),
    );
    p2.publish(
      frame("s-value", 2, {
        native: { media: { position: 15, paused: false } },
      }),
    );
    await w.tick();
    assert.equal(
      p1.displaced(),
      false,
      "another presentation must not take control",
    );
    assert.equal(p2.displaced(), false);
    assert.equal(seen1.at(-1).sceneId, "s-open");
    assert.equal(seen2.at(-1).sceneId, "s-value");
    assert.equal(seen1.at(-1).beat, 1);
    assert.equal(seen2.at(-1).beat, 2);
    assert.deepEqual(seen1.at(-1).native.camera, { x: 10, y: 20, zoom: 2 });
    a1.key("back");
    a2.media("s-value", 18, true);
    p1.pointer({ x: 0.3, y: 0.5, color: "#009845" });
    await w.tick();
    assert.deepEqual(keys1, ["back"]);
    assert.deepEqual(keys2, []);
    assert.deepEqual(media1, []);
    assert.deepEqual(media2, [
      { sceneId: "s-value", position: 18, paused: true },
    ]);
    assert.equal(points1.at(-1).point.x, 0.3);
    assert.equal(points2.some(Boolean), false);
    const before1 = seen1.length;
    p2.publish(frame("s-value", 2, { blank: true }));
    await w.tick();
    assert.equal(seen2.at(-1).blank, true);
    assert.equal(seen1.length, before1);
    // Even a misrouted frame delivered onto this port must fail its session admission check.
    raw.postMessage({ ...seen2.at(-1), sceneId: "wrong-session", seq: 999 });
    await w.tick();
    assert.equal(seen1.length, before1);
    p1.end("ended");
    await w.tick();
    assert.equal(end1.length, 1);
    assert.equal(end2.length, 0);
    assert.equal(a2.connection(), "connected");
  } finally {
    raw.close();
    a1.close();
    a2.close();
    p1.close();
    p2.close();
  }
});

test("a presentation message without a valid instance is rejected", () => {
  const message = {
    type: "claim",
    storyId: "story-1",
    presenter: "p",
    at: 1,
    sessionId: SESSION,
  };
  for (const sessionId of [
    undefined,
    "",
    "story-1",
    "../other",
    SESSION + "&session=x",
  ])
    assert.equal(parsePresentMessage({ ...message, sessionId }), null);
  assert.throws(
    () => createAudienceLink("story-1", ""),
    /Invalid presentation session/,
  );
});
