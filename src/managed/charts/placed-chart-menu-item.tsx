/**
 * DG-574: the visual editor's block menu entry for a placed chart. A chart of the library offers
 * Make a local copy: the copy belongs to this document and takes the placement. A chart of this
 * document offers Move to library: the placement stays, the chart is the same.
 */
import { DropdownMenuItem, toast } from "@elabs-ai/components-ui";
import { CopyPlus, Library } from "lucide-react";
import { useContext, useMemo } from "react";
import { replaceChartReference } from "../../document-editor/node-tools";
import { EditorReferencesContext } from "../../document-editor/references-context";
import type { BlockMenuItemProps } from "../../document-editor/visual-editor";
import type { PartPick } from "../reference-picker/model";
import { useLoadedPart } from "../reference-picker/pick-preview";
import {
  OWNED_CHART_LABELS as L,
  copyChartInto,
  moveChartToLibrary,
} from "./owned-charts";

/** `ws/<id>` → the id. A chart is always referenced without a suffix. */
const chartId = (reference: string | undefined): string | null =>
  /^ws\/([0-9a-f-]{36})$/i.exec(reference ?? "")?.[1] ?? null;

export function PlacedChartMenuItem({
  handle,
  pos,
  attributes,
  parentId,
}: BlockMenuItemProps & { parentId: string }) {
  const reference = attributes.ref;
  const id = chartId(reference);
  const pick = useMemo<PartPick | null>(
    () =>
      id ? { source: "ws", documentId: id, title: "", kind: "chart" } : null,
    [id],
  );
  const { loaded } = useLoadedPart(pick);
  // The revision this document shows; a chart placed since the last save has only its current one.
  const shown = useContext(EditorReferencesContext)?.embeds.find(
    (embed) =>
      embed.name === "chart-asset" &&
      embed.reference === reference &&
      embed.target,
  )?.target?.revisionId;
  const owned = loaded?.parentDocumentId === parentId;

  // The menu, and this item with it, is gone before the server answers: only the editor is used.
  const makeCopy = async () => {
    if (!id || !reference || !loaded) return;
    const copy = await copyChartInto(id, {
      parentDocumentId: parentId,
      revisionId: shown ?? loaded.part.revisionId,
    });
    if (!copy) return;
    let placed = false;
    try {
      const view = handle.view();
      const tr = replaceChartReference(
        view.state,
        pos,
        reference,
        `ws/${copy.id}`,
      );
      if (tr) {
        view.dispatch(tr);
        placed = true;
      }
    } catch {
      // The editor closed meanwhile: said below.
    }
    if (placed)
      toast.success(L.copied, { description: L.copiedDetail(copy.title) });
    else toast.error(L.copiedUnplaced, { description: L.copiedUnplacedDetail });
  };

  return (
    <DropdownMenuItem
      disabled={!loaded}
      data-slot={owned ? "chart-to-library" : "chart-local-copy"}
      onSelect={() => {
        if (!id) return;
        if (owned) void moveChartToLibrary(id);
        else void makeCopy();
      }}
    >
      {owned ? <Library aria-hidden /> : <CopyPlus aria-hidden />}
      {owned ? L.toLibrary : L.localCopy}
    </DropdownMenuItem>
  );
}
