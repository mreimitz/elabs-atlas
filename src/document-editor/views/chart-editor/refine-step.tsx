/**
 * DG-196: the Refine step, the chart's shape. Sections (accordions, any number open): its
 * direction and arrangement, a series' style, the axes and the legend; for a scale, a segment,
 * the axis labels and the break. A click on a segment in the preview opens Segment on it.
 */
import {
  Accordion,
  Button,
  ColorPicker,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  Toggle,
  IconButton,
} from "@elabs-ai/components-ui";
import { Plus, Trash2 } from "lucide-react";
import type { ChartChoice } from "../../blocks/chart-catalog";
import type { ScaleTone } from "../../blocks/chart-head";
import {
  CHART_LEGEND_LAYOUTS,
  CHART_LEGEND_POSITIONS,
  SCALE_TONES,
} from "../../../../server/managed/chart-head.mjs";
import {
  CHART_SWATCHES,
  Choices,
  Field,
  LabelledChoices,
  NONE,
  NumberField,
  Section,
  SwitchField,
  swatchNumber,
} from "./controls";
import { CHART_EDITOR_LABELS as L } from "./labels";
import type { ChartStepProps, Draft } from "./model";

/** A series' style as the head holds it (none yet: just its key). */
export const seriesStyle = (draft: Draft, key: string) =>
  draft.head.series.find((s) => s.key === key) ?? { key };

/** Whether the chart has anything to set under Direction & arrangement. */
export const hasDirection = (choice: ChartChoice | null, draft: Draft) =>
  Boolean(
    choice?.orientation ||
    choice?.stacking ||
    choice?.multiples ||
    draft.type === "dual-axis",
  );

