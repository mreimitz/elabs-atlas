/**
 * DG-535: the pen and the eraser of one open editor, React free: the settings of the ink bar, the
 * stroke being drawn, what Smart assist offers for it, and the mark at the pointer. Each has its
 * own channel, so a sample redraws the live stroke and nothing else. The controller owns the
 * gesture and turns a finished stroke into one command; nothing here touches the board's text.
 *
 * The live stroke is drawn in pieces: every `CHUNK` samples become a path that never changes
 * again, and only the piece at the pen is drawn per event. Predicted samples extend that piece
 * and are never kept.
 */
import {
  WHITEBOARD_INK_POINT_LIMIT,
  inkOutline,
  inkReach,
  simplifyInkPoints,
} from "../../spec/whiteboard-ink.mjs";
import {
  INK_WIDTHS,
  assistObject,
  inkObject,
  type InkSample,
  type InkStyle,
} from "../../spec/whiteboard-ink-edit.mjs";
import type { NewObject } from "../../spec/whiteboard-edit.mjs";
import {
  BRUSHES,
  type ColorRole,
  type Point,
  type Rect,
} from "../../spec/whiteboard-source.mjs";

export interface InkSettings extends InkStyle {
  /** Smart assist. */
  readonly assist: boolean;
}

/** The ink bar's swatches: theme roles, so a stroke follows Light and Dark. */
export const INK_COLORS = [
  "ink-1",
  "accent-1",
  "accent-2",
  "positive",
  "negative",
  "caution",
] as const satisfies readonly ColorRole[];

export const INK_DEFAULTS: InkSettings = {
  brush: "pen",
  width: 3,
  color: "ink-1",
  assist: false,
};

/** How long the pointer rests before Smart assist offers a shape. */
export const ASSIST_REST_MS = 400;
/** A resting hand moves this much, in screen pixels. */
export const REST_SLOP = 2;
/** Moving on by more than this, in screen pixels, dismisses the offer. */
export const ASSIST_DISMISS = 8;
/** The eraser's radius, in screen pixels. */
export const ERASER_RADIUS = 8;

const CHUNK = 64;
/** Samples kept while drawing; a full buffer is simplified, and ends the stroke if it stays full. */
const BUFFER = 2 * WHITEBOARD_INK_POINT_LIMIT;

/** One position of a pointer: in board units, in screen pixels, and a pen's pressure. */
export interface PenSample {
  readonly point: Point;
  readonly screen: Point;
  /** Only a pen has one; a mouse and a finger draw at the full width. */
  readonly pressure?: number;
}

export interface LiveInk {
  readonly style: InkStyle;
  /** Finished pieces; a piece never changes. */
  readonly chunks: readonly string[];
  readonly tail: string;
}

export interface AssistOffer {
  readonly kind: "line" | "shape";
  /** The fitted outline, in board units. */
  readonly path: string;
}

/** The mark at the pointer: the pen's dot, or the eraser's ring. */
export interface InkMark {
  readonly kind: "dot" | "ring";
  readonly screen: Point;
  /** In screen pixels. */
  readonly radius: number;
  readonly color: ColorRole;
}

export interface DrawnStroke {
  readonly samples: readonly InkSample[];
  readonly style: InkStyle;
  /** What Smart assist offered when the person let go. */
  readonly fit: AssistOffer["kind"] | null;
}

type Timer = (callback: () => void, ms: number) => () => void;

/** A value with subscribers, in the shape `useSyncExternalStore` takes. */
export class Channel<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  get = (): T => this.value;
  set(next: T): void {
    if (Object.is(next, this.value)) return;
    this.value = next;
    for (const listener of [...this.listeners]) listener();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
}

interface Drawing {
  readonly style: InkStyle;
  readonly assist: boolean;
  samples: InkSample[];
  /** Where the piece at the pen starts in `samples`. */
  tailFrom: number;
  chunks: string[];
  rest: Point;
  /** Samples taken while an offer shows: kept only if the person draws on. */
  held: PenSample[];
}

