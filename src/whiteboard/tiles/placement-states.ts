/**
 * DG-537: the board's placement states answer (`/api/v1/documents/<board>/placements`), read for
 * the tiles (`tile-provider.tsx`) and for a paste of copied objects (`managed-board-clips.ts`). Its
 * own file, free of the tiles' components and stylesheet, so the paste code reaches neither.
 */
import type { PlacementState } from "./tile-loader";

/** The objects the placement states answer names; anything malformed is left out. */
export function parsePlacementStates(value: unknown): PlacementState[] {
  const list = (value as { placements?: unknown } | null)?.placements;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) => {
    const { id, access } = (item ?? {}) as Record<string, unknown>;
    return typeof id === "string" &&
      (access === "ok" || access === "restricted" || access === "missing")
      ? [{ id, access }]
      : [];
  });
}
