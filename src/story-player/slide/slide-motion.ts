/**
 * DG-223a: the player's CSS, which the shipped stylesheet builder puts into its lowest layer
 * (`presentationStylesheet(manifest, { engine })`, layer `engine`). It draws the stepper's state
 * attributes (`slide-stepper.ts`) and rebuilds the template's motion list in CSS:
 *
 * - transitions `none`, `fade`, `slide`, `zoom` between two slides, on the stage's layers;
 * - entrance animations `appear`, `slide-up`, `grow` for `animate=` blocks as they enter;
 * - `auto-animate`: the leaving layer fades out here; the paired elements' morph (a translate
 *   plus width and height, never a scale) and the unpaired ones' fade-in are the player's own,
 *   played by script (`playMorph`, `../stage/scene-stage.ts`, DG-369).
 *
 * Visibility rules are `!important`: in the lowest layer that beats every normal declaration of
 * the template's layers, so a layout's `display` can never show a hidden build, while the fixed
 * chrome (which never carries a build) is untouched. Every motion is off under
 * `prefers-reduced-motion: reduce`, under `data-motion="off"` (the stage sets it from the
 * person's reduced-motion setting and for renders) and nothing else animates (contract §7.6).
 * Colours only as role tokens (`--pr-<role>`); no company, no colour value (P39, P44).
 * DG-224: the diagram embeds' rules (`slideEmbedCss`, `slide-embeds.ts`) sit in the same layer.
 *
 * DG-368 (RS-32 motion contract sections 1 and 6): exit effects `disappear`, `slide-down` and
 * `shrink` play on an element the stepper marks leaving (`data-sv-exit`); it stays drawn while
 * its exit plays and ends invisible, and with motion off it is hidden or gone at once. A build's
 * `speed=` (the design's `fast`, `base`, `slow` in ms), `delay=` (tenths of a second) and
 * `easing=` (the engine's curves of `standard`, `enter`, `exit`) time its entrance and its exit;
 * the renderer's markup carries them as `data-speed`, `data-delay` and `data-easing`
 * (`buildTimingAttributes`). A build without them keeps the player's build timing.
 */
import { STAGE_EASINGS } from "../stage/scene-stage";
import { slideEmbedCss } from "./slide-embeds";

/** Durations of the player's motion, ms; one place for CSS and the stage's timers. */
export const SLIDE_MOTION = {
  slideMs: 400,
  buildMs: 300,
  ease: "cubic-bezier(0.2, 0, 0, 1)",
} as const;

/** Classes of the stage's own elements (outside `.pr-slide`, never issued vocabulary). */
export const STAGE_CLASSES = ["sv-stage", "sv-layer", "sv-canvas"] as const;

const OFF = `animation: none !important; transition: none !important;`;

/** The speeds a design names when it says nothing (motion contract section 1). */
export const DEFAULT_BUILD_SPEEDS = Object.freeze({
  fast: 200,
  base: 400,
  slow: 700,
});
export type BuildSpeeds = Readonly<Record<"fast" | "base" | "slow", number>>;

/** The exit effects the engine draws; a name it does not know plays `disappear`. */
export const EXIT_EFFECTS = ["disappear", "slide-down", "shrink"] as const;

/** The highest `delay=`, in tenths of a second. */
export const MAX_BUILD_DELAY = 30;

const BUILDING = (selector: string) =>
  `[data-sv-enter]${selector}, [data-sv-exit]${selector}`;

/** The per-build timing rules: speed, delay and easing on an entrance or an exit. */
function timingCss(speeds: BuildSpeeds): string {
  const rows: string[] = [];
  for (const name of ["fast", "base", "slow"] as const) {
    const ms = Number(speeds[name]);
    if (Number.isFinite(ms) && ms > 0)
      rows.push(
        `${BUILDING(`[data-speed="${name}"]`)} { animation-duration: ${Math.round(ms)}ms !important; }`,
      );
  }
  for (let delay = 1; delay <= MAX_BUILD_DELAY; delay++)
    rows.push(
      `${BUILDING(`[data-delay="${delay}"]`)} { animation-delay: ${delay * 100}ms !important; }`,
    );
  for (const [name, curve] of Object.entries(STAGE_EASINGS))
    rows.push(
      `${BUILDING(`[data-easing="${name}"]`)} { animation-timing-function: ${curve} !important; }`,
    );
  return rows.join("\n");
}

/**
 * The engine-layer CSS of the slide player. `speeds` are the design's (`motion.speeds`); absent,
 * the section 1 defaults.
 */