const sampleOf = ({ point, pressure }: PenSample): InkSample =>
  pressure === undefined ? [point.x, point.y] : [point.x, point.y, pressure];

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export class InkSession {
  readonly settings: Channel<InkSettings>;
  readonly live = new Channel<LiveInk | null>(null);
  readonly offer = new Channel<AssistOffer | null>(null);
  readonly mark = new Channel<InkMark | null>(null);
  private drawing: Drawing | null = null;
  private stopRest: (() => void) | null = null;

  constructor(
    settings: InkSettings = INK_DEFAULTS,
    private save?: (settings: InkSettings) => void,
  ) {
    this.settings = new Channel(settings);
  }

  set(change: Partial<InkSettings>): void {
    const next = { ...this.settings.get(), ...change };
    this.settings.set(next);
    this.save?.(next);
  }

  nextBrush(): void {
    const at = BRUSHES.indexOf(this.settings.get().brush);
    this.set({ brush: BRUSHES[(at + 1) % BRUSHES.length]! });
  }

  /** The width of key `n` (1 to 4). */
  pickWidth(n: number): void {
    const width = INK_WIDTHS[n - 1];
    if (width !== undefined) this.set({ width });
  }

  /** The dot of a pen in range, as wide as its ink will be. */
  hover(screen: Point, scale: number): void {
    const style = this.settings.get();
    this.mark.set({
      kind: "dot",
      screen,
      radius: Math.max(1, inkReach(style) * scale),
      color: style.color,
    });
  }

  eraserAt(screen: Point): void {
    this.mark.set({
      kind: "ring",
      screen,
      radius: ERASER_RADIUS,
      color: "ink-1",
    });
  }

  begin(sample: PenSample, timer: Timer): void {
    this.cancel();
    this.mark.set(null);
    const { assist, ...style } = this.settings.get();
    this.drawing = {
      style,
      assist: assist && style.brush !== "highlighter",
      samples: [sampleOf(sample)],
      tailFrom: 0,
      chunks: [],
      rest: sample.screen,
      held: [],
    };
    this.arm(timer);
    this.draw([]);
  }

  /** Takes the samples since the last event; true when the stroke is at its maximum length. */
  move(
    samples: readonly PenSample[],
    predicted: readonly PenSample[],
    timer: Timer,
  ): boolean {
    const drawing = this.drawing;
    const last = samples.at(-1);
    if (!drawing || !last) return false;
    const moved = apart(last.screen, drawing.rest);
    if (this.offer.get()) {
      drawing.held.push(...samples);
      if (moved <= ASSIST_DISMISS) return false;
      this.offer.set(null);
      samples = drawing.held;
      drawing.held = [];
    }
    if (moved > REST_SLOP) {
      drawing.rest = last.screen;
      this.arm(timer);
    }
    for (const sample of samples) drawing.samples.push(sampleOf(sample));
    if (drawing.samples.length >= BUFFER && this.shorten(drawing)) return true;
    this.draw(predicted);
    return false;
  }

  /** Ends the stroke and hands it over. The drawn line stays until `clear`. */
  finish(): DrawnStroke | null {
    const drawing = this.drawing;
    this.disarm();
    this.drawing = null;
    if (!drawing) return null;
    const fit = this.offer.get()?.kind ?? null;
    this.offer.set(null);
    return { samples: drawing.samples, style: drawing.style, fit };
  }

  /** The line goes: the board draws the stored stroke now. */
  clear(): void {
    this.live.set(null);
  }

  cancel(): void {
    this.disarm();
    this.drawing = null;
    this.offer.set(null);
    this.live.set(null);
  }

  /** Simplifies a full buffer; true when the stroke keeps all the points it may have. */
  private shorten(drawing: Drawing): boolean {
    const points = simplifyInkPoints(drawing.samples);
    this.closePiece(drawing);
    drawing.samples = points as unknown as InkSample[];
    drawing.tailFrom = points.length - 1;
    return points.length >= WHITEBOARD_INK_POINT_LIMIT;
  }

  private closePiece(drawing: Drawing): void {
    const { samples, style, tailFrom } = drawing;
    const piece = samples.slice(tailFrom);
    drawing.chunks = [
      ...drawing.chunks,
      inkOutline(piece, style.brush, style.width),
    ];
    // The next piece starts where this one ends, so the two overlap there.
    drawing.tailFrom = samples.length - 1;
  }

  private draw(predicted: readonly PenSample[]): void {
    const drawing = this.drawing;
    if (!drawing) return;
    const { samples, style } = drawing;
    if (samples.length - drawing.tailFrom > CHUNK) this.closePiece(drawing);
    this.live.set({
      style,
      chunks: drawing.chunks,
      tail: inkOutline(
        [...samples.slice(drawing.tailFrom), ...predicted.map(sampleOf)],
        style.brush,
        style.width,
      ),
    });
  }

  private arm(timer: Timer): void {
    this.disarm();
    if (!this.drawing?.assist) return;
    this.stopRest = timer(() => {
      this.stopRest = null;
      this.suggest();
    }, ASSIST_REST_MS);
  }

  private disarm(): void {
    this.stopRest?.();
    this.stopRest = null;
  }

  /** The pointer rests: the shape the stored stroke would become, if one fits. */
  private suggest(): void {
    const drawing = this.drawing;
    if (!drawing) return;
    const ink = inkObject(drawing.samples, drawing.style);
    const fitted = ink && assistObject(ink);
    if (!fitted) return;
    // The tail loses its prediction: what is offered is what was drawn.
    this.draw([]);
    this.offer.set({
      kind: fitted.type === "connector" ? "line" : "shape",
      path: offerPath(fitted),
    });
  }
}

