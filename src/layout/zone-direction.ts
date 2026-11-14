/**
 * DG-122 A — the one effective-direction rule for architecture zones. Every layout pass that
 * asks "which way does this zone flow?" (ELK's runs, the semantic tiers, peer bands, stage
 * columns, notes, edge handles, the plan trace, the advisories) and the dialect upgrade that
 * rewrites a nested `direction` into `flow` read it here, so they can never disagree.
 *
 * - The root flows `root`: the authored `direction:` or the view's override.
 * - `flow: along` takes its parent's effective direction; `flow: across` the other axis. A
 *   top-level zone's parent is the root, so a view rotation turns every `flow` zone with it.
 * - A zone with only the legacy `direction: LR | TB` keeps that absolute value (the behaviour
 *   before DG-122): it does not turn with the view.
 * - A zone with both keys follows `flow` (validation warns on `direction`).
 * - A zone with neither inherits its parent's effective direction.
 *
 * `arrangement: parallel` is not read here: it turns how ELK places the zone's children
 * (`layoutDirection`, run-elk.ts), never the effective direction its child zones are relative to.
 *
 * Pure: no imports beyond types, no state.
 */

export type ZoneAxis = "LR" | "TB";
export type ZoneFlowValue = "along" | "across";

/** What a zone writes about its own axis (compiled zone data or a normalized zone). */
export interface ZoneDirectionKeys {
  direction?: unknown;
  flow?: unknown;
}

/** The other axis. */
export const crossAxis = (direction: ZoneAxis): ZoneAxis =>
  direction === "LR" ? "TB" : "LR";

const isAxis = (value: unknown): value is ZoneAxis =>
  value === "LR" || value === "TB";

/** True when the zone sets its own axis (a `flow`, or a legacy `direction`). */
export function writesZoneAxis(data: ZoneDirectionKeys | undefined): boolean {
  return (
    data !== undefined &&
    (data.flow === "along" || data.flow === "across" || isAxis(data.direction))
  );
}

/**
 * The axis a zone sets for itself given its parent's effective direction, or `undefined` when it
 * writes neither key (it inherits).
 */
export function ownZoneAxis(
  data: ZoneDirectionKeys | undefined,
  parent: ZoneAxis,
): ZoneAxis | undefined {
  if (data?.flow === "along") return parent;
  if (data?.flow === "across") return crossAxis(parent);
  return isAxis(data?.direction) ? data.direction : undefined;
}

/** Any element with a parent and zone data: a React Flow node, an ELK stand-in, an AST zone. */
export interface ZoneDirectionNode {
  parentId?: string;
  data?: ZoneDirectionKeys;
}

/**
 * The effective direction at `id` (`undefined`: the root): its own axis, resolved against its
 * parent's effective direction, else its parent's. Walks up once, then folds down; bounded by
 * the depth (a cycle, which the dialect rejects, stops at the first repeat).
 */
export function effectiveZoneDirection(
  byId: ReadonlyMap<string, ZoneDirectionNode>,
  id: string | undefined,
  root: ZoneAxis,
): ZoneAxis {
  const chain: ZoneDirectionNode[] = [];
  const seen = new Set<string>();
  for (
    let at = id;
    at !== undefined && !seen.has(at) && byId.has(at);
    at = byId.get(at)?.parentId
  ) {
    seen.add(at);
    chain.push(byId.get(at)!);
  }
  let direction = root;
  for (let i = chain.length - 1; i >= 0; i--)
    direction = ownZoneAxis(chain[i]!.data, direction) ?? direction;
  return direction;
}

/**
 * The relative `flow` that draws a legacy absolute `direction` the same way, given the parent's
 * effective direction (under the file's authored root direction): the same axis is `along`.
 */
export function flowForDirection(
  direction: ZoneAxis,
  parent: ZoneAxis,
): ZoneFlowValue {
  return direction === parent ? "along" : "across";
}
