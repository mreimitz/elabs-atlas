/** Fixture: an accent cube, the subject, on a slab (iso). */
import { cube, iso, leader, render, slab } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  return render(
    [
      slab(cam, { id: "base", at: [0, 0, 0], size: [3, 3], texture: true }),
      cube(cam, { id: "engine", at: [1, 1, 0.5], size: 1, emphasis: true }),
      leader(cam, {
        id: "engine-label",
        from: [2, 1.25, 1.5],
        offset: [56, -16],
        text: "Engine",
        subject: true,
        for: "engine",
      }),
    ],
    {
      camera: cam,
      title: "An accent cube on a slab",
      family: "fixture",
      source: "fixtures/cube.mjs",
    },
  );
}
