/**
 * DG-562: the chart sheet of a key-figure card chart. The same frame as every chart sheet
 * (`chart-sheet.tsx`): the headline, the subheader, the parts on a grid of twelve columns and
 * the source line; the parts are cards and texts instead of figures and a chart.
 *
 * Thin by design: `chart-card-model.mjs` works out everything a card states and this file
 * lays it out; the small drawings are in `chart-card-forms.tsx`. Loaded lazily by the chart
 * sheet, so the chart package stays out of the main bundle.
 *
 * Layout: the full width honours each part's `width`, a phone stacks the parts. A card
 * narrower than `CARD_COMPACT_BELOW` takes its compact arrangement, by a container query on
 * the card itself, so a narrow card is compact on a wide page too.
 *
 * Accessibility: each card is a group named by its title and described by its one-sentence
 * text alternative; a status is an icon and a word; a comparison carries its tone as a word;
 * nothing takes keyboard focus unless the sheet is selectable (an editor), where each card
 * has one button.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { StaticChartPreviewProvider } from "@elabs-ai/components-charts";
import { cn, StatusBadge } from "@elabs-ai/components-ui";
import { prefersReducedMotion } from "../motion";
import type { CardChart } from "../spec/chart-card-source.mjs";
import { CardVisualDrawing } from "./chart-card-forms";
import {
  CARD_COMPACT_BELOW,
  chartCardSheetModel,
  type CardFact,
  type CardModel,
  type CardStatus,
  type SatellitesVisual,
} from "./chart-card-model.mjs";
import {
  CardArrowIcon,
  CardComparisonRow,
  HIDE_COMPACT,
} from "./chart-card-parts";
import type { SheetWidth } from "./chart-sheet-model.mjs";
import {
  HiddenTexts,
  SheetDescription,
  SheetFooter,
} from "./chart-sheet-frame";
import {
  DIMMABLE,
  focusMark,
  isSheetSelected,
  SHEET_INK,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
} from "./chart-sheet-shared";
import { SheetThing } from "./chart-sheet-thing";
import { useSheetWidth } from "./use-sheet-width";

export interface ChartCardSheetProps {
  chart: CardChart;
  /** The step of the walkthrough drawn; null or absent for the chart as authored. */
  stepId?: string | null;
  width?: SheetWidth;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  /** The placement hides the headline and the subheader for this place only. */
  hideHeading?: boolean;
  /** Drawn for paper (print, PDF): nothing animates. */
  paper?: boolean;
  className?: string;
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const muted = { color: SHEET_INK.muted } as const;

/** Whether an element is narrower than the compact width; false until it is measured. */
function useCompact() {
  const ref = useRef<HTMLElement | null>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setCompact(entry.contentRect.width < CARD_COMPACT_BELOW);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, compact] as const;
}

function Status({ status }: { status: CardStatus }) {
  return (
    <StatusBadge
      data-part="card-status"
      data-status={status.key}
      size="sm"
      className="shrink-0"
      status={{
        label: status.label,
        tone: status.tone === "neutral" ? "neutral" : status.tone,
      }}
    />
  );
}

