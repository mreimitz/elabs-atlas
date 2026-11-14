/** Fixture: one dotted slab with a leader (iso). */
import { iso, leader, render, slab } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  return render(
    [
      slab(cam, { id: "platform", at: [0, 0, 0], size: [4, 3], texture: true }),
      leader(cam, {
        id: "platform-label",
        from: [4, 0.5, 0.25],
        offset: [40, 0],
        text: "Platform",
        for: "platform",
      }),
    ],
    {
      camera: cam,
      title: "A dotted slab",
      family: "fixture",
      source: "fixtures/slab.mjs",
    },
  );
}
