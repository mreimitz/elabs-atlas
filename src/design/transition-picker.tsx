/**
 * DG-367 milestone 5: the one transition picker, used in the Design area, the story's settings,
 * the scene inspector and the connection panel. A group of thumbnails, one per transition the
 * story's design lists (a name outside the list is L-007, so none is offered), and "Use the
 * default" where the level can inherit. The inherited default carries a star, and the line below
 * says where it comes from. Hovering or focusing a thumbnail plays that transition on two small
 * panes; under reduced motion nothing plays. A level that cannot be edited shows its choice only.
 *
 * `compact` (the scene inspector and the connection panel, which share a narrow column): one row
 * names the current choice with a small thumbnail, and opens a popover holding the same group as
 * a list. The row plays the current choice on hover or focus; choosing closes the popover and
 * returns focus to the row; Escape closes it without writing. A stored name outside the list
 * stays flagged under the row.
 *
 * Keyboard: the group is one tab stop; the arrow keys move focus between thumbnails (and play
 * their preview), Enter or Space chooses. Moving by arrow writes nothing, so a change is always a
 * decision.
 */
import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { ChevronDown, Star } from "lucide-react";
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
  /** The compact row's text when the level sets nothing ("Default: Gentle fade"). */
  defaultOf: (name: NamedTransition) => `Default: ${TRANSITION_NAMES[name]}`,
  /** The compact row's accessible name ("Transition into this scene: Slide. Change"). */
  change: (label: string, summary: string) => `${label}: ${summary}. Change`,
} as const;

const PREVIEW_MS = 520;

/**
 * The left pane is hidden at rest (the entered scene shows); while a preview plays it must be
 * visible, so a leave keyframe that sets no opacity (Slide moves only) gets a full one.
 */
const shownWhileLeaving = (frames: readonly Keyframe[]): Keyframe[] =>
  frames.map((frame) =>
    "opacity" in frame ? frame : { opacity: 1, ...frame },
  );

/** Two panes: the scene left (1) and the scene entered (2). Plays once each time `run` changes. */
function Thumb({
  name,
  run,
  small = false,
}: {
  name: NamedTransition;
  run: number;
  small?: boolean;
}) {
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
        leave.current.animate(shownWhileLeaving(frames.leave as Keyframe[]), {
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
      className={cn(
        "relative block aspect-video overflow-hidden rounded-sm border border-border bg-muted",
        small ? "w-10 shrink-0" : "w-full",
      )}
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
  /** One row that opens the group in a popover, for a narrow inspector column. */
  readonly compact?: boolean;
  readonly className?: string;
}

interface GroupProps {
  readonly label: string;
  readonly choices: readonly Choice[];
  readonly selected: number;
  readonly inherited: Inherited;
  readonly canInherit: boolean;
  readonly list: boolean;
  readonly noteId: string;
  onChoose(choice: Choice, checked: boolean): void;
}

/** The radio group of thumbnails: a grid, or (`list`) one row per choice. */
function ChoiceGroup({
  label,
  choices,
  selected,
  inherited,
  canInherit,
  list,
  noteId,
  onChoose,
}: GroupProps) {
  const L = TRANSITION_PICKER_LABELS;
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
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={noteId}
      className={
        list
          ? "flex flex-col gap-1"
          : "grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-2"
      }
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
              onChoose(choice, checked);
            }}
            onKeyDown={(event) => keys(event, index)}
            onMouseEnter={() => play(index)}
            onFocus={() => {
              setFocus(index);
              play(index);
            }}
            className={cn(
              "flex min-w-0 gap-1 rounded-md border bg-card text-left text-caption focus-ring",
              list ? "items-center gap-2 px-1.5 py-1" : "flex-col p-1.5",
              checked
                ? "border-primary ring-1 ring-primary"
                : "border-border hover:bg-muted",
            )}
          >
            <Thumb name={playing(choice)} run={runs[key] ?? 0} small={list} />
            <span className="flex min-w-0 flex-1 items-center gap-1">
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
  );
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
  compact = false,
  className,
}: TransitionPickerProps) {
  const L = TRANSITION_PICKER_LABELS;
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [rowRun, setRowRun] = useState(0);
  const own = isNamedTransition(value) ? value : null;
  const outside = value !== null && !offered.includes(value as NamedTransition);
  const choices: Choice[] = [
    ...(canInherit ? [{ value: null, label: L.default } as Choice] : []),
    ...offered.map((name) => ({ value: name, label: TRANSITION_NAMES[name] })),
  ];
  const selected = choices.findIndex((choice) =>
    canInherit ? choice.value === (outside ? null : own) : choice.value === own,
  );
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
  const outsideNote = outside ? L.outside(String(value)) : null;
  const notes = (
    <>
      <p id={noteId} className="text-meta text-muted-foreground">
        {outsideNote ??
          (canInherit && shown === null
            ? L.inherits(effective, inherited.source)
            : null)}
      </p>
      {hint ? <p className="text-meta text-muted-foreground">{hint}</p> : null}
      {prefersReducedMotion() ? (
        <p className="text-meta text-muted-foreground">{L.reduced}</p>
      ) : null}
    </>
  );
  const choose = (choice: Choice, checked: boolean) => {
    if (!checked) onChange(choice.value);
    setOpen(false);
  };
  if (compact) {
    const summary =
      shown === null && canInherit
        ? L.defaultOf(inherited.name)
        : TRANSITION_NAMES[effective];
    return (
      <div
        data-transition-picker=""
        data-variant="compact"
        className={cn("flex min-w-0 flex-col gap-1.5", className)}
      >
        <span className="text-meta font-medium text-foreground">{label}</span>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-transition-trigger={shown ?? "default"}
              aria-label={L.change(label, summary)}
              onMouseEnter={() => setRowRun((run) => run + 1)}
              onFocus={() => setRowRun((run) => run + 1)}
              className="w-full min-w-0 justify-start gap-2 text-caption"
            >
              <Thumb name={effective} run={rowRun} small />
              <span className="min-w-0 flex-1 truncate text-left">
                {summary}
              </span>
              <ChevronDown
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            data-slot="transition-picker-choices"
            className="flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-2"
          >
            <ChoiceGroup
              label={label}
              choices={choices}
              selected={selected}
              inherited={inherited}
              canInherit={canInherit}
              list
              noteId={noteId}
              onChoose={choose}
            />
            {notes}
          </PopoverContent>
        </Popover>
        {outsideNote && !open ? (
          <p className="text-meta text-muted-foreground">{outsideNote}</p>
        ) : null}
      </div>
    );
  }
  return (
    <div
      data-transition-picker=""
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
    >
      <span className="text-meta font-medium text-foreground">{label}</span>
      <ChoiceGroup
        label={label}
        choices={choices}
        selected={selected}
        inherited={inherited}
        canInherit={canInherit}
        list={false}
        noteId={noteId}
        onChoose={(choice, checked) => {
          if (!checked) onChange(choice.value);
        }}
      />
      {notes}
    </div>
  );
}
