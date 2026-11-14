/**
 * DG-175 — the checks `projection: iso` adds to the illustration normalizer (docs/dialect-v2.md
 * §15): an `at` or leader `to` is a whole cell `[col, row, level]`, a size is whole cells (a
 * screen's height whole levels), a radius, band, height or stack gap is a whole number of cells
 * or levels, and a type with no isometric meaning is refused. Codes are the flat kind's
 * (`bad-element`, `off-grid`) and the schema's `out-of-range`; the renderer draws an off-cell or
 * out-of-range value at the nearest allowed one. DG-182 adds the solids (block, panel, pipe,
 * cone), face details (one preset each, whole face pixels, a detail outside its face a warning
 * drawn where written) and the root `scene`. React-free.
 */
import {
  ISO_CELL_PX,
  ISO_DEFAULT_SIZE,
  ISO_DEFAULTS,
  ISO_LEVEL_PX,
  ISO_MAX_CELL,
  ISO_MAX_DETAILS,
  ISO_MAX_GAP,
  ISO_MAX_HEIGHT,
  ISO_MAX_LEVEL,
  ISO_MAX_SPAN,
  ISO_REFUSED,
  ISO_SLAB_PX,
  isoWhole,
} from "./illustration-iso";
import {
  ILLUSTRATION_DETAIL_FACES,
  ILLUSTRATION_DETAIL_KEYS,
  ILLUSTRATION_DETAIL_PRESETS,
  type IllustrationDetailPreset,
  type IllustrationDetailSpec,
  type IllustrationElementType,
  type IllustrationFace,
  type IllustrationPlinthSpec,
  type IllustrationSceneSpec,
} from "./illustration-types";
import { dialectLabel } from "./aliases";
import { issue, type ArchIssue } from "./issues";
import { isRecord, type Rec } from "./kind-shared";
import { joinPath } from "./source-map";

const list = (values: readonly number[]) => `[${values.join(", ")}]`;
const article = (type: string) => (/^[aeiou]/.test(type) ? "an" : "a");

/** A refused type (a region): `bad-element` at its `type`. */
export function isoRefuse(
  issues: ArchIssue[],
  type: IllustrationElementType,
  path: string,
): void {
  const reason = ISO_REFUSED[type];
  if (reason) issues.push(issue("bad-element", joinPath(path, "type"), reason));
}

/** An iso `at` or `to`: three whole numbers inside the sheet; undefined when not three. */
export function isoPoint(
  issues: ArchIssue[],
  value: readonly number[],
  path: string,
  what: "position" | "point",
): readonly number[] | undefined {
  if (value.length !== 3) {
    issues.push(
      issue(
        "bad-element",
        path,
        `An iso ${what} is [col, row, level] whole cells; [x, y] pixels belong to projection: flat.`,
      ),
    );
    return undefined;
  }
  const The = what === "point" ? "The point" : "The position";
  if (!value.every(Number.isInteger))
    issues.push(
      issue(
        "off-grid",
        path,
        `${The} ${list(value)} is between cells; the nearest cell is ${list(value.map((v) => isoWhole(v)))}, where it is drawn.`,
      ),
    );
  const [col, row, level] = value as [number, number, number];
  if (
    Math.abs(col) > ISO_MAX_CELL ||
    Math.abs(row) > ISO_MAX_CELL ||
    Math.abs(level) > ISO_MAX_LEVEL
  )
    issues.push(
      issue(
        "out-of-range",
        path,
        `${The} ${list(value)} is off the sheet: columns and rows run from -${ISO_MAX_CELL} to ${ISO_MAX_CELL}, levels from -${ISO_MAX_LEVEL} to ${ISO_MAX_LEVEL}.`,
      ),
    );
  return value;
}

/**
 * Whole, at least `min` (1) and at most `max`: off-grid between whole numbers, out-of-range
 * outside.
 */
