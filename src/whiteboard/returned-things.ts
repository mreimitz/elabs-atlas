/**
 * DG-534: which earlier revisions a whiteboard save names (`returnedFromRevisionIds`) when it
 * brings back something an earlier save deleted: an undo after the delete was saved, or "Keep
 * mine" over another person's. The server accepts a deleted ID only with a named revision that
 * declares it for the same thing (`declaredThings`).
 *
 * No text is read for this at a save: the editor has parsed every text it holds, and notes the
 * things of each one here (`noteThings`). Only a text no editor held (another person's head under
 * "Keep mine", a recovered draft's) is read, once, when a save needs it. React-free.
 */
import { declaredThings, thingId } from "../spec/whiteboard-ids.mjs";
import { parseWhiteboard } from "../spec/whiteboard-source.mjs";

/** The contract's limit (`SaveRevision.returnedFromRevisionIds.maxItems`). */
export const MAX_RETURNED_FROM = 8;

/** The text being saved, the head under it, and room for changes made meanwhile. */
const NOTED = 4;

/** The things of the texts held last, the newest at the end. */
let noted: { text: string; things: ReadonlySet<string> }[] = [];

/** Remembers the `things` a parsed board `text` declares. */
export function noteThings(text: string, things: ReadonlySet<string>): void {
  noted = [...noted.filter((entry) => entry.text !== text), { text, things }];
  if (noted.length > NOTED) noted.shift();
}

function notedThings(text: string): ReadonlySet<string> | null {
  return noted.find((entry) => entry.text === text)?.things ?? null;
}

/** The things the board `text` declares: as noted, else read (and noted) now. */
export function thingsOf(text: string): ReadonlySet<string> {
  const known = notedThings(text);
  if (known) return known;
  const things = declaredThings(parseWhiteboard(text).value);
  noteThings(text, things);
  return things;
}

export interface ReturnLedger {
  /** Another document is held, or none. `recovered`: the revisions a recovered draft names. */
  reset(recovered?: readonly string[]): void;
  /** The editing session holds this head now; the same head again changes nothing. */
  head(id: string, text: string): void;
  /** The text changed: the editor has read the head by now, so its things are taken over. */
  catchUp(): void;
  /**
   * The revisions a save of `text` on top of the head names: the fewest heads of this session
   * that declare what the head no longer does, oldest first, at most `MAX_RETURNED_FROM` (the
   * server's refusal names what is left). Empty when nothing comes back. The same text on the
   * same head gives the same answer, so a retry stays the same request.
   */
  returnedFrom(text: string): string[];
}

export function createReturnLedger(): ReturnLedger {
  /** The heads whose things are known, in the order they were held. */
  let heads: string[] = [];
  /** For each thing its latest unbroken run of `heads` declaring it (both ends included). */
  let runs = new Map<string, { first: number; last: number }>();
  let current: {
    id: string;
    text: string;
    things: ReadonlySet<string> | null;
  } | null = null;
  let recovered: readonly string[] = [];

  function take(things: ReadonlySet<string>): ReadonlySet<string> {
    if (!current) return things;
    current.things = things;
    const at = heads.push(current.id) - 1;
    for (const thing of things) {
      const run = runs.get(thing);
      if (run && run.last === at - 1) run.last = at;
      else runs.set(thing, { first: at, last: at });
    }
    return things;
  }
  function catchUp(): void {
    if (!current || current.things) return;
    const things = notedThings(current.text);
    if (things) take(things);
  }
  return {
    reset(next = []) {
      heads = [];
      runs = new Map();
      current = null;
      recovered = next;
    },
    head(id, text) {
      if (current?.id === id) return;
      // A head no editor has read gave its things to no text of this person's: it is left out.
      catchUp();
      current = { id, text, things: null };
      catchUp();
    },
    catchUp,
    returnedFrom(text) {
      if (!current) return [];
      const held = current.things ?? take(thingsOf(current.text));
      const back = [...thingsOf(text)].filter((thing) => !held.has(thing));
      if (back.length === 0) return [];
      // An ID the head declares for something else is not deleted; the save needs no proof.
      const declared = new Set([...held].map(thingId));
      const gone = back.filter((thing) => !declared.has(thingId(thing)));
      const needed = gone
        .flatMap((thing) => runs.get(thing) ?? [])
        .sort((a, b) => a.last - b.last);
      // The end of the earliest-ending run not covered yet covers the most others.
      const named: string[] = [];
      let covered = -1;
      for (const run of needed) {
        if (run.first <= covered) continue;
        covered = run.last;
        named.push(heads[run.last] as string);
      }
      // What no head of this session declared is new, or the recovered draft's.
      if (needed.length < gone.length)
        for (const id of recovered)
          if (id !== current.id && !named.includes(id)) named.push(id);
      return named.slice(0, MAX_RETURNED_FROM);
    },
  };
}
