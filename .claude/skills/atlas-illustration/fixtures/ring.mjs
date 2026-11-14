/** Fixture: a three-segment ring around its subject (flat). */
import { flat, label, render, ring } from "../kit/index.mjs";

export function build() {
  const cam = flat();
  return render(
    [
      ring(cam, {
        id: "cycle",
        at: [160, 160],
        radius: 96,
        thickness: 32,
        segments: [
          { id: "ingest", label: "Ingest" },
          { id: "transform", label: "Transform", emphasis: true },
          { id: "govern", label: "Govern" },
        ],
      }),
      label(cam, {
        id: "centre",
        at: [160, 164],
        text: "Data products",
        anchor: "middle",
        subject: true,
      }),
    ],
    {
      camera: cam,
      title: "Ingest, transform and govern around data products",
      family: "fixture",
      source: "fixtures/ring.mjs",
    },
  );
}
