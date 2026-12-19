/**
 * DG-295: the readiness list, one component for every surface that checks a story before it is
 * presented: the studio's Readiness panel now (src/story-studio/readiness-panel.tsx), the Explore
 * opening page and the presenter view later. The surface owns the data source and the actions;
 * this list owns the states and the reading order.
 *
 * - Idle: what the check does and "Check readiness". Checking: a loading panel. Failure:
 *   "Readiness could not be checked" with Retry (the story stays openable).
 * - A clean report: "Ready on this device — N scenes on M routes checked just now", never a
 *   claim the check cannot prove; what it did not check is named under every report.
 * - Problems: one group per route, the default route first; rows by their place in the route,
 *   each naming the place, the class and the fix; a scene with two problems has two rows.
 * - A Restricted row names its place and class only: no title, thumbnail or owner, whatever the
 *   surface could look up.
 * - Keyboard: every row is focusable and Enter opens its scene where it has one; every action is
 *   a named button. After a check, focus moves to the first row (or the summary), so the result
 *   is read at once; nothing animates in beyond the tokens' motion, which reduced motion stops.
 */
import {
  Badge,
  Button,
  cn,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatePanel,
} from "@elabs-ai/components-ui";
import { StudioFailed } from "../story-studio/studio-failed";
import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type {
  ReadinessProblem,
  ReadinessRoute,
  StoryReadiness,
} from "./story-readiness-client";
import {
  checkedWhen,
  classLabel,
  isClean,
  notCheckedSentence,
  orderedProblems,
  orderedRoutes,
  placeLabel,
  READINESS_LABELS,
  type SceneCounts,
} from "./story-readiness-model";

export type ReadinessState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "failed" }
  | { status: "ready"; report: StoryReadiness };

/** A fix or follow-up on one row: a named button, or a link that opens in a new tab. */
export interface ReadinessAction {
  id: string;
  label: string;
  /** The accessible name when the label alone is ambiguous beside other rows. */
  ariaLabel?: string;
  href?: string;
  onSelect?(): void;
}

export interface ReadinessListProps {
  state: ReadinessState;
  /** Check readiness and Retry. */
  onCheck(): void;
  /** Whether a row opens its scene (Enter, Open scene); a Restricted row never does. */
  canOpen?(problem: ReadinessProblem): boolean;
  onOpen?(problem: ReadinessProblem): void;
  /** The row's fix actions where one exists. */
  actions?(problem: ReadinessProblem, route: ReadinessRoute): ReadinessAction[];
  /** A scene's title as the surface shows it; null when it has none to show. */
  titleOf?(id: string): string | null;
  /** A route's name; `index` is its place in the list. */
  routeName?(route: ReadinessRoute, index: number): string;
  /** The scenes the check covered (the ready sentence); null hides the counts. */
  counts: SceneCounts | null;
  /** The clock "just now" is measured against (tests). */
  now?: number;
}

const fallbackRouteName = (route: ReadinessRoute, index: number) =>
  route.title || (route.default ? "Main" : `Route ${index + 1}`);

