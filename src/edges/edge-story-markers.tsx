import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "@xyflow/react";
import { FlowEdgeLabel } from "../compat/flow";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { storyActions, storyStore } from "../story/story-store";
import { markerClickOutcome, stepIndexForNumber } from "../story/story-nav";
import { StoryMarkdown } from "../story/story-markdown";
import type { EdgeStoryStep } from "../story/edge-steps";
import type { DataFlowEdgeData } from "./data-flow-edge-data";

export const STORY_MARKER_CLASS =
  "flex size-6 shrink-0 items-center justify-center rounded-full border border-success bg-success text-meta font-semibold tabular-nums text-success-foreground";

/** A story-only layer below the technical label. Its open width never enters ELK's box. */
export function EdgeStoryMarkers({
  x,
  y,
  data,
  source,
  target,
  anchorSide,
  dimmed,
  lit,
}: {
  x: number;
  y: number;
  data: DataFlowEdgeData;
  source: string;
  target: string;
  anchorSide?: "left" | "right" | "top" | "bottom";
  dimmed?: boolean;
  lit?: boolean;
}) {
  const steps =
    data.walkthrough ??
    (data.step !== undefined
      ? [{ number: data.step, title: data.label || `Step ${data.step}` }]
      : []);
  return steps.map((step, index) => (
    <StoryMarker
      key={`${step.number}:${index}`}
      x={x}
      y={y + index * 30}
      step={step}
      source={source}
      target={target}
      anchorSide={anchorSide}
      direction={data.direction}
      dimmed={dimmed}
      lit={lit}
    />
  ));
}

