/**
 * DG-206 — the registry behind Atlas's right-click menu. React-free.
 *
 * An action says where it sits (`group`), when it applies (`when`) and what it does (`run`).
 * The menu draws the groups in one fixed order, `edit`, `comment`, `link`, with a separator
 * between non-empty groups, and leaves out every action whose `when` is false. This item
 * registers Copy link to here (`context-menu.tsx`); Add comment is registered later by the
 * comment items (DG-207, DG-208, DG-209) with `registerContextAction({ group: "comment", … })`.
 *
 * DG-534: a whiteboard's entries are registered with `board: true` and use two more groups,
 * `arrange` (z order, lock) and `view` (Select all, Fit board), drawn after `edit`. A board action
 * applies only to a board target and every other action only to a target that is not one.
 * DG-536 adds `paste`, `insert` and `add` for what the board's menu puts on the board, and
 * `submenu`.
 *
 * DG-229: a story's entries (its slides and its map) are registered with `story: true`, kept apart
 * from the others the same way.
 */
import {
  isBoardTarget,
  isStoryTarget,
  type ContextTarget,
} from "./context-targets";

export type ContextGroup =
  "edit" | "arrange" | "paste" | "insert" | "add" | "view" | "comment" | "link";

/** The order the groups are drawn in. */
export const CONTEXT_GROUP_ORDER: readonly ContextGroup[] = [
  "edit",
  "arrange",
  "paste",
  "insert",
  "add",
  "view",
  "comment",
  "link",
];

export interface ContextAction {
  /** Unique; registering the same id again replaces the earlier action. */
  id: string;
  group: ContextGroup;
  label: string;
  /** Shown beside the label, for example `⇧C`. Display only: the owner of the action binds it. */
  shortcut?: string;
  /** Whether the action applies to this target; absent means always. */
  when?: (target: ContextTarget) => boolean;
  /** DG-534: a whiteboard entry; it applies to board targets only, and others never to them. */
  board?: boolean;
  /** DG-229: a story entry; it applies to story targets only, and others never to them. */
  story?: boolean;
  /**
   * DG-536: the submenu the action is drawn in, with the actions right before and after it that
   * name the same one. The submenu stands where the first of them would.
   */
  submenu?: { readonly id: string; readonly label: string };
  run: (target: ContextTarget) => void;
}

export interface ContextActionGroup {
  group: ContextGroup;
  actions: ContextAction[];
}

/**
 * The actions that apply to `target`, grouped in `CONTEXT_GROUP_ORDER` (registration order inside
 * a group); a group without an applicable action is left out. Pure, for the tests.
 */
export function groupContextActions(
  actions: readonly ContextAction[],
  target: ContextTarget,
): ContextActionGroup[] {
  const board = isBoardTarget(target);
  const story = isStoryTarget(target);
  const applicable = actions.filter(
    (action) =>
      (action.board === true) === board &&
      (action.story === true) === story &&
      (action.when?.(target) ?? true),
  );
  return CONTEXT_GROUP_ORDER.map((group) => ({
    group,
    actions: applicable.filter((action) => action.group === group),
  })).filter((entry) => entry.actions.length > 0);
}

const registered: ContextAction[] = [];

/** Adds `action` to the menu; returns its removal. The same `id` replaces the earlier action. */
export function registerContextAction(action: ContextAction): () => void {
  const at = registered.findIndex((entry) => entry.id === action.id);
  if (at >= 0) registered.splice(at, 1, action);
  else registered.push(action);
  return () => {
    const now = registered.indexOf(action);
    if (now >= 0) registered.splice(now, 1);
  };
}

/** DG-164 S4: the registered action with this id, if any (for the tests). */
export function registeredContextAction(id: string): ContextAction | undefined {
  return registered.find((action) => action.id === id);
}

/** The registered actions that apply to `target`, grouped for drawing. */
export function contextActionsFor(target: ContextTarget): ContextActionGroup[] {
  return groupContextActions(registered, target);
}
