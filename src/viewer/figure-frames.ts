/**
 * DG-476 slice 3 (lead decision 2026-12-19, option A): the engine frames an offline page carries.
 * At publish time each figure in a shader style (dots, pencil, walls) is drawn once by the live
 * figure engine at paper density (`PAPER_DENSITY`) and embedded as a PNG data URL, keyed by the
 * figure's content (`figureFrameKey`: its model and display), in the page's own JSON element
 * (`FIGURE_FRAMES_ELEMENT`), beside the snapshot and outside its size limit. A reader whose
 * browser cannot run the live figure (no WebGL) sees that frame over the line still.
 *
 * The page stays bounded: one frame is at most `FIGURE_FRAME_CAP` (the engine's per-frame budget,
 * 50 MB) and the page's frames together at most `FIGURE_FRAME_PAGE_BUDGET` (20 MB). Frames are
 * taken in reading order until the page budget is used; every figure past it, and every frame
 * that failed or came out over the cap, is left out (`FrameBudget`), and its figure keeps the
 * line still with the caption note. A line or accent figure has no frame.
 *
 * React-free: the publisher, the page writer and the viewer share it.
 */

/** The id of the page's JSON element holding the frames. */
export const FIGURE_FRAMES_ELEMENT = "atlas-figure-frames";
/** One frame's most bytes (as PNG): the engine's `PRINT_BUDGET_BYTES`. */
export const FIGURE_FRAME_CAP = 50 * 1024 * 1024;
/** All of a page's frames together, in bytes (as PNG). */
export const FIGURE_FRAME_PAGE_BUDGET = 20 * 1024 * 1024;

const PNG_PREFIX = "data:image/png;base64,";
const KEY = /^f[0-9a-f]{14}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** A page's frames: figure key to PNG data URL. */
export type FigureFrames = Readonly<Record<string, string>>;

/** Why a frame is not in the page. */
export type FrameLeftOutReason =
  "draw-failed" | "over-50MB" | "over-page-budget";

/** What the publish result says about frames left out. */
export interface FramesLeftOut {
  count: number;
  reasons: Partial<Record<FrameLeftOutReason, number>>;
}

/** What the author is told about frames left out (the publish message's description). */
export const FRAMES_LEFT_OUT_LABELS = {
  reasons: {
    "over-page-budget": "the page's 20 MB for style images is used up",
    "draw-failed": "the style could not be drawn",
    "over-50MB": "the style image would be over 50 MB",
  } satisfies Record<FrameLeftOutReason, string>,
  summary: (count: number, reasons: string) =>
    `${count} ${count === 1 ? "figure shows" : "figures show"} a line drawing without WebGL: ${reasons}.`,
};

/** The sentence for the frames left out of a page; null when none were. */
export function framesLeftOutText(
  leftOut: FramesLeftOut | undefined,
): string | null {
  if (!leftOut?.count) return null;
  const order: FrameLeftOutReason[] = [
    "over-page-budget",
    "draw-failed",
    "over-50MB",
  ];
  const said = order
    .filter((reason) => leftOut.reasons[reason])
    .map(
      (reason) =>
        `${FRAMES_LEFT_OUT_LABELS.reasons[reason]} (${leftOut.reasons[reason]})`,
    );
  return FRAMES_LEFT_OUT_LABELS.summary(leftOut.count, said.join("; "));
}

/** 53-bit string hash (cyrb53), as 14 hex digits. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const value = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return value.toString(16).padStart(14, "0");
}

/**
 * The key of a figure's frame: its model and display, as the compile gives them. The publisher
 * and the viewer compile the same text, so they reach the same key.
 */
export function figureFrameKey(model: unknown, display: unknown): string {
  return `f${hash53(JSON.stringify([model, display]))}`;
}

/** The size in bytes of a base64 PNG data URL's file. */
export function pngDataUrlBytes(url: string): number {
  const body = url.slice(PNG_PREFIX.length);
  const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
}

/** A frame the publisher drew, or tried to. */
export type FrameCandidate =
  | { key: string; state: "drawn"; url: string }
  | { key: string; state: "failed" };

