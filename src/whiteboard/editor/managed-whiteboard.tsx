/**
 * DG-534: the whiteboard page's body in the hosted app. An author in edit mode gets the editor on
 * the text the managed editing loop holds (the plain-text store a whiteboard lives in): each
 * command's text goes back there, and the loop saves it with its retry key. Everyone else, and an
 * author in view mode, gets the read-only view of the same text, so Done shows the edited board
 * at once, before the save is acknowledged.
 *
 * Save states (the item's States table): a failed save and a stale save keep the editor, so the
 * board stays editable and its undo history is kept; the page's banners above the canvas offer
 * Try again, or Compare, Keep mine and Use theirs ("Use theirs" replaces the held text, and the
 * editor clears its history for any text that is not its own). When the server stops the editing
 * (access withdrawn, the board gone), the canvas turns read-only in place: the view shows the
 * held text, so nothing on screen is discarded and "Download a copy" saves exactly that.
 */
import { useSyncExternalStore } from "react";
import { managedPath } from "../../state/managed-path";
import {
  markdownTextActions,
  markdownTextStore,
  useManagedEditing,
} from "../../managed/editing/use-managed-editing";
import { WhiteboardView } from "../whiteboard-view";
import { WhiteboardEditor } from "./whiteboard-editor";

const heldText = () => markdownTextStore.get().text;
const heldPath = () => markdownTextStore.get().path;

const setText = (text: string) => markdownTextActions.setText(text);

export function ManagedWhiteboard({
  path,
  savedText,
  highestRetiredIds,
  editing,
  title,
  onRetry,
}: {
  /** The page's document path; the held text is used only while it is this board's. */
  path: string;
  /** The head revision's text, shown until the held text is this board's. */
  savedText: string;
  /** DG-534: the head's highest deleted ID per prefix; new IDs are numbered above them. */
  highestRetiredIds?: readonly string[];
  /** Edit mode on a board this person may write. */
  editing: boolean;
  title?: string;
  onRetry?: () => void;
}) {
  const text = useSyncExternalStore(markdownTextStore.subscribe, heldText);
  const shown = useSyncExternalStore(markdownTextStore.subscribe, heldPath);
  // "Editing stopped." for this board: the server refused its save for good.
  const stopped = useManagedEditing(
    (s) =>
      s.status.kind === "read-only" &&
      s.documentId !== null &&
      managedPath(s.documentId) === path,
  );
  const held = shown === path;
  if (editing && held && !stopped)
    return (
      <WhiteboardEditor
        text={text}
        onChange={setText}
        title={title}
        cameraKey={path}
        retiredIds={highestRetiredIds}
        savedText={savedText}
      />
    );
  return (
    <WhiteboardView
      state={{ status: "ready", text: held ? text : savedText }}
      onRetry={onRetry}
      cameraKey={path}
    />
  );
}
