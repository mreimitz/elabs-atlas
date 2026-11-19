/**
 * GitHub issue #2 ("Diagrams are still not rendered in the story opening view"): the hosted
 * Explore opening's scene pictures (`openingScenePicture`, src/story-player/page/scene-picture.tsx).
 *
 * - A diagram or illustration scene is drawn in the browser by the figure renderer, as the
 *   presenter's story map draws it, from the part the session manifest names, in the lens its
 *   scene asks for (technical until the story structure says otherwise). Before this fix it asked
 *   the thumbnail service, which a server without a render service cannot answer, so the card
 *   stayed a bare icon and title.
 * - A scene the browser cannot draw (a video) still asks the thumbnail service.
 * - A restricted scene gets no picture at all.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const pictures = await server.ssrLoadModule(
  "/src/story-player/page/scene-picture.tsx",
);
const render = await server.ssrLoadModule(
  "/src/managed/studio-scene-render.tsx",
);

const STORY = "11111111-1111-4111-8111-111111111111";
const STORY_REV = "22222222-2222-4222-8222-222222222222";
const DIAGRAM = "33333333-3333-4333-8333-333333333333";
const DIAGRAM_REV = "44444444-4444-4444-8444-444444444444";

const readable = (id, type, extra = {}) => ({
  id,
  status: "ok",
  type,
  title: id,
  capabilities: [],
  documentId: DIAGRAM,
  revisionId: DIAGRAM_REV,
  ...extra,
});

const manifest = {
  story: STORY,
  revisionId: STORY_REV,
  title: "Story",
  scenes: [
    readable("architecture", "diagram"),
    readable("lens-visual", "diagram", { publicationId: "pub-1" }),
    readable("figure", "illustration"),
    readable("walkthrough", "video", {
      documentId: STORY,
      revisionId: STORY_REV,
    }),
    { id: "secret", status: "restricted", fallback: "" },
  ],
  sections: [],
  connections: [],
  routes: [],
};

test("a diagram scene is drawn live from its part, not asked of the thumbnail service", () => {
  const picture = pictures.openingScenePicture(manifest, undefined);
  const element = picture("architecture", 400);
  assert.ok(element, "the diagram scene has a picture");
  assert.equal(element.type, render.FigureCardPicture);
  assert.deepEqual(element.props.part, {
    documentId: DIAGRAM,
    revisionId: DIAGRAM_REV,
    publicationId: null,
  });
  assert.equal(element.props.lens, "technical");
});

test("a diagram is drawn in the lens its scene asks for, through its publication", () => {
  const picture = pictures.openingScenePicture(manifest, undefined, {
    "lens-visual": "visual",
  });
  const element = picture("lens-visual", 400);
  assert.equal(element.type, render.FigureCardPicture);
  assert.equal(element.props.lens, "visual");
  assert.equal(element.props.part.publicationId, "pub-1");
});

test("an illustration scene is drawn live too", () => {
  const element = pictures.openingScenePicture(manifest, undefined)(
    "figure",
    400,
  );
  assert.equal(element.type, render.FigureCardPicture);
});

test("a scene the browser cannot draw still asks the thumbnail service for this revision", () => {
  const element = pictures.openingScenePicture(manifest, undefined)(
    "walkthrough",
    400,
  );
  assert.ok(element, "the video scene has the service's picture");
  assert.notEqual(element.type, render.FigureCardPicture);
  assert.deepEqual(
    [
      element.props.documentId,
      element.props.revisionId,
      element.props.scene,
      element.props.width,
    ],
    [STORY, STORY_REV, "walkthrough", 400],
  );
});

test("a restricted scene and an unknown key get no picture", () => {
  const picture = pictures.openingScenePicture(manifest, undefined);
  assert.equal(picture("secret", 400), null);
  assert.equal(picture("missing", 400), null);
});
