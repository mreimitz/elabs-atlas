/**
 * Per-account browser storage for the managed UI (owner decision of 2026-10-06): what one
 * signed-in person kept open (tabs, filters) survives a reload, keyed by tenant and
 * subject so another account on this browser never reads it, and is removed at sign-out. Only
 * document IDs and times are stored here, never titles or diagram text.
 */
const PREFIX = "atlas.managed.";
/** Kept in step with `project-board-model.ts` (a literal here keeps this module dependency free). */
const PROJECT_FILTERS_KEY = "atlas.projects.filters";

let account: string | null = null;
const listeners = new Set<() => void>();

/** The gate's managed session is known (or `null` when there is none). */
export function setStorageAccount(
  subject: { tenantId: string; id: string } | null,
): void {
  const next = subject ? `${subject.tenantId}:${subject.id}` : null;
  if (next === account) return;
  account = next;
  if (next) removeRetiredRecent();
  listeners.forEach((listener) => listener());
}

/**
 * DG-487: the recent list lives on the server now. What older versions stored in this browser
 * under the account storage name `recent` (`atlas.managed.recent.v1:<account>`) leaves at the
 * next sign-in, for every account that stored it here.
 */
function removeRetiredRecent(): void {
  try {
    const retired: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const name = localStorage.key(index);
      if (name?.startsWith(`${PREFIX}recent.v1:`)) retired.push(name);
    }
    retired.forEach((name) => localStorage.removeItem(name));
  } catch {
    // Storage blocked or absent: nothing was stored either.
  }
}

/** The signed-in managed account as `tenantId:subjectId`, or null (DG-278 kept edits). */
export function currentStorageAccount(): string | null {
  return account;
}

/** The signed-in person's subject ID, as a revision's `actorId` names them, or null. */
export function currentSubjectId(): string | null {
  return account === null ? null : account.slice(account.indexOf(":") + 1);
}

/** Called when the account changes (a reader reloads its state). */
export function onStorageAccount(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function key(name: string): string | null {
  return account ? `${PREFIX}${name}.v1:${account}` : null;
}

/** The value stored for this account, else `fallback` (no account, missing, invalid, blocked). */
export function readAccountValue<T>(
  name: string,
  valid: (value: unknown) => value is T,
  fallback: T,
): T {
  const at = key(name);
  if (!at) return fallback;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(at) ?? "null");
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writeAccountValue(name: string, value: unknown): void {
  const at = key(name);
  if (!at) return;
  try {
    localStorage.setItem(at, JSON.stringify(value));
  } catch {
    // Storage full or blocked: recents and tabs are a convenience.
  }
}

/** Sign-out: every managed account's stored state leaves this browser. */
export function clearAccountStorage(): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const name = localStorage.key(index);
      if (name?.startsWith(PREFIX)) keys.push(name);
    }
    keys.forEach((name) => localStorage.removeItem(name));
    // DG-261: the Projects board's filters (`atlas.projects.filters`, contract §7) go too.
    localStorage.removeItem(PROJECT_FILTERS_KEY);
  } catch {
    // Storage blocked: nothing was written either.
  }
  // DG-289: the story player keeps this tab's place in a story (`story-player/state-storage.ts`)
  // in sessionStorage under the same prefix; it leaves at sign-out too.
  try {
    const keys: string[] = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const name = sessionStorage.key(index);
      if (name?.startsWith(PREFIX)) keys.push(name);
    }
    keys.forEach((name) => sessionStorage.removeItem(name));
  } catch {
    // No sessionStorage (blocked, or outside a browser): nothing was written either.
  }
}