function whole(
  issues: ArchIssue[],
  values: readonly number[],
  path: string,
  what: string,
  max: number,
  min = 1,
): void {
  if (!values.every(Number.isInteger))
    issues.push(
      issue(
        "off-grid",
        path,
        `${what} ${values.length > 1 ? list(values) : values[0]} is not whole; it is drawn as ${values.length > 1 ? list(values.map((v) => isoWhole(v, min))) : isoWhole(values[0]!, min)}.`,
      ),
    );
  if (values.some((v) => v < min - 0.5 || v > max))
    issues.push(
      issue("out-of-range", path, `${what} runs from ${min} to ${max}.`),
    );
}

/**
 * An iso `size`: `[w, d]` cells on a boxed type, `[w cells, h levels]` on a screen, one number
 * of cells on a cube. Undefined (with `bad-element`) when the shape is wrong.
 */
export function isoSize(
  issues: ArchIssue[],
  type: IllustrationElementType,
  value: number | readonly number[],
  path: string,
  pairSized: boolean,
): readonly number[] | undefined {
  const shape =
    type === "cube"
      ? "one number, its side in cells"
      : type === "screen" || type === "panel"
        ? "[w, h]: its width in cells and its height in levels"
        : "[w, d]: its width and depth in cells";
  const ok =
    type === "cube"
      ? typeof value === "number"
      : pairSized && Array.isArray(value);
  if (!ok) {
    issues.push(
      issue(
        "bad-element",
        path,
        `The size of ${article(type)} ${type} is ${shape}.`,
      ),
    );
    return undefined;
  }
  const values = typeof value === "number" ? [value] : value;
  whole(issues, values, path, "The size", ISO_MAX_SPAN);
  return values;
}

/**
 * The lengths an iso element reads: radius, band and stack gap in cells or levels; DG-182 a
 * panel's lift and a cone's top radius, which may be 0.
 */
const LENGTHS: Readonly<Record<string, readonly [string, number, number?]>> = {
  radius: ["The radius (cells)", ISO_MAX_SPAN],
  thickness: ["The band (cells)", ISO_MAX_SPAN],
  height: ["The height (levels)", ISO_MAX_HEIGHT],
  gap: ["The gap (levels)", ISO_MAX_GAP],
  lift: ["The lift (levels)", ISO_MAX_HEIGHT, 0],
  top: ["The top radius (cells)", ISO_MAX_SPAN, 0],
};

/** Checks the iso lengths `entry` writes among `keys` (the ones its type reads). */
export function isoLengths(
  issues: ArchIssue[],
  entry: Rec,
  keys: ReadonlySet<string>,
  path: string,
): void {
  for (const [key, [what, max, min]] of Object.entries(LENGTHS)) {
    const value = entry[key];
    if (keys.has(key) && typeof value === "number")
      whole(issues, [value], joinPath(path, key), what, max, min);
  }
}

// ── DG-182: pipes ────────────────────────────────────────────────────────────────────

/**
 * A pipe's `path`: at least two cells `[col, row, level]`, each leg changing exactly one of the
 * three (after rounding to whole cells, as it is drawn). Undefined, and not drawn, when the path
 * is too short, a cell is not three numbers, or a leg runs along two axes or none.
 */
export function isoPipePath(
  issues: ArchIssue[],
  value: readonly (readonly number[])[],
  path: string,
): readonly (readonly number[])[] | undefined {
  if (value.length < 2) {
    issues.push(
      issue(
        "bad-element",
        path,
        "A pipe's path needs at least two cells, [[col, row, level], [col, row, level]]; the pipe is not drawn.",
      ),
    );
    return undefined;
  }
  let ok = true;
  const cells = value.map((cell, i) => {
    const point = isoPoint(issues, cell, indexAt(path, i), "point");
    if (!point) ok = false;
    return point?.map((v) => isoWhole(v));
  });
  if (!ok) return undefined;
  for (let i = 1; i < cells.length; i += 1) {
    const a = cells[i - 1]!;
    const b = cells[i]!;
    const moved = [0, 1, 2].filter((k) => a[k] !== b[k]).length;
    if (moved === 1) continue;
    ok = false;
    issues.push(
      issue(
        "bad-element",
        indexAt(path, i),
        moved === 0
          ? `The cell ${list(b)} repeats the one before it; remove it. The pipe is not drawn.`
          : `The leg from ${list(a)} to ${list(b)} runs along ${moved} axes; each leg of a pipe runs along one (column, row or level), so add the corner cell between them. The pipe is not drawn.`,
      ),
    );
  }
  return ok ? value : undefined;
}

