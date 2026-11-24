/** Story launches keep view/version and return context in this tab only. */
import {
  newPresentationSession,
  withPresentationSession,
  presentationSessionFromHash,
  forgetPresentationSession,
} from "../present/session-identity";
import { StoryVersionChangedError } from "./story-version";
export { STORY_CHANGED } from "./story-version";
import type { SceneSources } from "./scene-sources";
import type { StoryManifest } from "../manifest";
import { createNavigator, type NavState } from "../navigation";
import { saveStorySession } from "../state-storage";
import {
  currentStorageAccount,
  onStorageAccount,
} from "../../managed/account-storage";
import { fetchStoryManifest, type ManifestView } from "./manifest-client";

export interface StoryPreparation {
  readonly view: ManifestView;
  readonly revisionId?: string;
  readonly publicationId?: string;
  readonly scene?: string;
  readonly beat?: number;
  readonly routeId?: string;
  readonly manifest?: StoryManifest;
  readonly state?: NavState | null;
  readonly prepareSources?: (manifest: StoryManifest) => Promise<SceneSources>;
}
interface Launch {
  token: string;
  account: string | null;
  returnHash: string;
  preparation: StoryPreparation;
  expected?: StoryManifest;
  state?: NavState;
  returnState?: NavState;
  manifest?: StoryManifest;
  sources?: SceneSources;
  focusSelector?: string;
  scrollTop?: number;
  scrollPositions?: ReadonlyArray<{ name: string; top: number; left: number }>;
}
const preparations = new Map<
  string,
  () => Promise<StoryPreparation> | StoryPreparation
>();
const launches = new Map<string, Launch>();
let launchSequence = 0;
const returns = new Map<string, Launch>();
onStorageAccount(() => {
  launches.clear();
  returns.clear();
});

export function registerStoryPreparation(
  storyId: string,
  prepare: () => Promise<StoryPreparation> | StoryPreparation,
): () => void {
  preparations.set(storyId, prepare);
  return () => {
    if (preparations.get(storyId) === prepare) preparations.delete(storyId);
  };
}
/**
 * DG-226 (owner decision 2026-11-20): the version the story's open page or studio shows, as a
 * launch would read it (the studio saves its edits first, and refuses while they cannot be
 * saved); `null` when neither has the story open. The PDF export prints this version.
 */
