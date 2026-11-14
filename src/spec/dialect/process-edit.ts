/**
 * DG-94 P4c — the one text edit a process canvas makes: write where one step was dragged. A text
 * edit like every write-back (`write-back.ts`): the step keeps its exact characters, comments,
 * quote and flow or block style, and every other line of the file is untouched. Only the
 * coordinates passed are written; a coordinate the step already has and the drag did not set
 * (the other direction's) stays as written.
 *
 * - The step has a `position:` mapping: the coordinates change (or are added) inside it.
 * - It has none: `position: { x: … }` is added to the step (inside `{ … }` for a flow entry).
 *
 * Every result is parsed again and compared with the original: the data must differ only in that
 * step's `position`. Anything else is refused, as is an unknown step, a non-integer or
 * non-finite coordinate, or text that does not parse; the input is never modified. The switch to
 * `layout: manual` is the caller's (`processPositionEdit`, src/layout/layout-edits.ts), so it lands
 * where the Manual control puts it. React-free.
 */
import { normalizeArch } from "./normalize";
import { parseArchYaml } from "./parse";
import type { ProcStepPosition } from "./types";
import { setEntriesKeys, valueAt, type EntryKeysPatch } from "./write-back";

export type StepPositionResult = { text: string } | { error: string };

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return (
    ak.length === bk.length &&
    ak.every(
      (key) =>
        key in b &&
        deepEqual(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}

const isMap = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const fail = (error: string): StepPositionResult => ({ error });

/**
 * `text` with step `id`'s `position` set to `coords` (integers; each coordinate given is written,
 * the others are kept), or why it cannot be written.
 */
export function setStepPosition(
  text: string,
  id: string,
  coords: ProcStepPosition,
): StepPositionResult {
  const axes = (["x", "y"] as const).filter(
    (axis) => coords[axis] !== undefined,
  );
  if (axes.length === 0) return fail("No coordinate to write.");
  if (axes.some((axis) => !Number.isInteger(coords[axis])))
    return fail("A position is written in whole pixels.");
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return fail("The text is not valid YAML.");
  const process = normalizeArch(raw, sourceMap).ast?.process;
  if (!process) return fail("This file is not a process diagram.");
  const step = process.steps.find((s) => s.id === id);
  if (!step) return fail(`No step has the id "${id}".`);
  const entry = valueAt(raw, step.path);
  if (!isMap(entry)) return fail(`"${id}" is not written as a mapping.`);
  const written = entry.position;
  const patch: Record<string, number> = {};
  for (const axis of axes) patch[axis] = coords[axis]!;
  const patches: EntryKeysPatch[] = isMap(written)
    ? [{ path: `${step.path}.position`, patch }]
    : [{ path: step.path, patch: { position: patch } }];
  const next = setEntriesKeys(text, patches);
  if (next === null) return fail("The step's position could not be written.");

  // Exactly that step's position changed, nothing else.
  const expected = structuredClone(raw) as unknown;
  const target = valueAt(expected, step.path) as Record<string, unknown>;
  target.position = { ...(isMap(written) ? written : {}), ...patch };
  const check = parseArchYaml(next);
  if (check.raw === undefined || !deepEqual(check.raw, expected))
    return fail("Writing the position would change more than that step.");
  return { text: next };
}
