/**
 * DG-158: the toolbar shell's vocabulary, apart from any editor. A page describes what its
 * toolbar can do as groups of tools over its own context (`C`: the document editor's handle and
 * state, the diagram page's canvas state), and the two presentations (`FixedToolbar`,
 * `FloatingToolbar`) draw them. A tool says whether it is active and enabled for the context
 * it is given and what it does; the shell never knows what a context is.
 */
import type { ComponentType } from "react";

export interface ToolIconProps {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}

export type ToolIcon = ComponentType<ToolIconProps>;

/** One choice of a `select` or `menu` tool. */
export interface ToolChoice<C> {
  id: string;
  label: string;
  icon?: ToolIcon;
  /** Shown after the label (a keyboard shortcut, a hint). */
  detail?: string;
  /** A menu groups its choices under this heading, in first-seen order (owner report 2026-10-19). */
  group?: string;
  /** DG-191: other names a search for the choice matches (`img`, `pic`, `figure`). */
  aliases?: readonly string[];
  /** DG-191: a short line under the label in a searchable list. */
  subtext?: string;
  /**
   * DG-285: a visual choice (a band, a piece of artwork) that the Insert gallery draws as a tile
   * with this preview. A click selects the tile and shows it larger; Insert block then commits it
   * once. Enter on the highlighted choice still inserts it at once, and the slash menu lists it
   * as a row.
   */
  preview?: ToolIcon;
  isActive?: (context: C) => boolean;
  isEnabled?: (context: C) => boolean;
  /** DG-194: whether the choice is listed at all (Turn into lists only the block's family). */
  isShown?: (context: C) => boolean;
  /**
   * DG-194: in a `select`, a choice that is on or off by itself beside the one-of choices
   * (Width's Card): drawn as a checkbox after them, never named as the current choice.
   */
  check?: boolean;
  run: (context: C) => void;
}

/** DG-191: a `menu` tool opened as a searchable palette instead of a plain menu. */
export interface ToolSearch {
  /** The search box's placeholder and accessible name. */
  placeholder: string;
  /** Shown when nothing matches. */
  empty: string;
  /**
   * DG-285: the gallery's filters above the search box ("Layout" shows Bands and layout), after
   * an "All" that shows every group.
   */
  categories?: readonly ToolCategory[];
  /** DG-285: the gallery's words; required with a choice that has a `preview`. */
  gallery?: ToolGalleryLabels;
}

/** DG-285: one filter of the Insert gallery: the choice groups it shows. */
export interface ToolCategory {
  id: string;
  label: string;
  groups: readonly string[];
}

export interface ToolGalleryLabels {
  /** The filter that shows every group. */
  all: string;
  /** The filters' accessible name. */
  categories: string;
  /** Commits the selected tile once. */
  insert: string;
  /** Clears the selection and keeps the gallery open. */
  cancel: string;
  /** The preview area's accessible name. */
  selected: string;
}

export interface ToolSpec<C> {
  id: string;
  label: string;
  icon: ToolIcon;
  /**
   * `button` runs once; `toggle` is pressed while active; `select` shows the active choice's
   * label and opens its choices; `menu` opens its choices under the icon.
   */
  kind: "button" | "toggle" | "select" | "menu";
  /** The keyboard shortcut, for the tooltip (the editor binds it, not the shell). */
  shortcut?: string;
  isActive?: (context: C) => boolean;
  isEnabled?: (context: C) => boolean;
  /** Whether the tool is drawn at all (a grid's tools show only inside a grid). */
  isShown?: (context: C) => boolean;
  run?: (context: C) => void;
  choices?: ToolChoice<C>[];
  /** GitHub #20: a `select`'s line under its choices, saying why they are off; none: no line. */
  note?: (context: C) => string | null;
  /** A `menu` with a search box over its choices (DG-191: the document editor's Insert). */
  search?: ToolSearch;
  /** Whether the floating toolbar shows it (default: the group decides). */
  floating?: boolean;
}

export interface ToolGroup<C> {
  id: string;
  label: string;
  tools: ToolSpec<C>[];
  /** Whether the floating toolbar shows this group's tools (a tool may override). */
  floating?: boolean;
}

/** The tools of `groups` the floating presentation shows for `context`, keeping the group order. */
export function floatingTools<C>(
  groups: ToolGroup<C>[],
  context: C,
): ToolGroup<C>[] {
  return shownTools(groups, context)
    .map((group) => ({
      ...group,
      tools: group.tools.filter(
        (tool) => tool.floating ?? group.floating ?? false,
      ),
    }))
    .filter((group) => group.tools.length > 0);
}

/** The groups with only the tools shown for `context`; empty groups leave. */
export function shownTools<C>(
  groups: ToolGroup<C>[],
  context: C,
): ToolGroup<C>[] {
  return groups
    .map((group) => ({
      ...group,
      tools: group.tools.filter((tool) => {
        try {
          return tool.isShown ? tool.isShown(context) : true;
        } catch {
          return false;
        }
      }),
    }))
    .filter((group) => group.tools.length > 0);
}

/** DG-194: the choices of a `select` or `menu` tool listed for `context`. */
export function shownChoices<C>(
  choices: readonly ToolChoice<C>[] | undefined,
  context: C,
): ToolChoice<C>[] {
  return (choices ?? []).filter((choice) => {
    try {
      return choice.isShown ? choice.isShown(context) : true;
    } catch {
      return false;
    }
  });
}

export function isEnabled<C>(
  tool: { isEnabled?: (c: C) => boolean },
  context: C,
): boolean {
  try {
    return tool.isEnabled ? tool.isEnabled(context) : true;
  } catch {
    return false;
  }
}

export function isActive<C>(
  tool: { isActive?: (c: C) => boolean },
  context: C,
): boolean {
  try {
    return tool.isActive ? tool.isActive(context) : false;
  } catch {
    return false;
  }
}

/** The platform's modifier key name for a shortcut written with `Mod`. */
export function shortcutLabel(shortcut: string): string {
  const mac =
    typeof navigator !== "undefined" &&
    /Mac|iP(hone|ad|od)/.test(navigator.platform);
  return shortcut
    .replace(/Mod/g, mac ? "⌘" : "Ctrl")
    .replace(/Shift/g, mac ? "⇧" : "Shift")
    .replace(/Alt/g, mac ? "⌥" : "Alt")
    .replace(/-/g, mac ? "" : "+");
}
