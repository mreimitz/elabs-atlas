/**
 * DG-159: the engine's own keys beyond the presets'. Alt+Arrow moves the block the selection
 * sits in (`block-moves.ts`), the keyboard way of dragging it. The combination is free in
 * every preset and in the browsers (Option+Arrow on a Mac is word movement only with Shift).
 *
 * DG-193: Cmd+D (Ctrl+D) duplicates that block. Cmd+Backspace (Ctrl+Backspace) on a selected
 * block (a node selection, as the handle makes it) is the preset's own key: its base keymap
 * deletes the selection, in one undo step; with a caret in text it deletes as text does.
 */
import { keymap } from "@milkdown/kit/prose/keymap";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";
import { duplicateBlock, moveBlock } from "./block-moves";

function move(direction: -1 | 1) {
  return (
    state: EditorState,
    dispatch?: (tr: Transaction) => void,
  ): boolean => {
    const tr = moveBlock(state, direction);
    if (!tr) return false;
    dispatch?.(tr);
    return true;
  };
}

function duplicate(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const tr = duplicateBlock(state);
  if (!tr) return false;
  dispatch?.(tr);
  return true;
}

export const atlasKeymap = $prose(() =>
  keymap({
    "Alt-ArrowUp": move(-1),
    "Alt-ArrowDown": move(1),
    "Mod-d": duplicate,
  }),
);
