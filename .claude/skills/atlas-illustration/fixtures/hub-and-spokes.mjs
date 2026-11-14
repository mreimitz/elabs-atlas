/** Fixture: the hub-and-spokes archetype (DG-237); see references/archetype-hub-and-spokes.md. */
import { hubAndSpokes } from "../kit/archetypes.mjs";

/** The only input: the same inputs always give the same SVG. */
export const INPUTS = Object.freeze({
  title: "Atlas and the five things around it",
  hub: "Atlas",
  spokes: ["Documents", "Catalog", "MCP", "Viewer", "Sign-in"],
  focus: 0,
  motion: "reveal",
});

export function build() {
  return hubAndSpokes({ ...INPUTS, name: "hub-and-spokes" });
}
