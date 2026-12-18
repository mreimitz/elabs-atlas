import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
const SESSION = "11111111-1111-4111-8111-111111111111";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { createAudienceFollower } = (
  await runnerImport(`${root}src/story-player/present/audience-window.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { NO_CAPABILITIES } = (
  await runnerImport(`${root}src/story-player/adapter.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const manifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("access refresh preserves a valid frame after unrelated revocation and invalidates a revoked current scene", async (t) => {
  for (const revoked of ["s-overview", "s-open"]) {
    const dom = new JSDOM("<!doctype html><body></body>");
    let resolveRefetch;
    const pending = new Promise((resolve) => {
      resolveRefetch = resolve;
    });
    const port = { onmessage: null, postMessage() {}, close() {} };
    const adapter = () => ({
      capabilities: NO_CAPABILITIES,
      async load() {},
      render() {},
      focus() {},
      pause() {},
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => "scene",
    });
    const follower = createAudienceFollower({
      storyId: manifest.story,
      sessionId: SESSION,
      manifest,
      document: dom.window.document,
      adapterFor: adapter,
      placeholderFor: adapter,
      refetch: () => pending,
      channel: {
        open: () => port,
        setInterval: () => 0,
        clearInterval() {},
        id: () => "audience",
      },
    });
    t.after(() => {
      follower.dispose();
      dom.window.close();
    });
    const points = [];
    follower.onPointer((point) => points.push(point));
    const frame = {
      type: "state",
      storyId: manifest.story,
      sessionId: SESSION,
      presenter: "presenter",
      sceneId: "s-open",
      seq: 1,
      beat: 0,
      blank: false,
    };
    const point = { x: 0.25, y: 0.5, color: "#009845" };
    const pointer = {
      type: "pointer",
      storyId: manifest.story,
      sessionId: SESSION,
      presenter: "presenter",
      sceneId: "s-open",
      frameSeq: 1,
      pointerSeq: 1,
      point,
    };
    port.onmessage({ data: frame });
    await follower.idle();
    port.onmessage({ data: pointer });
    assert.deepEqual(points.at(-1), point);
    resolveRefetch({
      ...manifest,
      scenes: manifest.scenes.map((scene) =>
        scene.id === revoked
          ? { id: scene.id, status: "restricted", fallback: "unavailable" }
          : scene,
      ),
    });
    await tick();
    port.onmessage({ data: { ...pointer, pointerSeq: 2 } });
    assert.deepEqual(
      points.at(-1),
      revoked === "s-open" ? null : point,
      `revoked ${revoked}`,
    );
  }
});

test("the audience hands a demo's started to its scene, and only that (DG-291 milestone 3)", async (t) => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const port = { onmessage: null, postMessage() {}, close() {} };
  const applied = [];
  const adapter = () => ({
    capabilities: NO_CAPABILITIES,
    async load() {},
    render() {},
    focus() {},
    pause() {},
    dispose() {},
    staticFallback: () => null,
    accessibleDescription: () => "scene",
    live: {
      read: () => null,
      apply: (view) => applied.push(view),
      subscribe: () => () => {},
    },
  });
  const follower = createAudienceFollower({
    storyId: manifest.story,
    sessionId: SESSION,
    manifest,
    document: dom.window.document,
    adapterFor: adapter,
    placeholderFor: adapter,
    refetch: async () => manifest,
    channel: {
      open: () => port,
      setInterval: () => 0,
      clearInterval() {},
      id: () => "audience",
    },
  });
  t.after(() => {
    follower.dispose();
    dom.window.close();
  });
  const head = {
    storyId: manifest.story,
    sessionId: SESSION,
    presenter: "presenter",
    sceneId: "s-open",
  };
  port.onmessage({
    data: { ...head, type: "state", seq: 1, beat: 0, blank: false },
  });
  await follower.idle();
  const view = { ...head, type: "view", frameSeq: 1, frame: null, card: null };
  port.onmessage({ data: { ...view, viewSeq: 1, started: true } });
  await follower.idle();
  port.onmessage({ data: { ...view, viewSeq: 2 } });
  await follower.idle();
  assert.deepEqual(applied, [
    { frame: null, card: null, started: true },
    { frame: null, card: null },
  ]);
});
