/**
 * DG-191: a suggestion menu's run in the visual editor's text, for any trigger character (`/`
 * for the slash menu, `@` for the reference menu). The run is the trigger at a word start of a
 * paragraph (the line's start, or after a space, "(" or "[") and what follows it up to the
 * caret; never inside inline code, and never mid-word (`a/b`, `a@b`). Escape closes a menu for
 * its run only: `triggerDismissal`'s plugin follows that run through every edit and forgets it
 * as soon as it is not the run at the caret (deleted, or the caret left it).
 */
import type { EditorState } from "@milkdown/kit/prose/state";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { AtlasEditorHandle } from "../engine/create-editor";
import { triggerAt } from "./engine";

/** The leaf placeholder of `textBetween`: an inline picture is not a space, so no word starts there. */
const LEAF = "￼";

export interface TextTrigger {
  /** The document position of the trigger character. */
  from: number;
  /** The caret's position (the end of the query). */
  to: number;
  /** What follows the trigger, as typed. */
  query: string;
}

/** The `trigger + query` run ending at the caret (`A word @arch` → "arch"), or null. */
export function textTrigger(
  state: EditorState | null,
  trigger: string,
): TextTrigger | null {
  if (!state) return null;
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  const block = $from.parent;
  if (block.type.name !== "paragraph" || !block.isTextblock) return null;
  // Not inside inline code: a path or an address there is text, not a command.
  if ($from.marks().some((mark) => mark.type.name === "inlineCode"))
    return null;
  const text = block.textBetween(0, $from.parentOffset, undefined, LEAF);
  const match = triggerAt(text, text.length, trigger);
  if (!match) return null;
  return {
    from: $from.start() + match.start,
    to: $from.pos,
    query: match.query,
  };
}

/** How one menu remembers the run whose menu Escape closed. */
export interface TriggerDismissal {
  /** The plugin the visual editor installs. */
  plugin(): Plugin<number | null>;
  /** The position of the trigger whose menu Escape closed, or null. */
  dismissed(state: EditorState | null): number | null;
  /** Whether the menu shows for `state`: a run at the caret that Escape has not closed. */
  open(state: EditorState | null): boolean;
  /** Closes the menu for the run at the caret until that run goes. */
  dismiss(handle: AtlasEditorHandle): void;
}

/**
 * The dismissal of `trigger`'s menu. A React render can skip states, so the menu cannot decide
 * this itself: "/pic", Backspace × 4 and "/pic" again may reach it as one unchanged state.
 */
export function triggerDismissal(
  trigger: string,
  name: string,
): TriggerDismissal {
  const key = new PluginKey<number | null>(name);
  const dismissed = (state: EditorState | null) =>
    (state && key.getState(state)) ?? null;
  return {
    plugin: () =>
      new Plugin<number | null>({
        key,
        state: {
          init: () => null,
          apply(tr, value, _old, next) {
            const meta = tr.getMeta(key) as number | null | undefined;
            if (meta !== undefined) return meta;
            if (value === null) return null;
            const at = tr.mapping.map(value);
            return textTrigger(next, trigger)?.from === at ? at : null;
          },
        },
      }),
    dismissed,
    open(state) {
      const run = textTrigger(state, trigger);
      return run !== null && run.from !== dismissed(state);
    },
    dismiss(handle) {
      const view = handle.view();
      const run = textTrigger(view.state, trigger);
      if (!run) return;
      view.dispatch(
        view.state.tr.setMeta(key, run.from).setMeta("addToHistory", false),
      );
    },
  };
}
