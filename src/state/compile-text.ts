/**
 * text → `checkText` (dialect check, compile, flow-spec check; `spec/check-text.ts`) →
 * `toReactFlow` → registry `decorate`. Synchronous and side-effect free; layout is DG-11,
 * debounce and patching are DG-12. Not under `src/spec/`: it binds the registry (components)
 * and the icon index (JSON). DG-35 moved the React-free half to `spec/check-text.ts` so the
 * dev server runs the same checks.
 */
import { currentFrameSizes } from "./frame-sizes";
import type { ArchDiagram, ReferenceSources } from "../spec/dialect";
import type { DiagramKind } from "../spec/dialect/types";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import { checkText, type DiagramIssue } from "../spec/check-text";
import {
  createArchRegistry,
  createSequenceRegistry, // DG-92
  createMarketectureRegistry, // DG-93
  createProcessRegistry, // DG-94
} from "../spec/compile/registry";
import {
  toReactFlow,
  type FlowSpec,
  type ReactFlowGraph,
} from "../spec/flow-spec";
import { ICON_NAMES } from "../icons/icon-names";
import { currentComponentFiles } from "./component-files";
import { currentDocumentCatalog } from "../state/document-catalog"; // DG-26
// DG-92
import type { SequenceCompileView } from "../spec/flow-spec/sequence";
import { sequenceView, withProvisionalGeometry } from "./sequence-graph";
// DG-93
import type { MarketectureCompileView } from "../spec/flow-spec/marketecture";
import { marketectureView, withMarketectureLayout } from "./marketecture-graph";
// DG-94
import type { ProcessCompileView } from "../spec/flow-spec/process";
import { processView, withProcessDecoration } from "./process-graph";
// DG-95
import type { ErdCompileView } from "../spec/flow-spec/erd";
import { ERD_DEFINITIONS } from "../spec/compile/compile-erd";
import { erdView, withErdDecoration } from "./erd-graph";
// DG-96
import type { TreeCompileView } from "../spec/flow-spec/tree";
import { TREE_DEFINITIONS } from "../spec/compile/compile-tree";
import { treeView, withTreeDecoration } from "./tree-graph";
// DG-174
import type { IllustrationCompileView } from "../spec/flow-spec/illustration";
import { ILLUSTRATION_DEFINITIONS } from "../spec/compile/compile-illustration";
import { illustrationView, withIllustrationFlags } from "./illustration-graph";
// DG-93 D4b
import { withDrillRefs } from "../interaction/drill-refs";

export type { DiagramIssue, IssueStage } from "../spec/check-text";

/** Module level: `nodeTypes`/`edgeTypes` must keep one identity (React Flow warns otherwise). */
export const archRegistry = createArchRegistry();
/** DG-92: a sequence scene's finishing; its node and edge types are `archRegistry`'s objects. */
export const sequenceRegistry = createSequenceRegistry();
/** DG-93: a marketecture scene's finishing; its node and edge types are `archRegistry`'s objects. */
export const marketectureRegistry = createMarketectureRegistry();
/** DG-94: a process scene's definitions; its node and edge types are `archRegistry`'s objects. */
export const processRegistry = createProcessRegistry();

export interface CompiledDiagram {
  /** null when the text is not a diagram at all (YAML error, wrong root, wrong version). */
  ast: ArchDiagram | null;
  spec: FlowSpec | null;
  /** Decorated React Flow graph, NOT laid out (every position `{0,0}` unless manual). */
  graph: ReactFlowGraph | null;
  /**
   * The panes' view of the compile. DG-92: for a sequence file (`sequence` set) it is the
   * kind-neutral part only (`sequence-graph.ts` `sequenceView`: the story over messages, the
   * legend mode, no collapse, no note anchors); `checkText` itself returns `view: null` there.
   */
  view: ArchCompileView | null;
  /** DG-92: set when the sequence pipeline compiled the file (activations, message kinds). */
  sequence?: SequenceCompileView;
  /**
   * DG-93: set when the marketecture pipeline compiled the file. Its `graph` is laid out for the
   * default lens (Slide, `marketecture-graph.ts`); a pane that shows another lens lays the bare
   * scene out again.
   */
  marketecture?: MarketectureCompileView;
  /**
   * DG-94: set when the process pipeline compiled the file. Its `graph` carries no geometry:
   * ELK ranks a process asynchronously, so the `swimlane-layered` family lays it out on the
   * canvas (`process-graph.ts`).
   */
  process?: ProcessCompileView;
  /**
   * DG-95: set when the ERD pipeline compiled the file. Its `graph` carries no geometry: the
   * `erd` family lays it out on the canvas (`erd-graph.ts`), in the detail the pane asks for.
   */
  erd?: ErdCompileView;
  /**
   * DG-96: set when the tree pipeline compiled the file. Its `graph` carries no geometry: the
   * `tree` family lays it out on the canvas (`tree-graph.ts`), in the authored variant.
   */
  tree?: TreeCompileView;
  /**
   * DG-174: set when the illustration pipeline compiled the file: one figure node, drawn whole
   * (`src/nodes/illustration/figure-node.tsx`) and placed by the `illustration` family.
   */
  illustration?: IllustrationCompileView;
  /** FlowSpec path (`nodes[3]`) → dialect path (`zones[0].children[1]`); DG-12 maps selection with it. */
  origin: Readonly<Record<string, string>>;
  issues: DiagramIssue[];
  /** No issue of severity "error" in any stage. */
  ok: boolean;
}

