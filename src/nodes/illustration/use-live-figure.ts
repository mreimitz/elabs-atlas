/**
 * DG-474 milestone 5: the figure node's live figure. An illustration file whose body is a figure
 * model (docs/dialect-v2.md §16) is drawn as its still first, as before; on screen the live
 * figure runtime (`src/illustration/live/runtime.mjs`, loaded on demand through `host-load.mjs`)
 * then starts over that still and hides it once its first frame is drawn. When the engine cannot
 * start (no WebGL, a failed load, a model it refuses) the still simply stays, with its own
 * runtime. The canvas and the published viewer draw the same node, so both get it.
 *
 * Never live: in print (`IllustrationPrintContext`), and under `LiveFiguresContext` false, the
 * off-screen canvas a picture is taken from. A picture of a live canvas shows the still
 * (`stillIllustrations`), and so does the browser's print (`illustration-runtime.css`).
 *
 * While live, the still's runtime lets go (`InlineIllustration`'s `covered`): the container is
 * the one focus stop, and focus on the still moves to it. The container carries the canvas's
 * no-drag and no-pan markers, so a drag (and a touch pinch) turns the figure rather than the
 * canvas. A plain wheel still reaches the canvas; a Ctrl+wheel (a trackpad pinch) that the engine
 * took to zoom the figure stops at the container's parent, so the canvas does not zoom too.
 *
 * When the live figure ends while its container has focus (a story step, a changed model, a
 * fallback), the still's runtime takes the focus back (`takeFocus`, called by the node once the
 * still is its focus stop again), so focus never drops to the page.
 *
 * A story step that highlights parts of the figure (`held`) shows the still for that step: the
 * engine has no highlight for an arbitrary part, the still's runtime has. The live figure starts
 * again after the step, without its intro.
 *
 * DG-475: a story scene's drive (`LiveFigureDriveContext`, the canvas scene adapter's) decides
 * whether a live figure may run at all (off stage it is disposed and the still shows; entering
 * again mounts it without its intro) and drives each one it starts from the story's beats.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IllustrationPrintContext } from "../../illustration/inline/inline-illustration";
import { ILLUSTRATION_TOKEN_NAMES } from "../../illustration/inline/sanitise";
import { loadLiveRuntime } from "../../illustration/live/host-load.mjs";
import type { Figure } from "../../illustration/figure/model.d.mts";
import type { FigureDisplay } from "../../illustration/figure/display.d.mts";
import { isShaderStyle } from "../../illustration/figure/display.mjs";
import type { LiveFigureHandle } from "../../illustration/live/runtime.mjs";

/** False: figures below draw their still only (a picture's off-screen canvas). */
export const LiveFiguresContext = createContext(true);

/**
 * DG-476 slice 2: a figure in a shader style on a picture's off-screen canvas, for the engine
 * frame the picture shows in its still's place (`managed/figures/engine-frames.ts`).
 */
export interface FigureFrameEntry {
  /** The still's plate element, sized as the still (5:4, `LIVE_PLATE`). */
  container: HTMLElement;
  /** The still's drawing root; its tokens are the frame's colours. */
  still: SVGSVGElement;
  /** The figure model. */
  model: Readonly<Record<string, unknown>>;
  /** The figure's style (a shader style) and hero drawing. */
  display: Readonly<FigureDisplay>;
  /** The theme the still was drawn in. */
  dark: boolean;
}

/**
 * DG-476 slice 2: where a still-only figure in a shader style says it is there (the picture's
 * off-screen canvas provides it); the returned function takes it back. Absent: nothing is told.
 */
export const FigureFramesContext = createContext<
  ((entry: FigureFrameEntry) => () => void) | null
>(null);

/**
 * DG-475: a story scene's hold on the live figures it shows. Off stage none runs; a figure that
 * starts is attached, so the scene drives it (its host contract), until the returned function
 * is called as it ends.
 */
export interface LiveFigureDrive {
  /** False while the scene is off stage: no live figure runs, the still shows. */
  onStage(): boolean;
  /** Calls `listener` when the stage changes. */
  subscribe(listener: () => void): () => void;
  /**
   * Drives `handle` until the returned function is called. `host`, the live figure's element,
   * then carries the drive's value, read-only, for a reader of the page (`data-figure-progress`,
   * `data-figure-state`; `figure-drive.ts`).
   */
  attach(handle: LiveFigureHandle, host?: HTMLElement): () => void;
}

