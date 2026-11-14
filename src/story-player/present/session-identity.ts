/** A presentation instance is a routing identity, never permission to read its story. */
import {
  currentStorageAccount,
  onStorageAccount,
} from "../../managed/account-storage";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isPresentationSessionId = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

export function presentationSessionFromHash(hash: string): string | null {
  const values = new URLSearchParams(hash.split("&").slice(1).join("&")).getAll(
    "session",
  );
  return values.length === 1 && isPresentationSessionId(values[0])
    ? values[0]
    : null;
}

export function withPresentationSession(
  hash: string,
  sessionId: string,
): string {
  if (!isPresentationSessionId(sessionId))
    throw new Error("Invalid presentation session");
  return [
    ...hash.split("&").filter((part) => !part.startsWith("session=")),
    `session=${sessionId}`,
  ].join("&");
}

interface HeldSession {
  story: string;
  account: string | null;
  blank: boolean;
}
const active = new Map<string, HeldSession>();
const openings = new Map<string, string>();
let reloadClaimed = false;
const navigation = performance.getEntriesByType?.("navigation")[0] as
  PerformanceNavigationTiming | undefined;
const reloadedHash =
  navigation?.type === "reload" ? globalThis.location?.hash : undefined;
const storageKey = (id: string) =>
  `atlas.managed.presentation.${id}.v1:${currentStorageAccount() ?? "anonymous"}`;
function read(id: string): HeldSession | null {
  try {
    const value: unknown = JSON.parse(
      sessionStorage.getItem(storageKey(id)) ?? "null",
    );
    if (
      value &&
      typeof value === "object" &&
      "story" in value &&
      typeof value.story === "string" &&
      "account" in value &&
      value.account === currentStorageAccount() &&
      "blank" in value &&
      typeof value.blank === "boolean"
    )
      return value as HeldSession;
  } catch {
    /* Storage is optional; a blocked reload opens an independent presentation. */
  }
  return null;
}
function write(id: string, value: HeldSession): void {
  active.set(id, value);
  try {
    sessionStorage.setItem(storageKey(id), JSON.stringify(value));
  } catch {
    /* Tab-only fallback. */
  }
}
let previousAccount = currentStorageAccount();
onStorageAccount(() => {
  if (previousAccount !== null || active.size) reloadClaimed = true;
  previousAccount = currentStorageAccount();
  active.clear();
  openings.clear();
});

/** Called for every explicit Present action, even when this story was presented earlier. */
export function newPresentationSession(story: string): string {
  const id = crypto.randomUUID();
  write(id, { story, account: currentStorageAccount(), blank: false });
  return id;
}

/** Reuse only our live launch or this tab's normal reload; copied URLs start independently. */
export function ensurePresentationSession(story: string, hash: string): string {
  const opening = `${story}\n${hash}`;
  const prior = openings.get(opening);
  if (prior && active.get(prior)?.account === currentStorageAccount())
    return prior;
  const requested = presentationSessionFromHash(hash);
  const held = requested ? active.get(requested) : undefined;
  if (held?.story === story && held.account === currentStorageAccount())
    return requested!;
  if (!reloadClaimed && hash === reloadedHash && requested) {
    reloadClaimed = true;
    const saved = read(requested);
    if (saved?.story === story) {
      active.set(requested, saved);
      return requested;
    }
  }
  reloadClaimed = true;
  const created = newPresentationSession(story);
  openings.set(opening, created);
  return created;
}

export function presentationBlank(sessionId: string): boolean {
  return (active.get(sessionId) ?? read(sessionId))?.blank ?? false;
}
export function rememberPresentationBlank(
  sessionId: string,
  blank: boolean,
  story: string,
): void {
  const held = active.get(sessionId) ??
    read(sessionId) ?? { story, account: currentStorageAccount(), blank };
  if (held.story === story) write(sessionId, { ...held, blank });
}
export function forgetPresentationSession(sessionId: string | null): void {
  if (!sessionId) return;
  active.delete(sessionId);
  for (const [key, id] of openings) if (id === sessionId) openings.delete(key);
  try {
    sessionStorage.removeItem(storageKey(sessionId));
  } catch {
    /* Storage unavailable. */
  }
}
