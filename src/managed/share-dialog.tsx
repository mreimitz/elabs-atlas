/**
 * Folder sharing (DG-75 step 2 / DG-73), the data side of the one Access dialog
 * (`access-dialog.tsx`, DG-134): a folder's explicit grants, edited as one complete set and
 * saved with `PUT /folders/{id}/grants` under the folder's `If-Match`, and the colleague search.
 *
 * - The list comes from `GET /folders/{id}/grants` together with its ETag.
 * - A colleague is found by name (`searchPrincipals`, owner requirement of 2026-10-04): a
 *   debounced search from 2 characters, people only. A server without the search (404, 405,
 *   501) or without a directory (503) hides the box with a short note; a 429 asks to try again
 *   shortly. A 401 is a session that ended (DG-278): the sign-in screen, never this note.
 *   "Change owner" uses the same search.
 * - Roles: Reader, Contributor, Co-owner (`folder-owner`). Co-owners are also the `owners`
 *   the request carries, so at least one must remain.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@elabs-ai/components-ui";
import {
  ManagedApiError,
  isAbort,
  isManagedApiError,
  managedErrorMessage,
  needsDirectorySignIn,
  type ManagedClient,
  type SetGrantsInput,
} from "./client";
import type {
  FolderRole,
  GeneralAccessValue,
  Grant,
  InheritedGrant,
  ManagedFolder,
  Page,
  PrincipalDisplay,
} from "./guards";
import { namesakeDetails, type PeoplePickerOption } from "./people-picker";
import { managedClient } from "./store";
import { loginUrl } from "./session-api";

export const SHARE_LABELS = {
  title: (name: string) => `Share “${name}”`,
  description:
    "People listed here get access to this folder and everything in it. Changes apply when you press Done.",
  loading: "Loading people…",
  failed: "Sharing could not be loaded",
  retry: "Try again",
  reload: "Reload",
  people: "People with access",
  empty: "Only you have access. Add a colleague below.",
  group: "Group",
  you: "You",
  addEveryone: "Add everyone signed in to Atlas (Reader)",
  everyoneListed: "Everyone signed in to Atlas is in the list",
  role: (name: string) => `Role of ${name}`,
  remove: (name: string) => `Remove ${name}`,
  addTitle: "Add a colleague",
  searchLabel: "Find a colleague by name",
  searchHint: "Type at least 2 characters of their name.",
  searching: "Searching…",
  found: (count: number) =>
    count === 1 ? "1 colleague found." : `${count} colleagues found.`,
  moreMatches: (limit: number) =>
    `Showing the first ${limit}. Type more of the name to narrow the list.`,
  noMatch: (query: string) =>
    `No colleague matches “${query}”. Check the spelling, or add them by directory ID.`,
  searchUnavailable:
    "Searching by name is not available on this server. Add a colleague by their directory object ID instead.",
  searchBusy: "Too many searches right now. Try again shortly.",
  signInAgain: "Sign in again",
  results: "Colleagues found",
  addResult: (name: string) => `Add ${name}`,
  added: (name: string) => `${name} added. Press Done to share the folder.`,
  hasAccess: "Has access",
  addedBadge: "Added",
  resultId: (objectId: string) => `Directory ID ${objectId.slice(0, 8)}…`,
  byIdTitle: "Add by directory ID",
  addHint:
    "If you know the colleague’s directory object ID (ask them or your administrator), enter it here.",
  objectId: "Directory object ID",
  addRole: "Role",
  add: "Add",
  invalidId:
    "Enter a directory object ID in the form 00000000-0000-0000-0000-000000000000.",
  duplicate: "This person already has access.",
  needOwner: "Keep at least one co-owner.",
  save: "Done",
  saving: "Saving…",
  cancel: "Cancel",
  saved: "Sharing saved",
  newPerson: (objectId: string) => `Directory ID ${objectId.slice(0, 8)}…`,
  stale:
    "Sharing for this folder changed while you were editing. Reload to see the current list, then make your change again.",
  restrictedLabel: "Restricted folder",
  restrictedHint:
    "A restricted folder does not inherit access from the folders above it. Only the people and groups listed here reach it.",
  inheritedHint:
    "This folder inherits access from the folders above it, plus the people listed here.",
  confirmRestrict:
    "Restricting this folder stops it inheriting access from the folders above it. People who only had access through a parent folder lose it.",
  confirmInherit:
    "Making this folder inherited gives it the access of the folders above it as well as the people listed here.",
  confirmLeave: (remaining: string) =>
    `You are removing yourself as a co-owner. After you press Done you can no longer manage this folder; ${remaining} will own it. Only a remaining co-owner can undo this.`,
  confirmSave: "Confirm and save",
  notFound:
    "Atlas could not share with everyone listed. Check the directory IDs you added; if you no longer manage this folder, close this dialog.",
} as const;

export const ROLE_LABELS: Record<FolderRole, string> = {
  reader: "Reader",
  contributor: "Contributor",
  "folder-owner": "Co-owner",
};

/** One grant of a complete set, as a save sends it. */
type Row = Pick<Grant, "principal" | "role">;

