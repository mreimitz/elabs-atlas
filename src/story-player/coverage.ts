/**
 * DG-296: the scenes a story session covered, as the follow-up reads them.
 *
 * The navigation history (`NavState.history`) is a Back stack: Back pops it and it keeps at most
 * `MAX_HISTORY` snapshots, so it cannot say what was shown. The coverage list is append-only: one
 * entry each time the session arrives at a scene other than the one it was on, holding the scene's
 * key, the route it was reached on and how many detours deep it sat. Nothing else: no capture, no
 * beat, no time, no notes (owner decisions S15, S16). Coming back out of a detour to the scene it
 * left from adds no entry (the origin was not shown a second time). It lives in the session
 * object only, never in the tab's storage or on the server, so closing the tab leaves nothing.
 */
import type {
  CoveredSceneInfo,
  CoveredVisit,
} from "../managed/story-follow-up";
import { isPlaceholder, type SceneKey, type StoryManifest } from "./manifest";

/** One arrival at a scene; it satisfies `CoveredVisit` of the follow-up composition. */
export interface CoverageEntry extends CoveredVisit {
  readonly node: SceneKey;
  readonly route: string | null;
  readonly stack: { readonly length: number };
}

export interface Coverage {
  /** Records the session's position; a step that stays on the same scene adds nothing. */
  record(state: {
    readonly node: SceneKey;
    readonly route: string | null;
    readonly stack: { readonly length: number };
  }): void;
  /** The arrivals in order (a fresh frozen copy). */
  list(): readonly CoverageEntry[];
}

export function createCoverage(): Coverage {
  const entries: CoverageEntry[] = [];
  return {
    record(state) {
      const last = entries.at(-1);
      if (!state.node || last?.node === state.node) return;
      // Coming back out of a detour (Return, or Back) to the scene it left from is not a second
      // showing of that scene: the detour's origin keeps its one entry.
      if (last && state.stack.length < last.stack.length) {
        let n = entries.length - 1;
        while (n >= 0 && entries[n]!.stack.length !== state.stack.length) n--;
        if (n >= 0 && entries[n]!.node === state.node) return;
      }
      entries.push(
        Object.freeze({
          node: state.node,
          route: state.route,
          stack: Object.freeze({ length: state.stack.length }),
        }),
      );
    },
    list: () => Object.freeze(entries.slice()),
  };
}

const SEP = "/";

/**
 * What the follow-up needs to know about a covered key, read from the session's manifest: the
 * scene's own id (the last segment of its runtime key), the story it lives in (the innermost
 * shared section's source story, DG-294 provenance; the session's story at the top level) and its
 * title, or `null` when the presenter saw a placeholder.
 */
export function describeCovered(
  manifest: StoryManifest,
): (key: SceneKey) => CoveredSceneInfo {
  const scenes = new Map(manifest.scenes.map((s) => [s.id, s]));
  const sections = new Map(manifest.sections.map((s) => [s.id, s]));
  return (key) => {
    const parts = key.split(SEP);
    const sceneId = parts.at(-1) ?? key;
    let sourceStoryId: string | undefined;
    for (let n = parts.length - 1; n > 0 && !sourceStoryId; n--) {
      const section = sections.get(parts.slice(0, n).join(SEP));
      if (section && !isPlaceholder(section))
        sourceStoryId = section.documentId;
    }
    const scene = scenes.get(key);
    const title =
      scene && !isPlaceholder(scene) ? scene.title || scene.id : null;
    return {
      sceneId,
      ...(sourceStoryId && sourceStoryId !== manifest.story
        ? { sourceStoryId }
        : {}),
      title,
    };
  };
}

/** A route's id and title from the manifest, or null for an unknown route. */
export function routeOf(
  manifest: StoryManifest,
): (id: string) => { id: string; title: string } | null {
  return (id) => {
    const route = manifest.routes.find((r) => r.id === id);
    return route ? { id: route.id, title: route.title } : null;
  };
}