function Facts({ facts, keyOnly }: { facts: CardFact[]; keyOnly: boolean }) {
  return (
    <dl data-part="card-facts" className="m-0 flex flex-wrap gap-x-4 gap-y-1.5">
      {facts.map((fact) => (
        <div
          key={fact.label}
          className={`min-w-0 ${keyOnly && !fact.key ? HIDE_COMPACT : ""}`}
        >
          <dt className="text-xs leading-4" style={muted}>
            {fact.label}
          </dt>
          <dd className="m-0 inline-flex items-center gap-1 text-[13px] leading-5 font-medium tabular-nums">
            {fact.arrow ? <CardArrowIcon arrow={fact.arrow} /> : null}
            {fact.text}
            {fact.detail ? (
              <span className="font-normal" style={muted}>
                {fact.detail}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Satellites({ visual }: { visual: SatellitesVisual }) {
  return (
    <div data-part="card-satellites">
      <h4 className="m-0 mb-2 text-xs leading-4 font-semibold" style={muted}>
        {visual.label}
      </h4>
      <ul className="m-0 grid list-none gap-3 p-0">
        {visual.satellites.map((item) => (
          <li
            key={item.id}
            data-satellite={item.id}
            className="grid gap-0.5 border-t pt-2 first:border-t-0 first:pt-0"
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-[13px] leading-5">
                {item.label}
              </span>
              {item.status ? <Status status={item.status} /> : null}
            </span>
            <span className="text-lg leading-6 font-semibold tabular-nums">
              {item.valueText}
            </span>
            {item.comparison ? (
              <CardComparisonRow comparison={item.comparison} small />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Card({
  card,
  still,
  selected,
  ruled,
  onSelect,
}: {
  card: CardModel;
  still: boolean;
  selected: boolean;
  /** A rule above the card: only between cards stacked in one column, never above the first. */
  ruled: boolean;
  onSelect?: () => void;
}) {
  const [ref, compact] = useCompact();
  const describedBy = useId();
  const { headline, visual, compact: keeps } = card;
  const satellites = visual?.type === "satellites" ? visual : null;
  const body = (
    <div className="grid min-w-0 content-start gap-3">
      <div className="flex items-start justify-between gap-2">
        <h3
          data-part="card-title"
          className="m-0 min-w-0 text-[13px] leading-5 font-medium"
          style={muted}
        >
          {card.title}
        </h3>
        {card.status ? <Status status={card.status} /> : null}
      </div>
      {headline ? (
        <div data-part="card-headline">
          <p className="m-0 flex flex-wrap items-baseline gap-x-1.5">
            {headline.prefix ? (
              <span className="text-sm leading-5" style={muted}>
                {headline.prefix}
              </span>
            ) : null}
            <span className="text-[28px] leading-8 font-semibold tabular-nums">
              {headline.number}
            </span>
            {headline.unit ? (
              <span className="text-sm leading-5" style={muted}>
                {headline.unit}
              </span>
            ) : null}
          </p>
          {card.headlineLabel ? (
            <p className="m-0 text-xs leading-4" style={muted}>
              {card.headlineLabel}
            </p>
          ) : null}
        </div>
      ) : null}
      {visual && !satellites ? (
        <div data-part="card-visual" data-visual={visual.type}>
          <CardVisualDrawing
            visual={visual}
            title={card.title}
            compact={compact}
            keeps={keeps}
            still={still}
          />
        </div>
      ) : null}
      {card.facts.length > 0 ? (
        <Facts facts={card.facts} keyOnly={keeps.facts === "key"} />
      ) : null}
      {card.comparisons.length > 0 ? (
        <div className="grid gap-1">
          {card.comparisons.map((comparison) => (
            <CardComparisonRow key={comparison.id} comparison={comparison} />
          ))}
        </div>
      ) : null}
      {card.notes.length > 0 ? (
        <div className="grid gap-0.5" data-part="card-notes">
          {card.notes.map((note, index) => {
            // The narrow card writes its long lists short, and leaves the method to the text
            // alternative.
            const last = index === card.notes.length - 1;
            const short = last ? keeps.missedText : undefined;
            const dropped = last && keeps.method === false;
            return (
              <p
                key={note}
                className={`m-0 text-xs leading-4 ${dropped ? HIDE_COMPACT : ""}`}
                style={muted}
              >
                {compact && short ? short : note}
              </p>
            );
          })}
        </div>
      ) : null}
      {card.note ? (
        <p data-part="card-sentence" className="m-0 text-[13px] leading-5">
          {card.note}
        </p>
      ) : null}
    </div>
  );
  return (
    <section
      ref={ref}
      role="group"
      aria-label={card.title}
      aria-describedby={describedBy}
      data-part="chart-card"
      data-card-form={card.form}
      data-card-kind={card.kind}
      data-compact={compact ? "" : undefined}
      data-selected={selected ? "" : undefined}
      data-ruled={ruled ? "" : undefined}
      className={cn(
        "@container h-full min-w-0 rounded-sm",
        ruled && "border-t pt-4",
        onSelect && "cursor-pointer",
      )}
      style={{ boxShadow: selected ? SHEET_SELECTED_RING : undefined }}
      // A click anywhere on the card selects it; the button below is the same for the keyboard.
      onClick={
        onSelect
          ? (event) => {
              if (!(event.target as Element).closest("button, a")) onSelect();
            }
          : undefined
      }
    >
      {onSelect ? (
        <button
          type="button"
          data-thing="part"
          aria-pressed={selected}
          className={`sr-only rounded-sm text-xs underline focus-visible:not-sr-only ${FOCUS}`}
          onClick={onSelect}
        >
          Select the card
        </button>
      ) : null}
      <p id={describedBy} className="sr-only">
        {card.alt}
      </p>
      {satellites ? (
        <div className="grid gap-x-10 gap-y-5 @min-[560px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          {body}
          <Satellites visual={satellites} />
        </div>
      ) : (
        body
      )}
    </section>
  );
}

export function ChartCardSheet({
  chart,
  stepId = null,
  width,
  selected,
  onSelect,
  hideHeading = false,
  paper = false,
  className,
}: ChartCardSheetProps) {
  const [sheetRef, size] = useSheetWidth(width);
  const model = useMemo(
    () =>
      chartCardSheetModel(chart, {
        width: size,
        heading: !hideHeading,
        step: stepId,
      }),
    [chart, size, hideHeading, stepId],
  );
  const phone = model.width === "phone";
  const still = paper || prefersReducedMotion();
  const select = { selected, onSelect };
  const span = (columns: number): CSSProperties =>
    phone ? {} : { gridColumn: `span ${columns} / span ${columns}` };
  const sheet = (
    <figure
      ref={sheetRef}
      data-part="chart-sheet"
      data-width={model.width}
      data-form={model.form.id}
      data-cards=""
      aria-label={model.name}
      className={`m-0 rounded-sm border bg-card text-card-foreground ${className ?? ""}`}
      style={{
        boxSizing: "border-box",
        width: "100%",
        maxWidth: width ? model.pixelWidth : undefined,
        padding: phone ? "20px 16px 14px" : "32px 36px 20px",
      }}
    >
      {model.headline ? (
        <h2
          data-part="chart-headline"
          className={`m-0 font-semibold text-balance ${phone ? "text-[19px] leading-6" : "text-2xl leading-[30px]"}`}
        >
          <SheetThing kind="headline" {...select}>
            {model.headline.text}
          </SheetThing>
        </h2>
      ) : null}
      {model.subheader ? (
        <p
          data-part="chart-subheader"
          className="m-0 mt-1.5 text-[15px] leading-[22px]"
          style={muted}
        >
          <SheetThing kind="subheader" {...select}>
            {model.subheader.text}
          </SheetThing>
        </p>
      ) : null}
      <SheetDescription text={model.description?.text} />
      <div
        data-part="chart-parts"
        className="grid"
        style={{
          // Twelve columns need eleven gaps: a phone has one column, so a sheet narrower than
          // those gaps still holds its cards.
          gridTemplateColumns: phone
            ? "minmax(0, 1fr)"
            : "repeat(12, minmax(0, 1fr))",
          gap: "26px 28px",
          marginTop: model.headline || model.subheader ? 22 : 0,
        }}
      >
        {model.parts.map((part, index) =>
          part.kind === "card" ? (
            <div
              key={part.id}
              data-part-id={part.id}
              {...focusMark(model.focus, part.id)}
              className={`min-w-0 ${DIMMABLE}`}
              style={span(part.span)}
            >
              <Card
                card={part.card}
                still={still}
                selected={isSheetSelected(selected, "part", part.id)}
                ruled={phone && index > 0}
                onSelect={
                  onSelect
                    ? () => onSelect({ kind: "part", id: part.id })
                    : undefined
                }
              />
            </div>
          ) : (
            <div
              key={part.id}
              data-part="chart-text"
              data-part-id={part.id}
              {...focusMark(model.focus, part.id)}
              className={`min-w-0 text-sm leading-[21px] ${DIMMABLE}`}
              style={span(part.span)}
            >
              <SheetThing kind="part" id={part.id} block {...select}>
                {part.text}
              </SheetThing>
            </div>
          ),
        )}
      </div>
      {model.note ? (
        <p data-part="chart-note" className="m-0 mt-4 text-sm leading-[21px]">
          <SheetThing kind="note" {...select}>
            {model.note.text}
          </SheetThing>
        </p>
      ) : null}
      <SheetFooter
        chart={chart}
        source={
          model.source ? (
            <SheetThing kind="source" {...select}>
              {model.source.text}
            </SheetThing>
          ) : null
        }
        byline={
          model.byline ? (
            <SheetThing kind="byline" {...select}>
              {model.byline.text}
            </SheetThing>
          ) : null
        }
        period={model.period}
        download={model.download}
        logo={model.logo}
        paper={paper}
        {...select}
      />
      <HiddenTexts chart={chart} {...select} />
    </figure>
  );
  return still ? (
    <StaticChartPreviewProvider>{sheet}</StaticChartPreviewProvider>
  ) : (
    sheet
  );
}