/**
 * What a save is based on: the folder's explicit grants, its current `accessMode`, and the one
 * folder aggregate ETag both were read under. `SetGrants` replaces `accessMode` too, so it
 * must come from the same folder version as the `If-Match`, never from a cached sidebar copy.
 */
export interface SharingState {
  grants: Grant[];
  accessMode: ManagedFolder["accessMode"];
  etag: string;
  /** DG-506: who reaches the folder through the folders above, from a server that says. */
  inherited?: InheritedGrant[];
  /** DG-506: General access, from a server that has it (never inside Public, Catalog, Design). */
  generalAccess?: GeneralAccessValue;
}

/** How many times the grants/folder pair is re-read when another change lands in between. */
const SHARING_READS = 2;

/**
 * Read the grants and the folder and keep the pair only when both carry the same folder ETag
 * (the grants ETag is the folder aggregate ETag). A change between the two reads is read
 * again once; if it persists, this is a 409 `conflict` ("changed while editing").
 */
export async function loadSharing(
  client: Pick<ManagedClient, "listGrants" | "getFolder">,
  folderId: string,
  signal?: AbortSignal,
): Promise<SharingState> {
  for (let read = 0; read < SHARING_READS; read += 1) {
    const grants = await client.listGrants(folderId, signal);
    const folder = await client.getFolder(folderId, signal);
    if (grants.etag === folder.etag)
      return {
        grants: grants.value.items,
        accessMode: folder.value.accessMode,
        etag: grants.etag,
        ...(grants.value.inherited
          ? { inherited: grants.value.inherited }
          : {}),
        ...(grants.value.generalAccess
          ? { generalAccess: grants.value.generalAccess }
          : {}),
      };
  }
  throw new ManagedApiError(409, "conflict", SHARE_LABELS.stale);
}

/**
 * Save a complete grant set under the state it was edited from. `acknowledgeLockout` (DG-132)
 * is sent once the person ticked "I understand" for a save that locks people out of diagrams.
 * DG-506: with `generalAccess` the save sends it instead of the access mode.
 */
export function saveSharing(
  client: Pick<ManagedClient, "setGrants">,
  folderId: string,
  state: Pick<SharingState, "accessMode" | "etag">,
  rows: readonly Row[],
  {
    acknowledgeLockout = false,
    generalAccess,
  }: { acknowledgeLockout?: boolean; generalAccess?: GeneralAccessValue } = {},
) {
  return client.setGrants(
    folderId,
    {
      ...grantsInput(state.accessMode, rows, generalAccess),
      ...(acknowledgeLockout ? { acknowledgeLockout: true } : {}),
    },
    state.etag,
  );
}

/**
 * The `SetGrants` body for a complete set of rows. DG-506: with `generalAccess` the body carries
 * it in place of `accessMode` (the server derives the mode from it).
 */
export function grantsInput(
  accessMode: ManagedFolder["accessMode"],
  rows: readonly Row[],
  generalAccess?: GeneralAccessValue,
): SetGrantsInput {
  return {
    ...(generalAccess !== undefined ? { generalAccess } : { accessMode }),
    grants: rows.map((row) => ({
      principal: {
        type: row.principal.type,
        objectId: row.principal.objectId,
        tenantId: row.principal.tenantId,
      },
      role: row.role,
    })),
    owners: rows
      .filter(
        (row) => row.principal.type === "user" && row.role === "folder-owner",
      )
      .map((row) => ({
        type: "user" as const,
        tenantId: row.principal.tenantId,
        objectId: row.principal.objectId,
      })),
  };
}

/** The sentence for a refused save. */
export function shareErrorMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (
      error.code === "conflict" ||
      error.code === "precondition-failed" ||
      error.code === "precondition-required"
    )
      return SHARE_LABELS.stale;
    if (error.code === "not-found") return SHARE_LABELS.notFound;
  }
  return managedErrorMessage(error);
}

/** How many names one search shows (`searchPrincipals` `limit`). */
export const SEARCH_LIMIT = 20;
/** A search starts this long after the last keystroke. */
export const SEARCH_DEBOUNCE_MS = 300;
/** The shortest text that is searched, in characters. */
export const SEARCH_MIN_CHARACTERS = 2;
/** The longest text the server searches (`searchPrincipals`: 128 characters). */
export const SEARCH_MAX_CHARACTERS = 128;

/**
 * The text to search for, or `null` when there is nothing to search yet: trimmed, inner
 * whitespace collapsed, at least `SEARCH_MIN_CHARACTERS` characters, never a control
 * character (the server refuses those).
 */
