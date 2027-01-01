/**
 * DG-207 — the top bar's quiet Comments toggle (the view group, beside Present), and its entry
 * in the compact bar's options menu, which act alike. Pressed: the marks show and the panel may
 * open; turning it on opens the panel, and so does a press while the marks show with the panel
 * closed; turning it off (a press with the panel open) hides every mark and the panel. The choice
 * is kept per person (`store.ts`). Shown only while a hosted diagram binds the comments host.
 */
import { DropdownMenuCheckboxItem, IconButton } from "@elabs-ai/components-ui";
import { DIAGRAM_TOOLS } from "../shell/diagram-tools"; // DG-164 S4
import { comments, openCount } from "./store";
import { useComments } from "./use-comments";

/** DG-164 S4: one name for the toggle and its menu entry, from the diagram's tool table. */
const COMMENTS = DIAGRAM_TOOLS.comments;

export const TOGGLE_LABELS = {
  show: COMMENTS.label,
  count: (n: number) => (n === 1 ? "1 open comment" : `${n} open comments`),
} as const;

/** DG-665: one press, from the toolbar or the menu. Marks shown but the panel closed (after a
 * reload, or Details took the slot): it opens the panel; only a press with the panel open, or
 * with the marks hidden, changes what shows. */
function toggleComments() {
  const { visible, panelOpen } = comments.store.get();
  if (visible && !panelOpen) comments.openPanel();
  else comments.setVisible(!visible);
}

export function CommentsToggle() {
  const bound = useComments((s) => s.host !== null);
  const visible = useComments((s) => s.visible);
  const open = useComments(openCount);
  if (!bound) return null;
  return (
    <IconButton
      label={TOGGLE_LABELS.show}
      icon={<COMMENTS.icon />}
      variant="ghost"
      size="icon-sm"
      data-slot="comments-toggle"
      aria-pressed={visible}
      aria-description={open > 0 ? TOGGLE_LABELS.count(open) : undefined}
      onClick={toggleComments}
    />
  );
}

export function CommentsMenuItem() {
  const bound = useComments((s) => s.host !== null);
  const visible = useComments((s) => s.visible);
  if (!bound) return null;
  return (
    <DropdownMenuCheckboxItem
      checked={visible}
      onCheckedChange={toggleComments}
    >
      {TOGGLE_LABELS.show}
    </DropdownMenuCheckboxItem>
  );
}
