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
const { parsePresentMessage, createPresenterLink } = (
  await runnerImport(`${root}src/story-player/present/channel.ts`, {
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
const pointer = {
  origin: "default",
  template: {
    name: "corporate",
    version: "1.0.0",
    publicationId: "pub-pinned",
    pinned: true,
  },
};
const tick = () => new Promise((r) => setTimeout(r, 0));
function setup(
  t,
  { hold, readWaitingScreen, refetch, sessionId = SESSION, open } = {},
) {
  const dom = new JSDOM("<!doctype html><body></body>");
  const port = { onmessage: null, postMessage() {}, close() {} };
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const calls = [];
  const follower = createAudienceFollower({
    storyId: manifest.story,
    sessionId,
    manifest: {
      ...manifest,
      waitingScreen: {
        ...pointer,
        template: { ...pointer.template, publicationId: "pub-new" },
      },
    },
    document: dom.window.document,
    adapterFor: (scene) => ({
      capabilities: {
        beats: false,
        capture: false,
        native: false,
        frame: false,
        media: true,
      },
      load: () => (scene.id === hold ? gate : Promise.resolve()),
      render() {
        calls.push(["render", scene.id]);
      },
      focus() {},
      pause() {
        calls.push(["pause", scene.id]);
      },
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => scene.id,
    }),
    readWaitingScreen,
    refetch,
    channel: {
      open: open ?? (() => port),
      setInterval: () => 0,
      clearInterval() {},
      id: () => "audience",
    },
  });
  t.after(() => {
    follower.dispose();
    dom.window.close();
  });
  let seq = 0;
  return {
    follower,
    release,
    calls,
    send: (sceneId, blank) =>
      port.onmessage({
        data: {
          type: "state",
          storyId: manifest.story,
          sessionId,
          presenter: "p",
          sceneId,
          beat: 0,
          blank,
          seq: ++seq,
          revisionId: "root-pinned",
          waitingScreen: pointer,
        },
      }),
  };
}
test("audience hides synchronously and never uncovers a privately loading scene", async (t) => {
  const { follower, send, release, calls } = setup(t, { hold: "s-evidence" });
  send("s-open", false);
  await follower.idle();
  send("s-open", true);
  assert.equal(
    follower.stage.hidden,
    true,
    "stage is covered before the queued update",
  );
  await follower.idle();
  send("s-evidence", true);
  await tick();
  assert.equal(follower.snapshot().blank, true);
  assert.equal(follower.stage.hidden, true);
  release();
  await follower.idle();
  assert.equal(follower.snapshot().blank, true);
  assert.equal(follower.stage.hidden, true);
  assert.deepEqual(calls.at(-1), ["pause", "s-evidence"]);
  send("s-evidence", false);
  await follower.idle();
  assert.equal(follower.stage.hidden, false);
  assert.equal(follower.snapshot().blank, false);
});
test("a stale queued unblank cannot reveal a scene after a newer waiting frame", async (t) => {
  const { follower, send, release } = setup(t, { hold: "s-evidence" });
  send("s-open", true);
  await follower.idle();
  send("s-evidence", false);
  await tick();
  send("s-evidence", true);
  release();
  await follower.idle();
  assert.equal(follower.snapshot().blank, true);
  assert.equal(follower.stage.hidden, true);
});
test("waiting reads the presenter's exact publication and root revision with the audience loader", async (t) => {
  const reads = [];
  const { follower, send } = setup(t, {
    readWaitingScreen: async (value) => {
      reads.push(value);
      return null;
    },
  });
  send("s-open", true);
  await follower.idle();
  await follower.readWaitingScreen();
  assert.deepEqual(reads[0].waitingScreen, pointer);
  assert.equal(reads[0].revisionId, "root-pinned");
  assert.ok(reads[0].scenes.every((s) => s.notes === undefined));
});
test("access refresh invalidates the waiting view even without scene revocation", async (t) => {
  let finish;
  const pending = new Promise((r) => {
    finish = r;
  });
  const { follower, send } = setup(t, { refetch: () => pending });
  send("s-open", true);
  await follower.idle();
  const before = follower.snapshot().waitingRevision;
  finish(manifest);
  await tick();
  assert.ok(follower.snapshot().waitingRevision > before);
});
test("channel waiting pointer accepts only bounded identifiers and no source content", () => {
  const frame = {
    type: "state",
    storyId: "s",
    sessionId: SESSION,
    presenter: "p",
    sceneId: "scene",
    beat: 0,
    blank: true,
    seq: 1,
    waitingScreen: pointer,
  };
  assert.ok(parsePresentMessage(frame));
  for (const waitingScreen of [
    { ...pointer, source: "secret" },
    { ...pointer, template: { ...pointer.template, notes: "secret" } },
    {
      ...pointer,
      template: { ...pointer.template, publicationId: "has spaces" },
    },
  ])
    assert.equal(parsePresentMessage({ ...frame, waitingScreen }), null);
});

test("two presentations keep waiting publications and private navigation in their own audience", async (t) => {
  const ports = new Map();
  const open = (name) => {
    const peers = ports.get(name) ?? new Set();
    ports.set(name, peers);
    const port = {
      onmessage: null,
      postMessage(data) {
        for (const peer of peers)
          if (peer !== port) peer.onmessage?.({ data: structuredClone(data) });
      },
      close() {
        peers.delete(port);
      },
    };
    peers.add(port);
    return port;
  };
  const second = "22222222-2222-4222-8222-222222222222";
  const reads = [[], []];
  const audience = [SESSION, second].map(
    (sessionId, index) =>
      setup(t, {
        sessionId,
        open,
        readWaitingScreen: async (value) => {
          reads[index].push(value);
          return null;
        },
      }).follower,
  );
  const presenters = [SESSION, second].map((sessionId, index) =>
    createPresenterLink(manifest.story, sessionId, {
      open,
      id: () => `p${index}`,
      now: () => 0,
      setInterval: () => 0,
      clearInterval() {},
    }),
  );
  t.after(() => presenters.forEach((p) => p.close()));
  const frames = ["first", "second"].map((name) => ({
    sceneId: "s-open",
    beat: 0,
    blank: false,
    revisionId: `root-${name}`,
    waitingScreen: {
      ...pointer,
      template: { ...pointer.template, publicationId: `pub-${name}` },
    },
  }));
  const idle = () => Promise.all(audience.map((a) => a.idle()));
  presenters.forEach((p, index) => p.publish(frames[index]));
  await idle();
  presenters[0].publish({ ...frames[0], blank: true });
  await idle();
  assert.equal(audience[0].snapshot().blank, true);
  assert.equal(
    audience[1].snapshot().blank,
    false,
    "one presenter's waiting screen must not cover the other audience",
  );
  presenters[0].publish({ ...frames[0], sceneId: "s-evidence", blank: true });
  presenters[1].publish({ ...frames[1], sceneId: "s-value", blank: true });
  await idle();
  await Promise.all(audience.map((a) => a.readWaitingScreen()));
  assert.deepEqual(
    reads.map((r) => r.at(-1).waitingScreen.template.publicationId),
    ["pub-first", "pub-second"],
  );
  assert.deepEqual(
    reads.map((r) => r.at(-1).revisionId),
    ["root-first", "root-second"],
  );
  assert.deepEqual(
    audience.map((a) => a.snapshot().scene),
    ["s-evidence", "s-value"],
  );
  assert.ok(audience.every((a) => a.stage.hidden));
  presenters[0].publish({ ...frames[0], sceneId: "s-evidence", blank: false });
  await idle();
  assert.equal(audience[0].stage.hidden, false);
  assert.equal(audience[1].stage.hidden, true);
  presenters[0].end("ended");
  await idle();
  assert.equal(audience[0].snapshot().ended, true);
  assert.equal(audience[1].snapshot().ended, false);
  assert.equal(audience[1].snapshot().blank, true);
});
