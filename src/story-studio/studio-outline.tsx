/**
 * DG-293 S1: the studio outline. The story as the brand `Tree`: the default route first, then
 * what is off it, each a top-level row that opens to its scenes (the reference picker's
 * sections). Every structure change the map offers is reachable here without dragging (gate 9):
 * Alt+ArrowUp/Down reorders a route stop (with a preview to confirm), F2 renames, Delete removes
 * (with a preview), and Mod+Enter or Insert asks the insertion extension point. The same actions
 * sit in the row's overflow menu (Shift+F10 or the Menu key opens it from the row). On a phone
 * this is where the story is edited; only the map is read-only there. Selecting a row selects
 * and frames its card on the map.
 *
 * Grouping (review R7): Shift-click picks the rows from the last one clicked, Cmd/Ctrl-click
 * adds or drops one, and Shift+ArrowUp/Down extends the pick from the keyboard; the pick is the
 * map's (the same cards show picked there). With two or more picked, a Group bar above the tree
 * and Cmd/Ctrl+G group them; Escape drops the pick. The count is announced.
 */
import {
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Input,
  StatePanel,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Tree,
  type TreeNode,
} from "@elabs-ai/components-ui";
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Group,
  Link2,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
  Ungroup,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type {
  StudioContext,
  StudioInsertPoint,
  StudioIssue,
} from "./extensions";
import { cardIssues, followMainLine } from "./map-drop";
import {
  ReadingTitle,
  STUDIO_MAP_LABELS,
  TypeGlyph,
  SCENE_TYPE_NAMES,
} from "./studio-map";
import {
  lockProps,
  outline,
  READ_ONLY_NOTE,
  type MapView,
  type OutlineGroup,
  type OutlineItem,
  type StudioModel,
} from "./studio-model";
import { OUTLINE_ROW } from "./studio-focus";
import { studioActions, useStudioState } from "./studio-store";
import { studioRefusedToast } from "./studio-toast";
import { GROUP_LABELS, isOwnedSection, nextToGroup } from "./section-model";
import { groupScenes, ungroupScenes } from "./studio-groups";
import "./studio-groups.css";

export const STUDIO_OUTLINE_LABELS = {
  region: "Story outline",
  rename: "Rename",
  renameField: (title: string) => `New title for ${title}`,
  moveUp: "Move earlier on the route",
  moveDown: "Move later on the route",
  addAfter: "Add after",
  remove: "Delete",
  actions: (title: string) => `Actions for ${title}`,
  hidden: "Hidden",
  optional: "Optional",
  detail: "Detail",
  shared: "Shared section",
  /** The empty state, worded as the map's placeholder words it (critic round 2, finding 11). */
  empty: "This story has no stops yet",
  addFirst: "Add first stop",
  moveLabel: (title: string) => `Move ${title}`,
  moved: (title: string, to: number, of: number) =>
    `Moved ${title} to stop ${to} of ${of}.`,
  renameLabel: (title: string) => `Rename ${title}`,
  renamed: (title: string) => `Renamed to ${title}.`,
  removeLabel: (title: string) => `Delete ${title}`,
  removed: (title: string) => `Deleted ${title}.`,
  /** The pick bar (review R7): its count, and what the live region says when the pick changes. */
  picked: (count: number) => `${count} stops picked`,
  pickedSay: (count: number, keys: string) =>
    `${count} stops picked. Group them with the Group button or ${keys}.`,
  pickCleared: "Pick cleared.",
  clearPick: "Clear picked stops",
  groupPicked: "Group",
  pickBar: "Picked stops",
} as const;

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || "");

/** The row keys as the menu shows them on this platform (docs/keyboard.md, "Story studio"). */
export const STUDIO_OUTLINE_KEYS = {
  rename: "F2",
  moveUp: IS_MAC ? "⌥↑" : "Alt+↑",
  moveDown: IS_MAC ? "⌥↓" : "Alt+↓",
  addAfter: IS_MAC ? "⌘↵" : "Ctrl+Enter",
  remove: "Delete",
  group: IS_MAC ? "⌘G" : "Ctrl+G",
} as const;
/** A key beside a menu's action: a touch layout has no keyboard to press it on (critic r10). */
function StudioKeyHint({ children }: { children: string }) {
  return (
    <DropdownMenuShortcut
      data-slot="studio-outline-key"
      className="max-sm:hidden pointer-coarse:hidden"
    >
      {children}
    </DropdownMenuShortcut>
  );
}
/** The group key as a screen reader says it. */
const GROUP_KEY_SPOKEN = IS_MAC ? "Command G" : "Control G";

