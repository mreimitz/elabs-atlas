/**
 * DG-236 — where a flow's ends lie, for its stroke tone (`edges/zone-tone.ts` draws it). React
 * free, so the compiler can use it. A flow whose ends sit in different top-level zones, or one
 * in a zone and one outside every zone, `cross`es a zone border; a flow inside one top-level
 * zone is `inner`; a flow between two elements outside every zone has no zone tone.
 */
export type ZoneTone = "cross" | "inner";

/** The topmost zone an element lies in (itself, when it is a top-level zone); none outside zones. */
function topZone(
  id: string,
  parentOf: ReadonlyMap<string, string>,
  zoneIds: ReadonlySet<string>,
): string | undefined {
  let at = id;
  const seen = new Set<string>();
  for (;;) {
    const parent = parentOf.get(at);
    if (parent === undefined || seen.has(at)) break;
    seen.add(at);
    at = parent;
  }
  return zoneIds.has(at) ? at : undefined;
}

/** `cross`, `inner`, or undefined when neither end lies in a zone. */
export function zoneToneOf(
  fromId: string,
  toId: string,
  parentOf: ReadonlyMap<string, string>,
  zoneIds: ReadonlySet<string>,
): ZoneTone | undefined {
  const from = topZone(fromId, parentOf, zoneIds);
  const to = topZone(toId, parentOf, zoneIds);
  if (from === undefined && to === undefined) return undefined;
  return from === to ? "inner" : "cross";
}
