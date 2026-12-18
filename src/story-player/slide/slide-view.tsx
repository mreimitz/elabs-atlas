/**
 * DG-223a: `SlideStage` and `SlideView`, the slide scene's React view over the shipped static
 * renderer. Each slide is the renderer's own markup (`renderSlide`, the same function the
 * no-script export and the template preview use), so Present, Explore and export draw one
 * thing (RS-26 study 10, P15 as amended 2026-11-06: reveal.js is not used).
 *
 * - The slides sit in a shadow root with the shipped layered stylesheet plus the player's
 *   engine CSS (`slide-motion.ts`): the app's own cascade layers and utilities cannot reach the
 *   slide, and the slide's layers cannot reach the app.
 * - The canvas is the manifest's (`canvas.width` × `canvas.height`, 1920 × 1080 for the
 *   corporate template, P30), scaled as a whole to the stage's width.
 * - The stage takes `index` and `beat` from its caller and binds no key, pointer or gesture:
 *   the navigation controller (DG-289) owns every one. It draws no controls and no progress bar.
 * - Author links (`a[href]`) in the live slide stay clickable but leave the Tab order
 *   (`tabindex="-1"`): Tab never walks into a slide, so focus stays where the controller put it.
 *   DG-370: a scene link (linked words or a linked element, `data-link-scene`, and an element
 *   linked to a web address, `data-link-url`) on the presented slide in Present joins the Tab
 *   order (`markSlideLinks`, `chrome/slide-links.ts`): following it is a navigation step the player
 *   takes (`bindSlideLinks`), so it must be reachable without a pointer.
 * - `mode="render"` is the option for renders (thumbnails, PNG, the audience copy of a capture):
 *   no motion at all; `mode="present"` plays the template's transitions, entrances and
 *   auto-animate, each off under the reduced-motion setting.
 * - DG-225's editor seam: `options.annotate` reaches the renderer (extra `data-*` and classes per
 *   node), `onCanvas` hands the caller the presented slide's canvas and its scale, and `overlay`
 *   draws the caller's own layer over the slide in the same box. Absent, the stage is unchanged.
 * - `plainHeadings` (the print page, DG-226): the slide's own headings lose their heading role
 *   (`role="presentation"`), so a printed sheet's PDF outline holds only the print page's own
 *   headings. Off by default: Present and Explore keep the slide's headings.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import {
  presentationStylesheet,
  renderSlide,
  type RenderSlideOptions,
} from "../../../server/managed/story-render.mjs";
import {
  templateVocabulary,
  type TemplateManifest,
} from "../../../server/managed/story-template.mjs";
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import { prefersReducedMotion } from "../../motion";
import {
  contentThemeRoot,
  resolveContentTheme,
  type ContentThemeInput,
} from "../../themes/content-root.mjs";
import { useThemeTypefaces } from "../../design/theme-typefaces-client";
import type { DeckSlide, SlideTransition } from "./slide-deck";
import {
  DEFAULT_BUILD_SPEEDS,
  SLIDE_MOTION,
  buildTimingAttributes,
  slidePlayerCss,
  type BuildSpeeds,
} from "./slide-motion";
import { pairScenes } from "../stage/scene-elements";
import { playMorph, type StageSpeeds } from "../stage/scene-stage";
import { attachLiveEmbeds, type LiveEmbedMount } from "./slide-live-embed";
import { markSlideLinks } from "../chrome/slide-links";
import { applySlideStep } from "./slide-stepper";
import { clampBeat } from "./slide-steps";
import "./slide-fonts";

/**
 * The renderer options a caller may pass; the stage sets the page number and the vocabulary
 * itself. `annotate` passes through (DG-225: the slide editor marks the nodes it edits).
 */
export type SlideRenderOptions = Omit<
  RenderSlideOptions,
  "number" | "vocabulary"
>;

export type SlideStageMode = "present" | "render";

