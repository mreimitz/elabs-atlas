/**
 * DG-558: the walkthrough of a chart, as a reader plays it. One player for every place that draws
 * a saved chart: the chart page, a chart placed in a document, and Play in the chart editor.
 *
 * Until it is started the whole chart stands there, free to explore, with "Walk through" under
 * it. Started, the chart is drawn at a step (`ChartSheet`, `stepId`) and the bar under it shows
 * the step's title and narration, the steps by number, Previous, Next and End; End gives the
 * whole chart back. The reader sets the pace: nothing moves on its own.
 *
 * The bar keeps the height of its longest step, so the page under a chart does not jump from
 * step to step. Its keys (arrows, Page Up and Down, Home, End, Escape) work while the focus is in
 * it: a document may hold several charts. Starting moves the focus to Next and ending moves it
 * back to the start button; Next on the last step and Previous on the first stay focusable.
 *
 * Paper (print, PDF) draws the whole chart and no bar. Read-only: nothing here changes the chart.
 */
import { ChevronLeft, Play, X } from "lucide-react";
import {
  Button,
  cn,
  IconButton,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import type { Chart } from "../spec/chart-source.mjs";
import { StoryMarkdown } from "../story/story-markdown";
import { ChartSheet } from "./chart-sheet";

type ChartStep = Chart["steps"][number];

export const CHART_WALKTHROUGH_LABELS = {
  region: "Chart walkthrough",
  start: "Walk through",
  caption: "Step description",
  previous: "Previous step",
  next: "Next",
  end: "End walkthrough",
} as const;

/** What a step is called where its number stands alone. */
const stepName = (step: ChartStep, index: number) =>
  step.title ? `Step ${index + 1}: ${step.title}` : `Step ${index + 1}`;

/** The step a key moves to, null for the end of the walkthrough; undefined for any other key. */
export function walkthroughKey(
  key: string,
  index: number,
  count: number,
): number | null | undefined {
  if (key === "Escape") return null;
  if (key === "ArrowRight" || key === "PageDown")
    return Math.min(index + 1, count - 1);
  if (key === "ArrowLeft" || key === "PageUp") return Math.max(index - 1, 0);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

/** A step's title and narration, as every place that plays a chart's steps writes them. */
export function StepText({ step }: { step: ChartStep }) {
  return (
    <>
      {step.title ? (
        <p className="m-0 text-body font-semibold">{step.title}</p>
      ) : null}
      {step.narration ? (
        <StoryMarkdown text={step.narration} textVariant="body" />
      ) : null}
    </>
  );
}

export interface ChartWalkthroughBarProps {
  steps: Chart["steps"];
  /** The step shown. */
  index: number;
  /** Another step, or null when the walkthrough ends. */
  onIndex: (index: number | null) => void;
  className?: string;
}

/** The bar of a walkthrough that runs. It takes the focus when it appears. */
export function ChartWalkthroughBar({
  steps,
  index,
  onIndex,
  className,
}: ChartWalkthroughBarProps) {
  const next = useRef<HTMLButtonElement>(null);
  const caption = useRef<HTMLDivElement>(null);
  const captionId = useId();
  useEffect(() => next.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (caption.current) caption.current.scrollTop = 0;
  }, [index]);
  const step = steps[index];
  if (!step) return null;
  const first = index === 0;
  const last = index === steps.length - 1;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const to = walkthroughKey(event.key, index, steps.length);
    if (to === undefined) return;
    // The key is the walkthrough's: it does not also scroll the page or end editing.
    event.preventDefault();
    event.stopPropagation();
    if (to !== index) onIndex(to);
  };
  return (
    <TooltipProvider>
      <section
        aria-label={CHART_WALKTHROUGH_LABELS.region}
        data-part="chart-walkthrough-bar"
        data-step-index={index}
        onKeyDown={onKeyDown}
        className={cn(
          "grid gap-2 rounded-lg bg-surface p-3 text-foreground shadow-ring-sm",
          className,
        )}
      >
        <div className="relative grid max-h-40 overflow-hidden">
          {/* Unseen: every step's text in one place gives the bar the height of the longest. */}
          {steps.map((item) => (
            <div
              key={item.id}
              aria-hidden="true"
              className="invisible col-start-1 row-start-1 grid content-start gap-1 px-1"
            >
              <StepText step={item} />
            </div>
          ))}
          <div
            ref={caption}
            id={captionId}
            role="group"
            aria-label={CHART_WALKTHROUGH_LABELS.caption}
            aria-live="polite"
            aria-atomic="true"
            tabIndex={0}
            data-part="chart-walkthrough-caption"
            className="absolute inset-0 grid content-start gap-1 overflow-y-auto overscroll-contain px-1 focus-ring-inset"
          >
            <StepText step={step} />
          </div>
        </div>
        <div className="flex items-center gap-1">
          <IconButton
            label={CHART_WALKTHROUGH_LABELS.previous}
            icon={<ChevronLeft aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            data-walkthrough="previous"
            aria-disabled={first || undefined}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!first) onIndex(index - 1);
            }}
          />
          <ol className="m-0 flex min-w-0 list-none flex-wrap items-center gap-1 p-0">
            {steps.map((item, at) => (
              <li key={item.id}>
                <Button
                  variant={at === index ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label={stepName(item, at)}
                  aria-current={at === index ? "step" : undefined}
                  title={item.title || undefined}
                  data-walkthrough-step={item.id}
                  className={cn(
                    "tabular-nums",
                    at === index ? "font-semibold" : "text-muted-foreground",
                  )}
                  onClick={() => onIndex(at)}
                >
                  {at + 1}
                </Button>
              </li>
            ))}
          </ol>
          <Button
            ref={next}
            variant="secondary"
            size="sm"
            data-walkthrough="next"
            aria-describedby={captionId}
            aria-disabled={last || undefined}
            className="ms-auto shrink-0 aria-disabled:opacity-50"
            onClick={() => {
              if (!last) onIndex(index + 1);
            }}
          >
            {CHART_WALKTHROUGH_LABELS.next}
          </Button>
          <IconButton
            label={CHART_WALKTHROUGH_LABELS.end}
            icon={<X aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            data-walkthrough="end"
            onClick={() => onIndex(null)}
          />
        </div>
      </section>
    </TooltipProvider>
  );
}

