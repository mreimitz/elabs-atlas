/**
 * DG-174 — the illustration scene contract: what `compileIllustration`
 * (src/spec/compile/compile-illustration.ts) produces, what the `illustration` layout family
 * (src/layout/families/illustration.ts) places and what the figure node
 * (src/nodes/illustration/figure-node.tsx) draws. Types and type-key constants only; React-free.
 *
 * The scene is ONE node, `illustration/figure`: the whole figure is one drawing (one contract SVG,
 * `src/illustration/kind/render-scene.ts`), not a node per element. Its elements, layers,
 * segments and arrows are the drawing's parts (`data-part`), so hover, keyboard stepping and a
 * story step's parts work inside it as on any inline illustration. The node is always there, an
 * empty file included (the drawing then says so), and its id never equals an element id. No
 * edges: arrows are drawn inside the figure.
 */
import type { LayoutMode } from "../dialect/types";
import type {
  IllustrationPartDoc,
  IllustrationProjection,
  IllustrationSpec,
} from "../dialect/illustration-types";

export const ILLUSTRATION_FIGURE_TYPE = "illustration/figure";

export interface IllustrationFigureData {
  /** The drawing's accessible name: the diagram's title. */
  title: string;
  /** The drawing's size in pixels (the compile's render, without icons; icons do not change it). */
  width: number;
  height: number;
  projection: IllustrationProjection;
  /** The normalized figure the node draws. */
  illustration: IllustrationSpec;
  /** Every icon the figure names (tiles, screens), to load and, when published, embed. */
  icons: string[];
  /** Every art reference the figure names (`design/<slug>`, `ws/<id>`). */
  arts: string[];
  /** A drawn arrow's dialect id to its part id (story targets name arrows by dialect id). */
  arrowParts: Record<string, string>;
  /** How many parts the drawing carries (elements, layers, segments, arrows). */
  partCount: number;
  /** DG-183: a free drawing's SVG text (the node draws it instead of rendering elements). */
  svg?: string;
  /** DG-183: a free drawing's part documentation, by `data-part` id. */
  parts?: Record<string, IllustrationPartDoc>;
}

export interface IllustrationCompileView {
  layout: LayoutMode;
  projection: IllustrationProjection;
  /** The figure node's id. */
  figure: string;
  width: number;
  height: number;
  theme?: string;
}
