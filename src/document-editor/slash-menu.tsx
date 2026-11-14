/**
 * Owner walk-through 2026-10-19, DG-191: a slash command in the visual editor. A `/` typed at any
 * word start of a paragraph (the line's start, or after a space, "(" or "[") opens the Insert
 * menu's choices at the slash; what follows it filters them by title and alias (`/pic`, `/img`
 * and `/figure` → Picture). Up and Down move, Enter or Tab inserts (the `/word` is removed
 * first), Escape closes the menu and leaves the typed text as it is; the menu stays closed for
 * that `/word` (`slashDismissPlugin` follows it through every edit, so a `/word` deleted and
 * typed again opens the menu however fast it was typed). The choices are the toolbar's own (`documentToolGroups`'s Insert, read through
 * `choiceSuggestions`), so the slash menu and the Insert palette never differ. The menu is drawn
 * in a portal, inside the window, so a column's box never clips it.
 */
import type { EditorState } from "@milkdown/kit/prose/state";
import { useMemo } from "react";
import type { DocumentToolContext } from "./document-tools";
import type { AtlasEditorHandle } from "./engine/create-editor";
import { choiceSuggestions, toolChoices } from "./suggest/choices";
import type { Suggestion } from "./suggest/engine";
import { textTrigger, triggerDismissal } from "./suggest/trigger";
import { TriggerMenu } from "./suggest/trigger-menu";
import type { ToolChoice, ToolGroup } from "./toolbar/tools";

export const SLASH_MENU_LABELS = {
  label: "Insert a block",
  empty: "Nothing matches. Keep typing, or press Escape.",
  hint: "Type to filter · ↑↓ to move · Enter to insert",
} as const;

export interface SlashTrigger {
  /** The document position of the `/`. */
  from: number;
  /** The caret's position (the end of the query). */
  to: number;
  /** What follows the `/`, lowercased (`/Pic` → "pic"). */
  query: string;
}

/** The slash run ending at the caret (`A word /pic` → "pic"), or null when there is none. */
export function slashTrigger(state: EditorState | null): SlashTrigger | null {
  const run = textTrigger(state, "/");
  return run ? { ...run, query: run.query.toLowerCase() } : null;
}

/** The slash query of the selection (`/call` → "call"), or null when there is none. */
export function slashQuery(state: EditorState | null): string | null {
  return slashTrigger(state)?.query ?? null;
}

/**
 * Remembers the slash whose menu Escape closed, through every transaction (`triggerDismissal`).
 * The visual editor installs its plugin; the menu reads it from the state it is given.
 */
const SLASH = triggerDismissal("/", "atlas-slash-dismissed");

export function slashDismissPlugin() {
  return SLASH.plugin();
}

/** The position of the slash whose menu Escape closed, or null. */
export function slashDismissed(state: EditorState | null): number | null {
  return SLASH.dismissed(state);
}

/** Whether the slash menu shows for `state`: a `/word` at the caret that Escape has not closed. */
export function slashMenuOpen(state: EditorState | null): boolean {
  return SLASH.open(state);
}

/** Closes the slash menu for the `/word` at the caret until that `/word` goes. */
export function dismissSlash(handle: AtlasEditorHandle): void {
  SLASH.dismiss(handle);
}

/** The slash menu's suggestions: the Insert tool's choices, as the Insert palette lists them. */
export function slashSuggestions(
  groups: readonly ToolGroup<DocumentToolContext>[],
  context: DocumentToolContext,
): Suggestion<ToolChoice<DocumentToolContext>>[] {
  return choiceSuggestions(toolChoices(groups, "insert"), context);
}

/**
 * Runs `choice` for the slash run at the caret: the `/word` goes first, so the block lands where
 * it was typed, and the choice acts on the editor's state after that deletion.
 */
export function insertFromSlash(
  handle: AtlasEditorHandle,
  context: DocumentToolContext,
  choice: ToolChoice<DocumentToolContext>,
): void {
  const view = handle.view();
  const current = slashTrigger(view.state);
  if (current) view.dispatch(view.state.tr.delete(current.from, current.to));
  choice.run({ ...context, state: view.state });
}

export function SlashMenu({
  handle,
  state,
  groups,
  context,
}: {
  handle: AtlasEditorHandle;
  state: EditorState | null;
  groups: ToolGroup<DocumentToolContext>[];
  context: DocumentToolContext;
}) {
  const trigger = slashTrigger(state);
  const items = useMemo(
    () => slashSuggestions(groups, context),
    [groups, context],
  );
  return (
    <TriggerMenu
      handle={handle}
      // The slash whose menu Escape closed stays closed while that `/word` is there.
      open={slashMenuOpen(state)}
      from={trigger?.from ?? null}
      items={items}
      query={trigger?.query ?? ""}
      onChoose={(item) => insertFromSlash(handle, context, item.value)}
      onClose={() => dismissSlash(handle)}
      labels={SLASH_MENU_LABELS}
      slot="atlas-slash-menu"
    />
  );
}
