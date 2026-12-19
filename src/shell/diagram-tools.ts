/**
 * DG-164 S4 — the diagram's tools, one entry per action: its name, icon and shortcut, in the
 * toolbar vocabulary of DG-158 (`ToolSpec`). Three places draw them and read them from here: the
 * wide bar's actions (`top-bar.tsx` and the controls it mounts), the compact bar's "Diagram
 * options" menu (its fixed presentation folded into one list), and the right-click menu (the
 * floating one: it opens at the selection, by Menu or Shift+F10 too). So the same action has one
 * icon, one name and one shortcut everywhere (`.claude/rules/ui-controls.md`).
 *
 * A shortcut is written as `SHORTCUTS` (`keymap.ts`) lists it, keys joined by `-`, with `Mod`
 * for ⌘ or Ctrl. The owner of the action binds it; this table only names it.
 * `scripts/tests/diagram-tools.test.mjs` keeps the two lists in step.
 */
import {
  Link,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  PanelRightOpen,
  Presentation,
  Redo2,
  Settings2,
  SquareDashed,
  SquarePen,
  SquarePlus,
  Trash2,
  Undo2,
  Code2,
  MessageSquareShare,
  type LucideIcon,
} from "lucide-react";
import { shortcutLabel, type ToolSpec } from "../document-editor/toolbar/tools";

/** What a diagram tool is, wherever it is drawn: the identity part of a `ToolSpec`. */
export type DiagramTool = Pick<ToolSpec<unknown>, "label" | "shortcut"> & {
  readonly icon: LucideIcon;
  /** A further binding the key handler accepts, announced but not shown (Redo's Ctrl+Y). */
  readonly alsoKeys?: string;
};

const tools = {
  // The bar. Edit's key is Done's too: one action, in or out of edit mode; Done, the accent,
  // draws its word (DG-411), so it takes only the key from here.
  edit: { label: "Edit", icon: Pencil, shortcut: "E" },
  undo: { label: "Undo", icon: Undo2, shortcut: "Mod-Z" },
  redo: {
    label: "Redo",
    icon: Redo2,
    shortcut: "Mod-Shift-Z",
    alsoKeys: "Control+Y",
  },
  inspector: { label: "Inspector", icon: PanelRightOpen },
  source: { label: "Source", icon: Code2 },
  comments: { label: "Comments", icon: MessageSquare },
  present: { label: "Present", icon: Presentation, shortcut: "P" },
  // The right-click menu (DG-206, DG-286, DG-207).
  "edit-element": { label: "Edit…", icon: SquarePen },
  "edit-diagram": { label: "Edit diagram…", icon: Settings2 },
  "delete-element": { label: "Delete…", icon: Trash2 },
  "add-node": { label: "Add node here…", icon: SquarePlus },
  "add-comment": {
    label: "Add comment",
    icon: MessageSquarePlus,
    shortcut: "Shift-C",
  },
  "comment-step": { label: "Comment on this step", icon: MessageSquarePlus },
  "reattach-comment": {
    label: "Attach comment here",
    icon: MessageSquareShare,
  },
  "mark-area": { label: "Mark an area…", icon: SquareDashed },
  "copy-link": { label: "Copy link to here", icon: Link },
} as const satisfies Record<string, DiagramTool>;

export type DiagramToolId = keyof typeof tools;

export const DIAGRAM_TOOLS: Readonly<Record<DiagramToolId, DiagramTool>> =
  tools;

/** The tool's shortcut as a tooltip or a menu shows it (`⌘Z` on a Mac, `Ctrl+Z` elsewhere). */
export function toolKeys(id: DiagramToolId): string | undefined {
  const { shortcut } = DIAGRAM_TOOLS[id];
  return shortcut ? shortcutLabel(shortcut) : undefined;
}

/** The tool's shortcut for `aria-keyshortcuts`: `Mod` names both Control and Meta. */
export function toolAriaKeys(id: DiagramToolId): string | undefined {
  const { shortcut, alsoKeys } = DIAGRAM_TOOLS[id];
  if (!shortcut) return undefined;
  const plus = shortcut.replace(/-/g, "+");
  const keys = plus.includes("Mod")
    ? [plus.replace("Mod", "Control"), plus.replace("Mod", "Meta")]
    : [plus];
  return [...keys, ...(alsoKeys ? [alsoKeys] : [])].join(" ");
}

/** The diagram's right-click entries, in the menu's registry (DG-206) under these same ids. */
export const DIAGRAM_CONTEXT_TOOLS = [
  "edit-element",
  "edit-diagram",
  "delete-element",
  "add-node",
  "add-comment",
  "comment-step",
  "reattach-comment",
  "mark-area",
  "copy-link",
] as const satisfies readonly DiagramToolId[];

export type DiagramContextToolId = (typeof DIAGRAM_CONTEXT_TOOLS)[number];

/** A right-click entry's id, name and shortcut, for `registerContextAction`. */
export function contextEntry(id: DiagramContextToolId): {
  id: DiagramContextToolId;
  label: string;
  shortcut?: string;
} {
  const keys = toolKeys(id);
  return {
    id,
    label: DIAGRAM_TOOLS[id].label,
    ...(keys ? { shortcut: keys } : {}),
  };
}

/** The right-click entries' icons, for the menu's icon map (`context-menu-entries.tsx`). */
export const DIAGRAM_CONTEXT_ICONS = Object.fromEntries(
  DIAGRAM_CONTEXT_TOOLS.map((id) => [id, DIAGRAM_TOOLS[id].icon]),
) as Record<DiagramContextToolId, LucideIcon>;
