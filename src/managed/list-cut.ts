/**
 * A picker's list that stopped before its end, with nothing typed: the one rule for "was cut",
 * and the one sentence said then (`ListCutLine` draws it). Every list that says it has a search
 * by name. No React.
 */
export const LIST_CUT_LINE =
  "Not everything is listed. Type a name to find the rest.";

/** A list as read; `cut` is there only when the list was cut. */
export type Listed<T> = T[] & { readonly cut?: boolean };

/**
 * Whether a list read with nothing `typed` stopped before its end: a source had `more` pages
 * left, or more than `limit` candidates were `found`.
 */
export const wasCut = (
  typed: string,
  found: number,
  limit: number,
  more = false,
): boolean => typed.trim() === "" && (more || found > limit);

/** `items`, marked when cut. */
export const listed = <T>(items: T[], cut: boolean | undefined): Listed<T> =>
  cut ? Object.assign(items, { cut: true }) : items;
