/**
 * DG-364: a disposed explore session writes no address.
 *
 * "Edit this slide" leaves the reader for the story's authoring address, which unmounts the
 * reader and disposes its explore session. A scene the session was still entering finished
 * afterwards and wrote the reader's address (`#story/<id>/<scene>`) over the authoring one with
 * `history.replaceState`, which fires no `hashchange`: the page kept its authoring route while
 * the address said "reader", and Done's return to the scene found nothing to change.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${rootPath}${path}`);
const { createExploreSession } = await load(
  "src/story-player/explore/explore-session.ts",
);
const { pilotManifest } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const manifest = pilotManifest();

test("a scene that finishes entering after the session is disposed writes no address", async () => {
  // The scene's load waits until the test lets it finish, after the session is gone.
  let finishLoading;
  const loading = new Promise((resolve) => (finishLoading = resolve));
  const adapterFor = (scene) => ({
    capabilities: {
      beats: false,
      capture: false,
      native: false,
      frame: false,
      media: false,
    },
    load: () => loading,
    render(element) {
      element.textContent = scene.title;
    },
    focus() {},
    pause() {},
    dispose() {},
    staticFallback: () => null,
    accessibleDescription: () => scene.title,
  });
  const reader = `#story/${manifest.story}`;
  window.history.replaceState({}, "", reader);
  const session = createExploreSession({ manifest, hash: reader, adapterFor });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  const writes = [];
  const replaceState = window.history.replaceState;
  const pushState = window.history.pushState;
  try {
    const entering = session.enterScene("s-overview");
    // The reader leaves for the authoring address; the page disposes the session.
    const authoring = `#m/doc/${manifest.story}&edit-story`;
    window.history.replaceState({}, "", authoring);
    window.history.replaceState = (...args) => {
      writes.push(String(args[2]));
      return replaceState.apply(window.history, args);
    };
    window.history.pushState = (...args) => {
      writes.push(String(args[2]));
      return pushState.apply(window.history, args);
    };
    session.dispose();
    finishLoading();
    await entering.catch(() => undefined);
    await session.idle().catch(() => undefined);
    assert.deepEqual(writes, [], "the disposed session wrote an address");
    assert.equal(window.location.hash, authoring);
  } finally {
    window.history.replaceState = replaceState;
    window.history.pushState = pushState;
    stage.remove();
  }
});