/** The story scene's drive, or null outside a story scene (the figure plays by itself). */
export const LiveFigureDriveContext = createContext<LiveFigureDrive | null>(
  null,
);

const ALWAYS = () => () => undefined;
const ON_STAGE = () => true;

/**
 * DG-476 slice 3: the engine frames an offline page carries, by figure key
 * (`viewer/figure-frames.ts`). Provided by the offline viewer only: there a figure in a shader
 * style that is not live shows its frame over the still, or, without one, the still with the
 * caption note. Absent (null): any other surface, which shows neither.
 */
export const PublishedFigureFramesContext = createContext<ReadonlyMap<
  string,
  string
> | null>(null);

/**
 * The live figure's host element: 5:4, as the still's plate is, and at least 160 px tall. The
 * engine lays its plate out in the element's own box (its layout size, which the canvas's zoom
 * does not change), and the live drawing matches the still's share of its plate only in such an
 * element (`PLATE_SHARE` in `adapter.mjs`). Any other size keeps the still.
 */
export const LIVE_PLATE = { ratio: 5 / 4, minHeight: 160 } as const;

/** True when an element of this size can hold the live figure (`LIVE_PLATE`, 1 % slack). */
export function livePlateFits(width: unknown, height: unknown): boolean {
  if (typeof width !== "number" || typeof height !== "number") return false;
  if (!(height >= LIVE_PLATE.minHeight)) return false;
  return Math.abs(width / height / LIVE_PLATE.ratio - 1) <= 0.01;
}

/**
 * A Ctrl+wheel (a trackpad pinch) inside `container` that the engine took to zoom the figure goes
 * no further: the canvas around it does not zoom as well. Any other wheel passes on, as before.
 * Listened for on the container's parent, as the wheel bubbles, so it runs after every listener on
 * the container, the engine's included, even one registered again later (a reduced-motion
 * remount).
 */
function zoomKeeper(container: HTMLElement): (event: WheelEvent) => void {
  return (event) => {
    if (
      event.ctrlKey &&
      event.defaultPrevented &&
      container.contains(event.target as Node | null)
    )
      event.stopPropagation();
  };
}

/** The canvas's markers for "a drag here is not the canvas's" (React Flow's class names). */
const NO_CANVAS_GESTURES = ["nodrag", "nopan"] as const;

/**
 * The illustration tokens as the still draws them: each `--token` read from the still's computed
 * style, so `var()` references are already the page's colours (the side tone's `color-mix` with
 * the page's accent in it). A token the still does not set is left out.
 */
export function stillTokens(still: Element): Record<string, string> {
  const computed = still.ownerDocument.defaultView?.getComputedStyle(still);
  const own = (still as Element & ElementCSSInlineStyle).style;
  const out: Record<string, string> = {};
  for (const name of ILLUSTRATION_TOKEN_NAMES) {
    const value =
      computed?.getPropertyValue(`--${name}`).trim() ||
      own?.getPropertyValue(`--${name}`).trim();
    if (value) out[name] = value;
  }
  return out;
}

/** What the still's tokens were drawn for; a new value re-themes a live figure. */
export interface LiveFigureLook {
  dark: boolean;
  tokens: Readonly<Record<string, string>>;
}

export interface UseLiveFigureOptions {
  /** The element that holds the still and becomes the live figure's plate. */
  container: HTMLElement | null;
  /** The still's drawing root (`InlineIllustration`'s `onSvg`). */
  still: SVGSVGElement | null;
  /** The figure model, or undefined for any other body (and a model the dialect refused). */
  model: Readonly<Record<string, unknown>> | undefined;
  /** DG-476: the figure's style and hero drawing (the file's `display`, defaults filled in). */
  display?: Readonly<FigureDisplay>;
  /** The container's accessible name while live. */
  name?: string;
  /** Titles by part id (the illustration file's `parts`). */
  parts?: Readonly<Record<string, { title?: string }>>;
  look: LiveFigureLook | null;
  /** True while a story step highlights parts of this figure: the still shows. */
  held?: boolean;
}

export interface LiveFigureState {
  /** True while the live figure is mounted over the still. */
  live: boolean;
  /** The live figure's active part (walk, pointer or tap), or null. */
  active: string | null;
  /**
   * True once, when the live figure ended while its container had focus: the caller then gives
   * the focus to the still (once the still is its focus stop again). Read it only after `live`
   * became false.
   */
  takeFocus: () => boolean;
}

