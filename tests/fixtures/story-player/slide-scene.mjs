/**
 * DG-223b fixture: a slide-only story manifest over the pilot deck, and the renderer-chrome
 * probe, shared by the slide adapter's unit test (scripts/tests/story-slide-adapter.test.mjs),
 * its browser check (scripts/tests/story-slide-browser.mjs, harness adapter.html) and DG-291's
 * audience-window test.
 *
 * The manifest has the shape `src/story-player/manifest.ts` reads. Every presented pilot slide
 * is one scene keyed by its slide id; the main route runs s-cover … s-end; s-legal and s-barc are
 * side trips (Explore) from s-missing and s-end, so Return has something to come back from.
 *
 * A slide without a title (the pilot's closing slide) is named "Slide <n>" by its position.
 *
 * `revisionKind` ("draft" | "publication") on a scene entry is the field the slide adapter reads
 * for the draft-versus-publication banner (P37). manifest.ts has no such field yet; DG-288 owns
 * the producer and is asked to add it (or name it differently, and the adapter follows).
 */

/** The pilot's main route, in order. */
export const PILOT_MAIN_ROUTE = [
  "s-cover",
  "s-value",
  "s-missing",
  "s-layer",
  "s-yours",
  "s-different",
  "s-end",
];

/** The side trips: [from, to, label]. */
export const PILOT_DETOURS = [
  ["s-missing", "s-legal", "Legal disclaimer"],
  ["s-end", "s-barc", "Performance"],
];

/**
 * The slide-only manifest. `slides`: the presented deck as `{ id, title, beats }` (from
 * `deckSlides` and `slideTitle`). `draft`: scene ids shown as drafts (`true`: every scene).
 */
export function pilotSlideManifest(slides, { draft = [] } = {}) {
  const drafts = draft === true ? null : new Set(draft);
  const ids = new Set(slides.map((s) => s.id));
  for (const id of [...PILOT_MAIN_ROUTE, ...PILOT_DETOURS.map((d) => d[1])])
    if (!ids.has(id)) throw new Error(`pilot slide ${id} is not presented`);
  return {
    story: "pilot-slides",
    title: "Pilot slides",
    revisionId: "pilot-slides-r1",
    resolvedAt: "2026-11-06T00:00:00.000Z",
    scenes: slides.map((s, i) => ({
      id: s.id,
      status: "ok", // a readable scene (DG-288 manifest)
      type: "slide",
      title: s.title ?? `Slide ${i + 1}`,
      beats: s.beats,
      explanation: `Slide ${i + 1} of the pilot deck.`,
      fallback: `${s.title ?? `Slide ${i + 1}`}.`,
      revisionKind: drafts === null || drafts.has(s.id) ? "draft" : "publication",
    })),
    sections: [],
    routes: [
      { id: "rt-main", title: "Main", default: true, stops: PILOT_MAIN_ROUTE },
    ],
    connections: PILOT_DETOURS.map(([from, to, label]) => ({
      id: `cn-${from.slice(2)}-${to.slice(2)}`,
      from,
      to,
      meaning: "explore",
      label,
      via: null,
    })),
    diagnostics: [],
  };
}

/**
 * Renderer chrome a hosted slide scene must not draw (acceptance addition 3): controls, a
 * progress bar, anything focusable by Tab. Checked inside the stage's shadow root and in the
 * scene's own light DOM (the banner is a note, not a control).
 */
export const RENDERER_CHROME_SELECTOR =
  'button, input, select, progress, [role="progressbar"], [role="button"], [aria-controls], [tabindex]:not([tabindex="-1"]), a[href]:not([tabindex="-1"])';
