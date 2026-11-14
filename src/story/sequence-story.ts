/**
 * DG-92 — stories over a sequence diagram. React-free.
 *
 * - `resolveSequenceStory` builds the `ResolvedStory` the step player and camera already read,
 *   from the compiled sequence scene: an authored `story` steps through its participant and
 *   message targets in written order; without one, the messages that carry `step:` form the
 *   implicit walk-through, one step per number in ascending order (as for architecture flows).
 *   Target ids were checked by the dialect (`unknown-story-target`, validate-sequence.ts), so an
 *   id the scene does not hold is skipped here, never reported twice.
 * - `sequenceStepFrame` is the box the story camera frames for a step: the row bands of the
 *   step's messages (each message's arrow, label and self loop), so the camera shows the message
 *   rather than the whole height of its lifelines. `null` when the step names no laid-out
 *   message (a participant-only step frames its participants, as before).
 */
import type { ArchDiagram } from "../spec/dialect/types";
import type { FlowSpec } from "../spec/flow-spec/types";
import {
  SEQ_MESSAGE_TYPE,
  SEQ_PARTICIPANT_TYPE,
  type SeqMessageData,
  type SeqMessageGeometry,
  type SeqParticipantData,
} from "../spec/flow-spec/sequence";
import type { ResolvedStory, ResolvedStoryStep } from "./types";

/** The step player's default length of one step, as for architecture stories. */
const DEFAULT_DURATION = 8;

export function resolveSequenceStory(
  ast: ArchDiagram,
  spec: FlowSpec,
): ResolvedStory {
  const titles = new Map(
    spec.nodes
      .filter((n) => n.type === SEQ_PARTICIPANT_TYPE)
      .map((n) => [n.id, (n.data as SeqParticipantData).title ?? n.id]),
  );
  const messages = spec.edges
    .filter((e) => e.type === SEQ_MESSAGE_TYPE)
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      data: e.data as SeqMessageData,
    }))
    .sort((a, b) => a.data.index - b.data.index);
  const byId = new Map(messages.map((m) => [m.id, m]));
  const step = (
    id: string,
    title: string,
    duration = DEFAULT_DURATION,
  ): ResolvedStoryStep => ({
    id,
    title,
    duration,
    // A message sits in one row: frame it, never pan along its arrow.
    camera: "fit",
    nodeIds: [],
    edgeIds: [],
    callouts: [],
    follow: [],
  });
  const addMessage = (into: ResolvedStoryStep, id: string) => {
    const message = byId.get(id);
    if (!message) return false;
    into.edgeIds.push(id);
    into.follow.push({ edgeId: id, reverse: false });
    into.nodeIds.push(message.source, message.target);
    return true;
  };
  const steps: ResolvedStoryStep[] = [];
  if (ast.story) {
    for (const [index, authored] of ast.story.steps.entries()) {
      const into = step(`story:${index}`, authored.title, authored.duration);
      if (authored.text !== undefined) into.text = authored.text;
      for (const target of authored.targets)
        if (!addMessage(into, target) && titles.has(target))
          into.nodeIds.push(target);
      for (const callout of authored.callouts) {
        if (!titles.has(callout.at)) continue;
        into.nodeIds.push(callout.at);
        into.callouts.push({ at: callout.at, text: callout.text });
      }
      steps.push(into);
    }
  } else {
    const grouped = new Map<number, typeof messages>();
    for (const message of messages)
      if (message.data.step !== undefined)
        grouped.set(message.data.step, [
          ...(grouped.get(message.data.step) ?? []),
          message,
        ]);
    for (const [number, group] of [...grouped].sort(([a], [b]) => a - b)) {
      const into = step(
        `step:${number}`,
        group
          .map(
            (m) =>
              m.data.label ??
              `${titles.get(m.source) ?? m.source} → ${titles.get(m.target) ?? m.target}`,
          )
          .join("; "),
      );
      for (const message of group) addMessage(into, message.id);
      steps.push(into);
    }
  }
  for (const entry of steps) {
    // The message row can be far below its headers. Preserve their authored labels in the
    // fixed caption without shrinking the message to fit the entire preceding lifeline.
    const selected = new Set(entry.nodeIds);
    entry.context = [
      {
        label: "Participants",
        items: [...titles]
          .filter(([id]) => selected.has(id))
          .map(([, title]) => title),
      },
    ];
    entry.nodeIds = [...new Set(entry.nodeIds)];
    entry.edgeIds = [...new Set(entry.edgeIds)];
  }
  return { explicit: ast.story !== undefined, steps, issues: [] };
}

export interface StoryFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Horizontal room kept beside a framed message, so its lifelines and bar edges stay in view. */
const FRAME_SIDE = 48;

/** A callout pin (`StoryCallouts`), in flow pixels: a 24 px mark over a 12 px stem. */
export const CALLOUT_PIN_HEIGHT = 36;
export const CALLOUT_PIN_HALF_WIDTH = 12;
/** Room the camera keeps beside a pin. */
const PIN_CLEARANCE = 16;

/**
 * The flow-coordinate box of the laid-out message rows among `edgeIds` (see the file header),
 * or `null` when none of them carries a sequence route.
 */
export function sequenceStepFrame(
  edgeIds: readonly string[],
  edges: readonly { id: string; data?: Record<string, unknown> }[],
): StoryFrame | null {
  const wanted = new Set(edgeIds);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const edge of edges) {
    if (!wanted.has(edge.id)) continue;
    const route = edge.data?.route as
      Partial<Omit<SeqMessageGeometry, "id" | "index">> | undefined;
    if (
      !route ||
      typeof route.rowTop !== "number" ||
      typeof route.rowBottom !== "number" ||
      !Array.isArray(route.points)
    )
      continue;
    for (const point of route.points) {
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
    }
    if (route.labelBox) {
      left = Math.min(left, route.labelBox.x);
      right = Math.max(right, route.labelBox.x + route.labelBox.width);
    }
    top = Math.min(top, route.rowTop);
    bottom = Math.max(bottom, route.rowBottom);
  }
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  return {
    x: left - FRAME_SIDE,
    y: top,
    width: right - left + 2 * FRAME_SIDE,
    height: bottom - top,
  };
}

/**
 * The box the story camera frames for a sequence step: the step message rows
 * (`sequenceStepFrame`) and, when the step has callouts, every pin, which stands on its
 * participant lifeline just above those rows, wherever that column is. `pinX` is the lifeline x
 * of a callout participant (undefined when it is not drawn). `null` without a laid-out message.
 */
export function sequenceCameraFrame(
  step: Pick<ResolvedStoryStep, "edgeIds" | "callouts">,
  edges: readonly { id: string; data?: Record<string, unknown> }[],
  pinX: (id: string) => number | undefined,
): StoryFrame | null {
  const rows = sequenceStepFrame(step.edgeIds, edges);
  if (!rows || step.callouts.length === 0) return rows;
  let left = rows.x;
  let right = rows.x + rows.width;
  for (const callout of step.callouts) {
    const x = pinX(callout.at);
    if (x === undefined) continue;
    left = Math.min(left, x - CALLOUT_PIN_HALF_WIDTH - PIN_CLEARANCE);
    right = Math.max(right, x + CALLOUT_PIN_HALF_WIDTH + PIN_CLEARANCE);
  }
  return {
    x: left,
    y: rows.y - CALLOUT_PIN_HEIGHT,
    width: right - left,
    height: rows.height + CALLOUT_PIN_HEIGHT,
  };
}
