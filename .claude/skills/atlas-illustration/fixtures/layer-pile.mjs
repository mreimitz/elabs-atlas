/** Fixture: five exploded layers that lift on hover, each with a leader (iso). */
import { iso, leader, render, stack } from "../kit/index.mjs";

export const LAYERS = ["Sources", "Ingestion", "Storage", "Semantics", "Apps"];

export function build() {
  const cam = iso();
  const gap = 1;
  const step = 0.5 + gap;
  const pile = stack(cam, {
    id: "pile",
    at: [0, 0, 0],
    size: [4, 4],
    gap,
    layers: LAYERS.map((_, i) => ({
      id: `layer-${i + 1}`,
      texture: i === LAYERS.length - 1,
    })),
  });
  const leaders = LAYERS.map((text, i) =>
    leader(cam, {
      id: `label-${i + 1}`,
      from: [4, 0.25, i * step + 0.25],
      offset: [40, 0],
      text,
      for: `layer-${i + 1}`,
    }),
  );
  return render([pile, ...leaders], {
    camera: cam,
    title: "Five platform layers",
    family: "fixture",
    source: "fixtures/layer-pile.mjs",
  });
}
