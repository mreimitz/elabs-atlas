// DG-91 D3: the one table behind every kind-aware surface. React-free.
//
// The top bar's lens and layout controls, the title block's badge and notice, the export sheet
// and the legend read it, and the Create dialog (D4) reads the same labels. A kind whose item
// has not shipped lists no lens, no sheet and no legend, so a file of that kind draws as
// architecture (D1's `kind-not-implemented` warning says so) but shows none of architecture's
// switches.
import {
  IMPLEMENTED_KINDS,
  NOT_FOR_KIND,
  type DiagramKind,
} from "../spec/dialect/types";
// The pack's wording, readable in every context that loads this table (the app, the content
// engine and plain Node through src/server-surface.ts).
import { packText } from "../themes/base-theme-data.mjs";

export type KindLens =
  | "technical"
  | "visual"
  | "full"
  | "compact"
  | "slide"
  | "canvas"
  // DG-95 E5: an ERD's view modes (the `detail` it draws).
  | "columns"
  | "keys"
  | "names";

/** Friendly names for a picker; the dialect value stays `erd`. */
export const KIND_LABELS: Readonly<Record<DiagramKind, string>> = {
  architecture: "Architecture",
  marketecture: "Marketecture",
  process: "Process",
  sequence: "Sequence",
  erd: "Data model",
  tree: "Tree",
  illustration: "Illustration", // DG-174
};

/**
 * What each kind is best for, in one line: the Create dialog's card and MCP `diagram_kinds`
 * (DG-99), so an LLM client suggests a kind with the words the app shows.
 */
export const KIND_BEST_FOR: Readonly<Record<DiagramKind, string>> = {
  architecture: "Systems, zones and the flows between them",
  marketecture: "Panels, bands and tiles for an overview slide",
  process: "Steps and decisions, optionally in swimlanes",
  sequence: "Who calls whom, in order: TLS, HTTPS, OAuth",
  // The pack may name where a data model is imported from (wording key `erd.bestFor`).
  erd:
    packText.wording["erd.bestFor"] ??
    "Tables, keys and relations, or imported from an app",
  tree: "Hierarchy and breakdown: capabilities, decomposition",
  illustration: "A whitepaper figure drawn in the brand line style", // DG-174
};

/** What the title block's badge says (accessible text, not just a colour). */
export const KIND_BADGE_LABELS: Readonly<Record<DiagramKind, string>> = {
  architecture: "Architecture diagram",
  marketecture: "Marketecture diagram",
  process: "Process diagram",
  sequence: "Sequence diagram",
  erd: "Data model",
  tree: "Tree diagram",
  illustration: "Illustration", // DG-174
};

/** The lenses a kind offers. Empty until the kind's own item ships. */
export const KIND_LENSES: Readonly<Record<DiagramKind, readonly KindLens[]>> = {
  architecture: ["technical", "visual"],
  marketecture: ["slide", "canvas"], // DG-93 D2b1
  // DG-94 P4a: a process draws one picture (RS-08 section 8: Technical/Visual exist only for
  // architecture), so it lists no lens: `L` does nothing and a `lens=visual` hash shows it.
  process: [],
  sequence: ["full", "compact"], // DG-92 S4a2
  // DG-95 E5: All columns, Keys and Names (view state over the authored `detail`).
  erd: ["columns", "keys", "names"],
  tree: [],
  illustration: [], // DG-174: one picture, placed by hand
};

/**
 * The export sheet: `aspect` is width / height the picture grows to (centred, never cropped), or
 * `null` to fit the drawing as it is. Architecture is `null`: its export is unchanged. DG-93: a
 * marketecture is a slide, so its picture is 16:9 whichever lens is shown.
 */
export interface KindSheet {
  readonly aspect: number | null;
}
export const KIND_SHEETS: Readonly<Record<DiagramKind, KindSheet>> = {
  architecture: { aspect: null },
  marketecture: { aspect: 16 / 9 }, // DG-93 D2b1
  process: { aspect: null }, // DG-94 P4a: the picture is the process layout's own size
  sequence: { aspect: null },
  erd: { aspect: null }, // DG-95 E5: the picture is the ERD layout's own size
  tree: { aspect: null },
  illustration: { aspect: null }, // DG-174: the figure's own size
};

export function kindLabel(kind: DiagramKind): string {
  return KIND_LABELS[kind];
}

export function kindLenses(kind: DiagramKind): readonly KindLens[] {
  return KIND_LENSES[kind];
}

/** Whether the technical/visual switch applies: both lenses are listed. */
export function kindHasLensSwitch(kind: DiagramKind): boolean {
  const lenses = KIND_LENSES[kind];
  return lenses.includes("technical") && lenses.includes("visual");
}

/** DG-92 S4a2: whether the Full/Compact switch applies (a sequence diagram). */
export function kindHasSequenceLens(kind: DiagramKind): boolean {
  const lenses = KIND_LENSES[kind];
  return lenses.includes("full") && lenses.includes("compact");
}

/** DG-93 D2b1: whether the Slide/Canvas switch applies (a marketecture). */
export function kindHasMarketectureLens(kind: DiagramKind): boolean {
  const lenses = KIND_LENSES[kind];
  return lenses.includes("slide") && lenses.includes("canvas");
}