export function useLiveFigure({
  container,
  still,
  model,
  display,
  name,
  parts,
  look,
  held = false,
}: UseLiveFigureOptions): LiveFigureState {
  const allowed = useContext(LiveFiguresContext);
  const frames = useContext(FigureFramesContext);
  const printing = useContext(IllustrationPrintContext) !== null;
  const drive = useContext(LiveFigureDriveContext);
  const onStage = useSyncExternalStore(
    drive ? drive.subscribe : ALWAYS,
    drive ? drive.onStage : ON_STAGE,
    drive ? drive.onStage : ON_STAGE,
  );
  const enabled = allowed && !printing && !held && onStage;
  // Once the figure has been live, it comes back without its intro (after a story step).
  const shown = useRef(false);
  // A recompile hands a new model object for every edit; only a changed model (or, DG-476, a
  // changed style or hero drawing) starts again.
  const key = useMemo(
    () => (model ? JSON.stringify([model, display ?? null]) : null),
    [model, display],
  );
  const latest = useRef({ model, display, name, parts, look });
  latest.current = { model, display, name, parts, look };
  const handle = useRef<LiveFigureHandle | null>(null);
  const [live, setLive] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  // The live figure ended while its container had focus.
  const focusLost = useRef(false);
  const takeFocus = useCallback(() => {
    const lost = focusLost.current;
    focusLost.current = false;
    return lost;
  }, []);

  useEffect(() => {
    if (!enabled || !container || !still || key === null) return;
    let gone = false;
    let made: LiveFigureHandle | null = null;
    let detach: (() => void) | null = null;
    const keepZoom = zoomKeeper(container);
    let zoomHost: HTMLElement | null = null;
    const letGo = () => {
      if (container === container.ownerDocument.activeElement)
        focusLost.current = true;
      container.classList.remove(...NO_CANVAS_GESTURES);
      zoomHost?.removeEventListener("wheel", keepZoom);
      zoomHost = null;
    };
    const stillShows = () => {
      letGo();
      if (gone) return;
      setLive(false);
      setActive(null);
    };
    loadLiveRuntime().then(
      (runtime) => {
        if (gone) return;
        const now = latest.current;
        made = runtime.startLiveFigure(container, now.model as Figure, {
          tokens: stillTokens(still),
          theme: now.look?.dark ? "dark" : "light",
          ...(now.display ? { display: { ...now.display } } : {}),
          ...(now.name ? { name: now.name } : {}),
          ...(now.parts ? { parts: { ...now.parts } } : {}),
          still,
          ...(shown.current ? { intro: "none" } : {}),
          onActive: (id) => {
            if (!gone) setActive(id);
          },
          // DG-476: a shader style that did not load draws in line; the figure stays live.
          onFallback: (reason) => {
            if (reason !== "style-failed") stillShows();
          },
        });
        handle.current = made;
        // DG-475: the story scene drives it from its first frame (the handle keeps the drive for
        // the mount that follows).
        detach = drive?.attach(made, container) ?? null;
        void made.ready.then((state) => {
          if (gone || state !== "live") return;
          shown.current = true;
          container.classList.add(...NO_CANVAS_GESTURES);
          zoomHost = container.parentElement;
          zoomHost?.addEventListener("wheel", keepZoom);
          // The still's runtime lets go of its focus stop: focus on it moves to the live one.
          const focused = container.ownerDocument.activeElement;
          if (focused && still.contains(focused)) container.focus();
          setLive(true);
        });
      },
      // The runtime did not load: the still stays, with its own runtime.
      () => undefined,
    );
    return () => {
      gone = true;
      letGo();
      detach?.();
      made?.dispose();
      if (handle.current === made) handle.current = null;
      setLive(false);
      setActive(null);
    };
  }, [enabled, container, still, key, drive]);

  useEffect(() => {
    if (!look || !still) return;
    handle.current?.retheme(stillTokens(still), look.dark ? "dark" : "light");
  }, [look, still]);

  // DG-476 slice 2: a still-only figure in a shader style tells the picture it is there, so the
  // picture shows the engine's frame in its still's place.
  const dark = look?.dark ?? null;
  useEffect(() => {
    if (allowed || !frames || !container || !still || dark === null) return;
    const now = latest.current;
    if (!now.model || !now.display || !isShaderStyle(now.display.style)) return;
    return frames({
      container,
      still,
      model: now.model,
      display: now.display,
      dark,
    });
  }, [allowed, frames, container, still, key, dark]);

  return { live, active, takeFocus };
}
