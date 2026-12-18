/**
 * DG-542 (slice B2): a whiteboard's Export in the top bar, while it is read. The wide bar has the
 * one bare download icon every asset bar has (DG-454), opening the "Export whiteboard" dialog at
 * once; the compact bar's and the phone's More menu has "Export…" instead. Neither shows under
 * 600 px wide, where the board offers no export (`useNarrowBoard`). The dialog itself is mounted
 * by the board's page (`ManagedWhiteboard`).
 */
import { Download } from "lucide-react";
import {
  Button,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@elabs-ai/components-ui";
import { WithTooltip } from "../../shell/with-tooltip";
import { managedDocumentId } from "../../state/managed-path";
import { BOARD_EXPORT_LABELS } from "./board-export";
import { openBoardExportDialog, useNarrowBoard } from "./board-export-dialog";

/** The control that opened `item`'s menu (Radix labels the menu by its trigger). */
function menuOpener(item: HTMLElement): HTMLElement | null {
  const by = item.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return by ? item.ownerDocument.getElementById(by) : null;
}

/** The wide bar's Export on a whiteboard being read: the whole board, chosen in the dialog. */
export function BoardExportButton({ path }: { readonly path: string }) {
  const narrow = useNarrowBoard();
  const boardId = managedDocumentId(path);
  if (narrow || !boardId) return null;
  return (
    <WithTooltip label={BOARD_EXPORT_LABELS.export}>
      <Button
        variant="ghost"
        size="icon-sm"
        data-slot="board-export"
        aria-label={BOARD_EXPORT_LABELS.export}
        aria-haspopup="dialog"
        onClick={(event) =>
          openBoardExportDialog(boardId, [], event.currentTarget)
        }
      >
        <Download aria-hidden="true" />
      </Button>
    </WithTooltip>
  );
}

/** The compact bar's and the phone's More menu entry, after the File items. */
export function BoardExportMenuItem({ path }: { readonly path: string }) {
  const narrow = useNarrowBoard();
  const boardId = managedDocumentId(path);
  if (narrow || !boardId) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        data-slot="board-export-item"
        onSelect={(event) =>
          openBoardExportDialog(
            boardId,
            [],
            menuOpener(event.currentTarget as HTMLElement),
          )
        }
      >
        <Download aria-hidden="true" />
        {BOARD_EXPORT_LABELS.menuItem}
      </DropdownMenuItem>
    </>
  );
}