export async function storyShownVersion(
  storyId: string,
): Promise<StoryPreparation | null> {
  const prepare = preparations.get(storyId);
  return prepare ? await prepare() : null;
}
export function storyViewFromHash(hash: string): ManifestView | undefined {
  const view = new URLSearchParams(hash.split("&").slice(1).join("&")).get(
    "view",
  );
  return view === "revision-live" ||
    view === "revision-pinned" ||
    view === "publication-live" ||
    view === "publication-approved"
    ? view
    : undefined;
}
export function storyRevisionFromHash(hash: string): string | undefined {
  return (
    new URLSearchParams(hash.split("&").slice(1).join("&")).get("revision") ||
    undefined
  );
}
export function withStoryVersion(
  hash: string,
  preparation: StoryPreparation,
): string {
  const [head, ...parts] = hash.split("&");
  const kept = parts.filter(
    (part) => !part.startsWith("view=") && !part.startsWith("revision="),
  );
  return [
    head,
    ...kept,
    `view=${preparation.view}`,
    ...(preparation.revisionId
      ? [`revision=${encodeURIComponent(preparation.revisionId)}`]
      : []),
  ].join("&");
}
function held(storyId: string): Launch | undefined {
  const value = launches.get(storyId);
  const token = new URLSearchParams(
    window.location.hash.split("&").slice(1).join("&"),
  ).get("launch");
  return value?.account === currentStorageAccount() &&
    value.token === token &&
    window.location.hash.split(/[&/]/)[1] === storyId &&
    storyViewFromHash(window.location.hash) === value.preparation.view &&
    storyRevisionFromHash(window.location.hash) === value.preparation.revisionId
    ? value
    : undefined;
}
export function storyLaunchState(storyId: string): NavState | undefined {
  return held(storyId)?.state;
}
/** Repeat-readable while this launch is active: React StrictMode replays route effects. */
export function storyLaunchManifest(
  storyId: string,
): StoryManifest | undefined {
  return held(storyId)?.manifest;
}
export function storyLaunchSources(storyId: string): SceneSources | undefined {
  return held(storyId)?.sources;
}
/** Retains the scene and authorized view while deliberately dropping stale version intent. */
export function refreshedStoryHash(hash: string): string {
  return hash
    .split("&")
    .filter(
      (part) => !part.startsWith("revision=") && !part.startsWith("launch="),
    )
    .join("&");
}
export function refreshStory(): void {
  window.history.replaceState(
    window.history.state,
    "",
    refreshedStoryHash(window.location.hash),
  );
  window.location.reload();
}
/** A deliberate Storyline exit is distinct from returning to the launch surface. */
export function exitToStoryline(storyId: string, view?: ManifestView): void {
  forgetPresentationSession(presentationSessionFromHash(window.location.hash));
  launches.delete(storyId);
  returns.delete(storyId);
  window.location.hash = view
    ? withStoryVersion(`#story/${storyId}`, { view })
    : `#story/${storyId}`;
}
export function assertStoryVersion(
  manifest: StoryManifest,
  preparation: StoryPreparation,
  expected?: StoryManifest,
): void {
  if (
    (preparation.revisionId &&
      preparation.revisionId !== manifest.revisionId) ||
    (preparation.publicationId &&
      preparation.publicationId !== manifest.publicationId)
  )
    throw new StoryVersionChangedError();
  if (!expected) return;
  const version = (
    entry: StoryManifest["scenes"][number] | StoryManifest["sections"][number],
  ) =>
    entry.status === "ok"
      ? `${entry.id}:${entry.documentId}:${entry.revisionId}:${entry.publicationId ?? ""}`
      : `${entry.id}:${entry.status}`;
  for (const key of ["scenes", "sections"] as const) {
    const before = expected[key].map(version).sort();
    const after = manifest[key].map(version).sort();
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw new StoryVersionChangedError();
  }
}
export interface StoryLaunchOptions {
  readonly preparation?: StoryPreparation;
  readonly expected?: StoryManifest;
  readonly state?: NavState | null;
  readonly selectedRoute?: string | null;
  /** DG-371: `autoplay` opens the story playing by itself, with no presentation session. */
  readonly mode?: "present" | "rehearse" | "autoplay";
  readonly fetch?: typeof fetch;
}
/** Save preparation and version verification both finish before leaving the current surface. */
export async function launchStory(
  storyId: string,
  options: StoryLaunchOptions = {},
): Promise<void> {
  const returnHash = window.location.hash;
  const active =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const focusSelector = active?.id
    ? `#${CSS.escape(active.id)}`
    : active?.dataset.storyAction
      ? `[data-story-action="${CSS.escape(active.dataset.storyAction)}"]`
      : undefined;
  const scrollTop = document.querySelector<HTMLElement>(
    '[data-slot="explore-opening"]',
  )?.scrollTop;
  const scrollPositions = [
    ...document.querySelectorAll<HTMLElement>("[data-story-scroll]"),
  ].map((element) => ({
    name: element.dataset.storyScroll!,
    top: element.scrollTop,
    left: element.scrollLeft,
  }));
  const account = currentStorageAccount();
  const prepare = preparations.get(storyId);
  const preparation =
    options.preparation ??
    (prepare
      ? await prepare()
      : {
          view: storyViewFromHash(returnHash) ?? "publication-live",
          revisionId: storyRevisionFromHash(returnHash),
        });
  if (
    window.location.hash !== returnHash ||
    currentStorageAccount() !== account
  )
    return;
  // Autoplay reads as the audience window does: the explore manifest, never a note.
  const manifest = await fetchStoryManifest(storyId, {
    mode: options.mode === "autoplay" ? "explore" : "present",
    view: preparation.view,
    fetch: options.fetch,
  });
  const expected = options.expected ?? preparation.manifest;
  assertStoryVersion(manifest, preparation, expected);
  const sources = await preparation.prepareSources?.(manifest);
  if (
    window.location.hash !== returnHash ||
    currentStorageAccount() !== account
  )
    return;
  const nav = createNavigator(manifest);
  const initial =
    options.state ??
    preparation.state ??
    (preparation.scene
      ? nav.enterDeepLink(
          `#story/${storyId}/${preparation.scene}${preparation.beat ? `/${preparation.beat}` : ""}`,
        )
      : null) ??
    nav.start(options.selectedRoute ?? preparation.routeId ?? undefined);
  const state = initial ? structuredClone(initial) : undefined;
  const token = String(++launchSequence);
  launches.set(storyId, {
    token,
    account: currentStorageAccount(),
    returnHash,
    preparation: {
      ...preparation,
      revisionId: manifest.revisionId,
      publicationId: manifest.publicationId,
    },
    expected,
    state,
    returnState:
      options.state || preparation.state
        ? structuredClone(options.state ?? preparation.state!)
        : undefined,
    manifest,
    sources,
    focusSelector,
    scrollTop,
    scrollPositions,
  });
  const hash = state ? nav.hashFor(state) : `#story/${storyId}`;
  const target = withStoryVersion(
    `${hash}&${options.mode ?? "present"}&launch=${token}`,
    { ...preparation, revisionId: manifest.revisionId },
  );
  window.location.hash =
    options.mode === "rehearse" || options.mode === "autoplay"
      ? target
      : withPresentationSession(target, newPresentationSession(storyId));
}
/** Returns to the explicit launch destination; a direct presenter URL has no invented history. */
export function returnFromStory(storyId: string): void {
  forgetPresentationSession(presentationSessionFromHash(window.location.hash));
  const value = held(storyId);
  launches.delete(storyId);
  if (value) {
    returns.set(storyId, value);
    if (value.returnState && value.expected)
      saveStorySession(createNavigator(value.expected), value.returnState);
  }
  const view = storyViewFromHash(window.location.hash);
  window.location.hash =
    value?.returnHash ??
    (view
      ? withStoryVersion(`#story/${storyId}`, { view })
      : `#story/${storyId}`);
}
/** Lets the authoring mount retain its existing surface before consuming focus restoration. */
export function hasStoryReturn(storyId: string): boolean {
  return returns.get(storyId)?.account === currentStorageAccount();
}

