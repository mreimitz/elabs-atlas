/**
 * DG-365: the pictures and diagrams the Slides view's Insert menu offers (`FindAssets`), from the
 * same lists the story map's chooser reads (`findStudioAssets`): the person's own drafts, the
 * shared drafts and the published library, every one a document the server let them read. A
 * picture is an Image asset, a diagram a diagram or a component; each is written as `ws/<id>`.
 */
import type { FindAssets, FoundAsset } from "../story-editor/insert-menu";
import { findStudioAssets, type StudioReads } from "./story-section-library";

/** The finder over `reads`; a list that cannot be read offers nothing (the author may type). */
export function slideAssetFinder(reads: StudioReads): FindAssets {
  return async (kind) => {
    const wanted = kind === "picture" ? "image" : "diagram";
    const found = await findStudioAssets(
      reads,
      "",
      new AbortController().signal,
    );
    return found.flatMap((asset): FoundAsset[] =>
      asset.type === wanted && asset.access === "available"
        ? [{ ref: `ws/${asset.id}`, name: asset.title }]
        : [],
    );
  };
}