/**
 * The rows a pick takes (review R7), in the outline's visible order: a Shift pick takes every row
 * from `anchor` to `id`; a toggle (Cmd/Ctrl) adds `id` to `current` or drops it. Group rows never
 * join a pick.
 */
export function outlinePick(
  rows: readonly string[],
  current: readonly string[],
  anchor: string | null,
  id: string,
  how: "range" | "toggle",
): string[] {
  const visible = rows.filter((r) => !isGroupId(r));
  if (how === "toggle")
    return current.includes(id)
      ? current.filter((x) => x !== id)
      : [...current, id];
  const from = anchor ? visible.indexOf(anchor) : -1;
  const to = visible.indexOf(id);
  if (to === -1) return [...current];
  if (from === -1) return [id];
  return visible.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/**
 * What the outline's Move earlier / Move later writes for stop `id` going to place `to`: the
 * operations a map drop writes (`followMainLine`), so the main line's continues follow (map
 * round 2, M2).
 */
export const outlineMoveOperations = (text: string, id: string, to: number) =>
  followMainLine(text, [{ op: "moveStop", stop: id, to }]);

/** The two top-level rows' ids; a scene id never starts with a colon. */
const GROUP_ID = (id: OutlineGroup["id"]) => `:group:${id}`;
const isGroupId = (id: string) => id.startsWith(":group:");

const ROW = OUTLINE_ROW;
const rowIds = (root: ParentNode | null | undefined): string[] =>
  [...(root?.querySelectorAll<HTMLElement>(ROW) ?? [])].map(
    (el) => el.dataset.treeId!,
  );

/** The row after `id` in the outline, else the one before it (never a group row), else null. */
export function outlineNeighbour(
  root: ParentNode | null | undefined,
  id: string,
): string | null {
  const rows = [...(root?.querySelectorAll<HTMLElement>(ROW) ?? [])].map(
    (el) => el.dataset.treeId!,
  );
  const at = rows.indexOf(id);
  const next = rows.slice(at + 1).find((r) => !isGroupId(r));
  const previous = rows
    .slice(0, Math.max(at, 0))
    .reverse()
    .find((r) => !isGroupId(r));
  return next ?? previous ?? null;
}

/** The neighbour of `id` in the page's outline (for code outside the outline). */
export const pageOutlineNeighbour = (id: string): string | null =>
  outlineNeighbour(document.querySelector('[data-slot="studio-outline"]'), id);

interface Placed {
  item: OutlineItem;
  /** The row above it in the tree (a section, or the group row). */
  parent: string;
}

/** Every scene and section row by id, with the row it sits under. */
function placeAll(groups: readonly OutlineGroup[]): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const walk = (items: readonly OutlineItem[], parent: string) => {
    for (const item of items) {
      if (!out.has(item.id)) out.set(item.id, { item, parent });
      walk(item.children, item.id);
    }
  };
  for (const group of groups) walk(group.items, GROUP_ID(group.id));
  return out;
}

/** The map's view with every section open: the outline lists every scene where it is. */
function openView(model: StudioModel): MapView {
  return {
    collapsed: Object.fromEntries(
      (model.story?.sections ?? []).flatMap((section) =>
        section.id ? [[section.id, false]] : [],
      ),
    ),
    focus: null,
  };
}

