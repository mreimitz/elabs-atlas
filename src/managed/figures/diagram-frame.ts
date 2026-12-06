/**
 * DG-467 and DG-468: the frame a document draws around a `::diagram` embed, and the one-frame rule.
 *
 * - `frame` on the directive (`server/managed/document-references.mjs`): `none`, `plain` or `card`.
 *   Without it the document design's default (`figures.diagram-frame`,
 *   `server/managed/document-design-schema.mjs`) applies, else no frame (DG-568, owner decision
 *   2026-12-06: a diagram in a document draws no card unless someone chose one).
 * - The Web view draws `card` as the grey figure frame (`web-figure-frame.tsx`), `plain` as a
 *   hairline border and radius with no fill, `none` as nothing at all: the picture stands in the
 *   text column and the badge and controls lie over it. On paper (the Pages view and the PDF) only
 *   a written `card` (the directive's or the design's) draws the white card of DG-167; `none`,
 *   `plain` and no choice at all draw the unframed paper figure, as before.
 * - One frame per embed (owner decision 2026-11-29, "One frame everywhere"): whenever the document
 *   draws its frame (`plain` or `card`), the diagram is drawn without its own ground panel
 *   (`FigureRequest.ground: false`, `withoutGround`); with a written `none` the diagram's own
 *   canvas is the only frame. DG-568: an embed without a choice draws neither on the Web, no card
 *   and no ground panel (`webDropsGround`). A dark canvas keeps its ground: its text is drawn for
 *   it, and would not read on the document's surface. Nothing here touches the diagram's text.
 */
import { createContext, useContext } from "react";
import type { StyleSelection } from "../../style/types";

/** The frames a diagram embed takes, as the grammar writes them. */
export const DIAGRAM_FRAMES = ["none", "plain", "card"] as const;
export type DiagramFrame = (typeof DIAGRAM_FRAMES)[number];

/**
 * What an embed without a choice, in a design without a default, draws: DG-568 (owner decision
 * 2026-12-06), no frame (it was `card` until then).
 */
export const DEFAULT_DIAGRAM_FRAME: DiagramFrame = "none";

export const isDiagramFrame = (value: unknown): value is DiagramFrame =>
  typeof value === "string" &&
  (DIAGRAM_FRAMES as readonly string[]).includes(value);

/** A diagram embed's frame, and whether anyone wrote it (the directive or the design). */
export interface ResolvedDiagramFrame {
  frame: DiagramFrame;
  /** The directive or the document design chose it; false: the default, `none`. */
  written: boolean;
}

/** The embed's own frame wins; else the design's default; else `none` (DG-568). */
export function resolveDiagramFrame(
  own: unknown,
  design: unknown = null,
): ResolvedDiagramFrame {
  if (isDiagramFrame(own)) return { frame: own, written: true };
  if (isDiagramFrame(design)) return { frame: design, written: true };
  return { frame: DEFAULT_DIAGRAM_FRAME, written: false };
}

/** Whether the document draws a frame on the Web, and so the diagram drops its ground. */
export const documentDrawsFrame = (frame: DiagramFrame): boolean =>
  frame !== "none";

/**
 * Whether a Web embed draws its diagram without the ground panel: the document draws a frame
 * around it (`plain` or `card`), or nobody chose a frame (DG-568: the default draws no card and no
 * light ground panel). A written `none` keeps the diagram's own canvas as its one frame; a dark
 * canvas keeps its ground in every case (`withoutGround`).
 */
export const webDropsGround = (resolved: ResolvedDiagramFrame): boolean =>
  !resolved.written || documentDrawsFrame(resolved.frame);

/** On paper only a chosen `card` draws the white card; everything else the unframed figure. */
export const paperCard = (resolved: ResolvedDiagramFrame): boolean =>
  resolved.written && resolved.frame === "card";

/** A document design's default frame for its diagram embeds (`figures.diagram-frame`), or null. */
export function designDiagramFrame(manifest: unknown): DiagramFrame | null {
  if (!manifest || typeof manifest !== "object") return null;
  const figures = (manifest as Record<string, unknown>).figures;
  if (!figures || typeof figures !== "object" || Array.isArray(figures))
    return null;
  const value = (figures as Record<string, unknown>)["diagram-frame"];
  return isDiagramFrame(value) ? value : null;
}

/**
 * The document design's default frame for the diagram embeds it draws; null: none chosen (or not
 * read yet). The reader's preview and the print view provide it.
 */
export const DiagramFrameDefaultContext = createContext<DiagramFrame | null>(
  null,
);

export function useDiagramFrameDefault(): DiagramFrame | null {
  return useContext(DiagramFrameDefaultContext);
}

/** The kinds whose `style.canvas` draws a ground (`normalize.ts` `CANVAS_KINDS`). */
const GROUND_KINDS: ReadonlySet<string> = new Set([
  "architecture",
  "marketecture",
]);

/**
 * The diagram's document drawn without its ground panel (the one-frame rule): `style.canvas`
 * becomes `none` in memory, for a kind that draws a ground, unless it is dark. The same object
 * when nothing changes.
 */
export function withoutGround<
  T extends { kind?: string; style?: StyleSelection },
>(ast: T): T {
  const kind = ast.kind ?? "architecture";
  if (!GROUND_KINDS.has(kind)) return ast;
  const canvas = ast.style?.canvas;
  if (canvas === "dark" || canvas === "none") return ast;
  return { ...ast, style: { ...ast.style, canvas: "none" } };
}
