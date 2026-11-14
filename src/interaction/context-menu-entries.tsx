/**
 * DG-206 — the inside of Atlas's right-click menu, shared by the canvas's and the document's:
 * the target's name in the header, then the registered actions in their groups.
 */
import {
  ClipboardPaste,
  Copy,
  Link,
  MessageSquarePlus,
  MessageSquareShare,
  PencilLine,
  Scissors,
  Settings2,
  SquareDashed,
  SquarePen,
  Text,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@elabs-ai/components-ui";
import type { ContextActionGroup } from "./context-actions";
import type { ContextTarget } from "./context-targets";

/** The icon an action shows; the comment items add theirs with their actions. */
export const CONTEXT_ACTION_ICONS: Record<string, LucideIcon> = {
  // DG-286: the diagram element edit modal (`element-edit-modal.tsx`).
  "edit-element": SquarePen,
  "edit-diagram": Settings2,
  "delete-element": Trash2,
  "cut-selection": Scissors,
  "copy-selection": Copy,
  "paste-selection": ClipboardPaste,
  "copy-link": Link,
  "copy-block-link": Link,
  "mark-area": SquareDashed,
  "mark-section": Text,
  // DG-208: a document's comment entries (the toolbar's Comment uses the same icon).
  "add-document-comment": MessageSquarePlus,
  // DG-209: Suggest a change on plain words.
  "suggest-document-change": PencilLine,
  "comment-on-figure": MessageSquarePlus,
  "comment-on-placement": MessageSquarePlus,
  "reattach-document-comment": MessageSquareShare,
};

export function ContextMenuEntries({
  target,
  groups,
  headerSlot,
}: {
  target: ContextTarget;
  groups: readonly ContextActionGroup[];
  /** The header's `data-slot`. */
  headerSlot: string;
}) {
  return (
    <>
      <ContextMenuLabel data-slot={headerSlot}>{target.label}</ContextMenuLabel>
      <ContextMenuSeparator />
      {groups.map((entry, index) => (
        <div key={entry.group} role="group" data-menu-group={entry.group}>
          {index > 0 ? <ContextMenuSeparator /> : null}
          {entry.actions.map((action) => {
            const Icon = CONTEXT_ACTION_ICONS[action.id];
            return (
              <ContextMenuItem
                key={action.id}
                data-menu-entry={action.id}
                onSelect={() => action.run(target)}
              >
                {Icon ? <Icon aria-hidden="true" /> : null}
                {action.label}
                {action.shortcut ? (
                  <ContextMenuShortcut>{action.shortcut}</ContextMenuShortcut>
                ) : null}
              </ContextMenuItem>
            );
          })}
        </div>
      ))}
    </>
  );
}
