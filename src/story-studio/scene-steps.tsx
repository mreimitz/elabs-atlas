/**
 * DG-368 (milestone 5): the steps of a diagram or illustration stop, edited in the Map's stop
 * panel. A step is added after any step or at the end, renamed in place, moved up or down (buttons
 * and drag) and removed. Every change is one `setSceneBeats` call through the studio's
 * `context.apply`, so it is one undo step; a refusal shows its reason and changes nothing. A
 * reader sees the list without controls. The panel shows labels, never ids.
 */
import { Button, Input } from "@elabs-ai/components-ui";
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type {
  StoryBeat,
  StoryScene,
} from "../../server/managed/story-envelope.mjs";
import type { SceneBeatsOperation } from "../spec/story-ops/scene-beats-ops";
import type { StudioContext } from "./extensions";

export const SCENE_STEPS_LABELS = {
  heading: "Steps",
  empty: "No steps yet.",
  unnamed: (n: number) => `Step ${n}`,
  rename: (label: string) => `Name of step: ${label}`,
  moveUp: (label: string) => `Move ${label} up`,
  moveDown: (label: string) => `Move ${label} down`,
  drag: (label: string) => `Drag ${label} to reorder`,
  remove: (label: string) => `Remove ${label}`,
  addAfter: (label: string) => `Add a step after ${label}`,
  add: "Add step",
  newLabel: "Name of the new step",
  newPlaceholder: "Name the step",
  confirmAdd: "Add",
  cancel: "Cancel",
  changed: "Steps changed.",
  edit: "Edit steps",
  notChanged: (reason: string) => `Not changed: ${reason}`,
} as const;

type Beat = StoryBeat & { id: string };

export const hasSteps = (scene: StoryScene): boolean =>
  scene.type === "diagram" || scene.type === "illustration";

/** The steps that can be addressed (every saved step has an id). */
export const stepsOf = (scene: StoryScene): Beat[] =>
  scene.beats.filter((b): b is Beat => !!b.id);

const nameOf = (beat: Beat, index: number): string =>
  beat.label?.trim() || SCENE_STEPS_LABELS.unnamed(index + 1);

export function renameStep(
  sceneId: string,
  beatId: string,
  label: string,
): SceneBeatsOperation {
  return { op: "setSceneBeats", sceneId, action: "rename", beatId, label };
}
export function removeStep(
  sceneId: string,
  beatId: string,
): SceneBeatsOperation {
  return { op: "setSceneBeats", sceneId, action: "remove", beatId };
}
/** Adds a step after `after` (null: first; undefined: last). */
export function addStep(
  sceneId: string,
  label: string,
  after?: string | null,
): SceneBeatsOperation {
  return {
    op: "setSceneBeats",
    sceneId,
    action: "add",
    label,
    ...(after === undefined ? {} : { after }),
  };
}
/** Moves the step at `from` so that it stands at index `to`; null when nothing would change. */
export function moveStep(
  sceneId: string,
  beats: readonly { id: string }[],
  from: number,
  to: number,
): SceneBeatsOperation | null {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= beats.length ||
    to >= beats.length
  )
    return null;
  const rest = beats.filter((_, i) => i !== from);
  return {
    op: "setSceneBeats",
    sceneId,
    action: "move",
    beatId: beats[from]!.id,
    after: to === 0 ? null : rest[to - 1]!.id,
  };
}

