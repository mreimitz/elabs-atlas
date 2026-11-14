/**
 * DG-286 M3 — the element edit modal's delete for a process diagram: a lane, phase, step or next
 * edge, with what goes with it. A text edit like every write-back (`write-back.ts`): comments,
 * quotes and key order outside the removed entries stay; `null` when the target is not there or
 * a removal cannot be exact, and then nothing is written. React-free.
 *
 * - A lane or phase takes the steps that name it (`lane:` / `phase:`), as a zone takes what is
 *   inside it: with lanes or phases declared, a step without one is not valid.
 * - A step takes the next edges to or from it.
 * - An annotation that explains only steps that go, goes too; one that explains others as well
 *   loses only those names from its `at` (a block list item by item, a flow list `[a, b]`
 *   rewritten with the names that stay).
 */
import type { ProcessSpec } from "./types";
import { removeEntries, setEntryKeys } from "./write-back";

/** What a process delete removes. */
export interface ProcessDelete {
  /** A lane's or phase's id. */
  lane?: string;
  phase?: string;
  /** A step's or next edge's path (`steps[3]`, `next[0]`). */
  step?: string;
  next?: string;
}

/** What goes with a process delete, counted (the target itself not included). */
export interface ProcessDeletePlan {
  /** Entry paths removed, the target's own included. */
  removed: string[];
  /** Annotations that keep explaining other steps: their lost `at` items, and what stays. */
  trimmed: { path: string; links: string[]; at: string[] }[];
  /** Steps in a deleted lane or phase. */
  steps: number;
  /** Next edges to or from a deleted step. */
  next: number;
  /** Annotations left with no step to explain. */
  annotations: number;
}

/** The removals of a delete; `null` when the target is not there. */
export function planProcessDelete(
  process: ProcessSpec,
  target: ProcessDelete,
): ProcessDeletePlan | null {
  const removed = new Set<string>();
  /** The ids of the steps that go. */
  const doomed = new Set<string>();
  let steps = 0;
  for (const key of ["lane", "phase"] as const) {
    const id = target[key];
    if (id === undefined) continue;
    const bands = key === "lane" ? process.lanes : process.phases;
    const own = bands.find((band) => band.id === id);
    if (!own) return null;
    removed.add(own.path);
    for (const step of process.steps) {
      if (step[key] !== id || removed.has(step.path)) continue;
      removed.add(step.path);
      doomed.add(step.id);
      steps += 1;
    }
  }
  if (target.step !== undefined) {
    const step = process.steps.find((s) => s.path === target.step);
    if (!step) return null;
    removed.add(step.path);
    doomed.add(step.id);
  }
  if (target.next !== undefined) {
    if (!process.next.some((edge) => edge.path === target.next)) return null;
    removed.add(target.next);
  }
  let next = 0;
  for (const edge of process.next) {
    if (removed.has(edge.path)) continue;
    if (!doomed.has(edge.from) && !doomed.has(edge.to)) continue;
    removed.add(edge.path);
    next += 1;
  }
  let annotations = 0;
  const trimmed: ProcessDeletePlan["trimmed"] = [];
  for (const step of process.steps) {
    if (removed.has(step.path) || step.at === undefined) continue;
    const lost = step.at.filter((link) => doomed.has(link.id));
    if (lost.length === 0) continue;
    if (lost.length === step.at.length) {
      removed.add(step.path);
      annotations += 1;
      continue;
    }
    trimmed.push({
      path: step.path,
      links: lost.map((link) => link.path),
      at: step.at.filter((link) => !doomed.has(link.id)).map((link) => link.id),
    });
  }
  return { removed: [...removed], trimmed, steps, next, annotations };
}

/** A delete plan applied to the text; `null` when a removal cannot be exact. */
export function applyProcessDelete(
  text: string,
  plan: ProcessDeletePlan,
): string | null {
  // A block list loses its items in place; a flow list (`at: [a, b]`) has no item lines to
  // remove, so it is written again with the names that stay.
  const inPlace = removeEntries(text, [
    ...plan.removed,
    ...plan.trimmed.flatMap((item) => item.links),
  ]);
  if (inPlace !== null) return inPlace;
  let next: string | null = text;
  for (const item of plan.trimmed) {
    next = setEntryKeys(next, item.path, { at: item.at });
    if (next === null) return null;
  }
  return removeEntries(next, plan.removed);
}
