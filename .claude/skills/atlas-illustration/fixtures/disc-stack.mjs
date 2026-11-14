/** Fixture: a three-disc data store on a slab (iso). */
import { discStack, iso, leader, render, slab } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  return render(
    [
      slab(cam, { id: "base", at: [0, 0, 0], size: [3, 3] }),
      discStack(cam, { id: "store", at: [1.5, 1.5, 0.5], radius: 1, count: 3 }),
      leader(cam, {
        id: "store-label",
        from: [2.5, 1.5, 1.5],
        offset: [48, -24],
        text: "Data store",
        for: "store",
      }),
    ],
    {
      camera: cam,
      title: "A disc stack",
      family: "fixture",
      source: "fixtures/disc-stack.mjs",
    },
  );
}
