import { calloutLetter } from "./callout-letter";
import { useEffect, useRef } from "react";
import { Panel } from "../compat/flow";
import { Button, IconButton, Slider, Text } from "@elabs-ai/components-ui";
import { StoryMarkdown } from "./story-markdown";
import { useStoryRoom } from "./use-story-room";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  RotateCcw,
  Play,
  X,
} from "lucide-react";
import { workspaceCovered } from "../shell/focus"; // DG-153
import { lensActions } from "../shell/lens-store";
import { useDocMode } from "../shell/mode-store";
import { storyActions, storyStore, useStory } from "./story-store";
import { storyEnded } from "./story-nav";
import { modalOverlayOpen } from "../shell/layer-stack"; // DG-186

const LABELS = {
  region: "Story",
  previous: "Previous step",
  next: "Next step",
  end: "End story",
  play: "Play story",
  pause: "Pause story",
  progress: "Step progress",
  caption: "Step description",
  technical: "Play story in technical view",
};
const KEEP_KEYS =
  '.react-flow__node,.react-flow__edge,input,textarea,select,[contenteditable],[role="slider"],[role="dialog"],[role="menu"],[role="listbox"]';
export function handleStoryKey(event: KeyboardEvent): boolean {
  if (
    event.defaultPrevented ||
    // DG-153: the explorer covers the story; its keys are the explorer's.
    workspaceCovered() ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.target instanceof Element &&
      (event.target.closest(KEEP_KEYS) ||
        (event.key !== "Escape" &&
          event.target.closest('[data-slot="story-caption"]'))))
  )
    return false;
  // DG-186: an open dialog, menu or list keeps the key, wherever focus is (it closes first). A
  // node's details card resting under the pointer does not: the story's keys still work, and
  // its own Escape closes it first (Radix marks that key used).
  if (modalOverlayOpen()) return false;
  if (
    event.key === " " &&
    event.target instanceof Element &&
    event.target.closest("button,a")
  )
    return false;
  const state = storyStore.get();
  if (state.index === null) return false;
  const action =
    event.key === "Escape"
      ? storyActions.end
      : event.key === "ArrowRight" || event.key === "PageDown"
        ? () => storyActions.move(1)
        : event.key === "ArrowLeft" || event.key === "PageUp"
          ? () => storyActions.move(-1)
          : event.key === "Home"
            ? () => storyActions.go(0)
            : event.key === "End"
              ? () => storyActions.go(state.story.steps.length - 1)
              : event.key === " "
                ? state.playing
                  ? storyActions.pause
                  : storyActions.play
                : null;
  if (!action) return false;
  event.preventDefault();
  action();
  // A keyboard step leaves focus on a control whose tooltip would stay open: drop that focus
  // (the global keys keep working without it).
  const active = document.activeElement;
  if (
    event.key !== " " &&
    event.key !== "Escape" &&
    active instanceof HTMLElement &&
    active.closest('[data-slot="story-controls"]')
  )
    active.blur();
  return true;
}

/**
 * DG-164 S3 (RS-12 tool-set proposal §4.3): the story bar holds the walk and its steps only.
 * Walk through N steps is the gray plate; once walking, Play is the screen's accent while the
 * diagram is read and the gray plate while it is edited (Done holds the accent there). Restart
 * and End are bare icons. Present is the top bar's (it keeps the current `&step`), so the bar
 * draws no Present story and no Story actions menu: one entry per action.
 */