/**
 * DG-94 refine: the kind whose own pipeline drew `compiled`: `process`, `sequence`,
 * `marketecture` or (DG-95) `erd` when that scene was compiled, else `architecture` (a v0/v1 file, a v2
 * architecture file, or a kind not switched on, drawn from its shared keys). The layout family
 * and the canvas source line follow this, never the declared `kind`, so taking a kind out of
 * `IMPLEMENTED_KINDS` is the whole switch back. The badge, the notice and the legend still read
 * the declared kind (`diagramKind`).
 */
export function drawnKind(
  compiled: Pick<
    CompiledDiagram,
    "process" | "sequence" | "marketecture" | "erd" | "tree" | "illustration"
  >,
): DiagramKind {
  if (compiled.illustration) return "illustration"; // DG-174
  if (compiled.tree) return "tree"; // DG-96
  if (compiled.erd) return "erd"; // DG-95
  if (compiled.process) return "process";
  if (compiled.sequence) return "sequence";
  if (compiled.marketecture) return "marketecture";
  return "architecture";
}

export function compileText(
  text: string,
  sources: ReferenceSources = {
    catalog: currentDocumentCatalog(text),
    files: currentComponentFiles(),
  }, // DG-26
): CompiledDiagram {
  // DG-116: frames take the sizes reported so far unless the caller hands its own.
  const checked = checkText(
    text,
    ICON_NAMES,
    sources.frameSizes
      ? sources
      : { ...sources, frameSizes: currentFrameSizes() },
  );
  // DG-92: the sequence scene, drawable before its first layout (`sequence-graph.ts`).
  if (checked.sequence && checked.spec && checked.ast)
    return {
      ...checked,
      graph: withDrillRefs(
        withProvisionalGeometry(
          sequenceRegistry.decorate(
            toReactFlow(checked.spec, sequenceRegistry.definitions),
          ),
          checked.sequence,
        ),
        checked.components,
      ),
      view: sequenceView(checked.ast, checked.spec, checked.sequence),
    };
  // DG-93: the marketecture scene, laid out (Slide) before its first frame (`marketecture-graph.ts`).
  if (checked.marketecture && checked.spec && checked.ast)
    return {
      ...checked,
      graph: withDrillRefs(
        withMarketectureLayout(
          marketectureRegistry.decorate(
            toReactFlow(checked.spec, marketectureRegistry.definitions),
          ),
        ),
        checked.components,
      ),
      view: marketectureView(checked.ast, checked.spec, checked.marketecture),
    };
  // DG-94: the process scene, decorated (names, inert bands); laid out by its family on the canvas.
  // DG-94 P4d: a subprocess that does not expand inline opens its reference (a drill-in).
  if (checked.process && checked.spec && checked.ast)
    return {
      ...checked,
      graph: withDrillRefs(
        withProcessDecoration(
          processRegistry.decorate(
            toReactFlow(checked.spec, processRegistry.definitions),
          ),
        ),
        checked.components,
      ),
      view: processView(checked.ast, checked.spec, checked.process),
    };
  // DG-95: the ERD scene, decorated (names, inert schema frames); laid out by its family on the canvas.
  // DG-115: a table with a `ws/` ref opens it (a drill-in).
  if (checked.erd && checked.spec && checked.ast)
    return {
      ...checked,
      graph: withDrillRefs(
        withErdDecoration(toReactFlow(checked.spec, ERD_DEFINITIONS)),
        checked.components,
      ),
      view: erdView(checked.ast, checked.spec, checked.erd),
    };
  // DG-96: the tree scene, decorated (names with parent, hidden links, named cross links); laid
  // out by its family on the canvas. DG-96 T3: a node with a `ws/` ref opens it (a drill-in).
  if (checked.tree && checked.spec && checked.ast)
    return {
      ...checked,
      graph: withDrillRefs(
        withTreeDecoration(toReactFlow(checked.spec, TREE_DEFINITIONS)),
        checked.components,
      ),
      view: treeView(checked.ast, checked.spec, checked.tree),
    };
  // DG-174: the illustration scene, one figure node; placed by its family on the canvas.
  if (checked.illustration && checked.spec && checked.ast)
    return {
      ...checked,
      graph: withIllustrationFlags(
        toReactFlow(checked.spec, ILLUSTRATION_DEFINITIONS),
      ),
      view: illustrationView(checked.ast, checked.spec, checked.illustration),
    };
  const graph = checked.spec
    ? archRegistry.decorate(toReactFlow(checked.spec, archRegistry.definitions))
    : null;
  return { ...checked, graph };
}
