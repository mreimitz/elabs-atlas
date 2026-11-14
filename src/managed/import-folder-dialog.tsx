/**
 * DG-201 "Import folder…": a dropped folder or a .zip of Markdown files becomes documents in the
 * folder the menu was opened on. Step one takes the files (a drop area and a "Choose .zip
 * file…" button; no folder picker, owner decision 2026-10-27) and asks the server for its plan;
 * step two shows the plan as count tiles and the list of one tile, and Import applies exactly
 * that plan (`expectedPlanDigest`). The server decides everything: what is new, updated or
 * skipped, which files need fixing, which links point nowhere. The words are in
 * `MARKDOWN_IMPORT_LABELS`; the model is `markdown-import.ts`.
 */
import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  Badge,
  Button,
  Dialog,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { isManagedApiError, managedErrorMessage } from "./client";
import type { ManagedFolder } from "./guards";
import {
  firstTile,
  hasChanges,
  importReport,
  ImportUploadError,
  MARKDOWN_IMPORT_LABELS as L,
  REVIEW_TILE_KEYS,
  reviewRows,
  reviewTiles,
  uploadOfDrop,
  zipUpload,
  type DroppedEntry,
  type ImportUpload,
  type MarkdownImport,
  type ReviewTileKey,
} from "./markdown-import";
import { managedClient, managedNavActions } from "./store";

type Step =
  | { kind: "choose" }
  | { kind: "reading" }
  | { kind: "checking" }
  | { kind: "review"; upload: ImportUpload; plan: MarkdownImport }
  | { kind: "importing"; upload: ImportUpload; plan: MarkdownImport };

/** Why a request failed, in the dialog's words where it has its own. */
function failureOf(error: unknown): string {
  if (error instanceof ImportUploadError) return error.message;
  if (isManagedApiError(error) && error.code === "precondition-failed")
    return L.planChanged;
  return managedErrorMessage(error);
}

/** The dropped entries, read while the drop event is still current (the browser clears it). */
function droppedEntries(event: DragEvent<HTMLElement>): DroppedEntry[] | null {
  const items = [...event.dataTransfer.items].filter(
    (item) => item.kind === "file",
  );
  if (items.length === 0 || typeof items[0]!.webkitGetAsEntry !== "function")
    return null;
  return items.flatMap((item) => {
    const entry = item.webkitGetAsEntry();
    return entry ? [entry as unknown as DroppedEntry] : [];
  });
}

