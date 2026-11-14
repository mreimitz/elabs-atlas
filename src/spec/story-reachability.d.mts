import type { Story } from "../../server/managed/story-envelope.mjs";

export type UnreachableCause = "unknown" | "empty-section";
export const UNREACHABLE_FIX: Readonly<Record<UnreachableCause, string>>;

export interface RouteStop {
  /** The stop's 1-based place in the route as authored. */
  position: number;
  stop: string;
  kind: "scene" | "instance" | "section" | null;
  /** The scene and instance ids the stop opens, in order. */
  keys: string[];
}

export interface RouteStops {
  route: string;
  title: string;
  default: boolean;
  stops: RouteStop[];
}

export interface UnreachableStop {
  position: number;
  stop: string;
  cause: UnreachableCause;
  fix: string;
}

export interface RouteReachability {
  route: string;
  title: string;
  default: boolean;
  unreachable: UnreachableStop[];
}

export function routeStops(story: Story | null | undefined): RouteStops[];
export function unreachableStops(
  story: Story | null | undefined,
): RouteReachability[];
