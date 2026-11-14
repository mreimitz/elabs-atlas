/** Fixture: a developer scene (iso, DG-182): a laptop with code calling an API server, a floating response card. No labels. */
import { block, iso, panel, pipe, render, stage } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [7, 5] },
    parts: [
      block(cam, {
        id: "keyboard",
        at: [0.5, 1.5, 1],
        size: [3, 2],
        height: 0.5,
        radius: 3,
        details: {
          top: [
            { rect: [8, 8, 80, 30], r: 2, fill: "wash" },
            { rect: [32, 44, 32, 14], r: 2 },
          ],
        },
      }),
      panel(cam, {
        id: "laptop-screen",
        at: [0.5, 1, 1.5],
        size: [3, 4],
        details: [
          { screen: [4, 4, 88, 56] },
          { text: [12, 12, 50], lines: 4, gap: 9 },
        ],
      }),
      pipe(cam, {
        id: "call",
        path: [
          [3.5, 2.5, 1.5],
          [5, 2.5, 1.5],
        ],
      }),
      block(cam, {
        id: "api",
        at: [5, 1.5, 1],
        size: [1.5, 2],
        height: 3,
        radius: 3,
        emphasis: true,
        details: {
          left: [{ ports: [10, 10], count: 2 }, { led: [36, 12] }],
          right: [{ grille: [8, 10, 40, 24], pitch: 5 }],
        },
      }),
      panel(cam, {
        id: "response",
        at: [6.5, 0, 1],
        size: [2, 2],
        facing: "right",
        lift: 5,
        details: [{ text: [8, 8, 44], lines: 3 }],
      }),
    ],
  });
  return render(parts, {
    camera: cam,
    title: "A laptop calling an API",
    family: "fixture",
    source: "fixtures/developer-api.mjs",
  });
}
