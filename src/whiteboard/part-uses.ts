/**
 * DG-541: where a frame, layout or step of a board is shown: the documents that name that part
 * (`GET /documents/{id}/used-in?part=`), and how many more there are that this person may not
 * open. The board's page reads it (`managedPartUses`); Properties shows it, and deleting the part
 * asks first. Pure, so it is tested without a browser.
 */
import type { UsedInEntry, UsedInPage } from "../managed/guards";
import { isAbort } from "../managed/client";

export interface PartUses {
  readable: readonly UsedInEntry[];
  /** Uses that may not be opened: a number, never a name. */
  unreadable: number;
}

export interface PartUsesReader {
  /** The uses of `part` (`frame:f1`); an answer still fresh is given again. */
  read(part: string): Promise<PartUses>;
  /** The last answer about `part`, at once. */
  known(part: string): PartUses | null;
}

export const placesOf = (uses: PartUses): number =>
  uses.readable.length + uses.unreadable;

/** One page holds every consumer of a part but for a board used a hundredfold: never endless. */
const PAGES = 5;
const FRESH_MS = 30_000;

export function partUsesReader(
  fetchPage: (part: string, cursor: string | null) => Promise<UsedInPage>,
  now: () => number = Date.now,
): PartUsesReader {
  const answers = new Map<string, { at: number; uses: PartUses }>();
  const asked = new Map<string, Promise<PartUses>>();
  const load = async (part: string): Promise<PartUses> => {
    const readable: UsedInEntry[] = [];
    let unreadable = 0;
    let cursor: string | null = null;
    for (let page = 0; page < PAGES; page++) {
      const answer: UsedInPage = await fetchPage(part, cursor);
      readable.push(...answer.items);
      unreadable += answer.unreadableCount ?? 0;
      cursor = answer.nextCursor;
      if (cursor === null) break;
    }
    const uses = { readable, unreadable };
    answers.set(part, { at: now(), uses });
    return uses;
  };
  return {
    known: (part) => answers.get(part)?.uses ?? null,
    read(part) {
      const answer = answers.get(part);
      if (answer && now() - answer.at < FRESH_MS)
        return Promise.resolve(answer.uses);
      const running = asked.get(part) ?? load(part);
      asked.set(part, running);
      const done = () => asked.delete(part);
      running.then(done, done);
      return running;
    },
  };
}

/** What can be removed here and shown elsewhere. */
export interface RemovedPart {
  readonly type: "frame" | "layout" | "step";
  readonly id: string;
}

/** What a removal would leave without its frame, layout or step elsewhere. */
export interface RemovalUses extends PartUses {
  /** The removed parts that are shown somewhere, by type. */
  shown: readonly RemovedPart["type"][];
  /** The server could not say: the person decides without knowing. */
  unknown: boolean;
}

/**
 * The places that show one of `parts`, each document once; null when there are none. A count that
 * may not be named is added up per part, since nothing says whether two of them are the same.
 */
export async function removalUses(
  reader: PartUsesReader,
  parts: readonly RemovedPart[],
): Promise<RemovalUses | null> {
  const answers = await Promise.all(
    parts.map(({ type, id }) =>
      reader.read(`${type}:${id}`).then(
        (uses) => ({ type, uses }),
        (error: unknown) => {
          if (isAbort(error)) throw error;
          return { type, uses: null };
        },
      ),
    ),
  );
  const readable = new Map<string, UsedInEntry>();
  let unreadable = 0;
  const shown: RemovedPart["type"][] = [];
  for (const { type, uses } of answers) {
    if (!uses || placesOf(uses) === 0) continue;
    shown.push(type);
    unreadable += uses.unreadable;
    for (const entry of uses.readable) readable.set(entry.documentId, entry);
  }
  const unknown = answers.some(({ uses }) => uses === null);
  return shown.length === 0 && !unknown
    ? null
    : { readable: [...readable.values()], unreadable, shown, unknown };
}

const places = (n: number) => (n === 1 ? "1 place" : `${n} places`);

export const PART_USES_LABELS = Object.freeze({
  usedIn: (n: number) => `Used in ${places(n)}`,
  title: (shown: RemovalUses["shown"]) =>
    shown.length === 1
      ? `Delete this ${shown[0]}?`
      : shown.length === 0
        ? "Delete anyway?"
        : "Delete what is shown elsewhere?",
  warning: (uses: RemovalUses) => {
    const n = placesOf(uses);
    const they = n === 1 ? "It" : "They";
    if (n === 0)
      return "Atlas could not check whether this is shown in other places. They would show a missing-target note.";
    const what =
      uses.shown.length === 1
        ? `This ${uses.shown[0]} is`
        : "Some of these frames and layouts are";
    return `${what} shown in ${places(n)}. ${they} will show a missing-target note until ${n === 1 ? "it is" : "they are"} updated.`;
  },
  confirm: "Delete anyway",
  list: "Places that show it",
});
