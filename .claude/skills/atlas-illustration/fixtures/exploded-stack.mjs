/** Fixture: the exploded-stack archetype (DG-237); see references/archetype-exploded-stack.md. */
import { explodedStack } from "../kit/archetypes.mjs";

/** The only input: the same inputs always give the same SVG. */
export const INPUTS = Object.freeze({
  title: "Four platform layers pulled apart",
  layers: [
    { name: "Sources", note: "files and APIs" },
    { name: "Storage", note: "the lakehouse" },
    { name: "Semantics", note: "shared metrics" },
    { name: "Apps", note: "reports and agents" },
  ],
  detail: 3,
  focus: 2,
});

export function build() {
  return explodedStack({ ...INPUTS, name: "exploded-stack" });
}
