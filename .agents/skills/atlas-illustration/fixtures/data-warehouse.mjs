/** Fixture: a data warehouse scene (iso, DG-182 house style): a server block feeding the subject database, a floating report card, one label. */
import {
  block,
  discStack,
  iso,
  leader,
  panel,
  pipe,
  render,
  stage,
} from "../kit/index.mjs";

export function build() {
  const cam = iso();
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [6, 5] },
    parts: [
      block(cam, {
        id: "warehouse",
        at: [0.5, 0.5, 1],
        size: [2, 2],
        height: 4,
        radius: 3,
        details: {
          left: [
            { text: [8, 8, 40], lines: 2 },
            { led: [54, 10] },
            { grille: [8, 26, 48, 26], pitch: 5 },
          ],
          right: [{ ports: [10, 12], count: 3 }],
          top: [{ rect: [8, 8, 48, 16], r: 2, fill: "wash" }],
        },
      }),
      pipe(cam, {
        id: "feed",
        path: [
          [2.5, 1.5, 2],
          [4, 1.5, 2],
          [4, 2.5, 2],
        ],
      }),
      discStack(cam, {
        id: "store",
        at: [4, 3, 1],
        radius: 1,
        count: 3,
        emphasis: true,
      }),
      panel(cam, {
        id: "report",
        at: [4, -0.5, 1],
        size: [2, 2],
        facing: "right",
        lift: 5,
        details: [
          { text: [8, 6, 36], lines: 1 },
          { bars: [8, 14, 44, 14], values: [0.4, 0.7, 0.55, 1] },
        ],
      }),
    ],
  });
  return render(
    [
      ...parts,
      leader(cam, {
        id: "store-label",
        from: [5, 3, 3.5],
        offset: [96, -8],
        text: "Data warehouse",
        subject: true,
        for: "store",
      }),
    ],
    {
      camera: cam,
      title: "A data warehouse fed from a server",
      family: "fixture",
      source: "fixtures/data-warehouse.mjs",
    },
  );
}
