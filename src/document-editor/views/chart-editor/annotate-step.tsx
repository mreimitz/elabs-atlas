/**
 * DG-196: the Annotate step, the words on and around the chart. Sections (accordions, any
 * number open): the title and text lines, the point selected in the preview, the notes and
 * the reference lines; for a scale, its markers, bracket and stop. A click on the title, the
 * subtitle or the source line in the preview opens Title & text with that field focused; a
 * click on a bar, slice or point opens Selected point.
 */
import {
  Accordion,
  Button,
  Input,
  Text,
  Textarea,
  cn,
} from "@elabs-ai/components-ui";
import { Plus, Trash2 } from "lucide-react";
import type { ChartNote } from "../../blocks/chart-head";
import {
  Choices,
  Field,
  LabelledChoices,
  NumberField,
  Section,
  SwitchField,
} from "./controls";
import { CHART_EDITOR_LABELS as L } from "./labels";
import type { ChartPoint, ChartStepProps } from "./model";
import { seriesStyle } from "./refine-step";

export function AnnotateStep({
  id,
  draft,
  update,
  setHead,
  open,
  onOpen,
  point,
  activeNote,
  onAddNote,
  onRemoveNote,
  onSeries,
}: ChartStepProps & {
  open: string[];
  onOpen: (open: string[]) => void;
  /** The datapoint selected in the preview. */
  point: ChartPoint | null;
  /** The note just added or picked, drawn as the active one. */
  activeNote: number | null;
  onAddNote: (category: string, series: string) => void;
  onRemoveNote: (index: number) => void;
  /** Refine › Series, on this series. */
  onSeries: (key: string) => void;
}) {
  const scale = draft.type === "scale";

  const textSection = (
    <Section name="text" title={L.parts.text}>
      <Field id={`${id}-title`} label={L.fields.title}>
        <Input
          id={`${id}-title`}
          value={draft.title}
          onChange={({ currentTarget: { value } }) =>
            update((d) => ({ ...d, title: value }))
          }
        />
      </Field>
      <Field id={`${id}-dek`} label={L.fields.dek}>
        <Input
          id={`${id}-dek`}
          value={draft.head.dek ?? ""}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => (h.dek = value || undefined))
          }
        />
      </Field>
      <Field id={`${id}-caption`} label={L.fields.caption}>
        <Input
          id={`${id}-caption`}
          value={draft.caption}
          onChange={({ currentTarget: { value } }) =>
            update((d) => ({ ...d, caption: value }))
          }
        />
      </Field>
      <Field id={`${id}-source`} label={L.fields.source}>
        <Input
          id={`${id}-source`}
          value={draft.head.source ?? ""}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => (h.source = value || undefined))
          }
        />
      </Field>
      <Field id={`${id}-method`} label={L.fields.method}>
        <Input
          id={`${id}-method`}
          value={draft.head.method ?? ""}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => (h.method = value || undefined))
          }
        />
      </Field>
      <Field id={`${id}-description`} label={L.fields.description}>
        <Textarea
          id={`${id}-description`}
          rows={2}
          value={draft.head.description ?? ""}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => (h.description = value || undefined))
          }
        />
      </Field>
    </Section>
  );

  const style = point ? seriesStyle(draft, point.series) : null;
  const pointSection = (
    <Section name="point" title={L.parts.point}>
      {point && style ? (
        <>
          <p className="text-caption" data-selected-point="">
            <span className="font-semibold">{point.category}</span>
            {point.series ? ` · ${style.label ?? point.series}` : ""}
            {point.value !== undefined ? ` · ${point.value}` : ""}
          </p>
          {draft.type === "bar" ? (
            <SwitchField
              id={`${id}-hero`}
              data-action="hero"
              label={L.fields.hero}
              checked={draft.head.hero === point.category}
              onChange={(checked) =>
                setHead((h) => (h.hero = checked ? point.category : undefined))
              }
            />
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-action="add-note"
              onClick={() => onAddNote(point.category, point.series)}
            >
              <Plus className="size-3.5" aria-hidden /> {L.fields.addNote}
            </Button>
            {point.series ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onSeries(point.series)}
              >
                {L.parts.series}: {style.label ?? point.series}
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <Text variant="caption" tone="muted" as="p">
          {L.pointHint}
        </Text>
      )}
    </Section>
  );

  const notesSection = (
    <Section name="notes" title={L.parts.notes}>
      {draft.head.notes.length === 0 ? (
        <p className="text-caption text-muted-foreground">{L.noNotes}</p>
      ) : null}
      {draft.head.notes.map((note, i) => (
        <NoteFields
          key={i}
          id={`${id}-note-${i}`}
          note={note}
          active={activeNote === i}
          onChange={(patch) => setHead((h) => patch(h.notes[i]!))}
          onRemove={() => onRemoveNote(i)}
        />
      ))}
    </Section>
  );

  const referenceSection = (
    <Section name="reference" title={L.parts.reference}>
      {draft.head.reference.map((line, i) => (
        <div
          key={i}
          className="flex flex-col gap-2 rounded-md border border-border p-2"
        >
          <div className="grid grid-cols-2 gap-2">
            <Field id={`${id}-ref-${i}-value`} label={L.fields.value}>
              <Input
                id={`${id}-ref-${i}-value`}
                type="number"
                value={line.value}
                onChange={(e) => {
                  const n = Number(e.currentTarget.value);
                  if (Number.isFinite(n))
                    setHead((h) => (h.reference[i]!.value = n));
                }}
              />
            </Field>
            <Field id={`${id}-ref-${i}-label`} label={L.fields.label}>
              <Input
                id={`${id}-ref-${i}-label`}
                value={line.label ?? ""}
                onChange={({ currentTarget: { value } }) =>
                  setHead((h) => (h.reference[i]!.label = value || undefined))
                }
              />
            </Field>
          </div>
          <LabelledChoices
            name={`reference-style-${i}`}
            label={L.fields.style}
            value={line.style ?? "dashed"}
            options={(["solid", "dashed", "dotted"] as const).map((v) => ({
              value: v,
              label: L.lineStyle[v],
            }))}
            onChange={(v) => setHead((h) => (h.reference[i]!.style = v))}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => setHead((h) => void h.reference.splice(i, 1))}
          >
            <Trash2 className="size-3.5" aria-hidden /> {L.fields.remove}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        data-action="add-reference"
        onClick={() =>
          setHead((h) => void h.reference.push({ value: 0, style: "dashed" }))
        }
      >
        <Plus className="size-3.5" aria-hidden /> {L.fields.addReference}
      </Button>
    </Section>
  );

  const markers = draft.head.markers ?? [];
  const markersSection = (
    <Section name="markers" title={L.sections.markers}>
      {markers.map((m, i) => (
        <div
          key={i}
          data-marker-fields={i}
          className="flex flex-col gap-2 rounded-md border border-border p-2"
        >
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              id={`${id}-marker-${i}-at`}
              label={L.scale.at}
              value={m.at}
              onChange={(n) =>
                setHead((h) => {
                  if (n !== undefined) h.markers![i]!.at = n;
                })
              }
            />
            <Field id={`${id}-marker-${i}-label`} label={L.fields.label}>
              <Input
                id={`${id}-marker-${i}-label`}
                value={m.label ?? ""}
                placeholder={`${m.at}${draft.head.unit ?? ""}`}
                onChange={({ currentTarget: { value } }) =>
                  setHead((h) => {
                    h.markers![i]!.label = value || undefined;
                  })
                }
              />
            </Field>
          </div>
          <Field id={`${id}-marker-${i}-callout`} label={L.scale.callout}>
            <Input
              id={`${id}-marker-${i}-callout`}
              value={m.callout ?? ""}
              onChange={({ currentTarget: { value } }) =>
                setHead((h) => {
                  h.markers![i]!.callout = value || undefined;
                })
              }
            />
          </Field>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() =>
              setHead((h) => {
                h.markers = h.markers!.filter((_, j) => j !== i);
                if (!h.markers.length) h.markers = undefined;
              })
            }
          >
            <Trash2 className="size-3.5" aria-hidden /> {L.fields.remove}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        data-action="add-marker"
        onClick={() =>
          setHead((h) => {
            h.markers = [...(h.markers ?? []), { at: 0 }];
          })
        }
      >
        <Plus className="size-3.5" aria-hidden /> {L.scale.addMarker}
      </Button>
    </Section>
  );

  const bracketSection = (
    <Section name="bracket" title={L.sections.bracket}>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          id={`${id}-bracket-from`}
          label={L.scale.from}
          value={draft.head.bracket?.from}
          onChange={(n) =>
            setHead((h) => {
              if (n === undefined) h.bracket = undefined;
              else h.bracket = { ...(h.bracket ?? { to: n }), from: n };
            })
          }
        />
        <NumberField
          id={`${id}-bracket-to`}
          label={L.scale.to}
          value={draft.head.bracket?.to}
          onChange={(n) =>
            setHead((h) => {
              if (n === undefined) h.bracket = undefined;
              else h.bracket = { ...(h.bracket ?? { from: n }), to: n };
            })
          }
        />
      </div>
      <Field id={`${id}-bracket-label`} label={L.scale.bracketLabel}>
        <Input
          id={`${id}-bracket-label`}
          value={draft.head.bracket?.label ?? ""}
          disabled={!draft.head.bracket}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => {
              if (h.bracket) h.bracket.label = value || undefined;
            })
          }
        />
      </Field>
    </Section>
  );

  const stopSection = (
    <Section name="stop" title={L.sections.stop}>
      <NumberField
        id={`${id}-stop-at`}
        label={L.scale.at}
        value={draft.head.stop?.at}
        onChange={(n) =>
          setHead((h) => {
            h.stop = n === undefined ? undefined : { ...(h.stop ?? {}), at: n };
          })
        }
      />
      <Field id={`${id}-stop-label`} label={L.scale.stopLabel}>
        <Input
          id={`${id}-stop-label`}
          value={draft.head.stop?.label ?? ""}
          disabled={!draft.head.stop}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => {
              if (h.stop) h.stop.label = value || undefined;
            })
          }
        />
      </Field>
    </Section>
  );

  return (
    <Accordion
      type="multiple"
      value={open}
      onValueChange={onOpen}
      data-slot="atlas-chart-editor-annotate"
    >
      {textSection}
      {scale ? (
        <>
          {markersSection}
          {bracketSection}
          {stopSection}
        </>
      ) : (
        <>
          {pointSection}
          {notesSection}
          {referenceSection}
        </>
      )}
    </Accordion>
  );
}

function NoteFields({
  id,
  note,
  active,
  onChange,
  onRemove,
}: {
  id: string;
  note: ChartNote;
  active: boolean;
  onChange: (patch: (note: ChartNote) => void) => void;
  onRemove: () => void;
}) {
  return (
    <div
      data-note={active || undefined}
      className={cn(
        "flex flex-col gap-2 rounded-md border p-2",
        active ? "border-foreground" : "border-border",
      )}
    >
      <p className="text-caption text-muted-foreground">
        {note.at.category}
        {note.at.series ? ` · ${note.at.series}` : ""}
      </p>
      <Field id={`${id}-text`} label={L.fields.text}>
        <Textarea
          id={`${id}-text`}
          rows={2}
          value={note.text}
          onChange={({ currentTarget: { value } }) =>
            onChange((n) => (n.text = value))
          }
        />
      </Field>
      <Choices
        name="anchor"
        label={L.fields.placement}
        value={note.anchor ?? "se"}
        options={(["nw", "ne", "sw", "se"] as const).map((v) => ({
          value: v,
          label: L.anchor[v],
        }))}
        onChange={(v) => onChange((n) => (n.anchor = v))}
      />
      <SwitchField
        id={`${id}-arrow`}
        label={L.fields.arrow}
        checked={note.arrow ?? true}
        onChange={(checked) => onChange((n) => (n.arrow = checked))}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={onRemove}
      >
        <Trash2 className="size-3.5" aria-hidden /> {L.fields.remove}
      </Button>
    </div>
  );
}