export function ImportFolderDialog({
  folder,
  folderLabel,
  onOpenChange,
  onImported,
}: {
  folder: ManagedFolder | null;
  folderLabel: string;
  onOpenChange: (open: boolean) => void;
  onImported?: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [tile, setTile] = useState<ReviewTileKey>("new");
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!folder) return;
    setStep({ kind: "choose" });
    setError(null);
    setOver(false);
    inFlight.current = false;
  }, [folder]);

  const preview = async (read: () => Promise<ImportUpload>) => {
    if (!folder || inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setStep({ kind: "reading" });
    try {
      const upload = await read();
      setStep({ kind: "checking" });
      const plan = await managedClient().markdownImport(
        folder.id,
        upload,
        "preview",
      );
      setTile(firstTile(plan));
      setStep({ kind: "review", upload, plan });
    } catch (caught) {
      setStep({ kind: "choose" });
      setError(failureOf(caught));
    } finally {
      inFlight.current = false;
    }
  };

  const apply = async () => {
    if (!folder || step.kind !== "review" || inFlight.current) return;
    const { upload, plan } = step;
    inFlight.current = true;
    setError(null);
    setStep({ kind: "importing", upload, plan });
    try {
      const done = await managedClient().markdownImport(
        folder.id,
        upload,
        "apply",
        plan.planDigest,
      );
      const { success, failure } = importReport(done, folderLabel);
      if (success)
        toast.success(success.title, { description: success.description });
      if (failure)
        toast.error(failure.title, { description: failure.description });
      onImported?.();
      onOpenChange(false);
      // New subfolders may exist anywhere below: every area reads again.
      void managedNavActions.refreshAll();
    } catch (caught) {
      // A changed plan (412) is checked again from the start: the person drops the files anew.
      const changed =
        isManagedApiError(caught) && caught.code === "precondition-failed";
      setStep(changed ? { kind: "choose" } : { kind: "review", upload, plan });
      setError(failureOf(caught));
    } finally {
      inFlight.current = false;
    }
  };

  const busy =
    step.kind === "reading" ||
    step.kind === "checking" ||
    step.kind === "importing";
  const plan =
    step.kind === "review" || step.kind === "importing" ? step.plan : null;

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setOver(false);
    if (busy) return;
    const entries = droppedEntries(event);
    if (entries) return void preview(() => uploadOfDrop(entries));
    // Without entries (an older browser): only a dropped .zip file can be read.
    const files = [...event.dataTransfer.files];
    const only = files.length === 1 ? files[0] : undefined;
    if (only && /\.zip$/i.test(only.name))
      return void preview(async () => zipUpload(only));
    setError(L.oneDrop);
  };

  return (
    <Dialog
      open={folder !== null}
      onOpenChange={(open) => {
        if (step.kind !== "importing") onOpenChange(open);
      }}
    >
      <DialogShell
        data-slot="import-folder"
        size="md"
        title={L.title}
        description={folder ? L.description(folderLabel) : ""}
        bodyClassName="flex flex-col gap-4"
        secondary={{
          label: L.cancel,
          disabled: step.kind === "importing",
        }}
        primary={{
          label: step.kind === "importing" ? L.importing : L.import,
          slot: "import-folder-apply",
          disabled: !plan || !hasChanges(plan) || busy,
          busy: step.kind === "importing",
          onClick: () => void apply(),
        }}
      >
        {plan ? (
          <ImportFolderReview plan={plan} tile={tile} onTile={setTile} />
        ) : (
          <div
            data-slot="import-folder-drop"
            data-over={over ? "true" : undefined}
            className={cn(
              "flex flex-col items-center gap-3 rounded-md border border-dashed border-border px-4 py-8 text-center",
              over && "border-primary bg-muted/50",
            )}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = busy ? "none" : "copy";
              if (!over) setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
          >
            <Text tone="muted">{L.drop}</Text>
            <Button
              type="button"
              variant="outline"
              data-slot="import-folder-choose"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {L.choose}
            </Button>
            <input
              ref={input}
              type="file"
              accept=".zip,application/zip"
              hidden
              data-slot="import-folder-input"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void preview(async () => zipUpload(file));
              }}
            />
            {busy ? (
              <Text variant="meta" tone="muted" aria-live="polite">
                {step.kind === "reading" ? L.reading : L.checking}
              </Text>
            ) : null}
          </div>
        )}
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

/** Step two: the five count tiles and the list of the chosen one. */
export function ImportFolderReview({
  plan,
  tile,
  onTile,
}: {
  plan: MarkdownImport;
  tile: ReviewTileKey;
  onTile: (tile: ReviewTileKey) => void;
}) {
  const rows = reviewRows(plan, tile);
  return (
    <>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={tile}
        aria-label={L.title}
        className="flex-wrap justify-start"
        onValueChange={(value) => {
          if ((REVIEW_TILE_KEYS as readonly string[]).includes(value))
            onTile(value as ReviewTileKey);
        }}
      >
        {reviewTiles(plan).map(({ key, label, count }) => (
          <ToggleGroupItem
            key={key}
            value={key}
            data-slot="import-folder-tile"
            data-tile={key}
          >
            {label} {count}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ul
        data-slot="import-folder-items"
        aria-label={L.tiles[tile]}
        className="flex flex-col divide-y divide-border"
      >
        {rows.length === 0 ? (
          <li className="py-3">
            <Text tone="muted">{L.nothingHere}</Text>
          </li>
        ) : (
          rows.map((row) => (
            <li key={row.path} className="flex flex-col gap-1 py-3">
              <Text variant="code" className="break-all">
                {row.path}
              </Text>
              {row.title ? <Text>{row.title}</Text> : null}
              {row.reason ? (
                <Text variant="caption" tone="muted">
                  {row.reason}
                </Text>
              ) : null}
              {row.needsFixing || row.changedInAtlas ? (
                <span className="flex flex-wrap gap-2">
                  {row.needsFixing ? (
                    <Badge variant="warning">{L.needsFixing}</Badge>
                  ) : null}
                  {row.changedInAtlas ? (
                    <Badge variant="info">{L.changedInAtlas}</Badge>
                  ) : null}
                </span>
              ) : null}
              {row.links.length > 0 ? (
                <ul className="flex list-disc flex-col gap-0.5 ps-5">
                  {row.links.map((link, index) => (
                    <li key={`${index}-${link}`} className="break-all">
                      <Text variant="caption" tone="muted" as="span">
                        {link}
                      </Text>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))
        )}
      </ul>
    </>
  );
}
