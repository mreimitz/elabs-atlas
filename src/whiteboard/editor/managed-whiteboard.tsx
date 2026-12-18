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
 *
 * DG-536: an image still on its way is not in that text and goes with the editor, so a move to
 * another page asks first, in the page's leave dialog (`leave-dialog.tsx`). When the server stops the
 * editing, a note over the read-only board says that it was not added.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { armLeaveGuard } from "../../managed/block-form-guard";
import {
  parseRoute,
  readWhiteboardScope,
  useRoute,
  writeWhiteboardScope,
  type WhiteboardScope,
} from "../../routes/use-hash";
import { modeActions } from "../../shell/mode-store";
import { managedClient } from "../../managed/store";
import { withDeadline } from "../../managed/timed-loader";
import { uploadCount, uploadsPending } from "../../state/document-uploads";
import { managedDocumentId, managedPath } from "../../state/managed-path";
import {
  markdownTextActions,
  markdownTextStore,
  useManagedEditing,
} from "../../managed/editing/use-managed-editing";
import { BoardPageContext, type BoardPage } from "../board-page";
import { BoardExportDialog } from "../export/board-export-dialog";
import { partUsesReader } from "../part-uses";
import { WhiteboardView } from "../whiteboard-view";
import { NOTE, NOTES } from "./board-note";
import { readClip } from "./board-clip";
import { EDITOR_LABELS } from "./editor-labels";
import { managedBoardAssets } from "./managed-board-assets";
import { managedBoardClips } from "./managed-board-clips";
import { managedBoardImages } from "./managed-board-images";
import { WhiteboardEditor } from "./whiteboard-editor";

const heldText = () => markdownTextStore.get().text;
const heldPath = () => markdownTextStore.get().path;

const setText = (text: string) => markdownTextActions.setText(text);

/** Whether the page at `hash` keeps this board's editor. */
function keepsEditor(hash: string, path: string): boolean {
  const route = parseRoute(hash);
  return (
    route.kind === "doc" &&
    route.path === path &&
    !route.present &&
    !route.canvasOnly
  );
}

function useUploadsLeaveGuard(path: string, armed: boolean): void {
  const route = useRoute();
  useEffect(() => {
    if (!armed) return;
    const guard = armLeaveGuard({
      win: window,
      here: window.location.hash,
      within: (target) => keepsEditor(target, path),
      dirty: () => uploadsPending(path) !== null,
      ask: (target) => modeActions.askLeave(path, target),
    });
    return () => guard.disarm();
    // The address to stay on is the one shown now.
  }, [path, armed, route]);
}

/**
 * DG-541: what the view and the editor need to link to a spot on this board and to comment on it.
 * The linked spot is there until the board has moved to it; another link brings the next one.
 */
function useBoardPageValue(
  path: string,
  title: string | undefined,
  scope: WhiteboardScope | undefined,
  onShare: (() => void) | undefined,
): BoardPage {
  // The page gives a new function with every render.
  const share = useRef(onShare);
  useEffect(() => {
    share.current = onShare;
  });
  const shares = onShare !== undefined;
  const part = scope ? writeWhiteboardScope(scope) : null;
  const [arrived, setArrived] = useState<string | null>(null);
  if (part === null && arrived !== null) setArrived(null);
  const uses = useMemo(() => {
    const id = managedDocumentId(path);
    if (!id) return undefined;
    return partUsesReader((name, cursor) =>
      withDeadline((signal) =>
        managedClient().usedIn(id, { part: name, cursor, limit: 100, signal }),
      ),
    );
  }, [path]);
  return useMemo(
    () => ({
      path,
      title,
      // Read from its words: the route is a new object with every change of the address.
      scope:
        part === null || part === arrived ? null : readWhiteboardScope([part]),
      onArrived: () => setArrived(part),
      ...(shares ? { onShare: () => share.current?.() } : {}),
      uses,
    }),
    [path, title, part, arrived, shares, uses],
  );
}

/**
 * DG-542: objects copied from a board and pasted on the read-only view are refused in words, and
 * nothing is written: an author is pointed to Edit, anyone else told the board is view only.
 */
