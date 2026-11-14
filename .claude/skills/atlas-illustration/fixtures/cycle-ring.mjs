/** Fixture: the cycle-ring archetype (DG-237); see references/archetype-cycle-ring.md. */
import { cycleRing } from "../kit/archetypes.mjs";

/** The only input: the same inputs always give the same SVG. */
export const INPUTS = Object.freeze({
  title: "The delivery cycle of plan, build, ship and learn",
  centre: "Delivery",
  stages: ["Plan", "Build", "Ship", "Learn"],
  focus: 2,
  motion: "step",
});

export function build() {
  return cycleRing({ ...INPUTS, name: "cycle-ring" });
}
