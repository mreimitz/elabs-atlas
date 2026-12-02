/**
 * DG-524: an identity picker's search (element edit → Change…), apart from React. Typed text
 * asks the server's reference search, the request the search window's insert mode sends
 * (`referenceOptions`, objective `reference`): whole documents only (`partTypes: ["asset"]`),
 * the kinds an identity may name (`IDENTITY_KINDS`, narrowed by the picker's kind view), and the
 * element's document as `target`, so the server leaves out the document itself and every
 * document that includes it. Each found document becomes a pick (`referenceChoice`). Catalog
 * entries stay local: the catalog the palette reads, ranked by `catalogCandidates`, as before.
 * A catalog-only identity (no workspace) and the Catalog view read no server search. The
 * searches run through `mentionSearcher` (debounced, newest wins) and are given up at
 * `PICKER_LOAD_TIMEOUT_MS`, as the `@` menus' are. The server decides what each read returns;
 * nothing is filtered here for permission.
 */
import { referenceOptions } from "../../shell/search-modal/use-reference-answer";
import { searchText } from "../full-text-search";
import type { MentionReads } from "./mention";
import {
  catalogPicks,
  identityOffers,
  IDENTITY_KINDS,
  PICKER_LOAD_TIMEOUT_MS,
  type KindFilter,
  type PartPick,
  type PickerTimers,
} from "./model";
import { referenceChoice, referenceKinds } from "./reference-choice";

/** What an identity search reads: the reference search and the catalog the palette reads. */
export type IdentityReads = MentionReads;

/**
 * One identity search's answer: the found documents, then the catalog entries; "failed" when
 * the reference search failed or did not answer in time (the catalog entries are kept then:
 * they are read here).
 */
export interface IdentitySearch {
  status: "ready" | "failed";
  found: PartPick[];
}

/** One answer of the identity search, for the query it answered. */
export interface IdentityAnswer {
  query: string;
  search: IdentitySearch;
}

/** The document kinds an identity picker's kind view asks for: none in the Catalog view. */
export function identityKinds(filter: KindFilter): readonly string[] {
  return referenceKinds(filter).filter((kind) =>
    (IDENTITY_KINDS as readonly string[]).includes(kind),
  );
}

/** Whether an identity picker's kind view lists catalog entries (All and Catalog). */
const listsCatalog = (filter: KindFilter) =>
  filter === "any" || filter === "catalog";

/** Only whole documents name an identity. */
const WHOLE_DOCUMENTS: readonly string[] = ["asset"];

const browserTimers: PickerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * The identity search for `query`. With `workspace` and a typed query, a kind view that holds
 * documents asks the reference search (`target` the element's document); the catalog entries
 * matching the query come from the catalog read in All and Catalog. Given up `timeoutMs` after
 * it started: its reads are aborted and the answer is "failed". An abort of `signal` ends it
 * too.
 */
export function searchIdentity(
  reads: IdentityReads,
  query: string,
  signal: AbortSignal,
  {
    selfId,
    workspace,
    filter = "any",
    timers = browserTimers,
    timeoutMs = PICKER_LOAD_TIMEOUT_MS,
  }: {
    selfId?: string | null;
    workspace: boolean;
    filter?: KindFilter;
    timers?: PickerTimers;
    timeoutMs?: number;
  },
): Promise<IdentitySearch> {
  if (signal.aborted) return Promise.resolve({ status: "failed", found: [] });
  return new Promise<IdentitySearch>((resolve) => {
    const reading = new AbortController();
    let ended = false;
    let documents: PartPick[] | null = null;
    let entries: PartPick[] | null = null;
    const end = (status: IdentitySearch["status"]) => {
      if (ended) return;
      ended = true;
      timers.clear(deadline);
      signal.removeEventListener("abort", aborted);
      if (status === "failed") reading.abort();
      resolve({ status, found: [...(documents ?? []), ...(entries ?? [])] });
    };
    const settle = () => {
      if (documents !== null && entries !== null) end("ready");
    };
    const aborted = () => end("failed");
    signal.addEventListener("abort", aborted, { once: true });
    const deadline = timers.set(() => end("failed"), timeoutMs);
    const text = searchText(query);
    const kinds = workspace ? identityKinds(filter) : [];
    if (!text || kinds.length === 0) documents = [];
    else
      reads.client
        .searchReferences({
          ...referenceOptions({
            text,
            kinds,
            partTypes: WHOLE_DOCUMENTS,
            ...(selfId ? { target: selfId } : {}),
          }),
          signal: reading.signal,
        })
        .then(
          (page) => {
            documents = page.items.flatMap((item): PartPick[] => {
              if (item.part) return [];
              const pick = referenceChoice(item)?.pick;
              return pick && identityOffers(pick, workspace) ? [pick] : [];
            });
            settle();
          },
          () => end("failed"),
        );
    if (!listsCatalog(filter)) entries = [];
    else
      void Promise.resolve()
        .then(() => reads.catalog(reading.signal))
        .then(
          (choices) => catalogPicks(choices, query),
          // The catalog is not loaded: nothing to offer.
          () => [],
        )
        .then((picks) => {
          entries = picks;
          settle();
        });
    settle();
  });
}

/**
 * The identity picker's results for `query` from the newest answer: "loading" (nothing listed)
 * until the answer to `query` itself came, then its status and what it found. An answer to an
 * earlier query is never listed as this one's.
 */
export function identityResults(
  query: string,
  answer: IdentityAnswer | null,
): { status: "loading" | "ready" | "failed"; found: PartPick[] } {
  if (answer === null || answer.query !== query)
    return { status: "loading", found: [] };
  return answer.search;
}