/** DG-95 E5: whether the All columns | Keys | Names switch applies (an ERD). */
export function kindHasErdDetail(kind: DiagramKind): boolean {
  const lenses = KIND_LENSES[kind];
  return (
    lenses.includes("columns") &&
    lenses.includes("keys") &&
    lenses.includes("names")
  );
}

/**
 * DG-96 T3: whether the tree shape controls apply (Tidy | Radial, and the depth axis of a tidy
 * tree): a tree that draws. Direction applies to a tidy tree only, so it hides for radial.
 */
export function kindHasTreeShape(kind: DiagramKind): boolean {
  return kind === "tree" && kindIsImplemented(kind);
}

/**
 * Whether the architecture-style diagram controls (direction, node style, layout) apply: the kind
 * lists the technical lens. A sequence lists Full and Compact only, so it shows none of them.
 */
export function kindHasDiagramControls(kind: DiagramKind): boolean {
  return KIND_LENSES[kind].includes("technical");
}

/** Whether a root key's control may show (false where the kind rejects the key). */
export function kindAllowsKey(kind: DiagramKind, key: string): boolean {
  return !NOT_FOR_KIND[kind].includes(key);
}

/** The controls every kind's toolbar shows, in this order (owner 2026-10-07: one toolbar). */
export const TOOLBAR_CONTROLS = [
  "lens",
  "direction",
  "nodeStyle",
  "layout",
] as const;
export type ToolbarControlId = (typeof TOOLBAR_CONTROLS)[number];

/** Whether a control works for a kind; `reason` says why not (the greyed control's tooltip). */
export interface ToolbarControlState {
  readonly enabled: boolean;
  readonly reason?: string;
}

/**
 * The visual lens greys a control that is otherwise enabled: the control's wrapper then shows
 * `reason` as its tooltip, like every other greyed control (QA 2026-10-07).
 */
export function lensGate(
  state: ToolbarControlState,
  lensDisabled: boolean,
  reason: string,
): ToolbarControlState {
  return lensDisabled && state.enabled ? { enabled: false, reason } : state;
}

/**
 * Owner 2026-10-07: every kind shows the same toolbar controls in the same places; a control the
 * kind cannot use is disabled with a reason instead of hidden. Direction follows the dialect's
 * `not-for-kind` table (architecture, process, erd and tree write it; sequence and marketecture
 * reject it). `manualLayout` is `kindOffersManualLayout(kind)`; `radialTree` greys a radial
 * tree's direction (the layout ignores it). Mode and lens gating (view/edit, visual lens) stay
 * with the caller.
 */
export function toolbarControls(
  kind: DiagramKind,
  options: { manualLayout?: boolean; radialTree?: boolean } = {},
): Readonly<Record<ToolbarControlId, ToolbarControlState>> {
  const label = KIND_LABELS[kind];
  const off = (reason: string): ToolbarControlState => ({
    enabled: false,
    reason,
  });
  const on: ToolbarControlState = { enabled: true };
  const lens =
    KIND_LENSES[kind].length > 0
      ? on
      : off(`${label} diagrams have one view, so there is no lens to switch`);
  let direction: ToolbarControlState = on;
  if (!kindAllowsKey(kind, "direction"))
    direction = off(
      kind === "sequence"
        ? "Sequence diagrams always run top to bottom"
        : `${label} diagrams have no single direction`,
    );
  else if (options.radialTree)
    direction = off("Radial trees have no direction; switch to Tidy");
  return {
    lens,
    direction,
    nodeStyle: kindAllowsKey(kind, "nodeStyle")
      ? on
      : off("Icons or cards apply to architecture diagrams only"),
    layout: options.manualLayout
      ? on
      : off(
          kind === "illustration" // DG-174: placed by `at`, never arranged
            ? "Illustration diagrams place each element where the file says"
            : `${label} diagrams are always arranged automatically`,
        ),
  };
}

export function kindIsImplemented(kind: DiagramKind): boolean {
  return IMPLEMENTED_KINDS.includes(kind);
}

/** The sentence the canvas shows for a kind that does not draw yet; `null` when it does. */
export function kindNotice(kind: DiagramKind): string | null {
  return kindIsImplemented(kind)
    ? null
    : `${KIND_LABELS[kind]} diagrams are not drawn yet. This file is shown as an architecture diagram.`;
}

/**
 * The picture's size grown to the kind's sheet ratio, and where the drawing moves inside it.
 * With no ratio (architecture) the size is returned as given and the offset is zero.
 */
export function fitToSheet(
  width: number,
  height: number,
  aspect: number | null,
): { width: number; height: number; dx: number; dy: number } {
  if (aspect === null || !(aspect > 0) || height <= 0 || width <= 0)
    return { width, height, dx: 0, dy: 0 };
  const wanted = Math.ceil(height * aspect);
  if (wanted > width)
    return {
      width: wanted,
      height,
      dx: Math.round((wanted - width) / 2),
      dy: 0,
    };
  const tall = Math.ceil(width / aspect);
  return { width, height: tall, dx: 0, dy: Math.round((tall - height) / 2) };
}
