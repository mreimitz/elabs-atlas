/**
 * DG-226 milestone 5 (story map): the hosted map's `sceneThumbnail` extension
 * (src/managed/studio-scene-thumbnail.tsx).
 *
 * - A scene with an id gets a card thumbnail that asks for exactly that document, head revision,
 *   scene key and the map's width (the address the thumbnail client builds), keyed by the scene.
 * - A scene without an id gets none (its sketch).
 * - Before it has asked (not near the viewport yet) the band is the skeleton, never an empty band
 *   or an error text. The failure fallback and the requests are proved in the browser
 *   (story-studio-map-thumbnails-browser.mjs).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const provider = await server.ssrLoadModule(
  "/src/managed/studio-scene-thumbnail.tsx",
);
const client = await server.ssrLoadModule("/src/history/story-thumbnails.ts");
const studio = await server.ssrLoadModule("/src/story-studio/studio-model.ts");
const react = await import("react-dom/server");

const DOC = "33333333-3333-4333-8333-333333333333";
const REV = "44444444-4444-4444-8444-444444444444";

const text = (await import("node:fs/promises")).readFile(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);

test("the card's picture is asked for the document, head revision, scene key and map width", async () => {
  const model = studio.readStudio(await text);
  const scene = model.story.scenes[0];
  const extension = provider.studioSceneThumbnail(DOC, REV);
  const element = extension.sceneThumbnail(scene, { model, text: await text });
  assert.equal(element.key, scene.id);
  const { documentId, revisionId, sceneKey } = element.props;
  assert.deepEqual([documentId, revisionId, sceneKey], [DOC, REV, scene.id]);
  assert.equal(
    client.thumbnailPath({
      documentId,
      revisionId,
      scene: sceneKey,
      width: provider.MAP_THUMBNAIL_WIDTH,
    }),
    `/api/v1/stories/${DOC}/thumbnail?scene=${encodeURIComponent(scene.id)}&width=480&revision=${REV}`,
  );
});

test("a scene without an id has no thumbnail", async () => {
  const extension = provider.studioSceneThumbnail(DOC, REV);
  assert.equal(
    extension.sceneThumbnail({ id: null }, { model: null, text: "" }),
    null,
  );
});

test("before it asks the band is the skeleton", async () => {
  const model = studio.readStudio(await text);
  const scene = model.story.scenes[0];
  const element = provider
    .studioSceneThumbnail(DOC, REV)
    .sceneThumbnail(scene, { model, text: await text });
  const html = react.renderToStaticMarkup(element);
  assert.match(html, /data-slot="studio-card-skeleton"/);
  assert.match(html, /data-thumbnail="loading"/);
  assert.doesNotMatch(html, /<img/);
});

test("the band keeps what it settled on while the next request is pending", () => {
  const { nextBand } = provider;
  const OLD = { kind: "picture", url: "blob:old" };
  const SKETCH = { kind: "sketch" };
  const ready = { status: "ready", url: "blob:new" };
  const failed = { status: "failed", code: 503 };
  // Never settled: skeleton while idle or loading; the picture when ready; the sketch on failure.
  assert.deepEqual(nextBand(null, { status: "idle" }), { kind: "skeleton" });
  assert.deepEqual(nextBand(null, { status: "loading" }), { kind: "skeleton" });
  assert.deepEqual(nextBand(null, ready), { kind: "picture", url: "blob:new" });
  assert.deepEqual(nextBand(null, failed), SKETCH);
  // A picture stays while a newer one loads and when its render fails; a ready one replaces it.
  assert.deepEqual(nextBand(OLD, { status: "idle" }), OLD);
  assert.deepEqual(nextBand(OLD, { status: "loading" }), OLD);
  assert.deepEqual(nextBand(OLD, failed), OLD);
  assert.deepEqual(nextBand(OLD, ready), { kind: "picture", url: "blob:new" });
  // A sketch stays through a pending request (no skeleton, no blank), a failure, and gives way
  // to a picture once one is ready.
  assert.deepEqual(nextBand(SKETCH, { status: "idle" }), SKETCH);
  assert.deepEqual(nextBand(SKETCH, { status: "loading" }), SKETCH);
  assert.deepEqual(nextBand(SKETCH, failed), SKETCH);
  assert.deepEqual(nextBand(SKETCH, ready), {
    kind: "picture",
    url: "blob:new",
  });
});
