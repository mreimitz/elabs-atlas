import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const dom = new JSDOM(
  '<button id="launch">Present</button><div data-slot="explore-opening"></div>',
  { url: "http://localhost/" },
);
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  CSS: { escape: (s) => s },
});
const server = await ssrTestServer(
  fileURLToPath(new URL("../../", import.meta.url)),
  {
    plugins: [
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default '';" : null),
      },
    ],
  },
);
const launch = await server.ssrLoadModule(
  "/src/story-player/page/story-launch.ts",
);
const { presentStory } = await server.ssrLoadModule(
  "/src/interaction/presentation-mode.ts",
);
const { createPresenterSession } = await server.ssrLoadModule(
  "/src/story-player/present/presenter-session.ts",
);
const { createNavigator } = await server.ssrLoadModule(
  "/src/story-player/navigation.ts",
);
after(async () => {
  await server.close();
  dom.window.close();
});
const id = "11111111-1111-4111-8111-111111111111";
const base = {
  story: id,
  title: "A story",
  revisionId: "r1",
  resolvedAt: "2026-11-13T00:00:00Z",
  scenes: ["s-a", "s-b"].map((id) => ({
    id,
    status: "ok",
    title: id,
    type: "slide",
    documentId: "source",
    revisionId: "source-r1",
    capabilities: ["show"],
  })),
  sections: [],
  connections: [],
  diagnostics: [],
  routes: [
    { id: "main", title: "Main", default: true, stops: ["s-a", "s-b"] },
    { id: "short", title: "Short", default: false, stops: ["s-b"] },
  ],
};
const response =
  (manifest = base) =>
  async () =>
    new Response(JSON.stringify(manifest), { status: 200 });
const reset = (hash) => {
  window.history.replaceState(null, "", hash);
  document.getElementById("launch").focus();
};

