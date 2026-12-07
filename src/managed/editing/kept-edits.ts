/**
 * DG-278 (owner decision 2026-10-29): the unsaved editor text a signed-in page kept when its
 * session ended, so the person gets it back after signing in again. Kept in this browser tab's
 * session storage only, one entry per document, keyed by the document and marked with the
 * account (tenant and subject) and the head revision the text was edited on. Only that same
 * account gets it back; another account's entry is discarded unread. An entry goes when it is
 * restored or when a save of its document succeeds.
 *
 * Pure functions over a `Storage`-like object, so the rules are testable without a browser.
 */

const PREFIX = "atlas.kept-edit.v1:";

export interface KeptEdit {
  documentId: string;
  /** The head revision the text was edited on: another head now means a conflict. */
  baseRevisionId: string;
  /** The editor already showed a conflict when the session ended. */
  conflict: boolean;
  text: string;
  /**
   * DG-534: the earlier revisions a save of this whiteboard text names for what it brings back
   * (`returnedFromRevisionIds`), which only the ended session knew. Absent when there are none.
   */
  returnedFromRevisionIds?: string[];
}

interface StoredEdit extends KeptEdit {
  account: string;
}

export type KeptEditStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

const keyOf = (documentId: string) => `${PREFIX}${documentId}`;

function parse(raw: string | null): StoredEdit | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredEdit> | null;
    if (
      value &&
      typeof value.account === "string" &&
      typeof value.documentId === "string" &&
      typeof value.baseRevisionId === "string" &&
      typeof value.conflict === "boolean" &&
      typeof value.text === "string" &&
      (value.returnedFromRevisionIds === undefined ||
        (Array.isArray(value.returnedFromRevisionIds) &&
          value.returnedFromRevisionIds.every((id) => typeof id === "string")))
    )
      return value as StoredEdit;
  } catch {
    // Not ours, or damaged: dropped below.
  }
  return null;
}

/** Keeps `edit` for `account`; false when storage refused it (full or blocked). */
export function keepEdit(
  storage: KeptEditStorage,
  account: string,
  edit: KeptEdit,
): boolean {
  const stored: StoredEdit = {
    account,
    documentId: edit.documentId,
    baseRevisionId: edit.baseRevisionId,
    conflict: edit.conflict,
    text: edit.text,
    ...(edit.returnedFromRevisionIds
      ? { returnedFromRevisionIds: edit.returnedFromRevisionIds }
      : {}),
  };
  try {
    storage.setItem(keyOf(edit.documentId), JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

/**
 * The text kept for `documentId` by `account`, removed as it is taken. An entry of another
 * account (or a damaged one) is removed and never returned.
 */
export function takeKeptEdit(
  storage: KeptEditStorage,
  account: string | null,
  documentId: string,
): KeptEdit | null {
  try {
    const raw = storage.getItem(keyOf(documentId));
    if (raw === null) return null;
    storage.removeItem(keyOf(documentId));
    const stored = parse(raw);
    if (!stored || account === null || stored.account !== account) return null;
    if (stored.documentId !== documentId) return null;
    const { account: _account, ...edit } = stored;
    return edit;
  } catch {
    return null;
  }
}

/** A save of `documentId` succeeded: nothing kept for it is needed any more. */
export function clearKeptEdit(
  storage: KeptEditStorage,
  documentId: string,
): void {
  try {
    storage.removeItem(keyOf(documentId));
  } catch {
    // Storage blocked: nothing was kept either.
  }
}

function keptKeys(storage: KeptEditStorage): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const name = storage.key(index);
    if (name?.startsWith(PREFIX)) keys.push(name);
  }
  return keys;
}

/** Signed in as `account`: every text another account kept on this tab goes unread. */
export function discardOtherAccounts(
  storage: KeptEditStorage,
  account: string | null,
): void {
  try {
    for (const name of keptKeys(storage)) {
      const stored = parse(storage.getItem(name));
      if (!stored || stored.account !== account) storage.removeItem(name);
    }
  } catch {
    // Storage blocked: nothing was kept either.
  }
}

/** Sign-out: every kept text leaves this tab. */
export function clearAllKeptEdits(storage: KeptEditStorage): void {
  try {
    for (const name of keptKeys(storage)) storage.removeItem(name);
  } catch {
    // Storage blocked: nothing was kept either.
  }
}

/** This tab's session storage, or null where the browser blocks it. */
export function keptEditStorage(): KeptEditStorage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}
