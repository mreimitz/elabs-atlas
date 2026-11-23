/**
 * DG-293 S5: the connection panel, shown in the studio's scene tab while an edge is selected.
 * Edits a connection's kind (Continue, Explore, Go to) and its label. An Explore connection needs
 * a label: choosing Explore on a connection without one keeps the choice as a draft, says why in
 * plain words, and writes the kind and the label together once the label is there. A line that
 * only shows the route's order (a route-only transition) is explained, not edited.
 *
 * DG-365 (RS-32 D6): no Save. A kind chosen with a click or Space is written at once; one reached
 * with the arrow keys is written once, when the kinds are left or on Enter, so walking past a
 * kind writes nothing. The label is written when the field is left or on Enter; Escape puts back
 * the label the story has. Each write is one undoable step; going away writes a valid draft.
 *
 * DG-367 milestone 5: the connection's own transition, a compact picker (`TransitionPicker`)
 * beside its kind and label, written at once with `setTransition` (null removes it). It offers
 * the names of the story's design, and says what the connection plays when it sets none. The
 * route-only line keeps no picker: its transition is the destination's, edited on that scene.
 *
 * `connectionPanel` is the panel on its own; `withConnectionPanel(base)` is the scene tab that
 * shows this editor for an edge and the base panel (the scene panel) for anything else.
 */
import {
  Button,
  cn,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  inheritedTransition,
  offeredTransitions,
  type PickerDesign,
} from "../design/transition-model";
import { Trash2 } from "lucide-react";
import { TransitionPicker } from "../design/transition-picker";
import { WithTooltip } from "../shell/with-tooltip";
import type { StudioContext, StudioPanel } from "./extensions";
import {
  CONNECTION_LABELS,
  connectionPlan,
  connectionView,
  isRouteTransition,
  labelProblem,
  MEANINGS,
  meaningName,
  type ConnectionView,
} from "./route-model";
import { lockProps } from "./studio-model";
import type { StoryMeaning } from "../../server/managed/story-envelope.mjs";

/**
 * What the host knows of the story's design and defaults; without it the picker offers every name
 * the engine draws and cannot say what the design's stage plays.
 */
export interface ConnectionMotion {
  readonly design: PickerDesign | null;
  /** `defaults.transition`. */
  readonly storyTransition: string | null;
}

const TRANSITION_LABELS = {
  label: "Transition",
  hint: "Plays when a reader takes this connection. It wins over the scene's, the story's and the design's.",
  set: (name: string) => `Connection transition set to ${name}.`,
  unset: "Connection uses the default transition.",
} as const;

const HINTS: Record<StoryMeaning, string> = {
  continue: CONNECTION_LABELS.continueHint,
  explore: CONNECTION_LABELS.exploreHint,
  goto: CONNECTION_LABELS.gotoHint,
};

export function ConnectionPanel({
  context,
  motion,
}: {
  context: StudioContext;
  motion?: ConnectionMotion;
}) {
  const view = connectionView(context.model, context.selection);
  if (view)
    return (
      <ConnectionEditor
        key={view.connection.id}
        context={context}
        view={view}
        motion={motion}
      />
    );
  return (
    <p className="text-meta text-muted-foreground" data-slot="connection-none">
      {isRouteTransition(context.selection)
        ? CONNECTION_LABELS.routeTransition
        : CONNECTION_LABELS.none}
    </p>
  );
}

/** The transition the scene a connection leads to names itself (a slide's header, a native scene's key). */
function sceneTransitionOf(context: StudioContext, id: string | undefined) {
  if (!id) return null;
  const native = context.model.story?.scenes.find((scene) => scene.id === id);
  if (native && native.type !== "slide") return native.transition ?? null;
  const slide = parsePresentation(context.text).slides.find(
    (entry) => entry.attributes.id === id,
  );
  return (
    slide?.attributes.attributes.find((a) => a.key === "transition")?.value ??
    null
  );
}

/**
 * DG-413 milestone 5: deletes a connection as one undoable step (the studio's Undo message), by
 * the inspector's delete control or the Delete key on the selected line, and selects its source
 * scene so the focus has somewhere to go. False when refused or read-only.
 */
