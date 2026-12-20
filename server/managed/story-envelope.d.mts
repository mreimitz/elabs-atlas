/**
 * Types of story-envelope.mjs: the `story:` envelope read into the story structure (DG-287;
 * grammar contract docs/story-envelope.md). Every value is plain JSON.
 */
import type { Document } from "yaml";
import type { ResolveSection, StoryDiagnostic } from "./story-diagnostics.mjs";
import type { PresentationSourceSlide } from "./story-source.mjs";
import type { BeatFigure } from "../../src/story-player/manifest";

export const STORY_ID: RegExp;
export type StoryElementKind =
  "scene" | "beat" | "section" | "instance" | "connection" | "route";
export const STORY_ID_PREFIXES: Readonly<Record<StoryElementKind, string>>;
export type StorySceneType =
  | "slide"
  | "diagram"
  | "illustration"
  | "chart"
  | "whiteboard"
  | "document-excerpt"
  | "image"
  | "demo"
  | "video";
export const STORY_SCENE_TYPES: readonly StorySceneType[];
export type StoryMeaning = "continue" | "explore" | "goto";
export const STORY_MEANINGS: readonly StoryMeaning[];
export const DEFAULT_ROUTE_ID: "rt-default";
/** DG-462: the route a slides-only story's first envelope lists its hidden slides on. */
export const BACKUP_ROUTE_ID: "rt-backup";
export const BACKUP_ROUTE_TITLE: "Backup";
/** The one exit name that means a section's completion. */
export const STORY_COMPLETION_EXIT: "done";

export interface StoryBeat {
  /** Null for a slide's beat, which is named by scene id and step (beat 0 the opening). */
  id: string | null;
  label: string | null;
  step: number;
  focus: string[];
  /**
   * DG-475: an illustration scene's beat `figure:` as it reads (story-figure.mjs, a state
   * without a progress normalized to progress 1); absent when the beat names none or the value
   * is L-001. Its part and state are checked against the figure model when resolved (L-317).
   */
  figure?: BeatFigure;
  line: number | null;
}

/**
 * The entry state of a scene: the keys of its type that the source writes (docs/story-envelope.md
 * §4); empty for a slide scene.
 */
export interface StorySceneEntry {
  ref?: string;
  lens?: "technical" | "visual";
  alt?: string;
  src?: string;
  poster?: string;
  start?: number;
  end?: number;
  caption?: string;
  /** DG-622: a demo's open mode; absent is frame. */
  open?: "frame" | "tab";
}

export interface StoryScene {
  id: string | null;
  type: StorySceneType;
  title: string | null;
  line: number | null;
  explanation: string | null;
  notes: string | null;
  fallback: string | null;
  hidden: boolean;
  /** True for `video` until RS-26 study 7 settles its source model. */
  provisional: boolean;
  /** A native scene's `transition:` (RS-32 motion contract section 2), present only when written. */
  transition?: string;
  /** DG-371: a native scene's `duration:` in whole seconds (1 to 300), present only when valid. */
  duration?: number;
  entry: StorySceneEntry;
  beats: StoryBeat[];
}

export interface StorySectionExit {
  name: string;
  /** The scene a shared section maps the exit to; null for an owned section's declaration. */
  to: string | null;
}

export interface StorySection {
  id: string | null;
  kind: "owned" | "linked";
  title: string | null;
  line: number | null;
  /** `<source>#<section id>` for a shared section. */
  link: string | null;
  /** The owned section's continuation, in order. */
  scenes: string[];
  /** Owned members reached only by explore. */
  details: string[];
  exits: StorySectionExit[];
  inputs: Record<string, unknown>;
  /** DG-294, an owned section's interface; each key is present only when written. */
  purpose?: string;
  audience?: string;
  /** Minutes, above 0. */
  estimate?: number;
  /** Where a copy came from (`<source>#<section id>`), written by "Make a copy". */
  provenance?: string;
  /** Old exit names the section still answers to, each mapped to a current exit (DG-294). */
  exitAliases?: Record<string, string>;
  /** The inputs a host fills per instance, in written order. */
  inputSchema?: StorySectionInput[];
}

/** One declared input of a reusable section (DG-294): typed text or an asset reference. */
export interface StorySectionInput {
  name: string;
  type: "text" | "asset";
  label: string | null;
  required: boolean;
  line: number | null;
}
export const SECTION_INPUT_TYPES: readonly ("text" | "asset")[];
/** DG-622: how a demo scene opens; absent is frame (L-415 for any other value). */
export const DEMO_OPEN_MODES: readonly ("frame" | "tab")[];

