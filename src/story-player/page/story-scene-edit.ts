/**
 * DG-364: Edit from a scene in the player opens that scene in the editor, and Done returns to the
 * same scene.
 *
 * The player cannot open the editor itself: the editor lives on the story's document page. So
 * "Edit this slide" (E) records which scene it came from, then goes to the story's authoring
 * address (`studioHref`, `#m/doc/<id>&edit-story`, only offered to a person who may edit). The
 * document page takes the record when it opens the editor (`takeSceneEdit`): a slide scene opens
 * in the slide editor on that slide, any other scene is selected on the story map. When the
 * person chooses Done, the page asks for the scene to return to (`takeSceneReturn`) and reads
 * the story at it (`#story/<id>/<scene>`) instead of the storyline page.
 *
 * Kept per tab and per account in memory only, like the launch context (`story-launch.ts`): a
 * reload or another account forgets it, and the page then behaves as it always did.
 */
import {
  currentStorageAccount,
  onStorageAccount,
} from "../../managed/account-storage";

/** Which editor a scene opens in. */
export type SceneEditor = "slide" | "map";

export interface SceneEdit {
  /** The scene's source id (a slide's `id`, the map card's id). */
  readonly sceneId: string;
  readonly editor: SceneEditor;
}

interface Held extends SceneEdit {
  readonly account: string | null;
  /** The scene part of the reader's hash (`<scene>[/<beat>]`), where Done returns. */
  readonly at: string;
}

/** Asked for, not yet opened by the editor. */
const asked = new Map<string, Held>();
/** Opened in the editor, waiting for Done. */
const editing = new Map<string, Held>();
onStorageAccount(() => {
  asked.clear();
  editing.clear();
});

/** The scene part of a story hash (`#story/<id>/<at>&…`), or null on the storyline page. */
export function sceneAtOf(hash: string, storyId: string): string | null {
  const [head = ""] = hash.replace(/^#/, "").split("&");
  const prefix = `story/${storyId}/`;
  return head.startsWith(prefix) && head.length > prefix.length
    ? head.slice(prefix.length)
    : null;
}

/** Records the scene and opens the editor at `href` (the story's authoring address). */
export function editSceneFromPlayer(
  storyId: string,
  edit: SceneEdit & { readonly at: string },
  href: string,
): void {
  editing.delete(storyId);
  asked.set(storyId, { ...edit, account: currentStorageAccount() });
  window.location.hash = href;
}

/** The scene the editor should open for `storyId`, once; it is then held for Done. */
export function takeSceneEdit(storyId: string): SceneEdit | null {
  const held = asked.get(storyId);
  asked.delete(storyId);
  if (!held || held.account !== currentStorageAccount()) return null;
  editing.set(storyId, held);
  return { sceneId: held.sceneId, editor: held.editor };
}

/** Where Done returns for `storyId` (`<scene>[/<beat>]`), once; null without a scene edit. */
export function takeSceneReturn(storyId: string): string | null {
  const held = editing.get(storyId);
  editing.delete(storyId);
  return held && held.account === currentStorageAccount() ? held.at : null;
}
