import { boardObject } from "../../scripts/tests/fixtures/whiteboard-boards.mjs";
import type { Whiteboard } from "./model";

/**
 * DG-532 study: the boards the study opens, in memory. `wb-small` is the delivery plan's small
 * board (12 objects, 2 frames), on both sides of the origin, every box on the 16-unit grid.
 *
 * The one place a board is loaded; see `loadStudyBoard` below for the fixtures.
 */
export const WB_SMALL: Whiteboard = {
  whiteboard: 1,
  title: "Architecture review",
  style: { line: "clean", pattern: "solid" },
  overview: { x: -528, y: -288, w: 1536, h: 768 },
  objects: [
    {
      id: "f1",
      type: "frame",
      title: "Ingest path",
      box: { x: -496, y: -176, w: 560, h: 416 },
      members: ["n1", "n2", "s1", "c1"],
    },
    {
      id: "f2",
      type: "frame",
      title: "Fan-out",
      box: { x: 128, y: -176, w: 592, h: 416 },
      members: ["s2", "s3", "c2"],
    },
    {
      id: "t1",
      type: "text",
      box: { x: -496, y: -256, w: 560, h: 48 },
      text: "Architecture review",
    },
    {
      id: "n1",
      type: "sticky",
      box: { x: -448, y: -112, w: 160, h: 160 },
      text: "Latency budget",
      color: "accent-1",
    },
    {
      id: "n2",
      type: "sticky",
      box: { x: -240, y: -112, w: 160, h: 160 },
      text: "Retry policy",
      color: "accent-2",
    },
    {
      id: "s1",
      type: "shape",
      shape: "rect",
      box: { x: -448, y: 112, w: 368, h: 96 },
      label: "Ingest API",
    },
    {
      id: "c1",
      type: "connector",
      from: { object: "n1", anchor: "bottom" },
      to: { object: "s1", anchor: "top" },
      label: "calls",
    },
    {
      id: "s2",
      type: "shape",
      shape: "ellipse",
      box: { x: 176, y: -80, w: 192, h: 96 },
      label: "Queue",
    },
    {
      id: "s3",
      type: "shape",
      shape: "diamond",
      box: { x: 480, y: -80, w: 192, h: 96 },
      label: "Router",
      pattern: "dashed",
    },
    {
      id: "c2",
      type: "connector",
      from: { object: "s2", anchor: "right" },
      to: { object: "s3", anchor: "left" },
      pattern: "dashed",
    },
    {
      id: "n3",
      type: "sticky",
      box: { x: 800, y: -80, w: 160, h: 160 },
      text: "Open question: who owns retries?",
      color: "accent-3",
    },
    {
      id: "c3",
      type: "connector",
      from: { object: "s3", anchor: "bottom" },
      to: { point: { x: 576, y: 352 } },
      label: "to archive",
    },
  ],
  areas: [
    { id: "a1", name: "Hot path", rect: { x: -496, y: -176, w: 1216, h: 416 } },
  ],
  steps: [
    {
      id: "st1",
      title: "Where requests enter",
      caption: "The ingest API takes every write.",
      view: { frame: "f1" },
    },
    {
      id: "st2",
      title: "How writes fan out",
      caption: "The queue feeds the router.",
      view: { frame: "f2" },
    },
    {
      id: "st3",
      title: "Open question",
      view: { objects: ["n3"] },
    },
  ],
};

export type StudyBoardName = "wb-small" | "representative-v2" | "stress-v2";

/** The board the page URL names (`?wb-study=<name>`); anything else is `wb-small`. */
function requestedStudyBoard(): StudyBoardName {
  if (typeof window === "undefined") return "wb-small";
  const value = new URLSearchParams(window.location.search).get("wb-study");
  return value === "representative-v2" || value === "stress-v2"
    ? value
    : "wb-small";
}

/**
 * The single seam where a study board is loaded. `loadStudyBoard()` with no argument reads the
 * URL (`?wb-study`, `?wb-study=representative-v2`, `?wb-study=stress-v2`). The two fixtures are
 * generated in the browser by the seeded generator the byte test pins
 * (`scripts/tests/fixtures/whiteboard-boards.mjs`; its output equals
 * `tests/fixtures/whiteboards/*-v2.yaml`), so no raw YAML import and no second copy exists. They
 * are the final DG-533 shape, which `Whiteboard` mirrors, and the fixture test loads each with
 * DG-533's parser (`loadWhiteboard`). A hosted board (`&wb-board=<id>`) is read from the server
 * instead (`hosted-board.ts`).
 */
export function loadStudyBoard(
  name: StudyBoardName = requestedStudyBoard(),
): Whiteboard {
  switch (name) {
    case "representative-v2":
    case "stress-v2":
      return boardObject(name.replace(/-v2$/, "")) as Whiteboard;
    default:
      // A deep copy: the editor never shares objects with the constant.
      return structuredClone(WB_SMALL);
  }
}