function StartButton({
  count,
  buttonRef,
  onStart,
}: {
  count: number;
  buttonRef: Ref<HTMLButtonElement>;
  onStart: () => void;
}) {
  return (
    <Button
      ref={buttonRef}
      variant="secondary"
      size="sm"
      data-walkthrough="start"
      title={`${count} ${count === 1 ? "step" : "steps"}`}
      className="justify-self-start"
      onClick={onStart}
    >
      <Play aria-hidden="true" />
      {CHART_WALKTHROUGH_LABELS.start}
    </Button>
  );
}

export interface ChartWalkthroughProps {
  /** A valid chart, as `readChart` returns it. */
  chart: Chart;
  /** Drawn for paper: the whole chart, without the walkthrough. */
  paper?: boolean;
  /** The placement hides the headline and the subheader (`ChartSheet`). */
  hideHeading?: boolean;
  /** The bar stays in sight at the bottom of the scroll area: the chart is the whole page. */
  sticky?: boolean;
}

/** A chart with its walkthrough; a chart without steps is the chart alone. */
export function ChartWalkthrough({
  chart,
  paper = false,
  hideHeading = false,
  sticky = false,
}: ChartWalkthroughProps) {
  // By ID: a new revision of the chart may hold other steps, and a step that is gone ends it.
  const [stepId, setStepId] = useState<string | null>(null);
  const start = useRef<HTMLButtonElement>(null);
  const ended = useRef(false);
  const index = paper
    ? -1
    : chart.steps.findIndex((item) => item.id === stepId);
  useEffect(() => {
    if (index >= 0 || !ended.current) return;
    ended.current = false;
    start.current?.focus({ preventScroll: true });
  }, [index]);
  const sheet = (
    <ChartSheet
      chart={chart}
      stepId={index >= 0 ? stepId : null}
      paper={paper}
      hideHeading={hideHeading}
    />
  );
  if (paper || chart.steps.length === 0) return sheet;
  return (
    <div
      data-part="chart-walkthrough"
      data-state={index >= 0 ? "playing" : "idle"}
      className="grid min-w-0 gap-3"
    >
      {sheet}
      {index >= 0 ? (
        <ChartWalkthroughBar
          steps={chart.steps}
          index={index}
          className={sticky ? "sticky bottom-4 z-10" : undefined}
          onIndex={(to) => {
            ended.current = to === null;
            setStepId(to === null ? null : (chart.steps[to]?.id ?? null));
          }}
        />
      ) : (
        <StartButton
          count={chart.steps.length}
          buttonRef={start}
          onStart={() => setStepId(chart.steps[0]?.id ?? null)}
        />
      )}
    </div>
  );
}
