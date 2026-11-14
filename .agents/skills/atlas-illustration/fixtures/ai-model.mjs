/** Fixture: an AI scene (iso, DG-182): three document blocks piped into the subject model, an answer card floating above, one label. */
import {
  block,
  hexagon,
  iso,
  leader,
  panel,
  pipe,
  render,
  stage,
} from "../kit/index.mjs";

const doc = (cam, id, row) =>
  block(cam, {
    id,
    at: [0.5, row, 1],
    size: [1, 1],
    height: 1,
    radius: 2,
    details: { top: [{ text: [6, 6, 20], lines: 3, gap: 6 }] },
  });

export function build() {
  const cam = iso();
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [6, 6] },
    parts: [
      doc(cam, "doc-1", 0.5),
      doc(cam, "doc-2", 2.5),
      doc(cam, "doc-3", 4.5),
      pipe(cam, {
        id: "inputs",
        path: [
          [1.5, 1, 1.5],
          [2.5, 1, 1.5],
          [2.5, 5, 1.5],
          [1.5, 5, 1.5],
        ],
      }),
      pipe(cam, {
        id: "input",
        path: [
          [1.5, 3, 1.5],
          [3, 3, 1.5],
        ],
      }),
      hexagon(cam, {
        id: "model",
        at: [4, 3, 1],
        radius: 1.5,
        height: 2,
        emphasis: true,
        details: {
          top: [{ icon: "ai-brain-tech", at: [16, 16], size: 32 }],
        },
      }),
      panel(cam, {
        id: "answer",
        at: [3, 0, 1],
        size: [3, 2],
        lift: 4,
        details: [{ text: [8, 8, 70], lines: 3 }],
      }),
    ],
  });
  return render(
    [
      ...parts,
      leader(cam, {
        id: "model-label",
        from: [5.5, 3, 3],
        offset: [112, 0],
        text: "Model",
        subject: true,
        for: "model",
      }),
    ],
    {
      camera: cam,
      title: "Documents feeding an AI model that answers",
      family: "fixture",
      source: "fixtures/ai-model.mjs",
    },
  );
}
