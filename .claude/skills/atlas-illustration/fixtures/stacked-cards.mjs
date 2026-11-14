/** Fixture: the stacked-cards archetype (DG-237); see references/archetype-stacked-cards.md. */
import { stackedCards } from "../kit/archetypes.mjs";

/** The only input: the same inputs always give the same SVG. */
export const INPUTS = Object.freeze({
  title: "A draft, a review and a publication",
  cards: ["Draft", "Review", "Publication"],
});

export function build() {
  return stackedCards({ ...INPUTS, name: "stacked-cards" });
}