export function StoryBar({ visual = false }: { visual?: boolean }) {
  const state = useStory((s) => s);
  const editing = useDocMode() === "edit";
  const step =
    state.index === null ? undefined : state.story.steps[state.index];
  const start = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const focus = useRef(false);
  const surface = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (caption.current) caption.current.scrollTop = 0;
  }, [step]);
  useStoryRoom(surface, state.story.steps.length > 0);
  const end = () => {
    focus.current = true;
    storyActions.end();
  };
  const ended = storyEnded({
    index: state.index,
    progress: state.progress,
    playing: state.playing,
    count: state.story.steps.length,
  });
  const startLabel = `Walk through ${state.story.steps.length} ${state.story.steps.length === 1 ? "step" : "steps"}`;
  useEffect(() => {
    if (!focus.current) return;
    (step ? play : start).current?.focus();
    focus.current = false;
  }, [step]);
  useEffect(() => {
    if (visual) return;
    // Capture precedes the shell/presentation Escape handlers; overlays and fields keep keys.
    const handle = (event: KeyboardEvent) => {
      const ending = event.key === "Escape" && storyStore.get().index !== null;
      if (ending) focus.current = true;
      if (!handleStoryKey(event) && ending) focus.current = false;
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [visual]);
  if (!state.story.steps.length) return null;
  return (
    <Panel
      position="bottom-center"
      data-slot="step-player"
      data-diagram-export="exclude"
      className="pointer-events-none"
      role="region"
      aria-label={LABELS.region}
    >
      <div
        ref={surface}
        data-slot="story-bar"
        style={{ transform: "translateX(var(--story-shift, 0px))" }}
        className="group/story pointer-events-auto relative w-[var(--story-room,min(32rem,calc(100cqw-2rem)))] rounded-lg bg-surface-elevated text-foreground shadow-ring-sm"
      >
        {visual ? (
          <Button
            data-slot="story-start"
            className="h-10 w-full min-w-0 overflow-hidden px-1"
            variant="secondary"
            size="sm"
            aria-label={LABELS.technical}
            title={LABELS.technical}
            onClick={() => {
              storyActions.requestTechnical();
              lensActions.setLens("technical");
            }}
          >
            <Play aria-hidden="true" />
            <span className="truncate">Walk through</span>
          </Button>
        ) : !step ? (
          <Button
            ref={start}
            data-slot="story-start"
            aria-label={startLabel}
            title={startLabel}
            variant="secondary"
            size="sm"
            className="h-10 w-full min-w-0 overflow-hidden px-1"
            onClick={() => {
              focus.current = true;
              storyActions.go(0);
            }}
          >
            <Play aria-hidden="true" />
            <span className="truncate group-data-[compact=true]/story:hidden">
              {startLabel}
            </span>
            <span className="truncate hidden group-data-[compact=true]/story:inline">
              Walk through
            </span>
          </Button>
        ) : (
          <>
            <div
              data-slot="story-reading-panel"
              className="absolute bottom-full left-1/2 mb-[calc(0.5rem+var(--story-caption-lift,0px))] w-[var(--story-caption-room,100%)] rounded-lg bg-surface-elevated shadow-ring-sm"
              style={{
                transform:
                  "translateX(calc(-50% + var(--story-caption-shift, 0px)))",
              }}
            >
              <div className="hidden items-center justify-between gap-2 border-b border-border px-3 py-1 group-data-[compact=true]/story:flex">
                <Text
                  as="span"
                  variant="meta"
                  className="tabular-nums"
                >{`Step ${(state.index ?? 0) + 1} of ${state.story.steps.length}`}</Text>
              </div>
              <div
                ref={caption}
                data-slot="story-caption"
                role="group"
                aria-label={LABELS.caption}
                tabIndex={0}
                className="max-h-40 overflow-y-auto overscroll-contain break-words px-4 pt-3 pb-1 text-meta focus-ring-inset"
                aria-live="polite"
                aria-atomic="true"
              >
                <Text as="p" variant="body" className="mb-2 font-semibold">
                  {step.title}
                </Text>
                {ended ? (
                  <div
                    data-slot="story-end"
                    className="mb-2 flex items-center gap-2 rounded-md bg-muted px-2 py-1"
                  >
                    <Text
                      as="span"
                      variant="meta"
                      className="flex-1 font-medium"
                    >
                      End of story
                    </Text>
                  </div>
                ) : null}
                {step.context?.length ? (
                  <dl
                    data-slot="story-context"
                    className="mb-2 flex flex-col gap-1 text-muted-foreground"
                  >
                    {step.context.map(({ label, items }) => (
                      <div key={label} className="flex flex-wrap gap-x-1">
                        <dt className="font-medium">{label}:</dt>
                        <dd>{items.join(" · ")}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {step.text ? <StoryMarkdown text={step.text} /> : null}
                {step.callouts.length > 0 ? (
                  <ol className="flex list-none flex-col gap-1 ps-0">
                    {step.callouts.map((callout, index) => (
                      <li
                        key={`${callout.at}:${index}`}
                        className="flex gap-1.5"
                      >
                        <span
                          aria-hidden="true"
                          className="font-semibold text-primary"
                        >
                          {calloutLetter(index)}.
                        </span>
                        <StoryMarkdown text={callout.text} />
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
              <div
                data-slot="story-progress"
                className="flex h-8 items-center px-4"
              >
                <Slider
                  aria-label={LABELS.progress}
                  aria-valuetext={`${Math.round(state.progress * 100)} percent`}
                  min={0}
                  max={1}
                  step={0.01}
                  value={[state.progress]}
                  onValueChange={([value]) => storyActions.seek(value ?? 0)}
                  className="w-full"
                />
              </div>
            </div>
            <div
              data-slot="story-controls"
              aria-label={`Step ${(state.index ?? 0) + 1} of ${state.story.steps.length}`}
              className="flex h-10 items-center justify-between gap-1 px-2 group-data-[compact=true]/story:gap-0 group-data-[compact=true]/story:px-0 group-data-[compact=true]/story:[&_button]:size-6 group-data-[compact=true]/story:[&_button]:min-w-0"
            >
              <IconButton
                label={LABELS.previous}
                icon={<ChevronLeft />}
                variant="ghost"
                size="icon-sm"
                aria-disabled={state.index === 0}
                onClick={() => storyActions.move(-1)}
              />
              <IconButton
                ref={play}
                label={
                  ended
                    ? "Restart story"
                    : state.playing
                      ? LABELS.pause
                      : LABELS.play
                }
                icon={
                  ended ? <RotateCcw /> : state.playing ? <Pause /> : <Play />
                }
                variant={ended ? "ghost" : editing ? "secondary" : "default"}
                size="icon-sm"
                onClick={
                  ended
                    ? () => storyActions.go(0)
                    : state.playing
                      ? storyActions.pause
                      : storyActions.play
                }
              />
              <IconButton
                label={LABELS.next}
                icon={<ChevronRight />}
                variant="ghost"
                size="icon-sm"
                aria-disabled={state.index === state.story.steps.length - 1}
                onClick={() => storyActions.move(1)}
              />
              <Text
                as="span"
                variant="meta"
                className="min-w-0 flex-1 text-center tabular-nums group-data-[compact=true]/story:hidden"
              >{`Step ${(state.index ?? 0) + 1} of ${state.story.steps.length}`}</Text>
              <IconButton
                label={LABELS.end}
                icon={<X />}
                variant="ghost"
                size="icon-sm"
                onClick={end}
              />
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
