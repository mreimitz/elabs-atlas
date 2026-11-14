/**
 * DG-225 D2: the sections of the story panel's Slide tab for the selection. A selected embed
 * shows every one of its settings (the bubble's controls among them, the same values: P35), a
 * selected slot names itself, a selected box shows its position and size (`GeometryFields`, D3);
 * each lists the diagnostics on it. Changes go through
 * `onSourceEdit` as one splice each (`setEmbedAttribute`); a refusal shows and changes nothing.
 * A reader sees the values without fields to change them.
 */
import { useCallback, useState } from "react";
import { Alert, AlertDescription } from "@elabs-ai/components-ui";
import { EMBED_LABELS, EmbedSettingsFields } from "./embed-bubble";
import { readEmbed, setEmbedAttribute } from "./embed-source";
import { GeometryFields } from "./geometry-fields";
import { SLOT_LABELS, slotBudgetOnCanvas } from "./slot-layer";
import { BUDGET_LABELS } from "./slot-budget";
import type { EditorDiagnostic, SlideEditingProps } from "./types";

export interface SlideTabSectionsProps extends SlideEditingProps {
  /** The diagnostics on the presented slide, to show beside the setting they concern. */
  diagnostics: readonly EditorDiagnostic[];
}

function slotName(id: string): string {
  if (id === "title") return SLOT_LABELS.title;
  if (id === "subtitle") return SLOT_LABELS.subtitle;
  return SLOT_LABELS.region(id);
}

function boxName(id: string | null): string {
  return id ? `Box ${id}` : "Box";
}

/** An error is one destructive Alert (its message, no internal code); a warning stays a quiet line. */
function Diagnostics({ list }: { list: readonly EditorDiagnostic[] }) {
  if (!list.length) return null;
  const errors = list.filter((d) => d.severity === "error");
  const warnings = list.filter((d) => d.severity !== "error");
  return (
    <div
      data-slot="story-slide-tab-diagnostics"
      className="flex flex-col gap-2"
    >
      {errors.length ? (
        <Alert variant="destructive" data-slot="story-slide-tab-error">
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {errors.map((d, index) => (
                <li key={`${d.code}-${index}`}>{d.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {warnings.length ? (
        <ul className="flex flex-col gap-1">
          {warnings.map((d, index) => (
            <li
              key={`${d.code}-${index}`}
              className="text-caption text-muted-foreground"
            >
              {d.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A text slot's budget: the layout's limit, and how far the text is past it (rescore 2, fix 1). */
function SlotBudgetLine({
  canvas,
  manifest,
  source,
  slideId,
  slotId,
}: {
  canvas: HTMLElement | null;
  manifest: unknown;
  source: string;
  slideId: string;
  slotId: string;
}) {
  const budget = slotBudgetOnCanvas(canvas, manifest, source, slideId, slotId);
  if (!budget) return null;
  const state = BUDGET_LABELS.state(budget);
  return (
    <div
      data-slot="story-slide-tab-budget"
      data-level={budget.level}
      className="flex flex-col gap-0.5"
    >
      <p className="text-caption text-muted-foreground">
        {BUDGET_LABELS.budget(budget)}
      </p>
      {state ? (
        <p
          className={`text-caption font-medium tabular-nums ${
            budget.level === "over" ? "text-destructive" : "text-warning"
          }`}
        >
          {state}
        </p>
      ) : null}
    </div>
  );
}

export function SlideTabSections({
  source,
  onSourceEdit,
  canvas,
  slideId,
  manifest,
  selection,
  editable,
  diagnostics,
}: SlideTabSectionsProps) {
  const [refusal, setRefusal] = useState<string | null>(null);
  // The box whose geometry refusal is shown, so its compile diagnostic is not said twice.
  const [geometryRefusal, setGeometryRefusal] = useState<string | null>(null);
  const embedId =
    selection?.slideId === slideId && selection.kind === "embed"
      ? selection.nodeId
      : null;
  const slotId =
    selection?.slideId === slideId && selection.kind === "slot"
      ? selection.nodeId
      : null;
  const onSet = useCallback(
    (key: string, value: string) => {
      if (embedId === null) return;
      const result = setEmbedAttribute(source, slideId, embedId, key, value);
      if (!result.ok) return setRefusal(result.message);
      setRefusal(null);
      if (result.changed) onSourceEdit(result.text);
    },
    [embedId, source, slideId, onSourceEdit],
  );

  if (embedId !== null) {
    const embed = readEmbed(source, slideId, embedId);
    if (!embed.ok) return null;
    const kind = EMBED_LABELS.kinds[embed.name] ?? embed.name;
    return (
      <section
        data-slot="story-slide-tab-embed"
        aria-label={EMBED_LABELS.section(kind)}
        className="flex flex-col gap-3"
      >
        <h3 className="text-meta font-medium text-foreground">
          {EMBED_LABELS.section(kind)}
        </h3>
        <EmbedSettingsFields embed={embed} onSet={onSet} readOnly={!editable} />
        {refusal ? (
          <Alert variant="destructive" data-slot="story-embed-refusal">
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        ) : null}
        <Diagnostics
          list={diagnostics.filter(
            (d) => d.element === embedId || d.line === embed.line,
          )}
        />
      </section>
    );
  }

  // D3: a selected box shows its `x y w h` read-out (the box layer's geometry fields) and the
  // diagnostics on it.
  if (selection?.slideId === slideId && selection.kind === "box") {
    const boxId = selection.nodeId;
    return (
      <section
        data-slot="story-slide-tab-box"
        aria-label={boxName(boxId)}
        className="flex flex-col gap-2"
      >
        <h3 className="text-meta font-medium text-foreground">
          {boxName(boxId)}
        </h3>
        <GeometryFields
          onRefusal={(message) =>
            setGeometryRefusal(message === null ? null : boxId)
          }
          source={source}
          onSourceEdit={onSourceEdit}
          slideId={slideId}
          manifest={manifest}
          selection={selection}
          editable={editable}
        />
        <Diagnostics
          list={diagnostics.filter(
            (d) =>
              d.slideId === slideId &&
              d.element === boxId &&
              // A refusal shown for this box already names the geometry problem: once.
              !(geometryRefusal === boxId && d.code === "L-005"),
          )}
        />
      </section>
    );
  }

  if (slotId !== null)
    return (
      <section
        data-slot="story-slide-tab-slot"
        aria-label={slotName(slotId)}
        className="flex flex-col gap-2"
      >
        <h3 className="text-meta font-medium text-foreground">
          {slotName(slotId)}
        </h3>
        <SlotBudgetLine
          canvas={canvas}
          manifest={manifest}
          source={source}
          slideId={slideId}
          slotId={slotId}
        />
        <Diagnostics list={diagnostics.filter((d) => d.region === slotId)} />
      </section>
    );

  return null;
}