function useViewPasteRefusal(active: boolean, canEdit: boolean): string | null {
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onPaste = (event: ClipboardEvent) => {
      const focused = document.activeElement;
      if (
        event.defaultPrevented ||
        focused?.matches("input, textarea, [contenteditable]") ||
        !(
          focused === null ||
          focused === document.body ||
          focused.closest('[data-slot="whiteboard-page"]')
        ) ||
        !readClip(event.clipboardData)
      )
        return;
      event.preventDefault();
      setRefused(canEdit ? EDITOR_LABELS.viewMode : EDITOR_LABELS.viewOnly);
      clearTimeout(timer);
      timer = setTimeout(() => setRefused(null), REFUSAL_MS);
    };
    document.addEventListener("paste", onPaste);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("paste", onPaste);
    };
  }, [active, canEdit]);
  return active ? refused : null;
}

/** How long the refusal of a paste on the view stays. */
const REFUSAL_MS = 6000;

export function ManagedWhiteboard({
  path,
  savedText,
  highestRetiredIds,
  editing,
  canEdit = false,
  title,
  onRetry,
  scope,
  places = true,
  onShare,
}: {
  /** The page's document path; the held text is used only while it is this board's. */
  path: string;
  /** The head revision's text, shown until the held text is this board's. */
  savedText: string;
  /** DG-534: the head's highest deleted ID per prefix; new IDs are numbered above them. */
  highestRetiredIds?: readonly string[];
  /** Edit mode on a board this person may write. */
  editing: boolean;
  /** DG-542: this person could edit the board here (Edit would open the editor). */
  canEdit?: boolean;
  title?: string;
  onRetry?: () => void;
  /** DG-541: the spot on the board the address names. */
  scope?: WhiteboardScope;
  /** Whether links and comments belong here (not in a presentation or a bare preview). */
  places?: boolean;
  /** Shows who can open a link to a place on this board. */
  onShare?: () => void;
}) {
  const boardPage = useBoardPageValue(path, title, scope, onShare);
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
  const assets = useMemo(
    () => managedBoardAssets(managedDocumentId(path)),
    [path],
  );
  // DG-536: image files go into this board's own Media.
  const images = useMemo(() => {
    const id = managedDocumentId(path);
    return id ? managedBoardImages(id) : undefined;
  }, [path]);
  const boardId = managedDocumentId(path) ?? undefined;
  // DG-542: a paste of copied objects is checked with the server, pictures go into this Media.
  const clips = useMemo(
    () => (boardId ? managedBoardClips(boardId, images) : undefined),
    [boardId, images],
  );
  const edits = editing && held && !stopped;
  // The images that were on their way when the editor went without asking (the access is gone, the
  // window is too narrow to edit): read in the render that takes it away, while it still knows
  // them. After "Leave" they have been stopped already, and nothing is left to say.
  const [lost, setLost] = useState({ path, edits, images: 0 });
  if (lost.path !== path || lost.edits !== edits)
    setLost({
      path,
      edits,
      images: lost.path === path && !edits ? uploadCount(path) : 0,
    });
  useUploadsLeaveGuard(path, edits);
  const refused = useViewPasteRefusal(!edits, canEdit);
  // DG-542: the export dialog's preview draws the board as it is on screen.
  const exportDialog =
    places && boardId ? (
      <BoardExportDialog
        boardId={boardId}
        text={edits || held ? text : savedText}
      />
    ) : null;
  if (edits)
    return (
      <BoardPageContext.Provider value={places ? boardPage : null}>
        <WhiteboardEditor
          text={text}
          onChange={setText}
          title={title}
          cameraKey={path}
          retiredIds={highestRetiredIds}
          savedText={savedText}
          assets={assets}
          images={images}
          boardId={boardId}
          clips={clips}
        />
        {exportDialog}
      </BoardPageContext.Provider>
    );
  return (
    <BoardPageContext.Provider value={places ? boardPage : null}>
      <WhiteboardView
        state={{ status: "ready", text: held ? text : savedText }}
        onRetry={onRetry}
        cameraKey={path}
      />
      {exportDialog}
      {lost.images > 0 || refused ? (
        <div className={NOTES}>
          {lost.images > 0 ? (
            <p data-slot="whiteboard-images-lost" role="alert" className={NOTE}>
              {EDITOR_LABELS.imagesLost(lost.images)}
            </p>
          ) : null}
          {refused ? (
            <p
              data-slot="whiteboard-paste-refused"
              role="status"
              className={NOTE}
            >
              {refused}
            </p>
          ) : null}
        </div>
      ) : null}
    </BoardPageContext.Provider>
  );
}
