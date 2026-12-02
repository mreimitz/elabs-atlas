/**
 * DG-174 — `compileIllustration(ast)`: a `kind: illustration` AST → the illustration scene (one
 * `illustration/figure` node; contract in src/spec/flow-spec/illustration.ts). The figure is drawn
 * once here, without icons, by the same renderer the canvas and the viewer use
 * (`renderIllustration`), for its size and for what it cannot draw (an arrow between overlapping
 * shapes: `arrow-not-drawn`). DG-183: a free drawing (the root `svg`) is not rendered here: the
 * figure carries its text and part documentation, and the node draws it through the client
 * sanitiser in figure mode. DG-472: a figure model's still is derived here (`figureStill`) and
 * then drawn as a free drawing is. Total: never throws. React-free.
 */
import {
  renderIllustration,
  type IllustrationRender,
} from "../../illustration/kind/render-scene";
import { deriveStill } from "../../illustration/figure/derive.mjs";
import { figureStillName } from "../../illustration/figure/still-name.mjs";
import { stillHero } from "../../illustration/figure/display.mjs";
import { checkSvgText } from "../../../server/managed/svg-contract.mjs";
import {
  DEFAULT_PROJECTION,
  type IllustrationDrawingSpec,
  type IllustrationFigureSpec,
  type IllustrationSpec,
} from "../dialect/illustration-types";
import { figureIssue } from "../dialect/normalize-illustration-figure";
import { drawingSize } from "../dialect/normalize-illustration-svg";
import { issue, type ArchIssue } from "../dialect/issues";
import type { ArchDiagram } from "../dialect/types";
import {
  ILLUSTRATION_FIGURE_TYPE,
  type IllustrationCompileView,
  type IllustrationFigureData,
} from "../flow-spec/illustration";
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
} from "../flow-spec/types";

export interface IllustrationCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: IllustrationCompileView;
  /** `nodes[0]` (the figure) → `elements`. */
  origin: Record<string, string>;
}

const EMPTY: IllustrationSpec = {
  projection: DEFAULT_PROJECTION,
  elements: [],
  arrows: [],
};

/** The accessible name of a figure: its title, else a plain word. */
export const illustrationTitle = (ast: Pick<ArchDiagram, "title">): string =>
  ast.title?.trim() || "Illustration";

/** The figure node's id: `figure`, else `figure-2`, … so it never equals an element's id. */
export function figureId(spec: IllustrationSpec): string {
  const taken = new Set<string>([
    ...spec.elements.map((e) => e.id),
    ...spec.arrows.map((a) => a.id),
    ...(spec.drawing?.partIds ?? []),
    ...(spec.figure?.partIds ?? []),
  ]);
  if (!taken.has("figure")) return "figure";
  for (let n = 2; ; n += 1) if (!taken.has(`figure-${n}`)) return `figure-${n}`;
}

/** The figure's data: what the node draws and the viewer embeds. */
export function figureData(
  title: string,
  spec: IllustrationSpec,
  drawn: IllustrationRender,
): IllustrationFigureData {
  const icons = new Set<string>();
  const arts = new Set<string>();
  for (const e of spec.elements) {
    if (e.icon) icons.add(e.icon);
    for (const s of e.segments ?? []) if (s.icon) icons.add(s.icon);
    // DG-182: icon details on a solid's faces.
    for (const list of Object.values(e.details ?? {}))
      for (const d of list ?? []) if (d.icon) icons.add(d.icon);
    if (e.art) arts.add(e.art);
  }
  return {
    title,
    width: drawn.width,
    height: drawn.height,
    projection: spec.projection,
    illustration: spec,
    icons: [...icons],
    arts: [...arts],
    arrowParts: drawn.arrowParts,
    partCount: drawn.partIds.length,
  };
}

/** DG-183: a free drawing's figure data: its text, size and part documentation. */
export function drawingFigureData(
  title: string,
  spec: IllustrationSpec,
  drawing: IllustrationDrawingSpec,
): IllustrationFigureData {
  return {
    title,
    width: drawing.width,
    height: drawing.height,
    projection: spec.projection,
    illustration: spec,
    icons: [],
    arts: [],
    arrowParts: {},
    partCount: drawing.partIds.length,
    // A refused drawing is never handed on (the save is refused; the canvas shows the issues).
    svg: drawing.ok ? drawing.svg : "",
    parts: drawing.parts,
  };
}

/**
 * DG-472: a figure model's still, derived here from the model under the line look and handed on
 * as a free drawing is: its SVG text, each model part one `data-part`, its size and its parts'
 * documentation. Never stored in the file or the normalized figure. A model the dialect refused
 * is not derived (its issues are already reported); a still the kit refuses, or one the free
 * drawing's figure contract (`checkSvgText`, figure mode) refuses or cannot size, is a
 * `bad-figure` issue and an empty still. Deterministic for the same model and title; never throws.
 */
