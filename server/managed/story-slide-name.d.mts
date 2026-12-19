/** Types of story-slide-name.mjs: what a slide without a heading is called. */
import type {
  PresentationSourceNode,
  PresentationSourceSlide,
} from "./story-source.mjs";

export const UNTITLED_SLIDE: string;
export function holdsTemplateToken(text: string | null | undefined): boolean;
export function layoutDisplayName(id: string): string;
export function plainSlideText(text: string): string;
export function firstNodeText(
  nodes: readonly PresentationSourceNode[],
): string | null;
export function slideFirstText(
  slide: PresentationSourceSlide | undefined,
): string | null;
export function slideShownName(
  slide: PresentationSourceSlide | undefined,
): string;
