/** Fixture: a cloud platform scene (iso, DG-182): a rack of three servers piping up to a floating cloud card, the subject. No labels. */
import { block, iso, panel, pipe, render, stage } from "../kit/index.mjs";

const server = (cam, id, row) =>
  block(cam, {
    id,
    at: [1, row, 1],
    size: [3, 1],
    height: 1,
    radius: 2,
    details: {
      left: [{ led: [8, 8] }, { grille: [20, 4, 70, 8], pitch: 4 }],
    },
  });

export function build() {
  const cam = iso();
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [5, 5] },
    parts: [
      server(cam, "server-1", 1),
      server(cam, "server-2", 2.5),
      server(cam, "server-3", 4),
      pipe(cam, {
        id: "uplink",
        path: [
          [4.5, 3, 1],
          [4.5, 3, 8],
        ],
        radius: 3,
      }),
      panel(cam, {
        id: "cloud",
        at: [3, 3, 1],
        size: [3, 3],
        lift: 8,
        emphasis: true,
        details: [{ icon: "cloud-computing", at: [24, 4], size: 40 }],
      }),
    ],
  });
  return render(parts, {
    camera: cam,
    title: "Servers synchronising with a cloud platform",
    family: "fixture",
    source: "fixtures/cloud-platform.mjs",
  });
}
