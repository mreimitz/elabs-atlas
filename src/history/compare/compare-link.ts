/**
 * DG-214: the address of one comparison. `#m/doc/<id>&compare=<from>..<to>` opens the document
 * with the compare review on top; `from` is the left (older) version, `to` the right.
 */
import { isCanonicalUuid } from "../../managed/uuid";

export const COMPARE_PARAM = "compare";

export interface ComparePair {
  from: string;
  to: string;
}

/** `<from>..<to>`, the value of the `compare` parameter. */
export function formatComparePair(pair: ComparePair): string {
  return `${pair.from}..${pair.to}`;
}

/** The pair a `compare` value names; two canonical UUIDs, else `null` (a malformed link is not read). */
export function parseComparePair(value: string | null | undefined) {
  if (typeof value !== "string") return null;
  const [from, to, ...rest] = value.split("..");
  if (rest.length > 0 || !isCanonicalUuid(from) || !isCanonicalUuid(to))
    return null;
  return { from, to } satisfies ComparePair;
}

/** The pair a hash's `&compare=` part names, if any. */
export function compareFromParts(parts: readonly string[]): ComparePair | null {
  const part = parts.find((p) => p.startsWith(`${COMPARE_PARAM}=`));
  return part ? parseComparePair(part.slice(COMPARE_PARAM.length + 1)) : null;
}

/** The hash of a document opened on a comparison. */
export function compareHash(documentId: string, pair: ComparePair): string {
  return `#m/doc/${documentId}&${COMPARE_PARAM}=${formatComparePair(pair)}`;
}

/** The full link to copy, for `origin` and `pathname` of the running page. */
export function compareUrl(
  location: { origin: string; pathname: string },
  documentId: string,
  pair: ComparePair,
): string {
  return `${location.origin}${location.pathname}${compareHash(documentId, pair)}`;
}

/** The pair with its sides exchanged. */
export function swapPair(pair: ComparePair): ComparePair {
  return { from: pair.to, to: pair.from };
}
