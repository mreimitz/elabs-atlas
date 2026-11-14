/** The author-visible scene, read only; selection never changes content. */
import { storyEditorStore } from "../../story-editor/store";
import { studioState } from "../../story-studio/studio-store";
export function storyPresentationSelection(path: string): { scene?: string } {
  const editor = storyEditorStore.get();
  const selected =
    editor.surface === "map"
      ? studioState(path).selection
      : editor.stories[path]?.presented.slideId;
  return selected ? { scene: selected } : {};
}
