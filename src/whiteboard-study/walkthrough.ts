/**
 * DG-532 study (candidate A), extras part 2: what the three stops inside the Story stage need
 * without a DOM. A step's camera from its view (DG-533's five view kinds), the footer's position
 * line (DG-539 "Reader and Story stage") and a three-scene study Story whose middle scene is the
 * board, read by the real Story navigator (`src/story-player/navigation.ts`).
 *
 * Nothing here is registered: the manifest lives in memory behind the study flag and
 * `sceneFactories` is not touched. The Story manifest has no `whiteboard` scene type yet
 * (DG-539 adds it), so the board scene travels as type `diagram` with one beat per step; the
 * study adapter, not the type, decides how it is drawn.
 */
import type { StoryManifest } from "../story-player/manifest";
import { objectBounds } from "./ink";
import {
  round2,
  unionBox,
  type WbBox,
  type WbStep,
  type Whiteboard,
} from "./model";

/**
 * The board area a step shows, board units, or null when its target is gone. A frame or a
 * layout shows its box, an object list the union of their drawn bounds, an area its rect.
 */
export function stepRect(board: Whiteboard, step: WbStep): WbBox | null {
  const view = step.view;
  if ("rect" in view) return view.rect;
  if ("area" in view)
    return board.areas?.find((area) => area.id === view.area)?.rect ?? null;
  if ("objects" in view)
    return unionBox(
      view.objects
        .map((id) => objectBounds(board, id))
        .filter((box): box is WbBox => !!box),
    );
  const id = "frame" in view ? view.frame : view.layout;
  return objectBounds(board, id);
}

/** The camera of a beat: the step's area, else the saved overview, else every object. */
export function beatRect(board: Whiteboard, beat: number): WbBox | null {
  const step = board.steps?.[beat];
  const rect = step ? stepRect(board, step) : null;
  if (rect) return rect;
  if (board.overview) return board.overview;
  return unionBox(
    board.objects
      .map((object) => objectBounds(board, object.id))
      .filter((box): box is WbBox => !!box),
  );
}

/** A rect grown by a margin on every side (the stage never frames a step edge to edge). */
export function padRect(rect: WbBox, margin: number): WbBox {
  return {
    x: round2(rect.x - margin),
    y: round2(rect.y - margin),
    w: round2(rect.w + 2 * margin),
    h: round2(rect.h + 2 * margin),
  };
}

export const STAGE_LABELS = {
  whiteboard: "Whiteboard",
  previous: "Previous",
  next: "Next",
  backToBoard: "Back to board",
  backToStep: "Back to step",
  stage: "Story stage",
  close: "Close Story stage",
  open: "Show in Story stage",
  unavailable: "This whiteboard is not available.",
} as const;

/**
 * The footer's position line: "Scene 2 of 3 · Whiteboard · Step 2 of 3" on a board scene with
 * steps, "Scene 2 of 3 · Whiteboard" on one without (DG-539 "Zero steps"), "Scene 1 of 3" else.
 */
export function positionLine(options: {
  scene: number;
  scenes: number;
  board?: { step: number; steps: number } | null;
}): string {
  const parts = [`Scene ${options.scene} of ${options.scenes}`];
  if (options.board) {
    parts.push(STAGE_LABELS.whiteboard);
    if (options.board.steps > 0)
      parts.push(`Step ${options.board.step} of ${options.board.steps}`);
  }
  return parts.join(" · ");
}

/** The study Story's scene keys, in route order. */
export const STUDY_SCENES = {
  intro: "wb-intro",
  board: "wb-board",
  outro: "wb-outro",
} as const;

export const STUDY_SCENE_TEXT = {
  [STUDY_SCENES.intro]: {
    title: "Before the board",
    text: "The scene before the whiteboard.",
  },
  [STUDY_SCENES.outro]: {
    title: "After the board",
    text: "The scene after the whiteboard.",
  },
} as const;

/**
 * A three-scene Story around the board, in the manifest shape the Story player reads: a card,
 * the board (one beat per walkthrough step, at least one), a card. One route, no connections.
 */
export function studyStoryManifest(board: Whiteboard): StoryManifest {
  const scene = (id: string, title: string, beats?: number) => ({
    id,
    status: "ok" as const,
    type: "diagram" as const,
    title,
    ...(beats && beats > 1 ? { beats } : {}),
    capabilities: ["show" as const],
    documentId: "wb-study",
    revisionId: "wb-study-r1",
  });
  return {
    story: "wb-study-story",
    title: board.title,
    resolvedAt: "2026-12-05T00:00:00.000Z",
    scenes: [
      scene(STUDY_SCENES.intro, STUDY_SCENE_TEXT[STUDY_SCENES.intro].title),
      scene(STUDY_SCENES.board, board.title, board.steps?.length ?? 0),
      scene(STUDY_SCENES.outro, STUDY_SCENE_TEXT[STUDY_SCENES.outro].title),
    ],
    sections: [],
    routes: [
      {
        id: "main",
        title: board.title,
        default: true,
        stops: [STUDY_SCENES.intro, STUDY_SCENES.board, STUDY_SCENES.outro],
      },
    ],
    connections: [],
    diagnostics: [],
  };
}

/** `cubic-bezier(x1, y1, x2, y2)` as a function: the flow camera takes a JS ease, not a CSS one. */
export function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (t: number) => number {
  const at = (a: number, b: number, t: number) =>
    3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t ** 2 + t ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}
