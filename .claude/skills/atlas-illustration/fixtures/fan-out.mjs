/** Fixture: the fan-out archetype (DG-237); see references/archetype-fan-out.md. */
import { fanOut } from "../kit/archetypes.mjs";

/** The only input: the same inputs always give the same SVG. */
export const INPUTS = Object.freeze({
  title: "One gateway fans out to four services",
  source: "Gateway",
  targets: ["Billing", "Search", "Audit", "Notify"],
  focus: 1,
  motion: "reveal",
});

export function build() {
  return fanOut({ ...INPUTS, name: "fan-out" });
}
