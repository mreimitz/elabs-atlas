/**
 * DG-540: the visual editor's block menu entries for a placed board (`::whiteboard`): "Open
 * whiteboard" opens the board's page, "Edit reference…" opens the picker on the board's preview
 * and scope form, set to what the figure shows now (`ReferencePickerDialog`'s `edit`). Remove is
 * the menu's own Delete. A newer revision of the board is offered once, by the document bar's
 * Update pins (DG-469), never again here.
 */
import { DropdownMenuItem } from "@elabs-ai/components-ui";
import { Pencil } from "lucide-react";
import type { AtlasEditorHandle } from "../../document-editor/engine/create-editor";
import type { BlockMenuItemProps } from "../../document-editor/visual-editor";
import { toHash } from "../../routes/use-hash";
import {
  readBoardScopeAttribute,
  type BoardScope,
} from "../../spec/whiteboard-embed-scope.mjs";
import { managedPath } from "../../state/managed-path";
import { kindIcon } from "../asset-kinds";

export const PLACED_WHITEBOARD_LABELS = {
  open: "Open whiteboard",
  edit: "Edit reference…",
} as const;

/** What Edit reference… was asked for: the placement, and the scope it shows now. */
export interface WhiteboardEdit {
  handle: AtlasEditorHandle;
  pos: number;
  /** As written: `ws/<id>`. */
  reference: string;
  documentId: string;
  /** Undefined: the whole board, or a scope that does not read (the form starts whole). */
  scope: BoardScope | undefined;
}

/** `ws/<id>` → the id. A board is always referenced without a suffix. */
const boardId = (reference: string | undefined): string | null =>
  /^ws\/([0-9a-f-]{36})$/i.exec(reference ?? "")?.[1] ?? null;

export function PlacedWhiteboardMenuItems({
  handle,
  pos,
  attributes,
  onEdit,
}: BlockMenuItemProps & { onEdit: (edit: WhiteboardEdit) => void }) {
  const reference = attributes.ref;
  const id = boardId(reference);
  if (!id || !reference) return null;
  const Icon = kindIcon("whiteboard");
  const written = attributes.scope;
  const read =
    typeof written === "string" ? readBoardScopeAttribute(written) : null;
  const scope = read && !("problem" in read) ? read : undefined;
  return (
    <>
      <DropdownMenuItem asChild data-slot="whiteboard-open">
        <a href={toHash({ kind: "doc", path: managedPath(id) })}>
          <Icon aria-hidden />
          {PLACED_WHITEBOARD_LABELS.open}
        </a>
      </DropdownMenuItem>
      <DropdownMenuItem
        data-slot="whiteboard-edit-reference"
        onSelect={() =>
          onEdit({ handle, pos, reference, documentId: id, scope })
        }
      >
        <Pencil aria-hidden />
        {PLACED_WHITEBOARD_LABELS.edit}
      </DropdownMenuItem>
    </>
  );
}
