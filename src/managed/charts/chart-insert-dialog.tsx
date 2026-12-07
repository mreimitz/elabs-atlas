/**
 * DG-555 part B: a document's Insert › Chart. Charts are assets (owner call, charts track): a
 * new chart is no longer a block written into the document. This dialog is the Create dialog's
 * chart step (the reader's question, the form, how it starts, the author's data), with the
 * folder fixed to the document's own; Create saves the chart there and the caller places it at
 * the caret as `::chart-asset{ref="ws/<id>"}`. The document's save pins its revision.
 *
 * DG-574: with a `parentId` the new chart belongs to that document or story: it is not listed in
 * the folder and shares the document's access and publication until it is moved to the library.
 *
 * Editing a chart already written into a document (`:::chart`) keeps its own dialog until the
 * chart editor replaces it (DG-557).
 */
import { useEffect, useId, useState } from "react";
import {
  Dialog,
  FieldControl,
  FieldError,
  FieldLabel,
  FieldRoot,
  Input,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import {
  ChartFormFields,
  ChartStartFields,
  useChartCreate,
  type ChartTemplate,
} from "../../chart/chart-create";
import { loadChartTemplates } from "../document-create-templates";
import { folderTrail } from "../../shell/palette-model";
import type { ManagedClient } from "../client";
import {
  knownFolders,
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
} from "../store";

export const CHART_INSERT_LABELS = {
  title: "Insert a new chart",
  description:
    "Start from the reader's question. The chart is saved beside this document and shown here; other documents can show it too.",
  name: "Name",
  nameError: "Give the chart a name.",
  savedIn: (trail: string) =>
    trail
      ? `Saved as a chart in ${trail}, beside this document.`
      : "Saved as a chart beside this document.",
  /** DG-574: the chart belongs to the document it is inserted in. */
  ownedDescription:
    "Start from the reader's question. The chart belongs to this document; move it to the library later to show it in others.",
  ownedIn: (trail: string) =>
    trail
      ? `Saved with this document in ${trail}.`
      : "Saved with this document.",
  submit: "Create and insert",
  cancel: "Cancel",
  failed: "The chart was not created.",
} as const;

/**
 * Saves a new chart, in `parentId` (DG-574) or else in `folderId`, and returns its id. Throws,
 * with nothing created, on refusal.
 */
export async function createChartAsset(
  client: Pick<ManagedClient, "createDocument">,
  input: {
    folderId: string;
    parentId?: string | null;
    name: string;
    text: string;
  },
): Promise<string> {
  const created = await client.createDocument({
    ...(input.parentId
      ? { parentDocumentId: input.parentId }
      : { folderId: input.folderId }),
    title: input.name,
    kind: "chart",
    yaml: input.text,
    schemaVersion: "1",
    dependencySelections: [],
  });
  return created.id;
}

/** The directive a saved chart is placed with. */
export const chartAssetDirective = (id: string) => ({
  name: "chart-asset",
  attributes: { ref: `ws/${id}` },
});

export function ChartInsertDialog({
  open,
  folderId,
  parentId = null,
  onClose,
  onCreated,
}: {
  open: boolean;
  /** The document's folder: the new chart is saved there. */
  folderId: string;
  /** DG-574: the document or story the new chart belongs to; none: an asset of the folder. */
  parentId?: string | null;
  onClose: () => void;
  /** Places the new chart (its id) where the dialog was opened for. */
  onCreated: (id: string) => void;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      {open ? (
        <ChartInsertContent
          folderId={folderId}
          parentId={parentId}
          pending={pending}
          setPending={setPending}
          onClose={onClose}
          onCreated={onCreated}
        />
      ) : null}
    </Dialog>
  );
}

function ChartInsertContent({
  folderId,
  parentId,
  pending,
  setPending,
  onClose,
  onCreated,
}: {
  folderId: string;
  parentId: string | null;
  pending: boolean;
  setPending: (pending: boolean) => void;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const ids = useId();
  const [templates, setTemplates] = useState<ChartTemplate[]>([]);
  const step = useChartCreate(templates);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const folders = useKnownFolders();
  const trail = folderTrail(folderId, folders).join(" › ");
  const trimmed = name.trim();
  const made = step.textFor(trimmed || "Untitled");

  useEffect(() => {
    let cancelled = false;
    // No listing, or a failed one: only the arrangements are offered.
    void loadChartTemplates(
      managedClient(),
      knownFolders(managedNavStore.get()),
    )
      .catch(() => [] as ChartTemplate[])
      .then((list) => !cancelled && setTemplates(list));
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = () => {
    if (pending) return;
    if (trimmed === "") {
      setTouched(true);
      document.getElementById(`${ids}-name`)?.focus();
      return;
    }
    if (made.error) return;
    setPending(true);
    setError(null);
    createChartAsset(managedClient(), {
      folderId,
      parentId,
      name: trimmed,
      text: made.text,
    }).then(
      (id) => {
        setPending(false);
        managedNavActions.refreshFolder(folderId);
        onCreated(id);
        onClose();
      },
      (failure: unknown) => {
        // Nothing was saved: keep every field and say why, here.
        setPending(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };

  return (
    <DialogShell
      size="xl"
      data-slot="chart-insert"
      title={CHART_INSERT_LABELS.title}
      description={
        parentId
          ? CHART_INSERT_LABELS.ownedDescription
          : CHART_INSERT_LABELS.description
      }
      onSubmit={() => submit()}
      secondary={{ label: CHART_INSERT_LABELS.cancel, disabled: pending }}
      primary={{
        label: CHART_INSERT_LABELS.submit,
        disabled: pending || made.error !== "",
        busy: pending,
      }}
      onEscapeKeyDown={(event) => pending && event.preventDefault()}
      onInteractOutside={(event) => pending && event.preventDefault()}
      footerStart={
        error !== null ? (
          <p
            role="alert"
            data-slot="chart-insert-error"
            className="rounded-md border border-destructive-text/40 px-3 py-2 text-caption text-destructive-text"
          >
            <strong className="font-semibold">
              {CHART_INSERT_LABELS.failed}
            </strong>{" "}
            {error}
          </p>
        ) : null
      }
      className="h-[min(48rem,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)]"
      bodyClassName="grid flex-1 gap-x-6 gap-y-5 min-[820px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[820px]:grid-rows-[minmax(0,1fr)] min-[820px]:overflow-hidden"
    >
      <section className="flex min-w-0 flex-col gap-3 min-[820px]:-m-1 min-[820px]:overflow-y-auto min-[820px]:border-e min-[820px]:border-border min-[820px]:p-1 min-[820px]:pe-6">
        <FieldRoot invalid={touched && trimmed === ""} required>
          <FieldLabel>
            {CHART_INSERT_LABELS.name}
            <span aria-hidden="true" className="ms-0.5 text-destructive-text">
              *
            </span>
          </FieldLabel>
          <FieldControl>
            <Input
              id={`${ids}-name`}
              value={name}
              autoComplete="off"
              onChange={(event) => {
                setName(event.currentTarget.value);
                setTouched(true);
              }}
            />
          </FieldControl>
          {touched && trimmed === "" ? (
            <FieldError role="alert">
              {CHART_INSERT_LABELS.nameError}
            </FieldError>
          ) : null}
        </FieldRoot>
        <ChartFormFields step={step} />
      </section>
      <section className="flex min-w-0 flex-col gap-4 min-[820px]:-m-1 min-[820px]:min-h-0 min-[820px]:overflow-y-auto min-[820px]:p-1">
        <p
          data-slot="chart-insert-folder"
          className="m-0 text-body text-muted-foreground"
        >
          {parentId
            ? CHART_INSERT_LABELS.ownedIn(trail)
            : CHART_INSERT_LABELS.savedIn(trail)}
        </p>
        <ChartStartFields step={step} />
        {made.error && step.chosen && made.error !== step.dataError ? (
          <p role="alert" className="m-0 text-caption text-destructive-text">
            {made.error}
          </p>
        ) : null}
      </section>
    </DialogShell>
  );
}
