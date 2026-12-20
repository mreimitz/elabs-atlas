/**
 * DG-290b, the four media scene adapters (src/story-player/adapters/{image,document-excerpt,demo,
 * video}.tsx) in a DOM (jsdom), alone and through the real DG-289 scene runtime and navigation
 * controller over tests/fixtures/story-player/media-scenes.mjs:
 *
 * - the shared outside-frame rule (src/links/frame-policy.ts): the demo frame carries exactly the
 *   link Preview's sandbox and referrer policy, and both read `frameable` the same way;
 * - criterion 9: every adapter's static fallback and accessible description;
 * - scope 6: a scene the manifest does not let the stage show (no `show`, no list, no document or
 *   revision) gets the placeholder, the same card restricted, withdrawn and missing targets get,
 *   with nothing of the scene in it; every adapter declares its entry in `SCENE_CAPABILITIES`;
 * - criterion 6 and scope 7: a demo requests nothing and draws no frame before Start; link-info's
 *   `frameable: false` shows the fallback at once; a page that never loads falls back after the
 *   timeout; leaving removes the frame; Leave demo goes on like Continue; the poster is only an
 *   image already in Atlas, else the card is the title and the site;
 * - criterion 8: leaving a video pauses it, drops its source and ends the download; Return shows
 *   Resume at the kept position and never plays; any other entry opens at the start; a site that
 *   refuses to let captions be read still plays the video, without them, with a note for authors;
 * - criterion 5 (route half): the picture comes from the revision's authorized route only;
 * - criterion 4 (DOM half): the excerpt keeps the Internal mark; DG-421 (RS-36 B9) supersedes
 *   its "resolves nothing": the section's embeds resolve from the revision's references.
 *
 * The browser half (real frames, real video, CSP, requests leaving the origin, screenshots) is
 * scripts/tests/story-media-browser.mjs.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-media-adapter.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { links, server, window } from "./helpers/links-dom.mjs";
import {
  EXCERPT_TEXT,
  EXCERPT_TITLE,
  ATLAS_POSTER,
  IDS,
  mediaManifest,
} from "../../tests/fixtures/story-player/media-scenes.mjs";

after(() => server.close());

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = (file) => server.ssrLoadModule(`${root}${file}`);
const { act } = await import("react");
const policy = await load("src/links/frame-policy.ts");
const { createSceneRuntime, navigate, SCENE_CAPABILITIES, showableScene } =
  await load("src/story-player/adapter.ts");
const { createPlaceholderAdapter } = await load(
  "src/story-player/placeholder-adapter.ts",
);
const { createNavigator } = await load("src/story-player/navigation.ts");
const media = await load("src/story-player/adapters/media-scene.tsx");
const { createImageAdapter } = await load(
  "src/story-player/adapters/image.tsx",
);
const { createDocumentExcerptAdapter } = await load(
  "src/story-player/adapters/document-excerpt.tsx",
);
const { createDemoAdapter, atlasPictureAddress } = await load(
  "src/story-player/adapters/demo.tsx",
);
const { createVideoAdapter } = await load(
  "src/story-player/adapters/video.tsx",
);
const L = media.MEDIA_SCENE_LABELS;

// jsdom has no media player: record what the adapter asks of it.
const mediaCalls = [];
for (const name of ["play", "pause", "load"])
  window.HTMLMediaElement.prototype[name] = function () {
    mediaCalls.push(name);
    return name === "play" ? Promise.resolve() : undefined;
  };

// Any request the adapters make outside their client seams fails the test that made it.
const requests = [];
globalThis.fetch = window.fetch = async (input) => {
  requests.push(String(input));
  throw new Error(`unexpected request ${input}`);
};

const { manifest, entries } = mediaManifest();
const sceneOf = (id) => manifest.scenes.find((scene) => scene.id === id);

function stage() {
  const el = document.createElement("section");
  el.style.height = "400px";
  document.body.append(el);
  return el;
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => act(() => tick());

function imageClient(images) {
  const calls = [];
  return {
    calls,
    async revisionImages(documentId, revisionId) {
      calls.push(["revisionImages", documentId, revisionId]);
      return images;
    },
    async publicationImages(publicationId) {
      calls.push(["publicationImages", publicationId]);
      return images;
    },
  };
}

/**
 * The excerpt's client: the revision's text, and (DG-421, RS-36 B9) its references, `embeds`
 * the resolved embeds of the whole text; `embeds: null` makes the references read fail.
 */
function excerptClient(text = EXCERPT_TEXT, embeds = []) {
  const calls = [];
  const no = (name) => async () => {
    calls.push([name]);
    throw new Error(`${name} must not be called`);
  };
  const references = (documentId, revisionId, publicationId) => {
    if (embeds === null) throw new Error("references failed");
    return {
      view: "live",
      documentId,
      revisionId,
      publicationId,
      changedSinceApproval: 0,
      embeds,
      images: [],
    };
  };
  return {
    calls,
    getDocument: no("getDocument"),
    getPublishedDocument: no("getPublishedDocument"),
    getPublicationSnapshot: no("getPublicationSnapshot"),
    async getRevision(documentId, revisionId) {
      calls.push(["getRevision", documentId, revisionId]);
      return { yaml: text };
    },
    async documentReferences(documentId, revisionId, view) {
      calls.push(["documentReferences", documentId, revisionId, view]);
      return references(documentId, revisionId, null);
    },
    async publicationReferences(publicationId, view) {
      calls.push(["publicationReferences", publicationId, view]);
      return references(
        IDS.excerptDocument,
        IDS.excerptRevision,
        publicationId,
      );
    },
  };
}

