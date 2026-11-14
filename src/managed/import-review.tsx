/**
 * DG-131: the reference review of a YAML import. One row per broken value with one searchable
 * picker (no link, the import's own files, the catalog, published diagrams and components);
 * Import hands the picks to the waiting import, Cancel or closing creates nothing. Rows are laid
 * out like "Review replacements" (`components/component-workflow.tsx`). Hosted only: `app.tsx`
 * mounts the host for a managed session.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Dialog, ModelPicker, Text } from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { currentCatalog } from "../catalog/catalog-bundle";
import {
  choiceId,
  IMPORT_REVIEW_LABELS as L,
  initialPicks,
  loadPublishedCandidates,
  parseChoice,
  pickerGroups,
  type Choice,
  type PickerContext,
} from "./import-review-model";
import { importReviewStore, type PendingReview } from "./import-review-store";
import { knownFolders, managedClient, managedNavStore } from "./store";

/** Shows the review an import is waiting on, if any. */
export function ImportReviewHost() {
  const { pending } = useSyncExternalStore(
    importReviewStore.subscribe,
    importReviewStore.get,
  );
  return pending ? (
    <ImportReviewDialog key={pending.id} pending={pending} />
  ) : null;
}

function ImportReviewDialog({ pending }: { pending: PendingReview }) {
  const { rows } = pending.scan;
  const [picks, setPicks] = useState(() => initialPicks(rows));
  const wantsPublished = rows.some((row) => row.groups.includes("published"));
  const [published, setPublished] = useState<PickerContext["published"]>(
    wantsPublished ? { status: "loading" } : { status: "ready", items: [] },
  );
  useEffect(() => {
    if (!wantsPublished) return;
    const controller = new AbortController();
    const folders = knownFolders(managedNavStore.get());
    loadPublishedCandidates(
      managedClient(),
      (id) => folders.find((folder) => folder.id === id)?.name ?? null,
      controller.signal,
    )
      .then((items) => setPublished({ status: "ready", items }))
      .catch(() => {
        if (!controller.signal.aborted) setPublished({ status: "error" });
      });
    return () => controller.abort();
  }, [wantsPublished]);
  const catalog = useMemo(() => [...new Set(currentCatalog().values())], []);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) pending.settle(null);
      }}
    >
      <ImportReviewBody
        context={{ scan: pending.scan, picks, catalog, published }}
        onPick={(value, choice) =>
          setPicks((current) => new Map(current).set(value, choice))
        }
        onCancel={() => pending.settle(null)}
        onImport={() => pending.settle(picks)}
      />
    </Dialog>
  );
}

/** The review inside an open dialog: heading, one row per broken value, actions. */
export function ImportReviewBody({
  context,
  onPick,
  onCancel,
  onImport,
}: {
  context: PickerContext;
  onPick: (value: string, choice: Choice) => void;
  onCancel: () => void;
  onImport: () => void;
}) {
  const { scan } = context;
  const files = new Set(scan.rows.flatMap((row) => row.files)).size;
  return (
    <DialogShell
      size="md"
      title={L.title}
      description={L.description(scan.rows.length, files)}
      bodyClassName="divide-y divide-border"
      secondary={{ label: L.cancel, closes: false, onClick: onCancel }}
      primary={{ label: L.import, onClick: onImport }}
    >
      <ImportReviewRows context={context} onPick={onPick} />
    </DialogShell>
  );
}

/** One row per broken value, each with its searchable replacement picker. */
export function ImportReviewRows({
  context,
  onPick,
}: {
  context: PickerContext;
  onPick: (value: string, choice: Choice) => void;
}) {
  const { scan, picks } = context;
  return (
    <>
      {scan.rows.map((row) => {
        const groups = pickerGroups(row, context);
        const value = choiceId(picks.get(row.value) ?? { type: "remove" });
        const selected = groups
          .flatMap((group) => group.items)
          .find((item) => item.id === value);
        return (
          <div key={row.value} className="flex flex-col gap-2 py-4">
            <Text variant="code" className="break-all">
              {row.value}
            </Text>
            <Text variant="caption" tone="muted">
              {L.usage(
                row.kinds.map((kind) => L.kinds[kind]).join(", "),
                row.uses,
                row.files.map((index) => scan.files[index]!.name),
              )}
            </Text>
            <ModelPicker
              groups={groups}
              value={value}
              triggerLabel={selected?.label ?? L.remove}
              searchPlaceholder={L.search}
              aria-label={L.replacementFor(row.value)}
              onSelect={(item) => {
                const choice = parseChoice(item.id);
                if (choice) onPick(row.value, choice);
              }}
            />
          </div>
        );
      })}
    </>
  );
}
