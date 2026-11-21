/**
 * DG-223a: the slides a slide scene presents, from the compiled tree (`compilePresentation`),
 * pure and DOM-free.
 *
 * - `hidden` slides are not presented and not numbered (contract §7.2); they stay in the source.
 * - `uncounted` slides are presented without a number and do not advance the numbering; unlike
 *   reveal.js it is allowed anywhere, the cover included.
 * - `internal` slides are dropped for customer audiences and `draft` slides outside the editor,
 *   when the caller asks (`omitInternal`, `omitDraft`).
 * - A slide's transition comes from the compiler (header or presentation default) and must be in
 *   the template's curated list (`manifest.motion.transitions`); anything else draws as `none`.
 */
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import type { TemplateManifest } from "../../../server/managed/story-template.mjs";
import { slideBeats, type SlideBeatOptions } from "./slide-steps";

/** The transitions the player draws (the template lists which ones a presentation may use). */
export const SLIDE_TRANSITIONS = ["none", "fade", "slide", "zoom"] as const;
export type SlideTransition = (typeof SLIDE_TRANSITIONS)[number];

/** The entrance animations the player draws for `animate=` (template `motion.animations`). */
export const SLIDE_ANIMATIONS = ["appear", "slide-up", "grow"] as const;

export interface DeckSlide {
  /** The compiled `slide` node. */
  slide: PresentationTreeNode;
  /** The stable slide id (`#s-…`), or null. */
  id: string | null;
  /** The slide's place in the source, hidden ones included. */
  index: number;
  /** The slide's place among the presented slides. */
  position: number;
  /** The page number shown, or null for an `uncounted` slide. */
  number: number | null;
  transition: SlideTransition;
  /** `auto-animate=true`: elements with a `{#id}` shared with the previous slide move. */
  autoAnimate: boolean;
  beats: number;
}

export interface DeckOptions extends SlideBeatOptions {
  omitInternal?: boolean;
  omitDraft?: boolean;
  /**
   * DG-367 (RS-32 motion contract section 7, L-413): keep `hidden=true` slides, uncounted. In a
   * story with routes the flag is retired: the slide is off every route but is a backup scene a
   * connection or a detail link enters, so the story player's loader must find it. The routed
   * slides keep the numbers they have without it.
   */
  keepHidden?: boolean;
}

interface PresentationTree {
  slides?: unknown;
}

const flag = (slide: PresentationTreeNode, key: string) => slide[key] === true;

/** The template's curated transitions the player can draw. */
export function templateTransitions(
  manifest: TemplateManifest | null | undefined,
): SlideTransition[] {
  const listed = (manifest as { motion?: { transitions?: unknown } } | null)
    ?.motion?.transitions;
  const names = Array.isArray(listed) ? listed.map(String) : [];
  return SLIDE_TRANSITIONS.filter((name) => names.includes(name));
}

/**
 * A slide's beats. The compiler writes them into the tree with the embedded stories' steps it
 * resolved (DG-287, one step numbering); the renderer counts them itself when a caller supplies
 * the stories' steps, or when the tree carries no count.
 */
function deckBeats(slide: PresentationTreeNode, options: DeckOptions): number {
  if (options.storySteps) return slideBeats(slide, options);
  const compiled = slide.beats;
  return typeof compiled === "number" &&
    Number.isInteger(compiled) &&
    compiled >= 1
    ? compiled
    : slideBeats(slide, options);
}

/** The presented slides of a compiled presentation, numbered. */
export function deckSlides(
  tree: PresentationTree,
  manifest: TemplateManifest | null | undefined,
  options: DeckOptions = {},
): DeckSlide[] {
  const slides = Array.isArray(tree.slides)
    ? (tree.slides as PresentationTreeNode[])
    : [];
  const allowed = new Set<string>(templateTransitions(manifest));
  const out: DeckSlide[] = [];
  let counted = 0;
  slides.forEach((slide, index) => {
    if (!slide || slide.type !== "slide") return;
    const hidden = flag(slide, "hidden");
    if (hidden && !options.keepHidden) return;
    if (options.omitInternal && flag(slide, "internal")) return;
    if (options.omitDraft && flag(slide, "draft")) return;
    const uncounted = hidden || flag(slide, "uncounted");
    if (!uncounted) counted++;
    const named = typeof slide.transition === "string" ? slide.transition : "";
    out.push({
      slide,
      id: typeof slide.id === "string" ? slide.id : null,
      index,
      position: out.length,
      number: uncounted ? null : counted,
      transition: allowed.has(named) ? (named as SlideTransition) : "none",
      autoAnimate: flag(slide, "auto-animate") && out.length > 0,
      beats: deckBeats(slide, options),
    });
  });
  return out;
}