const imageAsset = {
  id: IDS.imageAsset,
  contentType: "image/png",
  contentUrl: `/api/v1/assets/${IDS.imageAsset}/content`,
};

function adapterFor(scene, extra = {}) {
  const entry = entries[scene.id] ?? {};
  switch (scene.type) {
    case "image":
      return createImageAdapter(scene, {
        entry,
        client: extra.imageClient ?? imageClient([imageAsset]),
      });
    case "document-excerpt":
      return createDocumentExcerptAdapter(scene, {
        entry,
        client: extra.excerptClient ?? excerptClient(),
      });
    case "demo":
      return createDemoAdapter(scene, {
        entry,
        linkInfo: extra.linkInfo ?? (async () => ({ status: "failed" })),
        frameTimeoutMs: extra.frameTimeoutMs,
        ...(extra.still ? { still: true } : {}),
        signals: { continue: extra.onContinue ?? (() => {}) },
      });
    case "video":
      return createVideoAdapter(scene, {
        entry,
        authorNotes: extra.authorNotes,
      });
    default:
      throw new Error(`no adapter for ${scene.type}`);
  }
}

async function mounted(id, extra) {
  const adapter = adapterFor(sceneOf(id), extra);
  const el = stage();
  await adapter.load();
  await act(async () => adapter.render(el));
  return { adapter, el };
}

const click = (el) =>
  act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });

// ── The shared frame rule ─────────────────────────────────────────────────────────────────

test("the link Preview and the demo scene share one frame rule: sandbox, no referrer, frameable reading", async () => {
  assert.equal(links.FRAME_SANDBOX, policy.FRAME_SANDBOX);
  assert.equal(links.FRAME_TIMEOUT_MS, policy.FRAME_TIMEOUT_MS);
  assert.equal(policy.FRAME_REFERRER_POLICY, "no-referrer");
  assert.ok(!policy.FRAME_SANDBOX.includes("allow-top-navigation"));
  assert.equal(policy.framingDecision(undefined), "asking");
  assert.equal(
    policy.framingDecision({ status: "ready", info: { frameable: false } }),
    "refused",
  );
  assert.equal(
    policy.framingDecision({ status: "ready", info: { frameable: true } }),
    "try",
  );
  assert.equal(
    policy.framingDecision({ status: "ready", info: { frameable: null } }),
    "try",
  );
  assert.equal(policy.framingDecision({ status: "failed" }), "try");

  const { el } = await mounted("demo", {
    linkInfo: async () => ({ status: "ready", info: { frameable: true } }),
  });
  await click(el.querySelector('[data-slot="demo-start"]'));
  await settle();
  const frame = el.querySelector('[data-slot="demo-frame"]');
  assert.ok(frame, "the frame is drawn after Start");
  assert.equal(frame.getAttribute("sandbox"), links.FRAME_SANDBOX);
  assert.equal(frame.getAttribute("referrerpolicy"), "no-referrer");
});

// ── Criterion 9: static fallback and accessible description ───────────────────────────────

test("every media adapter has a static fallback and an accessible description", () => {
  const expected = {
    picture: { text: "A picture of the platform." },
    excerpt: { text: "The rollout section of the guide." },
    demo: { text: "The dashboard shows orders per region." },
    video: {
      text: "The walkthrough shows the checkout in three steps.",
      imageUrl: entries.video.poster,
    },
  };
  for (const [id, fallback] of Object.entries(expected)) {
    const adapter = adapterFor(sceneOf(id));
    assert.deepEqual(adapter.staticFallback(), fallback, id);
    const description = adapter.accessibleDescription();
    assert.ok(description.length > 0, `${id} has a description`);
    assert.ok(
      !description.includes(".."),
      `${id}: one full stop: ${description}`,
    );
    assert.ok(
      description.includes(sceneOf(id).explanation ?? sceneOf(id).title),
      `${id}'s description names the scene: ${description}`,
    );
  }
  assert.match(
    adapterFor(sceneOf("picture")).accessibleDescription(),
    /Three boxes in a row\./,
    "an image's authored alt is part of its description",
  );
  assert.match(
    adapterFor(sceneOf("demo")).accessibleDescription(),
    /Opens demo\.example\.test/,
    "a demo's description names the site it opens",
  );
});

test("the stage surface carries the scene's name and description for assistive technology", async () => {
  const { adapter, el } = await mounted("video");
  const surface = el.querySelector('[data-slot="scene-stage"]');
  assert.equal(surface.getAttribute("role"), "group");
  assert.equal(surface.getAttribute("aria-roledescription"), "scene");
  assert.equal(surface.getAttribute("aria-label"), "Walkthrough");
  assert.equal(
    surface.getAttribute("aria-description"),
    adapter.accessibleDescription(),
  );
  adapter.dispose();
});

// ── Scope 6: placeholders ─────────────────────────────────────────────────────────────────

