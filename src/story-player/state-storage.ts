/**
 * Tab-only story session state (DG-289 scope 5; owner decision S16): the URL carries the scene
 * and beat (`#story/<id>/<scene>[/<beat>]`, the controller's `hashFor`), and this tab's
 * `sessionStorage` carries the return stack and the actual history, under the managed account
 * prefix of `src/managed/account-storage.ts` (`atlas.managed.story.<storyId>.v1:<tenant>:<subject>`).
 *
 * - A reload within the tab restores scene, beat, stack and history; closing the tab ends the
 *   session (sessionStorage), and another account on this browser reads nothing (its key
 *   differs). Sign-out removes every `atlas.managed.*` entry of the tab with the rest
 *   (`clearAccountStorage`).
 * - Nothing is ever written to the server: this module makes no request.
 * - RS-26 study 2: the stored session is restored only when it is for the scene the URL names
 *   and every frame origin and history scene still resolves in the manifest; otherwise the URL's
 *   scene opens as a deep link (no history). A corrupt entry is discarded with a one-line notice.
 * - Captures are stored when they survive JSON (a camera, a scroll position); one that does not
 *   is dropped, and so are all of them when the tab's quota refuses the entry.
 */
import { currentStorageAccount } from "../managed/account-storage";
import { findPartOf } from "../routes/find-param";
import type { SceneKey } from "./manifest";
import type {
  Capture,
  EntryKind,
  Frame,
  NavState,
  Navigator,
  Snapshot,
} from "./navigation";
import { DEEP_LINK_PREFIX, MAX_FRAMES, MAX_HISTORY } from "./navigation";

/** Kept in step with `account-storage.ts` (its prefix is what sign-out clears). */
const ACCOUNT_PREFIX = "atlas.managed.";
const VERSION = 1;

export const SESSION_DISCARDED_MESSAGE =
  "Your place in this story could not be restored, so this scene opened on its own.";

/** The storage area: the tab's `sessionStorage` in the browser, a stand-in in tests. */
export type SessionArea = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface StorageOptions {
  /** Present keeps its history separate from reading and other launches. */
  readonly presentationId?: string;
  /** `tenantId:subjectId`; defaults to the signed-in managed account. Null writes nothing. */
  readonly account?: string | null;
  /** Defaults to `window.sessionStorage`. */
  readonly storage?: SessionArea | null;
}

/** The stored form of one tab session. */
interface StoredSession {
  readonly v: typeof VERSION;
  readonly story: string;
  readonly node: SceneKey;
  readonly beat: number;
  readonly route: string | null;
  readonly routeIndex: number | null;
  readonly stack: readonly Frame[];
  readonly history: readonly Snapshot[];
  readonly entry: EntryKind;
}

export type RestoreSource = "session" | "deep-link" | "none";

export interface Restored {
  /** The state to open, or null when the hash names no scene of this story. */
  readonly state: NavState | null;
  readonly source: RestoreSource;
}

/** The account-prefixed key for a story, or null without an account. */
export function storySessionKey(
  storyId: string,
  account: string | null,
  presentationId?: string,
): string | null {
  return account
    ? `${ACCOUNT_PREFIX}story.${encodeURIComponent(storyId)}${presentationId ? `.presentation.${encodeURIComponent(presentationId)}` : ""}.v${VERSION}:${account}`
    : null;
}

function areaOf(options: StorageOptions): SessionArea | null {
  if (options.storage !== undefined) return options.storage;
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null; // Storage blocked by the browser.
  }
}

const accountOf = (options: StorageOptions) =>
  options.account !== undefined ? options.account : currentStorageAccount();

/** The capture as JSON keeps it, or undefined when it does not survive the round trip. */
function storable(capture: Capture): Capture {
  if (capture === undefined) return undefined;
  try {
    const text = JSON.stringify(capture);
    return text === undefined ? undefined : (JSON.parse(text) as Capture);
  } catch {
    return undefined;
  }
}

const frameOf = (f: Frame, keep: boolean): Frame => ({
  origin: f.origin,
  beat: f.beat,
  capture: keep ? storable(f.capture) : undefined,
  routeIndex: f.routeIndex,
  via: f.via,
});

const snapshotOf = (h: Snapshot, keep: boolean): Snapshot => ({
  node: h.node,
  beat: h.beat,
  route: h.route,
  routeIndex: h.routeIndex,
  stack: h.stack.map((f) => frameOf(f, keep)),
  capture: keep ? storable(h.capture) : undefined,
});

function storedOf(
  storyId: string,
  s: NavState,
  keepCaptures: boolean,
): StoredSession {
  return {
    v: VERSION,
    story: storyId,
    node: s.node,
    beat: s.beat,
    route: s.route,
    routeIndex: s.routeIndex,
    stack: s.stack.map((f) => frameOf(f, keepCaptures)),
    history: s.history.map((h) => snapshotOf(h, keepCaptures)),
    entry: s.entry,
  };
}

/**
 * Writes the session for this story under the account's key. Returns false when nothing could be
 * written (no account, storage blocked, quota refused even without captures).
 */
export function saveStorySession(
  nav: Navigator,
  state: NavState,
  options: StorageOptions = {},
): boolean {
  const key = storySessionKey(
    nav.manifest.story,
    accountOf(options),
    options.presentationId,
  );
  const area = areaOf(options);
  if (!key || !area) return false;
  for (const keep of [true, false]) {
    try {
      area.setItem(
        key,
        JSON.stringify(storedOf(nav.manifest.story, state, keep)),
      );
      return true;
    } catch {
      // Quota: try once more without captures.
    }
  }
  try {
    area.removeItem(key);
  } catch {
    // Nothing more to do: the session lives on in memory only.
  }
  return false;
}

