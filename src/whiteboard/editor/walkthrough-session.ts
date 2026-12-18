/**
 * DG-539: the walkthrough while a board is edited, React free. It holds which step is chosen, the
 * words typed into it and the mode in which the canvas picks what a step shows; every change goes
 * through `EditorController.run`, so each is one undo step.
 *
 * Typed words are never lost: `keep` writes them, and everything that leaves a step (another card,
 * closing the tab, a command on the steps) calls it first.
 */
import { MIN_SIZE } from "../../spec/whiteboard-geometry.mjs";
import type { EditResult } from "../../spec/whiteboard-edit.mjs";
import {
  addStep,
  orderSteps,
  removeSteps,
  stepCamera,
  stepViewOf,
  updateStep,
  type WhiteboardStep,
} from "../../spec/whiteboard-steps.mjs";
import type {
  Point,
  Rect,
  StepView,
  WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";
import { Channel } from "../ink/ink-session";
import { visibleRect } from "../board-scope";
import { WALKTHROUGH_LABELS as labels } from "../walkthrough";
import type { EditorController } from "./editor-controller";
import { clickSelection } from "./editor-commands";

export interface WalkState {
  /** The Walkthrough tab shows: the chosen step is outlined on the canvas. */
  readonly open: boolean;
  readonly selected: string | null;
  /** The canvas picks what a step shows: a new one (null), or this one. */
  readonly picking: { readonly step: string | null } | null;
}

/** What is typed into the chosen step and not written yet. */
export interface StepWords {
  readonly title?: string;
  readonly caption?: string;
}

export class WalkthroughSession {
  readonly state = new Channel<WalkState>({
    open: false,
    selected: null,
    picking: null,
  });
  readonly words = new Channel<StepWords | null>(null);

  constructor(private readonly editor: EditorController) {}

  private get board(): WhiteboardBoard | null {
    return this.editor.store.board;
  }

  private get steps(): readonly WhiteboardStep[] {
    return this.board?.steps ?? [];
  }

  private set(next: Partial<WalkState>): void {
    this.state.set({ ...this.state.get(), ...next });
  }

  /** The chosen step, while the board has it. */
  get current(): WhiteboardStep | null {
    const { selected } = this.state.get();
    return this.steps.find(({ id }) => id === selected) ?? null;
  }

  get picking(): boolean {
    return this.state.get().picking !== null;
  }

  /** Picking goes on while the panel is closed: on a narrow board it covers the canvas. */
  setOpen(open: boolean): void {
    if (open === this.state.get().open) return;
    if (!open) this.keep();
    this.set({ open });
  }

  /** Chooses a step and brings what it shows into view. */
  select(id: string | null): void {
    if (id !== this.state.get().selected) {
      this.keep();
      this.endPicking();
      this.set({ selected: id });
    }
    const { board, current } = this;
    if (board && current) this.editor.showRect(stepCamera(board, current));
  }

  // ── Words ────────────────────────────────────────────────────────────────

  type(words: StepWords): void {
    this.words.set({ ...this.words.get(), ...words });
  }

  /** Writes what was typed as one history step; true when the board changed. */
  keep(): boolean {
    const typed = this.words.get();
    this.words.set(null);
    const { current } = this;
    return (
      !!typed &&
      !!current &&
      this.run(
        labels.history.edit,
        updateStep(this.text, current.id, typed, this.options),
      )
    );
  }

  // ── The list ─────────────────────────────────────────────────────────────

  /** What "Add step" would show: the selected cell or objects. */
  private selectedView(): StepView | null {
    const { store } = this.editor;
    const cell = store.getCell();
    return this.board
      ? stepViewOf(this.board, cell ? [cell.cell] : store.getSelection())
      : null;
  }

  /** Whether the selection can be a step's target. */
  get canAdd(): boolean {
    return this.selectedView() !== null;
  }

  /** Adds a step on the selection after the chosen one, and chooses it. */
  add(): boolean {
    const view = this.selectedView();
    return !!view && this.addView(view);
  }

  private addView(view: StepView): boolean {
    this.keep();
    const result = addStep(
      this.text,
      { view, after: this.current?.id },
      this.options,
    );
    if (!this.run(labels.history.add, result)) return false;
    if (result.ok) this.set({ selected: result.ids?.[0] ?? null });
    return true;
  }

  /** Puts a step at `index` of the list as it is without that step. */
  moveTo(id: string, index: number): boolean {
    this.keep();
    const before = this.steps.map((step) => step.id);
    if (!before.includes(id)) return false;
    const ids = before.filter((other) => other !== id);
    ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
    if (ids.every((other, at) => other === before[at])) return false;
    if (
      !this.run(labels.history.order, orderSteps(this.text, ids, this.options))
    )
      return false;
    this.editor.store.setStatus(labels.moved(ids.indexOf(id) + 1, ids.length));
    return true;
  }

  moveBy(id: string, by: -1 | 1): boolean {
    const at = this.steps.findIndex((step) => step.id === id);
    return at >= 0 && at + by >= 0 && this.moveTo(id, at + by);
  }

  /** Removes a step, after the question when other documents show it; chooses its neighbour. */
  remove(id: string): void {
    this.words.set(null);
    this.editor.askRemoval([{ type: "step", id }], () => {
      const at = this.steps.findIndex((step) => step.id === id);
      if (
        at < 0 ||
        !this.run(
          labels.history.remove,
          removeSteps(this.text, [id], this.options),
        )
      )
        return;
      const { steps } = this;
      this.set({ selected: (steps[at] ?? steps[at - 1])?.id ?? null });
    });
  }

  // ── What a step shows ────────────────────────────────────────────────────

  /** "Choose a new target": the selection at once, else the canvas picks. False: it picks. */
  retarget(id: string): boolean {
    this.keep();
    const view = this.selectedView();
    if (view) return this.target(id, view);
    this.pick(id);
    return false;
  }

  private target(id: string, view: StepView): boolean {
    return this.run(
      labels.history.target,
      updateStep(this.text, id, { view }, this.options),
    );
  }

  /** The canvas picks what `step` shows, or (null) an area for a new step. */
  pick(step: string | null): void {
    this.keep();
    // Ends what else the canvas was doing, an earlier pick too.
    this.editor.setTool("select");
    this.set({ picking: { step } });
    this.editor.store.setStatus(step ? labels.choosing : labels.drawing, 0);
  }

  endPicking(): boolean {
    if (!this.picking) return false;
    this.set({ picking: null });
    this.editor.store.setStatus("");
    return true;
  }

  /** The area of a drag; too small a one changes nothing and the canvas goes on picking. */
  takeArea(rect: Rect): boolean {
    const { picking } = this.state.get();
    if (!picking || rect.w < MIN_SIZE || rect.h < MIN_SIZE) return false;
    this.endPicking();
    return picking.step
      ? this.target(picking.step, { rect })
      : this.addView({ rect });
  }

  /** A click: what is under it becomes a chosen step's target. A new area needs a drag. */
  takeAt(point: Point): boolean {
    const { picking } = this.state.get();
    if (!picking?.step || !this.board) return false;
    const view = stepViewOf(this.board, clickSelection(this.board, point).ids);
    if (!view) return false;
    this.endPicking();
    return this.target(picking.step, view);
  }

  /** Enter: what the canvas shows now. */
  takeView(): boolean {
    const size = this.editor.viewport;
    return (
      !!size &&
      this.takeArea(
        visibleRect(this.editor.store.getCamera(), size.width, size.height),
      )
    );
  }

  // ─────────────────────────────────────────────────────────────────────────

  private get text(): string {
    return this.editor.store.text;
  }

  private get options() {
    return this.editor.options();
  }

  private run(label: string, result: EditResult): boolean {
    return this.editor.run(label, result);
  }
}
