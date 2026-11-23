/**
 * DG-154 — which of the person's drafts are Proposed (concept RS-11 §7): the explorer reads the
 * person's waiting proposals (`GET /proposals?view=mine&status=submitted`) once per explorer
 * session and joins them to the listed drafts in the browser. A proposal names the revision it
 * submitted, so a draft is Proposed while its head is that revision: the version shown is the one
 * waiting in Reviews. A draft edited since reads Draft again (the proposal still waits, for the
 * older version). No server change: the proposal's display model has no document id, only its
 * revision.
 *
 * Nothing is read until a listing asks (`useProposedRevisions`) while the explorer is open; a
 * failed read leaves every draft a Draft. Closing the explorer, or another account signing in,
 * forgets the answer, so the next session asks again.
 */
import { useEffect, useSyncExternalStore } from "react";
import { onStorageAccount } from "../managed/account-storage";
import { INDEX_PAGE_CAP, managedClient } from "../managed/store";
import { createStore } from "../state/create-store";
import { explorerStore } from "./explorer-store";

/** No proposals known: every draft is a Draft. */
export const NO_PROPOSED: ReadonlySet<string> = new Set();

const PAGE_LIMIT = 100;

interface ProposedState {
  status: "idle" | "loading" | "ready";
  revisions: ReadonlySet<string>;
}

const proposedStore = createStore<ProposedState>({
  status: "idle",
  revisions: NO_PROPOSED,
});

let generation = 0;

function forget(): void {
  generation += 1;
  proposedStore.set({ status: "idle", revisions: NO_PROPOSED });
}

onStorageAccount(forget);
let wasOpen = explorerStore.get().open;
explorerStore.subscribe(() => {
  const { open } = explorerStore.get();
  if (wasOpen && !open) forget();
  wasOpen = open;
});

/** Read the person's waiting proposals' revisions, page by page up to the index cap. */
export async function loadProposedRevisions(
  client: Pick<ReturnType<typeof managedClient>, "listProposals">,
): Promise<Set<string>> {
  const revisions = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < INDEX_PAGE_CAP; page += 1) {
    const answer = await client.listProposals({
      view: "mine",
      status: "submitted",
      cursor,
      limit: PAGE_LIMIT,
    });
    for (const proposal of answer.items)
      if (proposal.status === "submitted")
        revisions.add(proposal.submittedRevisionId);
    cursor = answer.nextCursor;
    if (!cursor) break;
  }
  return revisions;
}

function load(): void {
  if (proposedStore.get().status !== "idle") return;
  const asked = generation;
  proposedStore.set({ status: "loading" });
  loadProposedRevisions(managedClient())
    .then((revisions) => {
      if (asked === generation)
        proposedStore.set({ status: "ready", revisions });
    })
    .catch(() => {
      // Drafts stay Drafts; the next explorer session asks again.
      if (asked === generation)
        proposedStore.set({ status: "ready", revisions: NO_PROPOSED });
    });
}

const read = () => proposedStore.get().revisions;

/**
 * The head revisions that wait in Reviews, for the explorer's listings; asks the server once per
 * explorer session when `enabled` (a library listing while the explorer is open).
 */
export function useProposedRevisions(enabled = true): ReadonlySet<string> {
  const open = useSyncExternalStore(
    explorerStore.subscribe,
    () => explorerStore.get().open,
    () => false,
  );
  const ask = enabled && open;
  useEffect(() => {
    if (ask) load();
  }, [ask]);
  return useSyncExternalStore(proposedStore.subscribe, read, read);
}
