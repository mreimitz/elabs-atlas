/**
 * DG-206 — the inside of Atlas's right-click menu, shared by the canvas's and the document's:
 * the target's name in the header, then the registered actions in their groups.
 *
 * DG-534: `PointContextMenu` is the same menu for a surface that resolves its own target and
 * opens it itself (the whiteboard editor: a right-click, a long-press, Shift+F10). Its trigger is
 * an empty point, not the surface, so Radix's own touch long-press (700 ms) never competes with
 * the surface's 500 ms one.
 */
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardList,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Cylinder,
  Diamond,
  FileImage,
  Frame,
  Group,
  ImagePlus,
  Link,
  Lock,
  LockOpen,
  Maximize,
  PackagePlus,
  Shapes,
  Square,
  SquareRoundCorner,
  StickyNote,
  Triangle,
  Type,
  Ungroup,
  SquareDashedMousePointer,
  MessageSquarePlus,
  MessageSquareShare,
  PencilLine,
  Scissors,
  Settings2,
  SquareDashed,
  SquarePen,
  Text,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  cn,
} from "@elabs-ai/components-ui";
import {
  contextActionsFor,
  type ContextAction,
  type ContextActionGroup,
} from "./context-actions";
import type { ContextTarget } from "./context-targets";

/** The icon an action shows; the comment items add theirs with their actions. */
export const CONTEXT_ACTION_ICONS: Record<string, LucideIcon> = {
  // DG-286: the diagram element edit modal (`element-edit-modal.tsx`).
  "edit-element": SquarePen,
  "edit-diagram": Settings2,
  "delete-element": Trash2,
  "cut-selection": Scissors,
  "copy-selection": Copy,
  "paste-selection": ClipboardPaste,
  "copy-link": Link,
  "copy-block-link": Link,
  "mark-area": SquareDashed,
  "mark-section": Text,
  // DG-208: a document's comment entries (the toolbar's Comment uses the same icon).
  "add-document-comment": MessageSquarePlus,
  // DG-209: Suggest a change on plain words.
  "suggest-document-change": PencilLine,
  "comment-on-figure": MessageSquarePlus,
  "comment-on-placement": MessageSquarePlus,
  "reattach-document-comment": MessageSquareShare,
  // DG-229: a story's comment entries on its slides and its map (`story-comments.tsx`).
  "story-comment": MessageSquarePlus,
  "story-comment-area": SquareDashed,
  "story-reattach-comment": MessageSquareShare,
  // DG-534: the whiteboard's entries (`whiteboard-editor.tsx` registers them).
  "board-edit-text": PencilLine,
  "board-duplicate": CopyPlus,
  "board-delete": Trash2,
  "board-group": Group,
  "board-ungroup": Ungroup,
  "board-forward": ChevronUp,
  "board-backward": ChevronDown,
  "board-front": ArrowUpToLine,
  "board-back": ArrowDownToLine,
  "board-lock": Lock,
  "board-unlock": LockOpen,
  "board-add-sticky": StickyNote,
  "board-add-text": Type,
  "board-add-asset": PackagePlus,
  "board-image": ImagePlus,
  "board-add-image": FileImage,
  "board-add-image-link": Link,
  "board-paste": ClipboardPaste,
  "board-paste-stickies": ClipboardList,
  "board-shape": Shapes,
  "board-add-shape-rect": Square,
  "board-add-shape-rounded": SquareRoundCorner,
  "board-add-shape-ellipse": Circle,
  "board-add-shape-diamond": Diamond,
  "board-add-shape-triangle": Triangle,
  "board-add-shape-cylinder": Cylinder,
  "board-add-frame": Frame,
  "board-select-all": SquareDashedMousePointer,
  "board-fit": Maximize,
  // DG-541: a place on the board: its link (`board-page.ts`) and its comments
  // (`board-comments.tsx`).
  "board-copy-link": Link,
  "board-comment": MessageSquarePlus,
  "board-comment-area": SquareDashed,
  "board-reattach-comment": MessageSquareShare,
};

/** The actions of a group as the rows they are drawn in: one row for each submenu. */
function rowsOf(actions: readonly ContextAction[]): ContextAction[][] {
  const rows: ContextAction[][] = [];
  for (const action of actions) {
    const last = rows.at(-1);
    const submenu = action.submenu?.id;
    if (submenu && last?.[0]!.submenu?.id === submenu) last.push(action);
    else rows.push([action]);
  }
  return rows;
}