export interface SlideStageProps {
  /** The presented slides (`deckSlides`). */
  deck: readonly DeckSlide[];
  manifest: TemplateManifest;
  /** The presented slide, an index into `deck`. */
  index: number;
  /** DG-324: the story's resolved theme; absent, the corporate default. */
  contentTheme?: ContentThemeInput | null;
  /** The beat of that slide (0: the opening). */
  beat: number;
  options?: SlideRenderOptions;
  /** `render`: no motion (renders and captures); `present` (default): the template's motion. */
  mode?: SlideStageMode;
  /** The stage's accessible name; default the slide's title and position. */
  label?: string;
  /** The host takes programmatic focus (`tabindex="-1"`), as a scene adapter's focus target. */
  focusable?: boolean;
  /** The slide's own headings drop their heading role (print sheets: outline headings only). */
  plainHeadings?: boolean;
  /**
   * DG-224: mounts the real canvas of a live diagram embed (`liveCanvasMount`,
   * `managed/figures/live-canvas-mount.tsx`) on the presented slide in Present; keep it stable between renders.
   * Absent, or null for an embed: the drawn picture pans and zooms (`attachLiveEmbed`).
   */
  live?: LiveEmbedMount;
  /**
   * DG-225: called with the presented slide's canvas (`.sv-canvas`, in the stage's shadow root,
   * drawn at the template's size) and the scale from canvas pixels to screen pixels: on mount,
   * whenever the scale or the presented slide changes, and with `(null, scale)` on unmount.
   * A canvas point (x, y) sits at (x × scale, y × scale) from the stage's top-left corner.
   */
  onCanvas?: (canvas: HTMLElement | null, scale: number) => void;
  /**
   * DG-225: the caller's layer over the slide, in the stage's box (absolutely positioned,
   * `inset: 0`, not clipped). It stays in the page's DOM (slotted into the shadow root), so the
   * app's styles and focus order apply. The layer takes no pointer events; a child that needs
   * them sets `pointer-events: auto` itself.
   */
  overlay?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/** The canvas size of a template (P30), 1920 × 1080 when the manifest gives none. */
export function canvasOf(manifest: TemplateManifest): {
  width: number;
  height: number;
} {
  const canvas = (
    manifest as { canvas?: { width?: unknown; height?: unknown } }
  ).canvas;
  const width = Number(canvas?.width);
  const height = Number(canvas?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? width : 1920,
    height: Number.isFinite(height) && height > 0 ? height : 1080,
  };
}

/** The plain title of a compiled slide (its `title` region), or null. */
export function slideTitle(slide: PresentationTreeNode): string | null {
  const regions = Array.isArray(slide.regions)
    ? (slide.regions as { name?: string; nodes?: PresentationTreeNode[] }[])
    : [];
  const heading = regions.find((r) => r.name === "title")?.nodes?.[0];
  const segments = Array.isArray(heading?.segments)
    ? (heading.segments as { text?: unknown }[])
    : [];
  const text = segments
    .map((s) => (typeof s.text === "string" ? s.text : ""))
    .join("")
    .trim();
  return text || null;
}

/** The design's build speeds (`motion.speeds`), or the section 1 defaults (DG-368). */
export function designSpeeds(manifest: TemplateManifest): BuildSpeeds {
  const motion = (manifest as { motion?: { speeds?: unknown } }).motion;
  const speeds = motion?.speeds as Partial<Record<string, unknown>> | undefined;
  const pick = (name: keyof BuildSpeeds) => {
    const ms = Number(speeds?.[name]);
    return Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_BUILD_SPEEDS[name];
  };
  return { fast: pick("fast"), base: pick("base"), slow: pick("slow") };
}

/**
 * DG-520: a search's marks inside the stage (`src/shell/find-marks/`). The page's
 * `::highlight()` rules (`src/index.css`) do not reach a shadow tree, so the stage carries the
 * same two; their colours are the page's theme values, which the host passes down.
 */
export const SLIDE_FIND_MARK_CSS = `::highlight(atlas-find) {
  background-color: var(--highlight);
  color: var(--highlight-foreground);
}
::highlight(atlas-find-current) {
  background-color: var(--highlight-active);
  color: var(--highlight-active-foreground);
}`;

const stylesheets = new WeakMap<TemplateManifest, string>();
/**
 * The shipped layered stylesheet with the player's CSS in its engine layer, one per manifest,
 * then a search's marks (DG-520).
 */
export function slideStageStylesheet(manifest: TemplateManifest): string {
  let css = stylesheets.get(manifest);
  if (!css) {
    const engine = [{ css: slidePlayerCss(designSpeeds(manifest)) }];
    // The builder declares the role tokens on `:root` (its export is a whole page); inside the
    // stage's shadow root `:root` matches nothing, so the tokens go on the shadow host, whence
    // every slide inherits them. They are `#RRGGBB` literals by the template schema and read no
    // theme value, so the host needs none. Nothing else of the generated sheet changes.
    css = `${presentationStylesheet(manifest, { engine }).replace(
      /(^|[\s,}])(:root)(?=[\s,{])/g,
      "$1:host",
    )}\n${SLIDE_FIND_MARK_CSS}\n`;
    stylesheets.set(manifest, css);
  }
  return css;
}

const vocabularies = new WeakMap<
  TemplateManifest,
  ReturnType<typeof templateVocabulary>
>();
const vocabularyOf = (manifest: TemplateManifest) => {
  if (!vocabularies.has(manifest))
    vocabularies.set(manifest, templateVocabulary(manifest));
  return vocabularies.get(manifest) ?? null;
};

/** The renderer's markup of one presented slide, with its page number. */
export function slideMarkup(
  entry: DeckSlide,
  manifest: TemplateManifest,
  options: SlideRenderOptions = {},
): string {
  const own = options.annotate;
  return renderSlide(entry.slide, manifest, {
    ...options,
    // DG-368: a build's exit and timing keys reach the markup beside the renderer's own.
    annotate: (node) => {
      const timing = buildTimingAttributes(node);
      const extra = own?.(node);
      return timing || extra ? { ...timing, ...(extra ?? {}) } : null;
    },
    number: entry.number,
    vocabulary: vocabularyOf(manifest),
  });
}

/** Whether motion is off now: the person's setting (app or system) or a render. */
function motionOff(mode: SlideStageMode): boolean {
  if (mode === "render") return true;
  if (prefersReducedMotion()) return true;
  return (
    (typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) ??
    false
  );
}

function useMotionOff(mode: SlideStageMode): boolean {
  const [off, setOff] = useState(() => motionOff(mode));
  useEffect(() => {
    setOff(motionOff(mode));
    if (mode === "render" || typeof window === "undefined") return;
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => setOff(motionOff(mode));
    query?.addEventListener?.("change", update);
    const observer =
      typeof MutationObserver === "function"
        ? new MutationObserver(update)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-motion-pref"],
    });
    return () => {
      query?.removeEventListener?.("change", update);
      observer?.disconnect();
    };
  }, [mode]);
  return off;
}

