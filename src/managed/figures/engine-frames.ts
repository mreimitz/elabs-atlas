/**
 * DG-476 slice 2: the engine frames of a picture. A figure in a shader style (dots, pencil,
 * walls) on a picture's off-screen canvas draws its still only (`LiveFiguresContext` false) and
 * says it is there (`FigureFramesContext`, collected by `createFrameRegistry`). Before the
 * picture is serialised, `drawEngineFrames` has the live figure engine draw each one at rest, at
 * the request's density (device px per CSS px: a screen's pixel ratio, or 300/96 for paper,
 * longest side within the cap, `frameScale`), and lays the frame over the still as an image, so
 * the picture shows the style wherever it is shown, printed or exported. The still stays under it.
 *
 * Cost: frames are drawn one at a time per page (`oneAtATime`), and the engine's one stage (one
 * WebGL context) is held only while a picture's frames are drawn, then let go, so a page never
 * has more than one context for them. Nothing is stored: the frame lives in the in-memory picture
 * (the figure cache keys it by part, display and density), never in an illustration file.
 *
 * A frame that cannot be drawn (no WebGL, the style's file did not load, the engine failed)
 * leaves the line still and is reported `failed`; one over the budget (`PRINT_BUDGET_BYTES` as
 * PNG) is placed as it is and reported `over-budget`, never reduced. The host decides what to say
 * (`frame-note.ts`).
 */
import {
  stillTokens,
  type FigureFrameEntry,
} from "../../nodes/illustration/use-live-figure";
import type { Figure as FigureModel } from "../../illustration/figure/model.d.mts";
import type { FigureFrameReport } from "./figure-renderer";

/** What `drawEngineFrames` needs of the live figure module (`illustration/live/mount.mjs`). */
export interface FrameEngine {
  loadFigureStyle(
    style: FigureFrameEntry["display"]["style"],
  ): Promise<boolean>;
  mountLiveFigure(
    el: HTMLElement,
    figure: FigureModel,
    options: {
      tokens: Record<string, string>;
      theme?: "light" | "dark";
      display?: Partial<FigureFrameEntry["display"]>;
      reduced?: boolean;
      intro?: "stack" | "draw" | "none";
    },
  ):
    | {
        ok: true;
        style: string;
        printFrame(
          into?: HTMLCanvasElement,
          density?: number,
        ): { canvas: HTMLCanvasElement; width: number; height: number };
        dispose(): void;
      }
    | { ok: false };
  holdStage(): () => void;
  readonly PRINT_BUDGET_BYTES: number;
}

/** The engine, loaded on first use (`load.mjs` keeps it out of every entry chunk). */
async function loadEngine(): Promise<FrameEngine> {
  const { loadLiveFigures } = await import("../../illustration/live/load.mjs");
  return (await loadLiveFigures()) as unknown as FrameEngine;
}

/** Collects the frame entries a picture's canvas announces, in the order they came. */
export function createFrameRegistry() {
  const entries = new Set<FigureFrameEntry>();
  return {
    add(entry: FigureFrameEntry): () => void {
      entries.add(entry);
      return () => {
        entries.delete(entry);
      };
    },
    entries: (): FigureFrameEntry[] => [...entries],
  };
}

let line: Promise<unknown> = Promise.resolve();

/** Runs `work` after every frame batch started before it: one at a time per page. */
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = line.then(work, work);
  line = run.catch(() => undefined);
  return run;
}

const PNG_PREFIX = "data:image/png;base64,";

/** The size in bytes of a base64 PNG data URL's file. */
export function dataUrlBytes(url: string): number {
  const body = url.slice(PNG_PREFIX.length);
  const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
}

/** Lays the frame (`url`) over the entry's still: the picture shows it in the still's place. */
function place(entry: FigureFrameEntry, url: string, style: string) {
  const { container, still } = entry;
  const image = container.ownerDocument.createElement("img");
  image.src = url;
  image.alt = "";
  image.setAttribute("aria-hidden", "true");
  image.dataset.engineFrame = style;
  Object.assign(image.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    display: "block",
  });
  if (!container.style.position) container.style.position = "relative";
  still.style.visibility = "hidden";
  container.append(image);
}

function abortError(): DOMException {
  return new DOMException("The figure was cancelled.", "AbortError");
}

/**
 * One entry's frame, drawn and placed. `mounted` runs once the engine is on its stage, before
 * the mount is let go (the caller holds the stage there for the next entry).
 */
function drawOne(
  engine: FrameEngine,
  entry: FigureFrameEntry,
  density: number,
  mounted: () => void,
  onFrame?: (entry: FigureFrameEntry, url: string) => void,
): FigureFrameReport {
  const style = entry.display.style;
  const failed: FigureFrameReport = { style, state: "failed" };
  const live = engine.mountLiveFigure(
    entry.container,
    entry.model as unknown as FigureModel,
    {
      tokens: stillTokens(entry.still),
      theme: entry.dark ? "dark" : "light",
      display: { ...entry.display },
      reduced: true,
      intro: "none",
    },
  );
  if (!live.ok) return failed;
  mounted();
  let url: string;
  let width: number;
  let height: number;
  try {
    // The style's file is in, so the engine draws it; a mount in line would be no frame of it.
    if (live.style !== style) return failed;
    const frame = live.printFrame(undefined, density);
    ({ width, height } = frame);
    url = frame.canvas.toDataURL("image/png");
    // the frame's canvas lets go of its pixels at once
    frame.canvas.width = 0;
    frame.canvas.height = 0;
  } catch {
    return failed;
  } finally {
    live.dispose();
  }
  if (!url.startsWith(PNG_PREFIX) || url.length <= PNG_PREFIX.length)
    return failed;
  place(entry, url, style);
  onFrame?.(entry, url);
  const bytes = dataUrlBytes(url);
  return {
    style,
    state: bytes > engine.PRINT_BUDGET_BYTES ? "over-budget" : "drawn",
    bytes,
    width,
    height,
  };
}

/**
 * Draws and places the frame of each entry, one at a time, at `density`; resolves with a report
 * per entry, in order. An engine that does not load reports every entry `failed`. `onFrame`
 * (DG-476 slice 3, the offline page's frames) is handed each frame drawn, as its data URL.
 */
export function drawEngineFrames(
  entries: readonly FigureFrameEntry[],
  {
    density,
    signal,
    engine = loadEngine,
    onFrame,
  }: {
    density: number;
    signal: AbortSignal;
    engine?: () => Promise<FrameEngine>;
    onFrame?: (entry: FigureFrameEntry, url: string) => void;
  },
): Promise<FigureFrameReport[]> {
  if (!entries.length) return Promise.resolve([]);
  return oneAtATime(async () => {
    if (signal.aborted) throw abortError();
    let lib: FrameEngine;
    try {
      lib = await engine();
    } catch {
      return entries.map((entry) => ({
        style: entry.display.style,
        state: "failed" as const,
      }));
    }
    const reports: FigureFrameReport[] = [];
    // One stage (one WebGL context) for the batch, let go at its end.
    const held: { release: (() => void) | null } = { release: null };
    try {
      for (const entry of entries) {
        if (signal.aborted) throw abortError();
        const style = entry.display.style;
        const loaded = await lib.loadFigureStyle(style).catch(() => false);
        if (signal.aborted) throw abortError();
        if (!loaded) {
          reports.push({ style, state: "failed" });
          continue;
        }
        reports.push(
          drawOne(
            lib,
            entry,
            density,
            () => {
              held.release ??= lib.holdStage();
            },
            onFrame,
          ),
        );
      }
    } finally {
      held.release?.();
    }
    return reports;
  });
}
