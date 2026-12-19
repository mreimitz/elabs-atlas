/**
 * DG-472 milestone 6: the hosted build of a figure model (`illustration_build`,
 * `illustration_validate` and `illustration_preview` with a `figure` argument). It derives the
 * same still the dialect compile derives for an illustration file with that `figure` body and
 * `title` (the still name from `figureStillName`, the kit's default hero, no source), and the
 * named frames (`FRAME_NAMES`), keyed by name. Frames and still are returned to the caller only;
 * nothing here stores, reads a file or reaches the network. A model is data: the input is copied
 * as plain JSON within the recipe build's own bounds (`BUILD_LIMITS` input nodes, depth and text)
 * before it is read. Every refusal of the model or its still is a `bad-figure` diagnostic carrying
 * the finding's path (`figure.parts[2].mounts.on`). Pure and deterministic; never throws.
 *
 * The figure contract check (`checkSvgText`, figure mode) and the size check run in the hosted
 * service (server/managed/illustration-build-services.mjs), which owns that contract.
 */
import { BUILD_LIMITS } from "../authoring/contract.mjs";
import {
  FIGURE_HEROES,
  FIGURE_STYLES,
  isFigureHero,
  isFigureStyle,
  isShaderStyle,
  resolveDisplay,
  stillHero,
} from "./display.mjs";
import { FRAME_NAMES, deriveFrames } from "./frames.mjs";

export { FRAME_NAMES };
export { drawingSize } from "./drawing-size.mjs";
import { figureStillName } from "./still-name.mjs";

/**
 * The longest `title` a figure build takes. The dialect sets no length on a file's title, so this
 * is the build's own input text bound (`BUILD_LIMITS.inputBytes`); the still's name keeps at most
 * `STILL_NAME_MAX` characters of it (`figureStillName`).
 */
export const FIGURE_BUILD_TITLE_MAX = BUILD_LIMITS.inputBytes;

/** The diagnostic code of every figure refusal (the dialect's issue code). */
export const FIGURE_DIAGNOSTIC = "bad-figure";

const NOT_DATA = "The figure must be plain JSON data within the build bounds.";

/**
 * A bounded plain-JSON copy of `value`, as the recipe build copies its input: at most
 * `BUILD_LIMITS.inputNodes` values, `inputDepth` levels and `inputBytes` characters of text; no
 * accessor, hidden, symbol or prototype key, no cycle, no sparse array, no number that is not
 * finite. Throws a plain Error on anything else (the caller maps it).
 */
function jsonCopy(value) {
  let nodes = 0;
  let chars = 0;
  const active = new Set();
  const visit = (v, depth) => {
    if (++nodes > BUILD_LIMITS.inputNodes || depth > BUILD_LIMITS.inputDepth)
      throw new Error(NOT_DATA);
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Error(NOT_DATA);
      return Object.is(v, -0) ? 0 : v;
    }
    if (typeof v === "string") {
      chars += v.length;
      if (chars > BUILD_LIMITS.inputBytes) throw new Error(NOT_DATA);
      return v;
    }
    if (typeof v !== "object") throw new Error(NOT_DATA);
    const array = Array.isArray(v);
    const proto = Object.getPrototypeOf(v);
    if (
      proto !== (array ? Array.prototype : Object.prototype) &&
      !(proto === null && !array)
    )
      throw new Error(NOT_DATA);
    if (active.has(v)) throw new Error(NOT_DATA);
    active.add(v);
    const keys = Reflect.ownKeys(v);
    if (keys.length > BUILD_LIMITS.inputNodes) throw new Error(NOT_DATA);
    if (array && v.length > BUILD_LIMITS.inputNodes) throw new Error(NOT_DATA);
    const out = array ? [] : {};
    for (const key of keys) {
      if (array && key === "length") continue;
      if (
        typeof key !== "string" ||
        key === "__proto__" ||
        key === "constructor" ||
        key === "prototype"
      )
        throw new Error(NOT_DATA);
      if (array && !/^(0|[1-9][0-9]*)$/.test(key)) throw new Error(NOT_DATA);
      chars += key.length;
      if (chars > BUILD_LIMITS.inputBytes) throw new Error(NOT_DATA);
      const property = Object.getOwnPropertyDescriptor(v, key);
      if (!property?.enumerable || !Object.hasOwn(property, "value"))
        throw new Error(NOT_DATA);
      out[key] = visit(property.value, depth + 1);
    }
    if (array && keys.length !== v.length + 1) throw new Error(NOT_DATA);
    active.delete(v);
    return out;
  };
  return visit(value, 0);
}

