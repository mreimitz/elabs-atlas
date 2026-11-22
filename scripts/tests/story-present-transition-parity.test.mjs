/**
 * DG-367 milestone 6 (presenter and audience window show the same transition), proved end to
 * end for DG-364: a real presenter session and a real audience window (`createAudienceFollower`)
 * joined by one in-memory window channel. For every step the presenter takes (Continue, a
 * connection explored, Return, Back), the audience's stage plays the same resolved transition in
 * the same direction as the presenter's own stage, read from what each stage drew
 * (`data-transition`, `data-direction` on its host).
 *
 * The story gives the presenter's resolution something to decide: scenes and a connection carry
 * their own transitions, and Back mirrors the entry of the scene left (a record only the
 * presenter's stage holds). The audience never resolves on its own; it plays what the frame says.
 *
 * Run: node --test scripts/tests/story-present-transition-parity.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const SESSION = "11111111-1111-4111-8111-111111111111";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createPresenterSession, NO_CAPABILITIES } = await load(
  "tests/story-player/present-session-entry.ts",
);
const { createAudienceFollower } = await load(
  "src/story-player/present/audience-window.tsx",
);

const concept = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
/** The concept story with motion authored on scenes and on one connection. */
const manifest = {
  ...concept,
  scenes: concept.scenes.map((scene) =>
    scene.id === "s-overview"
      ? { ...scene, transition: "zoom" }
      : scene.id === "s-arch"
        ? { ...scene, transition: "slide" }
        : scene,
  ),
  connections: concept.connections.map((c) =>
    c.id === "cn-engine" ? { ...c, transition: "fade" } : c,
  ),
};

/** A page whose animations run until the next step (or a cancel) ends them. */
function page(hash = "") {
  const dom = new JSDOM("<!doctype html><body></body>", {
    url: `https://atlas.test/${hash}`,
  });
  dom.window.HTMLElement.prototype.animate = function () {
    let reject;
    const finished = new Promise((_, r) => {
      reject = r;
    });
    finished.catch(() => undefined);
    return {
      finished,
      cancel() {
        reject(new dom.window.DOMException("cancelled", "AbortError"));
      },
      addEventListener() {},
    };
  };
  return dom;
}

/** One window channel between the two windows: each message reaches every other port. */
function bus() {
  const ports = new Map();
  return (name) => {
    const list = ports.get(name) ?? [];
    ports.set(name, list);
    const port = {
      onmessage: null,
      postMessage(message) {
        const data = structuredClone(message);
        for (const other of list)
          if (other !== port) queueMicrotask(() => other.onmessage?.({ data }));
      },
      close() {
        list.splice(list.indexOf(port), 1);
      },
    };
    list.push(port);
    return port;
  };
}

const adapter = (scene) => ({
  capabilities: NO_CAPABILITIES,
  load: () => Promise.resolve(),
  render() {},
  focus() {},
  pause() {},
  dispose() {},
  staticFallback: () => null,
  accessibleDescription: () => scene.id,
});

const drawn = (host) => ({
  transition: host.dataset.transition ?? null,
  direction: host.dataset.direction ?? null,
});

const settle = () => new Promise((r) => setTimeout(r, 0));

test("every scene change plays the same transition and direction on the presenter and the audience window", async (t) => {
  const presenterPage = page(`#story/${manifest.story}&present`);
  const audiencePage = page();
  Object.assign(globalThis, {
    window: presenterPage.window,
    document: presenterPage.window.document,
    sessionStorage: presenterPage.window.sessionStorage,
    getComputedStyle: presenterPage.window.getComputedStyle.bind(
      presenterPage.window,
    ),
  });
  const open = bus();
  const channel = (id) => ({
    open,
    now: () => 0,
    setInterval: () => 0,
    clearInterval() {},
    id: () => id,
  });
  const session = createPresenterSession({
    manifest,
    sessionId: SESSION,
    document: presenterPage.window.document,
    hash: presenterPage.window.location.hash,
    persist: false,
    adapterFor: adapter,
    channel: channel("presenter"),
  });
  const follower = createAudienceFollower({
    storyId: manifest.story,
    sessionId: SESSION,
    manifest,
    document: audiencePage.window.document,
    adapterFor: adapter,
    channel: channel("audience"),
  });
  t.after(() => {
    follower.dispose();
    session.dispose();
    presenterPage.window.close();
    audiencePage.window.close();
  });

  await session.start();
  await settle();
  await follower.idle();
  assert.equal(follower.snapshot().scene, session.snapshot().state.node);

  const steps = [
    ["continue", () => session.continue()],
    ["explore cn-arch", () => session.explore("cn-arch")],
    ["return", () => session.return()],
    ["explore cn-engine", () => session.explore("cn-engine")],
    ["back", () => session.back()],
    ["continue", () => session.continue()],
    ["back", () => session.back()],
  ];
  const seen = [];
  for (const [name, run] of steps) {
    const before = session.snapshot().state.node;
    await run();
    const after = session.snapshot().state.node;
    assert.notEqual(after, before, `${name} changes scene`);
    const presenter = drawn(session.stage);
    await settle();
    await follower.idle();
    const audience = drawn(follower.stage);
    assert.equal(
      follower.snapshot().scene,
      after,
      `${name}: the audience follows`,
    );
    assert.deepEqual(
      audience,
      presenter,
      `${name} (${before} to ${after}): the audience plays what the presenter plays`,
    );
    seen.push(`${presenter.transition}:${presenter.direction}`);
  }
  // Not vacuous: the steps played more than one transition, forward and back.
  assert.ok(new Set(seen.map((s) => s.split(":")[0])).size > 1, seen.join(" "));
  assert.ok(
    seen.some((s) => s.endsWith(":forward")),
    seen.join(" "),
  );
  assert.ok(
    seen.some((s) => s.endsWith(":back")),
    seen.join(" "),
  );
  assert.ok(!seen.some((s) => s.startsWith("none:")), seen.join(" "));
});