export interface StudioOutlineProps {
  context: StudioContext;
  /** The scenes the author may not see: their rows read "Content unavailable" and do not rename. */
  restricted?: ReadonlySet<string>;
  /**
   * Linked instances whose source shows nothing: their rows read its state (`linkedStateTitles`),
   * never the copied local title.
   */
  linkedNames?: ReadonlyMap<string, string>;
  /** The surface's own sentences for a row (`StudioExtensions.sceneIssues`). */
  sceneIssues?: ReadonlyMap<string, readonly StudioIssue[]>;
  /** The insertion entry point (the extension point or the shell's default). */
  onInsert(at: StudioInsertPoint): void;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The tree's look: the page's selection fill for the selected row, semibold and the 2px green
 * bar on the leading edge, a label that takes the row's width so the title truncates
 * before the badges, and on a phone 44 px rows and a 44 px chevron hit area. The chevron column
 * stays at every width, empty or not, so a section's number lines up with the stops beside it and
 * its scenes' icons stand under its title (critic 2026-11-08).
 */
// Class strings are written out in full: Tailwind finds them only as literal text.
const TREE_CLASS = cn(
  "flex flex-col gap-0.5 p-2",
  "[&_[role=treeitem]]:relative [&_[role=treeitem]>span[id]]:flex-1",
  "[&_[role=treeitem][aria-selected=true]]:font-semibold",
  "[&_[role=treeitem][aria-selected=true]]:before:pointer-events-none [&_[role=treeitem][aria-selected=true]]:before:absolute [&_[role=treeitem][aria-selected=true]]:before:inset-y-(--sidebar-indicator-inset) [&_[role=treeitem][aria-selected=true]]:before:start-0 [&_[role=treeitem][aria-selected=true]]:before:w-(--sidebar-indicator-width) [&_[role=treeitem][aria-selected=true]]:before:rounded-(--sidebar-indicator-radius) [&_[role=treeitem][aria-selected=true]]:before:bg-sidebar-indicator",
  // The overflow button shows on the selected or focused row, and on a hovered one only where the
  // pointer can hover (critic f6, C10: a tap leaves no hover state behind); always on touch.
  "[&_[role=treeitem]:is(:focus-within,[aria-selected=true])_[data-slot=studio-outline-more]]:opacity-100",
  "sm:pointer-fine:[&_[role=treeitem]:is(:focus-within,[aria-selected=true])_[data-slot=studio-outline-more]]:max-w-8",
  "[@media(hover:hover)]:[&_[role=treeitem]:hover_[data-slot=studio-outline-more]]:opacity-100",
  "sm:[@media(hover:hover)]:[&_[role=treeitem]:hover_[data-slot=studio-outline-more]]:max-w-8",
  "max-sm:[&_[role=treeitem]]:min-h-11",
  "max-sm:[&_[role=treeitem]>span[aria-hidden=true]:first-child:not(:empty)]:relative max-sm:[&_[role=treeitem]>span[aria-hidden=true]:first-child:not(:empty)]:after:absolute max-sm:[&_[role=treeitem]>span[aria-hidden=true]:first-child:not(:empty)]:after:-inset-3.5",
);

export function StudioOutline({
  context,
  restricted = NONE,
  linkedNames,
  sceneIssues,
  onInsert,
}: StudioOutlineProps) {
  const { model, editable, selection } = context;
  const groups = useMemo(
    () => outline(model, restricted, linkedNames),
    [model, restricted, linkedNames],
  );
  const placed = useMemo(() => placeAll(groups), [groups]);
  const issues = useMemo(
    () => cardIssues(model, openView(model), sceneIssues),
    [model, sceneIssues],
  );
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  // The title field is uncontrolled: the tree draws its rows one render after the outline, and
  // a controlled value would be written back behind the caret while someone types.
  const field = useRef<HTMLInputElement | null>(null);
  /** Opens the field with the whole title selected, so typing replaces it. */
  const fieldRef = useCallback((el: HTMLInputElement | null) => {
    field.current = el;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);
  const [menu, setMenu] = useState<string | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const stops = model.route?.stops ?? [];
  const pending = useStudioState(context.path).pending;
  const picked = useStudioState(context.path).picked;
  const picking = editable && picked.length >= 2;
  /** The row a Shift pick runs from: the last row clicked or moved to without Shift. */
  const anchor = useRef<string | null>(null);

  const rowEl = useCallback(
    (id: string | null) =>
      id
        ? (tree.current?.querySelector<HTMLElement>(
            `[role="treeitem"][data-tree-id="${CSS.escape(id)}"]`,
          ) ?? null)
        : null,
    [],
  );
  const focusRow = useCallback(
    (id: string) => requestAnimationFrame(() => rowEl(id)?.focus()),
    [rowEl],
  );

  // The row focus goes back to when a change preview (Confirm or Cancel) ends: the moved row,
  // or after a delete the row that took its place.
  const returnTo = useRef<{ id: string; fallback: string | null } | null>(null);
  // The key and row of the last press that was refused, so a held key says why once rather than
  // at every repeat (critic round 5, POLISH 1). A held Delete on a stop that can go is unchanged.
  const heldRefusal = useRef<string | null>(null);
  const hadPending = useRef(false);
  useEffect(() => {
    if (pending) {
      hadPending.current = true;
      return;
    }
    if (!hadPending.current) return;
    hadPending.current = false;
    const back = returnTo.current;
    returnTo.current = null;
    if (!back) return;
    requestAnimationFrame(() => {
      // Someone typing (the title field, a panel field) keeps the focus.
      if (document.activeElement?.closest("input, textarea, [contenteditable]"))
        return;
      (rowEl(back.id) ?? rowEl(back.fallback))?.focus();
    });
  }, [pending, rowEl]);

  const neighbour = useCallback(
    (id: string): string | null => outlineNeighbour(tree.current, id),
    [],
  );

  const move = useCallback(
    (item: OutlineItem, delta: number) => {
      if (!editable || item.stop === null) return;
      const to = item.stop + delta;
      if (to < 0 || to >= stops.length) return;
      // Map round 2, M2: the same operations a map drop writes, so the main line follows.
      const proposed = context.propose(
        outlineMoveOperations(context.text, item.id, to),
        STUDIO_OUTLINE_LABELS.moveLabel(item.title),
        STUDIO_OUTLINE_LABELS.moved(item.title, to + 1, stops.length),
      );
      if (proposed) returnTo.current = { id: item.id, fallback: null };
    },
    [context, editable, stops.length],
  );
  const remove = useCallback(
    (item: OutlineItem): boolean => {
      if (!editable) return false;
      const fallback = neighbour(item.id);
      const proposed = context.propose(
        [{ op: "removeScene", id: item.id }],
        STUDIO_OUTLINE_LABELS.removeLabel(item.title),
        STUDIO_OUTLINE_LABELS.removed(item.title),
      );
      if (proposed) returnTo.current = { id: item.id, fallback };
      return proposed;
    },
    [context, editable, neighbour],
  );
  const startRename = useCallback(
    (item: OutlineItem) => {
      if (!editable || item.restricted || item.linked) return;
      setRenaming(item.id);
    },
    [editable],
  );
  const commitRename = useCallback(
    (item: OutlineItem) => {
      // Read once: after Enter the field is gone, so its blur commits nothing again.
      const title = (field.current?.value ?? item.title).trim();
      field.current = null;
      setRenaming(null);
      if (title && title !== item.title)
        context.apply(
          [{ op: "renameScene", id: item.id, title }],
          STUDIO_OUTLINE_LABELS.renameLabel(item.title),
        );
      focusRow(item.id);
    },
    [context, focusRow],
  );
  /**
   * DG-293: the scenes a row's Group acts on: the scenes picked on the map when the row is one of
   * them, otherwise the row and the next scene in the story order (none when they cannot be).
   */
  const groupFor = (item: OutlineItem): string[] | null => {
    if (picked.length >= 2 && picked.includes(item.id)) return [...picked];
    if (picked.length >= 2) return null;
    const next = nextToGroup(model, item.id);
    return next ? [item.id, next] : null;
  };
  const group = useCallback(
    (ids: readonly string[]) => {
      if (!editable) return;
      // The new section's row is named in the outline, not on the map's frame.
      const id = groupScenes(context, ids, false);
      if (id) setRenaming(id);
    },
    [context, editable],
  );
  /** Sets the pick (two or more) or the single selection, and says what changed. */
  const setPick = useCallback(
    (ids: readonly string[], last: string) => {
      const next = [...new Set(ids)];
      if (next.length >= 2) {
        studioActions.select(context.path, last);
        studioActions.pick(context.path, next);
        context.announce(
          STUDIO_OUTLINE_LABELS.pickedSay(next.length, GROUP_KEY_SPOKEN),
        );
      } else context.select(next[0] ?? last);
    },
    [context],
  );
  const clearPick = useCallback(
    (keep: string | null) => {
      if (keep) context.select(keep);
      else studioActions.pick(context.path, []);
      context.announce(STUDIO_OUTLINE_LABELS.pickCleared);
    },
    [context],
  );
  /** Shift and Cmd/Ctrl click pick rows; a plain click while picking selects that row alone. */
  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!editable || renaming) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-slot="studio-outline-more"], input')) return;
    const id = target.closest<HTMLElement>(ROW)?.dataset.treeId;
    if (!id || isGroupId(id)) return;
    const toggle = event.metaKey || event.ctrlKey;
    if (!toggle && !event.shiftKey) {
      anchor.current = id;
      if (!picking) return;
      event.preventDefault();
      event.stopPropagation();
      context.select(id);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const current = picked.length ? picked : selection ? [selection] : [];
    const from = anchor.current ?? selection;
    const next = outlinePick(
      rowIds(tree.current),
      current,
      from,
      id,
      toggle ? "toggle" : "range",
    );
    // The row just dropped from a pick is not the selection: the map would ring its card still.
    setPick(next, next.includes(id) ? id : (next.at(-1) ?? id));
    if (toggle) anchor.current = id;
    rowEl(id)?.focus();
  };

