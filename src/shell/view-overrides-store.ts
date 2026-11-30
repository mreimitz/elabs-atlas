/**
 * View mode's per-viewer overrides (maintainer ruling 2026-09-27): "in view mode nothing
 * should be able to change, also moving the nodes is not allowed. Just the layout direction,
 * if it's card or icon [nodeStyle], and then the change from technical to visual [a third
 * field, `lens`, its own `lens-store.ts` — that store already covers the third choice on its
 * own terms (global, URL-hash-carried) rather than through this one]." A viewer may change
 * these without opening the editor, entirely for themself: never written to the file, never
 * marks the document dirty, never enters undo, and a page reload forgets them (the same rule
 * `interaction-store.ts` follows for the details card and the step walk-through).
 *
 * Kept per open document, keyed by `state/override-key.ts`'s `overrideDocKey` — a workspace
 * path, or (unlike `docKey`, which folds every path-less document into one `SHARED_DOC_KEY`) a
 * share link's OWN content id, so two different shared diagrams opened in the same tab never
 * bleed one's override into the other's. `mode-store.ts`'s `moved` carries an open override to
 * a renamed or moved file's new key, the same way it already carries tabs and modes;
 * `closeTabsAt` (a trash) forgets it instead (`forgetAt`, below).
 *
 * Edit mode always shows and lays out the file's own values — the override never applies
 * there, and setting it there rewrites the file for everyone (`top-bar.tsx` `DiagramToggles`,
 * `diagramActions.setTopLevel`).
 *
 * A viewer's override survives edits that leave the field alone, but is dropped for good the
 * moment the field's OWN value actually changes — even if a later edit sets it back to what it
 * was (A→B→A). This module subscribes to `diagram-store.ts` directly (not a component effect),
 * so it runs for the app's whole life, never only while some particular pane happens to stay
 * mounted: while a document stays the CURRENTLY open one, every compile is compared to the
 * previous one (`trackedDirection`/`trackedNodeStyle` below) — a mismatch drops that field's
 * override right away, the instant the value changes. Switching to a DIFFERENT document never
 * touches that document's own override.
 *
 * DG-113 slice 7: the local file's mtime check on reopening (`revisionAtSet`) went with the
 * local workspace store; hosted documents never carried one.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { diagramStore } from "../state/diagram-store";
import { overrideDocKey } from "../state/override-key";
import { parseRoute } from "../routes/use-hash";
import type { DiagramDirection } from "../layout/run-elk";
import type { NodeStyle } from "../spec/dialect";

export interface ViewOverrides {
  direction?: DiagramDirection;
  nodeStyle?: NodeStyle;
}

type ViewOverrideField = keyof ViewOverrides;

interface ViewOverridesState {
  /** Document key → this viewer's own choice for it, field by field. */
  overrides: Record<string, ViewOverrides>;
}

const store = createStore<ViewOverridesState>({ overrides: {} });

const EMPTY_OVERRIDES: ViewOverrides = {};

/** This viewer's own overrides for `key` — empty (the file's own values show) until one is set. */
export function useViewOverrides(key: string): ViewOverrides {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get().overrides[key] ?? EMPTY_OVERRIDES,
  );
}

/** Non-hook read of `useViewOverrides`, for an export that runs outside a render. */
export function viewOverridesOf(key: string): ViewOverrides {
  return store.get().overrides[key] ?? EMPTY_OVERRIDES;
}

/** `entry`, only while `viewing` — the caller falls back to the file's own value otherwise. */
export function activeOverrideValue<T>(
  viewing: boolean,
  entry: T | undefined,
): T | undefined {
  return viewing ? entry : undefined;
}

/**
 * What view mode shows for one field: this viewer's own override while editing is off and one
 * is set, else the file's own value. The one place both the canvas (`canvas-pane.tsx`) and the
 * top bar (`top-bar.tsx`) derive it, so the two can never disagree about what a viewer is
 * looking at.
 */
export function effectiveViewValue<T>(
  viewing: boolean,
  entry: T | undefined,
  fileValue: T,
): T {
  return activeOverrideValue(viewing, entry) ?? fileValue;
}

