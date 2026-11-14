/**
 * DG-202: how catalog search ranks what it finds (owner 2026-10-27): an entry whose name or one of
 * whose aliases starts with the query comes first ("s3" finds Amazon Simple Storage Service by its
 * alias before Amazon S3 Glacier), then one where a word of the name starts with it, then any
 * other match in the name, the reference, an alias or a tag. React free: the reference picker's
 * icon grid, the explorer's Catalog grid and the source completion's catalog candidates share it.
 */

/** What a catalog search reads of an entry. */
export interface IconSearchable {
  label: string;
  /** The entry's catalog name (`aws/storage/simple-storage-service`). */
  name: string;
  aliases?: readonly string[];
  tags?: readonly string[];
}

const startsWord = (text: string, needle: string): boolean =>
  text
    .split(/[\s\-_/.()]+/)
    .some((word) => word !== "" && word.startsWith(needle));

/**
 * How well `item` matches `query`: 0 the name or an alias starts with it, 1 a word of the name
 * does, 2 it is found anywhere else; `null` no match. An empty query matches everything at 0.
 */
export function iconMatchRank(
  item: IconSearchable,
  query: string,
): number | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const label = item.label.toLowerCase();
  const aliases = (item.aliases ?? []).map((alias) => alias.toLowerCase());
  if (label.startsWith(needle) || aliases.some((a) => a.startsWith(needle)))
    return 0;
  if (startsWord(label, needle)) return 1;
  return [label, item.name.toLowerCase(), ...aliases, ...(item.tags ?? [])]
    .map((text) => text.toLowerCase())
    .some((text) => text.includes(needle))
    ? 2
    : null;
}

/** Whether `item`'s name or one of its aliases is `query` itself, any case. */
function isExactMatch(item: IconSearchable, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle !== "" &&
    [item.label, ...(item.aliases ?? [])].some(
      (text) => text.toLowerCase() === needle,
    )
  );
}

/**
 * The items matching `query`, best first; within one rank an entry named exactly the query (or
 * with it as an alias) comes first (DG-259: "Cloud SQL" finds Cloud SQL before Cloud SQL
 * Insights), the rest keep their order.
 */
export function rankIconMatches<T extends IconSearchable>(
  items: readonly T[],
  query: string,
): T[] {
  const ranked: { item: T; rank: number; exact: number; index: number }[] = [];
  items.forEach((item, index) => {
    const rank = iconMatchRank(item, query);
    if (rank !== null)
      ranked.push({ item, rank, exact: isExactMatch(item, query) ? 0 : 1, index });
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || a.exact - b.exact || a.index - b.index)
    .map(({ item }) => item);
}
