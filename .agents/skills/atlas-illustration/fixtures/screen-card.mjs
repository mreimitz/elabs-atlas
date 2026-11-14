/** Fixture: an upright screen with an icon on its face, standing on a card (iso). */
import { card, iso, leader, render, screen } from "../kit/index.mjs";

export function build() {
  const cam = iso();
  return render(
    [
      card(cam, { id: "desk", at: [0, 0, 0], size: [3, 2] }),
      screen(cam, {
        id: "display",
        at: [0.5, 0.5, 0],
        size: [2, 4],
        icon: "analytics-dashboard",
      }),
      leader(cam, {
        id: "display-label",
        from: [2.5, 0.625, 2],
        offset: [40, 0],
        text: "Dashboard",
        for: "display",
      }),
    ],
    {
      camera: cam,
      title: "A screen on a card",
      family: "fixture",
      source: "fixtures/screen-card.mjs",
    },
  );
}