function Entry({
  action,
  target,
}: {
  action: ContextAction;
  target: ContextTarget;
}) {
  const Icon = CONTEXT_ACTION_ICONS[action.id];
  return (
    <ContextMenuItem
      data-menu-entry={action.id}
      className={target.board || target.story ? BOARD_ROW : undefined}
      onSelect={() => action.run(target)}
    >
      {Icon ? <Icon aria-hidden="true" /> : null}
      {action.label}
      {action.shortcut ? (
        <ContextMenuShortcut>{action.shortcut}</ContextMenuShortcut>
      ) : null}
    </ContextMenuItem>
  );
}

// DG-534: the board's rows reach 44 px on a touch screen (its targets are at least 44 px); the
// diagram's and the document's rows keep their height.
const BOARD_ROW = "pointer-coarse:min-h-11";
/** What brand-ui gives a menu item and not a submenu's row: the gap and the size of its icon. */
const SUB_ROW = "gap-2 [&_svg]:size-4";

export function ContextMenuEntries({
  target,
  groups,
  headerSlot,
}: {
  target: ContextTarget;
  groups: readonly ContextActionGroup[];
  /** The header's `data-slot`. */
  headerSlot: string;
}) {
  return (
    <>
      <ContextMenuLabel data-slot={headerSlot}>{target.label}</ContextMenuLabel>
      <ContextMenuSeparator />
      {groups.map((entry, index) => (
        <div key={entry.group} role="group" data-menu-group={entry.group}>
          {index > 0 ? <ContextMenuSeparator /> : null}
          {rowsOf(entry.actions).map((actions) => {
            const { id, submenu } = actions[0]!;
            const rows = actions.map((action) => (
              <Entry key={action.id} action={action} target={target} />
            ));
            if (!submenu) return rows;
            const Icon = CONTEXT_ACTION_ICONS[submenu.id];
            return (
              <ContextMenuSub key={id}>
                <ContextMenuSubTrigger
                  data-menu-entry={submenu.id}
                  className={cn(SUB_ROW, target.board && BOARD_ROW)}
                >
                  {Icon ? <Icon aria-hidden="true" /> : null}
                  {submenu.label}
                </ContextMenuSubTrigger>
                <ContextMenuSubContent data-menu-submenu={submenu.id}>
                  {rows}
                </ContextMenuSubContent>
              </ContextMenuSub>
            );
          })}
        </div>
      ))}
    </>
  );
}

/** Opens a `PointContextMenu`. */
export interface PointMenuHandle {
  /**
   * Opens the menu of `target` at the client point `x`, `y`; false (nothing opens) when no
   * registered action applies to it.
   */
  openAt(target: ContextTarget, x: number, y: number): boolean;
}

/**
 * The right-click menu of a surface that finds its own target (DG-534's whiteboard). The menu
 * draws the registered actions that apply, as the canvas's does; `onCloseAutoFocus` decides where
 * focus goes when it closes.
 */
export function PointContextMenu({
  handle,
  slot,
  headerSlot,
  onCloseAutoFocus,
}: {
  handle: Ref<PointMenuHandle>;
  /** The menu content's `data-slot`. */
  slot: string;
  headerSlot: string;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const point = useRef<HTMLSpanElement | null>(null);
  const [target, setTarget] = useState<ContextTarget | null>(null);
  const [groups, setGroups] = useState<ContextActionGroup[]>([]);
  useImperativeHandle(
    handle,
    () => ({
      openAt(next, x, y) {
        const element = point.current;
        const available = contextActionsFor(next);
        if (!element || available.length === 0) return false;
        setTarget({ ...next, at: { x, y } });
        setGroups(available);
        // Radix opens a context menu where its trigger hears `contextmenu`.
        element.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: x,
            clientY: y,
          }),
        );
        return true;
      },
    }),
    [],
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <span
          ref={point}
          aria-hidden="true"
          data-slot={`${slot}-point`}
          className="pointer-events-none absolute top-0 left-0 size-0"
        />
      </ContextMenuTrigger>
      <ContextMenuContent
        data-slot={slot}
        data-target-kind={target?.kind}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {target ? (
          <ContextMenuEntries
            target={target}
            groups={groups}
            headerSlot={headerSlot}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
