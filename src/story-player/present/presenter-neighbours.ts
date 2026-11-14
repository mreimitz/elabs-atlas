import type { SceneKey } from "../manifest";
import type { Navigator, NavState } from "../navigation";

/** The previous distinct scene actually visited, and Continue's destination after its builds. */
export function presenterNeighbours(
  nav: Navigator,
  state: NavState,
): {
  previous: SceneKey | null;
  next: SceneKey | null;
} {
  const previous =
    [...state.history].reverse().find((entry) => entry.node !== state.node)
      ?.node ?? null;
  const successor = nav.successor(state, { skipBeats: true });
  return { previous, next: successor.to ?? null };
}
