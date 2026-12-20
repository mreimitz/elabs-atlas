/** DG-606: the Slides page of a design system, its read-model types and pure helpers. */
import type { StageBackground, StageTransition } from "../spec/story-stage.mjs";
import { CANVAS } from "./design-model";

export type SlideScheme = "dark" | "light";
export type SlidesTab = "layouts" | "master" | "presenting" | "waiting";
export type SchemeFilter = "all" | SlideScheme;

export const SLIDES_TABS: readonly { id: SlidesTab; label: string }[] = [
  { id: "layouts", label: "Layouts" },
  { id: "master", label: "Master" },
  { id: "presenting", label: "Presenting" },
  { id: "waiting", label: "Waiting screen" },
];

export const SCHEME_FILTERS: readonly { id: SchemeFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

export interface SlideRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One slot of a layout, as the `slides` part of the design system read returns it. */
export interface SlideSlot {
  id: string;
  type: string;
  required: boolean;
  max: number | null;
  min: number | null;
  lines: number | null;
  positionable: boolean;
  rect: SlideRect | null;
  size: number | null;
  leading: number | null;
}

export interface SlideLayout {
  id: string;
  title: string;
  description: string;
  surface: SlideScheme;
  surfaces: string[];
  density: string[];
  artwork: string[];
  main: string | null;
  slots: SlideSlot[];
  type: { slot: string; size: number; leading: number | null }[];
  /** Slides drawn with it; null when the read does not count them (never shown as 0). */
  usage: number | null;
}

export interface SlidesDesign {
  documentId: string;
  name: string;
  label: string;
  version: string;
  layoutCount: number;
  layouts: SlideLayout[];
  master: { id: string; rect: SlideRect }[];
  presenting: {
    background: StageBackground;
    transition: StageTransition;
    transitions: string[];
    meaning: Record<string, string>;
  };
  waitingScreen: { present: boolean };
}

export interface SystemSlides {
  layoutCount: number;
  designs: SlidesDesign[];
}

/** The layouts the scheme filter shows. */
export function filterLayouts(
  layouts: readonly SlideLayout[],
  filter: SchemeFilter,
): SlideLayout[] {
  return filter === "all"
    ? [...layouts]
    : layouts.filter((layout) => layout.surface === filter);
}

/** The layout the page shows: the named one if the filter keeps it, else the first kept. */
export function selectedLayout(
  layouts: readonly SlideLayout[],
  filter: SchemeFilter,
  id: string | null,
): SlideLayout | null {
  const shown = filterLayouts(layouts, filter);
  return shown.find((layout) => layout.id === id) ?? shown[0] ?? null;
}

const label = (key: string) => key.replace(/-/g, " ");

/** "title (max 60) · subtitle · body (3 to 6 items max)": what an author fills. */
export function slotLine(layout: SlideLayout): string {
  return layout.slots
    .map((slot) =>
      slot.max !== null && slot.type !== "image"
        ? `${label(slot.id)} (${slot.max} max)`
        : label(slot.id),
    )
    .join(" · ");
}

/** "title 64/80 · body 36/45": the type each text slot draws in. */
export function typeLine(layout: SlideLayout): string {
  return layout.type
    .map(
      (entry) =>
        `${label(entry.slot)} ${entry.size}${
          entry.leading === null ? "" : `/${entry.leading}`
        }`,
    )
    .join(" · ");
}

export function artworkLine(layout: SlideLayout): string {
  return layout.artwork.length
    ? `${layout.artwork.length} ${layout.artwork.length === 1 ? "piece" : "pieces"}`
    : "none";
}

export function usageLine(layout: SlideLayout): string {
  if (layout.usage === null) return "Not counted";
  return `${layout.usage} ${layout.usage === 1 ? "slide" : "slides"}`;
}

/** A rectangle as percentages of the slide, for an overlay over its drawing. */
export function overlayStyle(rect: SlideRect) {
  return {
    left: `${(rect.x / CANVAS.width) * 100}%`,
    top: `${(rect.y / CANVAS.height) * 100}%`,
    width: `${(rect.w / CANVAS.width) * 100}%`,
    height: `${(rect.h / CANVAS.height) * 100}%`,
  };
}

const words = (key: string) => key.replace(/[-.]/g, " ");

/** The presenting surround in words: "Colour: surface dark", "Gradient: accent to ink, 135°". */
export function backgroundLine(background: StageBackground): string {
  switch (background.kind) {
    case "colour":
      return `Colour: ${words(background.colour)}`;
    case "gradient":
      return `Gradient: ${words(background.from)} to ${words(background.to)}, ${background.angle}°`;
    case "image":
      return `Artwork: ${words(background.artwork)} on ${words(background.colour)}`;
  }
}

/** The transition between slides in words. */
export function transitionLine(transition: StageTransition): string {
  return transition === "none"
    ? "None"
    : `${transition.charAt(0).toUpperCase()}${transition.slice(1)}`;
}

/** The waiting screen tab's line, keyed on the read part's `waitingScreen.present`. */
export function waitingLine(design: SlidesDesign): string {
  return design.waitingScreen.present
    ? "This design carries its own waiting screen."
    : "This design uses Atlas's built-in waiting screen.";
}