/**
 * The checked call of a figure build: `{ ok: true, figure, title }` (`figure` a plain copy,
 * `title` a string, "" when left out), or `{ ok: false, message }` when the call is not plain
 * data within the bounds, its figure is not an object, or its title is not a string of at most
 * `FIGURE_BUILD_TITLE_MAX` characters. The model itself is not checked here (`buildFigure` does).
 * DG-476: `style` and `hero`, when given, are carried as plain data (`style`, `hero`) for
 * `buildFigure` to check.
 */
export function figureBuildInput({ figure, title, style, hero } = {}) {
  let copy;
  try {
    copy = jsonCopy(figure);
  } catch (error) {
    return { ok: false, message: error.message };
  }
  if (copy === null || typeof copy !== "object" || Array.isArray(copy))
    return { ok: false, message: "The figure must be an object." };
  if (
    title !== undefined &&
    !(typeof title === "string" && title.length <= FIGURE_BUILD_TITLE_MAX)
  )
    return {
      ok: false,
      message: `The title must be text of at most ${FIGURE_BUILD_TITLE_MAX} characters.`,
    };
  return {
    ok: true,
    figure: copy,
    title: title ?? "",
    // DG-476: the display asked for; checked by `buildFigure`, which answers a bad one with a
    // diagnostic, as it does a bad model. Only plain strings cross to the worker.
    ...(style !== undefined ? { style: plainArgument(style) } : {}),
    ...(hero !== undefined ? { hero: plainArgument(hero) } : {}),
  };
}

/** A display argument as data: a short string as given, anything else as its JSON type name. */
const plainArgument = (value) =>
  typeof value === "string"
    ? value.slice(0, 64)
    : { type: value === null ? "null" : typeof value };

/**
 * DG-476 (lead call 2026-12-19): the plain line answered beside a shader style's line still. The
 * server draws no shader style; the browser and the export draw it from the saved file.
 */
export const SHADER_STILL_NOTE = (style) =>
  `The ${STYLE_NAMES[style]} style is drawn by the browser; this is its line still.`;

/** The style names a reader reads, as the export note names them. */
const STYLE_NAMES = Object.freeze({
  line: "Line",
  accent: "Accent",
  dots: "Dots",
  pencil: "Pencil",
  walls: "Walls",
});

/**
 * DG-476: the display of a figure build, `{ ok: true, display, warnings }` (`display` null when
 * neither style nor hero is given, so the build is the one it always was) or
 * `{ ok: false, diagnostics }`, a `bad-figure` diagnostic at `style` or `hero` for a value that
 * is not a figure style or hero. `display` is what the file saves as its root `display` without a
 * finding: `{ style, hero }` for the line style, `{ style }` for another, whose own hero the
 * dialect draws. A hero given with another style is left out with the dialect's warning.
 */
function buildDisplay({ style, hero }) {
  if (style === undefined && hero === undefined)
    return { ok: true, display: null };
  const diagnostics = [];
  if (style !== undefined && !isFigureStyle(style))
    diagnostics.push(
      diagnostic({
        path: "style",
        message: `style: ${shown(style)} is not a figure style; use one of ${FIGURE_STYLES.join(", ")}.`,
      }),
    );
  if (hero !== undefined && !isFigureHero(hero))
    diagnostics.push(
      diagnostic({
        path: "hero",
        message: `hero: ${shown(hero)} is not a hero drawing; use one of ${FIGURE_HEROES.join(", ")}.`,
      }),
    );
  if (diagnostics.length) return { ok: false, diagnostics };
  const resolved = resolveDisplay({
    ...(style !== undefined ? { style } : {}),
    ...(hero !== undefined ? { hero } : {}),
  });
  if (resolved.style === "line")
    return { ok: true, display: resolved, warnings: [] };
  return {
    ok: true,
    display: { style: resolved.style },
    warnings:
      hero === undefined
        ? []
        : [
            {
              ...diagnostic({
                path: "hero",
                message: `The hero drawing is the line style's choice; the ${resolved.style} style draws its own hero, so hero is left out (set style line to use it).`,
              }),
              severity: "warning",
            },
          ],
  };
}

