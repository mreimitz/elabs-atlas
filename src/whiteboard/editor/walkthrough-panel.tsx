/**
 * DG-539: the right panel's Walkthrough tab while a board is edited, and the chosen step's outline
 * on the canvas. What it does is `WalkthroughSession`'s; this file only draws it.
 *
 * - Above the list "Add step" (the selection) and "Draw area" (the canvas picks one). The list
 *   holds a card per step: Enter or a click chooses it, the arrows move between cards, a drag or
 *   Alt+Up and Alt+Down moves the step, Delete removes it.
 * - Below the list the chosen step's words. They are written when the person leaves them, so a
 *   typed caption is never lost; "Save step" writes them at once.
 */
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Crosshair, Trash2, TriangleAlert } from "lucide-react";
import {
  Button,
  IconButton,
  Input,
  Textarea,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import type { WhiteboardBoard } from "../../spec/whiteboard-source.mjs";
import {
  STEP_CAPTION_MAX,
  STEP_TITLE_MAX,
  stepCamera,
  type WhiteboardStep,
} from "../../spec/whiteboard-steps.mjs";
import { WithTooltip } from "../../shell/with-tooltip";
import {
  WALKTHROUGH_LABELS as labels,
  stepKindName,
  stepName,
  stepWas,
} from "../walkthrough";
import type { EditorController } from "./editor-controller";
import { onScreen, place } from "./on-screen";
import { PartUsedIn } from "./part-uses-view";
import type { WalkthroughSession } from "./walkthrough-session";

/** How far a press moves before it drags the card. */
const DRAG = 4;

export function WalkthroughPanel({
  controller,
  board,
  focusCanvas,
  showCanvas,
  onPreview,
}: {
  controller: EditorController;
  board: WhiteboardBoard;
  focusCanvas: () => void;
  /** The canvas is asked for: where the panel covers it, the panel gets out of the way. */
  showCanvas: () => void;
  onPreview: () => void;
}) {
  const { store, walk } = controller;
  const root = useRef<HTMLDivElement | null>(null);
  const { selected, picking } = useSyncExternalStore(
    walk.state.subscribe,
    walk.state.get,
  );
  const canAdd = useSyncExternalStore(
    store.subscribeOverlay,
    () => walk.canAdd,
  );
  // Add step opens the new step's title. On a board without steps its form is not drawn yet when
  // the button is pressed, so the focus waits for the render that chooses the new step.
  // The step chosen when Add step was pressed; `undefined` while nothing waits.
  const titleWanted = useRef<string | null | undefined>(undefined);
  const { steps } = board;
  useLayoutEffect(() => {
    const before = titleWanted.current;
    if (
      before === undefined ||
      selected === before ||
      !steps.some(({ id }) => id === selected)
    )
      return;
    titleWanted.current = undefined;
    root.current?.querySelector<HTMLElement>("[data-step-title]")?.focus();
  }, [selected, steps]);
  const at = steps.findIndex(({ id }) => id === selected);
  const step = steps[at];
  const pickOnCanvas = () => {
    showCanvas();
    focusCanvas();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Escape ends the picking first; the next one leaves the panel.
    if (event.key !== "Escape" || !walk.endPicking()) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const drawing = picking?.step === null;
  return (
    <TooltipProvider>
      <div
        ref={root}
        data-slot="whiteboard-walkthrough"
        className="flex h-full min-h-0 flex-col"
        onKeyDown={onKeyDown}
      >
        <div className="flex shrink-0 gap-2 px-3 pb-3">
          <WithTooltip label={canAdd ? labels.add : labels.addHint}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-slot="whiteboard-step-add"
              // The tooltip says why nothing is added; the button's name stays its words.
              aria-label={labels.add}
              aria-disabled={!canAdd || undefined}
              className="aria-disabled:opacity-50 pointer-coarse:h-11"
              onClick={() => {
                // The new step's form is drawn after this press: the title is focused then.
                titleWanted.current = selected;
                if (!walk.add()) titleWanted.current = undefined;
              }}
            >
              {labels.add}
            </Button>
          </WithTooltip>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-slot="whiteboard-step-draw"
            aria-pressed={drawing}
            className="pointer-coarse:h-11"
            onClick={() => {
              if (drawing) return void walk.endPicking();
              walk.pick(null);
              pickOnCanvas();
            }}
          >
            {labels.draw}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {steps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{labels.empty}</p>
          ) : (
            <StepList
              walk={walk}
              board={board}
              steps={steps}
              selected={step?.id ?? null}
              onEmpty={() =>
                root.current?.querySelector<HTMLElement>("button")?.focus()
              }
            />
          )}
        </div>
        {step ? (
          <StepForm
            // Another step starts with its own field state.
            key={step.id}
            walk={walk}
            step={step}
            at={at}
            of={steps.length}
            pickOnCanvas={pickOnCanvas}
          />
        ) : null}
        {steps.length > 0 ? (
          <div className="shrink-0 px-3 pb-4">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-slot="whiteboard-walkthrough-preview"
              className="w-full pointer-coarse:h-11"
              onClick={() => {
                walk.keep();
                onPreview();
              }}
            >
              {labels.preview}
            </Button>
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

interface Drag {
  readonly id: string;
  /** The gap the card would go into: 0 before the first, `steps.length` after the last. */
  readonly gap: number;
  /** Where the insertion line is, in the list. */
  readonly y: number;
}

function StepList({
  walk,
  board,
  steps,
  selected,
  onEmpty,
}: {
  walk: WalkthroughSession;
  board: WhiteboardBoard;
  steps: readonly WhiteboardStep[];
  selected: string | null;
  /** The last step was removed while the list held the focus. */
  onEmpty: () => void;
}) {
  const list = useRef<HTMLOListElement | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const press = useRef<{ id: string; y: number; moved: boolean } | null>(null);
  /** The card that holds the focus once the list is drawn again. */
  const refocus = useRef<string | null>(null);
  const cards = useCallback(
    () =>
      Array.from(
        list.current?.querySelectorAll<HTMLElement>("[data-step-card]") ?? [],
      ),
    [],
  );
  const focusCard = useCallback(
    (id: string | undefined) =>
      cards()
        .find((card) => card.dataset.stepCard === id)
        ?.focus(),
    [cards],
  );
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    focusCard(refocus.current);
    refocus.current = null;
  }, [steps, focusCard]);
  // One card is in the tab order: the one last focused, else the chosen one.
  const tabStop =
    [focused, selected].find((id) => steps.some((step) => step.id === id)) ??
    steps[0]!.id;

  const onKeyDown = (event: KeyboardEvent, step: WhiteboardStep) => {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    if (ctrlKey || metaKey || shiftKey) return;
    const index = steps.indexOf(step);
    if (key === "ArrowUp" || key === "ArrowDown") {
      const by = key === "ArrowUp" ? -1 : 1;
      if (!altKey) focusCard(steps[index + by]?.id);
      else {
        refocus.current = step.id;
        if (!walk.moveBy(step.id, by)) refocus.current = null;
      }
    } else if (altKey) return;
    else if (key === "Home") focusCard(steps[0]!.id);
    else if (key === "End") focusCard(steps.at(-1)!.id);
    else if (key === "Delete" || key === "Backspace") {
      const next = steps[index + 1] ?? steps[index - 1];
      refocus.current = next?.id ?? null;
      walk.remove(step.id);
      if (!next) onEmpty();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const gapAt = (clientY: number): { gap: number; y: number } => {
    const top = list.current!.getBoundingClientRect().top;
    const boxes = cards().map((card) => card.getBoundingClientRect());
    const gap = boxes.filter((r) => r.top + r.height / 2 < clientY).length;
    const before = boxes[gap - 1]?.bottom;
    const after = boxes[gap]?.top;
    const y =
      before === undefined
        ? after! - 3
        : after === undefined
          ? before + 3
          : (before + after) / 2;
    return { gap, y: y - top };
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const now = press.current;
    if (!now || (!now.moved && Math.abs(event.clientY - now.y) < DRAG)) return;
    if (!now.moved) {
      now.moved = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setDrag({ id: now.id, ...gapAt(event.clientY) });
  };
  const endDrag = (drop: boolean) => {
    if (drop && drag) {
      const from = steps.findIndex(({ id }) => id === drag.id);
      walk.moveTo(drag.id, drag.gap > from ? drag.gap - 1 : drag.gap);
    }
    setDrag(null);
  };
  return (
    // `role="list"`: a list without markers keeps its role in every browser.
    <ol
      ref={list}
      role="list"
      aria-label={labels.list}
      data-slot="whiteboard-steps"
      className="relative flex flex-col gap-1.5"
    >
      {steps.map((step, index) => {
        const name = stepName(board, step);
        const kind = stepKindName(board, step);
        return (
          <li key={step.id}>
            <button
              type="button"
              data-slot="whiteboard-step-card"
              data-step-card={step.id}
              aria-current={step.id === selected ? "step" : undefined}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"
              tabIndex={step.id === tabStop ? 0 : -1}
              onFocus={() => setFocused(step.id)}
              onKeyDown={(event) => {
                if (drag && event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  press.current = null;
                  setDrag(null);
                } else onKeyDown(event, step);
              }}
              onPointerDown={(event) => {
                // A finger scrolls the list.
                if (event.button !== 0 || event.pointerType === "touch") return;
                press.current = {
                  id: step.id,
                  y: event.clientY,
                  moved: false,
                };
              }}
              onPointerMove={onPointerMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => {
                press.current = null;
                endDrag(false);
              }}
              onClick={(event) => {
                const dragged = press.current?.moved;
                press.current = null;
                // Safari does not focus a clicked button.
                event.currentTarget.focus({ preventScroll: true });
                // The click that ends a drag chooses nothing.
                if (!dragged) walk.select(step.id);
              }}
              className={cn(
                "flex min-h-11 w-full min-w-0 items-baseline gap-2 rounded-md border px-2 py-1.5 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-(--wb-selection) focus-visible:ring-offset-1",
                step.id === selected
                  ? "border-(--wb-selection)"
                  : "border-transparent hover:bg-(--reader-panel-selection)",
                drag?.id === step.id && "opacity-50",
              )}
            >
              <span className="min-w-4 shrink-0 text-muted-foreground tabular-nums">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{name}</span>
                {kind === name ? null : (
                  <span className="block truncate text-xs text-muted-foreground">
                    {kind}
                  </span>
                )}
              </span>
              {stepWas(step) ? (
                <TriangleAlert
                  role="img"
                  aria-label={labels.removed}
                  className="size-4 shrink-0 self-center text-warning-text"
                />
              ) : null}
            </button>
          </li>
        );
      })}
      {drag ? (
        <li
          aria-hidden="true"
          data-slot="whiteboard-step-insertion"
          className="pointer-events-none absolute inset-x-0 h-0.5 -translate-y-1/2 bg-(--wb-selection)"
          style={{ top: drag.y }}
        />
      ) : null}
    </ol>
  );
}

function StepForm({
  walk,
  step,
  at,
  of,
  pickOnCanvas,
}: {
  walk: WalkthroughSession;
  step: WhiteboardStep;
  at: number;
  of: number;
  pickOnCanvas: () => void;
}) {
  const words = useSyncExternalStore(walk.words.subscribe, walk.words.get);
  const count = useId();
  const title = words?.title ?? step.title;
  const caption = words?.caption ?? step.caption;
  const gone = stepWas(step) !== null;
  const retarget = () => {
    if (!walk.retarget(step.id)) pickOnCanvas();
  };
  return (
    <form
      data-slot="whiteboard-step-form"
      aria-label={labels.position(at + 1, of)}
      className="shrink-0 border-t px-3 pt-3 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        walk.keep();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) walk.keep();
      }}
    >
      <div className="mb-2 flex min-h-8 items-center gap-1">
        <h3 className="flex-1 text-sm font-semibold">
          {labels.position(at + 1, of)}
        </h3>
        {gone ? null : (
          <>
            <IconButton
              type="button"
              variant="ghost"
              size="icon-sm"
              label={labels.retarget}
              icon={<Crosshair aria-hidden="true" />}
              data-slot="whiteboard-step-retarget"
              className="pointer-coarse:size-11"
              onClick={retarget}
            />
            <IconButton
              type="button"
              variant="ghost"
              size="icon-sm"
              label={labels.remove}
              icon={<Trash2 aria-hidden="true" />}
              data-slot="whiteboard-step-remove"
              className="pointer-coarse:size-11"
              onClick={() => walk.remove(step.id)}
            />
          </>
        )}
      </div>
      {gone ? (
        <div data-slot="whiteboard-step-removed" className="mb-3 text-sm">
          <p className="flex gap-2">
            <TriangleAlert
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-warning-text"
            />
            {labels.removed}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-slot="whiteboard-step-retarget"
              className="pointer-coarse:h-11"
              onClick={retarget}
            >
              {labels.retarget}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-slot="whiteboard-step-remove"
              className="pointer-coarse:h-11"
              onClick={() => walk.remove(step.id)}
            >
              {labels.remove}
            </Button>
          </div>
        </div>
      ) : null}
      <label className="block text-xs font-medium">
        {labels.title}
        <Input
          data-step-title=""
          value={title}
          maxLength={STEP_TITLE_MAX}
          className="mt-1 h-8 pointer-coarse:h-11"
          onChange={(event) => walk.type({ title: event.target.value })}
        />
      </label>
      <label className="mt-3 block text-xs font-medium">
        {labels.caption}
        <Textarea
          data-step-caption=""
          rows={3}
          value={caption}
          maxLength={STEP_CAPTION_MAX}
          aria-describedby={count}
          className="mt-1 max-h-40 resize-none"
          onChange={(event) => walk.type({ caption: event.target.value })}
        />
      </label>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span id={count} className="text-xs text-muted-foreground tabular-nums">
          {labels.count(caption.length, STEP_CAPTION_MAX)}
        </span>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          data-slot="whiteboard-step-save"
          // Never `disabled`: the focus would be lost with the save.
          aria-disabled={words === null || undefined}
          className="aria-disabled:opacity-50 pointer-coarse:h-11"
        >
          {labels.save}
        </Button>
      </div>
      <PartUsedIn part={`step:${step.id}`} />
    </form>
  );
}

/** What the chosen step shows, on the canvas while the Walkthrough tab is open. */
export function StepOutline({ controller }: { controller: EditorController }) {
  const { store, walk } = controller;
  const { open, selected } = useSyncExternalStore(
    walk.state.subscribe,
    walk.state.get,
  );
  return open && selected ? (
    <StepOutlineBox store={store} id={selected} />
  ) : null;
}

function StepOutlineBox({
  store,
  id,
}: {
  store: EditorController["store"];
  id: string;
}) {
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoard);
  const camera = useSyncExternalStore(store.subscribeCamera, store.getCamera);
  const at = board?.steps.findIndex((step) => step.id === id) ?? -1;
  const step = board?.steps[at];
  const box = useMemo(
    () => (board && step ? stepCamera(board, step) : null),
    [board, step],
  );
  if (!box) return null;
  return (
    <div
      data-slot="whiteboard-step-outline"
      data-step={id}
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 border-2 border-(--wb-selection)"
      style={place(onScreen(box, camera, 2))}
    >
      <span className="absolute top-0 left-0 flex h-5 min-w-5 items-center justify-center bg-(--wb-selection) px-1 text-xs font-semibold text-background tabular-nums">
        {at + 1}
      </span>
    </div>
  );
}