export function searchText(value: string): string | null {
  const text = value.trim().replace(/\s+/g, " ");
  const length = [...text].length;
  if (length < SEARCH_MIN_CHARACTERS || length > SEARCH_MAX_CHARACTERS)
    return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

/**
 * What a refused search means: `unavailable` (no search on this server: 404, 405/501, or 503
 * without a directory), `busy` (429), or an `error` to show. A 401 is not "no search": the
 * session ended, and `session-end.ts` has already put the sign-in screen up (DG-278).
 */
export function searchRefusal(
  error: unknown,
): "unavailable" | "busy" | "error" {
  if (!isManagedApiError(error)) return "error";
  if ([404, 405, 501, 503].includes(error.status)) return "unavailable";
  if (error.status === 429) return "busy";
  return "error";
}

/**
 * One name search for a folder: people only, the first `SEARCH_LIMIT` matches. DG-276: with
 * `documentId` it searches for that shared document's new owner, which its own owner may do.
 */
export function searchColleagues(
  client: Pick<ManagedClient, "searchPrincipals">,
  folderId: string,
  query: string,
  signal?: AbortSignal,
  documentId?: string,
): Promise<Page<PrincipalDisplay>> {
  return client.searchPrincipals(folderId, {
    query,
    type: "user",
    limit: SEARCH_LIMIT,
    signal,
    ...(documentId === undefined ? {} : { documentId }),
  });
}

export type Search =
  | { kind: "idle" }
  | { kind: "searching"; query: string }
  | {
      kind: "results";
      query: string;
      items: PrincipalDisplay[];
      more: boolean;
    }
  | { kind: "busy" }
  | { kind: "error"; message: string; signIn: boolean };

/**
 * The debounced colleague name search both pickers use (Share and Change owner): people only,
 * from `SEARCH_MIN_CHARACTERS`, and `available` turns false when the server has no search.
 * DG-276: Change owner passes its `documentId`, so the document's own owner may search too.
 */
export function useColleagueSearch(
  folderId: string,
  text: string,
  onUnavailable?: () => void,
  documentId?: string,
): { search: Search; available: boolean } {
  const [search, setSearch] = useState<Search>({ kind: "idle" });
  const [available, setAvailable] = useState(true);
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;
  useEffect(() => {
    if (!available) return;
    const query = searchText(text);
    if (query === null) {
      setSearch({ kind: "idle" });
      return;
    }
    setSearch({ kind: "searching", query });
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchColleagues(
        managedClient(),
        folderId,
        query,
        controller.signal,
        documentId,
      ).then(
        (page) => {
          if (controller.signal.aborted) return;
          setSearch({
            kind: "results",
            query,
            // People only: the request asks for users, and a group is never offered here.
            items: page.items.filter((item) => item.type === "user"),
            more: page.nextCursor !== null,
          });
        },
        (caught: unknown) => {
          if (controller.signal.aborted || isAbort(caught)) return;
          const refusal = searchRefusal(caught);
          if (refusal === "unavailable") {
            unavailable.current?.();
            setAvailable(false);
          } else if (refusal === "busy") setSearch({ kind: "busy" });
          else
            setSearch({
              kind: "error",
              message: managedErrorMessage(caught),
              signIn: needsDirectorySignIn(caught),
            });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text, folderId, documentId, available]);
  return { search, available };
}

/** The sentence under the search field for a search state (or the person just chosen). */
export function colleagueStatus(search: Search, added: string | null): string {
  if (added) return SHARE_LABELS.added(added);
  switch (search.kind) {
    case "searching":
      return SHARE_LABELS.searching;
    case "results":
      return search.items.length === 0
        ? SHARE_LABELS.noMatch(search.query)
        : `${SHARE_LABELS.found(search.items.length)}${search.more ? ` ${SHARE_LABELS.moreMatches(SEARCH_LIMIT)}` : ""}`;
    case "busy":
      return SHARE_LABELS.searchBusy;
    case "error":
      return search.message;
    default:
      return SHARE_LABELS.searchHint;
  }
}

/**
 * Opens Microsoft's sign-in, which returns to this page (owner report 2026-10-21): shown when
 * Atlas holds no Microsoft sign-in for the person (`needsDirectorySignIn`), so the search and
 * adding people work again afterwards. What was not saved yet is lost.
 */
export function SignInAgainButton() {
  return (
    <Button
      size="sm"
      variant="secondary"
      data-slot="directory-sign-in"
      onClick={() => window.location.assign(loginUrl(window.location))}
    >
      {SHARE_LABELS.signInAgain}
    </Button>
  );
}

/**
 * The found colleagues as people-picker rows (the same rows in every colleague picker): a person
 * `state` names (already added, has access, chosen) reads it and is not offered again; two
 * namesakes each show a short directory id.
 */
export function colleagueOptions(
  items: readonly PrincipalDisplay[],
  state: (item: PrincipalDisplay) => string | null,
  label: (name: string) => string,
): PeoplePickerOption[] {
  const detail = namesakeDetails(items, (item) =>
    SHARE_LABELS.resultId(item.objectId),
  );
  return items.map((item) => ({
    key: item.objectId,
    subjectId: item.subjectId,
    name: item.displayName,
    detail: detail(item),
    state: state(item),
    label: label(item.displayName),
  }));
}
