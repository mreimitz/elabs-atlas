/**
 * DG-381 (decision D6 of RS-34, accepted by the owner 2026-11-24): the wheel over the slide stage
 * changes scene, one scene per gesture. A gesture is a run of wheel events with no quiet gap
 * longer than `quietMs` between them: one notch of a mouse wheel, or one swipe on a trackpad with
 * the inertia that follows it (a second or more of ever smaller events). The first events of a
 * gesture add up until they reach `threshold` pixels on their main axis; then the gesture moves
 * one scene (down or right: the next, up or left: the previous) and every later event of it, the
 * inertia included, is the pane's but moves nowhere. Only while nothing on the slide is selected;
 * `Ctrl` or `Cmd` with the wheel stays the browser's zoom (and a pinch on a trackpad, which the
 * browser sends as `Ctrl` and the wheel). A wheel event something inside the stage already used
 * (a live figure zooms with it) or one over a field of its own is left alone.
 *
 * Known limit: a second swipe that starts while the first one's inertia is still arriving
 * belongs to the first gesture and moves nothing; a pause ends the gesture.
 *
 * Pure apart from reading the event's target and keeping the gesture between calls, so the
 * division is testable without the pane.
 */
import { OWN_TEXT, type SceneKeyState } from "./scene-keys";

/** Where the wheel changes scene: the slide stage of Edit, Slides. */
export const SCENE_WHEEL_STAGE = '[data-slot="story-slide-stage"]';

export interface SceneWheelEvent {
  deltaX: number;
  deltaY: number;
  /** 0: pixels, 1: lines, 2: pages (`WheelEvent.deltaMode`). */
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  defaultPrevented: boolean;
  /** Milliseconds, as `Event.timeStamp`. */
  timeStamp: number;
  target: EventTarget | null;
}

export interface SceneWheelOptions {
  /** A longer gap between two wheel events ends the gesture. */
  quietMs?: number;
  /** Pixels a gesture travels on its main axis before it moves a scene. */
  threshold?: number;
}

/** Pixels per line and per page when the browser counts the wheel in lines or pages. */
const LINE = 16;
const PAGE = 800;

/**
 * A tracker for one pane: called with each wheel event, it answers the deck position the event
 * moves to, the current position when the event is the pane's but moves nowhere (the rest of a
 * gesture that already moved, a gesture still below the threshold, a gesture at the deck's end),
 * or null when the wheel is not the pane's here (the browser keeps it).
 */
export function createSceneWheel({
  quietMs = 200,
  threshold = 12,
}: SceneWheelOptions = {}) {
  let last = Number.NEGATIVE_INFINITY;
  let travelled = 0;
  let spent = false;
  return (event: SceneWheelEvent, state: SceneKeyState): number | null => {
    if (event.ctrlKey || event.metaKey) return null;
    if (event.defaultPrevented || state.count < 1 || state.selected)
      return null;
    const target = event.target;
    const element =
      target && typeof Element !== "undefined" && target instanceof Element
        ? target
        : null;
    if (!element?.closest(SCENE_WHEEL_STAGE)) return null;
    if ((element as HTMLElement).isContentEditable || element.closest(OWN_TEXT))
      return null;
    const scale =
      event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? PAGE : 1;
    const delta =
      Math.abs(event.deltaY) >= Math.abs(event.deltaX)
        ? event.deltaY * scale
        : event.deltaX * scale;
    if (event.timeStamp - last > quietMs) {
      travelled = 0;
      spent = false;
    }
    last = event.timeStamp;
    if (spent) return state.position;
    travelled += delta;
    if (Math.abs(travelled) < threshold) return state.position;
    spent = true;
    const step = travelled > 0 ? 1 : -1;
    return Math.min(Math.max(state.position + step, 0), state.count - 1);
  };
}