export function restoreStoryReturn(storyId: string):
  | {
      routeId?: string;
      focusSelector?: string;
      scrollTop?: number;
      scrollPositions?: ReadonlyArray<{
        name: string;
        top: number;
        left: number;
      }>;
    }
  | undefined {
  const value = returns.get(storyId);
  returns.delete(storyId);
  if (!value || value.account !== currentStorageAccount()) return undefined;
  return {
    routeId: value.state?.route ?? undefined,
    focusSelector: value.focusSelector,
    scrollTop: value.scrollTop,
    scrollPositions: value.scrollPositions,
  };
}

/**
 * DG-364: leaves the presenter layout for the reader at `hash` (the presenter's current scene,
 * `nav.hashFor(state)`), keeping the story version. The presentation session ends here: the
 * audience window shows the presenter has gone, as it does after Close.
 */
export function switchToReader(storyId: string, hash: string): void {
  markLeft(storyId);
  const view = storyViewFromHash(window.location.hash);
  const revisionId = storyRevisionFromHash(window.location.hash);
  window.location.hash = view
    ? withStoryVersion(hash, { view, ...(revisionId ? { revisionId } : {}) })
    : hash;
}

function markLeft(storyId: string): void {
  forgetPresentationSession(presentationSessionFromHash(window.location.hash));
  const value = held(storyId);
  launches.delete(storyId);
  if (value) returns.set(storyId, value);
}