test("Present waits for editor save preparation and uses the saved draft revision", async () => {
  reset(`#m/doc/${id}&edit-story`);
  let finish;
  const saved = new Promise((resolve) => {
    finish = resolve;
  });
  let reads = 0;
  const unregister = launch.registerStoryPreparation(id, async () => {
    await saved;
    return { view: "revision-live", revisionId: "r1" };
  });
  const started = launch.launchStory(id, {
    fetch: async (url) => {
      reads++;
      assert.match(url, /view=revision-live/);
      return response()();
    },
  });
  await Promise.resolve();
  assert.equal(reads, 0);
  assert.equal(window.location.hash, `#m/doc/${id}&edit-story`);
  finish();
  await started;
  assert.match(
    window.location.hash,
    /&present&launch=\d+&view=revision-live&revision=r1&session=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.equal(launch.storyLaunchManifest(id).revisionId, "r1");
  launch.returnFromStory(id);
  assert.equal(window.location.hash, `#m/doc/${id}&edit-story`);
  unregister();
});

test("Save refusal leaves authoring in place and never reads an older publication", async () => {
  reset(`#m/doc/${id}&edit-story`);
  let reads = 0;
  const unregister = launch.registerStoryPreparation(id, () => {
    throw new Error("Save conflict: keep your changes");
  });
  await assert.rejects(
    launch.launchStory(id, {
      fetch: async () => {
        reads++;
        return response()();
      },
    }),
    /Save conflict/,
  );
  assert.equal(reads, 0);
  assert.equal(window.location.hash, `#m/doc/${id}&edit-story`);
  unregister();
});

test("Root or referenced revision changes block presentation instead of substituting content", async () => {
  reset(`#story/${id}&view=publication-live`);
  for (const changed of [
    { ...base, revisionId: "r2" },
    {
      ...base,
      scenes: base.scenes.map((s) => ({ ...s, revisionId: "source-r2" })),
    },
  ]) {
    await assert.rejects(
      launch.launchStory(id, {
        preparation: { view: "publication-live", revisionId: "r1" },
        expected: base,
        fetch: response(changed),
      }),
      /changed since you opened/,
    );
    assert.equal(window.location.hash, `#story/${id}&view=publication-live`);
  }
});

test("Storyline selection launches the selected route and restores route, scroll and a stable focus selector", async () => {
  reset(`#story/${id}&view=revision-live`);
  document.querySelector('[data-slot="explore-opening"]').scrollTop = 270;
  await launch.launchStory(id, {
    preparation: { view: "revision-live", revisionId: "r1" },
    expected: base,
    selectedRoute: "short",
    fetch: response(),
  });
  const state = launch.storyLaunchState(id);
  assert.equal(state.route, "short");
  assert.equal(state.node, "s-b");
  launch.returnFromStory(id);
  assert.equal(window.location.hash, `#story/${id}&view=revision-live`);
  const returned = launch.restoreStoryReturn(id);
  assert.deepEqual(returned, {
    routeId: "short",
    focusSelector: "#launch",
    scrollTop: 270,
    scrollPositions: [],
  });
});

test("Scene launch clones navigation context and returns to its exact reader address", async () => {
  reset(`#story/${id}/s-b&view=revision-live`);
  const state = createNavigator(base).start("short");
  await launch.launchStory(id, {
    preparation: { view: "revision-live", revisionId: "r1" },
    expected: base,
    state,
    fetch: response(),
  });
  assert.notEqual(launch.storyLaunchState(id), state);
  assert.equal(launch.storyLaunchState(id).route, "short");
  launch.returnFromStory(id);
  assert.equal(window.location.hash, `#story/${id}/s-b&view=revision-live`);
});

test("Direct presentation exit has a storyline fallback and preserves its explicit version view", () => {
  const direct = "22222222-2222-4222-8222-222222222222";
  reset(`#story/${direct}/s-b&present&view=revision-live&revision=r1`);
  launch.returnFromStory(direct);
  assert.equal(window.location.hash, `#story/${direct}&view=revision-live`);
});

test("The real toolbar entry respects pending save and returns to the editor after presentation", async () => {
  reset(`#m/doc/${id}&edit-story`);
  let finish;
  const saved = new Promise((resolve) => {
    finish = resolve;
  });
  const unregister = launch.registerStoryPreparation(id, async () => {
    await saved;
    return { view: "revision-live", revisionId: "r1", routeId: "short" };
  });
  globalThis.fetch = response();
  const opened = presentStory(id);
  assert.equal(window.location.hash, `#m/doc/${id}&edit-story`);
  finish();
  await opened;
  assert.match(
    window.location.hash,
    /s-b&present&launch=\d+&view=revision-live/,
  );
  launch.returnFromStory(id);
  assert.equal(window.location.hash, `#m/doc/${id}&edit-story`);
  unregister();
});

test("The presenter consumes the handed alternate-route state rather than inferring the default route", async () => {
  const state = createNavigator(base).start("short");
  const session = createPresenterSession({
    manifest: base,
    initialState: state,
    hash: `#story/${id}/s-b&present&view=revision-live`,
    rehearse: true,
    persist: false,
    document,
    adapterFor: () => ({
      capabilities: { beats: false },
      mount() {},
      unmount() {},
      show() {},
      hide() {},
      capture() {
        return null;
      },
      restore() {},
      accessibleDescription() {
        return "Scene";
      },
    }),
  });
  assert.equal(session.snapshot().state.route, "short");
  assert.equal(session.snapshot().state.routeIndex, 0);
  session.dispose();
});

test("A changed slide embed blocks Present; unchanged references retain the authorized prepared snapshot", async () => {
  const { createHostedSceneSources } = await server.ssrLoadModule(
    "/src/story-player/page/scene-sources.ts",
  );
  let revision = "diagram-1";
  let reads = 0;
  const source = createHostedSceneSources({
    view: "revision-live",
    drawEmbeds: async () => ({ embed: () => null, release() {} }),
    client: {
      documentReferences: async () => {
        reads++;
        return {
          documentId: "source",
          revisionId: "source-r1",
          embeds: [
            {
              status: "ok",
              directive: "diagram",
              target: { documentId: "diagram", revisionId: revision },
              embeds: [],
            },
          ],
          images: [],
        };
      },
    },
  });
  await source.prepare(base);
  reset(`#story/${id}/s-a&view=revision-live`);
  revision = "diagram-2";
  await assert.rejects(
    launch.launchStory(id, {
      preparation: {
        view: "revision-live",
        revisionId: "r1",
        prepareSources: source.prepareForPresentation,
      },
      expected: base,
      fetch: response(),
    }),
    /referenced part changed/,
  );
  assert.equal(window.location.hash, `#story/${id}/s-a&view=revision-live`);
  revision = "diagram-1";
  await launch.launchStory(id, {
    preparation: {
      view: "revision-live",
      revisionId: "r1",
      prepareSources: source.prepareForPresentation,
    },
    expected: base,
    fetch: response(),
  });
  const prepared = launch.storyLaunchSources(id);
  assert.ok(prepared);
  const count = reads;
  revision = "diagram-3";
  assert.equal(
    await prepared.referenceIdentity(),
    await source.referenceIdentity(),
  );
  assert.equal(
    reads,
    count,
    "handoff consumes the checked cache, never resolves live references again",
  );
  launch.returnFromStory(id);
});

test("Scene reader scroll positions survive a presentation return", async () => {
  const reader = document.createElement("div");
  reader.dataset.storyScroll = "reader";
  reader.scrollTop = 425;
  reader.scrollLeft = 12;
  document.body.append(reader);
  reset(`#story/${id}/s-b&view=revision-live`);
  await launch.launchStory(id, {
    preparation: { view: "revision-live" },
    fetch: response(),
  });
  launch.returnFromStory(id);
  assert.deepEqual(launch.restoreStoryReturn(id).scrollPositions, [
    { name: "reader", top: 425, left: 12 },
  ]);
  reader.remove();
});

test("Explicit refresh removes stale version intent while keeping scene and authorized view", () => {
  assert.equal(
    launch.refreshedStoryHash(
      `#story/${id}/s-b&view=publication-live&revision=old&launch=4`,
    ),
    `#story/${id}/s-b&view=publication-live`,
  );
});

test("Deliberate Storyline exit discards the launch destination", async () => {
  reset(`#m/doc/${id}&edit-story`);
  await launch.launchStory(id, {
    preparation: { view: "revision-live" },
    fetch: response(),
  });
  launch.exitToStoryline(id, "revision-live");
  assert.equal(window.location.hash, `#story/${id}&view=revision-live`);
  assert.equal(launch.hasStoryReturn(id), false);
});

test("Launch payload is repeat-readable only for its active account, story, token and version", async () => {
  const { setStorageAccount } = await server.ssrLoadModule(
    "/src/managed/account-storage.ts",
  );
  reset(`#story/${id}`);
  await launch.launchStory(id, {
    preparation: { view: "revision-live" },
    fetch: response(),
  });
  const hash = window.location.hash;
  const payload = launch.storyLaunchManifest(id);
  assert.ok(payload);
  assert.equal(
    launch.storyLaunchManifest(id),
    payload,
    "effect replay reads the same payload",
  );
  for (const wrong of [
    hash.replace(/launch=\d+/, "launch=invalid"),
    hash.replace(id, "other-story"),
    hash.replace("revision-live", "publication-live"),
    hash.replace("revision=r1", "revision=r2"),
  ]) {
    window.history.replaceState(null, "", wrong);
    assert.equal(launch.storyLaunchManifest(id), undefined);
  }
  window.history.replaceState(null, "", hash);
  setStorageAccount({ tenantId: "other", id: "person" });
  assert.equal(launch.storyLaunchManifest(id), undefined);
  setStorageAccount(null);
  assert.equal(
    launch.storyLaunchManifest(id),
    undefined,
    "switching back cannot resurrect a previous account payload",
  );
});

async function readOnlyTransitionSetup() {
  const { createManagedEditing } = await server.ssrLoadModule(
    "/src/managed/editing/managed-editing.ts",
  );
  const binding = await server.ssrLoadModule(
    "/src/managed/editing/use-managed-editing.ts",
  );
  const yaml =
    "---\nkind: story\n---\n--- {#s-opening}\n# Draft heading\n\nDraft body\n";
  const loaded = {
    document: {
      id,
      kind: "story",
      title: "Draft",
      visibility: "personal",
      headRevisionId: "draft-head",
      publicationId: "pub",
    },
    etag: '"v1"',
    head: { id: "draft-head", documentId: id, yaml, schemaVersion: "1" },
  };
  const writes = [];
  const editing = createManagedEditing({
    text: binding.markdownBinding,
    markdown: binding.markdownBinding,
    client: () => ({
      saveRevision: async (...args) => {
        writes.push(args);
        throw new Error("Save refused");
      },
    }),
    delayMs: 1000,
    timers: { set: () => 1, clear() {} },
  });
  editing.open(loaded);
  return { editing, binding, loaded, writes, yaml };
}

test("Read-only publication hydration cannot save over the same story draft binding", async () => {
  const { editing, binding, loaded, writes, yaml } =
    await readOnlyTransitionSetup();
  try {
    const path = binding.markdownBinding.get().path;
    assert.equal(await editing.settle(), null);
    assert.equal(
      binding.showReadOnlyText(
        editing,
        path,
        yaml.replaceAll("Draft", "Published"),
        "story",
      ),
      null,
    );
    await editing.saveNow();
    await editing.idle();
    assert.equal(
      writes.length,
      0,
      "reading a publication must never send a revision save",
    );
    assert.equal(loaded.head.id, "draft-head");
    assert.equal(loaded.head.yaml, yaml);
    editing.open(loaded);
    assert.equal(
      binding.markdownTextStore.get().text,
      yaml,
      "returning to draft restores its unchanged content",
    );
    assert.equal(editing.headId(id), "draft-head");
    assert.equal(editing.dirty(), false);
  } finally {
    editing.dispose();
  }
});

test("A failed same-story save blocks read-only release and keeps the user's draft", async () => {
  const { editing, binding, loaded, writes, yaml } =
    await readOnlyTransitionSetup();
  try {
    const edited = yaml.replace("Draft body", "Unsaved author changes");
    binding.markdownTextStore.set({ text: edited });
    const failed = await editing.settle();
    assert.equal(failed.documentId, id);
    assert.equal(
      binding.showReadOnlyText(
        editing,
        binding.markdownBinding.get().path,
        yaml.replaceAll("Draft", "Published"),
        "story",
      ).documentId,
      id,
    );
    assert.equal(editing.store.get().loaded.head.id, loaded.head.id);
    assert.equal(binding.markdownTextStore.get().text, edited);
    assert.equal(editing.dirty(), true);
    assert.equal(writes.length, 1);
  } finally {
    editing.dispose();
  }
});
