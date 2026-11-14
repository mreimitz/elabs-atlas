/** Fixture: an analytics scene (iso, DG-182): a dashboard screen with two floating chart cards, one accent bar. No labels. */
import { block, iso, panel, render, screen, stage } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [6, 4] },
    parts: [
      screen(cam, {
        id: "dashboard",
        at: [1, 1, 1],
        size: [4, 5],
        icon: "bar-chart-growth",
      }),
      block(cam, {
        id: "stand",
        at: [2.5, 1, 1],
        size: [1, 1],
        height: 0.5,
        radius: 2,
      }),
      panel(cam, {
        id: "trend",
        at: [0, 3, 1],
        size: [2, 2],
        lift: 5,
        details: [
          { text: [8, 6, 32], lines: 1 },
          { spark: [8, 14, 44, 14], values: [0.2, 0.5, 0.35, 0.8, 0.6, 1] },
        ],
      }),
      panel(cam, {
        id: "share",
        at: [5, 0, 1],
        size: [2, 2],
        facing: "right",
        lift: 7,
        details: [
          { text: [8, 6, 32], lines: 1 },
          { bars: [8, 14, 44, 14], values: [0.5, 0.8, 0.6, 1], accent: 3 },
        ],
      }),
    ],
  });
  return render(parts, {
    camera: cam,
    title: "A dashboard with trend and share cards",
    family: "fixture",
    source: "fixtures/analytics-dashboard.mjs",
  });
}
