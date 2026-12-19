/**
 * DG-489 step 3: every Home slot loads on its own. One `createTimedLoader` per slot (the
 * Settings loader rule: 8 seconds, then a failure with a new request on "Try again"), so a slot
 * that fails or hangs never holds another one back. This file is the slot state machine over
 * those loaders: what a slot shows (`skeleton`, `ready`, `failed`), the words of a failure, the
 * set of reads Home starts, and the "seen" mark that is sent only after the Since slot has been
 * on screen for five seconds.
 *
 * Not React: the page reads `slotView(state)` from `useTimedLoader(slot.loader)`.
 */
import type { ManagedClient } from "../client";
import type { NeedsList, Page, RecentWorkItem, SinceList } from "../guards";
import {
  createTimedLoader,
  systemClock,
  type LoaderClock,
  type TimedLoader,
  type TimedLoadState,
  type TimedLoaderOptions,
} from "../timed-loader";

/** The slots that read the server (the others of the page are built from these or by later items). */
export type LoadedSlot = "continue" | "needs" | "since";

/** Every slot that can fail: the three above, Earlier's filtered reads and New in Public's listing. */
export type FailingSlot =
  | LoadedSlot
  | "earlier"
  | "newInPublic"
  | "products"
  | "examples"
  | "setup"
  | "shared"
  | "projects";

/** The words of a failed slot, in one place (`conventions/i18n-strings`). */
export const SLOT_LABELS = {
  retry: "Try again",
  names: {
    continue: "Continue",
    needs: "Needs you",
    since: "Since your last visit",
    earlier: "Earlier",
    newInPublic: "New in Public",
    products: "Products",
    examples: "the examples",
    setup: "Get set up",
    shared: "Shared with you",
    projects: "Active projects",
  },
} as const satisfies { retry: string; names: Record<FailingSlot, string> };

/**
 * "Could not load Earlier." The slot says what could not load, never the request's own error
 * text; the button says "Try again".
 */
export function slotFailureText(slot: FailingSlot): string {
  return `Could not load ${SLOT_LABELS.names[slot]}.`;
}

/** What a slot draws. A `skeleton` has the slot's final shape; `refreshing` keeps the old answer. */
export type SlotView<T> =
  | { phase: "skeleton" }
  | { phase: "ready"; value: T; refreshing: boolean }
  | { phase: "failed"; message: string; timedOut: boolean };

export function slotView<T>(state: TimedLoadState<T>): SlotView<T> {
  if (state.status === "error")
    return {
      phase: "failed",
      message: state.error ?? "",
      timedOut: state.timedOut,
    };
  if (state.value !== null)
    return {
      phase: "ready",
      value: state.value,
      refreshing: state.status === "loading",
    };
  return { phase: "skeleton" };
}

/** How long the Since slot is on screen before the "seen" mark is sent. */
export const SEEN_AFTER_MS = 5000;

/**
 * Sends the mark after `delayMs` unless the returned cancel runs first (the slot left the screen,
 * the page closed). A refused mark is not shown: the next visit shows the same rows again.
 */
export function scheduleSeen(
  markSeen: () => Promise<void>,
  {
    delayMs = SEEN_AFTER_MS,
    clock = systemClock,
  }: { delayMs?: number; clock?: LoaderClock } = {},
): () => void {
  const handle = clock.setTimeout(() => {
    markSeen().catch(() => {});
  }, delayMs);
  return () => clock.clearTimeout(handle);
}

export interface HomeSlotsOptions extends TimedLoaderOptions {
  /** Entries the recent read asks for (Continue's cards and Earlier's rows). */
  recentLimit?: number;
  /** Rows the since read asks for (1 to 20). */
  sinceLimit?: number;
}

export interface HomeSlots {
  continue: TimedLoader<Page<RecentWorkItem>>;
  needs: TimedLoader<NeedsList>;
  since: TimedLoader<SinceList>;
  /** Starts every read at once; none waits for another and a failure of one rejects nothing. */
  loadAll(): Promise<void>;
  /** Abandons every request in flight (the page unmounts). */
  abortAll(): void;
}

type HomeClient = Pick<ManagedClient, "listRecent" | "listNeeds" | "listSince">;

export function createHomeSlots(
  client: HomeClient,
  { recentLimit = 9, sinceLimit = 5, ...loader }: HomeSlotsOptions = {},
): HomeSlots {
  const slots = {
    continue: createTimedLoader(
      (signal) => client.listRecent({ limit: recentLimit, signal }),
      loader,
    ),
    needs: createTimedLoader((signal) => client.listNeeds(signal), loader),
    since: createTimedLoader(
      (signal) => client.listSince({ limit: sinceLimit, signal }),
      loader,
    ),
  };
  const all = [slots.continue, slots.needs, slots.since];
  return {
    ...slots,
    loadAll: async () => {
      await Promise.all(all.map((l) => l.load()));
    },
    abortAll: () => all.forEach((l) => l.abort()),
  };
}
