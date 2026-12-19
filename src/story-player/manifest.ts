/**
 * The story session manifest: the one typed contract between its producer and its consumers.
 *
 * Producer: DG-288, `GET /api/v1/stories/{documentId}/manifest?view=` (operation
 * `getStoryManifest`, server/managed/story-resolution.mjs; JSON model `StoryManifest` in
 * schema/managed-api.v1.json). Consumers: the navigation controller (`navigation.ts`), the scene
 * runtime (`adapter.ts`), Explore, the handout and MCP. RS-26 study 6 (placeholders, fixed
 * revision set, per-scene capabilities and notes) and study 2 (runtime identity, compiled exits).
 * Every field below is marked "always" (the producer always sends it) or "optional" (it may be
 * absent); nothing here is a consumer guess any more.
 *
 * Runtime identity (study 1, study 2): every scene and every linked-section instance is keyed by
 * its instance path plus its element id, joined by `/`: `s-open`, `in-first/s-why`,
 * `in-plat/in-pgov/s-how`. Element ids never contain `/`. Scene, section and instance ids share
 * one namespace, so a key names exactly one scene or one section.
 *
 * Fixed revision set (S14, owner decision U3): a session reads one manifest and keeps its
 * revisions. A re-fetch is only consulted for access (`applyRefetch` in navigation.ts): an open
 * tab drops a revoked scene at the next step, and at the latest at the 10-minute browser check.
 */

/** Instance path plus element id, e.g. `in-plat/in-pgov/s-how` (top-level: the bare id). */
export type SceneKey = string;

/** Connection meanings (concept §4). */
export type ConnectionMeaning = "continue" | "explore" | "goto";

/**
 * DG-367: a transition a connection, a scene or the story may name (RS-32 motion contract
 * section 4). The producer sends only these; a name the compiler refuses (L-007) is left out.
 */
export type ManifestTransition = "none" | "fade" | "slide" | "zoom";

/**
 * The one readable status: everything the reader may see, slides, story-owned scenes, asset
 * scenes and shared sections alike (DG-288 ruling 2).
 */
export type ReadableStatus = "ok";

/**
 * Every status that turns a scene or section into a placeholder, the document resolver's names
 * where it has them (DG-288 ruling 3): `restricted` (unknown, unreadable or wrong-kind target,
 * identical for all three), `withdrawn` (the source is in the Trash), `missing` (a readable
 * source lacks the shared section, or the reference is not an Atlas one), `cycle`, `too-deep`
 * (an instance nested deeper than three shared sections) and `over-budget`. The controller
 * treats any status that is not `ok` as a placeholder, so a status added later degrades safely.
 */
export type PlaceholderStatus =
  "restricted" | "withdrawn" | "missing" | "cycle" | "too-deep" | "over-budget";

export type SceneType =
  | "slide"
  | "diagram"
  | "illustration"
  | "chart"
  | "whiteboard"
  | "document-excerpt"
  | "image"
  | "demo"
  | "video";

/**
 * Per-scene capabilities (study 6 table): `show` for every readable scene; `open-in-atlas` too
 * for an asset scene (diagram, illustration, chart, whiteboard, document excerpt, image). A placeholder has none.
 */
export type SceneCapability = "show" | "open-in-atlas";

/**
 * The placeholder shape: exactly these three keys, nothing else of the unreadable source (no
 * title, notes, scenes, exits or source id; study 6 finding 4, DG-288 criterion 3). Cycle and
 * too-deep placeholders are section entries (ruling 17).
 */
export interface PlaceholderEntry {
  /** Always. The runtime key in the consumer's coordinates (the instance key, ruling 1). */
  readonly id: SceneKey;
  /** Always. */
  readonly status: PlaceholderStatus;
  /**
   * Always. The consuming author's fallback text; "" when the author wrote none, and the
   * player then shows a neutral "Content unavailable" (ruling 10).
   */
  readonly fallback: string;
}

/**
 * DG-475: where an illustration scene's live figure stands at one beat (the envelope's beat
 * `figure:`, docs/story-envelope.md section 4), by reference to the figure model the scene's
 * illustration declares. `progress` 0 to 1 runs the assembly and then the hero move (a state
 * without a written progress is the settled figure, progress 1); `state` puts one moving part
 * (the hero, or a part of the hero family) in one of its declared states, `name` null for its
 * rest pose. Part ids and state names are the model's own, checked when the manifest is
 * resolved (server/managed/story-figure.mjs).
 */
export interface BeatFigure {
  /** Always. 0 to 1. */
  readonly progress: number;
  /** Optional: a moving part in a declared state, or at rest (`name: null`). */
  readonly state?: { readonly part: string; readonly name: string | null };
}

