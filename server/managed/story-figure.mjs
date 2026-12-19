/**
 * DG-475 (milestone 2, data half): a beat of an illustration scene may name where the scene's
 * live figure stands at that beat, its `figure:` key (docs/story-envelope.md section 4). The
 * story names the figure by reference and never copies it, changes it or invents a part id:
 * the value names a progress and a state of the figure model the illustration declares
 * (docs/dialect-v2.md section 16, src/illustration/figure/model.mjs), and nothing else.
 *
 * Two checks, one module, so the envelope, the resolver and the story tools (DG-475 milestone 4)
 * read one rule. Pure: no Node APIs, no I/O; the hosted editor reads the envelope in the browser.
 *
 * - `readBeatFigure(value)` the shape of a written value (a plain JSON value, as YAML gives it):
 *   `{ figure, problems }`, `figure` the normalized `BeatFigure` or null, `problems` plain
 *   sentences (empty when it reads). `progress` is a finite number from 0 to 1; `state` is
 *   `{ part, name }`, `part` a part id and `name` a state name or null for the part's rest pose;
 *   at least one of the two is written. A state without a progress is the settled figure,
 *   progress 1, and is normalized to it.
 * - `figureTargets(body)` the parts of a figure model a beat may name a state of, `Map<part id,
 *   state names>` in model order (the hero, or each part of the hero family, that declares
 *   states: the parts the live figure's host contract moves), or null when `body` is not an
 *   `atlas-figure/1` model with a list of parts.
 * - `beatFigureProblem(figure, targets)` null when a normalized beat figure fits the model whose
 *   targets `figureTargets` read, else one sentence naming what the model does not have.
 */
import { FIGURE_MODEL } from "../../src/illustration/figure/model.mjs";

export const BEAT_FIGURE_KEYS = Object.freeze(["progress", "state"]);
export const BEAT_FIGURE_STATE_KEYS = Object.freeze(["part", "name"]);
/** The figure model's part and state name rule (src/illustration/figure/model.mjs `ID`). */
export const FIGURE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** The pose every part returns to; never a state name (the model refuses it as one). */
export const FIGURE_REST = "rest";

const isPlain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const shown = (value) =>
  typeof value === "string"
    ? value.length > 64
      ? `${value.slice(0, 64)}…`
      : value
    : Array.isArray(value)
      ? "a list"
      : value === null
        ? "empty"
        : typeof value === "object"
          ? "a map"
          : String(value);

export function readBeatFigure(value) {
  const problems = [];
  if (!isPlain(value))
    return {
      figure: null,
      problems: [
        `figure must be a map with progress (0 to 1), state ({ part, name }) or both, not ${shown(value)}`,
      ],
    };
  for (const key of Object.keys(value))
    if (!BEAT_FIGURE_KEYS.includes(key))
      problems.push(`figure: unknown key ${shown(key)}`);
  const hasProgress = Object.hasOwn(value, "progress");
  const hasState = Object.hasOwn(value, "state");
  if (!hasProgress && !hasState)
    problems.push(
      "figure needs progress (0 to 1), state ({ part, name }) or both",
    );
  let progress = 1;
  if (hasProgress) {
    const p = value.progress;
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1)
      problems.push(
        `figure: progress must be a number from 0 to 1, not ${shown(p)}`,
      );
    else progress = p;
  }
  let state = null;
  if (hasState) {
    const s = value.state;
    if (!isPlain(s))
      problems.push(
        `figure: state must be a map { part, name }, not ${shown(s)}`,
      );
    else {
      for (const key of Object.keys(s))
        if (!BEAT_FIGURE_STATE_KEYS.includes(key))
          problems.push(`figure: state: unknown key ${shown(key)}`);
      const partOk = typeof s.part === "string" && FIGURE_NAME.test(s.part);
      if (!partOk)
        problems.push(
          Object.hasOwn(s, "part")
            ? `figure: state: part ${shown(s.part)} is not a part id of a figure`
            : "figure: state needs part, the id of a part of the figure",
        );
      const nameOk =
        s.name === null ||
        (typeof s.name === "string" &&
          FIGURE_NAME.test(s.name) &&
          s.name !== FIGURE_REST);
      if (!Object.hasOwn(s, "name"))
        problems.push(
          "figure: state needs name, a state of the part, or null for its rest pose",
        );
      else if (!nameOk)
        problems.push(
          s.name === FIGURE_REST
            ? "figure: state: name rest is written null: rest is the pose every part returns to, not a state"
            : `figure: state: name ${shown(s.name)} is not a state name of a figure`,
        );
      if (partOk && nameOk && Object.hasOwn(s, "name"))
        state = { part: s.part, name: s.name };
    }
  }
  if (problems.length) return { figure: null, problems };
  return { figure: state ? { progress, state } : { progress }, problems };
}

export function figureTargets(body) {
  if (
    !isPlain(body) ||
    body.model !== FIGURE_MODEL ||
    !Array.isArray(body.parts)
  )
    return null;
  const hero = new Set(
    (Array.isArray(body.hero) ? body.hero : [body.hero]).filter(
      (id) => typeof id === "string",
    ),
  );
  const targets = new Map();
  for (const part of body.parts) {
    if (!isPlain(part) || typeof part.id !== "string") continue;
    if (!hero.has(part.id) || targets.has(part.id)) continue;
    if (!isPlain(part.states)) continue;
    const names = Object.keys(part.states).filter(
      (name) => FIGURE_NAME.test(name) && name !== FIGURE_REST,
    );
    if (names.length) targets.set(part.id, names);
  }
  return targets;
}

const list = (names) =>
  names.length === 1
    ? names[0]
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function beatFigureProblem(figure, targets) {
  if (!targets)
    return "the illustration is not a figure model (atlas-figure/1), so it has no progress or states to name";
  const state = figure?.state;
  if (!state) return null;
  const names = targets.get(state.part);
  if (!names)
    return targets.size
      ? `the figure has no part ${state.part} with states; ${targets.size === 1 ? "the part" : "the parts"} with states ${targets.size === 1 ? "is" : "are"} ${list([...targets.keys()])}`
      : `the figure has no part ${state.part} with states; none of its parts has states`;
  if (state.name !== null && !names.includes(state.name))
    return `part ${state.part} has no state ${state.name}; its states are ${list(names)}`;
  return null;
}