/** Removes this story's session for the account (the reader left the story on purpose). */
export function clearStorySession(
  storyId: string,
  options: StorageOptions = {},
): void {
  const key = storySessionKey(
    storyId,
    accountOf(options),
    options.presentationId,
  );
  const area = areaOf(options);
  if (!key || !area) return;
  try {
    area.removeItem(key);
  } catch {
    // Storage blocked: nothing was written either.
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isBeat = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0;
const isIndex = (v: unknown): v is number | null => v === null || isBeat(v);
const isNameOrNull = (v: unknown): v is string | null =>
  v === null || typeof v === "string";

function isFrame(v: unknown): v is Frame {
  return (
    isRecord(v) &&
    typeof v.origin === "string" &&
    isBeat(v.beat) &&
    isIndex(v.routeIndex) &&
    typeof v.via === "string"
  );
}

const isStack = (v: unknown): v is Frame[] =>
  Array.isArray(v) && v.length <= MAX_FRAMES && v.every(isFrame);

function isSnapshot(v: unknown): v is Snapshot {
  return (
    isRecord(v) &&
    typeof v.node === "string" &&
    isBeat(v.beat) &&
    isNameOrNull(v.route) &&
    isIndex(v.routeIndex) &&
    isStack(v.stack)
  );
}

function isStored(v: unknown, storyId: string): v is StoredSession {
  return (
    isRecord(v) &&
    v.v === VERSION &&
    v.story === storyId &&
    typeof v.node === "string" &&
    isBeat(v.beat) &&
    isNameOrNull(v.route) &&
    isIndex(v.routeIndex) &&
    isStack(v.stack) &&
    Array.isArray(v.history) &&
    v.history.length <= MAX_HISTORY &&
    v.history.every(isSnapshot) &&
    (v.entry === "start" || v.entry === "deep-link")
  );
}

/** True when `key` names a scene of this manifest (the controller's own deep-link parser). */
function resolves(nav: Navigator, key: SceneKey): boolean {
  return (
    nav.parseDeepLink(`${DEEP_LINK_PREFIX}${nav.manifest.story}/${key}`)
      ?.node === key
  );
}

function everyKeyResolves(nav: Navigator, s: StoredSession): boolean {
  const keys = [
    s.node,
    ...s.stack.map((f) => f.origin),
    ...s.history.flatMap((h) => [h.node, ...h.stack.map((f) => f.origin)]),
  ];
  return keys.every((key) => resolves(nav, key));
}

/**
 * The state to open for `hash` in this tab. The tab's session is used when it is for the scene
 * the URL names and still resolves; a URL naming another scene is a deep link (the reader
 * followed a link); a corrupt or stale entry is removed and the scene opens as a deep link with
 * a one-line notice.
 */
export function restoreStorySession(
  nav: Navigator,
  hash: string,
  options: StorageOptions = {},
): Restored {
  const target = nav.parseDeepLink(hash);
  if (!target) return { state: null, source: "none" };
  const deepLink = nav.enterDeepLink(hash);
  if (!deepLink) return { state: null, source: "none" };
  const asDeepLink: Restored = { state: deepLink, source: "deep-link" };
  const key = storySessionKey(
    nav.manifest.story,
    accountOf(options),
    options.presentationId,
  );
  const area = areaOf(options);
  if (!key || !area) return asDeepLink;
  let text: string | null;
  try {
    text = area.getItem(key);
  } catch {
    return asDeepLink;
  }
  if (text === null) return asDeepLink;
  const discard = (): Restored => {
    try {
      area.removeItem(key);
    } catch {
      // Storage blocked; the entry is ignored either way.
    }
    return {
      state: {
        ...deepLink,
        notice: {
          code: "session-discarded",
          message: SESSION_DISCARDED_MESSAGE,
        },
      },
      source: "deep-link",
    };
  };
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return discard();
  }
  if (!isStored(stored, nav.manifest.story)) return discard();
  if (stored.node !== target.node) return asDeepLink;
  if (!everyKeyResolves(nav, stored)) return discard();
  return {
    state: {
      node: target.node,
      beat: target.beat,
      route: stored.route,
      routeIndex: stored.routeIndex,
      // The same shape the controller writes (JSON drops an undefined capture).
      stack: stored.stack.map((f) => frameOf(f, true)),
      history: stored.history.map((h) => snapshotOf(h, true)),
      entry: stored.entry,
    },
    source: "session",
  };
}

/**
 * Puts the state's scene and beat in the address bar without adding a browser history entry. A
 * search's `&find=` part stays (DG-520): its marks last until cleared, which removes it.
 */
export function syncStoryUrl(nav: Navigator, state: NavState): void {
  if (typeof window === "undefined") return;
  const hash = `${nav.hashFor(state)}${findPartOf(window.location.hash)}`;
  if (window.location.hash === hash) return;
  window.history.replaceState(window.history.state, "", hash);
}

/** One step's bookkeeping: the URL and the tab's session, nothing else. */
export function persistStoryState(
  nav: Navigator,
  state: NavState,
  options: StorageOptions = {},
): void {
  syncStoryUrl(nav, state);
  saveStorySession(nav, state, options);
}
