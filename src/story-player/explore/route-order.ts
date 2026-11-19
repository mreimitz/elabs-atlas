/**
 * DG-361: one left-to-right order for every route of a story, so the story page can draw each
 * route as a line over shared columns. React-free and deterministic.
 *
 * Every pair of neighbouring stops on a route says "a comes before b". The main route's pairs
 * are taken first, then each other route's in authored order. A pair that contradicts the pairs
 * already taken (b already comes before a) is left out and recorded as a conflict of that route:
 * the main route's order always wins, then the earlier routes'. A topological sort then orders
 * the stops; when several may come next, the one seen first wins (main route first, then each
 * further route's new stops in their order).
 */

export interface OrderRoute {
  readonly id: string;
  readonly default?: boolean;
  readonly stops: readonly string[];
}

/** On `route`, `a` directly precedes `b`, but the merged order draws `b` first. */
export interface OrderConflict {
  readonly route: string;
  readonly a: string;
  readonly b: string;
}

export interface MergedOrder {
  /** Every stop of every route, once. */
  readonly order: readonly string[];
  readonly conflicts: readonly OrderConflict[];
}

/** The main route first (the default, else the first), then the others in authored order. */
export function rankedRoutes<R extends OrderRoute>(
  routes: readonly R[],
): readonly R[] {
  const main = routes.find((r) => r.default) ?? routes[0];
  return main ? [main, ...routes.filter((r) => r !== main)] : [];
}

/** One stop move of a story-wide Earlier or Later: `stop` goes to index `to` on `route`. */
export interface StopMove {
  readonly route: string;
  readonly stop: string;
  readonly to: number;
}

/**
 * Story-wide Earlier (`by` -1) or Later (+1) of stop `key` (owner decision 2026-11-19, scene order
 * is story-wide): the stop trades places with its neighbour, the nearest stop before it (after
 * it) in the merged order that shares a route with it, on every route where the two sit side by
 * side. Without a conflicting route that is every route holding both, so nothing else moves and
 * no new conflict arises. Null at either end, or when no route has the two side by side.
 */
export function storyWideMove(
  routes: readonly OrderRoute[],
  key: string,
  by: -1 | 1,
): { readonly neighbour: string; readonly moves: readonly StopMove[] } | null {
  const { order } = mergeRouteOrder(routes);
  const at = order.indexOf(key);
  if (at < 0) return null;
  const holding = routes.filter((r) => r.stops.includes(key));
  let neighbour: string | null = null;
  for (let i = at + by; i >= 0 && i < order.length; i += by) {
    const candidate = order[i]!;
    if (holding.some((r) => r.stops.includes(candidate))) {
      neighbour = candidate;
      break;
    }
  }
  if (neighbour === null) return null;
  const moves: StopMove[] = [];
  for (const route of holding) {
    const from = route.stops.indexOf(key);
    if (route.stops[from + by] === neighbour)
      moves.push({ route: route.id, stop: key, to: from + by });
  }
  return moves.length ? { neighbour, moves } : null;
}

export function mergeRouteOrder(routes: readonly OrderRoute[]): MergedOrder {
  const ranked = rankedRoutes(routes);
  const rank = new Map<string, number>();
  for (const route of ranked)
    for (const stop of route.stops)
      if (!rank.has(stop)) rank.set(stop, rank.size);
  const after = new Map<string, Set<string>>(
    [...rank.keys()].map((key) => [key, new Set<string>()]),
  );
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length) {
      const at = stack.pop()!;
      if (at === to) return true;
      for (const next of after.get(at)!)
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
    }
    return false;
  };
  const conflicts: OrderConflict[] = [];
  for (const route of ranked)
    for (let i = 1; i < route.stops.length; i++) {
      const a = route.stops[i - 1]!;
      const b = route.stops[i]!;
      if (a === b || after.get(a)!.has(b)) continue;
      if (reaches(b, a)) {
        conflicts.push({ route: route.id, a, b });
        continue;
      }
      after.get(a)!.add(b);
    }
  const waiting = new Map<string, number>([...rank.keys()].map((k) => [k, 0]));
  for (const nexts of after.values())
    for (const next of nexts) waiting.set(next, waiting.get(next)! + 1);
  const ready = [...rank.keys()].filter((key) => waiting.get(key) === 0);
  const order: string[] = [];
  while (ready.length) {
    ready.sort((x, y) => rank.get(x)! - rank.get(y)!);
    const at = ready.shift()!;
    order.push(at);
    for (const next of after.get(at)!) {
      const left = waiting.get(next)! - 1;
      waiting.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  return { order, conflicts };
}