export interface StoryConnection {
  id: string | null;
  from: string | null;
  /** The scene, section or instance it leads to; null when it ends in an exit. */
  to: string | null;
  /** The exit of the `from` scene's section it ends in; null when it has `to`. */
  exit: string | null;
  meaning: StoryMeaning | null;
  label: string | null;
  /** Minutes. */
  estimate: number | null;
  /** The transition played along it (RS-32 motion contract section 2), present only when written. */
  transition?: string;
  line: number | null;
}

export interface StoryRoute {
  id: string | null;
  title: string | null;
  audience: string | null;
  default: boolean;
  /** True for the route the compiler makes for a source without an envelope. */
  implicit: boolean;
  stops: string[];
  /** The stops a presenter may skip, as written; every other stop is essential. */
  optional: string[];
  line: number | null;
}

/** A card's position on the studio canvas, in map units. */
export interface StoryPosition {
  x: number;
  y: number;
}

export interface Story {
  /** False for a slides-only story (no `story:` key). */
  envelope: boolean;
  line: number | null;
  scenes: StoryScene[];
  sections: StorySection[];
  connections: StoryConnection[];
  routes: StoryRoute[];
  /** The id of the default route when exactly one route is the default. */
  defaultRoute: string | null;
  /**
   * Positions by scene, section or instance id (the envelope's `layout`); only ids the story
   * has. Not topology: navigation never reads it.
   */
  layout: Record<string, StoryPosition>;
}

export interface StoryCompilation {
  /** Null when the envelope cannot be read. */
  story: Story | null;
  diagnostics: StoryDiagnostic[];
}

/** A slide as the parser (`parsePresentation().slides`) or the compiler's index gives it. */
export type StorySlideInput =
  | {
      attributes: {
        id?: string | null;
        attributes?: { key: string; value: string }[];
      };
      title?: { text?: string } | null;
      line?: number;
    }
  | {
      id?: string | null;
      title?: string | null;
      hidden?: boolean;
      /** The compiler's beats (renderer convention). */
      beats?: number;
      line?: number;
    };

export interface StorySlide {
  id: string | null;
  title: string | null;
  hidden: boolean;
  /** Beat 0 the opening; the scene's beats are 1..beats-1 (DG-223a). */
  beats: number;
  line: number | null;
}

export interface StoryFrontMatter {
  document: Document;
  lineOf(offset: number): number;
  source: string;
  start: number;
}

export function storyFrontMatter(text: string): StoryFrontMatter | null;
export function storySlides(slides?: readonly StorySlideInput[]): StorySlide[];
/**
 * DG-462: a slides-only story's hidden slides as the first envelope writes them: the backup
 * route's stops in source order (an id-less slide gets one from the seeded id pass) and the
 * splices that unhide them (and name the id-less ones), or a refusal when `rt-backup` is
 * already an id of the story.
 */
export function backupRoute(
  text: string,
  slides: readonly PresentationSourceSlide[],
  ids: ReadonlySet<string>,
):
  | {
      ok: true;
      stops: string[];
      edits: { from: number; to: number; insert: string }[];
    }
  | {
      ok: false;
      reason: "duplicate-id";
      message: string;
      line?: number;
    };
/** DG-462: the ids a slides-only story's first envelope writes; none once it has an envelope. */
export function firstEnvelopeIds(story: Story | null): string[];
export function compileStory(
  text: string,
  slides?: readonly StorySlideInput[],
  options?: {
    resolveSection?: ResolveSection;
    /** The design's transition names: a scene's or connection's `transition:` outside them is L-007. */
    transitions?: readonly string[];
  },
): StoryCompilation;
/**
 * The stops each route visits (RS-32 motion contract section 7): its `stops` less the slides
 * whose retired `hidden=true` keeps them off every route (L-413), by route id.
 */
export function effectiveStops(story: Story | null): Record<string, string[]>;

/** DG-613: what a link's `#<id>` names in a source story; null for anything else. */
export type StoryLinkTarget =
  | {
      kind: "section";
      section: StorySection;
      title: string | null;
      scenes: string[];
      details: string[];
    }
  | {
      kind: "scene";
      scene: StoryScene;
      title: string | null;
      scenes: string[];
      details: string[];
    }
  | {
      kind: "route";
      route: StoryRoute;
      title: string | null;
      scenes: string[];
      details: string[];
    };
export function storyLinkTarget(
  story: Story | null,
  id: string | null | undefined,
): StoryLinkTarget | null;

/** DG-371: the bounds of an autoplay duration in whole seconds and the fallback. */
export declare const STORY_DURATION: Readonly<{
  min: 1;
  max: 300;
  fallback: 8;
}>;
/** A written duration as whole seconds (1 to 300), or null (L-414). */
export declare function storyDuration(value: unknown): number | null;
