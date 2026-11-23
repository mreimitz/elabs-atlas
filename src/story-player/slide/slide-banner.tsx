/**
 * DG-223b: the draft-versus-publication banner of a slide scene (P37: editors may present
 * the version currently open, subject to access). It is a property of the scene, drawn by the scene
 * adapter above the slide when its caller asks: the print view does; the player (reader,
 * presenter, audience window) does not, since its document bar shows draft state (DG-412). A
 * publication draws nothing; the page identifies the viewed version.
 *
 * The status comes from the manifest's scene entry (`revisionKind`, see `slide-adapter.ts`).
 */
import { Badge, Text } from "@elabs-ai/components-ui";
import type { ReadableScene } from "../manifest";

/** Which revision a scene shows: an editor's draft, or a publication. */
export type SceneRevisionKind = "draft" | "publication";

export const SLIDE_BANNER_LABELS = {
  draft: "Draft",
  draftHint: "This version has unpublished changes.",
} as const;

/**
 * The revision a manifest scene shows. Consumer reading until DG-288 names the field: the
 * optional `revisionKind` of the scene entry; a scene without it is a publication (the manifest
 * a reader gets holds publications only).
 */
export function sceneRevisionKind(scene: ReadableScene): SceneRevisionKind {
  const kind = (scene as { revisionKind?: unknown }).revisionKind;
  return kind === "draft" ? "draft" : "publication";
}

/** The banner, or nothing for a publication. */
export function SlideSceneBanner({ kind }: { kind: SceneRevisionKind }) {
  if (kind !== "draft") return null;
  return (
    <div
      role="note"
      data-slot="slide-scene-banner"
      data-revision="draft"
      className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-1.5"
    >
      <Badge variant="secondary">{SLIDE_BANNER_LABELS.draft}</Badge>
      <Text as="span" variant="caption" tone="muted">
        {SLIDE_BANNER_LABELS.draftHint}
      </Text>
    </div>
  );
}