export function slidePlayerCss(
  speeds: BuildSpeeds = DEFAULT_BUILD_SPEEDS,
): string {
  const { slideMs, buildMs, ease } = SLIDE_MOTION;
  // The stage's size is the host's (its width and aspect ratio), never its content's: the canvas
  // is laid out at the template's size (1920 px wide) and only scaled down. `contain: size`
  // says so; without it Chromium's print layout counts the canvas's fixed zones toward the
  // document's width and shrinks every PDF page into its top-left two thirds.
  return `
:host { display: block; }
.sv-stage { position: relative; width: 100%; height: 100%; overflow: hidden; contain: size; --sv-slide: ${slideMs}ms; --sv-build: ${buildMs}ms; --sv-ease: ${ease}; }
.sv-layer { position: absolute; inset: 0; }
.sv-layer[data-phase="leave"] { pointer-events: none; }
.sv-canvas { position: absolute; left: 0; top: 0; transform-origin: 0 0; transform: scale(var(--sv-scale, 1)); }

[data-sv-state="hidden"]:not([data-sv-exit]) { visibility: hidden !important; }
[data-sv-state="gone"]:not([data-sv-exit]) { display: none !important; }
[data-sv-exit] { pointer-events: none; animation: sv-exit-disappear var(--sv-build) var(--sv-ease) both; }
[data-sv-exit="slide-down"] { animation-name: sv-exit-slide-down; }
[data-sv-exit="shrink"] { animation-name: sv-exit-shrink; }

[data-sv-enter][data-animate="appear"] { animation: sv-appear var(--sv-build) var(--sv-ease) both; }
[data-sv-enter][data-animate="slide-up"] { animation: sv-slide-up var(--sv-build) var(--sv-ease) both; }
[data-sv-enter][data-animate="grow"] { animation: sv-grow var(--sv-build) var(--sv-ease) both; }

[data-sv-story="before"]:not([data-story-role="target"]) { visibility: hidden !important; }
[data-sv-story="after"]:not([data-story-role="target"]) { opacity: 0.45 !important; }
[data-story-role="target"][data-sv-story="current"], [data-story-role="target"][data-sv-story="after"] { border-color: var(--pr-highlight) !important; background-color: var(--pr-accent-2) !important; color: var(--pr-ink-inverse) !important; }

.sv-layer[data-phase="enter"][data-transition="fade"] { animation: sv-fade-in var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="leave"][data-transition="fade"] { animation: sv-fade-out var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="enter"][data-transition="slide"] { animation: sv-slide-in var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="leave"][data-transition="slide"] { animation: sv-slide-out var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="enter"][data-transition="slide"][data-direction="back"] { animation-name: sv-slide-in-back; }
.sv-layer[data-phase="leave"][data-transition="slide"][data-direction="back"] { animation-name: sv-slide-out-back; }
.sv-layer[data-phase="enter"][data-transition="zoom"] { animation: sv-zoom-in var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="leave"][data-transition="zoom"] { animation: sv-zoom-out var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="leave"][data-transition="auto"] { animation: sv-fade-out var(--sv-slide) var(--sv-ease) both; }

@keyframes sv-exit-disappear { from { opacity: 1; } to { opacity: 0; visibility: hidden; } }
@keyframes sv-exit-slide-down { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(48px); visibility: hidden; } }
@keyframes sv-exit-shrink { from { opacity: 1; transform: none; } to { opacity: 0; transform: scale(0.8); visibility: hidden; } }
@keyframes sv-appear { from { opacity: 0; } to { opacity: 1; } }
@keyframes sv-slide-up { from { opacity: 0; transform: translateY(48px); } to { opacity: 1; transform: none; } }
@keyframes sv-grow { from { opacity: 0; transform: scale(0.8); } to { opacity: 1; transform: none; } }
@keyframes sv-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes sv-fade-out { from { opacity: 1; } to { opacity: 0; } }
@keyframes sv-slide-in { from { transform: translateX(100%); } to { transform: none; } }
@keyframes sv-slide-out { from { transform: none; } to { transform: translateX(-100%); } }
@keyframes sv-slide-in-back { from { transform: translateX(-100%); } to { transform: none; } }
@keyframes sv-slide-out-back { from { transform: none; } to { transform: translateX(100%); } }
@keyframes sv-zoom-in { from { opacity: 0; transform: scale(0.8); } to { opacity: 1; transform: none; } }
@keyframes sv-zoom-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: scale(1.2); } }

${timingCss(speeds)}

${slideEmbedCss()}
.sv-stage[data-motion="off"], .sv-stage[data-motion="off"] * { ${OFF} }
.sv-stage[data-motion="off"] [data-sv-exit][data-sv-state="hidden"] { visibility: hidden !important; }
.sv-stage[data-motion="off"] [data-sv-exit][data-sv-state="gone"] { display: none !important; }
@media (prefers-reduced-motion: reduce) {
  .sv-stage, .sv-stage * { ${OFF} }
  [data-sv-exit][data-sv-state="hidden"] { visibility: hidden !important; }
  [data-sv-exit][data-sv-state="gone"] { display: none !important; }
}
`;
}

/** The build keys that time an element, as the renderer's annotation writes them. */
const TIMING_KEYS = ["exit", "speed", "delay", "easing"] as const;

/**
 * The `data-*` attributes of a compiled node's timing keys (`exit`, `speed`, `delay`, `easing`),
 * which the renderer does not write itself; the player adds them through `annotate`.
 */
export function buildTimingAttributes(node: {
  build?: unknown;
  [key: string]: unknown;
}): Record<string, string> | null {
  const build =
    node.build && typeof node.build === "object"
      ? (node.build as Record<string, unknown>)
      : null;
  if (!build) return null;
  let out: Record<string, string> | null = null;
  for (const key of TIMING_KEYS) {
    const value = build[key];
    if (typeof value === "string" || typeof value === "number")
      (out ??= {})[`data-${key}`] = String(value);
  }
  return out;
}
