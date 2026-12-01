/**
 * DG-483 (RS-38 build spec, "Timeline popover"; owner decision 2026-12-01, "Handles below
 * bars"): the Time chip and its popover. The Updated/Created switch, the chart of the answer's
 * `timeline` (bars with a navigator strip under them: its two handles are the range's edges),
 * the summary line, the quick ranges and Reset.
 *
 * The panel never asks the server: it draws the answer it is given. The switch redraws from the
 * other array of the same answer; a range change calls `onRange`, and the window asks again with
 * `dateField`, `from` and `to`. The answer's `timeline` is the same for every range (the server
 * counts it before the range), so the bars stay while the list narrows. While a handle is
 * dragged (phase `move`) only the summary follows; the range is asked for on release or a key.
 */
import {
  lazy,
  Suspense,
  useMemo,
  type ComponentProps,
  type ComponentType,
} from "react";
import { ChevronDown } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import type { SearchPageWithComments } from "../../managed/guards";
import { SEARCH_LABELS } from "./labels";
import {
  bucketsOf,
  countInRange,
  rangeOf,
  rangeText,
  windowOf,
  presetText,
  type DateField,
  type Preset,
} from "./model";
import { CHIP, keepKeys } from "./scope-chip";
import type TimeRangeChart from "./time-range-chart";
import type { TimeWindow } from "./time-range-chart";

type ChartProps = ComponentProps<typeof TimeRangeChart>;

const LazyTimeRangeChart = lazy(() => import("./time-range-chart"));

type Timeline = NonNullable<SearchPageWithComments["timeline"]>;

const DAY_MS = 86_400_000;
const L = SEARCH_LABELS.time;

/** The quick ranges: how each turns into `from` (RFC 3339); none ends, so `to` stays open. */
const QUICK = [
  { id: "any" as const, label: L.quickAny, from: () => null },
  { id: "7" as const, label: L.quick7, from: (now: Date) => ago(now, 7) },
  { id: "30" as const, label: L.quick30, from: (now: Date) => ago(now, 30) },
  { id: "90" as const, label: L.quick90, from: (now: Date) => ago(now, 90) },
  {
    id: "year" as const,
    label: L.quickYear,
    from: (now: Date) =>
      new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString(),
  },
] as const;
const ago = (now: Date, days: number) =>
  new Date(now.getTime() - days * DAY_MS).toISOString();

