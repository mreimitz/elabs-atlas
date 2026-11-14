/**
 * DG-290a fixture: a story manifest over the diagram and illustration scene adapters, shared by
 * the adapters' unit test (scripts/tests/story-canvas-adapter.test.mjs) and their browser check
 * (scripts/tests/story-canvas-browser.mjs, harness tests/story-player/canvas-harness/).
 *
 * The pilot diagram is tests/fixtures/stories/scene-walkthrough.yaml (four walkthrough steps,
 * callouts on the last three); the illustration is
 * tests/fixtures/story-player/scene-illustration.yaml (four DG-174 steps). One beat per step,
 * beat 0 = step 0, beat ids = the steps' authored ids.
 *
 * Main route: diagram, illustration, a restricted placeholder, a readable diagram the reader may
 * see only as its fallback, one with neither. With `placeholderAfterDiagram` the placeholder
 * stands between the diagram and the illustration, so the diagram has a neighbour that is not a
 * canvas scene (criterion 11's timing of a canvas scene coming back after one). Side trips (Explore), so Return has something to
 * come back from: the diagram to the aside (an illustration), the illustration to the detour (a
 * diagram).
 *
 * Shape: the DG-288 producer's (scene `capabilities`, `documentId`, `revisionId`, `revisionKind`,
 * `fragment`, `notes`), with DG-288's readable status "ok" (lead ruling L-010).
 */

/** DG-288's readable status (lead ruling L-010). */
export const READABLE_STATUS = "ok";

export const CANVAS_SCENE_IDS = {
  diagram: "sc-diagram",
  illustration: "sc-illustration",
  aside: "sc-aside",
  detour: "sc-detour",
  restricted: "sc-restricted",
  fallbackOnly: "sc-hidden",
  none: "sc-sealed",
};

/** Document ids for the managed paths (`atlas:managed:<id>`) the harness loads the YAML under. */
export const CANVAS_SCENE_DOCUMENTS = {
  diagram: "0b6a3c2e-5d1f-4a8e-9c7b-2f4e6d8a1c30",
  illustration: "6f1d2a4b-3c5e-4b7a-8d9f-1e2c3b4a5d60",
};

/** Which fixture each readable scene draws. */
export const CANVAS_SCENE_SOURCES = {
  [CANVAS_SCENE_IDS.diagram]: "diagram",
  [CANVAS_SCENE_IDS.illustration]: "illustration",
  [CANVAS_SCENE_IDS.aside]: "illustration",
  [CANVAS_SCENE_IDS.detour]: "diagram",
  [CANVAS_SCENE_IDS.fallbackOnly]: "diagram",
  [CANVAS_SCENE_IDS.none]: "diagram",
};

const DIAGRAM_BEATS = ["st-ways", "st-app", "st-asst", "st-engine"];
const ILLUSTRATION_BEATS = ["st-ask", "st-search", "st-prompt", "st-answer"];

const diagramScene = (id, patch = {}) => ({
  id,
  status: READABLE_STATUS,
  type: "diagram",
  title: "Two paths into the engine",
  beats: DIAGRAM_BEATS.length,
  beatIds: DIAGRAM_BEATS,
  explanation:
    "People reach the engine through the app or through the assistant; both pass the gateway.",
  notes: "Presenter notes: never shown to the reader.",
  fallback: "Two paths, the app and the assistant, meet at the gateway.",
  capabilities: ["show", "open-in-atlas"],
  documentId: CANVAS_SCENE_DOCUMENTS.diagram,
  revisionId: "rev-diagram-1",
  revisionKind: "publication",
  fragment: null,
  ...patch,
});

const illustrationScene = (id, patch = {}) => ({
  id,
  status: READABLE_STATUS,
  type: "illustration",
  title: "Grounded answers",
  beats: ILLUSTRATION_BEATS.length,
  beatIds: ILLUSTRATION_BEATS,
  explanation:
    "A question is matched against the documents before the model writes the answer.",
  notes: "Presenter notes: never shown to the reader.",
  fallback: "Ask, search the documents, prompt the model, answer.",
  capabilities: ["show", "open-in-atlas"],
  documentId: CANVAS_SCENE_DOCUMENTS.illustration,
  revisionId: "rev-illustration-1",
  revisionKind: "publication",
  fragment: null,
  ...patch,
});

/** The canvas story manifest. */
export function canvasSceneManifest({ placeholderAfterDiagram = false } = {}) {
  const ids = CANVAS_SCENE_IDS;
  return {
    story: "canvas-scenes",
    title: "Canvas scenes",
    revisionId: "canvas-scenes-r1",
    resolvedAt: "2026-11-06T00:00:00.000Z",
    scenes: [
      diagramScene(ids.diagram),
      illustrationScene(ids.illustration),
      illustrationScene(ids.aside, { title: "Grounded answers, aside" }),
      diagramScene(ids.detour, { title: "Two paths, a detour" }),
      {
        id: ids.restricted,
        status: "restricted",
        fallback: "This part of the story is not shared with you.",
      },
      diagramScene(ids.fallbackOnly, {
        title: "A diagram you may not open",
        capabilities: ["open-in-atlas"],
        fallback: "Ask the author for access to see this drawing.",
      }),
      diagramScene(ids.none, {
        title: "A sealed diagram",
        capabilities: [],
        fallback: undefined,
      }),
    ],
    sections: [],
    routes: [
      {
        id: "rt-main",
        title: "Main",
        default: true,
        stops: placeholderAfterDiagram
          ? [
              ids.diagram,
              ids.restricted,
              ids.illustration,
              ids.fallbackOnly,
              ids.none,
            ]
          : [
              ids.diagram,
              ids.illustration,
              ids.restricted,
              ids.fallbackOnly,
              ids.none,
            ],
      },
    ],
    connections: [
      {
        id: "cn-diagram-aside",
        from: ids.diagram,
        to: ids.aside,
        meaning: "explore",
        label: "How answers stay grounded",
        via: null,
      },
      {
        id: "cn-illustration-detour",
        from: ids.illustration,
        to: ids.detour,
        meaning: "explore",
        label: "Where the question came from",
        via: null,
      },
    ],
    diagnostics: [],
  };
}
