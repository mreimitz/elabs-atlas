/**
 * DG-293 S1: the studio's extension points. Later deliverables plug in here instead of editing the
 * shell: the chooser (S2) owns insertion, the scene panel (S2) and route editor (S3) fill right
 * panel tabs, DG-294 draws a section's ownership badge and inputs panel, and S4 marks restricted
 * scenes and read-only mode. Every value is optional; without one the shell uses its default.
 */
import type { ReactNode } from "react";
import type {
  StoryScene,
  StorySection,
} from "../../server/managed/story-envelope.mjs";
import type { PresentationSourceSlide } from "../../server/managed/story-source.mjs";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import type { StudioModel } from "./studio-model";

/** Where an insertion goes: after `after` on route `route` (null: first). */
export interface StudioInsertPoint {
  after: string | null;
  /** The route; the default route's id. */
  route: string | null;
  /**
   * The entry point that asked: the outline, a card's Add after, the + on the line between two
   * stops, the empty map's placeholder.
   */
  origin: "outline" | "card" | "edge" | "empty";
}

/** What an extension gets to read and change the story with. */
export interface StudioContext {
  path: string;
  /** The source the page holds now. */
  text: string;
  model: StudioModel;
  editable: boolean;
  selection: string | null;
  /**
   * Runs story operations as one undoable step (the only way an extension changes the story). A
   * refusal is said to the live region and shown in a message; with `refused`, the caller shows
   * the reason in its own line instead (a dialog or a panel) and no message is raised.
   */
  apply(
    operations: AnyStoryOperation[],
    label: string,
    refused?: (reason: string) => void,
  ): boolean;
  /**
   * Makes a change that once waited for Confirm (a reorder, a delete): DG-365 (RS-32 D6) makes it
   * at once as one undoable step and says `done` in a message with Undo. False when refused.
   */
  propose(
    operations: AnyStoryOperation[],
    label: string,
    done?: string,
  ): boolean;
  /** "gentle": a card just added stays where it landed, the map moves only to bring it in. */
  select(id: string | null, how?: "gentle"): void;
  /** Opens a scene: a slide in the slide editor in place, with return. */
  open(id: string): void;
  announce(message: string): void;
  /**
   * Undoes the last studio change, as the toolbar's Undo does (the Undo of a change's message).
   * Optional so a harness context without history still type-checks; false when nothing undid.
   */
  undo?(): boolean;
}

/** A right panel tab. The shell's own tabs have the ids `scene`, `routes` and `validation`. */
export interface StudioPanel {
  id: string;
  label: string;
  render(context: StudioContext): ReactNode;
}

export type SceneAccess = "available" | "restricted";

/**
 * A sentence on a card or outline row. `warning`: the product allows the state and the story keeps
 * saving (an unfinished slide). `error`: something is broken (a missing target, a loop).
 */
export interface StudioIssue {
  sentence: string;
  tone: "warning" | "error";
}

/**
 * A shared section instance's source as this author may see it this session (DG-294): its
 * title and scenes, or a state that shows neither ("Content unavailable" when the author may
 * not read it, "Source unavailable" when it was withdrawn or deleted). Never a cached copy.
 */
export type LinkedSectionView =
  | {
      state: "available";
      title: string;
      /** The section's scenes in order; the card draws the first ones as miniatures. */
      scenes: readonly StoryScene[];
      /** The source's slides, for those miniatures' schematics (never the host story's). */
      slides?: readonly PresentationSourceSlide[];
      /** DG-613: the source story's title, for a scene or a route of another story. */
      source?: string;
    }
  | { state: "restricted" }
  | { state: "unavailable" }
  /** Its source is still being read: neither its title nor its scenes are known yet. */
  | { state: "reading" };

export interface StudioExtensions {
  /**
   * Insertion (S2's chooser). Called by every insertion entry point with where the new scene goes.
   * Without it, the shell inserts a new slide there directly ("New slide").
   */
  onInsert?(at: StudioInsertPoint, context: StudioContext): void;
  /**
   * Right panel tabs. A panel with a shell tab's id replaces that tab; any other id is added after
   * them, in order.
   */
  panels?: readonly StudioPanel[];
  /** The ownership badge on a section card or frame (DG-294); the default says Local or Shared. */
  sectionBadge?(section: StorySection, context: StudioContext): ReactNode;
  /** The inputs panel slot on a section card or frame (DG-294); nothing by default. */
  sectionInputs?(section: StorySection, context: StudioContext): ReactNode;
  /**
   * What a shared section instance's card shows of its source (DG-294). Without it the card
   * shows the instance's own title and no miniatures.
   */
  linkedSection?(
    section: StorySection,
    context: StudioContext,
  ): LinkedSectionView | null;
  /** Whether the author may see a scene's content; a restricted card shows "Content unavailable". */
  sceneAccess?(scene: StoryScene): SceneAccess;
  /**
   * A scene's picture for its map card's preview band (DG-226's thumbnail service): "loading"
   * while it is made (the band shows a skeleton), null or absent for the schematic the card draws
   * from the scene's own data. Never asked for a restricted scene.
   */
  sceneThumbnail?(
    scene: StoryScene,
    context: StudioContext,
  ): ReactNode | "loading" | null;
  /**
   * More sentences for a scene's card and outline row, by scene id, beside the shell's own L-402
   * and L-404 ones: what the surface knows and the shell cannot, such as what the template asks of
   * a slide (the studio's model is read without the template).
   */
  sceneIssues?: ReadonlyMap<string, readonly StudioIssue[]>;
  /**
   * Sentences only the outline row shows, by section or scene id, because the card already says
   * them on its face: a shared section's empty required inputs, on its inputs line (N5).
   */
  outlineIssues?: ReadonlyMap<string, readonly StudioIssue[]>;
  /**
   * A control at the end of the toolbar, for what has no other way in: a phone has no right panel.
   * `showOutline` takes a phone to its outline.
   */
  toolbarEnd?(
    context: StudioContext,
    actions: { showOutline(): void },
  ): ReactNode;
}
