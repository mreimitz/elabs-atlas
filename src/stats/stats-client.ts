/**
 * DG-217: the browser's reads of the statistics routes and of DG-205's batched view counts.
 * Reads only: same-origin with the session cookie, no CSRF token (browser session reads), never
 * cached. A refusal throws the managed `ManagedApiError` with the contract's code, so the
 * panels' loaders (`managed/timed-loader.ts`) show the same sentences as every other tab.
 * React free and store free; `fetcher` is injectable for the Node tests.
 */
import { parseErrorBody } from "../managed/guards";
import {
  isAbort,
  ManagedApiError,
  MANAGED_ERROR_MESSAGES,
} from "../managed/client";
import {
  parseAssetActivity,
  parsePersonalActivity,
  parsePlatformStatistics,
  parseViewCountBatch,
  STATS_WINDOW,
  VIEW_BATCH_LIMIT,
  type AssetActivity,
  type PersonalActivity,
  type PlatformStatistics,
  type ViewCountBatch,
} from "./stats-model";

export type StatsFetch = typeof fetch;

export interface StatsClient {
  assetActivity(
    documentId: string,
    signal?: AbortSignal,
  ): Promise<AssetActivity>;
  personalActivity(signal?: AbortSignal): Promise<PersonalActivity>;
  platformStatistics(signal?: AbortSignal): Promise<PlatformStatistics>;
  /** At most `VIEW_BATCH_LIMIT` ids; ids the caller may not open are left out of the answer. */
  viewCounts(
    documentIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<ViewCountBatch>;
}

/** The path of one statistics read, for the JSON body (and, as in the contract, `format=csv`). */
export const STATS_PATHS = {
  assetActivity: (documentId: string) =>
    `/api/v1/documents/${encodeURIComponent(documentId)}/activity?window=${STATS_WINDOW}`,
  personalActivity: () => `/api/v1/me/activity?window=${STATS_WINDOW}`,
  platformStatistics: () => `/api/v1/admin/statistics?window=${STATS_WINDOW}`,
  viewCounts: (documentIds: readonly string[]) =>
    `/api/v1/stats/views?documentIds=${documentIds
      .map(encodeURIComponent)
      .join(",")}&window=${STATS_WINDOW}`,
} as const;

export function createStatsClient(
  fetcher: StatsFetch = (...args) => globalThis.fetch(...args),
): StatsClient {
  async function read<T>(
    path: string,
    parse: (value: unknown) => T,
    signal?: AbortSignal,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(path, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ManagedApiError(0, "network", MANAGED_ERROR_MESSAGES.network);
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      if (isAbort(error)) throw error;
      body = null;
    }
    if (!response.ok) {
      const envelope = parseErrorBody(body);
      throw new ManagedApiError(
        response.status,
        envelope?.code ??
          (response.status === 401
            ? "authentication-required"
            : "service-unavailable"),
        envelope?.error ?? response.statusText,
        envelope?.requestId ?? null,
      );
    }
    return parse(body);
  }

  return {
    assetActivity: (documentId, signal) =>
      read(STATS_PATHS.assetActivity(documentId), parseAssetActivity, signal),
    personalActivity: (signal) =>
      read(STATS_PATHS.personalActivity(), parsePersonalActivity, signal),
    platformStatistics: (signal) =>
      read(STATS_PATHS.platformStatistics(), parsePlatformStatistics, signal),
    viewCounts: (documentIds, signal) => {
      if (documentIds.length === 0 || documentIds.length > VIEW_BATCH_LIMIT)
        return Promise.reject(
          new ManagedApiError(
            400,
            "invalid-request",
            MANAGED_ERROR_MESSAGES["invalid-request"],
          ),
        );
      return read(
        STATS_PATHS.viewCounts(documentIds),
        parseViewCountBatch,
        signal,
      );
    },
  };
}

let shared: StatsClient | null = null;

/** The page's one statistics client. */
export function statsClient(): StatsClient {
  shared ??= createStatsClient();
  return shared;
}

/**
 * Puts `next` in place of the shared client and returns the one it replaced (`null`: none yet).
 * The Settings preview (development builds) points it at its in-memory sample server.
 */
export function replaceStatsClient(
  next: StatsClient | null,
): StatsClient | null {
  const previous = shared;
  shared = next;
  return previous;
}