const indexAt = (path: string, i: number) => `${path}[${i}]`;

// ── DG-182: face details ─────────────────────────────────────────────────────────────

/** The numbers each preset is written with. */
const DETAIL_BOX: Readonly<
  Record<IllustrationDetailPreset, readonly [number, string]>
> = {
  text: [3, "[u, v, w]"],
  label: [2, "[u, v]"],
  bars: [4, "[u, v, w, h]"],
  spark: [4, "[u, v, w, h]"],
  grille: [4, "[u, v, w, h]"],
  screen: [4, "[u, v, w, h]"],
  ports: [2, "[u, v]"],
  led: [2, "[u, v]"],
  icon: [2, "[u, v]"],
};

/** The whole-number options of a detail: [what, min, max]. */
const DETAIL_COUNTS: Readonly<
  Record<string, readonly [string, number, number]>
> = {
  lines: ["The number of lines", 1, 8],
  gap: ["The line gap (px)", 1, 64],
  pitch: ["The pitch (px)", 1, 64],
  count: ["The number of ports", 1, 16],
  r: ["The radius (px)", 1, 32],
  size: ["The icon size (px)", 8, 256],
};

/** The drawn size `[w, h]` in pixels of a face of an element (its numbers as drawn). */
export function isoFaceSize(
  e: {
    type: IllustrationElementType;
    size?: readonly number[];
    height?: number;
    radius?: number;
  },
  face: IllustrationFace,
): [number, number] {
  const n = (v: number | undefined, fallback: number) =>
    Math.min(ISO_MAX_SPAN, isoWhole(v ?? fallback, 1));
  const [dw, dd] = ISO_DEFAULT_SIZE[e.type] ?? [1, 1];
  const w = n(e.size?.[0], dw);
  const d = n(e.size?.[1], dd);
  const C = ISO_CELL_PX;
  const L = ISO_LEVEL_PX;
  switch (e.type) {
    case "cube": {
      const s = n(e.size?.[0], ISO_DEFAULTS.cube) * C;
      return [s, s];
    }
    case "cylinder": {
      const r = n(e.radius, ISO_DEFAULTS.radius.cylinder ?? 1) * 2 * C;
      return [r, r];
    }
    case "panel":
      return [w * C, d * L];
    case "slab":
      return face === "top"
        ? [w * C, d * C]
        : [(face === "left" ? w : d) * C, ISO_SLAB_PX];
    default: {
      const h =
        Math.min(
          ISO_MAX_HEIGHT,
          isoWhole(e.height ?? ISO_DEFAULTS.blockHeight, 1),
        ) * L;
      return face === "top"
        ? [w * C, d * C]
        : [(face === "left" ? w : d) * C, h];
    }
  }
}

/** The face pixels a detail covers: `[u0, v0, u1, v1]`. */
function detailExtent(
  d: IllustrationDetailSpec,
): [number, number, number, number] {
  const [u, v, w = 0, h = 0] = d.box.map((x) => Math.round(x));
  const pitch = Math.round(d.pitch ?? 10);
  const r = Math.round(d.r ?? 3);
  switch (d.preset) {
    case "label": {
      const size = d.size ?? 12;
      return [
        u!,
        v! - size,
        u! + (d.label?.length ?? 0) * size * 0.55,
        v! + size * 0.2,
      ];
    }
    case "text": {
      const lines = Math.round(d.lines ?? 3);
      return [u!, v!, u! + w, v! + (lines - 1) * Math.round(d.gap ?? 7) + 3];
    }
    case "ports": {
      const count = Math.round(d.count ?? 3);
      return [u! - r, v! - r, u! + (count - 1) * pitch + r, v! + r];
    }
    case "led":
      return [u! - r, v! - r, u! + r, v! + r];
    case "icon": {
      const s = Math.round(d.size ?? 24);
      return [u!, v!, u! + s, v! + s];
    }
    default:
      return [u!, v!, u! + w, v! + h];
  }
}

