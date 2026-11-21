/**
 * DG-367 milestone 5: the one transition picker, used in the Design area, the story's settings,
 * the scene inspector and the connection panel. A group of thumbnails, one per transition the
 * story's design lists (a name outside the list is L-007, so none is offered), and "Use the
 * default" where the level can inherit. The inherited default carries a star, and the line below
 * says where it comes from. Hovering or focusing a thumbnail plays that transition on two small
 * panes; under reduced motion nothing plays. A level that cannot be edited shows its choice only.
 *
 * Keyboard: the group is one tab stop; the arrow keys move focus between thumbnails (and play
 * their preview), Enter or Space chooses. Moving by arrow writes nothing, so a change is always a
 * decision.
 */
import { cn } from "@elabs-ai/components-ui";
import { Star } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "../motion";
import type { NamedTransition } from "../story-player/stage/transition-resolve";
import {
  isNamedTransition,
  previewFrames,
  TRANSITION_NAMES,
  type Inherited,
} from "./transition-model";

export const TRANSITION_PICKER_LABELS = {
  useDefault: "Use the default",
  default: "Default",
  starred: "default",
  outside: (name: string) =>
    `${name} is not in this design's list. Choose one of these or use the default.`,
  inherits: (name: string, source: string) =>
    `Plays ${TRANSITION_NAMES[name as NamedTransition] ?? name} (${source}).`,
  reduced: "Reduced motion is on: no preview plays.",
} as const;

const PREVIEW_MS = 520;

/** Two panes: the scene left (1) and the scene entered (2). Plays once each time `run` changes. */
function Thumb({ name, run }: { name: NamedTransition; run: number }) {
  const leave = useRef<HTMLSpanElement>(null);
  const enter = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!run || prefersReducedMotion()) return;
    const frames = previewFrames(name);
    const options = {
      duration: PREVIEW_MS,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    };
    const animations: Animation[] = [];
    // The panes sit still when the animation ends: the entered one shown, the left one gone.
    if (frames.leave.length && leave.current?.animate)
      animations.push(
        leave.current.animate(frames.leave as Keyframe[], {
          ...options,
          fill: "backwards",
        }),
      );
    if (frames.enter.length && enter.current?.animate)
      animations.push(
        enter.current.animate(frames.enter as Keyframe[], {
          ...options,
          fill: "backwards",
        }),
      );
    return () => animations.forEach((animation) => animation.cancel());
  }, [name, run]);
  return (
    <span
      aria-hidden="true"
      data-transition-thumb={name}
      className="relative block aspect-video w-full overflow-hidden rounded-sm border border-border bg-muted"
    >
      <span
        ref={leave}
        data-pane="leave"
        className="absolute inset-0 grid place-items-center bg-muted font-mono text-meta text-muted-foreground opacity-0"
      >
        1
      </span>
      <span
        ref={enter}
        data-pane="enter"
        className="absolute inset-0 grid place-items-center bg-primary/15 font-mono text-meta text-foreground"
      >
        2
      </span>
    </span>
  );
}

interface Choice {
  /** The transition, or null for "Use the default". */
  readonly value: NamedTransition | null;
  readonly label: string;
}

export interface TransitionPickerProps {
  /** The visible and accessible name of the group ("Slide transition"). */
  readonly label: string;
  /** The transition this level sets; null when it sets none and inherits. */
  readonly value: string | null;
  /** The design's names (`offeredTransitions`). */
  readonly offered: readonly NamedTransition[];
  /** What the level plays when it sets nothing. */
  readonly inherited: Inherited;
  /** False: the choice is shown, not changed. */
  readonly editable: boolean;
  /** Null removes the level's own transition (`transition: null`). */
  onChange(next: NamedTransition | null): void;
  /** False where a level cannot inherit (the design's own stage). */
  readonly canInherit?: boolean;
  /** An extra line under the group. */
  readonly hint?: ReactNode;
  readonly className?: string;
}