export function SceneSteps({
  context,
  scene,
}: {
  context: StudioContext;
  scene: StoryScene;
}) {
  const { editable } = context;
  const sceneId = scene.id!;
  const beats = stepsOf(scene);
  // A name being typed, per step; a step not here shows the story's label.
  const [typed, setTyped] = useState<Record<string, string>>({});
  // Where a new step is being named: a step's id, or "end".
  const [adding, setAdding] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  const latest = useRef({ typed, context });
  latest.current = { typed, context };

  // After a change the control that was used stays under the keyboard.
  useEffect(() => {
    const selector = refocus.current;
    refocus.current = null;
    if (selector) root.current?.querySelector<HTMLElement>(selector)?.focus();
  });

  const run = (op: SceneBeatsOperation, focus?: string): boolean => {
    if (focus) refocus.current = focus;
    const ok = context.apply([op], SCENE_STEPS_LABELS.edit, (reason) =>
      setRefused(reason),
    );
    if (ok) {
      setRefused(null);
      context.announce(SCENE_STEPS_LABELS.changed);
    } else refocus.current = null;
    return ok;
  };

  const commitRename = (beat: Beat) => {
    const value = latest.current.typed[beat.id];
    if (value === undefined) return;
    const drop = () => setTyped(({ [beat.id]: _gone, ...rest }) => rest);
    if (value.trim() === (beat.label ?? "").trim()) return drop();
    if (run(renameStep(sceneId, beat.id, value))) drop();
  };
  const rowKeys = (beat: Beat) => (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commitRename(beat);
    } else if (event.key === "Escape" && typed[beat.id] !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      setTyped(({ [beat.id]: _gone, ...rest }) => rest);
      setRefused(null);
    }
  };

  const confirmAdd = () => {
    if (adding === null) return;
    const after = adding === "end" ? undefined : adding;
    if (run(addStep(sceneId, newLabel, after))) {
      setAdding(null);
      setNewLabel("");
    }
  };
  const addKeys = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      confirmAdd();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setAdding(null);
      setNewLabel("");
      setRefused(null);
    }
  };
  const adder = (key: string) => (
    <div className="flex items-center gap-1.5" data-slot="scene-steps-adder">
      <Input
        autoFocus
        value={newLabel}
        placeholder={SCENE_STEPS_LABELS.newPlaceholder}
        aria-label={SCENE_STEPS_LABELS.newLabel}
        data-slot="scene-steps-new"
        data-after={key}
        onChange={(e) => {
          setNewLabel(e.target.value);
          setRefused(null);
        }}
        onKeyDown={addKeys}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-slot="scene-steps-confirm"
        onClick={confirmAdd}
      >
        {SCENE_STEPS_LABELS.confirmAdd}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        data-slot="scene-steps-cancel"
        onClick={() => {
          setAdding(null);
          setNewLabel("");
          setRefused(null);
        }}
      >
        {SCENE_STEPS_LABELS.cancel}
      </Button>
    </div>
  );

  const drop = (to: number) => {
    const from = dragging;
    setDragging(null);
    setOver(null);
    if (from === null) return;
    const op = moveStep(sceneId, beats, from, to);
    if (op) run(op);
  };

  return (
    <div
      ref={root}
      className="flex flex-col gap-1.5"
      data-slot="scene-steps"
      role="group"
      aria-labelledby={`scene-steps-${sceneId}`}
    >
      <span
        id={`scene-steps-${sceneId}`}
        className="text-meta text-muted-foreground"
      >
        {SCENE_STEPS_LABELS.heading}
      </span>
      {beats.length === 0 ? (
        <p
          className="text-meta text-muted-foreground"
          data-slot="scene-steps-empty"
        >
          {SCENE_STEPS_LABELS.empty}
        </p>
      ) : (
        <ol className="flex flex-col gap-1" data-slot="scene-steps-list">
          {beats.map((beat, index) => {
            const name = nameOf(beat, index);
            return (
              <li
                key={beat.id}
                className="flex flex-col gap-1"
                data-step-id={beat.id}
                data-over={
                  over === index && dragging !== index ? "true" : undefined
                }
                onDragOver={(e) => {
                  if (dragging === null) return;
                  e.preventDefault();
                  setOver(index);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(index);
                }}
              >
                {editable ? (
                  <div className="flex items-center gap-1">
                    <span
                      draggable
                      role="img"
                      aria-label={SCENE_STEPS_LABELS.drag(name)}
                      data-slot="scene-steps-drag"
                      className="cursor-grab text-muted-foreground"
                      onDragStart={(e) => {
                        e.dataTransfer?.setData("text/plain", beat.id);
                        setDragging(index);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    >
                      <GripVertical aria-hidden="true" className="size-4" />
                    </span>
                    <Input
                      value={typed[beat.id] ?? beat.label ?? ""}
                      aria-label={SCENE_STEPS_LABELS.rename(name)}
                      data-slot="scene-steps-name"
                      onChange={(e) => {
                        setTyped({ ...typed, [beat.id]: e.target.value });
                        setRefused(null);
                      }}
                      onBlur={() => commitRename(beat)}
                      onKeyDown={rowKeys(beat)}
                    />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={index === 0}
                      aria-label={SCENE_STEPS_LABELS.moveUp(name)}
                      data-slot="scene-steps-up"
                      onClick={() => {
                        const op = moveStep(sceneId, beats, index, index - 1);
                        if (op)
                          run(
                            op,
                            `[data-step-id="${beat.id}"] [data-slot="scene-steps-up"]`,
                          );
                      }}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={index === beats.length - 1}
                      aria-label={SCENE_STEPS_LABELS.moveDown(name)}
                      data-slot="scene-steps-down"
                      onClick={() => {
                        const op = moveStep(sceneId, beats, index, index + 1);
                        if (op)
                          run(
                            op,
                            `[data-step-id="${beat.id}"] [data-slot="scene-steps-down"]`,
                          );
                      }}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={SCENE_STEPS_LABELS.addAfter(name)}
                      data-slot="scene-steps-add-after"
                      onClick={() => {
                        setAdding(beat.id);
                        setNewLabel("");
                      }}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={SCENE_STEPS_LABELS.remove(name)}
                      data-slot="scene-steps-remove"
                      onClick={() => {
                        const next = beats[index + 1] ?? beats[index - 1];
                        run(
                          removeStep(sceneId, beat.id),
                          next
                            ? `[data-step-id="${next.id}"] [data-slot="scene-steps-name"]`
                            : `[data-slot="scene-steps-add"]`,
                        );
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <span
                    className="text-body break-words"
                    data-slot="scene-steps-label"
                  >
                    {name}
                  </span>
                )}
                {editable && adding === beat.id ? adder(beat.id) : null}
              </li>
            );
          })}
        </ol>
      )}
      {editable ? (
        adding === "end" ? (
          adder("end")
        ) : (
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-slot="scene-steps-add"
              onClick={() => {
                setAdding("end");
                setNewLabel("");
              }}
            >
              <Plus aria-hidden="true" />
              {SCENE_STEPS_LABELS.add}
            </Button>
          </div>
        )
      ) : null}
      {editable && refused ? (
        <p
          className="text-meta text-destructive-text"
          data-slot="scene-steps-refused"
        >
          {SCENE_STEPS_LABELS.notChanged(refused)}
        </p>
      ) : null}
    </div>
  );
}