export interface ReadableScene {
  /** Always. */
  readonly id: SceneKey;
  /** Always. */
  readonly status: ReadableStatus;
  /** Always. */
  readonly type: SceneType;
  /** Always. The scene's title; its id when the author wrote none. */
  readonly title: string;
  /**
   * Optional: the number of beat positions (builds + 1), absent for one position. Beat 0 is the
   * scene as opened and build n shows at beat n, so a slide with n reveal builds has n + 1
   * positions; a diagram, illustration or chart opens at its first beat, so it has one position per
   * beat (DG-223a ruling, DG-288 ruling 6).
   */
  readonly beats?: number;
  /** Optional: beat ids, index = beat position, sent only when every beat has an id. */
  readonly beatIds?: readonly string[];
  /**
   * Optional (DG-475): an illustration scene's figure per beat, index = beat position (the same
   * index as `beatIds`), null for a beat that names none. Sent only when at least one beat names
   * a figure that fits the illustration's figure model; a beat whose figure does not fit is null
   * here and diagnostic `L-317`. At most `beatIds`' 256 entries.
   */
  readonly beatFigures?: readonly (BeatFigure | null)[];
  /** Optional: the reader explanation (concept §14 "reader comprehension"); never the notes. */
  readonly explanation?: string;
  /**
   * Optional: presenter notes of this scene (S15; a slide's `::notes`, an envelope scene's
   * `notes`). Per scene, never top level (study 6, ruling 5). The controller never shows them;
   * DG-291 reads them.
   */
  readonly notes?: string;
  /**
   * Optional: what this slide is missing, for the presenter's controls only (owner decision
   * 2026-11-09: the audience's screen stays clean). Absent with `mode=explore`, as notes are.
   */
  readonly unfinished?: string;
  /** Optional: the author's fallback, used when the adapter fails to load (concept §14). */
  readonly fallback?: string;
  /** Always (per scene, study 6, ruling 4). */
  readonly capabilities: readonly SceneCapability[];
  /**
   * Always. The document the scene's content comes from: the asset of an asset scene, else the
   * story that owns the scene (the root story, or a shared section's source story).
   */
  readonly documentId: string;
  /** Always. The fixed revision of that document for this session (S14). */
  readonly revisionId: string;
  /** Optional: the publication the revision was read through, when it was. */
  readonly publicationId?: string;
  /**
   * Optional from the contract, always sent by the DG-288 producer (P37): "draft" when the
   * revision is not its document's current publication (editors may present drafts in the
   * `revision-*` views; the slide adapter then shows a Draft strip), else "publication".
   */
  readonly revisionKind?: "draft" | "publication";
  /** Optional: the `#fragment` of an asset scene's reference (a diagram view, a section). */
  readonly fragment?: string;
  /** Optional: true for a `video` scene until RS-26 study 7 settles its source model. */
  readonly provisional?: boolean;
  /**
   * Optional (DG-367): the scene's own transition, the transition order's place 2: a slide
   * header's `transition=` (never the story default or the design's), a native scene's
   * `transition:`. Absent when the scene names none.
   */
  readonly transition?: ManifestTransition;
  /**
   * Optional (DG-371): whole seconds (1 to 300) the scene stays on screen when the story plays
   * automatically: a slide header's `duration=`, a native scene's `duration:`. Absent when unset.
   */
  readonly duration?: number;
  /** Optional (DG-367): true for a slide with `auto-animate=true`; absent otherwise. */
  readonly autoAnimate?: true;
}

export type ManifestScene = ReadableScene | PlaceholderEntry;

/** A readable linked-section instance, compiled into the consumer's coordinates. */
export interface ReadableSection {
  /** Always. The instance key. */
  readonly id: SceneKey;
  /** Always. */
  readonly status: ReadableStatus;
  /** Always. The instance's title, else the source section's, else its id. */
  readonly title: string;
  /** Always. The enclosing instance's key, or null for an instance at the story's top level. */
  readonly parent: SceneKey | null;
  /** Always. The main continuation in order: keys of scenes or nested instances. */
  readonly scenes: readonly SceneKey[];
  /** Always. Member scenes reached only by Explore. */
  readonly details: readonly SceneKey[];
  /** Always. Where the completion exit `done` leads (ruling 16), a scene or instance key, or null. */
  readonly complete: SceneKey | null;
  /** Always. The source story of the section. */
  readonly documentId: string;
  /** Always. The fixed revision of the source story for this session. */
  readonly revisionId: string;
  /** Optional: the publication the source revision was read through, when it was. */
  readonly publicationId?: string;
}

export type ManifestSection = ReadableSection | PlaceholderEntry;

/**
 * One connection, already resolved by the producer: exits are mapped per instance, so `to` is a
 * scene key or an instance key (the controller enters an instance at its first scene).
 */
export interface ManifestConnection {
  /** Always. The connection id, prefixed with its instance path inside an instance. */
  readonly id: string;
  /** Always. A scene key or an instance key (ruling 8). */
  readonly from: SceneKey;
  /** Always. A scene key or an instance key; the controller enters an instance at its first scene. */
  readonly to: SceneKey;
  /** Always. */
  readonly meaning: ConnectionMeaning;
  /** Always. "" when the author wrote none. */
  readonly label: string;
  /** Always (null when none): the instance whose exit this connection leaves through. */
  readonly via?: SceneKey | null;
  /** Optional (DG-367): the connection's `transition:`, place 1 of the order; absent when none. */
  readonly transition?: ManifestTransition;
  /**
   * Optional (DG-370): "link" on a go-to the producer derived from a slide's scene link (an
   * element's `link="#scene"` or words `[words](#scene)`, RS-32 linkElement); absent on every
   * authored connection. One per distinct `from`/`to` pair, none where an authored go-to already
   * joins the two; id `link:<from>:<to>`, meaning `goto`, label "", via null. The player follows
   * it from the slide itself, as a go-to with Return (`navigation.ts` `followLink`); the
   * storyline draws it apart from the authored connections.
   */
  readonly derived?: "link";
}

