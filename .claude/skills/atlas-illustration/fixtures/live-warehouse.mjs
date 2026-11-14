/**
 * Fixture: the data warehouse scene animated (DG-183): the feed pipe draws on and flows, the
 * server's beacon pulses, the report card draws on; `file` wraps the build into an illustration
 * file with documented parts and a three-step story.
 */
import {
  block,
  cylinder,
  illustrationFile,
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
      cylinder(cam, {
        id: "beacon",
        at: [1.5, 1.5, 5],
        radius: 0.5,
        height: 1,
        motion: "pulse",
      }),
      pipe(cam, {
        id: "feed",
        motion: "draw flow",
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
        motion: "draw",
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
      title: "A data warehouse fed live from a server",
      family: "fixture",
      source: "fixtures/live-warehouse.mjs",
    },
  );
}

/** The build as an illustration file (`live-warehouse.yaml`). */
export function file(result = build()) {
  return illustrationFile(result, {
    description:
      "A server streams records into the data warehouse; a report is drawn from it.",
    parts: {
      warehouse: {
        title: "Source server",
        documentation:
          "Runs the operational systems that **produce** the records.",
      },
      beacon: { title: "Live", documentation: "Pulses while the feed runs." },
      feed: {
        title: "Feed",
        documentation: "Streams changed records continuously.",
      },
      store: {
        title: "Data warehouse",
        documentation: "Keeps every record, ready for analysis.",
      },
      report: { title: "Report", documentation: "Built from the warehouse." },
    },
    story: {
      steps: [
        {
          title: "Produce",
          targets: ["warehouse"],
          callouts: [{ at: "beacon", text: "The feed is live." }],
        },
        { title: "Stream", targets: ["feed", "store"] },
        { title: "Report", targets: ["report"] },
      ],
    },
  });
}
