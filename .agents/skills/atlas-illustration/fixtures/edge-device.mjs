/** Fixture: a device scene (iso, DG-182): an edge device with ports, a status LED and an antenna, a floating telemetry card. No labels. */
import { block, iso, panel, pipe, render, stage } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [5, 4] },
    parts: [
      block(cam, {
        id: "device",
        at: [1, 1, 1],
        size: [3, 2],
        height: 2,
        radius: 6,
        details: {
          left: [{ ports: [10, 10], count: 4, pitch: 10 }, { led: [84, 12] }],
          right: [{ grille: [8, 8, 44, 14], pitch: 4 }],
          top: [{ text: [10, 10, 40], lines: 2 }],
        },
      }),
      pipe(cam, {
        id: "antenna",
        path: [
          [3.5, 1.5, 3],
          [3.5, 1.5, 6],
        ],
        radius: 2,
      }),
      panel(cam, {
        id: "telemetry",
        at: [0, 3, 1],
        size: [2, 2],
        lift: 4,
        emphasis: true,
        details: [
          { text: [8, 6, 32], lines: 1 },
          { spark: [8, 14, 44, 14], values: [0.3, 0.6, 0.4, 0.9, 0.7, 0.8] },
        ],
      }),
    ],
  });
  return render(parts, {
    camera: cam,
    title: "An edge device sending telemetry",
    family: "fixture",
    source: "fixtures/edge-device.mjs",
  });
}