test("a scene without the show capability gets the placeholder restricted, withdrawn and missing get", async () => {
  const cards = [];
  for (const id of ["hidden", "restricted", "withdrawn", "missing"]) {
    const scene = sceneOf(id);
    const adapter =
      scene.status === "ok"
        ? adapterFor(scene)
        : createPlaceholderAdapter(scene);
    const el = stage();
    await adapter.load();
    await adapter.render(el);
    cards.push(el.innerHTML);
    assert.ok(
      el.querySelector('[data-slot="story-stage-placeholder"]'),
      `${id} is drawn on the stage`,
    );
    assert.equal(
      el.querySelector(".story-placeholder-title")?.textContent,
      "Content unavailable",
    );
    adapter.dispose();
    assert.equal(el.children.length, 0, `${id} leaves nothing behind`);
  }
  assert.ok(
    cards.every((card) => card === cards[0]),
    "the four placeholders are identical",
  );
  assert.ok(!cards[0].includes("Hidden title"), "no title of the target");
  assert.ok(!cards[0].includes("Never shown"), "no entry state of the target");
});

// ── Criterion 6, scope 7: demo ────────────────────────────────────────────────────────────

test("a demo draws no frame and asks nothing before Start", async () => {
  const asked = [];
  const before = requests.length;
  const { adapter, el } = await mounted("demo", {
    linkInfo: async (url) => {
      asked.push(url);
      return { status: "ready", info: { frameable: true } };
    },
  });
  assert.equal(adapter.view(), "poster");
  assert.equal(el.querySelector("iframe"), null);
  assert.deepEqual(asked, []);
  assert.equal(requests.length, before);
  assert.equal(el.querySelector("img"), null, "no picture is requested");
  assert.match(el.textContent, /Opens demo\.example\.test/);
  const open = el.querySelector('[data-slot="demo-open-tab"]');
  assert.equal(open.getAttribute("href"), entries.demo.ref);
  assert.equal(open.getAttribute("target"), "_blank");
  assert.equal(open.getAttribute("rel"), "noopener noreferrer");
  adapter.dispose();
});

