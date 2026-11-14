/** Fixture: the layered-platform archetype (DG-237); see references/archetype-layered-platform.md. */
import { layeredPlatform } from "../kit/archetypes.mjs";

/** The only input: the same inputs always give the same SVG. */
export const INPUTS = Object.freeze({
  title: "A platform in three layers",
  layers: [
    { name: "Apps", items: ["Reports", "Agents"] },
    { name: "Data", items: ["Lake", "Cache", "Index"] },
    { name: "Infra", items: ["Cluster"] },
  ],
  focus: 1,
});

export function build() {
  return layeredPlatform({ ...INPUTS, name: "layered-platform" });
}