function StoryMarker({
  x,
  y,
  step,
  source,
  target,
  anchorSide,
  direction,
  dimmed,
  lit,
}: {
  x: number;
  y: number;
  step: EdgeStoryStep;
  source: string;
  target: string;
  anchorSide?: "left" | "right" | "top" | "bottom";
  direction?: DataFlowEdgeData["direction"];
  dimmed?: boolean;
  lit?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [focused, setFocused] = useState(false);
  const zoom = useStore((state) => state.transform[2]);
  const boundary = useStore((state) => state.domNode);
  const cardRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [chipInset, setChipInset] = useState(12);
  const [chipWidth, setChipWidth] = useState(24);
  const suppressFocusOpen = useRef(false);
  const suppressHoverOpen = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardId = useId();
  const cancelClose = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const closeSoon = () => {
    cancelClose();
    if (!pinned)
      timer.current = setTimeout(() => {
        // A newly portaled card can cover the trigger before a pointer-enter fires.
        if (
          !cardRef.current?.matches(":hover") &&
          !cardRef.current?.contains(document.activeElement)
        )
          setOpen(false);
      }, 140);
  };
  const closeFromKeyboard = () => {
    cancelClose();
    suppressFocusOpen.current = true;
    suppressHoverOpen.current = true;
    setPinned(false);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (!open) return;
    // React Flow handles Escape before an edge-label button receives its bubble event.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelClose();
      suppressFocusOpen.current = true;
      suppressHoverOpen.current = true;
      setPinned(false);
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [open]);
  useEffect(() => {
    if (!open) {
      setChipWidth(24);
      return;
    }
    let frame = 0;
    let observer: MutationObserver | undefined;
    const measure = () => {
      const card = cardRef.current?.getBoundingClientRect();
      const trigger = triggerRef.current?.getBoundingClientRect();
      const title = cardRef.current?.querySelector<HTMLElement>(
        '[data-slot="edge-story-title"]',
      );
      if (!card || !trigger) return;
      const chipWidth = Math.min(
        card.width - 24,
        24 + (title?.scrollWidth ?? 0),
      );
      setChipWidth(chipWidth);
      setChipInset(
        Math.min(
          card.width - chipWidth - 12,
          Math.max(12, card.right - trigger.right),
        ),
      );
    };
    const observe = () => {
      const wrapper = cardRef.current?.parentElement;
      if (!wrapper) {
        frame = requestAnimationFrame(observe);
        return;
      }
      measure();
      // Radix updates the wrapper transform during pan, zoom and collision adjustment.
      observer = new MutationObserver(measure);
      observer.observe(wrapper, {
        attributes: true,
        attributeFilter: ["style"],
      });
    };
    frame = requestAnimationFrame(observe);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [open, zoom]);
  const endpoints =
    direction === "both"
      ? `Between ${source} and ${target}`
      : direction === "back"
        ? `From ${target} to ${source}`
        : `From ${source} to ${target}`;

  return (
    <FlowEdgeLabel
      x={x}
      y={y}
      data-slot="edge-story-marker"
      data-dimmed={dimmed || undefined}
      data-lit={lit || undefined}
      className={cn("size-6", dimmed && "opacity-40", {
        "-translate-x-1/2": anchorSide === "left",
        "translate-x-1/2": anchorSide === "right",
        "-translate-y-1/2": anchorSide === "top",
        "translate-y-1/2": anchorSide === "bottom",
      })}
      style={{ zIndex: 1001 }}
    >
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) setPinned(false);
          setOpen(next);
        }}
      >
        <PopoverAnchor asChild>
          <button
            type="button"
            ref={triggerRef}
            data-slot="edge-story-trigger"
            aria-label={`Step ${step.number}: ${step.title}`}
            aria-expanded={open}
            aria-controls={cardId}
            className={cn(
              "pointer-events-auto absolute inset-0 flex size-6 items-center justify-center rounded-full bg-success text-success-foreground shadow-xs focus-ring",
              open && "opacity-0",
            )}
            onMouseEnter={() => {
              cancelClose();
              if (suppressHoverOpen.current) return;
              setOpen(true);
            }}
            onMouseLeave={closeSoon}
            onPointerMove={() => {
              if (!suppressHoverOpen.current) return;
              suppressHoverOpen.current = false;
              setOpen(true);
            }}
            onFocus={() => {
              setFocused(true);
              cancelClose();
              if (!suppressFocusOpen.current) setOpen(true);
            }}
            onBlur={() => {
              setFocused(false);
              suppressFocusOpen.current = false;
              closeSoon();
            }}
            onClick={(event) => {
              event.stopPropagation();
              cancelClose();
              // A marker in view mode starts the story at its step (the popover still opens on hover).
              const now = storyStore.get();
              const at = stepIndexForNumber(now.story, step.number);
              if (
                markerClickOutcome(now.index, at) === "start" &&
                at !== null
              ) {
                storyActions.go(at);
                return;
              }
              setPinned(!pinned);
              setOpen(!pinned);
            }}
            onKeyDownCapture={(event) => {
              if (event.key === "Enter" || event.key === " ")
                event.stopPropagation();
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              closeFromKeyboard();
            }}
          >
            <span className="flex size-6 shrink-0 items-center justify-center text-meta font-semibold tabular-nums">
              {step.number}
            </span>
          </button>
        </PopoverAnchor>
        <PopoverContent
          id={cardId}
          ref={cardRef}
          side="bottom"
          align="end"
          alignOffset={-12}
          sideOffset={-12 * zoom}
          collisionPadding={24}
          collisionBoundary={boundary ?? undefined}
          updatePositionStrategy="always"
          data-slot="edge-story-card"
          data-diagram-export="exclude"
          className="relative w-72 max-w-[min(calc(100vw-3rem),var(--radix-popover-content-available-width))] overflow-visible p-0"
          onMouseEnter={cancelClose}
          onPointerMove={cancelClose}
          onFocusCapture={cancelClose}
          onBlurCapture={closeSoon}
          onMouseLeave={closeSoon}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            closeFromKeyboard();
          }}
        >
          {/* The portaled chip shares the card's stacking layer, so neither the canvas
              nor the card can obscure its half-height overlap. The fixed anchor does
              not change width on hover or disturb the diagram's layout. */}
          <button
            type="button"
            data-slot="edge-story-chip"
            aria-label={`Keep step ${step.number} details open`}
            aria-pressed={pinned}
            style={{
              right: chipInset,
              width: chipWidth,
              maxWidth: `calc(100% - ${chipInset + 12}px)`,
            }}
            onMouseEnter={cancelClose}
            className={cn(
              "absolute right-3 top-0 z-10 flex h-6 max-w-[calc(100%-1.5rem)] -translate-y-1/2 items-center overflow-hidden rounded-full bg-success text-success-foreground shadow-sm focus-ring",
              focused &&
                "ring-2 ring-ring ring-offset-2 ring-offset-background",
            )}
            onClick={(event) => {
              event.stopPropagation();
              cancelClose();
              setPinned(!pinned);
              setOpen(!pinned);
            }}
          >
            <span className="flex size-6 shrink-0 items-center justify-center text-meta font-semibold tabular-nums">
              {step.number}
            </span>
            <span
              data-slot="edge-story-title"
              className="min-w-0 truncate px-2 text-meta font-medium"
            >
              {step.title}
            </span>
          </button>
          <div
            data-slot="edge-story-body"
            className="flex max-h-[min(22rem,var(--radix-popover-content-available-height))] flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4 pt-6"
          >
            <Text variant="eyebrow" tone="muted">
              Step {step.number}
            </Text>
            <Text variant="body" className="font-semibold break-words">
              {step.title}
            </Text>
            {step.text ? <StoryMarkdown text={step.text} /> : null}
            {step.callouts?.map((callout) => (
              <div
                key={`${callout.at}:${callout.text}`}
                className="flex flex-col gap-0.5"
              >
                <Text variant="eyebrow" tone="muted">
                  {callout.at}
                </Text>
                <StoryMarkdown text={callout.text} />
              </div>
            ))}
            <Text variant="meta" tone="muted" className="break-words">
              {endpoints}
            </Text>
          </div>
        </PopoverContent>
      </Popover>
    </FlowEdgeLabel>
  );
}
