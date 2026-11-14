/**
 * DG-223a: the player's CSS, which the shipped stylesheet builder puts into its lowest layer
 * (`presentationStylesheet(manifest, { engine })`, layer `engine`). It draws the stepper's state
 * attributes (`slide-stepper.ts`) and rebuilds the template's motion list in CSS:
 *
 * - transitions `none`, `fade`, `slide`, `zoom` between two slides, on the stage's layers;
 * - entrance animations `appear`, `slide-up`, `grow` for `animate=` blocks as they enter;
 * - `auto-animate` by `{#id}`: a matched element moves from its place on the previous slide
 *   (the stage measures it and sets `--sv-aa-from`); unmatched elements fade in.
 *
 * Visibility rules are `!important`: in the lowest layer that beats every normal declaration of
 * the template's layers, so a layout's `display` can never show a hidden build, while the fixed
 * chrome (which never carries a build) is untouched. Every motion is off under
 * `prefers-reduced-motion: reduce`, under `data-motion="off"` (the stage sets it from the
 * person's reduced-motion setting and for renders) and nothing else animates (contract §7.6).
 * Colours only as role tokens (`--pr-<role>`); no company, no colour value (P39, P44).
 * DG-224: the diagram embeds' rules (`slideEmbedCss`, `slide-embeds.ts`) sit in the same layer.
 */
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

/** The engine-layer CSS of the slide player. */
export function slidePlayerCss(): string {
  const { slideMs, buildMs, ease } = SLIDE_MOTION;
  return `
:host { display: block; }
.sv-stage { position: relative; width: 100%; height: 100%; overflow: hidden; --sv-slide: ${slideMs}ms; --sv-build: ${buildMs}ms; --sv-ease: ${ease}; }
.sv-layer { position: absolute; inset: 0; }
.sv-layer[data-phase="leave"] { pointer-events: none; }
.sv-canvas { position: absolute; left: 0; top: 0; transform-origin: 0 0; transform: scale(var(--sv-scale, 1)); }

[data-sv-state="hidden"] { visibility: hidden !important; }
[data-sv-state="gone"] { display: none !important; }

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
.sv-layer[data-transition="auto"] [data-sv-aa] { transform-origin: 0 0; animation: sv-auto-move var(--sv-slide) var(--sv-ease) both; }
.sv-layer[data-phase="enter"][data-transition="auto"] [data-sv-aa-new] { animation: sv-fade-in var(--sv-slide) var(--sv-ease) both; }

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
@keyframes sv-auto-move { from { transform: var(--sv-aa-from, none); } to { transform: none; } }

${slideEmbedCss()}
.sv-stage[data-motion="off"], .sv-stage[data-motion="off"] * { ${OFF} }
@media (prefers-reduced-motion: reduce) {
  .sv-stage, .sv-stage * { ${OFF} }
}
`;
}
