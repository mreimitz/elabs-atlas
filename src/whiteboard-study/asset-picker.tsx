/**
 * DG-532 study (candidate A): a minimal "Add Atlas asset" list, enough to place the two preview
 * types on the board. Not DG-537's picker (search, preview pane): it lists the signed-in
 * person's private diagrams and documents, then the shared ones they can read, through the
 * existing read route `GET /api/v1/documents` (`listDocuments`, views `mine` and
 * `shared-drafts`, first page of each), and Enter or a click places the chosen one.
 */
import { useEffect, useState } from "react";
import { Dialog } from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { kindIcon, kindLabel } from "../managed/asset-kinds";
import type { DocumentKind } from "../managed/guards";
import { managedClient } from "../managed/store";
import { previewTypeOf } from "./previews";

export const PICKER_LABELS = {
  title: "Add Atlas asset",
  description:
    "Your diagrams and documents. Choose one to place it on the board.",
  loading: "Loading…",
  empty: "No assets match.",
  failed: "The list could not be loaded.",
  close: "Cancel",
} as const;

export interface PickedAsset {
  id: string;
  title: string;
  kind: DocumentKind;
}

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: PickedAsset[] }
  | { status: "error" };

export function AssetPicker({
  open,
  onOpenChange,
  onPick,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (asset: PickedAsset) => void;
  /** Where focus goes when the list closes (the board's canvas). */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [state, setState] = useState<ListState>({ status: "loading" });
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    const client = managedClient();
    const list = (view: "mine" | "shared-drafts") =>
      client.listDocuments({ view, limit: 100, signal: controller.signal });
    Promise.all([list("mine"), list("shared-drafts")])
      .then(([mine, shared]) => {
        const seen = new Set<string>();
        return [...mine.items, ...shared.items].filter(
          (doc) =>
            previewTypeOf(doc.kind) && !seen.has(doc.id) && seen.add(doc.id),
        );
      })
      .then(
        (docs) =>
          setState({
            status: "ready",
            items: docs.map((doc) => ({
              id: doc.id,
              title: doc.title,
              kind: doc.kind,
            })),
          }),
        () => {
          if (!controller.signal.aborted) setState({ status: "error" });
        },
      );
    return () => controller.abort();
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="sm"
        variant="read-only"
        data-slot="whiteboard-asset-picker"
        title={PICKER_LABELS.title}
        description={PICKER_LABELS.description}
        closeLabel={PICKER_LABELS.close}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {state.status === "ready" && state.items.length > 0 ? (
          <ul className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
            {state.items.map((item) => {
              const Icon = kindIcon(item.kind);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                    onClick={() => onPick(item)}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {item.title}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {kindLabel(item.kind)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {state.status === "loading"
              ? PICKER_LABELS.loading
              : state.status === "error"
                ? PICKER_LABELS.failed
                : PICKER_LABELS.empty}
          </p>
        )}
      </DialogShell>
    </Dialog>
  );
}
