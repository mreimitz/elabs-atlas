/** DG-580: the Create window's live previews, each loaded when its type is first shown. */
import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { AssetType } from "../types";
import type { PreviewProps } from "./picture";

export type { AssetType } from "../types";
export type { PreviewProps } from "./picture";

export const PREVIEWS: Record<
  AssetType,
  LazyExoticComponent<ComponentType<PreviewProps>>
> = {
  diagram: lazy(() => import("./diagram-preview")),
  document: lazy(() => import("./document-preview")),
  story: lazy(() => import("./story-preview")),
  whiteboard: lazy(() => import("./whiteboard-preview")),
  chart: lazy(() => import("./chart-preview")),
  table: lazy(() => import("./table-preview")),
};
