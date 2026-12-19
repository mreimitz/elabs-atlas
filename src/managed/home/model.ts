/**
 * DG-489: what the Home page decides before it draws (RS-39 concept sections 3, 4 and 6). Pure:
 * no React, no network, no clock of its own (`now` is always passed in).
 *
 * - `personState` reads the server's facts, never browser storage.
 * - `slotsFor` lists the slots of a state and their order, wide (two columns) or narrow (one).
 *   It names the slots of later items too (new user, reader, Pinned, Featured, published work),
 *   so the page can skip what is not built yet.
 * - `continueLine`, `whenLabel` and `splitRecent` give a card its one reason line, a relative date
 *   and the cut between the three cards and Earlier.
 */
import { PERSONAL_ROOT_NAME, personalOf } from "../areas";
import type { RecentWorkItem, SubjectDisplay } from "../guards";

// ── Person state (concept section 3) ────────────────────────────────────────────────────

export type PersonState = "new" | "reader" | "author";

export interface PersonFacts {
  /** The person owns at least one document (the server's fact). */
  ownsDocument: boolean;
  /** How many entries the recent read holds (any, not only the cards shown). */
  recentCount: number;
}

/** New user: owns nothing and has no recent entry. Reader: owns nothing, has entries. Else author. */
export function personState(facts: PersonFacts): PersonState {
  if (facts.ownsDocument) return "author";
  return facts.recentCount > 0 ? "reader" : "new";
}

// ── Slots (concept sections 4 and 6) ────────────────────────────────────────────────────

export const HOME_SLOTS = [
  "announcement",
  "continue",
  "pinned",
  "earlier",
  "newInPublic",
  "continueReading",
  "products",
  "startHere",
  "seeWhatGoodLooksLike",
  "needs",
  "since",
  "published",
  "getSetUp",
  "sharedWithYou",
  "activeProjects",
] as const;
export type HomeSlot = (typeof HOME_SLOTS)[number];

/** The slots of the main and the side column, each top to bottom. Narrow: `side` is empty. */
export interface SlotLayout {
  main: HomeSlot[];
  side: HomeSlot[];
}

/**
 * What Home shows for a state. Slots that show "when the person has them" (announcement, Pinned,
 * Products, Your published work, Get set up) are listed always; the page hides an empty one.
 * Continue and Earlier are absent for a reader and a new user; New in Public leads for a reader,
 * and Start here leads for a new user (DG-491).
 */
export function slotsFor(state: PersonState, narrow: boolean): SlotLayout {
  if (narrow) return { main: narrowOrder(state), side: [] };
  switch (state) {
    case "author":
      return {
        main: ["announcement", "continue", "pinned", "earlier", "newInPublic"],
        side: ["needs", "since", "published", "getSetUp"],
      };
    case "reader":
      return {
        main: [
          "announcement",
          "newInPublic",
          "continueReading",
          "pinned",
          "products",
        ],
        side: ["needs", "since", "published", "getSetUp"],
      };
    case "new":
      return {
        main: [
          "announcement",
          "startHere",
          "seeWhatGoodLooksLike",
          "newInPublic",
        ],
        side: ["needs", "since", "getSetUp", "sharedWithYou", "activeProjects"],
      };
  }
}

/** Concept section 6: announcement, Needs you, Continue, Pinned, Earlier, Since, New in Public, published. */
function narrowOrder(state: PersonState): HomeSlot[] {
  switch (state) {
    case "author":
      return [
        "announcement",
        "needs",
        "continue",
        "pinned",
        "earlier",
        "since",
        "newInPublic",
        "published",
        "getSetUp",
      ];
    case "reader":
      return [
        "announcement",
        "needs",
        "newInPublic",
        "continueReading",
        "pinned",
        "products",
        "since",
        "published",
        "getSetUp",
      ];
    case "new":
      return [
        "announcement",
        "needs",
        "startHere",
        "getSetUp",
        "seeWhatGoodLooksLike",
        "sharedWithYou",
        "activeProjects",
        "since",
        "newInPublic",
      ];
  }
}

