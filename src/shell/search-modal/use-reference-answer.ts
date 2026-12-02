/**
 * DG-485 (RS-38 contract 4 section 7): the insert mode's answer. One request of objective
 * `reference` per question and part-type tab, sent 60 ms after the last change, as the find
 * answer is (`useFindAnswer`); a newer question aborts the older request and its late answer is
 * dropped. The picker's rules go with it (`target`, `kinds`, `withinFolderId`): the server leaves
 * out what the target may not reference, so nothing is filtered here.
 */
import { useEffect, useRef, useState } from "react";
import type { ManagedClient } from "../../managed/client";
import {
  FIND_DEBOUNCE_MS,
  FIND_PAGE_LIMIT,
  searchText,
  type HostedSearchFailure,
} from "../../managed/full-text-search";
import type { SearchReferencePage } from "../../managed/guards";
import { managedClient } from "../../managed/store";

export interface ReferenceRequest {
  text: string;
  /** The tab's part types under the target's rules; absent: every type. */
  partTypes?: readonly string[];
  target?: string;
  kinds: readonly string[];
  withinFolderId?: string;
}

export interface ReferenceState {
  /** The question (trimmed) this answer is for. */
  text: string;
  answer: SearchReferencePage | null;
  pending: boolean;
  failure?: HostedSearchFailure;
  retry: () => void;
}

const NO_RETRY = () => {};
const IDLE: ReferenceState = {
  text: "",
  answer: null,
  pending: false,
  retry: NO_RETRY,
};

/**
 * The arguments of one request (`searchReferences` sends objective `reference`). The last word
 * is still being typed and matches as a prefix, as in the find answer (`findOptions`).
 */
export function referenceOptions(request: ReferenceRequest) {
  return {
    query: request.text,
    typing: true,
    limit: FIND_PAGE_LIMIT,
    ...(request.partTypes ? { partTypes: [...request.partTypes] } : {}),
    ...(request.target ? { target: request.target } : {}),
    ...(request.kinds.length ? { kinds: [...request.kinds] } : {}),
    ...(request.withinFolderId
      ? { withinFolderId: request.withinFolderId }
      : {}),
  };
}

/** A 5xx is "unavailable", anything else "failed" (as the find answer says it). */
function failureOf(error: unknown): HostedSearchFailure {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 500 ? "unavailable" : "failed";
}

export function useReferenceAnswer(
  request: ReferenceRequest,
  enabled: boolean,
  client: Pick<ManagedClient, "searchReferences"> = managedClient(),
): ReferenceState {
  const text = enabled ? searchText(request.text) : "";
  // Compared by value: a new array of the same values asks nothing.
  const key = JSON.stringify(
    text ? referenceOptions({ ...request, text }) : null,
  );
  const [state, setState] = useState<ReferenceState>(IDLE);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(0);
  useEffect(() => {
    const mine = ++live.current;
    const options = JSON.parse(key) as ReturnType<
      typeof referenceOptions
    > | null;
    if (!options) {
      setState(IDLE);
      return;
    }
    const abort = new AbortController();
    const retry = () => setAttempt((n) => n + 1);
    setState((prev) => ({ ...prev, pending: true, failure: undefined, retry }));
    const timer = window.setTimeout(() => {
      client.searchReferences({ ...options, signal: abort.signal }).then(
        (answer) => {
          if (live.current !== mine) return;
          setState({
            text: options.query,
            answer,
            pending: false,
            retry,
          });
        },
        (error: unknown) => {
          if (live.current !== mine) return;
          setState({
            text: options.query,
            answer: null,
            pending: false,
            failure: failureOf(error),
            retry,
          });
        },
      );
    }, FIND_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
    // `client` is a module seam: stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return state;
}
