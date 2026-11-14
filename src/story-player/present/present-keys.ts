/**
 * Present's keys (DG-291 scope 6): the story map of DG-289 (`→`/`Space` Continue, `←` Back,
 * `↑` Return, `↓` Explore) plus the remote-clicker keys `PageDown`/`PageUp` (advance, go back),
 * `B` (blank the audience), `N` (notes) and `S` (search). Focus rules are the chrome's
 * (`storyKeyOperation`): nothing fires in a text field, media, an active canvas, a frame, an
 * open menu or dialog, on key repeat or with a modifier. `Esc` closes the search dialog first
 * (the dialog owns it); in the story it only leaves a frame. `M` and `Home` belong to Explore's
 * map and overview (DG-292) and do nothing in Present.
 */
import {
  storyKeyOperation,
  type FocusContext,
  type StoryKeyEvent,
} from "../chrome/story-keys";

export type PresentKeyOp =
  | "continue"
  | "back"
  | "return"
  | "explore"
  | "blank"
  | "notes"
  | "search"
  | "leave-frame";

/** The keys Present adds to the story map, as `docs/keyboard.md` writes them. */
export const PRESENT_KEYS: readonly {
  readonly key: string;
  readonly name: string;
  readonly op: PresentKeyOp;
}[] = [
  { key: "PageDown", name: "PageDown", op: "continue" },
  { key: "PageUp", name: "PageUp", op: "back" },
  { key: "b", name: "B", op: "blank" },
  { key: "n", name: "N", op: "notes" },
  { key: "s", name: "S", op: "search" },
];

const ALIAS: Readonly<Record<string, string>> = {
  PageDown: "ArrowRight",
  PageUp: "ArrowLeft",
};

/** The Present operation for a keydown, or null when the key is someone else's. */
export function presentKeyOperation(
  event: StoryKeyEvent,
  context: FocusContext = {},
): PresentKeyOp | null {
  const alias = ALIAS[event.key];
  if (alias) {
    const op = storyKeyOperation({ ...event, key: alias }, context);
    return op === "continue" || op === "back" ? op : null;
  }
  const letter = PRESENT_KEYS.find(
    (row) => row.key.length === 1 && row.key === event.key.toLowerCase(),
  );
  if (letter) {
    // The story owns the keyboard where it would take `→`: reuse the chrome's focus rules.
    const owns =
      storyKeyOperation({ ...event, key: "ArrowRight" }, context) ===
      "continue";
    return owns ? letter.op : null;
  }
  const op = storyKeyOperation(event, context);
  switch (op) {
    case "continue":
    case "back":
    case "return":
    case "explore":
    case "leave-frame":
      return op;
    default:
      return null;
  }
}