export function ReadinessList({
  state,
  onCheck,
  canOpen,
  onOpen,
  actions,
  titleOf,
  routeName = fallbackRouteName,
  counts,
  now,
}: ReadinessListProps) {
  const root = useRef<HTMLDivElement>(null);
  const wasChecking = useRef(false);
  const report = state.status === "ready" ? state.report : null;
  // A finished check moves focus to its result: the first row, the summary, or Retry.
  useEffect(() => {
    if (state.status === "checking") {
      wasChecking.current = true;
      return;
    }
    if (!wasChecking.current) return;
    wasChecking.current = false;
    const target = root.current?.querySelector<HTMLElement>(
      '[data-readiness-row], [data-slot="readiness-ready"], [data-slot="readiness-retry"]',
    );
    target?.focus();
  }, [state]);

  let body: ReactNode;
  if (state.status === "idle")
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="text-meta text-muted-foreground">
          {READINESS_LABELS.intro}
        </p>
        <Button size="sm" data-slot="readiness-check" onClick={onCheck}>
          {READINESS_LABELS.check}
        </Button>
      </div>
    );
  else if (state.status === "checking")
    body = (
      <StatePanel
        kind="loading"
        size="sm"
        loadingLabel={READINESS_LABELS.checking}
        className="py-6"
      />
    );
  else if (state.status === "failed")
    body = (
      <StudioFailed
        title={READINESS_LABELS.failed}
        why={READINESS_LABELS.failedWhy}
        onRetry={onCheck}
        retrySlot="readiness-retry"
        retryLabel={READINESS_LABELS.retry}
      />
    );
  else if (report) {
    const routes = orderedRoutes(report);
    const when = checkedWhen(report.checkedAt, now);
    const clean = isClean(report);
    body = (
      <div className="flex flex-col gap-4">
        {/* The sentence takes the full width; the button keeps its place at the end. */}
        <div
          className={cn(
            "flex gap-3",
            clean ? "flex-col items-end" : "justify-end",
          )}
        >
          {clean ? (
            <p
              tabIndex={-1}
              data-slot="readiness-ready"
              className="flex w-full flex-col gap-0.5 focus-ring"
            >
              <span className="font-medium text-body">
                {READINESS_LABELS.ready}
              </span>
              <span className="text-meta text-muted-foreground">
                {READINESS_LABELS.readyDetail(
                  counts?.total ?? null,
                  routes.length,
                  when,
                )}
              </span>
            </p>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            data-slot="readiness-check"
            onClick={onCheck}
          >
            {READINESS_LABELS.check}
          </Button>
        </div>
        {clean
          ? null
          : routes.map((route, index) => (
              <RouteGroup
                key={route.id}
                route={route}
                name={routeName(route, index)}
                scenes={counts?.byRoute.get(route.id) ?? null}
                when={when}
                canOpen={canOpen}
                onOpen={onOpen}
                actions={actions}
                titleOf={titleOf}
              />
            ))}
        {report.notChecked.length ? (
          <p
            className="text-meta text-muted-foreground"
            data-slot="readiness-not-checked"
          >
            {notCheckedSentence(report.notChecked)}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={root}
      role="region"
      aria-label={READINESS_LABELS.region}
      aria-busy={state.status === "checking" || undefined}
      data-slot="readiness-list"
      data-state={state.status}
    >
      {body}
    </div>
  );
}

interface RouteGroupProps extends Pick<
  ReadinessListProps,
  "canOpen" | "onOpen" | "actions" | "titleOf"
> {
  route: ReadinessRoute;
  name: string;
  scenes: number | null;
  when: string;
}

function RouteGroup({
  route,
  name,
  scenes,
  when,
  ...rowProps
}: RouteGroupProps) {
  const heading = useId();
  const rows = orderedProblems(route);
  return (
    <section
      aria-labelledby={heading}
      data-readiness-route={route.id}
      className="flex flex-col gap-2"
    >
      <div className="flex min-w-0 items-start gap-2">
        <h3 id={heading} className="min-w-0 text-body font-medium break-words">
          {name}
        </h3>
        {route.default ? (
          <Badge variant="secondary" className="shrink-0">
            {READINESS_LABELS.mainPath}
          </Badge>
        ) : null}
        {rows.length ? (
          <span className="ml-auto shrink-0 text-meta text-muted-foreground">
            {READINESS_LABELS.problems(rows.length)}
          </span>
        ) : null}
      </div>
      {rows.length ? (
        <ol className="flex flex-col gap-2" data-slot="readiness-rows">
          {rows.map((problem, at) => (
            <ReadinessRow
              key={`${problem.stop}-${problem.position}-${problem.class}-${problem.cause}-${at}`}
              route={route}
              problem={problem}
              {...rowProps}
            />
          ))}
        </ol>
      ) : (
        // P3: the report's own two parts, the verdict strong and the detail muted.
        <p className="flex flex-col gap-0.5" data-slot="readiness-route-ready">
          <span className="font-medium text-body">
            {READINESS_LABELS.ready}
          </span>
          <span className="text-meta text-muted-foreground">
            {READINESS_LABELS.readyDetail(scenes, 1, when)}
          </span>
        </p>
      )}
    </section>
  );
}

function ReadinessRow({
  route,
  problem,
  canOpen,
  onOpen,
  actions,
  titleOf,
}: Pick<ReadinessListProps, "canOpen" | "onOpen" | "actions" | "titleOf"> & {
  route: ReadinessRoute;
  problem: ReadinessProblem;
}) {
  const head = useId();
  const fix = useId();
  const restricted = problem.class === "restricted";
  const place = placeLabel(problem);
  // A Restricted row shows its place and class only, whatever a lookup would find.
  const id = restricted ? undefined : (problem.sceneId ?? problem.stopId);
  const title = id ? (titleOf?.(id) ?? null) : null;
  const opens = !restricted && Boolean(onOpen) && (canOpen?.(problem) ?? false);
  const buttons = restricted ? [] : (actions?.(problem, route) ?? []);
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.key !== "Enter" || event.target !== event.currentTarget) return;
    if (!opens) return;
    event.preventDefault();
    onOpen?.(problem);
  };
  return (
    <li
      tabIndex={0}
      aria-labelledby={head}
      aria-describedby={fix}
      data-readiness-row
      data-class={problem.class}
      data-position={problem.position ?? undefined}
      data-stop={problem.stop}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-1.5 rounded-md border px-2 py-2 focus-ring"
    >
      <div id={head} className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="shrink-0 text-meta text-muted-foreground"
            data-slot="readiness-place"
          >
            {place}
          </span>
          <Badge
            variant={problem.blocking ? "warning" : "secondary"}
            appearance={problem.blocking ? "tint" : undefined}
            className="ml-auto shrink-0"
            data-slot="readiness-class"
          >
            {classLabel(problem.class)}
          </Badge>
        </span>
        {title ? (
          <span
            className="min-w-0 break-words text-body font-medium"
            data-slot="readiness-row-title"
          >
            {title}
          </span>
        ) : null}
      </div>
      <p id={fix} className="text-meta text-muted-foreground">
        {problem.fix}
      </p>
      {opens || buttons.length ? (
        <div className="flex flex-wrap gap-2" data-slot="readiness-actions">
          {opens ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={READINESS_LABELS.openStopFor(place)}
              data-action="open"
              onClick={() => onOpen?.(problem)}
            >
              {READINESS_LABELS.openStop}
            </Button>
          ) : null}
          {buttons.map((action) =>
            action.href ? (
              <Button
                key={action.id}
                asChild
                size="sm"
                variant="outline"
                data-action={action.id}
              >
                <a
                  href={action.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={action.ariaLabel}
                >
                  {action.label}
                </a>
              </Button>
            ) : (
              <Button
                key={action.id}
                size="sm"
                variant="outline"
                aria-label={action.ariaLabel}
                data-action={action.id}
                onClick={action.onSelect}
              >
                {action.label}
              </Button>
            ),
          )}
        </div>
      ) : null}
    </li>
  );
}

/**
 * The list on a phone (≤ 480 px): a full-height sheet over the surface, closed with its own
 * close button or Escape. DG-295 S2: the story page's sheet on a wider screen comes in from the
 * right (`side`), so the page stays in view beside it.
 */
export function ReadinessSheet({
  open,
  onOpenChange,
  children,
  side = "bottom",
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
  side?: "bottom" | "right";
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={side}
        data-slot="readiness-sheet"
        className={cn(
          side === "bottom"
            ? // Stops under the app's header: the help mark stays on the dimmed header, not in the sheet.
              "flex h-[calc(100dvh-3.5rem)] max-h-[calc(100dvh-3.5rem)] flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
            : "flex h-full w-full flex-col gap-4 p-4 sm:max-w-md",
        )}
      >
        <SheetHeader className="pr-8">
          <SheetTitle>{READINESS_LABELS.sheetTitle}</SheetTitle>
          <SheetDescription>
            {READINESS_LABELS.sheetDescription}
          </SheetDescription>
        </SheetHeader>
        {/* Inline padding inside the scroller, so a focused row's ring is not cut at the sides. */}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
