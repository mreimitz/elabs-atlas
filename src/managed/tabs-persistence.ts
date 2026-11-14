/**
 * Managed documents open in the shell's tabs (owner decision of 2026-10-06). Their tabs survive
 * a reload per signed-in account (`account-storage.ts`, removed at sign-out), never in the
 * browser-wide tab list another account could read; only document IDs are stored. A restored
 * tab learns its title from the server (a reader's from the published version), and a document
 * that is gone or no longer visible to the person leaves the strip.
 */
import { modeActions, modeStore } from "../shell/mode-store";
import { updateExternalDocument } from "../state/external-documents";
import {
  isManagedPath,
  managedDocumentId,
  managedPath,
} from "../state/managed-path";
import {
  onStorageAccount,
  readAccountValue,
  writeAccountValue,
} from "./account-storage";
import { authorReadRefused, readDocumentOrPublished } from "./published-read";
import { managedClient } from "./store";
import { isCanonicalUuid } from "./uuid";

const NAME = "tabs";
/** No more than this many managed tabs are restored. */
export const MAX_RESTORED_TABS = 24;

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.every((item) => typeof item === "string" && isCanonicalUuid(item));

function openIds(): string[] {
  return modeStore
    .get()
    .openPaths.filter(isManagedPath)
    .map((path) => managedDocumentId(path)!)
    .filter(Boolean);
}

let written = "";
function persist(): void {
  const ids = openIds();
  const value = JSON.stringify(ids);
  if (value === written) return;
  written = value;
  writeAccountValue(NAME, ids);
}

/** This account's stored tabs join the strip; each learns its title from the server. */
function restore(): void {
  const ids = readAccountValue(NAME, isIdList, []).slice(0, MAX_RESTORED_TABS);
  written = JSON.stringify(ids);
  for (const id of ids) {
    const path = managedPath(id);
    modeActions.addTab(path);
    readDocumentOrPublished(managedClient(), id).then(
      (read) => {
        const { title, kind, folderId } =
          read.source === "head" ? read.document : read.published.document;
        updateExternalDocument(path, { title, kind, folderId });
      },
      (error: unknown) => {
        // Gone, or no longer the person's to see: its tab closes quietly.
        if (authorReadRefused(error)) modeActions.dropTab(path);
      },
    );
  }
}

let stop: (() => void) | null = null;

/** Start for a managed session (idempotent); returns the stop function. */
export function startManagedTabs(): () => void {
  if (!stop) {
    restore();
    const unsubscribeTabs = modeStore.subscribe(persist);
    const unsubscribeAccount = onStorageAccount(restore);
    stop = () => {
      unsubscribeTabs();
      unsubscribeAccount();
      stop = null;
    };
  }
  return stop;
}