/**
 * The page's frame budget, offered frames in reading order. A frame is taken while it fits; the
 * first one that does not fit uses the budget up, and every later one is left out too, whatever
 * its size, so the frames a page has are the first ones a reader meets.
 */
export class FrameBudget {
  readonly frames: Record<string, string> = {};
  private readonly reasons: Partial<Record<FrameLeftOutReason, number>> = {};
  private count = 0;
  private used = 0;
  private full = false;
  private readonly seen = new Set<string>();

  constructor(
    private readonly budget = FIGURE_FRAME_PAGE_BUDGET,
    private readonly cap = FIGURE_FRAME_CAP,
  ) {}

  /** True once a frame did not fit: no later frame is drawn. */
  get exhausted(): boolean {
    return this.full;
  }

  /** True when the key was offered before (one frame per key). */
  has(key: string): boolean {
    return this.seen.has(key);
  }

  private leaveOut(reason: FrameLeftOutReason) {
    this.count += 1;
    this.reasons[reason] = (this.reasons[reason] ?? 0) + 1;
  }

  /** Offers a frame; the reason it is left out, or null when it is taken. */
  offer(candidate: FrameCandidate): FrameLeftOutReason | null {
    if (this.seen.has(candidate.key))
      return Object.hasOwn(this.frames, candidate.key) ? null : "draw-failed";
    this.seen.add(candidate.key);
    if (this.full) return this.reject("over-page-budget");
    if (candidate.state !== "drawn" || !validFrameUrl(candidate.url))
      return this.reject("draw-failed");
    const bytes = pngDataUrlBytes(candidate.url);
    if (bytes > this.cap) return this.reject("over-50MB");
    if (this.used + bytes > this.budget) {
      this.full = true;
      return this.reject("over-page-budget");
    }
    this.used += bytes;
    this.frames[candidate.key] = candidate.url;
    return null;
  }

  /** A figure past the budget, never drawn. */
  skip(key: string): void {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.leaveOut("over-page-budget");
  }

  private reject(reason: FrameLeftOutReason): FrameLeftOutReason {
    this.leaveOut(reason);
    return reason;
  }

  /** The count and reasons of the frames left out. */
  leftOut(): FramesLeftOut {
    return { count: this.count, reasons: { ...this.reasons } };
  }
}

function validFrameUrl(url: unknown): url is string {
  return (
    typeof url === "string" &&
    url.startsWith(PNG_PREFIX) &&
    url.length > PNG_PREFIX.length &&
    BASE64.test(url.slice(PNG_PREFIX.length))
  );
}

/**
 * Checks a page's frames: a plain object of keys to PNG data URLs, each within the cap, all
 * within the page budget. Throws on anything else; the publisher never writes such a page.
 */
export function validateFigureFrames(
  value: unknown,
  budget = FIGURE_FRAME_PAGE_BUDGET,
  cap = FIGURE_FRAME_CAP,
): asserts value is FigureFrames {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw new Error("The page's figure frames are invalid.");
  let total = 0;
  for (const [key, url] of Object.entries(value)) {
    if (!KEY.test(key) || !validFrameUrl(url))
      throw new Error("The page's figure frames are invalid.");
    const bytes = pngDataUrlBytes(url);
    if (bytes > cap)
      throw new Error("A figure frame is over the size a frame may have.");
    total += bytes;
    if (total > budget)
      throw new Error("The page's figure frames are over its budget.");
  }
}

/**
 * The frames of the page `doc`, read from its JSON element; an empty map when it has none, or
 * when they are not valid (every shader figure then keeps its line still, with the note).
 */
export function readFigureFrames(
  doc: Pick<Document, "getElementById">,
): ReadonlyMap<string, string> {
  const source = doc.getElementById(FIGURE_FRAMES_ELEMENT)?.textContent;
  if (!source) return new Map();
  try {
    const value: unknown = JSON.parse(source);
    validateFigureFrames(value);
    return new Map(Object.entries(value));
  } catch {
    return new Map();
  }
}