// ── Dates ───────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

function startOfDay(date: Date): number {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/**
 * A time as a phrase that follows "edited it": "just now", "5 minutes ago", "2 hours ago"
 * (under a day), "yesterday", "on Friday" (two to six calendar days back), then a short date
 * ("on Nov 12", with the year when it is another year). Days count in the reader's local time.
 * A time in the future reads as "just now".
 */
export function whenLabel(at: string | Date, now: Date | number): string {
  const then = new Date(at);
  const nowDate = new Date(now);
  const elapsed = nowDate.getTime() - then.getTime();
  if (!Number.isFinite(elapsed)) return "";
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) return plural(Math.floor(elapsed / MINUTE), "minute");
  if (elapsed < 24 * HOUR) return plural(Math.floor(elapsed / HOUR), "hour");
  const days = Math.round(
    (startOfDay(nowDate) - startOfDay(then)) / (24 * HOUR),
  );
  if (days <= 1) return "yesterday";
  if (days < 7) return `on ${WEEKDAYS[then.getDay()]}`;
  const short = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(then.getFullYear() === nowDate.getFullYear()
      ? {}
      : { year: "numeric" }),
  }).format(then);
  return `on ${short}`;
}

// ── The line of a card ──────────────────────────────────────────────────────────────────

export const CONTINUE_LABELS = {
  newForYou: "New for you",
  unpublishedChanges: "unpublished changes",
} as const;

/**
 * The one reason line of a Continue card or an Earlier row:
 * "You edited it 2 hours ago · unpublished changes",
 * "New for you · your assistant edited it yesterday through MCP",
 * "You opened it on Friday". The "New for you" lead needs `unseen` on an assistant edit;
 * `unpublishedChanges` adds its note after the reason.
 */
export function continueLine(
  entry: Pick<
    RecentWorkItem,
    "lastAction" | "at" | "unseen" | "unpublishedChanges"
  >,
  now: Date | number,
): string {
  const when = whenLabel(entry.at, now);
  let reason: string;
  switch (entry.lastAction) {
    case "assistant-edited":
      reason = entry.unseen
        ? `${CONTINUE_LABELS.newForYou} · your assistant edited it ${when} through MCP`
        : `Your assistant edited it ${when} through MCP`;
      break;
    case "edited":
      reason = `You edited it ${when}`;
      break;
    case "opened":
      reason = `You opened it ${when}`;
      break;
  }
  return entry.unpublishedChanges
    ? `${reason} · ${CONTINUE_LABELS.unpublishedChanges}`
    : reason;
}

// ── Continue and Earlier ────────────────────────────────────────────────────────────────

/** How many cards Continue shows. */
export const CONTINUE_CARDS = 3;

/** The first three entries are the cards, the rest are Earlier (empty with three or fewer). */
export function splitRecent<T>(entries: readonly T[]): {
  cards: T[];
  earlier: T[];
} {
  return {
    cards: entries.slice(0, CONTINUE_CARDS),
    earlier: entries.slice(CONTINUE_CARDS),
  };
}

/**
 * A recent row's place as a card or row says it: "Personal/Documents" reads
 * "Personal › Documents". A colleague's Personal root is named "Personal" in the server's path,
 * so a row with an owner names it the way the sidebar does ("Alice's Personal", `personalOf`),
 * unless its folder is one of the reader's own Personal folders (`inOwnPersonal`: a document
 * handed to a colleague can stay there). A folder below it and an organization root read as
 * they are. The row names the document's owner, not the folder's: a document of one's own in a
 * colleague's Personal root still reads "Personal" (DG-502 adds the folder's owner).
 */
export function placeText(
  place: string,
  owner?: SubjectDisplay,
  inOwnPersonal = false,
): string {
  const parts = place.split("/").filter(Boolean);
  if (owner && !inOwnPersonal && parts[0] === PERSONAL_ROOT_NAME)
    parts[0] = personalOf(owner.displayName);
  return parts.join(" › ");
}