  // The row Add after was asked from: the next new selection is the added scene, and its row
  // takes focus (the map only pans for an outline insert).
  const addedFrom = useRef<string | null>(null);
  const insertAfter = useCallback(
    (item: OutlineItem) => {
      if (!editable) return false;
      addedFrom.current = selectionRef.current ?? "";
      onInsert({
        after: item.id,
        route: model.route?.id ?? null,
        origin: "outline",
      });
      return true;
    },
    [onInsert, editable, model.route],
  );

  // The editing keys, taken before the tree's own navigation (arrows, Home, End, Enter).
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (renaming || target.getAttribute("role") !== "treeitem") return;
    const id = target.dataset.treeId ?? "";
    const item = placed.get(id)?.item;
    const key = event.key;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if ((event.shiftKey && key === "F10") || key === "ContextMenu") {
      if (!item) return;
      handled();
      setMenu(id);
      return;
    }
    // Review R7: Shift+ArrowUp/Down extends the pick to the next row; Escape drops it.
    if (
      editable &&
      event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      (key === "ArrowUp" || key === "ArrowDown") &&
      !isGroupId(id)
    ) {
      handled();
      const rows = rowIds(tree.current).filter((r) => !isGroupId(r));
      const at = rows.indexOf(id);
      const to = rows[at + (key === "ArrowUp" ? -1 : 1)];
      if (!to) return;
      if (!picking || !anchor.current) anchor.current = id;
      setPick(outlinePick(rows, picked, anchor.current, to, "range"), to);
      focusRow(to);
      return;
    }
    if (key === "Escape" && picking) {
      handled();
      clearPick(id && !isGroupId(id) ? id : null);
      return;
    }
    const insertKey =
      key === "Insert" ||
      (key === "Enter" && (event.metaKey || event.ctrlKey) && !event.altKey);
    // Read only: an editing key says why nothing happens and changes nothing.
    const groupKey =
      key.toLowerCase() === "g" &&
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey;
    const editing =
      groupKey ||
      (event.altKey && (key === "ArrowUp" || key === "ArrowDown")) ||
      key === "F2" ||
      key === "Delete" ||
      key === "Backspace" ||
      insertKey;
    if (!editing || !item) return;
    handled();
    const held = `${key.toLowerCase()}:${item.id}`;
    if (!event.repeat) heldRefusal.current = null;
    else if (heldRefusal.current === held) return;
    // A refused key says why on screen too (studio-toast.ts), not only to the live region.
    if (!editable) {
      studioRefusedToast(context, READ_ONLY_NOTE);
      heldRefusal.current = held;
      return;
    }
    if (event.altKey && (key === "ArrowUp" || key === "ArrowDown"))
      move(item, key === "ArrowUp" ? -1 : 1);
    else if (key === "F2") startRename(item);
    else if (groupKey) {
      const ids = picked.length >= 2 ? [...picked] : groupFor(item);
      if (ids) group(ids);
      else {
        studioRefusedToast(context, GROUP_LABELS.few);
        heldRefusal.current = held;
      }
    } else if (key === "Delete" || key === "Backspace") {
      if (!remove(item)) heldRefusal.current = held;
    } else insertAfter(item);
  };
  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (renaming) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '[role="treeitem"]',
    );
    const item = placed.get(row?.dataset.treeId ?? "")?.item;
    if (item && editable) startRename(item);
  };

  const menuFor = (item: OutlineItem): ReactNode => {
    const lock = lockProps(!editable);
    const groupIds = groupFor(item);
    const itemProps = {
      ...lock,
      className: cn("max-sm:min-h-11", "className" in lock && lock.className),
    };
    return (
      <DropdownMenu
        modal={false}
        open={menu === item.id}
        onOpenChange={(open) => setMenu(open ? item.id : null)}
      >
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            tabIndex={-1}
            aria-label={STUDIO_OUTLINE_LABELS.actions(item.title)}
            data-slot="studio-outline-more"
            // Hidden, it takes no room: the row's title runs on until the menu shows.
            className="max-w-0 overflow-hidden opacity-0 data-[state=open]:opacity-100 sm:pointer-fine:data-[state=open]:max-w-8 max-sm:size-11 max-sm:max-w-none max-sm:opacity-100 pointer-coarse:max-w-none pointer-coarse:opacity-100"
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          data-slot="studio-outline-actions"
          data-outline-for={item.id}
          onCloseAutoFocus={(event) => {
            // Back to the row, unless the action moved the focus on (the title field, the
            // change preview, a dialog): then it stays there.
            event.preventDefault();
            const active = document.activeElement;
            if (!active || active === document.body)
              rowEl(
                selectionRef.current && rowEl(selectionRef.current)
                  ? selectionRef.current
                  : item.id,
              )?.focus();
          }}
        >
          {!item.linked && !item.restricted ? (
            <DropdownMenuItem
              {...itemProps}
              data-action="rename"
              onSelect={() => startRename(item)}
            >
              <Pencil aria-hidden="true" />
              {STUDIO_OUTLINE_LABELS.rename}
              <StudioKeyHint>{STUDIO_OUTLINE_KEYS.rename}</StudioKeyHint>
            </DropdownMenuItem>
          ) : null}
          {item.stop !== null ? (
            <>
              <DropdownMenuItem
                {...itemProps}
                data-action="move-up"
                disabled={item.stop === 0}
                onSelect={() => move(item, -1)}
              >
                <ArrowUp aria-hidden="true" />
                {STUDIO_OUTLINE_LABELS.moveUp}
                <StudioKeyHint>{STUDIO_OUTLINE_KEYS.moveUp}</StudioKeyHint>
              </DropdownMenuItem>
              <DropdownMenuItem
                {...itemProps}
                data-action="move-down"
                disabled={item.stop === stops.length - 1}
                onSelect={() => move(item, 1)}
              >
                <ArrowDown aria-hidden="true" />
                {STUDIO_OUTLINE_LABELS.moveDown}
                <StudioKeyHint>{STUDIO_OUTLINE_KEYS.moveDown}</StudioKeyHint>
              </DropdownMenuItem>
            </>
          ) : null}
          {groupIds ? (
            <DropdownMenuItem
              {...itemProps}
              data-action="group"
              onSelect={() => group(groupIds)}
            >
              <Group aria-hidden="true" />
              {groupIds.length > 2 || picked.includes(item.id)
                ? GROUP_LABELS.group(groupIds.length)
                : GROUP_LABELS.groupNext}
              <StudioKeyHint>{STUDIO_OUTLINE_KEYS.group}</StudioKeyHint>
            </DropdownMenuItem>
          ) : null}
          {isOwnedSection(model, item.id) ? (
            <DropdownMenuItem
              {...itemProps}
              data-action="ungroup"
              onSelect={() => ungroupScenes(context, item.id)}
            >
              <Ungroup aria-hidden="true" />
              {GROUP_LABELS.ungroup}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            {...itemProps}
            data-action="add"
            data-slot="studio-outline-add"
            onSelect={() => insertAfter(item)}
          >
            <Plus aria-hidden="true" />
            {STUDIO_OUTLINE_LABELS.addAfter}
            <StudioKeyHint>{STUDIO_OUTLINE_KEYS.addAfter}</StudioKeyHint>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            {...itemProps}
            data-action="delete"
            onSelect={() => remove(item)}
          >
            <Trash2 aria-hidden="true" />
            {STUDIO_OUTLINE_LABELS.remove}
            <StudioKeyHint>{STUDIO_OUTLINE_KEYS.remove}</StudioKeyHint>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  /**
   * A row's label. The tree names the row by this element (`aria-labelledby`), so the stop
   * number, the kind, every badge and the issue sentences are part of what a screen reader hears;
   * the commas and full stops between them are read, not shown.
   */
  const labelFor = (item: OutlineItem): ReactNode => {
    const own = issues.get(item.id) ?? [];
    const sentences = [
      ...(item.restricted ? [STUDIO_MAP_LABELS.restrictedOpen] : []),
      ...own.map((issue) => issue.sentence),
    ];
    // The triangle says the worst of what the row holds; unfinished alone is a warning.
    const warnOnly =
      !item.restricted &&
      own.length > 0 &&
      own.every((issue) => issue.tone === "warning");
    const badges = [
      ...(item.hidden ? [STUDIO_OUTLINE_LABELS.hidden] : []),
      ...(item.optional ? [STUDIO_OUTLINE_LABELS.optional] : []),
      ...(item.detail ? [STUDIO_OUTLINE_LABELS.detail] : []),
    ];
    return (
      <span
        className="flex min-w-0 items-center gap-1.5"
        data-slot="studio-outline-label"
      >
        {item.stop !== null ? (
          <span className="w-5 shrink-0 text-end text-meta font-normal text-muted-foreground tabular-nums">
            {item.stop + 1}
            <span className="sr-only">. </span>
          </span>
        ) : !isGroupId(placed.get(item.id)?.parent ?? ":group:") ? (
          // Critic f6, C1: a section's scene keeps the number column, so it sits indented
          // beyond the stops beside it, not short of them.
          <span
            aria-hidden="true"
            className="w-5 shrink-0"
            data-slot="studio-outline-number"
          />
        ) : null}
        <TypeGlyph type={item.type} className="text-muted-foreground" />
        {renaming === item.id ? (
          <Input
            ref={fieldRef}
            aria-label={STUDIO_OUTLINE_LABELS.renameField(item.title)}
            data-slot="studio-outline-rename"
            defaultValue={item.title}
            className="h-7 min-w-0 flex-1 select-text font-normal"
            onClick={(e) => e.stopPropagation()}
            // The tree moves focus to a row that takes focus; the field keeps it.
            onFocus={(e) => e.stopPropagation()}
            onBlur={() => commitRename(item)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                commitRename(item);
              } else if (e.key === "Escape") {
                e.preventDefault();
                field.current = null;
                setRenaming(null);
                focusRow(item.id);
              }
            }}
          />
        ) : model.reading?.has(item.id) ? (
          // Its source is still being read: a skeleton bar, never "(no title)" (N3). A selected
          // row is muted itself, so the bar is drawn from the text colour to read on it in
          // both themes (critic round 3, POLISH 2).
          <ReadingTitle
            title={item.title}
            className="h-3.5 w-28 bg-foreground/10"
          />
        ) : (
          <span
            // P9: "Content unavailable" is the whole of what a restricted row says, so it wraps
            // in a narrow outline rather than end in "Content unav…"; the triangle follows it.
            className={cn(
              "min-w-0",
              item.restricted
                ? "whitespace-normal break-words leading-tight"
                : "truncate",
            )}
            title={item.title}
            data-slot="studio-outline-title"
          >
            {item.title}
          </span>
        )}
        {item.linked ? (
          // The map card's ownership icon, not a text badge: the title keeps the row's width.
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className="flex shrink-0 items-center text-muted-foreground"
                data-slot="studio-outline-shared"
              >
                <Link2 aria-hidden="true" className="size-3.5" />
                <span className="sr-only">
                  , {STUDIO_OUTLINE_LABELS.shared}
                </span>
              </span>
            </TooltipTrigger>
            <TooltipContent>{STUDIO_OUTLINE_LABELS.shared}</TooltipContent>
          </Tooltip>
        ) : null}
        <span className="sr-only">, {SCENE_TYPE_NAMES[item.type]}</span>
        {badges.map((badge) => (
          <Badge
            key={badge}
            variant="outline"
            className="shrink-0 font-normal"
            data-slot="studio-outline-badge"
          >
            <span className="sr-only">, </span>
            {badge}
          </Badge>
        ))}
        {sentences.length ? (
          <span
            className={cn(
              "flex shrink-0 items-center",
              warnOnly ? "text-warning-text" : "text-destructive",
            )}
            title={sentences.join(" ")}
            data-slot="studio-outline-issue"
            data-tone={warnOnly ? "warning" : "error"}
          >
            <TriangleAlert aria-hidden="true" className="size-3.5" />
            <span className="sr-only">. {sentences.join(" ")}</span>
          </span>
        ) : null}
      </span>
    );
  };

  const nodes = useMemo((): TreeNode[] => {
    const toNode = (item: OutlineItem): TreeNode => ({
      id: item.id,
      label: labelFor(item),
      accessory: renaming === item.id ? undefined : menuFor(item),
      ...(item.children.length ? { children: item.children.map(toNode) } : {}),
    });
    return groups.map((group) => ({
      id: GROUP_ID(group.id),
      label: (
        <span
          className="text-caption font-normal text-muted-foreground"
          title={group.title}
          data-slot="studio-outline-group"
          data-group={group.id}
        >
          {group.title}
        </span>
      ),
      ...(group.items.length ? { children: group.items.map(toNode) } : {}),
    }));
    // labelFor and menuFor read the state listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, issues, renaming, menu, editable, stops.length, picked, group]);

  const expandable = useMemo(() => {
    const ids = groups.filter((g) => g.items.length).map((g) => GROUP_ID(g.id));
    for (const [id, { item }] of placed) if (item.children.length) ids.push(id);
    return ids;
  }, [groups, placed]);
  const expandedIds = useMemo(
    () => expandable.filter((id) => !closed.has(id)),
    [expandable, closed],
  );

  // A selection made elsewhere (the map) opens the sections around it and scrolls its row into
  // view, the least distance (a phone shows few rows).
  useEffect(() => {
    if (!selection || !placed.has(selection)) return;
    const up: string[] = [];
    for (
      let at = placed.get(selection)?.parent;
      at;
      at = placed.get(at)?.parent
    )
      up.push(at);
    if (up.some((id) => closed.has(id)))
      setClosed((s) => new Set([...s].filter((id) => !up.includes(id))));
    const frame = requestAnimationFrame(() =>
      rowEl(selection)?.scrollIntoView?.({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
    // Only a new selection scrolls; closing a section around it later does not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, rowEl]);

  useEffect(() => {
    if (addedFrom.current === null || !selection) return;
    if (selection === addedFrom.current || !placed.has(selection)) return;
    addedFrom.current = null;
    const id = requestAnimationFrame(() => rowEl(selection)?.focus());
    return () => cancelAnimationFrame(id);
  }, [selection, placed, rowEl]);

  const hasRows = placed.size > 0;
  // The rows keep `data-outline-id` (the map and the browser checks find a row by it) and
  // `data-selected`; while focus is outside the tree its one tab stop is the selected row, else
  // the row that had it, else the first, so a removed row never leaves the tree unreachable.
  useEffect(() => {
    const root = tree.current;
    if (!root) return;
    const mark = () => {
      const rows = [
        ...root.querySelectorAll<HTMLElement>(
          '[role="treeitem"][data-tree-id]',
        ),
      ];
      for (const el of rows) {
        const id = el.dataset.treeId!;
        if (!isGroupId(id) && el.dataset.outlineId !== id)
          el.dataset.outlineId = id;
        const selected = el.getAttribute("aria-selected") === "true";
        if (selected && el.dataset.selected !== "true")
          el.dataset.selected = "true";
        else if (!selected && el.dataset.selected) delete el.dataset.selected;
      }
      if (root.contains(document.activeElement)) return;
      const stop =
        rows.find((el) => el.dataset.treeId === selectionRef.current) ??
        rows.find((el) => el.tabIndex === 0) ??
        rows[0];
      for (const el of rows) {
        const want = el === stop ? 0 : -1;
        if (el.tabIndex !== want) el.tabIndex = want;
      }
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    });
    return () => observer.disconnect();
  }, [hasRows, selection]);

  if (!hasRows)
    return (
      <div data-slot="studio-outline-empty" className="p-3">
        <StatePanel
          kind="empty"
          title={STUDIO_OUTLINE_LABELS.empty}
          actions={
            // The map's placeholder is the one primary action; the outline offers the same
            // step quietly (critic 2026-11-08).
            <Button
              variant="ghost"
              data-slot="studio-outline-add-first"
              {...lockProps(!editable)}
              onClick={() =>
                editable &&
                onInsert({
                  after: null,
                  route: model.route?.id ?? null,
                  origin: "empty",
                })
              }
            >
              <Plus aria-hidden="true" />
              {STUDIO_OUTLINE_LABELS.addFirst}
            </Button>
          }
        />
      </div>
    );
  // One provider for every row's shared-section tooltip.
  return (
    <TooltipProvider>
      {picking ? (
        <div
          role="group"
          aria-label={STUDIO_OUTLINE_LABELS.pickBar}
          data-slot="studio-outline-pickbar"
          className="studio-outline-pickbar sticky top-0 z-10 mx-2 mt-2 flex items-center gap-1.5 rounded-lg border bg-popover py-1.5 ps-3 pe-1.5 shadow-sm"
        >
          <span
            className="min-w-0 flex-1 truncate text-meta text-muted-foreground tabular-nums"
            data-slot="studio-outline-pick-count"
          >
            {STUDIO_OUTLINE_LABELS.picked(picked.length)}
          </span>
          <Button
            size="sm"
            data-slot="studio-outline-pick-group"
            aria-label={GROUP_LABELS.group(picked.length)}
            aria-keyshortcuts="Meta+G Control+G"
            onClick={() => group(picked)}
          >
            <Group aria-hidden="true" />
            {STUDIO_OUTLINE_LABELS.groupPicked}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            data-slot="studio-outline-pick-clear"
            aria-label={STUDIO_OUTLINE_LABELS.clearPick}
            title={STUDIO_OUTLINE_LABELS.clearPick}
            onClick={() => {
              clearPick(selection);
              focusRow(selection ?? picked[0]!);
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : null}
      <Tree
        ref={tree}
        aria-label={STUDIO_OUTLINE_LABELS.region}
        data-slot="studio-outline"
        nodes={nodes}
        // The outline sits on the page's own surface, not the dark side bar: the side bar's
        // active fill (`--sidebar-accent`) is the navigation's dark navy, so a selected route
        // row painted it on the light page (owner report 2026-11-15). `default` uses the page's
        // selection fill; the green leading bar below stays.
        surface="default"
        // While rows are picked the tree is multi-select (aria-multiselectable, each picked row
        // aria-selected); Space then adds or drops the focused row.
        selectionMode={picking ? "multiple" : "single"}
        expandOn="chevron"
        selectedIds={
          picking
            ? picked.filter((id) => placed.has(id))
            : selection && placed.has(selection)
              ? [selection]
              : []
        }
        onSelectionChange={(ids) => {
          const rows = ids.filter((id) => !isGroupId(id));
          if (picking) {
            const last =
              rows.find((id) => !picked.includes(id)) ?? rows.at(-1) ?? null;
            if (last) setPick(rows, last);
            else clearPick(null);
            return;
          }
          const id = rows[0];
          if (id) context.select(id);
        }}
        onClickCapture={onClickCapture}
        expandedIds={expandedIds}
        onExpandedChange={(ids) =>
          setClosed(new Set(expandable.filter((id) => !ids.includes(id))))
        }
        className={TREE_CLASS}
        onKeyDownCapture={onKeyDownCapture}
        onDoubleClick={onDoubleClick}
      />
    </TooltipProvider>
  );
}
