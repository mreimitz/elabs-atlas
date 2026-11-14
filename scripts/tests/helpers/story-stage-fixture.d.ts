/** Types for the read-only pilot fixture consumed by the browser regression harness. */
declare module "*tests/fixtures/story-player/slide-scene.mjs" {
  export function pilotSlideManifest(
    slides: readonly {
      id: string | null;
      title?: string | null;
      beats: number;
    }[],
    options?: { draft?: readonly string[] | true },
  ): import("../../../src/story-player/manifest").StoryManifest;
}