/**
 * DG-323: the scheme the stage's content theme takes, the page's own on screen (the nearest
 * `data-theme` of the host, so a print sheet's light page gives light), re-read when the
 * document root's theme changes.
 */
function useContentScheme(host: HTMLElement | null): "light" | "dark" {
  const [dark, setDark] = useState(() => resolveThemeIsDark());
  useLayoutEffect(() => {
    const update = () => setDark(resolveThemeIsDark(host ?? undefined));
    update();
    if (typeof MutationObserver !== "function") return;
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "style"],
    });
    return () => observer.disconnect();
  }, [host]);
  return dark ? "dark" : "light";
}

/** A host element with an open shadow root its children render into. */
function ShadowHost({
  children,
  light,
  hostProps,
  onHost,
}: {
  children: ReactNode;
  /** Children kept in the page's DOM (light DOM), shown where the shadow tree has a `<slot>`. */
  light?: ReactNode;
  hostProps: HTMLAttributes<HTMLElement> & Record<`data-${string}`, unknown>;
  /** The host element once its shadow root exists (the stage measures it). */
  onHost: (el: HTMLElement | null) => void;
}) {
  const host = useRef<HTMLElement>(null);
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    setRoot(el.shadowRoot ?? el.attachShadow({ mode: "open" }));
    onHost(el);
    return () => onHost(null);
  }, [onHost]);
  return (
    <section ref={host} {...hostProps}>
      {light}
      {root ? createPortal(children, root) : null}
    </section>
  );
}

