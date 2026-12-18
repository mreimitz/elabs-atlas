/**
 * DG-539: a board's walkthrough. The edit commands of its steps, which answer and refuse as the
 * commands of whiteboard-edit.mjs do, and where a step looks: one camera for the editor's preview,
 * the board reader, a Story scene and the MCP reads. Pure and React free.
 *
 * - A step follows its target: the camera is worked out from the board each time, never stored.
 * - The camera is the target's box and a tenth of its width and height on each side. A named area
 *   and a drawn rectangle are exact: the author drew what the step shows.
 * - A step whose target was removed keeps that target's last place (`view.was`,
 *   `keepStepPlaces`); `stepDiagnostics` names it until the author gives it a new target.
 */
import { asArray, common, refuse, run } from "./whiteboard-edit.mjs";
import { boundsOf, unitBounds } from "./whiteboard-geometry.mjs";
import { STEP_WAS, WHITEBOARD_LIMITS } from "./whiteboard-source.mjs";

/** The longest caption a step command writes; a board that has a longer one keeps it. */
export const STEP_CAPTION_MAX = 600;
/** The longest step title a step command writes. */
export const STEP_TITLE_MAX = 200;
/** The part of a target's width and height left around it, on each side. */
export const STEP_MARGIN = 0.1;

const quote = (id) => JSON.stringify(String(id).slice(0, 64));
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const r2 = (value) => Math.round(value * 100) / 100 + 0;

/** What a step shows: `frame`, `layout`, `cell`, `area`, `objects` or `rect`. */
export const stepKind = (view) =>
  ["frame", "layout", "cell", "area", "objects"].find((key) => key in view) ??
  "rect";

/** The box of what a step shows on a normalized board, or null when it has no place. */
export function stepBox(board, step) {
  const { view } = step;
  const kind = stepKind(view);
  if (kind === "rect") return view.rect;
  if (kind === "area")
    return board.areas.find((area) => area.id === view.area)?.rect ?? null;
  if (kind === "objects") return boundsOf(board, view.objects);
  return unitBounds(board, view[kind]);
}

/** The rectangle a step's camera fits to the screen, or null (see the head of this file). */
export function stepCamera(board, step) {
  const box = stepBox(board, step);
  if (!box) return null;
  const { view } = step;
  if ("area" in view || ("rect" in view && view.was === undefined)) return box;
  const [dx, dy] = [box.w * STEP_MARGIN, box.h * STEP_MARGIN];
  return {
    x: r2(box.x - dx),
    y: r2(box.y - dy),
    w: Math.max(1, r2(box.w + 2 * dx)),
    h: Math.max(1, r2(box.h + 2 * dy)),
  };
}

/** The steps whose target was removed: `{ code: "target-removed", step, was, message }`. */
export const stepDiagnostics = (board) =>
  board.steps
    .filter((step) => step.view.was !== undefined)
    .map((step) => ({
      code: "target-removed",
      step: step.id,
      was: step.view.was,
      message: "This step's target was removed. It shows its last position.",
    }));

/**
 * What a step on `ids` shows: the frame, layout or cell itself when it is alone, else the objects.
 * Null when there is nothing to show.
 */
export function stepViewOf(board, ids) {
  const [id] = ids;
  if (id === undefined) return null;
  if (ids.length === 1) {
    const object = board.objects.find((entry) => entry.id === id);
    if (object?.type === "frame" || object?.type === "layout")
      return { [object.type]: id };
    if (!object) return { cell: id };
  }
  return { objects: [...ids] };
}

// ── Commands ───────────────────────────────────────────────────────────────

function textOf(value, what, most) {
  if (typeof value !== "string")
    refuse("bad-argument", `A step's ${what} is text.`);
  const text = what === "title" ? value.trim() : value.trimEnd();
  if (text.length > most)
    refuse(
      "bad-argument",
      `A step's ${what} is at most ${most} characters; this one has ${text.length}.`,
    );
  return text;
}