export function TimeRangePanel({
  timeline,
  dateField,
  from,
  to,
  preset,
  draft,
  onDraft,
  onDateField,
  onRange,
  chart: Chart = LazyTimeRangeChart,
}: {
  /** The chart component: loaded on demand; a test hands in the built one. */
  chart?: ComponentType<ChartProps>;
  /** The answer's timeline; `undefined` before an answer. */
  timeline: Timeline | undefined;
  dateField: DateField;
  from: string | null;
  to: string | null;
  /** The quick range in force, or `null` (a dragged range or none). */
  preset: Preset | null;
  /** The window being dragged (owned by the search window, which filters the list by it). */
  draft: TimeWindow | null;
  onDraft: (draft: TimeWindow | null) => void;
  onDateField: (field: DateField) => void;
  /** The range to ask for (RFC 3339, `to` inclusive); `null` is open. */
  onRange: (
    from: string | null,
    to: string | null,
    preset: Preset | null,
  ) => void;
}) {
  const buckets = useMemo(
    () => bucketsOf(timeline, dateField),
    [timeline, dateField],
  );
  const ranged = from !== null || to !== null;
  const committed = windowOf(buckets, from, to);
  const shown = draft ?? committed;
  const total = countInRange(buckets, null, null);
  const range = draft ? rangeOf(buckets, draft) : { from, to };
  const inside = countInRange(buckets, range.from, range.to);
  const showRanged = draft
    ? draft.start > 0 || draft.end < buckets.length
    : ranged;
  const active: Preset | "any" | null = !ranged ? "any" : preset;
  return (
    <div data-search-time-panel="" className="flex flex-col gap-2.5">
      <div className="flex h-7 items-center justify-between">
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          value={dateField}
          aria-label={L.which}
          onValueChange={(next) => {
            if (next) onDateField(next as DateField);
          }}
        >
          <ToggleGroupItem value="updated" data-search-date-field="updated">
            {L.updated}
          </ToggleGroupItem>
          <ToggleGroupItem value="created" data-search-date-field="created">
            {L.created}
          </ToggleGroupItem>
        </ToggleGroup>
        <button
          type="button"
          data-search-time-reset=""
          disabled={!ranged}
          className="text-caption text-link underline-offset-2 hover:underline focus-ring disabled:text-foreground-3 disabled:no-underline"
          onClick={() => {
            onDraft(null);
            onRange(null, null, null);
          }}
        >
          {L.reset}
        </button>
      </div>
      {timeline && buckets.length > 0 ? (
        <Suspense fallback={<div aria-hidden="true" className="h-[132px]" />}>
          <Chart
            buckets={buckets}
            unit={timeline.unit}
            window={shown}
            onWindow={(next, phase) => {
              if (phase === "move") {
                onDraft(next);
                return;
              }
              onDraft(null);
              const r = rangeOf(buckets, next);
              onRange(r.from, r.to, null);
            }}
          />
        </Suspense>
      ) : (
        <div aria-hidden="true" className="h-[132px]" />
      )}
      <div
        aria-live="polite"
        data-search-time-summary=""
        className="flex min-h-[18px] items-baseline justify-between gap-3 text-caption text-muted-foreground"
      >
        {showRanged ? (
          <>
            <span>
              <b className="font-semibold text-foreground-1">{inside}</b>
              {L.of(inside, total).slice(String(inside).length)}
            </span>
            <span>{rangeText(range.from, range.to)}</span>
          </>
        ) : (
          <>
            <span>
              <b className="font-semibold text-foreground-1">{total}</b>
              {L.total(total, dateField).slice(String(total).length)}
            </span>
            <span>{L.drag}</span>
          </>
        )}
      </div>
      <div
        role="group"
        aria-label={L.quick}
        className="-mx-2 flex gap-0.5 border-t border-rule px-2 pt-2"
      >
        {QUICK.map((quick) => (
          <button
            key={quick.id}
            type="button"
            data-search-quick={quick.id}
            aria-pressed={active === quick.id}
            className="h-[26px] rounded-sm px-2 text-caption text-muted-foreground hover:bg-surface-2 focus-ring aria-pressed:bg-surface-2 aria-pressed:font-semibold aria-pressed:text-foreground-1"
            onClick={() => {
              onDraft(null);
              onRange(
                quick.from(new Date()),
                null,
                quick.id === "any" ? null : quick.id,
              );
            }}
          >
            {quick.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TimeChip({
  timeline,
  dateField,
  from,
  to,
  preset,
  draft,
  onDraft,
  onDateField,
  onRange,
  onClosed,
}: {
  timeline: Timeline | undefined;
  dateField: DateField;
  from: string | null;
  to: string | null;
  preset: Preset | null;
  draft: TimeWindow | null;
  onDraft: (draft: TimeWindow | null) => void;
  onDateField: (field: DateField) => void;
  onRange: (
    from: string | null,
    to: string | null,
    preset: Preset | null,
  ) => void;
  /** The popover closed: the question's field takes focus back. */
  onClosed?: () => void;
}) {
  const ranged = from !== null || to !== null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-search-time=""
          data-set={ranged ? "" : undefined}
          className={CHIP}
        >
          <span>{L[dateField === "created" ? "created" : "updated"]}</span>
          <span
            className={
              ranged
                ? "font-semibold text-primary-text"
                : "font-semibold text-foreground-1"
            }
          >
            {preset && ranged ? presetText(preset) : rangeText(from, to)}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        data-search-time-popover=""
        className="w-[384px] px-4 pb-2.5 pt-3"
        onKeyDown={keepKeys}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed?.();
        }}
      >
        <TimeRangePanel
          timeline={timeline}
          dateField={dateField}
          from={from}
          to={to}
          preset={preset}
          draft={draft}
          onDraft={onDraft}
          onDateField={onDateField}
          onRange={onRange}
        />
      </PopoverContent>
    </Popover>
  );
}
