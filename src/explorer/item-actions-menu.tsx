/**
 * An explorer item's "…" menu (owner 2026-10-22: one dropdown instead of a row of buttons): the
 * design system's `DropdownMenu` holding the same entries as the item's right-click menu
 * (`item-context-menu.tsx`), drawn by `MenuEntryItems`, so no surface keeps a second list. It
 * sits on a card, at the end of a list row, and in the detail card beside the primary action.
 *
 * Inside a card or row the button keeps its own keys and double-click (the browser's would open
 * the item), and it leaves the tab order: the item itself is the grid's tab stop, and Shift+F10
 * opens the same entries from it. After an entry's dialog, focus goes back to `returnTo` (the
 * card or row), else to this button.
 */
import { useRef } from "react";
import { MoreHorizontal } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { useHeldDropdown, type BeforeOpen } from "../managed/document-watch";
import { MenuEntryItems, type DrawnMenuEntry } from "../managed/menu-entries";
import { EXPLORER_LABELS } from "./explorer-labels";

export function ItemActionsMenu({
  name,
  entries,
  inItem = false,
  variant = "ghost",
  onOpen,
  className,
}: {
  /** The item's name, for the button's label. */
  name: string;
  /** The item's entries (`useItemEntries`), or the detail card's choice of them. */
  entries: readonly DrawnMenuEntry[];
  /** The button sits inside a card or row: off the tab order, focus going back to the item. */
  inItem?: boolean;
  /** Outlined beside the detail card's primary button; plain on a card or row. */
  variant?: "ghost" | "outline";
  /**
   * The menu opens (a card selects its item, as its right-click menu does). A promise holds the
   * menu until it settles (DG-210: a document's Watch state, so the first open lists Watch).
   */
  onOpen?: BeforeOpen;
  className?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  // An entry was chosen: it moves focus itself (its dialog, the opened folder or document).
  const chosen = useRef(false);
  const held = useHeldDropdown(onOpen);
  if (entries.length === 0) return null;
  const returnTo = (): HTMLElement | null =>
    (inItem
      ? trigger.current?.closest<HTMLElement>("[data-explorer-item]")
      : null) ?? trigger.current;
  return (
    <DropdownMenu open={held.open} onOpenChange={held.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant={variant}
          size="icon-sm"
          aria-label={EXPLORER_LABELS.moreActions(name)}
          data-slot="item-actions"
          data-menu-items={entries.map((entry) => entry.id).join(" ")}
          tabIndex={inItem ? -1 : undefined}
          className={cn("shrink-0", className)}
          onKeyDown={inItem ? (event) => event.stopPropagation() : undefined}
          onDoubleClick={
            inItem ? (event) => event.stopPropagation() : undefined
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (chosen.current) {
            chosen.current = false;
            event.preventDefault();
            return;
          }
          // Dismissed from inside an item: the item takes focus back, as after its right-click menu.
          if (inItem) {
            event.preventDefault();
            returnTo()?.focus();
          }
        }}
      >
        <MenuEntryItems
          as="dropdown"
          entries={entries}
          trigger={returnTo}
          onChoose={() => {
            chosen.current = true;
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
