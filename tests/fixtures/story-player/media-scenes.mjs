/**
 * DG-290b: one story manifest holding every media scene kind and every placeholder kind, with the
 * authored entry state of each scene (the envelope's `ref`, `alt`, `src`, `poster`, `caption`;
 * docs/story-envelope.md §4) beside it, because the DG-288 manifest carries no entry state (the
 * adapters take it as `SceneEntryState`, `src/story-player/adapter.ts`). Readable scenes carry
 * DG-288's `status: "ok"` (lead ruling L-010) and a document and revision: the source document's
 * for a picture or an excerpt, the story document's for a demo or a video. Shared by the Node test
 * (scripts/tests/story-media-adapter.test.mjs) and the browser harness
 * (tests/story-player/media-harness/).
 *
 * `outside` is where the outside pages live: `demo` and `video` are two different https origins
 * (the browser test serves both from one local server on two host names).
 */

export const MEDIA_STORY_ID = "media-story";

/** Canonical ids (the hosted client refuses anything else). */
export const IDS = Object.freeze({
  imageDocument: "00000000-0000-4000-8000-000000002901",
  imageRevision: "00000000-0000-4000-8000-000000002902",
  imageAsset: "00000000-0000-4000-8000-000000002903",
  excerptDocument: "00000000-0000-4000-8000-000000002904",
  excerptRevision: "00000000-0000-4000-8000-000000002905",
  otherDocument: "00000000-0000-4000-8000-000000002906",
  storyDocument: "00000000-0000-4000-8000-000000002907",
  storyRevision: "00000000-0000-4000-8000-000000002908",
});

/** An image already in Atlas: the demo poster's only allowed kind (owner decision 2026-11-06). */
export const ATLAS_POSTER = `/api/v1/assets/${IDS.imageAsset}/content?revisionId=${IDS.imageRevision}`;

const lines = (...parts) => parts.join("\n");

/**
 * The excerpt's source document (the DG-147 test's shape): the scene names `secrets`, an
 * `:::internal` section, so the excerpt must keep its Internal mark. The section also links
 * another document, which is drawn as a link and never resolved.
 */
export const EXCERPT_TEXT = lines(
  "---",
  "kind: note",
  "---",
  "# Guide {#guide}",
  "",
  "Guide intro words.",
  "",
  "## Setup {#setup}",
  "",
  "Setup words.",
  "",
  ":::internal",
  "## Secrets {#secrets}",
  "",
  "Internal words about the rollout.",
  "",
  `See [the other guide](ws/${IDS.otherDocument}) for the rest.`,
  ":::",
  "",
  "## Later {#later}",
  "",
  "Later words.",
  "",
);

export const EXCERPT_TITLE = "Rollout guide";

/** The scenes in route order; `entries` holds their authored entry state. */
export function mediaScenes(outside = {}) {
  const demo = outside.demo ?? "https://demo.example.test";
  const video = outside.video ?? "https://video.example.test";
  const show = ["show", "open-in-atlas"];
  const scenes = [
    {
      id: "picture",
      status: "ok",
      type: "image",
      title: "Platform overview",
      explanation: "The platform at a glance.",
      fallback: "A picture of the platform.",
      capabilities: show,
      documentId: IDS.imageDocument,
      revisionId: IDS.imageRevision,
    },
    {
      id: "excerpt",
      status: "ok",
      type: "document-excerpt",
      title: EXCERPT_TITLE,
      fallback: "The rollout section of the guide.",
      capabilities: show,
      documentId: IDS.excerptDocument,
      revisionId: IDS.excerptRevision,
    },
    {
      id: "demo",
      status: "ok",
      type: "demo",
      title: "Live dashboard",
      fallback: "The dashboard shows orders per region.",
      capabilities: show,
      documentId: IDS.storyDocument,
      revisionId: IDS.storyRevision,
    },
    {
      id: "demo-refused",
      status: "ok",
      type: "demo",
      title: "Partner portal",
      fallback: "The partner portal lists open requests.",
      capabilities: show,
      documentId: IDS.storyDocument,
      revisionId: IDS.storyRevision,
    },
    {
      id: "demo-never",
      status: "ok",
      type: "demo",
      title: "Slow report",
      fallback: "The report shows last month's totals.",
      capabilities: show,
      documentId: IDS.storyDocument,
      revisionId: IDS.storyRevision,
    },
    {
      id: "video",
      status: "ok",
      type: "video",
      title: "Walkthrough",
      explanation: "A short walkthrough of the checkout.",
      fallback: "The walkthrough shows the checkout in three steps.",
      capabilities: show,
      documentId: IDS.storyDocument,
      revisionId: IDS.storyRevision,
    },
    {
      id: "hidden",
      status: "ok",
      type: "image",
      title: "Hidden title that must never show",
      fallback: "Ask the owner.",
      capabilities: [],
      documentId: IDS.imageDocument,
      revisionId: IDS.imageRevision,
    },
    { id: "restricted", status: "restricted", fallback: "Ask the owner." },
    { id: "withdrawn", status: "withdrawn", fallback: "Ask the owner." },
    { id: "missing", status: "missing", fallback: "Ask the owner." },
  ];
  const entries = {
    picture: { ref: `ws/${IDS.imageDocument}`, alt: "Three boxes in a row." },
    excerpt: { ref: `ws/${IDS.excerptDocument}#section:secrets` },
    // No poster: the plain title-and-site card.
    demo: { ref: `${demo}/demo` },
    // An outside poster is ignored: the demo's site is never asked for it.
    "demo-refused": { ref: `${demo}/refuse`, poster: `${demo}/poster.png` },
    // A poster already in Atlas is shown, on the card and in the fallback.
    "demo-never": { ref: `${demo}/never`, poster: ATLAS_POSTER },
    video: {
      src: `${video}/clip.webm`,
      poster: `${video}/poster.png`,
      caption: `${video}/captions.vtt`,
    },
    hidden: { ref: `ws/${IDS.imageDocument}`, alt: "Never shown." },
  };
  return { scenes, entries };
}

/** The story manifest (DG-289 shape): one main route through every scene, one detour. */
export function mediaManifest(outside = {}) {
  const { scenes, entries } = mediaScenes(outside);
  const stops = scenes.map((scene) => scene.id);
  return {
    manifest: {
      story: MEDIA_STORY_ID,
      title: "Media scenes",
      resolvedAt: "2026-11-06T00:00:00.000Z",
      scenes: [
        ...scenes,
        {
          id: "detail",
          status: "ok",
          type: "document-excerpt",
          title: "Detail",
          fallback: "A detail.",
          capabilities: ["show"],
          documentId: IDS.excerptDocument,
          revisionId: IDS.excerptRevision,
        },
      ],
      sections: [],
      routes: [{ id: "main", title: "Main", default: true, stops }],
      connections: [
        {
          id: "video-detail",
          from: "video",
          to: "detail",
          meaning: "explore",
          label: "More detail",
        },
      ],
      diagnostics: [],
    },
    entries: {
      ...entries,
      detail: { ref: `ws/${IDS.excerptDocument}#section:setup` },
    },
  };
}
