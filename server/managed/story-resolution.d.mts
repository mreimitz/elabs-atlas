/**
 * Types of story-resolution.mjs: the DG-288 story resolver and session manifest. The manifest
 * shape is the one typed contract in src/story-player/manifest.ts; this file re-uses it.
 */
import type {
  ManifestConnection,
  ManifestDiagnostic,
  ManifestRoute,
  ManifestScene,
  ManifestSection,
  PlaceholderEntry,
  PlaceholderStatus,
  StoryManifest,
} from "../../src/story-player/manifest";
import type { Story } from "./story-envelope.mjs";

export type StoryView =
  | "revision-live"
  | "revision-pinned"
  | "publication-live"
  | "publication-approved";
export const STORY_VIEWS: readonly StoryView[];
export const DEFAULT_STORY_VIEW: "publication-live";
/** DG-292: `explore` omits presenter notes; `present` (and no mode) carries them (S15). */
export type StoryMode = "explore" | "present";
export const STORY_MODES: readonly StoryMode[];
export const READABLE_STATUS: "ok";
export const PLACEHOLDER_STATUSES: readonly PlaceholderStatus[];

export interface StoryBudgets {
  includeDepth: number;
  embeds: number;
  resolvedBytes: number;
  sourceBytes: number;
  pins: number;
}
export const STORY_BUDGETS: Readonly<StoryBudgets>;
export const ASSET_SCENE_KINDS: Readonly<
  Record<"diagram" | "illustration" | "document-excerpt" | "image", string>
>;
export const STORY_REFERENCE_CODES: Readonly<
  Record<
    string,
    { severity: "error" | "warn"; status: readonly PlaceholderStatus[] }
  >
>;

export const MANIFEST_LIMITS: Readonly<{
  title: 400;
  fallback: 2000;
  beatId: 64;
  beatIds: 256;
  fragment: 400;
}>;
export function clamp(text: unknown, max: number): string;
export function wsReference(
  ref: unknown,
): { documentId: string; fragment: string | null } | null;

export interface CompiledStorySource {
  title: string;
  story: Story | null;
  diagnostics: unknown[];
  notes: Map<string, string>;
}
export function compileStorySource(text: string): CompiledStorySource;

export function placeholder(
  id: string,
  status: PlaceholderStatus,
  fallback?: string | null,
): PlaceholderEntry;
export function isPlaceholder(
  entry: ManifestScene | ManifestSection,
): entry is PlaceholderEntry;

/** One pin of a containing revision (document-pins.mjs). */
export type StoryPin = { reference: string; [key: string]: unknown };

export interface StoryLookupHit {
  status: "published" | "draft" | "withdrawn";
  target: {
    documentId: string;
    revisionId: string;
    publicationId: string | null;
  };
  text?: string;
  pins?: StoryPin[];
}
export type StoryLookup = (input: {
  documentId: string;
  kind: string;
  pin: StoryPin | null;
}) => Promise<StoryLookupHit | null>;

/** The probes of one reference (`partStatus`'s, plus the follow model's Trash probe). */
export interface StoryReferenceProbe {
  current(): Promise<StoryLookupHit | null>;
  publication(publicationId: string): Promise<StoryLookupHit | null>;
  draft(revisionId: string | null): Promise<StoryLookupHit | null>;
  withdrawn(sealed: StoryPin): Promise<StoryLookupHit | null>;
  trashed(): Promise<StoryLookupHit | null>;
}
/** One reference's status in `view`; `publication-approved` holds only the approved pins. */
export function referenceStatus(
  view: StoryView,
  pin: StoryPin | null,
  probe: StoryReferenceProbe,
): Promise<StoryLookupHit | null>;

export interface StoryUsage {
  embeds: number;
  lookups: number;
  sourceBytes: number;
  resolvedBytes: number;
  parses: number;
}

export interface ResolvedStory {
  title: string;
  scenes: ManifestScene[];
  sections: ManifestSection[];
  routes: ManifestRoute[];
  connections: ManifestConnection[];
  diagnostics: ManifestDiagnostic[];
  usage: StoryUsage;
}

export function resolveStory(input: {
  root: {
    documentId: string;
    revisionId: string;
    publicationId?: string | null;
    revisionKind?: "draft" | "publication";
    text: string;
    pins?: StoryPin[];
  };
  lookup: StoryLookup;
  budgets?: Partial<StoryBudgets>;
  compile?: (text: string, revisionId: string | null) => CompiledStorySource;
  observe?: StoryObserver;
}): Promise<ResolvedStory>;

/** DG-295 check mode: what the resolver saw that the manifest does not carry. */
export interface StoryObserver {
  root?(envelope: unknown): void;
  scene?(
    key: string,
    scene: { type: string; entry?: Record<string, unknown> },
  ): void;
  settled?(
    key: string,
    status: string,
    budget: StoryBudgetName | null,
    limit: number | null,
  ): void;
  changed?(key: string): void;
}
export type StoryBudgetName =
  "embeds" | "pins" | "sourceBytes" | "resolvedBytes" | "includeDepth";
export interface StoryInspection {
  manifest: StoryManifest;
  envelope: unknown;
  entries: Map<string, { type: string; entry: Record<string, unknown> }>;
  settled: Map<
    string,
    { status: string; budget: StoryBudgetName | null; limit: number | null }
  >;
  changed: Set<string>;
}

export type ReadinessClass =
  "unavailable" | "restricted" | "over-budget" | "unreachable";
export interface RouteReadiness {
  route: string;
  ready: boolean;
  problems: { class: ReadinessClass; key: string }[];
}
export function storyReadiness(manifest: StoryManifest): RouteReadiness[];
/** DG-292: `explore` drops every scene's `notes` key; `present` and undefined return it as is. */
export function manifestForMode(
  manifest: StoryManifest,
  mode?: StoryMode,
): StoryManifest;

export interface StoryMeasure {
  decisions: number;
  loads: number;
  rows: number;
  lookups: number;
  embeds: number;
  durationMs: number;
}

export interface StoryResolution {
  manifest(input: {
    actor: unknown;
    documentId: string;
    view?: StoryView;
    mode?: StoryMode;
  }): Promise<StoryManifest>;
  check(input: {
    actor: unknown;
    documentId: string;
    view?: StoryView;
  }): Promise<{ story: string; routes: RouteReadiness[] }>;
  inspect(input: {
    actor: unknown;
    documentId: string;
    view?: StoryView;
  }): Promise<StoryInspection>;
}

export function createStoryResolution(config: {
  store: unknown;
  tenantId?: string;
  context?: unknown;
  clock?: () => number;
  budgets?: Partial<StoryBudgets>;
  onMeasure?: (measure: StoryMeasure) => void;
  [key: string]: unknown;
}): StoryResolution;
