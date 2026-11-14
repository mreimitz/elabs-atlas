/**
 * DG-296 follow-up pilot: the shape of scripts/tests/story-follow-up-session.test.mjs, with
 * document ids for ids. A main route of eleven stops (the tenth a shared section from another
 * story, one scene) and a three-scene Explore detour from the fourth stop. Every slide carries a
 * presenter note, which must never reach the follow-up.
 */
import type { StoryManifest } from "../../../src/story-player/manifest";
import type { ExploreStoryInfo } from "../../../src/story-player/explore/explore-model";

export const STORY = "00000000-0000-4000-8000-0000000000a1";
export const SOURCE = "00000000-0000-4000-8000-0000000000b2";
const pad = (n: number) => String(n).padStart(2, "0");

const slide = (id: string, title: string, documentId = STORY) => ({
  id,
  status: "ok" as const,
  type: "slide" as const,
  title,
  capabilities: ["show"],
  documentId,
  revisionId: "rev",
  notes: `Presenter note for ${title}: never in the follow-up.`,
});

export function followUpPilot(): StoryManifest {
  const top = Array.from({ length: 11 }, (_, i) => `s-${pad(i + 1)}`).filter(
    (k) => k !== "s-10",
  );
  const detour = ["d-1", "d-2", "d-3"];
  return {
    story: STORY,
    title: "Contoso: AI analysis",
    revisionId: "rev",
    resolvedAt: "2026-11-06T09:00:00Z",
    scenes: [
      ...top.map((k) => slide(k, `Scene ${k.slice(2)}`)),
      slide("in-sec/s-sec", "Security baseline", SOURCE),
      ...detour.map((k) => slide(k, `Detour ${k.slice(2)}`)),
    ],
    sections: [
      {
        id: "in-sec",
        status: "ok",
        title: "Security",
        parent: null,
        scenes: ["in-sec/s-sec"],
        details: [],
        complete: null,
        documentId: SOURCE,
        revisionId: "rev-src",
      },
    ],
    routes: [
      {
        id: "rt-main",
        title: "Main story",
        default: true,
        stops: Array.from({ length: 11 }, (_, i) =>
          i === 9 ? "in-sec" : `s-${pad(i + 1)}`,
        ),
      },
    ],
    connections: [
      {
        id: "c-detour",
        from: "s-04",
        to: "d-1",
        meaning: "explore",
        label: "Security deep dive",
        via: null,
      },
      {
        id: "c-d12",
        from: "d-1",
        to: "d-2",
        meaning: "continue",
        label: "",
        via: null,
      },
      {
        id: "c-d23",
        from: "d-2",
        to: "d-3",
        meaning: "continue",
        label: "",
        via: null,
      },
    ],
    diagnostics: [],
  } as unknown as StoryManifest;
}

export const followUpInfo: ExploreStoryInfo = {
  promise:
    "Where decisions wait for data, and one change that removes the wait.",
  routes: {
    "rt-main": {
      audience: "business leads",
      takeaway: "Decisions wait on data handling, not on analysis.",
    },
  },
};
