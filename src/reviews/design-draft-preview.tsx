/**
 * DG-552: what a design draft looks like before anybody proposes it: the version it needs, the
 * documents its owner keeps to try it out on, and every design it would publish, drawn as the
 * Preview tab of a proposal draws them (`DesignsDrawn`). One dialog for a theme, a story design, a
 * document design and a whole theme package, opened from the draft's bar. It follows the saved
 * draft: a save while it is open draws the new version.
 */
import { useId, useRef, useState } from "react";
import {
  Button,
  Dialog,
  IconButton,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { X } from "lucide-react";
import { kindLabel } from "../managed/asset-kinds";
import { managedErrorMessage } from "../managed/client";
import { useShownManagedDocument } from "../managed/document-store";
import {
  DESIGN_SAMPLE_KINDS,
  MAX_DESIGN_SAMPLES,
  type DesignDraftPreview,
  type DesignSample,
  type ManagedDocument,
} from "../managed/guards";
import { usePickDocument } from "../managed/profile/use-pick-document";
import { managedClient } from "../managed/store";
import { DialogShell } from "../shell/dialog-shell";
import { PHONE_SHEET_CLASS } from "../shell/dialog-sizes";
import { managedPath } from "../state/managed-path";
import {
  adviceLine,
  DESIGN_IMPACT_LABELS,
  DRAFT_PREVIEW_LABELS as LABELS,
  DRAFT_PREVIEW_STATES,
} from "./design-impact-model";
import { DesignsDrawn, PreviewMissing } from "./design-preview";
import { useDesignDraftPreview } from "./use-design-preview";

/** The version the draft needs, and what stands in the way of submitting it. */
export function DraftAdvice({
  advice,
}: {
  advice: DesignDraftPreview["advice"];
}) {
  const line = adviceLine(advice);
  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-slot="design-draft-advice"
      data-ok={advice.ok}
      data-required={advice.required ?? undefined}
    >
      {line ? <Text className="font-medium">{line}</Text> : null}
      {advice.problems.length ? (
        <>
          <Text variant="meta" tone="muted">
            {LABELS.problems}
          </Text>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {advice.problems.map((problem) => (
              <li key={problem} className="text-body break-words">
                {problem}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** One chosen document: its title and kind, or only that there is one this person cannot open. */
export function SampleRow({
  sample,
  onRemove,
  disabled,
}: {
  sample: DesignSample;
  onRemove: (() => void) | null;
  disabled: boolean;
}) {
  const title = sample.readable
    ? sample.title || DESIGN_IMPACT_LABELS.untitled
    : LABELS.hidden;
  return (
    <li
      className="flex min-h-9 min-w-0 items-center gap-2"
      data-slot="design-sample"
      data-readable={sample.readable}
    >
      <span className="min-w-0 truncate" title={title}>
        {title}
      </span>
      <Text variant="meta" tone="muted" className="min-w-0 flex-1 truncate">
        {sample.readable ? kindLabel(sample.kind) : LABELS.hiddenNote}
      </Text>
      {onRemove ? (
        <IconButton
          variant="ghost"
          size="icon-sm"
          className="max-sm:size-11"
          label={LABELS.remove(title)}
          icon={<X aria-hidden="true" />}
          disabled={disabled}
          onClick={onRemove}
          data-slot="design-sample-remove"
        />
      ) : null}
    </li>
  );
}

/** The documents the owner keeps for this design; only they and an administrator change them. */
function Samples({
  preview,
  onSaved,
}: {
  preview: DesignDraftPreview;
  onSaved: () => void;
}) {
  const { documentId, chosenSamples, maySetSamples } = preview;
  // What the last save left, until the preview read after it says the same.
  const [saved, setSaved] = useState<{
    over: DesignSample[];
    samples: DesignSample[];
  } | null>(null);
  const samples = saved?.over === chosenSamples ? saved.samples : chosenSamples;
  const [saving, setSaving] = useState(false);
  const { pick, dialog } = usePickDocument(documentId);
  const add = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const heading = useId();
  if (!maySetSamples && !samples.length) return null;
  // Neither the picker nor a removed row hands the focus back.
  const refocus = () =>
    requestAnimationFrame(() =>
      (add.current?.disabled ? section.current : add.current)?.focus(),
    );
  const save = (ids: string[]) => {
    setSaving(true);
    managedClient()
      .setDesignSamples(documentId, ids)
      .then(
        (answer) => {
          setSaved({ over: chosenSamples, samples: answer.chosenSamples });
          onSaved();
        },
        (error: unknown) => {
          toast.error(managedErrorMessage(error));
        },
      )
      .finally(() => {
        setSaving(false);
        refocus();
      });
  };
  const ids = samples.map((sample) => sample.documentId);
  const full = ids.length >= MAX_DESIGN_SAMPLES;
  const choose = async () => {
    const chosen = await pick({
      title: LABELS.pick,
      kinds: [...DESIGN_SAMPLE_KINDS],
    });
    if (chosen !== null && !ids.includes(chosen)) {
      save([...ids, chosen]);
      return;
    }
    if (chosen !== null) toast(LABELS.already);
    refocus();
  };
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-labelledby={heading}
      aria-busy={saving}
      className="flex min-w-0 flex-col gap-2 border-t border-rule pt-4"
      data-slot="design-samples"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col">
          <h3 id={heading} className="text-subtitle">
            {LABELS.samples}
          </h3>
          <Text variant="meta" tone="muted">
            {full
              ? LABELS.full(MAX_DESIGN_SAMPLES)
              : samples.length
                ? LABELS.samplesChosen
                : LABELS.samplesPicked}
          </Text>
        </div>
        {maySetSamples ? (
          <Button
            ref={add}
            type="button"
            variant="secondary"
            size="sm"
            className="max-sm:min-h-11"
            aria-haspopup="dialog"
            disabled={saving || full}
            onClick={() => void choose()}
            data-slot="design-sample-add"
          >
            {LABELS.add}
          </Button>
        ) : null}
      </div>
      {samples.length ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {samples.map((sample) => (
            <SampleRow
              key={sample.documentId}
              sample={sample}
              disabled={saving}
              onRemove={
                maySetSamples
                  ? () => save(ids.filter((id) => id !== sample.documentId))
                  : null
              }
            />
          ))}
        </ul>
      ) : null}
      {dialog}
    </section>
  );
}

export default function DesignDraftPreviewDialog({
  open,
  document,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  document: ManagedDocument;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const shown = useShownManagedDocument(managedPath(document.id));
  const { load, refreshing, refresh } = useDesignDraftPreview(
    document.id,
    shown?.head.id ?? document.headRevisionId,
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="xl"
        variant="read-only"
        className={PHONE_SHEET_CLASS}
        title={LABELS.title(document.title)}
        bodyClassName="flex min-w-0 flex-col gap-4"
        onCloseAutoFocus={onCloseAutoFocus}
        footerStart={
          load.status === "ready" && refreshing ? (
            <span role="status" className="text-meta text-muted-foreground">
              {LABELS.updating}
            </span>
          ) : undefined
        }
        data-slot="design-draft-preview"
      >
        {load.status === "ready" ? (
          <>
            <DraftAdvice advice={load.preview.advice} />
            <Samples preview={load.preview} onSaved={refresh} />
            {/* A draft that is no valid design yet draws none; its advice says why. */}
            {load.preview.designs.length ? (
              <DesignsDrawn preview={load.preview} intro={LABELS.intro} />
            ) : null}
          </>
        ) : (
          <PreviewMissing
            load={load}
            words={DRAFT_PREVIEW_STATES}
            onRetry={refresh}
          />
        )}
      </DialogShell>
    </Dialog>
  );
}
