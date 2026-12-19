import { validateSnapshot, type ViewerSnapshot } from "./manifest";
import { parse } from "yaml";
import type { OrganizationNames } from "../pack/runtime-organization";
import { offlinePage } from "./page";
import { validateFigureFrames, type FigureFrames } from "./figure-frames";
export interface ViewerTemplate {
  code: string;
  css: string;
  /**
   * DG-474: the live figure runtime with the reference engine and three, one classic script that
   * defines `AtlasLiveFigures` (`scripts/build-viewer.mjs`). Only a page that shows a figure
   * model carries it; a publish fetches it for such a page only (`src/io/viewer-template.ts`).
   */
  live?: string;
}

/**
 * DG-474: whether a published snapshot shows a figure model (docs/dialect-v2.md §16): an
 * illustration document whose root writes a `figure` mapping. Such a page carries the live figure
 * code; any other page is written exactly as before.
 */
export function snapshotHasFigure(snapshot: ViewerSnapshot): boolean {
  return Object.values(snapshot.documents).some(isFigureDocument);
}

/** DG-476 slice 3: whether one document's text is an illustration with a figure model. */
export function isFigureDocument(text: unknown): boolean {
  if (typeof text !== "string" || !text.includes("figure")) return false;
  try {
    const root: unknown = parse(text);
    if (!root || typeof root !== "object" || Array.isArray(root)) return false;
    const { kind, figure } = root as Record<string, unknown>;
    return (
      kind === "illustration" &&
      !!figure &&
      typeof figure === "object" &&
      !Array.isArray(figure)
    );
  } catch {
    return false;
  }
}

/**
 * A published diagram's page (`page.ts`). `organization` (DG-505)
 * is the organization's names in effect at publication; without it the page is written as before.
 */
export async function viewerHtml(
  snapshot: ViewerSnapshot,
  template: ViewerTemplate,
  title: string,
  organization?: OrganizationNames,
  figureFrames?: FigureFrames,
): Promise<string> {
  validateSnapshot(snapshot);
  // DG-476 slice 3: the frames are bounded and checked as the snapshot is; a bad set is refused.
  if (figureFrames !== undefined) validateFigureFrames(figureFrames);
  if (typeof template.code !== "string" || typeof template.css !== "string")
    throw new Error("The offline viewer template is invalid.");
  if (template.live !== undefined && typeof template.live !== "string")
    throw new Error("The offline viewer template is invalid.");
  // DG-474: a page with a figure model runs the live figure code first, in the same one script,
  // so the policy below keeps its single hash; a fault in it leaves the viewer and the still.
  const script =
    template.live && snapshotHasFigure(snapshot)
      ? `try{${template.live}\n}catch(e){}\n${template.code}`
      : template.code;
  return offlinePage({
    snapshot,
    script,
    css: template.css,
    title,
    organization,
    figureFrames,
  });
}