function withField(
  overrides: Record<string, ViewOverrides>,
  key: string,
  next: ViewOverrides,
): Record<string, ViewOverrides> {
  return { ...overrides, [key]: next };
}

/** Drop one field's override for `key` — a no-op if it was not set. */
function dropField(key: string, field: ViewOverrideField) {
  const { overrides } = store.get();
  const current = overrides[key];
  if (current?.[field] === undefined) return;
  const { [field]: _dropped, ...rest } = current;
  if (Object.keys(rest).length === 0) {
    dropAll(key);
    return;
  }
  store.set({ overrides: withField(overrides, key, rest) });
}

/** Drop every field's override for `key` at once — the reset control. */
function dropAll(key: string) {
  const { overrides } = store.get();
  if (!(key in overrides)) return;
  const { [key]: _o, ...restOverrides } = overrides;
  store.set({ overrides: restOverrides });
}

// ── Drop a stale override once the file itself changes (see the module doc above) ──────────
// Tracks the CURRENTLY OPEN document's own key and its last-seen direction/node style; every
// `diagram-store.ts` change (a keystroke's compile, the edit-mode toggle, a disk reload) runs
// this once.
let trackedKey: string | null = null;
let trackedDirection: DiagramDirection | undefined;
let trackedNodeStyle: NodeStyle | undefined;

diagramStore.subscribe(() => {
  const { path, drawn } = diagramStore.get();
  const route = parseRoute(window.location.hash);
  const key = overrideDocKey(
    path,
    route.kind === "doc" ? route.share : undefined,
  );
  const direction = drawn.spec?.layout.direction;
  const nodeStyle = drawn.ast?.nodeStyle;
  if (key !== trackedKey) {
    trackedKey = key;
    trackedDirection = direction;
    trackedNodeStyle = nodeStyle;
    return;
  }
  if (direction !== trackedDirection) {
    trackedDirection = direction;
    dropField(key, "direction");
  }
  if (nodeStyle !== trackedNodeStyle) {
    trackedNodeStyle = nodeStyle;
    dropField(key, "nodeStyle");
  }
});

export const viewOverrideActions = {
  /**
   * The view-mode control (top-bar.tsx): this viewer's own choice for one field, this document
   * only. Choosing the diagram's OWN current value (`fileValue`) removes the override instead
   * of recording a redundant one that would only ever show as the file's own value anyway.
   */
  setOverride<K extends ViewOverrideField>(
    key: string,
    field: K,
    value: NonNullable<ViewOverrides[K]>,
    fileValue: NonNullable<ViewOverrides[K]>,
  ) {
    if (value === fileValue) {
      dropField(key, field);
      return;
    }
    const { overrides } = store.get();
    const current = overrides[key];
    if (current?.[field] === value) return;
    store.set({
      overrides: withField(overrides, key, { ...current, [field]: value }),
    });
  },
  /** The reset control (top-bar.tsx): back to the diagram's own setting for every field at once. */
  clear(key: string) {
    dropAll(key);
  },
  /**
   * A document (or every document under a moved folder) changed key: carry its open override
   * to the new key, the same way `mode-store.ts`'s
   * `moved` carries tabs and modes — `follow` is that call's own path-rewriter. A share-link key
   * never matches a workspace path, so this is a no-op for one.
   */
  moved(follow: (key: string) => string) {
    const { overrides } = store.get();
    store.set({
      overrides: Object.fromEntries(
        Object.entries(overrides).map(([key, value]) => [follow(key), value]),
      ),
    });
  },
  /** A file or folder is trashed (`mode-store.ts` `closeTabsAt`): forget any override on record
   * for it, or for a file under it — nothing left to apply a viewer's choice TO. */
  forgetAt(path: string) {
    const { overrides } = store.get();
    const keeps = ([key]: [string, unknown]) =>
      key !== path && !key.startsWith(`${path}/`);
    const keptOverrides = Object.fromEntries(
      Object.entries(overrides).filter(keeps),
    );
    if (Object.keys(keptOverrides).length !== Object.keys(overrides).length) {
      store.set({ overrides: keptOverrides });
    }
  },
  /** This document has an override on record right now. */
  hasOverride(key: string): boolean {
    const current = store.get().overrides[key];
    return current !== undefined && Object.keys(current).length > 0;
  },
};