export function figureStill(
  title: string,
  figure: IllustrationFigureSpec,
): { drawing: IllustrationDrawingSpec; issues: ArchIssue[] } {
  const refused: IllustrationDrawingSpec = {
    svg: "",
    ok: false,
    partIds: figure.partIds,
    parts: figure.parts,
    width: 0,
    height: 0,
  };
  if (!figure.ok) return { drawing: refused, issues: [] };
  let still: ReturnType<typeof deriveStill>;
  try {
    // DG-476: the display's hero drawing (accent: solid-accent); a shader style's still is the
    // line still, its fallback. The default display derives the still it always did.
    const hero = stillHero(figure.display);
    still = deriveStill(figure.model, {
      title: figureStillName(title),
      ...(hero ? { hero } : {}),
    });
  } catch (error) {
    const message = `figure: the still cannot be derived: ${error instanceof Error ? error.message : String(error)}`;
    return {
      drawing: refused,
      issues: [figureIssue({ path: "figure", message })],
    };
  }
  if (!still.ok)
    return { drawing: refused, issues: still.findings.map(figureIssue) };
  // The still is handed on as a free drawing is, so it meets the free drawing's contract.
  const checked = checkSvgText(still.svg, { figure: true });
  const size = checked.ok ? drawingSize(still.svg) : undefined;
  if (!checked.ok || !size) {
    const why = checked.ok ? "it has no size" : checked.message;
    const message = `figure: the still could not be drawn: ${why}`;
    return {
      drawing: refused,
      issues: [figureIssue({ path: "figure", message })],
    };
  }
  return {
    drawing: {
      svg: still.svg,
      ok: true,
      partIds: figure.partIds,
      parts: figure.parts,
      width: size.width,
      height: size.height,
    },
    issues: [],
  };
}

export function compileIllustration(
  ast: ArchDiagram,
): IllustrationCompileResult {
  const illustration = ast.illustration ?? EMPTY;
  const title = illustrationTitle(ast);
  // DG-472: a figure model is drawn as its derived still, through the free drawing's path.
  const still = illustration.figure
    ? figureStill(title, illustration.figure)
    : undefined;
  const free = still ? still.drawing : illustration.drawing;
  const drawn: IllustrationRender = free
    ? {
        svg: null,
        meta: null,
        width: free.width,
        height: free.height,
        arrowParts: {},
        partIds: [...free.partIds],
        problems: [],
      }
    : renderIllustration(illustration, { title });
  const id = figureId(illustration);
  const data = free
    ? drawingFigureData(title, illustration, free)
    : figureData(title, illustration, drawn);
  const spec: FlowSpec = {
    flow: FLOW_SPEC_VERSION as typeof FLOW_SPEC_VERSION,
    ...(ast.kind !== undefined ? { kind: ast.kind } : {}),
    ...(ast.title !== undefined ? { title: ast.title } : {}),
    ...(ast.description !== undefined ? { description: ast.description } : {}),
    ...(ast.documentation !== undefined
      ? { documentation: ast.documentation }
      : {}),
    // `elk` means "placed by the app": the figure is drawn where its elements say.
    layout: { engine: "elk", direction: ast.direction },
    nodes: [
      {
        id,
        type: ILLUSTRATION_FIGURE_TYPE,
        data: data as unknown as Record<string, unknown>,
      },
    ],
    edges: [],
  };
  const view: IllustrationCompileView = {
    layout: ast.layout,
    projection: illustration.projection,
    figure: id,
    width: drawn.width,
    height: drawn.height,
    ...(ast.theme !== undefined ? { theme: ast.theme } : {}),
  };
  const issues = drawn.problems.map((p) =>
    issue(
      p.path.startsWith("arrows") ? "arrow-not-drawn" : "bad-element",
      p.path,
      p.message,
    ),
  );
  if (still) issues.push(...still.issues);
  return { issues, spec, view, origin: { "nodes[0]": "elements" } };
}

// ── FlowSpec definitions ─────────────────────────────────────────────────────────────

const fields = (
  entries: Record<string, FlowFieldDefinition>,
): Readonly<Record<string, FlowFieldDefinition>> => entries;

const DEFINITIONS: FlowSpecDefinition[] = [
  {
    id: ILLUSTRATION_FIGURE_TYPE,
    kind: "node",
    label: "Illustration",
    // `illustration` is the normalized figure, checked by the dialect (no FlowField record kind).
    fields: fields({
      title: { kind: "string", required: true },
      width: { kind: "number", required: true },
      height: { kind: "number", required: true },
      projection: { kind: "string", required: true },
      illustration: { kind: "object", required: true },
      icons: { kind: "string[]", required: true },
      arts: { kind: "string[]", required: true },
      arrowParts: { kind: "object", required: true },
      partCount: { kind: "number", required: true },
      // DG-183: a free drawing's text and its parts' documentation.
      svg: { kind: "string" },
      parts: { kind: "object" },
    }),
  },
];

/** For `validateFlowSpec` / `toReactFlow` on an illustration scene. */
export const ILLUSTRATION_DEFINITIONS: FlowSpecDefinitions = new Map(
  DEFINITIONS.map((d) => [d.id, d]),
);