/** An arrow's head in the preview, in board units. */
const HEAD = 12;

/** The outline of what Smart assist makes. */
export function offerPath(object: NewObject): string {
  if (object.type === "connector") {
    const from = (object.from as { point: Point }).point;
    const to = (object.to as { point: Point }).point;
    const line = `M${from.x} ${from.y} L${to.x} ${to.y}`;
    if (object.arrow !== "end") return line;
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const wing = (turn: number) =>
      `${to.x - HEAD * Math.cos(angle + turn)} ${to.y - HEAD * Math.sin(angle + turn)}`;
    return `${line} M${wing(-0.45)} L${to.x} ${to.y} L${wing(0.45)}`;
  }
  const { x, y, w, h } = object.box as Rect;
  switch (object.shape) {
    case "ellipse":
      return `M${x} ${y + h / 2} A${w / 2} ${h / 2} 0 1 1 ${x + w} ${y + h / 2} A${w / 2} ${h / 2} 0 1 1 ${x} ${y + h / 2} Z`;
    case "triangle":
      return `M${x + w / 2} ${y} L${x + w} ${y + h} L${x} ${y + h} Z`;
    case "diamond":
      return `M${x + w / 2} ${y} L${x + w} ${y + h / 2} L${x + w / 2} ${y + h} L${x} ${y + h / 2} Z`;
    default:
      return `M${x} ${y} H${x + w} V${y + h} H${x} Z`;
  }
}

const STORAGE_KEY = "atlas.whiteboard-ink";

/** What this browser remembers of the ink bar; anything unreadable is the default. */
export function readInkSettings(): InkSettings {
  try {
    const kept: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    if (!kept || typeof kept !== "object") return INK_DEFAULTS;
    const { brush, width, color, assist } = kept as Partial<InkSettings>;
    return {
      brush: BRUSHES.find((known) => known === brush) ?? INK_DEFAULTS.brush,
      width: INK_WIDTHS.find((known) => known === width) ?? INK_DEFAULTS.width,
      color: INK_COLORS.find((known) => known === color) ?? INK_DEFAULTS.color,
      assist: assist === true,
    };
  } catch {
    return INK_DEFAULTS;
  }
}

export function writeInkSettings(settings: InkSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the settings last as long as the page.
  }
}
