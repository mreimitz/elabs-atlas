/**
 * DG-191: the `@` reference menu of the visual editor. An `@` typed at a word start of a
 * paragraph (never mid-word, as in `a@b`, and never inside inline code) opens a list of the
 * diagrams, documents and catalog entries the page offers for what follows it; Enter, Tab or a
 * click replaces the `@word` with the chosen reference's directive, and Escape closes the menu
 * and leaves the typed text as it is (the menu stays closed for that `@word`, as the slash
 * menu's does). It is drawn in the slash menu's popover (`TriggerMenu`, `SuggestionList`).
 *
 * The editor knows no Atlas store: the page gives the list (`MentionSource.useMentions`, a React
 * hook over the reads its reference picker uses) and the insert (`MentionSource.insert`, the
 * picker's own insert path). Without a source the menu is not drawn.
 *
 * `MentionPopover` is the menu without the editor: the Markdown source editor draws its `@` menu
 * with it too (DG-160), so both modes list the same items with the same labels.
 */
import type { EditorState } from "@milkdown/kit/prose/state";
import { Selection } from "@milkdown/kit/prose/state";
import type { AtlasEditorHandle } from "./engine/create-editor";
import type { PickedReference } from "./reference-info";
import type { Suggestion } from "./suggest/engine";
import {
  textTrigger,
  triggerDismissal,
  type TextTrigger,
} from "./suggest/trigger";
import { TriggerPopover, handleAnchor } from "./suggest/trigger-menu";

export const MENTION_MENU_LABELS = {
  label: "Insert a reference",
  loading: "Looking for diagrams, documents and catalog entries…",
  empty: "Nothing matches. Keep typing, or press Escape.",
  failed: "Could not load the references. Keep typing, or press Escape.",
  hint: "Type to find · ↑↓ to move · Enter to insert",
} as const;

/** What the page lists for one `@` query. */
export interface MentionResults {
  /** "loading" until the list for this query answered; "failed" when it did not in time. */
  status: "loading" | "ready" | "failed";
  /** Each suggestion's value is the directive the reference is written as. */
  items: readonly Suggestion<PickedReference>[];
}

/** What the page gives the editor for the `@` menu. */
export interface MentionSource {
  /** A React hook: the list for `query`, or nothing to read while the menu is closed (null). */
  useMentions(query: string | null): MentionResults;
  /** Writes `spec` into the document where the caret is. */
  insert(handle: AtlasEditorHandle, spec: PickedReference): void;
}

/** The `@` run ending at the caret (`See @arch` → "arch"), or null when there is none. */
export function mentionTrigger(state: EditorState | null): TextTrigger | null {
  return textTrigger(state, "@");
}

const MENTION = triggerDismissal("@", "atlas-mention-dismissed");

/** Follows the `@word` whose menu Escape closed through every edit; the visual editor installs it. */
export function mentionDismissPlugin() {
  return MENTION.plugin();
}

/** Whether the `@` menu shows for `state`: an `@word` at the caret that Escape has not closed. */
export function mentionMenuOpen(state: EditorState | null): boolean {
  return MENTION.open(state);
}

/** Closes the `@` menu for the `@word` at the caret until that `@word` goes. */
export function dismissMention(handle: AtlasEditorHandle): void {
  MENTION.dismiss(handle);
}

/**
 * Inserts `spec` for the `@` run at the caret: the `@word` (and the space before it) goes
 * first, then the page's insert writes the directive (a block after the paragraph). The caret
 * goes back where the `@word` was,
 * so typing on continues the sentence rather than replacing the new block; a line that held
 * only the `@word` goes too (an empty line would be saved as a spacer), and the caret goes
 * after the new block.
 */