const isNumberList = (v: unknown): v is number[] =>
  Array.isArray(v) &&
  v.every((x) => typeof x === "number" && Number.isFinite(x));

/** One detail, or undefined (with `bad-element`) when it cannot be drawn. */
function isoDetail(
  issues: ArchIssue[],
  raw: unknown,
  path: string,
): IllustrationDetailSpec | undefined {
  const bad = (at: string, message: string) => {
    issues.push(issue("bad-element", at, message));
    return undefined;
  };
  const presets = ILLUSTRATION_DETAIL_PRESETS.join(", ");
  if (!isRecord(raw))
    return bad(
      path,
      `A detail is a mapping naming one preset (${presets}), as { text: [u, v, w] } or { icon: ${dialectLabel("illustration-icon-name")}, at: [u, v] }.`,
    );
  const named = ILLUSTRATION_DETAIL_PRESETS.filter((p) => p in raw);
  if (named.length !== 1)
    return bad(
      path,
      named.length
        ? `A detail names one preset; this one names ${named.join(" and ")}. Split it into one detail each.`
        : `A detail names one preset: ${presets}.${Object.keys(raw).length ? ` "${Object.keys(raw)[0]}" is not one.` : ""}`,
    );
  const preset = named[0]!;
  const keys = new Set([preset, ...ILLUSTRATION_DETAIL_KEYS[preset]]);
  let ok = true;
  for (const key of Object.keys(raw)) {
    if (keys.has(key)) continue;
    ok = false;
    bad(
      joinPath(path, key),
      key === "fill" || key === "stroke" || key === "colour" || key === "color"
        ? `A detail takes no colour; it is drawn in the house tones${preset === "text" || preset === "spark" || preset === "bars" ? ", with accent for its one highlight" : ""}. Remove "${key}".`
        : `"${key}" is not a key of a ${preset} detail${ILLUSTRATION_DETAIL_KEYS[preset].length ? `; it reads ${ILLUSTRATION_DETAIL_KEYS[preset].join(", ")}` : ""}.`,
    );
  }
  if (!ok) return undefined;
  const [count, form] = DETAIL_BOX[preset];
  const namedAt = preset === "icon" || preset === "label";
  const boxKey = namedAt ? "at" : preset;
  const boxValue = namedAt ? (raw.at ?? [0, 0]) : raw[preset];
  if (
    preset === "label" &&
    (typeof raw.label !== "string" ||
      !raw.label.trim() ||
      raw.label.length > 80)
  )
    return bad(joinPath(path, "label"), "A face label is 1 to 80 characters.");
  const boxPath = joinPath(path, boxKey);
  if (preset === "icon" && (typeof raw.icon !== "string" || !raw.icon))
    return bad(
      joinPath(path, "icon"),
      dialectLabel("illustration-detail-icon"),
    );
  if (!isNumberList(boxValue) || boxValue.length !== count)
    return bad(
      boxPath,
      `A ${preset} detail's ${boxKey} is ${form}, whole pixels on the face.`,
    );
  if (!boxValue.every(Number.isInteger))
    issues.push(
      issue(
        "off-grid",
        boxPath,
        `The detail ${list(boxValue)} is between face pixels; it is drawn at ${list(boxValue.map((v) => isoWhole(v)))}.`,
      ),
    );
  if (count > 2 && boxValue.slice(2).some((v) => v < 0.5))
    return bad(
      boxPath,
      `A ${preset} detail needs a width and height of at least 1 pixel.`,
    );
  const detail: IllustrationDetailSpec = { path, preset, box: boxValue };
  if (preset === "icon") detail.icon = raw.icon as string;
  if (preset === "label") detail.label = raw.label as string;
  for (const key of Object.keys(DETAIL_COUNTS)) {
    if (!keys.has(key) || raw[key] === undefined) continue;
    const value = raw[key];
    const [what, min, max] = DETAIL_COUNTS[key]!;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      bad(
        joinPath(path, key),
        `${what} is a whole number from ${min} to ${max}.`,
      );
      return undefined;
    }
    whole(issues, [value], joinPath(path, key), what, max, min);
    (detail as unknown as Rec)[key] = value;
  }
  if (raw.values !== undefined) {
    const values = raw.values;
    if (
      !isNumberList(values) ||
      values.length < 1 ||
      values.length > 16 ||
      values.some((v) => v < 0 || v > 1)
    )
      return bad(
        joinPath(path, "values"),
        `A ${preset} detail's values are 1 to 16 numbers from 0 to 1.`,
      );
    detail.values = values;
  }
  if (raw.accent !== undefined) {
    const accent = raw.accent;
    if (preset === "bars") {
      const bars = detail.values?.length ?? 4;
      if (
        !Number.isInteger(accent) ||
        (accent as number) < 0 ||
        (accent as number) >= bars
      )
        return bad(
          joinPath(path, "accent"),
          `A bars detail's accent is the index of the one accented bar, 0 to ${bars - 1}.`,
        );
    } else if (accent !== true && accent !== false)
      return bad(
        joinPath(path, "accent"),
        `A ${preset} detail's accent is true (drawn in the accent) or false.`,
      );
    detail.accent = accent as boolean | number;
  }
  return detail;
}