export function TransitionPicker({
  label,
  value,
  offered,
  inherited,
  editable,
  onChange,
  canInherit = true,
  hint,
  className,
}: TransitionPickerProps) {
  const L = TRANSITION_PICKER_LABELS;
  const noteId = useId();
  const own = isNamedTransition(value) ? value : null;
  const outside = value !== null && !offered.includes(value as NamedTransition);
  const choices: Choice[] = [
    ...(canInherit ? [{ value: null, label: L.default } as Choice] : []),
    ...offered.map((name) => ({ value: name, label: TRANSITION_NAMES[name] })),
  ];
  const selected = choices.findIndex((choice) =>
    canInherit ? choice.value === (outside ? null : own) : choice.value === own,
  );
  const [focus, setFocus] = useState(Math.max(0, selected));
  const [runs, setRuns] = useState<Record<string, number>>({});
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const play = (index: number) => {
    const key = String(choices[index]?.value ?? "default");
    setRuns((all) => ({ ...all, [key]: (all[key] ?? 0) + 1 }));
  };
  const move = (index: number) => {
    const next = (index + choices.length) % choices.length;
    setFocus(next);
    refs.current[next]?.focus();
  };
  const keys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (forward || backward) {
      event.preventDefault();
      move(index + (forward ? 1 : -1));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      move(event.key === "Home" ? 0 : choices.length - 1);
    }
  };
  const playing = (choice: Choice): NamedTransition =>
    choice.value ?? inherited.name;
  const shown = outside ? null : own;
  const effective = shown ?? inherited.name;
  if (!editable)
    // Read only: the choice named, no control to change it (as the other settings do).
    return (
      <div
        data-transition-picker=""
        className={cn("flex min-w-0 flex-col gap-1.5", className)}
      >
        <span className="text-meta font-medium text-foreground">{label}</span>
        <p
          data-transition-value={effective}
          className="text-body text-foreground"
        >
          {TRANSITION_NAMES[effective]}
          {shown === null ? ` (${inherited.source})` : ""}
        </p>
      </div>
    );
  return (
    <div
      data-transition-picker=""
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
    >
      <span className="text-meta font-medium text-foreground">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        aria-describedby={noteId}
        aria-disabled={editable ? undefined : true}
        className="grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-2"
      >
        {choices.map((choice, index) => {
          const checked = index === selected;
          const key = String(choice.value ?? "default");
          const starred =
            canInherit &&
            choice.value !== null &&
            choice.value === inherited.name;
          return (
            <button
              key={key}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={
                choice.value === null
                  ? `${L.useDefault}: ${TRANSITION_NAMES[inherited.name]}`
                  : starred
                    ? `${choice.label}, ${L.starred}`
                    : choice.label
              }
              data-transition-choice={choice.value ?? "default"}
              tabIndex={index === focus ? 0 : -1}
              onClick={() => {
                setFocus(index);
                if (!checked) onChange(choice.value);
              }}
              onKeyDown={(event) => keys(event, index)}
              onMouseEnter={() => play(index)}
              onFocus={() => {
                setFocus(index);
                play(index);
              }}
              className={cn(
                "flex min-w-0 flex-col gap-1 rounded-md border bg-card p-1.5 text-left text-caption focus-ring",
                checked
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:bg-muted",
              )}
            >
              <Thumb name={playing(choice)} run={runs[key] ?? 0} />
              <span className="flex min-w-0 items-center gap-1">
                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                {starred ? (
                  <Star
                    aria-hidden="true"
                    className="size-3 shrink-0 fill-current text-muted-foreground"
                  />
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
      <p id={noteId} className="text-meta text-muted-foreground">
        {outside
          ? L.outside(String(value))
          : canInherit && shown === null
            ? L.inherits(effective, inherited.source)
            : null}
      </p>
      {hint ? <p className="text-meta text-muted-foreground">{hint}</p> : null}
      {prefersReducedMotion() ? (
        <p className="text-meta text-muted-foreground">{L.reduced}</p>
      ) : null}
    </div>
  );
}