/** `view` as a step stores it. The change as a whole is validated after it. */
function viewOf(view) {
  const keys = isRecord(view) ? Object.keys(view) : [];
  const [key] = keys;
  if (
    keys.length !== 1 ||
    ![...STEP_WAS, "area", "rect"].includes(key) ||
    (key === "objects" &&
      (!Array.isArray(view.objects) || view.objects.length === 0))
  )
    refuse(
      "bad-argument",
      "A step shows exactly one of: frame, layout, cell, area, objects or rect.",
    );
  if (key === "objects") return { objects: [...new Set(view.objects)] };
  if (key !== "rect") return { [key]: view[key] };
  const { rect } = view;
  if (
    !isRecord(rect) ||
    !["x", "y", "w", "h"].every((side) => Number.isFinite(rect[side])) ||
    rect.w <= 0 ||
    rect.h <= 0
  )
    refuse(
      "bad-argument",
      "A step's rect is { x, y, w, h } in board units, with w and h above zero.",
    );
  return {
    rect: { x: r2(rect.x), y: r2(rect.y), w: r2(rect.w), h: r2(rect.h) },
  };
}

const stepsOf = (model) => {
  if (!Array.isArray(model.value.steps)) model.value.steps = [];
  return model.value.steps;
};

function indexOf(model, id) {
  const index = asArray(model.value.steps).findIndex((step) => step.id === id);
  if (index < 0) refuse("not-found", `The board has no step ${quote(id)}.`);
  return index;
}

/** Sets or, when empty, removes one text of a step. */
function setText(step, key, value, most) {
  const text = textOf(value, key, most);
  if (text) step[key] = text;
  else delete step[key];
}

/**
 * Adds one step showing `view`, at the end, after the step `after`, or first when `after` is null.
 * `ids` is the new ID.
 */
export function addStep(
  text,
  { view, title = "", caption = "", after },
  options = {},
) {
  return run(text, common(options), (model) => {
    const steps = stepsOf(model);
    const at =
      after === undefined
        ? steps.length
        : after === null
          ? 0
          : indexOf(model, after) + 1;
    if (steps.length >= WHITEBOARD_LIMITS.steps)
      refuse(
        "bad-argument",
        `A walkthrough has at most ${WHITEBOARD_LIMITS.steps} steps.`,
      );
    const step = { id: model.newId("step") };
    setText(step, "title", title, STEP_TITLE_MAX);
    setText(step, "caption", caption, STEP_CAPTION_MAX);
    step.view = viewOf(view);
    steps.splice(at, 0, step);
    return { ids: [step.id] };
  });
}

/** Changes a step's title, caption or target; an empty text removes it. The ID stays. */
export function updateStep(text, id, set, options = {}) {
  return run(text, common(options), (model) => {
    const step = asArray(model.value.steps)[indexOf(model, id)];
    if (
      !isRecord(set) ||
      !["title", "caption", "view"].some((key) => set[key] !== undefined)
    )
      refuse("bad-argument", "Set a step's title, caption or view.");
    if (set.title !== undefined)
      setText(step, "title", set.title, STEP_TITLE_MAX);
    if (set.caption !== undefined)
      setText(step, "caption", set.caption, STEP_CAPTION_MAX);
    if (set.view !== undefined) step.view = viewOf(set.view);
    return { ids: [id] };
  });
}

/** Puts the steps in the order of `ids`, which names every step once. */
export function orderSteps(text, ids, options = {}) {
  return run(text, common(options), (model) => {
    const steps = asArray(model.value.steps);
    if (!Array.isArray(ids) || ids.length === 0)
      refuse("bad-argument", "Name every step ID in the new order.");
    const next = ids.map((id) => steps[indexOf(model, id)]);
    if (new Set(ids).size !== ids.length || ids.length !== steps.length)
      refuse(
        "bad-argument",
        `Name each of the ${steps.length} step IDs exactly once.`,
      );
    model.value.steps = next;
    return { ids: [...ids] };
  });
}

/** Removes steps; what they showed stays on the board. */
export function removeSteps(text, ids, options = {}) {
  return run(text, common(options), (model) => {
    if (!Array.isArray(ids) || ids.length === 0)
      refuse("bad-argument", "Name at least one step ID.");
    const gone = new Set(ids);
    for (const id of gone) indexOf(model, id);
    const steps = model.value.steps.filter((step) => !gone.has(step.id));
    if (steps.length > 0) model.value.steps = steps;
    else delete model.value.steps;
    return { ids: [...gone] };
  });
}
