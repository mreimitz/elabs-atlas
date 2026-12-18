/**
 * DG-539: where a walkthrough stands while a board is played, React free. The board reader, the
 * editor's preview and a Story scene each make one and hand it to the board's view, which moves the
 * camera to what it says.
 *
 * `step` is null on the overview, before the first step. A person who pans or zooms leaves the
 * step's camera without leaving the step (`exploring`); `back` returns to it.
 */
import { Channel } from "./ink/ink-session";

export interface WalkPosition {
  readonly step: string | null;
  readonly exploring: boolean;
}

export type WalkMove = "next" | "previous" | "first" | "last" | "back";

export class WalkthroughPlayer {
  readonly state = new Channel<WalkPosition>({ step: null, exploring: false });
  private ids: readonly string[] = [];

  constructor(ids: readonly string[] = []) {
    this.ids = ids;
  }

  /** The board's steps in their order. A step that is gone ends the walk on the overview. */
  setSteps(ids: readonly string[]): void {
    this.ids = ids;
    const { step } = this.state.get();
    if (step !== null && !ids.includes(step)) this.set(null);
  }

  get count(): number {
    return this.ids.length;
  }

  /** The step's place in the list, or -1 on the overview. */
  get index(): number {
    const { step } = this.state.get();
    return step === null ? -1 : this.ids.indexOf(step);
  }

  /** Shows the step at `index` (-1: the overview); outside the list it stays where it is. */
  goTo(index: number): void {
    if (index >= -1 && index < this.ids.length)
      this.set(this.ids[index] ?? null);
  }

  /** Shows a step by its ID; false when the board has no such step. */
  show(id: string): boolean {
    if (!this.ids.includes(id)) return false;
    this.set(id);
    return true;
  }

  explore(): void {
    const at = this.state.get();
    if (at.step !== null && !at.exploring)
      this.state.set({ ...at, exploring: true });
  }

  /** Back to the step's own camera. */
  back(): void {
    this.set(this.state.get().step);
  }

  move(move: WalkMove): void {
    if (move === "back") this.back();
    else if (move === "first") this.goTo(0);
    else if (move === "last") this.goTo(this.ids.length - 1);
    else this.goTo(this.index + (move === "next" ? 1 : -1));
  }

  private set(step: string | null): void {
    const at = this.state.get();
    if (at.step !== step || at.exploring)
      this.state.set({ step, exploring: false });
  }
}

/**
 * What a key does to the walkthrough, or null when the board keeps it. The left and right arrows
 * step only while a step's own camera is on screen: on the overview and while exploring they pan,
 * as on a board without steps. Space, Page Up, Page Down, Home and End always step.
 */
export function walkKey(
  key: string,
  { step, exploring }: WalkPosition,
): WalkMove | null {
  const arrows = step !== null && !exploring;
  switch (key) {
    case " ":
    case "PageDown":
      return "next";
    case "PageUp":
      return "previous";
    case "ArrowRight":
      return arrows ? "next" : null;
    case "ArrowLeft":
      return arrows ? "previous" : null;
    case "Home":
      return "first";
    case "End":
      return "last";
    case "Escape":
      return exploring ? "back" : null;
    default:
      return null;
  }
}

/** Screen pixels before a finger's drag on a step is told apart from a tap. */
const DECIDE_PX = 10;
/** The shortest drag that turns the step. */
const SWIPE_PX = 48;

/** A finger's drag on a step: undecided, across (a swipe, the board stays) or along (a pan). */
export function dragKind(dx: number, dy: number): "tap" | "swipe" | "pan" {
  if (Math.hypot(dx, dy) < DECIDE_PX) return "tap";
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? "swipe" : "pan";
}

/** The step a finished swipe asks for. */
export function swipeMove(dx: number): WalkMove | null {
  if (Math.abs(dx) < SWIPE_PX) return null;
  return dx < 0 ? "next" : "previous";
}
