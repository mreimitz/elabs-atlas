/**
 * DG-587: the page of a table or a workbook with the strip of the tables that belong together
 * under it. A workbook always has the strip; a document, story or whiteboard has it from its
 * second table on. A workbook's own page is its map; a document's map replaces the table here.
 */
import { Button } from "@elabs-ai/components-ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { openAction } from "../action-host";
import type { ManagedDocument } from "../guards";
import { TEMPLATE_LABELS, WORKBOOK_LABELS as L } from "./labels";
import {
  heldFamily,
  refreshFamily,
  useTableFamily,
  type TableFamily,
} from "./table-family";
import {
  addBlankTable,
  arrivalOf,
  clearArrival,
  letStandAlone,
  moveTableToTrash,
  renameTable,
  showInstead,
} from "./table-family-actions";
import { TableMapPage } from "./table-map-page";
import { TableStrip } from "./table-strip";
import { templateTables } from "./table-template-text";

export interface TableFamilyFrameProps {
  readonly documentId: string;
  /** Null while it loads. */
  readonly document: ManagedDocument | null;
  readonly canEdit: boolean;
  /** A presentation shows the page alone. */
  readonly plain?: boolean;
  /** A workbook's own text, once it is here. */
  readonly workbookText?: string | null;
  /** Opens the Create window for tables of this parent. */
  readonly onAddFrom?: (family: TableFamily) => void;
  /** The table's page; left out for a workbook. */
  readonly children?: ReactNode;
}

export function TableFamilyFrame({
  documentId,
  document,
  canEdit,
  plain = false,
  workbookText = null,
  onAddFrom,
  children,
}: TableFamilyFrameProps) {
  const isWorkbook = children === undefined;
  const parentId = isWorkbook
    ? documentId
    : document
      ? (document.parentDocumentId ?? null)
      : (heldFamily(documentId)?.parent.id ?? null);
  const { state, retry } = useTableFamily(
    parentId,
    document?.headRevisionId ?? "",
  );
  const [arrival] = useState(() => arrivalOf(documentId));
  useEffect(() => clearArrival(documentId), [documentId]);
  const [mapOpen, setMapOpen] = useState(false);
  const family = state.kind === "ready" ? state.value : null;
  // A table's columns or name may have changed while another page was open.
  useEffect(() => {
    if (parentId !== null && heldFamily(parentId)) void refreshFamily(parentId);
  }, [parentId]);

  const showStrip =
    !plain &&
    family !== null &&
    (family.parent.kind === "workbook" || family.tables.length > 1);
  const onMap = isWorkbook || (mapOpen && showStrip);
  const shown = onMap ? "map" : documentId;
  const show = (id: string) => {
    if (!family) return;
    if (id === "map") {
      if (family.parent.kind === "workbook")
        showInstead(documentId, family.parent.id);
      else setMapOpen(true);
    } else if (id === documentId) setMapOpen(false);
    else showInstead(documentId, id);
  };

  const template = useMemo(
    () => (isWorkbook ? templateTables(workbookText) : null),
    [isWorkbook, workbookText],
  );
  if (template && document) {
    const { id, title, kind, folderId } = document;
    return (
      <TableMapPage
        family={{ parent: { id, title, kind, folderId }, tables: template }}
        yaml={workbookText}
        canEdit={false}
        action={
          <Button
            type="button"
            data-slot="use-table-template"
            onClick={() =>
              openAction({
                kind: "create",
                folder: { id: folderId },
                initial: { kind: "table", template: id },
              })
            }
          >
            {TEMPLATE_LABELS.use}
          </Button>
        }
        onChanged={() => {}}
      />
    );
  }

  const page = !onMap ? (
    children
  ) : family === null ? (
    state.kind === "failed" ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p role="alert">{L.failed}</p>
        <Button type="button" variant="secondary" onClick={retry}>
          Retry
        </Button>
      </div>
    ) : (
      <div className="flex-1 bg-card" aria-busy="true" />
    )
  ) : (
    <TableMapPage
      family={family}
      yaml={isWorkbook ? workbookText : null}
      canEdit={canEdit}
      onOpen={show}
      onChanged={() => void refreshFamily(family.parent.id)}
    />
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative flex min-h-0 min-w-0 flex-1">{page}</div>
      {showStrip ? (
        <TableStrip
          owner={family.parent.title}
          tables={family.tables}
          shown={shown}
          onShow={show}
          arrival={arrival}
          editing={
            canEdit
              ? {
                  onRename: (id, title) => void renameTable(family, id, title),
                  onStandAlone: (id) => void letStandAlone(family, id),
                  onTrash: (id) =>
                    void moveTableToTrash(family, id, documentId),
                  keep:
                    family.parent.kind === "workbook" &&
                    family.tables.length === 1
                      ? L.lastTable
                      : null,
                  onAddBlank: () => addBlankTable(family, documentId),
                  ...(onAddFrom ? { onAddFrom: () => onAddFrom(family) } : {}),
                }
              : null
          }
        />
      ) : null}
    </div>
  );
}