export function insertFromMention(
  handle: AtlasEditorHandle,
  spec: PickedReference,
  insert: MentionSource["insert"],
): void {
  const view = handle.view();
  const run = mentionTrigger(view.state);
  // The space before the `@word` goes with it: the reference is a block of its own, and the
  // sentence reads as it did before the `@` ("See @arch for" → "See for", "Text @arch" → "Text").
  let at: number | null = null;
  if (run) {
    const spaced = view.state.doc.textBetween(run.from - 1, run.from) === " ";
    at = spaced ? run.from - 1 : run.from;
    view.dispatch(view.state.tr.delete(at, run.to));
  }
  insert(handle, spec);
  if (at === null) return;
  const after = handle.view();
  const { state } = after;
  const $at = state.doc.resolve(Math.min(at, state.doc.content.size));
  const line = $at.parent;
  const empty =
    line.type.name === "paragraph" &&
    line.content.size === 0 &&
    $at.depth > 0 &&
    $at.node($at.depth - 1).childCount > 1;
  if (empty) {
    const start = $at.before();
    const tr = state.tr.delete(start, $at.after());
    const block = tr.doc.nodeAt(start);
    const end = Math.min(start + (block?.nodeSize ?? 0), tr.doc.content.size);
    tr.setSelection(Selection.near(tr.doc.resolve(end), 1));
    after.dispatch(tr);
  } else after.dispatch(state.tr.setSelection(Selection.near($at, -1)));
  after.focus();
}

/** The empty row's text for a list in `status`. */
export function mentionEmptyText(status: MentionResults["status"]): string {
  if (status === "loading") return MENTION_MENU_LABELS.loading;
  if (status === "failed") return MENTION_MENU_LABELS.failed;
  return MENTION_MENU_LABELS.empty;
}

/**
 * DG-485: the line the menu shows above its hint while it lists something but the search for
 * the query has not answered ("loading") or failed: the rows are then the recent parts and the
 * catalog entries matching the query, never an earlier query's answer. Null when the list is
 * the answer, or empty (its empty row says it then).
 */
export function mentionStatusText(results: MentionResults): string | null {
  if (results.status === "ready" || results.items.length === 0) return null;
  return mentionEmptyText(results.status);
}

/**
 * The `@` menu for `query` (null while closed), standing at `rect` with the keys of
 * `keyTarget`: the page's list for the query (`results`) in the shared popover.
 */
export function MentionPopover({
  query,
  results,
  keyTarget,
  rect,
  onChoose,
  onClose,
}: {
  query: string | null;
  results: MentionResults;
  keyTarget: HTMLElement | null;
  rect: DOMRect | null;
  onChoose: (spec: PickedReference) => void;
  onClose: () => void;
}) {
  return (
    <TriggerPopover
      keyTarget={keyTarget}
      rect={rect}
      open={query !== null}
      items={results.items}
      query={query ?? ""}
      // The page narrowed the list to the query already (its search decides what matches).
      filter={false}
      onChoose={(item) => onChoose(item.value)}
      onClose={onClose}
      labels={{
        label: MENTION_MENU_LABELS.label,
        empty: mentionEmptyText(results.status),
        hint: MENTION_MENU_LABELS.hint,
        status: mentionStatusText(results) ?? undefined,
      }}
      slot="atlas-mention-menu"
    />
  );
}

export function MentionMenu({
  handle,
  state,
  source,
}: {
  handle: AtlasEditorHandle;
  state: EditorState | null;
  source: MentionSource;
}) {
  const trigger = mentionTrigger(state);
  const open = mentionMenuOpen(state) && trigger !== null;
  const query = open ? trigger.query : null;
  const results = source.useMentions(query);
  const { keyTarget, rect } = open
    ? handleAnchor(handle, trigger.from)
    : { keyTarget: null, rect: null };
  return (
    <MentionPopover
      query={query}
      results={results}
      keyTarget={keyTarget}
      rect={rect}
      onChoose={(spec) => insertFromMention(handle, spec, source.insert)}
      onClose={() => dismissMention(handle)}
    />
  );
}