/**
 * An element's `details`: `{ top, left, right }` lists (the faces its type takes), or a list on
 * a panel (its front). Each detail names one preset in whole face pixels; an unknown preset or
 * key is `bad-element` and that detail is not drawn. A detail reaching past its face is an
 * `out-of-range` warning and is drawn where written (a face does not clip).
 */
export function isoDetails(
  issues: ArchIssue[],
  e: {
    type: IllustrationElementType;
    size?: readonly number[];
    height?: number;
    radius?: number;
  },
  value: unknown,
  path: string,
): Partial<Record<IllustrationFace, IllustrationDetailSpec[]>> | undefined {
  const faces = ILLUSTRATION_DETAIL_FACES[e.type] ?? [];
  const out: Partial<Record<IllustrationFace, IllustrationDetailSpec[]>> = {};
  const read = (face: IllustrationFace, items: unknown, at: string) => {
    if (!Array.isArray(items)) {
      issues.push(
        issue("bad-element", at, "The details of a face are a list."),
      );
      return;
    }
    if (items.length > ISO_MAX_DETAILS)
      issues.push(
        issue(
          "out-of-range",
          at,
          `A face takes at most ${ISO_MAX_DETAILS} details; the rest are not drawn.`,
        ),
      );
    const [fw, fh] = isoFaceSize(e, face);
    const list: IllustrationDetailSpec[] = [];
    items.slice(0, ISO_MAX_DETAILS).forEach((item, i) => {
      const detail = isoDetail(issues, item, indexAt(at, i));
      if (!detail) return;
      const [u0, v0, u1, v1] = detailExtent(detail);
      if (u0 < 0 || v0 < 0 || u1 > fw || v1 > fh)
        issues.push({
          ...issue(
            "out-of-range",
            detail.path,
            `This detail reaches past the ${face === "front" ? "front" : `${face} face`} of the ${e.type} (${fw} × ${fh} px; it covers [${u0}, ${v0}] to [${u1}, ${v1}]); it is drawn where written.`,
          ),
          severity: "warning",
        });
      list.push(detail);
    });
    if (list.length) out[face] = list;
  };
  if (e.type === "panel") {
    if (!Array.isArray(value)) {
      issues.push(
        issue(
          "bad-element",
          path,
          "A panel's details are a list, drawn on its front: [{ text: [u, v, w] }, …].",
        ),
      );
      return undefined;
    }
    read("front", value, path);
  } else {
    if (!isRecord(value)) {
      issues.push(
        issue(
          "bad-element",
          path,
          `The details of ${article(e.type)} ${e.type} are a mapping of its faces: { ${faces.join(", ")} }, each a list.`,
        ),
      );
      return undefined;
    }
    for (const [face, items] of Object.entries(value)) {
      const at = joinPath(path, face);
      if (!(faces as readonly string[]).includes(face)) {
        issues.push(
          issue(
            "bad-element",
            at,
            faces.length === 1
              ? `${article(e.type) === "an" ? "An" : "A"} ${e.type} takes details only on its ${faces[0]}.`
              : `"${face}" is not a face of ${article(e.type)} ${e.type}; write ${faces.join(", ")}.`,
          ),
        );
        continue;
      }
      read(face as IllustrationFace, items, at);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

// ── DG-182: the scene ────────────────────────────────────────────────────────────────

const SCENE_KEYS = ["plinth", "grid", "float"];
const PLINTH_KEYS = ["at", "size", "height"];

/**
 * The root `scene` of an iso figure: `{ plinth, grid, float }`. `plinth` is absent or false
 * (none, the default), true (fitted under the elements) or `{ at, size, height }`. An unknown key
 * or a value of the wrong kind is `bad-element` and is not read.
 */
export function isoScene(
  issues: ArchIssue[],
  value: unknown,
  path: string,
): IllustrationSceneSpec {
  const scene: IllustrationSceneSpec = { grid: true, float: true };
  if (!isRecord(value)) {
    issues.push(
      issue(
        "bad-element",
        path,
        "A scene is a mapping: { plinth, grid, float }; write scene: {} for the floor grid and float alone.",
      ),
    );
    return scene;
  }
  for (const key of Object.keys(value)) {
    if (SCENE_KEYS.includes(key)) continue;
    issues.push(
      issue(
        "bad-element",
        joinPath(path, key),
        `"${key}" is not a key of a scene; it reads plinth, grid and float.`,
      ),
    );
  }
  for (const key of ["grid", "float"] as const) {
    const v = value[key];
    if (v === undefined || v === null) continue;
    if (typeof v === "boolean") scene[key] = v;
    else
      issues.push(
        issue(
          "bad-element",
          joinPath(path, key),
          `A scene's ${key} is true (the default) or false.`,
        ),
      );
  }
  const plinth = value.plinth;
  const plinthPath = joinPath(path, "plinth");
  if (plinth === true) scene.plinth = {};
  else if (isRecord(plinth)) {
    const out: IllustrationPlinthSpec = {};
    for (const key of Object.keys(plinth))
      if (!PLINTH_KEYS.includes(key))
        issues.push(
          issue(
            "bad-element",
            joinPath(plinthPath, key),
            `"${key}" is not a key of a plinth; it reads at, size and height.`,
          ),
        );
    if (plinth.at !== undefined) {
      const at = isNumberList(plinth.at)
        ? isoPoint(issues, plinth.at, joinPath(plinthPath, "at"), "position")
        : undefined;
      if (!isNumberList(plinth.at))
        issues.push(
          issue(
            "bad-element",
            joinPath(plinthPath, "at"),
            "A plinth's at is the cell [col, row, level] of its back corner; level is its top, where the figure stands.",
          ),
        );
      if (at) out.at = at;
    }
    if (plinth.size !== undefined) {
      if (isNumberList(plinth.size) && plinth.size.length === 2) {
        whole(
          issues,
          plinth.size,
          joinPath(plinthPath, "size"),
          "The size",
          ISO_MAX_SPAN * 2,
        );
        out.size = plinth.size;
      } else
        issues.push(
          issue(
            "bad-element",
            joinPath(plinthPath, "size"),
            "A plinth's size is [w, d]: its width and depth in cells.",
          ),
        );
    }
    if (plinth.height !== undefined) {
      if (typeof plinth.height === "number") {
        whole(
          issues,
          [plinth.height],
          joinPath(plinthPath, "height"),
          "The height (levels)",
          ISO_MAX_GAP,
        );
        out.height = plinth.height;
      } else
        issues.push(
          issue(
            "bad-element",
            joinPath(plinthPath, "height"),
            "A plinth's height is a whole number of levels (default 1).",
          ),
        );
    }
    scene.plinth = out;
  } else if (plinth !== undefined && plinth !== null && plinth !== false)
    issues.push(
      issue(
        "bad-element",
        plinthPath,
        "A scene's plinth is false (none, the default), true (fitted under the figure) or { at, size, height }.",
      ),
    );
  return scene;
}
