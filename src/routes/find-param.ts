/**
 * DG-484 (RS-38 contract 3 section 4): the `&find=<words>` part of an address. The question's
 * folded words (`normalizeText`, the server's own folding), joined by `+`, each URL-encoded; at
 * most 200 characters and 16 words. A malformed or over-long value is dropped (the link still
 * opens, unmarked). Read on the client only: it grants nothing and the server never sees it.
 *
 * Its own module, beside `use-hash.ts` which reads and writes it, so the search modal's model
 * can build a link without the route module's imports.
 */
import { normalizeText } from "../spec/search-fields";

export const FIND_PARAM = "find";
/** The longest `find` value an address carries, in characters as written. */
export const FIND_MAX_CHARS = 200;
/** The most words a `find` value carries (the search's own word bound, `SEARCH_MAX_WORDS`). */
export const FIND_MAX_WORDS = 16;

/** Leading and trailing punctuation: "recovery," finds "recovery." too. */
const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

function foldWord(word: string): string {
  return normalizeText(word).replace(EDGE_PUNCTUATION, "");
}

/** A word as an address writes it: URL-encoded, so a `+` or `&` in it cannot split it. */
const encodeWord = (word: string) => encodeURIComponent(word);

/**
 * The words a question marks at its destination: folded, punctuation trimmed from their ends,
 * each once, in the order typed, as many as fit the bounds (the rest are left out).
 */
export function findWordsOf(question: string): string[] {
  const words: string[] = [];
  let length = 0;
  for (const raw of normalizeText(question).split(/\s+/)) {
    const word = foldWord(raw);
    if (word === "" || words.includes(word)) continue;
    const added = encodeWord(word).length + (words.length > 0 ? 1 : 0);
    if (words.length >= FIND_MAX_WORDS || length + added > FIND_MAX_CHARS)
      break;
    words.push(word);
    length += added;
  }
  return words;
}

/** The value of `find=` for `words`, or `null` when there are none or they break a bound. */
export function writeFind(words: readonly string[]): string | null {
  if (words.length === 0 || words.length > FIND_MAX_WORDS) return null;
  if (words.some((word) => word === "" || /\s/.test(word))) return null;
  const value = words.map(encodeWord).join("+");
  return value.length > FIND_MAX_CHARS ? null : value;
}

/** The words of a `find=` value, or `null` when it is empty, malformed or over a bound. */
export function readFind(value: string): string[] | null {
  if (value === "" || value.length > FIND_MAX_CHARS) return null;
  const parts = value.split("+");
  if (parts.length > FIND_MAX_WORDS) return null;
  const words: string[] = [];
  for (const part of parts) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    const word = foldWord(decoded);
    if (word === "" || /\s/.test(word)) return null;
    if (!words.includes(word)) words.push(word);
  }
  return words;
}

/** `link` with the `find` part for `words` added (`link` itself when there is nothing to add). */
export function withFind(link: string, words: readonly string[]): string {
  const value = writeFind(words);
  return value === null ? link : `${link}&${FIND_PARAM}=${value}`;
}

/** Whether one `&`-separated part of an address is its `find` part. */
const isFindPart = (part: string) => part.startsWith(`${FIND_PARAM}=`);

/**
 * DG-520: the `&find=…` part of `hash` as written, or `""`. A story player that rewrites its
 * address (scene, beat) appends it, so the marks' words stay in the address until cleared.
 */
export function findPartOf(hash: string): string {
  const part = hash.split("&").slice(1).find(isFindPart);
  return part === undefined ? "" : `&${part}`;
}

/** DG-520: `hash` without its `&find=…` part: two addresses that differ only in it name one place. */
export function withoutFindPart(hash: string): string {
  const [body = "", ...parts] = hash.split("&");
  return [body, ...parts.filter((part) => !isFindPart(part))].join("&");
}
