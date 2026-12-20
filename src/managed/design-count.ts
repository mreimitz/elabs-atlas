/**
 * DG-329: how many designs of a kind the person may read, as the last read found. Whether
 * Properties offers Switch design depends on it, and it is the one thing a text cannot tell: an
 * opening's shape takes it from here, so a tenant with one design does not see a field or a card
 * come and go. Kept for the account on this browser (`account-storage.ts`, which sign-out
 * clears), so even a tab's first opening has it. A kept value is a guess: every read of the
 * designs writes what it found, and the screen it answers draws from that read. Null before any
 * read, without a signed-in account, or where storage is blocked.
 */
import {
  currentStorageAccount,
  readAccountValue,
  writeAccountValue,
} from "./account-storage";
import type { DesignSection } from "./design-properties-labels";

const NAME = "design-count";

interface Seen {
  count: number;
}
type Kept = Partial<Record<DesignSection, Seen>>;

const isSeen = (value: unknown): value is Seen => {
  const seen = value as Partial<Seen> | null;
  return (
    typeof seen === "object" &&
    seen !== null &&
    Number.isInteger(seen.count) &&
    (seen.count as number) >= 0
  );
};

const isKept = (value: unknown): value is Kept =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(isSeen);

const kept = (section: DesignSection): Seen | null =>
  readAccountValue(NAME, isKept, {})[section] ?? null;

export function lastDesignCount(section: DesignSection): number | null {
  return kept(section)?.count ?? null;
}

/** The account whose designs this page has read (a kept count may be from an earlier visit). */
let readFor: string | null = null;

/** The designs were read in this page, for the signed-in account: the kept count is that read's. */
export function designsReadHere(): boolean {
  const account = currentStorageAccount();
  return account !== null && readFor === account;
}

const seenOf = (list: readonly unknown[]): Seen => ({ count: list.length });

/** Called wherever the designs are read, with what the read found. */
export function rememberDesignCounts(data: {
  storyDesigns: readonly unknown[];
  documentDesigns: readonly unknown[];
}): void {
  readFor = currentStorageAccount();
  writeAccountValue(NAME, {
    story: seenOf(data.storyDesigns),
    document: seenOf(data.documentDesigns),
  } satisfies Kept);
}

/**
 * DG-611: how many cards the choice panel drew as the last read found them: official systems and
 * the other readable ones. The panel's opening holds that many placeholder cards, so the window
 * keeps its size when the read comes. Before any read: one of each.
 */
interface Cards {
  official: number;
  others: number;
}
const CARDS = "design-cards";
const isCards = (value: unknown): value is Cards => {
  const cards = value as Partial<Cards> | null;
  return (
    typeof cards === "object" &&
    cards !== null &&
    Number.isInteger(cards.official) &&
    Number.isInteger(cards.others) &&
    (cards.official as number) >= 0 &&
    (cards.others as number) >= 0
  );
};

export function lastChoiceCards(): Cards {
  return readAccountValue(CARDS, isCards, { official: 1, others: 1 });
}

export function rememberChoiceCards(cards: Cards): void {
  writeAccountValue(CARDS, cards);
}
