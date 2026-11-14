/** Fixture: a hexagon hub joined to four cards (flat). */
import { card, connector, flat, hexagon, render } from "../kit/index.mjs";

const C30 = Math.cos(Math.PI / 6);

export function build() {
  const cam = flat();
  const [cx, cy, r] = [192, 128, 40];
  return render(
    [
      hexagon(cam, {
        id: "hub",
        at: [cx, cy],
        radius: r,
        title: "Hub",
        emphasis: true,
      }),
      card(cam, {
        id: "sources",
        at: [0, 104],
        size: [96, 48],
        title: "Sources",
      }),
      card(cam, { id: "apps", at: [288, 104], size: [96, 48], title: "Apps" }),
      card(cam, {
        id: "catalog",
        at: [144, 0],
        size: [96, 48],
        title: "Catalog",
      }),
      card(cam, {
        id: "governance",
        at: [144, 208],
        size: [96, 48],
        title: "Governance",
      }),
      connector(cam, {
        id: "to-sources",
        from: [cx - r * C30, cy],
        to: [96, cy],
        arrow: "start",
      }),
      connector(cam, {
        id: "to-apps",
        from: [cx + r * C30, cy],
        to: [288, cy],
        variant: "double",
      }),
      connector(cam, { id: "to-catalog", from: [cx, cy - r], to: [cx, 48] }),
      connector(cam, {
        id: "to-governance",
        from: [cx, cy + r],
        to: [cx, 208],
        variant: "dotted",
      }),
    ],
    {
      camera: cam,
      title: "A hub with four cards",
      family: "fixture",
      source: "fixtures/hexagon-hub.mjs",
    },
  );
}