/** True for a connection derived from a slide link (DG-370), false for an authored one. */
export function isLinkConnection(connection: ManifestConnection): boolean {
  return connection.derived === "link";
}

export interface ManifestRoute {
  /** Always. */
  readonly id: string;
  /** Always. "" when the author wrote none. */
  readonly title: string;
  /** Always (false for every route but the default one). */
  readonly default?: boolean;
  /**
   * Always. Scene and linked-instance keys; owned sections are flattened to scenes (ruling 9).
   * In a story with routes a slide whose retired `hidden=true` keeps it off every route (L-413,
   * RS-32 motion contract section 7) is on none, whatever the route lists.
   */
  readonly stops: readonly SceneKey[];
}

/**
 * One `references`-stage diagnostic of the resolution: `L-311` (restricted or missing),
 * `L-312` (cycle), `L-313` (withdrawn), `L-314` (too deep), `L-315` (over budget), `L-316` (an
 * exit no longer offered; the connection through it is suspended), `L-317` (DG-475: a beat's
 * figure names what the readable illustration's figure model does not have; `beat` is its
 * 1-based position and its `beatFigures` entry is null). Each names the runtime `key` only,
 * never the unreadable source.
 */
export interface ManifestDiagnostic {
  /** Always. */
  readonly code: string;
  readonly [key: string]: unknown;
}

export interface WaitingScreenPointer {
  readonly origin: "story" | "default";
  readonly template: {
    readonly name: string;
    readonly version: string;
    readonly publicationId: string;
    readonly pinned: boolean;
  };
}

/**
 * DG-367: what the player reads of the story's design (RS-32 motion contract section 1), names
 * only: the engine owns every curve and keyframe.
 */
export interface ManifestDesign {
  /** Always. The design's stage transition (place 5 of the order); `fade` when it sets none. */
  readonly stage: { readonly transition: ManifestTransition };
  /** Always. The design's motion block, the section 1 defaults filled in. */
  readonly motion: {
    readonly transitions: readonly string[];
    readonly animations: readonly string[];
    readonly exits: readonly string[];
    readonly speeds: {
      readonly fast: number;
      readonly base: number;
      readonly slow: number;
    };
    readonly easings: readonly ("standard" | "enter" | "exit")[];
    /** The transition per navigation meaning (place 4); absent for a meaning the design does not map. */
    readonly meaning: Readonly<
      Partial<Record<ConnectionMeaning, ManifestTransition>>
    >;
  };
}

export interface StoryManifest {
  /** Optional authored waiting screen; missing means the built-in neutral screen. */
  readonly waitingScreen?: WaitingScreenPointer;
  /**
   * Optional: the root story's `defaults`, each key absent when not set. `transition` (DG-367,
   * place 3 of the transition order); `duration` (DG-371, whole seconds a scene without its own
   * stays on screen when the story plays automatically).
   */
  readonly defaults?: {
    readonly transition?: ManifestTransition;
    readonly duration?: number;
  };
  /**
   * Optional (DG-367): the story's design as the player reads it, when the reader may read the
   * design (the same one `template` names); absent otherwise, and the player falls back to fade.
   */
  readonly design?: ManifestDesign;
  /**
   * Always. The story's document id, the one the route uses; the deep link
   * `#story/<id>/<scene-id>[/<beat>]` names it (ruling 14) and never a revision or publication
   * id (S14, ruling 15).
   */
  readonly story: string;
  /** Always. The story's title ("" when none). */
  readonly title: string;
  /** Always from the producer. The story revision this session reads. */
  readonly revisionId?: string;
  /** Optional: the publication it was read through (the `publication-*` views). */
  readonly publicationId?: string;
  /** Always. When the manifest was resolved (ISO 8601). */
  readonly resolvedAt: string;
  /** Always. Readable scenes and scene placeholders, keyed by runtime key. */
  readonly scenes: readonly ManifestScene[];
  /** Always. Readable linked-section instances and section placeholders. */
  readonly sections: readonly ManifestSection[];
  /** Always. */
  readonly routes: readonly ManifestRoute[];
  /** Always. */
  readonly connections: readonly ManifestConnection[];
  /** Always. The resolution's diagnostics (empty when every reference resolved). */
  readonly diagnostics: readonly ManifestDiagnostic[];
}

const READABLE: ReadonlySet<string> = new Set(["ok"]);

/** True for the three-key placeholder shape (any status that is not readable). */
export function isPlaceholder(
  entry: ManifestScene | ManifestSection,
): entry is PlaceholderEntry {
  return !READABLE.has(entry.status);
}
