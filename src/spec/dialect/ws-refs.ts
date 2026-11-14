/**
 * DG-181: hosted `ws/<document id>` references in source text, for publishing a whole folder
 * to Public. A folder's documents name each other as `ws/<id>`; their Public copies must name
 * the copies instead. These helpers find and rewrite exactly those references, in YAML and in
 * Markdown alike, and nothing else: a path-form `ws/folder/file` reference, a `ws/` inside a
 * longer word or path (`aws/<id>`, `x/ws/<id>`) and an id that runs on into more id characters
 * are left alone. A fragment or suffix after the id (`#section:…`, `.yaml`) is kept.
 *
 * Pure and React free: the managed content engine re-exports them for the server.
 */

const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const UUID_ONLY = new RegExp(`^${UUID}$`);
/** A `ws/<uuid>` not preceded by a word or path character and not followed by an id one. */
const WS_REF = () =>
  new RegExp(`(?<![A-Za-z0-9_\\-./])ws/(${UUID})(?![0-9A-Za-z_-])`, "g");

/** The distinct document ids `text` references as `ws/<id>`, lower case, in first-seen order. */
export function wsRefIdsOf(text: string): string[] {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  const seen = new Set<string>();
  for (const match of text.matchAll(WS_REF())) {
    const id = match[1];
    if (id) seen.add(id.toLowerCase());
  }
  return [...seen];
}

/**
 * Rewrites every `ws/<id>` reference in `text` whose id is a key of `map` to `ws/<map[id]>`.
 * Keys and values must be UUIDs (any case; compared and written lower case). Every other
 * byte of `text` is unchanged, so a rewrite never moves a comment or a line. `count` is the
 * number of references rewritten.
 */
export function rewriteWsRefs(
  text: string,
  map: Readonly<Record<string, string>> | ReadonlyMap<string, string>,
): { text: string; count: number } {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  const entries =
    map instanceof Map
      ? [...map.entries()]
      : map && typeof map === "object"
        ? Object.entries(map)
        : null;
  if (!entries) throw new TypeError("map must be an object or a Map");
  const lookup = new Map<string, string>();
  for (const [from, to] of entries) {
    if (
      typeof from !== "string" ||
      typeof to !== "string" ||
      !UUID_ONLY.test(from) ||
      !UUID_ONLY.test(to)
    )
      throw new TypeError("map keys and values must be UUIDs");
    lookup.set(from.toLowerCase(), to.toLowerCase());
  }
  let count = 0;
  const rewritten = text.replace(WS_REF(), (whole, id: string) => {
    const to = lookup.get(id.toLowerCase());
    if (to === undefined) return whole;
    count += 1;
    return `ws/${to}`;
  });
  return { text: rewritten, count };
}