/** One slide's markup on the canvas, stepped to `beat`. */
function SlideCanvas({
  markup,
  beat,
  settled,
  width,
  height,
  live = false,
  mount,
  plainHeadings = false,
}: {
  markup: string;
  beat: number;
  /** True for a slide shown without entering (leaving, or restored at a later beat). */
  settled: boolean;
  width: number;
  height: number;
  /** Binds live diagram embeds' pan and zoom (DG-224): the presented slide in Present only. */
  live?: boolean;
  /** The live embeds' canvas (`SlideStageProps.live`). */
  mount?: LiveEmbedMount;
  /** `SlideStageProps.plainHeadings`. */
  plainHeadings?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !live) return;
    return attachLiveEmbeds(el, mount);
  }, [live, markup, mount]);
  const shown = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current ?? (settled || beat > 0 ? beat : undefined);
    applySlideStep(el, beat, from);
    shown.current = beat;
    // Author links stay clickable, out of the Tab order (DG-223b): keys belong to the controller.
    for (const link of Array.from(el.querySelectorAll("a[href]")))
      link.setAttribute("tabindex", "-1");
    if (live) markSlideLinks(el);
    if (plainHeadings)
      for (const heading of Array.from(
        el.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]"),
      ))
        heading.setAttribute("role", "presentation");
  }, [beat, markup, settled, plainHeadings, live]);
  return (
    <div
      ref={ref}
      className="sv-canvas"
      style={{ width, height }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

interface Outgoing {
  position: number;
  beat: number;
  transition: SlideTransition | "auto";
  direction: "forward" | "back";
}

/**
 * DG-369: the deck preview's auto-animate is the player's own morph (`playMorph`,
 * `../stage/scene-stage.ts`), paired by the player's own rules (`pairScenes`: id, then role, text,
 * reference): each paired element is placed by a translate and sized by width and height, never a
 * scale, so text is never stretched; unpaired entering elements fade in. The editor takes no
 * route step, so the slide paired with is the one shown before (stepping through the deck, the
 * previous slide in source order); the player pairs the scenes of the step actually taken. Once
 * the morph ends its fill is released, so a later edit of the slide shows at once. Returns the
 * number of pairs.
 */
function playAutoAnimate(
  enter: HTMLElement,
  leave: HTMLElement,
  speeds: StageSpeeds,
): number {
  const { pairs, enter: fresh } = pairScenes(leave, enter);
  const { morphed, animations } = playMorph(
    pairs,
    fresh,
    SLIDE_MOTION.slideMs,
    speeds,
  );
  void Promise.all(
    animations.map((animation) => animation.finished.catch(() => undefined)),
  ).then(() => {
    for (const animation of animations) animation.cancel();
    for (const el of morphed) el.removeAttribute("data-morph");
  });
  return pairs.length;
}

/**
 * The slide scene's stage: the presented slide at its beat and, while a transition plays, the
 * slide it leaves. Pure view: it never changes `index` or `beat` itself.
 */
export function SlideStage({
  deck,
  manifest,
  index,
  contentTheme,
  beat,
  options,
  mode = "present",
  label,
  focusable = false,
  plainHeadings = false,
  live,
  onCanvas,
  overlay,
  className,
  style,
}: SlideStageProps) {
  const { width, height } = canvasOf(manifest);
  const position = Math.min(Math.max(0, Math.trunc(index)), deck.length - 1);
  const entry = deck[position];
  const step = entry ? clampBeat(beat, entry.beats) : 0;
  const off = useMotionOff(mode);
  const stylesheet = useMemo(() => slideStageStylesheet(manifest), [manifest]);
  const markups = useMemo(
    () => deck.map((d) => slideMarkup(d, manifest, options)),
    [deck, manifest, options],
  );

  // The canvas is drawn at the template's size and scaled to the host's width. The host is
  // state, not a ref: its shadow root (and so the canvas) exists only after the first commit.
  const [hostEl, setHostEl] = useState<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  // DG-323: the stage is the story's content root; it carries its theme (RS-27 concept §3.2).
  const theme = contentThemeRoot(useContentScheme(hostEl), contentTheme);
  // DG-549: the theme's own font files, under their private names (`.pr-slide`'s font).
  useThemeTypefaces(
    contentTheme ? resolveContentTheme(contentTheme).typefaces : null,
  );
  useLayoutEffect(() => {
    if (!hostEl) return;
    const measure = () => setScale(hostEl.clientWidth / width || 1);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(hostEl);
    return () => observer.disconnect();
  }, [hostEl, width]);

  // The slide shown before, and the transition into the current one.
  const last = useRef<{ position: number; beat: number } | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  useLayoutEffect(() => {
    const previous = last.current;
    last.current = { position, beat: step };
    if (!previous || previous.position === position) return;
    const transition = entry?.autoAnimate
      ? "auto"
      : (entry?.transition ?? "none");
    if (off || transition === "none") {
      setOutgoing(null);
      return;
    }
    setOutgoing({
      position: previous.position,
      beat: previous.beat,
      transition,
      direction: position > previous.position ? "forward" : "back",
    });
  }, [position, step, entry, off]);

  const enterLayer = useRef<HTMLDivElement>(null);
  const leaveLayer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!outgoing) return;
    if (
      outgoing.transition === "auto" &&
      enterLayer.current &&
      leaveLayer.current
    )
      playAutoAnimate(
        enterLayer.current,
        leaveLayer.current,
        designSpeeds(manifest),
      );
    const timer = setTimeout(
      () => setOutgoing(null),
      SLIDE_MOTION.slideMs + 200,
    );
    return () => clearTimeout(timer);
    // The design is read once per transition; a change mid-transition does not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgoing]);
  useEffect(() => {
    if (off) setOutgoing(null);
  }, [off]);

  // DG-225: the presented slide's canvas and its scale, to the caller (latest callback, once
  // per distinct pair; `null` on unmount).
  const canvasCallback = useRef(onCanvas);
  canvasCallback.current = onCanvas;
  const reported = useRef<{ canvas: HTMLElement | null; scale: number }>({
    canvas: null,
    scale: 0,
  });
  useLayoutEffect(() => {
    const canvas =
      enterLayer.current?.querySelector<HTMLElement>(":scope > .sv-canvas") ??
      null;
    const last = reported.current;
    if (!canvas || (canvas === last.canvas && scale === last.scale)) return;
    reported.current = { canvas, scale };
    canvasCallback.current?.(canvas, scale);
  });
  useLayoutEffect(
    () => () => {
      const last = reported.current;
      reported.current = { canvas: null, scale: 0 };
      if (last.canvas) canvasCallback.current?.(null, last.scale);
    },
    [],
  );

  if (!entry) return null;
  const title = slideTitle(entry.slide);
  const name =
    label ?? `${title ?? "Slide"} (slide ${position + 1} of ${deck.length})`;
  const leaving = outgoing && deck[outgoing.position] ? outgoing : null;
  const hasOverlay =
    overlay !== undefined && overlay !== null && overlay !== false;

  return (
    <ShadowHost
      onHost={setHostEl}
      light={hasOverlay ? overlay : undefined}
      hostProps={{
        className,
        "aria-roledescription": "slide",
        "aria-label": name,
        tabIndex: focusable ? -1 : undefined,
        "data-slide-id": entry.id ?? undefined,
        "data-beat": step,
        "data-beats": entry.beats,
        style: {
          display: "block",
          position: "relative",
          width: "100%",
          aspectRatio: `${width} / ${height}`,
          ...style,
        },
      }}
    >
      <style>{stylesheet}</style>
      <div
        className="sv-stage"
        data-motion={off ? "off" : "on"}
        // The theme stops here (owner decision H11): `data-sv-overlay` below is this element's
        // sibling, so the editor's controls slotted into it inherit from the host, which carries
        // no theme, and only the slide and its live embeds take it.
        data-atlas-theme={theme["data-atlas-theme"]}
        style={{ ...theme.style, "--sv-scale": scale } as CSSProperties}
      >
        {leaving ? (
          <div
            ref={leaveLayer}
            key={`leave-${leaving.position}`}
            className="sv-layer"
            data-phase="leave"
            data-transition={leaving.transition}
            data-direction={leaving.direction}
            aria-hidden="true"
            inert
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) setOutgoing(null);
            }}
          >
            <SlideCanvas
              markup={markups[leaving.position] ?? ""}
              beat={leaving.beat}
              settled
              width={width}
              height={height}
              plainHeadings={plainHeadings}
            />
          </div>
        ) : null}
        <div
          ref={enterLayer}
          key={`slide-${position}`}
          className="sv-layer"
          data-phase={leaving ? "enter" : "rest"}
          data-transition={leaving ? leaving.transition : undefined}
          data-direction={leaving ? leaving.direction : undefined}
        >
          <SlideCanvas
            markup={markups[position] ?? ""}
            beat={step}
            settled={false}
            width={width}
            height={height}
            live={mode === "present"}
            mount={live}
            plainHeadings={plainHeadings}
          />
        </div>
      </div>
      {hasOverlay ? (
        // The caller's layer (`overlay`, light DOM) in the stage's box, over the slide. Slotted
        // children inherit `pointer-events: none` through the flat tree and opt in themselves.
        <div
          data-sv-overlay=""
          style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
        >
          <slot />
        </div>
      ) : null}
    </ShadowHost>
  );
}

export interface SlideViewProps extends Omit<
  SlideStageProps,
  "deck" | "index"
> {
  slide: DeckSlide;
}

/** One presented slide at a beat, without transitions between slides. */
export function SlideView({ slide, ...rest }: SlideViewProps) {
  const deck = useMemo(() => [slide], [slide]);
  return <SlideStage deck={deck} index={0} {...rest} />;
}
