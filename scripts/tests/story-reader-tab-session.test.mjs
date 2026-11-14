import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const entry = "/@story-reader-tab-session";
const { module: ui } = await runnerImport(entry, {
  root,
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "story-reader-tab-session-fixture",
      resolveId(id) {
        if (id === entry) return "\0" + entry;
      },
      load(id) {
        if (id !== "\0" + entry) return;
        return `
          export * from "${root}src/shell/story-reader-session.ts";
          export * from "${root}src/shell/mode-store.ts";
          export * from "${root}src/routes/use-hash.ts";
          export * from "${root}src/state/managed-path.ts";
          export * from "${root}src/managed/account-storage.ts";
          export { pilotManifest } from "${root}tests/story-player/explore-harness/pilot.ts";
          export { NO_CAPABILITIES } from "${root}src/story-player/adapter.ts";
        `;
      },
    },
  ],
});
const storyId = "11111111-1111-4111-8111-111111111111";
const revisionId = "22222222-2222-4222-8222-222222222222";
const path = ui.managedPath(storyId);
const opening = `#story/${storyId}&view=revision-live&revision=${revisionId}`;
ui.setManagedRoutes(true);

function reader() {
  window.history.replaceState(null, "", opening);
  ui.modeStore.set({
    openPaths: [ui.HOME_TAB, path],
    homeHash: "#home",
    modes: { [path]: "view" },
    tabPlaces: {},
  });
  ui.modeActions.rememberTabPlace(ui.parseRoute(opening));
  const observed = [];
  const session = ui.createStoryReaderSession({
    manifest: { ...ui.pilotManifest(), story: storyId },
    hash: opening,
    onLocationChange: (hash) => observed.push(hash),
    adapterFor: (scene) => ({
      capabilities: ui.NO_CAPABILITIES,
      async load() {},
      render(element) {
        element.textContent = scene.title;
      },
      focus() {},
      pause() {},
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => scene.title,
    }),
  });
  return { session, observed };
}

test("real reader scene navigation retains the replaced location for tab return", async () => {
  const { session, observed } = reader();
  const hashEvents = [];
  const onHashChange = (event) => hashEvents.push(event);
  window.addEventListener("hashchange", onHashChange);
  try {
    await session.enterScene("s-arch", "rt-tech");
    const selected = window.location.hash;
    assert.match(selected, /\/s-arch/);
    assert.match(selected, /view=revision-live/);
    assert.match(selected, new RegExp(`revision=${revisionId}`));
    assert.equal(
      hashEvents.length,
      0,
      "reader navigation must not remount the route",
    );
    assert.equal(session.snapshot().state.node, "s-arch");
    ui.modeActions.selectTab(ui.HOME_TAB);
    assert.equal(window.location.hash, "#home");
    ui.modeActions.selectTab(path);
    assert.equal(window.location.hash, selected);
    assert.deepEqual(observed, [selected]);
  } finally {
    window.removeEventListener("hashchange", onHashChange);
    session.dispose();
  }
});

test("returning to Storyline replaces the tab's previous scene location", async () => {
  const { session, observed } = reader();
  try {
    await session.enterScene("s-arch", "rt-tech");
    session.openOpening();
    await session.idle();
    assert.equal(window.location.hash, opening);
    ui.modeActions.selectTab(ui.HOME_TAB);
    ui.modeActions.selectTab(path);
    assert.equal(window.location.hash, opening);
    assert.equal(session.snapshot().view, "opening");
    assert.equal(observed.at(-1), opening);
  } finally {
    session.dispose();
  }
});

test("a Storyline route choice survives an active-tab switch but clears on close and account change", () => {
  ui.setStorageAccount({ tenantId: "tenant", id: "reader" });
  const first = reader().session;
  first.selectRoute("rt-tech");
  first.dispose();
  ui.modeActions.selectTab(ui.HOME_TAB);
  ui.modeActions.selectTab(path);
  const create = () =>
    ui.createStoryReaderSession({
      manifest: { ...ui.pilotManifest(), story: storyId },
      hash: opening,
      adapterFor() {
        throw new Error("choosing a route must not load scenes");
      },
    });
  const restored = create();
  assert.equal(restored.snapshot().selectedRoute, "rt-tech");
  restored.dispose();
  ui.modeActions.closeTab(path);
  ui.modeActions.addTab(path);
  ui.modeActions.rememberTabPlace(ui.parseRoute(opening));
  const reopened = create();
  assert.equal(reopened.snapshot().selectedRoute, "rt-main");
  reopened.selectRoute("rt-tech");
  reopened.dispose();
  ui.setStorageAccount(null);
  const signedOut = create();
  assert.equal(signedOut.snapshot().selectedRoute, "rt-main");
  signedOut.dispose();
});

test("a fresh ordinary open clears the remembered Storyline route choice", () => {
  const first = reader().session;
  first.selectRoute("rt-tech");
  first.dispose();
  ui.openDoc(path);
  // App route handling remembers this ordinary asset entry before its Storyline redirect.
  ui.modeActions.rememberTabPlace(ui.parseRoute(window.location.hash));
  ui.modeActions.rememberTabPlace(ui.parseRoute(opening));
  const fresh = ui.createStoryReaderSession({
    manifest: { ...ui.pilotManifest(), story: storyId },
    hash: opening,
    adapterFor() {
      throw new Error("opening Storyline must not load scenes");
    },
  });
  assert.equal(fresh.snapshot().selectedRoute, "rt-main");
  fresh.dispose();
});