export function RefineStep({
  id,
  draft,
  model,
  update,
  setHead,
  choice,
  open,
  onOpen,
  seriesKey,
  onSeriesKey,
  segment,
  onSegment,
  onAddMarker,
}: ChartStepProps & {
  choice: ChartChoice | null;
  /** The sections open. */
  open: string[];
  onOpen: (open: string[]) => void;
  /** The series Series shows. */
  seriesKey: string | null;
  onSeriesKey: (key: string) => void;
  /** A scale's segment (its row) Segment shows. */
  segment: number | null;
  onSegment: (index: number) => void;
  /** A marker added at the segment's middle: Annotate › Markers opens on it. */
  onAddMarker: (at: number) => void;
}) {
  const scale = draft.type === "scale";
  const seriesKeys = draft.header.slice(1);
  const direction = draft.head.direction;
  const setSeries = (
    key: string,
    patch: (s: {
      key: string;
      label?: string;
      color?: number;
      labels?: "none" | "outside" | "inside";
    }) => void,
  ) =>
    setHead((h) => {
      let entry = h.series.find((s) => s.key === key);
      if (!entry) {
        entry = { key };
        h.series.push(entry);
      }
      patch(entry);
    });

  const directionSection = (
    <Section name="direction" title={L.stepDirection}>
      {choice?.orientation ? (
        <Choices
          name="orientation"
          label="Orientation"
          value={direction.orientation}
          options={(["vertical", "horizontal"] as const).map((v) => ({
            value: v,
            label: L.orientation[v],
          }))}
          onChange={(v) => setHead((h) => (h.direction.orientation = v))}
        />
      ) : null}
      {choice?.stacking ? (
        <Choices
          name="stacking"
          label="Stacking"
          value={direction.stacking}
          options={(["none", "stacked", "percent", "diverging"] as const).map(
            (v) => ({
              value: v,
              label: L.stacking[v],
              disabled: seriesKeys.length < 2 && v !== "none",
            }),
          )}
          onChange={(v) => setHead((h) => (h.direction.stacking = v))}
        />
      ) : null}
      {choice?.multiples ? (
        <>
          <Choices
            name="layout"
            label="Layout"
            value={direction.layout}
            options={(["single", "multiples"] as const).map((v) => ({
              value: v,
              label: L.layout[v],
            }))}
            onChange={(v) => setHead((h) => (h.direction.layout = v))}
          />
          {direction.layout === "multiples" ? (
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${id}-facet`}>{L.fields.facetBy}</Label>
              <Select
                value={draft.head.facet?.by || NONE}
                onValueChange={(next) =>
                  setHead(
                    (h) => (h.facet = next !== NONE ? { by: next } : undefined),
                  )
                }
              >
                <SelectTrigger id={`${id}-facet`} size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>None</SelectItem>
                  {draft.header
                    .filter((name) => name !== "")
                    .map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </>
      ) : null}
      {draft.type === "dual-axis" ? (
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={`${id}-y2`}>{L.fields.y2}</Label>
          <Select
            value={draft.head.y2 || NONE}
            onValueChange={(next) =>
              setHead((h) => (h.y2 = next !== NONE ? next : undefined))
            }
          >
            <SelectTrigger id={`${id}-y2`} size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>None</SelectItem>
              {seriesKeys
                .filter((name) => name !== "")
                .map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {!hasDirection(choice, draft) ? (
        <Text variant="caption" tone="muted">
          {L.noDirection}
        </Text>
      ) : null}
    </Section>
  );

  const key =
    seriesKey && seriesKeys.includes(seriesKey) ? seriesKey : seriesKeys[0];
  const style = key ? seriesStyle(draft, key) : null;
  const seriesSection =
    key && style ? (
      <Section name="series" title={L.parts.series}>
        <Choices
          name="series"
          label={L.parts.series}
          value={key}
          options={seriesKeys.map((k) => ({ value: k, label: k }))}
          onChange={onSeriesKey}
        />
        <Field id={`${id}-series-label`} label={L.fields.label}>
          <Input
            id={`${id}-series-label`}
            value={style.label ?? ""}
            placeholder={key}
            onChange={({ currentTarget: { value } }) =>
              setSeries(key, (s) => (s.label = value || undefined))
            }
          />
        </Field>
        <div className="flex flex-col gap-2">
          <Label asChild>
            <span>{L.fields.color}</span>
          </Label>
          <div
            data-color-field="series"
            className="flex flex-wrap items-center gap-2"
          >
            {/* Auto (the palette's own colour for this series) sits beside the picker,
                which has no empty choice of its own; pressed while no colour is set. */}
            <Toggle
              variant="outline"
              size="sm"
              data-color="auto"
              pressed={!style.color}
              onPressedChange={() =>
                setSeries(key, (s) => (s.color = undefined))
              }
            >
              {L.fields.auto}
            </Toggle>
            <ColorPicker
              aria-label={L.fields.color}
              swatches={CHART_SWATCHES}
              value={style.color ? `chart-${style.color}` : ""}
              onValueChange={(token) => {
                const n = swatchNumber(token);
                if (n) setSeries(key, (s) => (s.color = n));
              }}
            />
          </div>
        </div>
        {draft.type === "bar" ||
        draft.type === "line" ||
        draft.type === "area" ? (
          <LabelledChoices
            name="labels"
            label={L.fields.valueLabels}
            value={style.labels ?? "none"}
            options={(["none", "outside", "inside"] as const).map((v) => ({
              value: v,
              label: L.labels[v],
            }))}
            onChange={(v) => setSeries(key, (s) => (s.labels = v))}
          />
        ) : null}
        <SwitchField
          id={`${id}-patterns`}
          label={L.fields.patterns}
          checked={draft.head.patterns}
          onChange={(checked) => setHead((h) => (h.patterns = checked))}
        />
      </Section>
    ) : null;

  const axesSection = (
    <Section name="axes" title={L.parts.axes}>
      <Field id={`${id}-x-title`} label={L.fields.xTitle}>
        <Input
          id={`${id}-x-title`}
          value={draft.head.axes.x.title ?? ""}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => (h.axes.x.title = value || undefined))
          }
        />
      </Field>
      <Field id={`${id}-y-title`} label={L.fields.yTitle}>
        <Input
          id={`${id}-y-title`}
          value={draft.head.axes.y.title ?? ""}
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => (h.axes.y.title = value || undefined))
          }
        />
      </Field>
      <Field id={`${id}-y-ticks`} label={L.fields.ticks}>
        <Input
          id={`${id}-y-ticks`}
          type="number"
          min={2}
          max={12}
          value={draft.head.axes.y.ticks ?? ""}
          onChange={(e) => {
            const n = Number(e.currentTarget.value);
            setHead(
              (h) =>
                (h.axes.y.ticks =
                  Number.isInteger(n) && n >= 2 && n <= 12 ? n : undefined),
            );
          }}
        />
      </Field>
    </Section>
  );

  const legendSection = (
    <Section name="legend" title={L.parts.legend}>
      <SwitchField
        id={`${id}-legend`}
        label={L.fields.showLegend}
        checked={draft.head.legend.show}
        onChange={(checked) => setHead((h) => (h.legend.show = checked))}
      />
      <LabelledChoices
        name="legend-position"
        label={L.fields.position}
        value={draft.head.legend.position}
        options={CHART_LEGEND_POSITIONS.map((v) => ({
          value: v,
          label: L.legendPosition[v],
        }))}
        onChange={(v) => setHead((h) => (h.legend.position = v))}
      />
      <LabelledChoices
        name="legend-layout"
        label={L.fields.arrangement}
        value={draft.head.legend.layout}
        options={CHART_LEGEND_LAYOUTS.map((v) => ({
          value: v,
          label: L.legendLayout[v],
        }))}
        onChange={(v) => setHead((h) => (h.legend.layout = v))}
      />
    </Section>
  );

  const row = segment === null ? undefined : draft.rows[segment];
  // A column the rows do not have yet (Tone, Fill) is added to the header and every row.
  const setCell = (k: number, v: string) =>
    update((d) => {
      const header = [...d.header];
      const names = ["Segment", "From", "To", "Tone", "Fill"];
      while (header.length <= k) header.push(names[header.length] ?? "");
      return {
        ...d,
        sample: false,
        header,
        rows: d.rows.map((r, i) => {
          const next = [...r];
          while (next.length < header.length) next.push("");
          return i === segment ? next.map((c, j) => (j === k ? v : c)) : next;
        }),
      };
    });
  const tone = row?.[3] ?? "neutral";
  const token = /^([1-9]|1[0-2])$/.test(tone) ? Number(tone) : null;
  const segmentSection = (
    <Section name="segment" title={L.parts.segment}>
      <Choices
        name="segment"
        label={L.parts.segment}
        value={segment === null ? "" : String(segment)}
        options={draft.rows.map((r, i) => ({
          value: String(i),
          label: r[0] || String(i + 1),
        }))}
        onChange={(v) => onSegment(Number(v))}
      />
      {row && segment !== null ? (
        <>
          <Field id={`${id}-seg-label`} label={L.fields.label}>
            <Input
              id={`${id}-seg-label`}
              value={row[0] ?? ""}
              onChange={(e) => setCell(0, e.currentTarget.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field id={`${id}-seg-from`} label={L.scale.from}>
              <Input
                id={`${id}-seg-from`}
                type="number"
                value={row[1] ?? ""}
                onChange={(e) => setCell(1, e.currentTarget.value)}
              />
            </Field>
            <Field id={`${id}-seg-to`} label={L.scale.to}>
              <Input
                id={`${id}-seg-to`}
                type="number"
                value={row[2] ?? ""}
                onChange={(e) => setCell(2, e.currentTarget.value)}
              />
            </Field>
          </div>
          <LabelledChoices
            name="tone"
            label={L.scale.tone}
            value={(token ? "" : tone) as ScaleTone}
            options={SCALE_TONES.map((t) => ({
              value: t,
              label: L.scale.tones[t],
            }))}
            onChange={(t) => setCell(3, t)}
          />
          {/* A palette colour instead of a tone; the tones above clear it. */}
          <div data-color-field="segment" className="flex flex-col gap-2">
            <Label asChild>
              <span>{L.fields.color}</span>
            </Label>
            <ColorPicker
              aria-label={L.fields.color}
              className="self-start"
              swatches={CHART_SWATCHES}
              value={token ? `chart-${token}` : ""}
              onValueChange={(next) => {
                const n = swatchNumber(next);
                if (n) setCell(3, String(n));
              }}
            />
          </div>
          <LabelledChoices
            name="fill"
            label={L.scale.fill}
            value={row[4] === "hatch" ? "hatch" : "solid"}
            options={[
              { value: "solid", label: L.scale.fills.solid },
              { value: "hatch", label: L.scale.fills.hatch },
            ]}
            onChange={(f) => setCell(4, f === "hatch" ? "hatch" : "")}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            data-action="add-marker"
            onClick={() => {
              const from = Number(row[1]);
              const to = Number(row[2]);
              onAddMarker(
                Number.isFinite(from) && Number.isFinite(to)
                  ? Math.round((from + to) / 2)
                  : 0,
              );
            }}
          >
            <Plus className="size-3.5" aria-hidden /> {L.scale.addMarker}
          </Button>
        </>
      ) : (
        <Text variant="caption" tone="muted" as="p">
          {L.segmentHint}
        </Text>
      )}
    </Section>
  );

  const ticks = draft.head.ticks ?? [];
  const ticksSection = (
    <Section name="ticks" title={L.sections.ticks}>
      <Field id={`${id}-unit`} label={L.scale.unit}>
        <Input
          id={`${id}-unit`}
          value={draft.head.unit ?? ""}
          placeholder="%"
          onChange={({ currentTarget: { value } }) =>
            setHead((h) => {
              h.unit = value || undefined;
            })
          }
        />
      </Field>
      {ticks.map((t, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <NumberField
            id={`${id}-tick-${i}-at`}
            label={L.scale.at}
            value={t.at}
            onChange={(n) =>
              setHead((h) => {
                if (n !== undefined) h.ticks![i]!.at = n;
              })
            }
          />
          <Field id={`${id}-tick-${i}-label`} label={L.fields.label}>
            <Input
              id={`${id}-tick-${i}-label`}
              value={t.label ?? ""}
              placeholder={`${t.at}${draft.head.unit ?? ""}`}
              onChange={({ currentTarget: { value } }) =>
                setHead((h) => {
                  h.ticks![i]!.label = value || undefined;
                })
              }
            />
          </Field>
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            label={`${L.fields.remove} ${t.label ?? t.at}`}
            icon={<Trash2 aria-hidden />}
            onClick={() =>
              setHead((h) => {
                h.ticks = h.ticks!.filter((_, j) => j !== i);
                if (!h.ticks.length) h.ticks = undefined;
              })
            }
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        data-action="add-tick"
        onClick={() =>
          setHead((h) => {
            h.ticks = [...(h.ticks ?? []), { at: 0 }];
          })
        }
      >
        <Plus className="size-3.5" aria-hidden /> {L.scale.addTick}
      </Button>
    </Section>
  );

  const breakSection = (
    <Section name="break" title={L.sections.break}>
      <NumberField
        id={`${id}-break-after`}
        label={L.scale.at}
        value={draft.head.break?.after}
        onChange={(n) =>
          setHead((h) => {
            h.break = n === undefined ? undefined : { after: n };
          })
        }
      />
    </Section>
  );

  return (
    <div className="flex flex-col gap-3" data-slot="atlas-chart-editor-refine">
      {model.headProblems.length ? (
        <div role="alert" className="text-caption text-destructive">
          <p>{L.problems}</p>
          <ul className="list-disc pl-4">
            {model.headProblems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <Accordion type="multiple" value={open} onValueChange={onOpen}>
        {directionSection}
        {scale ? (
          <>
            {segmentSection}
            {ticksSection}
            {breakSection}
          </>
        ) : (
          <>
            {seriesSection}
            {axesSection}
            {legendSection}
          </>
        )}
      </Accordion>
    </div>
  );
}