const shown = (value) =>
  typeof value === "string"
    ? JSON.stringify(value)
    : `a value of type ${value?.type ?? (value === null ? "null" : typeof value)}`;

const refusal = (diagnostics) => ({
  ok: false,
  svg: null,
  sidecar: null,
  frames: null,
  omitted: [],
  diagnostics,
});

const diagnostic = ({ path, message }) => ({
  code: FIGURE_DIAGNOSTIC,
  path,
  message,
});

/**
 * The still and the named frames of the checked call `{ figure, title }` (`figureBuildInput`):
 * `{ ok: true, svg, sidecar, frames, omitted, diagnostics: [] }`, `svg` and `sidecar` the still
 * and its metadata, `frames` an object keyed by the drawn frame names in `FRAME_NAMES` order
 * (`{ svg, at, time, parts }` for an assembly frame, `{ svg, parts }` for `click`), `omitted`
 * each named frame not drawn (`{ name, reason }`); or `{ ok: false, svg: null, sidecar: null,
 * frames: null, omitted: [], diagnostics }`, every diagnostic `bad-figure` with the finding's path.
 * DG-476: with `style` or `hero` (lead call 2026-12-19), the still and frames are drawn in that
 * display as the dialect compile draws the file's still, and the result adds `display` (to save
 * as the file's root `display`: `{ style, hero }` for line, `{ style }` else), `styleDrawn` (false for a
 * shader style, whose answer is its line still) and, for a shader style, `note` saying so. A value
 * that is not a figure style or hero is a `bad-figure` diagnostic at `style` or `hero`.
 */
export function buildFigure({ figure, title = "", style, hero }) {
  const asked = buildDisplay({ style, hero });
  if (!asked.ok) return refusal(asked.diagnostics);
  const { display, warnings = [] } = asked;
  // DG-476: the display's hero drawing, as the dialect compile derives the file's still (accent:
  // solid-accent; a shader style: the line still, its fallback).
  const stillDrawing = display ? stillHero(display) : undefined;
  let out;
  try {
    out = deriveFrames(figure, {
      title: figureStillName(title),
      ...(stillDrawing ? { hero: stillDrawing } : {}),
    });
  } catch (error) {
    return refusal([
      diagnostic({
        path: "figure",
        message: `figure: the still cannot be derived: ${error instanceof Error ? error.message : String(error)}`,
      }),
    ]);
  }
  if (!out.ok) return refusal(out.findings.map(diagnostic));
  const frames = {};
  for (const name of FRAME_NAMES) {
    const frame = out.frames.find((f) => f.name === name);
    if (!frame) continue;
    frames[name] =
      name === "click"
        ? { svg: frame.svg, parts: frame.parts }
        : {
            svg: frame.svg,
            at: frame.at,
            time: frame.time,
            parts: frame.parts,
          };
  }
  return {
    ok: true,
    svg: out.still.svg,
    sidecar: out.still.meta,
    frames,
    omitted: out.omitted,
    // DG-476: a hero left out of a style that draws its own is a warning; the build stands.
    diagnostics: warnings,
    // DG-476: the display to save as the file's root `display`, and whether this answer is drawn
    // in it (a shader style is not: its line still, with the note saying so).
    ...(display
      ? {
          display,
          styleDrawn: !isShaderStyle(display.style),
          ...(isShaderStyle(display.style)
            ? { note: SHADER_STILL_NOTE(display.style) }
            : {}),
        }
      : {}),
  };
}
