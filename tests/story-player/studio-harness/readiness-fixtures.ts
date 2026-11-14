/**
 * DG-295 readiness UI fixtures: stubbed `GET /api/v1/stories/{id}/readiness` answers over the
 * every-class fixture story (tests/fixtures/stories/readiness/every-class.md), in the shape
 * server/managed/story-readiness.mjs returns (schema `StoryReadiness`), with its fix sentences.
 * The harness story is that fixture with the video's address made plain http, so the video
 * scene has two problems (no https source, no poster) as the stubbed report says.
 *
 * - `EVERY`: every class on the route that holds it; the default route Main is listed second by
 *   the server here on purpose (the list puts it first), and its rows are out of stop order
 *   (the list sorts them by stop).
 * - `AFTER_NEW_TAB`: the same report after the demo's switch to a new tab.
 * - `CLEAN`: three clean routes.
 */
import everyClass from "../../fixtures/stories/readiness/every-class.md?raw";
import type { StoryReadiness } from "../../../src/managed/story-readiness-client";

export const STORY_ID = "7c0d5e3a-1f2b-4c3d-8e9f-0a1b2c3d4e5f";
export const SOURCE_ID = "2b4d6f80-9a1c-4e3f-8b5d-7c9e1f2a3b4c";

export const READINESS_TEXT = everyClass.replace(
  "src: https://media.example/walkthrough.mp4",
  "src: http://media.example/walkthrough.mp4",
);

const base = {
  story: STORY_ID,
  title: "Readiness: every class",
  revisionId: "5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9",
  view: "revision-live" as const,
  scope: "this-device" as const,
};

const side = {
  id: "rt-side",
  title: "Side",
  default: false,
  ready: false,
  problems: [
    {
      class: "unreachable",
      cause: "empty-section",
      stop: 2,
      position: null,
      stopId: "se-empty",
      blocking: true,
      fix: "Add a scene to this section, or remove the section from the route.",
    },
  ],
};

const DEMO_ROW = {
  class: "demo-unframeable",
  cause: "refused",
  stop: 3,
  position: 3,
  sceneId: "sc-demo",
  blocking: true,
  fix: "The site refuses to be shown inside another page. Switch the stop to open in a new tab, or add a fallback picture.",
};

const mainRows = [
  // Out of stop order on purpose: the list orders by the route.
  {
    class: "over-budget",
    cause: "embeds",
    stop: 6,
    position: 7,
    sceneId: "in-big",
    blocking: true,
    fix: "The story embeds more than 60 stops and shared sections. Remove some, or split the story.",
  },
  {
    class: "unavailable",
    cause: "withdrawn",
    stop: 1,
    position: 1,
    sceneId: "sc-gone",
    blocking: true,
    fix: "The source was deleted or withdrawn. Replace the stop, remove it, or keep it as unavailable (its fallback shows).",
  },
  {
    class: "restricted",
    cause: "restricted",
    stop: 2,
    position: 2,
    blocking: true,
    fix: "You, or the people you present to, cannot read this stop's source. Ask its owner for access, or remove the stop.",
  },
  DEMO_ROW,
  {
    class: "media-missing",
    cause: "source",
    stop: 4,
    position: 4,
    sceneId: "sc-vid",
    blocking: true,
    fix: "The video has no https address yet. Add the video's link, or remove the stop.",
  },
  {
    class: "media-missing",
    cause: "poster",
    stop: 4,
    position: 4,
    sceneId: "sc-vid",
    blocking: true,
    fix: "The video has no https poster picture, so nothing shows when it cannot play. Add a poster.",
  },
  {
    class: "source-changed",
    cause: "republished",
    stop: 5,
    position: null,
    sceneId: "in-lib",
    source: SOURCE_ID,
    blocking: false,
    fix: "The shared section's source was republished since this story last saved it. Open source to see what changed, then Preview my story.",
  },
];

const clean = {
  id: "rt-clean",
  title: "Clean",
  default: false,
  ready: true,
  problems: [],
};

export const EVERY: StoryReadiness = {
  ...base,
  checkedAt: new Date().toISOString(),
  ready: false,
  routes: [
    side,
    {
      id: "rt-main",
      title: "Main",
      default: true,
      ready: false,
      problems: mainRows,
    },
    clean,
  ],
  notChecked: ["network-reach", "second-screen", "audience-devices"],
};

export const AFTER_NEW_TAB: StoryReadiness = {
  ...EVERY,
  routes: [
    side,
    {
      id: "rt-main",
      title: "Main",
      default: true,
      ready: false,
      problems: mainRows.filter((row) => row !== DEMO_ROW),
    },
    clean,
  ],
};

export const CLEAN: StoryReadiness = {
  ...base,
  checkedAt: new Date().toISOString(),
  ready: true,
  routes: [
    { ...side, ready: true, problems: [] },
    { id: "rt-main", title: "Main", default: true, ready: true, problems: [] },
    clean,
  ],
  notChecked: ["network-reach", "second-screen", "audience-devices"],
};

/** Only the restricted row, as a second principal without access sees the scene. */
export const RESTRICTED_ONLY: StoryReadiness = {
  ...EVERY,
  routes: [
    {
      id: "rt-main",
      title: "Main",
      default: true,
      ready: false,
      problems: mainRows.filter((row) => row.class === "restricted"),
    },
  ],
};

const LONG_NAMES = [
  "Regional sales leadership walkthrough for the quarterly business review",
  "Onboarding",
  "Partner enablement: integration architecture, data residency and support model",
  "Short",
  "Executive summary with the customer's own numbers and the renewal timeline",
  "Supportability",
];

/**
 * Many routes with long names, as a story with a route per audience reads: the default route
 * first, then six more, some with a problem and some clean. Their ids are not in the harness
 * story, so the list names them by the report's titles.
 */
export const MANY_ROUTES: StoryReadiness = {
  ...EVERY,
  routes: [
    ...LONG_NAMES.map((title, index) => ({
      id: `rt-audience-${index + 1}`,
      title,
      default: false,
      ready: index % 2 === 1,
      problems:
        index % 2 === 1
          ? []
          : [{ ...mainRows[1]!, stop: index + 1, position: index + 1 }],
    })),
    {
      id: "rt-main",
      title: "Main",
      default: true,
      ready: false,
      problems: mainRows.filter((row) => row.class === "unavailable"),
    },
  ],
};
