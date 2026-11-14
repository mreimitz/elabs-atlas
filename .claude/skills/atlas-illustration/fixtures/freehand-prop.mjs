/** Fixture: a freehand document prop with a leader (flat). */
import { flat, freehand, leader, render } from "../kit/index.mjs";

export function build() {
  const cam = flat();
  return render(
    [
      freehand(cam, {
        id: "document",
        at: [0, 0],
        shapes: [
          { d: "M0 0H40L56 16V72H0Z", fill: "paper" },
          { d: "M40 0V16H56", fill: "wash" },
          { line: [8, 32, 48, 32], stroke: "ink-faint" },
          { line: [8, 44, 48, 44], stroke: "ink-faint" },
          { line: [8, 56, 32, 56], stroke: "ink-faint" },
        ],
      }),
      leader(cam, {
        id: "document-label",
        from: [20, 24],
        to: [104, 8],
        text: "Contract",
        for: "document",
      }),
    ],
    {
      camera: cam,
      title: "A document",
      family: "fixture",
      source: "fixtures/freehand-prop.mjs",
    },
  );
}