test("Start asks link-info first; a site that refuses framing shows the fallback at once, never a frame", async () => {
  const asked = [];
  const { adapter, el } = await mounted("demo-refused", {
    linkInfo: async (url) => {
      asked.push(url);
      return { status: "ready", info: { frameable: false } };
    },
  });
  await click(el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.deepEqual(asked, [entries["demo-refused"].ref]);
  assert.equal(adapter.view(), "fallback");
  assert.equal(el.querySelector("iframe"), null);
  assert.match(el.textContent, new RegExp(L.demoCannotShow));
  assert.match(el.textContent, /The partner portal lists open requests\./);
  assert.ok(el.querySelector('[data-slot="demo-open-tab"]'));
  assert.equal(
    el.querySelector('[data-slot="scene-stage"]').dataset.scene,
    "demo-refused",
    "the scene id does not change",
  );
  adapter.dispose();
});

test("a page that never loads falls back after the frame timeout; a page that loads stays", async () => {
  const never = await mounted("demo-never", { frameTimeoutMs: 40 });
  await click(never.el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.equal(never.adapter.view(), "live");
  assert.ok(never.el.querySelector('[data-slot="demo-frame"]'));
  await act(() => tick(80));
  assert.equal(never.adapter.view(), "fallback");
  assert.equal(never.el.querySelector("iframe"), null);
  never.adapter.dispose();

  const loads = await mounted("demo", { frameTimeoutMs: 40 });
  await click(loads.el.querySelector('[data-slot="demo-start"]'));
  await settle();
  await act(async () => {
    loads.el
      .querySelector('[data-slot="demo-frame"]')
      .dispatchEvent(new window.Event("load"));
  });
  await act(() => tick(80));
  assert.equal(loads.adapter.view(), "live");
  loads.adapter.dispose();
});

test("an address that is not https is never framed or asked about", async () => {
  const asked = [];
  const adapter = createDemoAdapter(sceneOf("demo"), {
    entry: { ref: "http://plain.example.test/demo" },
    signals: { continue() {} },
    linkInfo: async (url) => {
      asked.push(url);
      return { status: "failed" };
    },
  });
  const el = stage();
  await adapter.load();
  await act(async () => adapter.render(el));
  await click(el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.equal(adapter.view(), "fallback");
  assert.deepEqual(asked, []);
  assert.equal(el.querySelector("iframe"), null);
  adapter.dispose();
});

test("leaving a demo removes its frame; Leave demo goes on like Continue", async () => {
  let left = 0;
  const { adapter, el } = await mounted("demo", { onContinue: () => left++ });
  await click(el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.ok(el.querySelector('[data-slot="demo-frame"]'));
  await click(el.querySelector('[data-slot="demo-leave"]'));
  assert.equal(left, 1);
  await act(async () => adapter.pause());
  assert.equal(el.querySelector("iframe"), null);
  assert.equal(adapter.view(), "poster");
  adapter.dispose();
  assert.equal(el.children.length, 0);
});

test("Present: the audience follows the presenter's Start demo and checks the site itself (DG-291 milestone 3)", async () => {
  const refused = (asked) => async (url) => {
    asked.push(url);
    return { status: "ready", info: { frameable: false } };
  };
  const presenterAsked = [];
  const audienceAsked = [];
  const presenter = await mounted("demo-refused", {
    linkInfo: refused(presenterAsked),
  });
  const audience = await mounted("demo-refused", {
    linkInfo: refused(audienceAsked),
  });
  const live = presenter.adapter.live;
  assert.ok(live, "a demo on the stage is followed live");
  assert.deepEqual(live.read(), { frame: null, card: null, started: false });
  let heard = 0;
  const stop = live.subscribe(() => heard++);

  await act(async () => audience.adapter.live.apply(live.read()));
  await settle();
  assert.equal(audience.adapter.view(), "poster", "not started: nothing asked");
  assert.deepEqual(audienceAsked, []);

  await click(presenter.el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.equal(presenter.adapter.view(), "fallback");
  assert.ok(heard > 0, "Start tells the Present session");
  assert.equal(live.read().started, true);

  await act(async () => audience.adapter.live.apply(live.read()));
  await settle();
  assert.deepEqual(
    audienceAsked,
    [entries["demo-refused"].ref],
    "the audience asks the link check itself",
  );
  assert.equal(audience.adapter.view(), "fallback");
  assert.equal(audience.el.querySelector("iframe"), null);
  assert.match(audience.el.textContent, new RegExp(L.demoCannotShow));
  assert.match(
    audience.el.textContent,
    /The partner portal lists open requests\./,
  );

  await act(async () => audience.adapter.live.apply(live.read()));
  await settle();
  assert.equal(audienceAsked.length, 1, "a repeat does not start it again");

  await act(async () => presenter.adapter.pause());
  assert.equal(live.read().started, false);
  await act(async () => audience.adapter.live.apply(live.read()));
  assert.equal(audience.adapter.view(), "poster");
  assert.ok(audience.el.querySelector('[data-slot="demo-start"]'));

  stop();
  presenter.adapter.dispose();
  audience.adapter.dispose();
  assert.equal(live.read(), null, "a disposed demo has nothing to send");

  const preview = adapterFor(sceneOf("demo"), { still: true });
  assert.equal(preview.live, undefined, "a still preview is not followed");
  preview.dispose();
});

// ── Criterion 8: video ────────────────────────────────────────────────────────────────────

test("a video shows its poster and plays only on a press", async () => {
  mediaCalls.length = 0;
  const { adapter, el } = await mounted("video");
  assert.equal(el.querySelector("video"), null, "no player before Play");
  assert.equal(
    el.querySelector('[data-slot="video-poster-image"]')?.getAttribute("src"),
    entries.video.poster,
  );
  await click(el.querySelector('[data-slot="video-play"]'));
  const video = el.querySelector('[data-slot="video-player"]');
  assert.equal(video.getAttribute("src"), entries.video.src);
  assert.ok(video.hasAttribute("controls"));
  assert.deepEqual(mediaCalls, ["play"]);
  assert.equal(
    el.querySelector("track")?.getAttribute("src"),
    entries.video.caption,
  );
  const captions = el.querySelector('[data-slot="video-captions"]');
  assert.equal(captions.getAttribute("aria-pressed"), "false");
  await click(captions);
  assert.equal(
    el
      .querySelector('[data-slot="video-captions"]')
      .getAttribute("aria-pressed"),
    "true",
  );
  adapter.dispose();
});

test("leaving a video pauses it and drops its source; Return shows Resume and never plays; other entries start over", async () => {
  mediaCalls.length = 0;
  const { adapter, el } = await mounted("video");
  await click(el.querySelector('[data-slot="video-play"]'));
  const video = el.querySelector('[data-slot="video-player"]');
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get: () => 7.4,
    set() {},
  });
  mediaCalls.length = 0;
  await act(async () => adapter.pause());
  assert.deepEqual(mediaCalls, ["pause", "load"]);
  assert.equal(video.hasAttribute("src"), false, "the source is removed");
  assert.equal(el.querySelector("video"), null, "the player is removed");
  const capture = adapter.capture();
  assert.deepEqual(capture, { kind: "video", position: 7.4 });

  // Return: restore before focus.
  mediaCalls.length = 0;
  await act(async () => {
    adapter.restore(capture);
    adapter.focus();
  });
  const resume = el.querySelector('[data-slot="video-resume"]');
  assert.equal(resume?.textContent, L.resumeAt("0:07"));
  assert.deepEqual(mediaCalls, [], "Return never plays by itself");

  // Any other entry (pause, then focus with nothing told) opens at the start.
  await act(async () => {
    adapter.pause();
    adapter.focus();
  });
  assert.equal(el.querySelector('[data-slot="video-resume"]'), null);
  assert.ok(el.querySelector('[data-slot="video-play"]'));
  assert.equal(adapter.position(), 0);
  adapter.dispose();
});

test("a video address that is not https shows the poster fallback", async () => {
  const adapter = createVideoAdapter(sceneOf("video"), {
    entry: {
      src: "http://plain.example.test/clip.webm",
      poster: entries.video.poster,
    },
  });
  const el = stage();
  await act(async () => adapter.render(el));
  assert.equal(adapter.view(), "fallback");
  assert.match(el.textContent, new RegExp(L.videoCannotPlay));
  assert.equal(
    el
      .querySelector('[data-slot="media-scene-fallback-image"]')
      ?.getAttribute("src"),
    entries.video.poster,
  );
  assert.equal(el.querySelector("video"), null);
  adapter.dispose();
});

// ── Criterion 5 (route half): image ───────────────────────────────────────────────────────

test("an image is read from its fixed revision's authorized route, with its fit and alt", async () => {
  const client = imageClient([imageAsset]);
  const { adapter, el } = await mounted("picture", { imageClient: client });
  assert.deepEqual(client.calls, [
    ["revisionImages", IDS.imageDocument, IDS.imageRevision],
  ]);
  const img = el.querySelector('[data-slot="image-scene-picture"]');
  assert.equal(
    img.getAttribute("src"),
    `/api/v1/assets/${IDS.imageAsset}/content?revisionId=${IDS.imageRevision}`,
  );
  assert.equal(img.getAttribute("alt"), "Three boxes in a row.");
  assert.equal(img.style.objectFit, "contain");
  assert.equal(
    el.querySelector('[data-slot="scene-stage"]').dataset.state,
    "loading",
  );
  await act(async () => img.dispatchEvent(new window.Event("load")));
  assert.equal(
    el.querySelector('[data-slot="scene-stage"]').dataset.state,
    "ready",
  );
  adapter.dispose();
});

test("an image whose snapshot names another scope, or no single picture, fails to load", async () => {
  const publication = {
    ...sceneOf("picture"),
    publicationId: "00000000-0000-4000-8000-000000002999",
  };
  const elsewhere = createImageAdapter(publication, {
    entry: entries.picture,
    client: imageClient([imageAsset]),
  });
  await assert.rejects(() => elsewhere.load());
  const none = createImageAdapter(sceneOf("picture"), {
    entry: entries.picture,
    client: imageClient([]),
  });
  await assert.rejects(() => none.load());
});

// ── Criterion 4 (DOM half): excerpt ───────────────────────────────────────────────────────

// DG-421 (RS-36 B9) supersedes "resolves nothing": the excerpt reads its revision's references
// through the client seam, so its embeds resolve as in the document; nothing else is requested.
test("an excerpt draws the section of its fixed revision with the Internal mark and reads only its text and references", async () => {
  const client = excerptClient();
  const before = requests.length;
  const { adapter, el } = await mounted("excerpt", { excerptClient: client });
  await settle();
  assert.deepEqual(client.calls, [
    ["getRevision", IDS.excerptDocument, IDS.excerptRevision],
    ["documentReferences", IDS.excerptDocument, IDS.excerptRevision, "live"],
  ]);
  assert.equal(requests.length, before, "nothing outside the client seam");
  assert.equal(
    el.querySelector('[data-slot="excerpt-attribution"]').textContent,
    L.excerptFrom(EXCERPT_TITLE),
  );
  const body = el.querySelector('[data-slot="excerpt-body"]');
  assert.ok(body.querySelector('[data-slot="document-internal"]'));
  assert.match(body.textContent, /Internal words about the rollout\./);
  assert.ok(!body.textContent.includes("Later words"), "only the section");
  assert.ok(!body.textContent.includes(":::"));
  adapter.dispose();
});

test("an excerpt whose section is gone shows Nothing to show here", async () => {
  const adapter = createDocumentExcerptAdapter(sceneOf("excerpt"), {
    entry: { ref: `ws/${IDS.excerptDocument}#section:nowhere` },
    client: excerptClient(),
  });
  const el = stage();
  await adapter.load();
  await act(async () => adapter.render(el));
  assert.equal(
    el.querySelector('[data-slot="excerpt-empty"]')?.textContent,
    L.nothingHere,
  );
  adapter.dispose();
});

// DG-421 (RS-36 B9): a catalog card in the excerpt's section resolves as in the document.
const PRODUCT_ID = "00000000-0000-4000-8000-000000002990";
const PRODUCT_TEXT = [
  "---",
  "kind: note",
  "---",
  "# Guide {#guide}",
  "",
  `::diagram{ref="ws/${IDS.otherDocument}"}`,
  "",
  "## Setup {#setup}",
  "",
  "Setup words.",
  "",
  `::product{ref="ws/${PRODUCT_ID}"}`,
  "",
  "Words after the card.",
  "",
  "## Later {#later}",
  "",
  "Later words.",
  "",
].join("\n");
/** The whole text's resolved embeds: the diagram is directive 0, the product directive 1. */
const PRODUCT_EMBEDS = [
  {
    directive: 0,
    name: "diagram",
    reference: `ws/${IDS.otherDocument}`,
    status: "published",
    target: {
      documentId: IDS.otherDocument,
      kind: "diagram",
      title: "Other diagram",
      revisionId: "00000000-0000-4000-8000-000000002991",
      publicationId: null,
    },
  },
  {
    directive: 1,
    name: "product",
    reference: `ws/${PRODUCT_ID}`,
    status: "published",
    target: {
      documentId: PRODUCT_ID,
      kind: "product",
      title: "Sample product",
      revisionId: "00000000-0000-4000-8000-000000002992",
      publicationId: null,
    },
  },
];

async function setupExcerpt(client, scene = sceneOf("excerpt")) {
  const adapter = createDocumentExcerptAdapter(scene, {
    entry: { ref: `ws/${IDS.excerptDocument}#section:setup` },
    client,
  });
  const el = stage();
  await adapter.load();
  await act(async () => adapter.render(el));
  await settle();
  return { adapter, body: el.querySelector('[data-slot="excerpt-body"]') };
}

test("B9: a product card in an excerpt resolves with the section's own embed of the references", async () => {
  const { adapter, body } = await setupExcerpt(
    excerptClient(PRODUCT_TEXT, PRODUCT_EMBEDS),
  );
  const cards = [...body.querySelectorAll('[data-slot="document-embed"]')];
  assert.equal(cards.length, 1, "only the section's embed");
  assert.equal(cards[0].getAttribute("data-state"), "published");
  assert.match(
    cards[0].getAttribute("aria-label"),
    /Product\. Sample product\./,
  );
  assert.match(body.textContent, /Words after the card\./);
  adapter.dispose();
});

test("B9: a publication excerpt reads the publication's references", async () => {
  const publicationId = "00000000-0000-4000-8000-000000002993";
  const client = {
    ...excerptClient(PRODUCT_TEXT, PRODUCT_EMBEDS),
    async getPublicationSnapshot() {
      return {
        publication: {
          documentId: IDS.excerptDocument,
          title: "Published guide",
          revisionId: IDS.excerptRevision,
        },
        snapshot: {
          root: { yaml: PRODUCT_TEXT, revisionId: IDS.excerptRevision },
        },
      };
    },
  };
  const { adapter, body } = await setupExcerpt(client, {
    ...sceneOf("excerpt"),
    revisionKind: "publication",
    publicationId,
  });
  assert.deepEqual(client.calls, [
    ["publicationReferences", publicationId, "live"],
  ]);
  assert.equal(
    body
      .querySelector('[data-slot="document-embed"]')
      .getAttribute("data-state"),
    "published",
  );
  adapter.dispose();
});

test("B9: a failed references read still draws the excerpt, the card compact", async () => {
  const { adapter, body } = await setupExcerpt(
    excerptClient(PRODUCT_TEXT, null),
  );
  const card = body.querySelector('[data-slot="document-embed"]');
  assert.equal(card.getAttribute("data-state"), "unresolved");
  // The pending status line is left out of the excerpt's frame; the group's name still says it.
  assert.ok(card.querySelector('[data-slot="embed-status"]'));
  assert.ok(
    body.className
      .split(" ")
      .includes(
        "[&_[data-slot=document-embed][data-state=unresolved]_[data-slot=embed-status]]:hidden",
      ),
  );
  assert.match(card.getAttribute("aria-label"), /status of this part/);
  assert.match(body.textContent, /Words after the card\./);
  adapter.dispose();
});

// ── Through the runtime ───────────────────────────────────────────────────────────────────

test("through the runtime: Return to a video restores Resume; the placeholders share one card", async () => {
  const containers = new Map();
  const container = (key) => {
    if (!containers.has(key)) containers.set(key, stage());
    return containers.get(key);
  };
  const runtime = createSceneRuntime({
    manifest,
    container,
    cacheSize: 2,
    adapterFor: (scene) => adapterFor(scene),
  });
  const nav = createNavigator(manifest);
  let state = nav.jump(nav.start(), "video");
  await act(() => runtime.enter(state, nav.adjacent(state)));
  await click(container("video").querySelector('[data-slot="video-play"]'));
  const video = container("video").querySelector("video");
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get: () => 65,
    set() {},
  });
  mediaCalls.length = 0;
  state = await act(() =>
    navigate(runtime, nav, state, (capture) =>
      nav.explore(state, "video-detail", { capture }),
    ),
  );
  assert.equal(state.node, "detail");
  assert.deepEqual(mediaCalls, ["pause", "load"]);
  state = await act(() =>
    navigate(runtime, nav, state, (capture) => nav.return(state, { capture })),
  );
  assert.equal(state.node, "video");
  assert.equal(
    container("video").querySelector('[data-slot="video-resume"]')?.textContent,
    L.resumeAt("1:05"),
  );
  assert.ok(!mediaCalls.includes("play"));

  const cards = [];
  for (const key of ["restricted", "withdrawn", "missing", "hidden"]) {
    state = await act(() =>
      navigate(runtime, nav, state, (capture) =>
        nav.jump(state, key, { capture }),
      ),
    );
    cards.push(container(key).innerHTML);
  }
  assert.ok(cards.every((card) => card === cards[0]));
  runtime.dispose();
});

// ── Review round 1: only checked addresses reach the page ─────────────────────────────────

test("a demo on Atlas's own origin is never framed, asked about or linked", async () => {
  const asked = [];
  const adapter = createDemoAdapter(sceneOf("demo"), {
    entry: { ref: `${window.location.origin}/#home` },
    signals: { continue() {} },
    linkInfo: async (url) => {
      asked.push(url);
      return { status: "ready", info: { frameable: true } };
    },
  });
  const el = stage();
  await adapter.load();
  await act(async () => adapter.render(el));
  assert.equal(el.querySelector('[data-slot="demo-open-tab"]'), null);
  await click(el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.equal(adapter.view(), "fallback");
  assert.deepEqual(asked, []);
  assert.equal(el.querySelector("iframe"), null);
  adapter.dispose();
});

test("links and tracks come only from checked https addresses, never the authored text", async () => {
  const demo = createDemoAdapter(sceneOf("demo"), {
    entry: { ref: "javascript:alert(1)" },
    signals: { continue() {} },
  });
  const demoEl = stage();
  await act(async () => demo.render(demoEl));
  await click(demoEl.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.ok(!demoEl.innerHTML.includes("javascript:"), "no authored ref drawn");
  assert.equal(demoEl.querySelector("a"), null);
  demo.dispose();

  const video = createVideoAdapter(sceneOf("video"), {
    entry: { src: "http://plain.example.test/clip.webm" },
  });
  const videoEl = stage();
  await act(async () => video.render(videoEl));
  assert.equal(videoEl.querySelector('[data-slot="video-open"]'), null);
  video.dispose();

  const captioned = createVideoAdapter(sceneOf("video"), {
    entry: { ...entries.video, caption: "http://plain.example.test/c.vtt" },
  });
  const captionedEl = stage();
  await act(async () => captioned.render(captionedEl));
  assert.equal(captionedEl.querySelector('[data-slot="video-captions"]'), null);
  await click(captionedEl.querySelector('[data-slot="video-play"]'));
  assert.equal(captionedEl.querySelector("track"), null);
  captioned.dispose();
});

test("a demo fallback offers Open in a new tab once", async () => {
  const { adapter, el } = await mounted("demo-refused", {
    linkInfo: async () => ({ status: "ready", info: { frameable: false } }),
  });
  assert.equal(el.querySelectorAll('[data-slot="demo-open-tab"]').length, 1);
  await click(el.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.equal(adapter.view(), "fallback");
  assert.equal(el.querySelectorAll('[data-slot="demo-open-tab"]').length, 1);
  adapter.dispose();
});

test("DG-622: a demo set to open in a new tab offers only Open in a new tab: no Start, no check, no frame, nothing for Present to follow", async () => {
  const asked = [];
  const adapter = createDemoAdapter(sceneOf("demo-refused"), {
    entry: { ...entries["demo-refused"], open: "tab" },
    signals: { continue() {} },
    linkInfo: async (url) => {
      asked.push(url);
      return { status: "ready", info: { frameable: false } };
    },
  });
  const el = stage();
  await adapter.load();
  await act(async () => adapter.render(el));
  assert.equal(adapter.view(), "poster");
  assert.equal(el.querySelector('[data-slot="demo-start"]'), null);
  const open = el.querySelectorAll('[data-slot="demo-open-tab"]');
  assert.equal(open.length, 1, "one Open in a new tab, the card's main action");
  assert.equal(open[0].getAttribute("href"), entries["demo-refused"].ref);
  assert.equal(open[0].getAttribute("target"), "_blank");
  assert.equal(open[0].getAttribute("rel"), "noopener noreferrer");
  assert.ok(
    !open[0].closest('[data-slot="demo-bar"]'),
    "the link sits on the card, not in the bar",
  );
  assert.match(el.textContent, new RegExp(L.demoTabAccess));
  assert.equal(adapter.live, undefined);
  await settle();
  assert.deepEqual(asked, []);
  assert.equal(el.querySelector("iframe"), null);
  adapter.dispose();

  // A tab demo whose address is not checked https opens nothing: Start shows the fallback.
  const bad = createDemoAdapter(sceneOf("demo"), {
    entry: { ref: "http://plain.example.test/app", open: "tab" },
    signals: { continue() {} },
  });
  const badEl = stage();
  await act(async () => bad.render(badEl));
  assert.equal(badEl.querySelector('[data-slot="demo-open-tab"]'), null);
  await click(badEl.querySelector('[data-slot="demo-start"]'));
  await settle();
  assert.equal(bad.view(), "fallback");
  bad.dispose();
});

test("an excerpt without a fixed revision is the placeholder; one whose ref names another document fails to load", async () => {
  const { documentId, revisionId, ...unfixed } = sceneOf("excerpt");
  assert.ok(documentId && revisionId);
  const client = excerptClient();
  const placeholder = createDocumentExcerptAdapter(unfixed, {
    entry: entries.excerpt,
    client,
  });
  await placeholder.load();
  const el = stage();
  await act(async () => placeholder.render(el));
  assert.ok(el.querySelector('[data-slot="story-stage-placeholder"]'));
  placeholder.dispose();
  await assert.rejects(() =>
    createDocumentExcerptAdapter(sceneOf("excerpt"), {
      entry: { ref: `ws/${IDS.otherDocument}#section:secrets` },
      client,
    }).load(),
  );
  assert.deepEqual(client.calls, [], "nothing is read");
});

test("an excerpt whose publication is of another document than its ref names fails to load", async () => {
  // DG-288 shape: a publication scene still names its document and revision.
  const { documentId, revisionId } = sceneOf("excerpt");
  assert.ok(documentId && revisionId);
  const scene = {
    ...sceneOf("excerpt"),
    revisionKind: "publication",
    publicationId: "00000000-0000-4000-8000-000000002998",
  };
  const snapshotOf = (docId) => ({
    ...excerptClient(),
    async getPublicationSnapshot() {
      return {
        publication: { documentId: docId, title: "Published", revisionId },
        snapshot: { root: { yaml: EXCERPT_TEXT, revisionId } },
      };
    },
  });
  await assert.rejects(() =>
    createDocumentExcerptAdapter(scene, {
      entry: entries.excerpt,
      client: snapshotOf(IDS.otherDocument),
    }).load(),
  );
  await createDocumentExcerptAdapter(scene, {
    entry: entries.excerpt,
    client: snapshotOf(documentId),
  }).load();
});

test("an image's static fallback shows the picture once load has found it", async () => {
  const adapter = createImageAdapter(sceneOf("picture"), {
    entry: entries.picture,
    client: imageClient([imageAsset]),
  });
  assert.deepEqual(adapter.staticFallback(), {
    text: "A picture of the platform.",
  });
  await adapter.load();
  assert.deepEqual(adapter.staticFallback(), {
    text: "A picture of the platform.",
    imageUrl: `/api/v1/assets/${IDS.imageAsset}/content?revisionId=${IDS.imageRevision}`,
  });
});

// ── DG-290 integration: one seam for every native adapter ─────────────────────────────────

test("every media adapter declares its entry in the one capability list", () => {
  for (const id of ["picture", "excerpt", "demo", "video"]) {
    const scene = sceneOf(id);
    assert.deepEqual(
      adapterFor(scene).capabilities,
      SCENE_CAPABILITIES[scene.type],
      id,
    );
  }
});

test("a scene without a document and revision, or without the capability list, is the placeholder", async () => {
  for (const id of ["demo", "video", "picture"]) {
    const scene = sceneOf(id);
    for (const patch of [
      { documentId: undefined },
      { revisionId: "" },
      { capabilities: undefined },
    ]) {
      const narrowed = { ...scene, ...patch };
      assert.equal(
        showableScene(narrowed),
        null,
        `${id} ${Object.keys(patch)}`,
      );
      const adapter = adapterFor(narrowed);
      const el = stage();
      await adapter.load();
      await act(async () => adapter.render(el));
      assert.ok(
        el.querySelector('[data-slot="story-stage-placeholder"]'),
        `${id} ${Object.keys(patch)}`,
      );
      assert.ok(!el.textContent.includes(scene.title));
      adapter.dispose();
    }
  }
});

test("a demo poster is only an image already in Atlas", () => {
  assert.equal(atlasPictureAddress(ATLAS_POSTER), ATLAS_POSTER);
  const publication = `/api/v1/publications/${IDS.imageDocument}/assets/${IDS.imageAsset}/content`;
  assert.equal(atlasPictureAddress(publication), publication);
  for (const refused of [
    "https://demo.example.test/poster.png",
    "//demo.example.test/api/v1/assets/x/content",
    `/api/v1/assets/${IDS.imageAsset}/content?revisionId=${IDS.imageRevision}&x=1`,
    `/api/v1/assets/${IDS.imageAsset}/content/../../users`,
    "/api/v1/assets/not-a-uuid/content",
    `ws/${IDS.imageDocument}`,
    "",
    undefined,
  ])
    assert.equal(atlasPictureAddress(refused), null, String(refused));
});

test("a demo without a poster is the plain title-and-site card; an outside poster is ignored", async () => {
  const before = requests.length;
  for (const id of ["demo", "demo-refused"]) {
    const { adapter, el } = await mounted(id);
    assert.equal(el.querySelector("img"), null, `${id}: no picture`);
    assert.equal(
      el.querySelector('[data-slot="demo-poster-site"]')?.textContent,
      "demo.example.test",
    );
    assert.equal(el.querySelector("h2")?.textContent, sceneOf(id).title);
    assert.ok(!el.innerHTML.includes("poster.png"), `${id}: outside poster`);
    assert.equal(adapter.staticFallback()?.imageUrl, undefined);
    adapter.dispose();
  }
  assert.equal(requests.length, before);
});

test("a demo poster already in Atlas shows on the card and in the fallback", async () => {
  const { adapter, el } = await mounted("demo-never");
  assert.equal(
    el.querySelector('[data-slot="demo-poster-image"]')?.getAttribute("src"),
    ATLAS_POSTER,
  );
  assert.equal(adapter.staticFallback()?.imageUrl, ATLAS_POSTER);
  adapter.dispose();
});

const dispatch = (el, type) =>
  act(async () => {
    el.dispatchEvent(new window.Event(type));
  });

test("a site that refuses to let captions be read still plays the video, without captions", async () => {
  mediaCalls.length = 0;
  const { adapter, el } = await mounted("video");
  assert.equal(adapter.captions(), "offered");
  await click(el.querySelector('[data-slot="video-play"]'));
  const first = el.querySelector('[data-slot="video-player"]');
  assert.equal(first.getAttribute("crossorigin"), "anonymous");
  // The video fails under CORS (the site sends no CORS headers).
  await dispatch(first, "error");
  const second = el.querySelector('[data-slot="video-player"]');
  assert.notEqual(second, first, "a new player without CORS");
  assert.equal(second.getAttribute("crossorigin"), null);
  assert.equal(second.getAttribute("src"), entries.video.src);
  assert.equal(second.querySelector("track"), null);
  assert.equal(adapter.view(), "playing");
  assert.equal(adapter.captions(), "blocked");
  assert.deepEqual(mediaCalls, ["play", "play"]);
  assert.equal(el.querySelector('[data-slot="video-captions"]'), null);
  assert.equal(
    el.querySelector('[data-slot="video-captions-note"]'),
    null,
    "readers see no note",
  );
  // A second failure, now without CORS, is a video that cannot play.
  await dispatch(second, "error");
  assert.equal(adapter.view(), "fallback");
  adapter.dispose();
});

test("an author sees why the captions are missing; a failed track leaves the video playing", async () => {
  const { adapter, el } = await mounted("video", { authorNotes: true });
  await click(el.querySelector('[data-slot="video-play"]'));
  const player = el.querySelector('[data-slot="video-player"]');
  assert.equal(el.querySelector('[data-slot="video-captions-note"]'), null);
  await act(async () => {
    el.querySelector("track").onerror?.(new window.Event("error"));
  });
  assert.equal(adapter.captions(), "blocked");
  assert.equal(el.querySelector('[data-slot="video-player"]'), player);
  assert.equal(adapter.view(), "playing");
  assert.equal(el.querySelector('[data-slot="video-captions"]'), null);
  assert.equal(
    el.querySelector('[data-slot="video-captions-note"]')?.textContent,
    L.captionsBlocked,
  );
  adapter.dispose();
});
