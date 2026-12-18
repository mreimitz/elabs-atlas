/**
 * DG-539: the bar under a board that is played: where the walkthrough stands, the step's title and
 * caption, Previous and Next. The board reader shows it on every board with steps, the editor's
 * preview too. A Story scene has the Story's own bar instead.
 *
 * It keeps one height through a whole walkthrough, so a step change never resizes the board above
 * it; only "More" does.
 */
import { Button, TooltipProvider, cn } from "@elabs-ai/components-ui";
import { X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { WithTooltip } from "../shell/with-tooltip";
import { stepName, WALKTHROUGH_LABELS as labels } from "./walkthrough";
import {
  walkKey,
  type WalkMove,
  type WalkthroughPlayer,
} from "./walkthrough-player";

export interface WalkthroughControlsProps {
  readonly board: WhiteboardBoard;
  readonly player: WalkthroughPlayer;
  /** The board's canvas: keys pressed on it, or with nothing focused, play the walkthrough. */
  readonly canvas: RefObject<HTMLElement | null>;
  /** The editor's preview: Escape and the close button end it, and Done keeps the accent. */
  readonly onEnd?: () => void;
  /** A Story scene: the step's words only; the Story's own bar and keys move through the steps. */
  readonly words?: boolean;
}

/** Plays with the keyboard while the board, the bar or nothing at all has focus. */
function useWalkKeys(
  { player, canvas, onEnd, words }: WalkthroughControlsProps,
  bar: RefObject<HTMLElement | null>,
) {
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    if (words) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const { target } = event;
      if (
        target instanceof Element &&
        target !== document.body &&
        !canvas.current?.contains(target) &&
        !bar.current?.contains(target)
      )
        return;
      // A focused button keeps Space, which presses it.
      if (
        event.key === " " &&
        target instanceof Element &&
        target.closest("button, a, input, textarea")
      )
        return;
      const move = walkKey(event.key, player.state.get());
      if (move) player.move(move);
      else if (event.key === "Escape" && end.current) end.current();
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [player, canvas, bar, words]);
}

export function WalkthroughControls(props: WalkthroughControlsProps) {
  const { board, player, canvas, onEnd, words } = props;
  const bar = useRef<HTMLDivElement | null>(null);
  useWalkKeys(props, bar);
  const { step: id, exploring } = useSyncExternalStore(
    player.state.subscribe,
    player.state.get,
    player.state.get,
  );
  const { steps } = board;
  const at = steps.findIndex((step) => step.id === id);
  const step = steps[at];
  const position = step
    ? labels.position(at + 1, steps.length)
    : labels.steps(steps.length);
  const button = (move: WalkMove, off: boolean, accent: boolean) => {
    const name = move === "next" ? labels.next : labels.previous;
    return (
      <WithTooltip
        label={name}
        shortcut={move === "next" ? "→" : "←"}
        side="top"
      >
        <Button
          type="button"
          variant={accent ? "default" : "secondary"}
          data-slot={`whiteboard-walk-${move}`}
          // Not `disabled`: focus on the last step stays on the button.
          aria-disabled={off || undefined}
          className="h-11 flex-1 aria-disabled:opacity-50 @2xl:h-9 @2xl:flex-none pointer-coarse:h-11"
          onClick={() => {
            if (!off) player.move(move);
          }}
        >
          {name}
        </Button>
      </WithTooltip>
    );
  };
  return (
    <div className="@container shrink-0">
      <TooltipProvider>
        <div
          ref={bar}
          role="group"
          aria-label={labels.tab}
          data-slot="whiteboard-walk"
          data-step={step?.id}
          data-exploring={exploring || undefined}
          className="flex flex-col gap-3 border-t border-border bg-background px-4 py-3 text-foreground @2xl:flex-row @2xl:items-center @2xl:gap-6"
        >
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-col justify-center",
              steps.some(({ caption }) => caption) ? "min-h-24" : "min-h-14",
            )}
          >
            <div className="flex min-h-8 items-center gap-2">
              <span
                data-slot="whiteboard-walk-position"
                className="text-xs tabular-nums text-muted-foreground"
              >
                {position}
              </span>
              {exploring ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-slot="whiteboard-walk-back"
                  className="pointer-coarse:h-11"
                  onClick={() => {
                    player.back();
                    // This button goes away.
                    canvas.current?.focus({ preventScroll: true });
                  }}
                >
                  {labels.backToStep}
                </Button>
              ) : null}
            </div>
            {step ? (
              <StepWords
                key={step.id}
                title={stepName(board, step)}
                caption={step.caption}
                dimmed={exploring}
              />
            ) : null}
          </div>
          {words ? null : (
            <div className="flex shrink-0 items-center gap-2">
              {button("previous", at < 0, false)}
              {button("next", at >= steps.length - 1, !onEnd)}
              {onEnd ? (
                <WithTooltip
                  label={labels.endPreview}
                  shortcut="Esc"
                  side="top"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    data-slot="whiteboard-walk-end"
                    className="pointer-coarse:size-11"
                    onClick={onEnd}
                  >
                    <X />
                  </Button>
                </WithTooltip>
              ) : null}
            </div>
          )}
          <span role="status" className="sr-only">
            {step
              ? `${position}: ${stepName(board, step)}. ${step.caption}`
              : ""}
          </span>
        </div>
      </TooltipProvider>
    </div>
  );
}

/** A step's title and its caption, cut to two lines until "More" is chosen. */
function StepWords({
  title,
  caption,
  dimmed,
}: {
  title: string;
  caption: string;
  dimmed: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const text = useRef<HTMLParagraphElement | null>(null);
  useLayoutEffect(() => {
    const element = text.current;
    if (!element || open) return;
    const look = () => setCut(element.scrollHeight > element.clientHeight + 1);
    look();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(look);
    observer.observe(element);
    return () => observer.disconnect();
  }, [caption, open]);
  return (
    <div className={cn(dimmed && "text-muted-foreground")}>
      <p
        data-slot="whiteboard-walk-title"
        className="truncate text-sm font-medium"
      >
        {title}
      </p>
      {caption ? (
        <div className="flex items-end gap-2">
          <p
            ref={text}
            data-slot="whiteboard-walk-caption"
            className={cn(
              "min-w-0 max-w-prose text-sm whitespace-pre-line",
              open ? "max-h-48 overflow-y-auto" : "line-clamp-2",
            )}
          >
            {caption}
          </p>
          {cut || open ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="whiteboard-walk-more"
              aria-expanded={open}
              className="shrink-0 pointer-coarse:h-11"
              onClick={() => setOpen(!open)}
            >
              {open ? labels.less : labels.more}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