export function deleteConnection(
  context: StudioContext,
  connection: { id: string; from: string | null },
): boolean {
  if (!context.editable || isRouteTransition(connection.id)) return false;
  const ok = context.propose(
    [{ op: "deleteConnection", id: connection.id }],
    CONNECTION_LABELS.remove,
    CONNECTION_LABELS.removed,
  );
  if (ok) context.select(connection.from ?? null);
  return ok;
}

function ConnectionEditor({
  context,
  view,
  motion,
}: {
  context: StudioContext;
  view: ConnectionView;
  motion?: ConnectionMotion;
}) {
  const { connection } = view;
  const editable = context.editable;
  // The kind and label being edited; they differ from the story only while a draft is open.
  const [meaning, setMeaning] = useState<StoryMeaning>(connection.meaning);
  const [label, setLabel] = useState(connection.label ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const group = useId();
  const field = useId();
  const error = useId();

  // The story moved on (Undo, another edit): follow it unless the author is mid-draft.
  const [seen, setSeen] = useState(`${connection.meaning}|${connection.label}`);
  const now = `${connection.meaning}|${connection.label}`;
  if (seen !== now) {
    setSeen(now);
    setMeaning(connection.meaning);
    setLabel(connection.label ?? "");
    setProblem(null);
  }

  // The draft as last typed or chosen, for a write made outside a render (blur, going away).
  const latest = useRef({ meaning, label, view, context });
  latest.current = { meaning, label, view, context };
  const commit = (
    next: { meaning: StoryMeaning; label: string },
    quiet = false,
  ): boolean => {
    const { view, context } = latest.current;
    if (!context.editable) return false;
    const plan = connectionPlan(view, next);
    if (typeof plan === "string") {
      if (!quiet) setProblem(plan);
      return false;
    }
    if (!quiet) setProblem(null);
    if (!plan) return true;
    const ok = context.apply(plan.operations, "Edit connection");
    if (ok) context.announce(plan.done);
    return ok;
  };
  const commitDraft = (quiet = false) =>
    commit(
      { meaning: latest.current.meaning, label: latest.current.label },
      quiet,
    );
  // Going away (another selection, the panel closed) writes a draft the story can take.
  const commitOnLeave = useRef(commitDraft);
  commitOnLeave.current = commitDraft;
  const deleted = useRef(false);
  useEffect(
    () => () => {
      if (!deleted.current) void commitOnLeave.current(true);
    },
    [],
  );

  // An arrow key moves through the kinds, and Radix chooses each one it reaches: that is not yet
  // a decision. A click or Space is.
  const walking = useRef(false);
  const choose = (next: StoryMeaning) => {
    const byArrow = walking.current;
    walking.current = false;
    setMeaning(next);
    latest.current.meaning = next;
    if (byArrow) setProblem(labelProblem(next, label));
    else commit({ meaning: next, label });
  };
  const kindKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key.startsWith("Arrow")) walking.current = true;
    else if (event.key === "Enter") {
      event.preventDefault();
      commitDraft();
    }
  };
  const labelKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commitDraft();
    } else if (event.key === "Escape") {
      const was = connection.label ?? "";
      if (label === was) return;
      event.preventDefault();
      event.stopPropagation();
      setLabel(was);
      latest.current.label = was;
      setProblem(problem ? labelProblem(meaning, was) : null);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    commitDraft();
  };
  const lock = lockProps(!editable);
  const setTransition = (next: string | null) => {
    if (!editable) return;
    const ok = context.apply(
      [
        {
          op: "setTransition",
          target: { connection: connection.id },
          transition: next,
        },
      ],
      "Edit connection transition",
    );
    if (ok)
      context.announce(
        next ? TRANSITION_LABELS.set(next) : TRANSITION_LABELS.unset,
      );
  };

  return (
    <div
      className="flex flex-col gap-3"
      data-slot="connection-panel"
      role="region"
      aria-label={CONNECTION_LABELS.region}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-body font-medium">{CONNECTION_LABELS.region}</h3>
        {editable ? (
          // The inspector sits outside the studio toolbar's tooltip provider.
          <TooltipProvider>
            <WithTooltip label={CONNECTION_LABELS.remove} shortcut="Delete">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                data-slot="connection-delete"
                aria-label={CONNECTION_LABELS.remove}
                aria-keyshortcuts="Delete Backspace"
                onClick={() => {
                  // A deleted connection leaves no draft to write as the panel goes away.
                  if (deleteConnection(context, connection))
                    deleted.current = true;
                }}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </WithTooltip>
          </TooltipProvider>
        ) : null}
      </div>
      <p className="text-meta text-muted-foreground">{view.sentence}</p>
      {!editable ? (
        <p className="text-meta text-muted-foreground">
          {CONNECTION_LABELS.readOnly}
        </p>
      ) : null}
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <RadioGroup
          value={meaning}
          onValueChange={(next) => {
            if (editable) choose(next as StoryMeaning);
          }}
          onKeyDown={kindKeys}
          onBlur={(event) => {
            // Written once the kinds are left, not on each kind passed.
            if (
              editable &&
              !event.currentTarget.contains(event.relatedTarget as Node | null)
            )
              commitDraft();
          }}
          aria-label={CONNECTION_LABELS.kind}
          className="gap-1.5"
          data-slot="connection-kind"
        >
          {MEANINGS.map((kind) => {
            const optionId = `${group}-${kind}`;
            return (
              <div
                key={kind}
                className="flex items-start gap-2 rounded-md border px-2 py-1.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
              >
                <RadioGroupItem
                  id={optionId}
                  value={kind}
                  className={cn("mt-1", "className" in lock && lock.className)}
                  {...omitClass(lock)}
                />
                <Label
                  htmlFor={optionId}
                  className="min-w-0 flex-col items-start gap-0 font-normal"
                >
                  <span className="block text-body font-medium">
                    {meaningName(kind)}
                  </span>
                  <span className="block text-meta text-muted-foreground">
                    {HINTS[kind]}
                  </span>
                </Label>
              </div>
            );
          })}
        </RadioGroup>
        <div className="flex flex-col gap-2">
          <Label htmlFor={field} className="text-meta">
            {CONNECTION_LABELS.label}
          </Label>
          <Input
            id={field}
            value={label}
            readOnly={!editable}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? error : undefined}
            {...omitClass(lock)}
            className={cn("h-8", "className" in lock && lock.className)}
            onChange={(event) => {
              setLabel(event.target.value);
              latest.current.label = event.target.value;
              if (problem)
                setProblem(labelProblem(meaning, event.target.value));
            }}
            onKeyDown={labelKeys}
            onBlur={() => {
              if (editable) commitDraft();
            }}
          />
          {problem ? (
            <p
              id={error}
              role="alert"
              className="text-meta text-destructive-text"
              data-slot="connection-problem"
            >
              {problem}
            </p>
          ) : null}
        </div>
      </form>
      <TransitionPicker
        label={TRANSITION_LABELS.label}
        value={connection.transition ?? null}
        offered={offeredTransitions(motion?.design?.motion?.transitions)}
        inherited={inheritedTransition("connection", {
          design: motion?.design ?? null,
          story: motion?.storyTransition ?? null,
          scene: sceneTransitionOf(context, connection.to ?? undefined),
          meaning: connection.meaning,
        })}
        editable={editable}
        onChange={setTransition}
        hint={TRANSITION_LABELS.hint}
        compact
      />
    </div>
  );
}

/** The lock props without their class: the caller merges it with its own. */
function omitClass(lock: ReturnType<typeof lockProps>) {
  if (!("className" in lock)) return lock;
  const { className: _className, ...rest } = lock;
  return rest;
}

/** The panel on its own: the connection editor for an edge, a hint for anything else. */
export const connectionPanel: StudioPanel = {
  id: "scene",
  label: "Stop",
  render: (context) => <ConnectionPanel context={context} />,
};

/** The scene tab: this editor while an edge is selected, otherwise `base` (the scene panel). */
export function withConnectionPanel(
  base: StudioPanel,
  motion?: ConnectionMotion,
): StudioPanel {
  return {
    id: base.id,
    label: base.label,
    render(context) {
      return connectionView(context.model, context.selection) ? (
        <ConnectionPanel context={context} motion={motion} />
      ) : (
        base.render(context)
      );
    },
  };
}
