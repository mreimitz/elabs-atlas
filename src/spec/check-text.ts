/**
 * DG-35 — text → dialect check (DG-09) → `compileArch` → `validateFlowSpec`, without the React
 * Flow projection. React-free: the arch definitions come from `compile/arch-definitions.ts`
 * (the same object `createArchRegistry().definitions` returns), and the icon names are a
 * parameter. `state/compile-text.ts` calls it and adds the decorated graph; the dev server's
 * MCP tools call it through `server/spec-bridge.mjs`.
 */
import {
  checkArchYaml,
  parseArchYaml,
  type ArchDiagram,
  type ArchIssueSeverity,
  type ReferenceSources,
  type SourceRange,
} from "./dialect";
import { locate } from "./dialect/source-map";
import type { ArchIssue } from "./dialect/issues"; // DG-94 P4d
import type { FrameInputs } from "./compose/frame-types";
import { compileArch, type ArchCompileView } from "./compile/compile-arch";
import { ARCH_DEFINITIONS } from "./compile/arch-definitions";
import { validateFlowSpec, type FlowSpec } from "./flow-spec";
import type { FlowSpecDefinitions } from "./flow-spec/types";
// DG-92
import { IMPLEMENTED_KINDS } from "./dialect/types";
import {
  compileSequence,
  SEQUENCE_DEFINITIONS,
} from "./compile/compile-sequence";
import type { SequenceCompileView } from "./flow-spec/sequence";
// DG-93
import {
  compileMarketecture,
  MARKETECTURE_DEFINITIONS,
} from "./compile/compile-marketecture";
import type { MarketectureCompileView } from "./flow-spec/marketecture";
// DG-94
import { compileProcess, PROCESS_DEFINITIONS } from "./compile/compile-process";
import type { ProcessCompileView } from "./flow-spec/process";
// DG-96
import { compileTree, TREE_DEFINITIONS } from "./compile/compile-tree";
import type { TreeCompileView } from "./flow-spec/tree";
// DG-95
import { compileErd, ERD_DEFINITIONS } from "./compile/compile-erd";
import type { ErdCompileView } from "./flow-spec/erd";
// DG-174
import {
  compileIllustration,
  ILLUSTRATION_DEFINITIONS,
} from "./compile/compile-illustration";
import type { IllustrationCompileView } from "./flow-spec/illustration";
import type { ComponentTable } from "./compose/resolver";

export type IssueStage = "dialect" | "flow-spec";

/** One issue list for every stage (DG-09's `ArchIssue` shape + `stage`). */
export interface DiagramIssue {
  stage: IssueStage;
  path: string;
  code: string;
  message: string;
  severity: ArchIssueSeverity;
  range?: SourceRange;
  /** DG-24: a replacement value for the key at `path` (the nearest icon name). */
  suggestion?: string;
}

export interface CheckedText {
  /** null when the text is not a diagram at all (YAML error, wrong root, wrong version). */
  ast: ArchDiagram | null;
  spec: FlowSpec | null;
  view: ArchCompileView | null;
  /** FlowSpec path (`nodes[3]`) → dialect path (`zones[0].children[1]`). */
  origin: Readonly<Record<string, string>>;
  issues: DiagramIssue[];
  /** No issue of severity "error" in any stage. */
  ok: boolean;
  /**
   * DG-93 D4b: the resolved `ws/` references of a sequence or marketecture file (when files were
   * given), for its participants', regions' and tiles' drill-ins. An architecture compile keeps
   * its table in its own composites and does not return it.
   */
  components?: ComponentTable;
  /** DG-92: set, with `view` null, when the sequence pipeline compiled the file. */
  sequence?: SequenceCompileView;
  /** DG-93: set, with `view` null, when the marketecture pipeline compiled the file. */
  marketecture?: MarketectureCompileView;
  /** DG-94: set, with `view` null, when the process pipeline compiled the file. */
  process?: ProcessCompileView;
  /** DG-96: set, with `view` null, when the tree pipeline compiled the file. */
  tree?: TreeCompileView;
  /** DG-95: set, with `view` null, when the ERD pipeline compiled the file. */
  erd?: ErdCompileView;
  /** DG-174: set, with `view` null, when the illustration pipeline compiled the file. */
  illustration?: IllustrationCompileView;
}

/**
 * DG-92 — THE switch between the architecture and the sequence pipeline. A `kind: sequence` file
 * compiles to the sequence scene only once `IMPLEMENTED_KINDS` (src/spec/dialect/types.ts)
 * includes "sequence"; until then it compiles through `compileArch` from its shared keys, with
 * the `kind-not-implemented` warning. Flipping that table is the whole change.
 */
export function compilesAsSequence(ast: ArchDiagram): boolean {
  return ast.sequence !== undefined && IMPLEMENTED_KINDS.includes("sequence");
}

/**
 * DG-93 — THE switch between the architecture and the marketecture pipeline, as
 * `compilesAsSequence` is for sequence. A `kind: marketecture` file compiles to the marketecture
 * scene only once `IMPLEMENTED_KINDS` (src/spec/dialect/types.ts) includes "marketecture" (D2b);
 * until then it compiles through `compileArch` from its shared keys, with the
 * `kind-not-implemented` warning. Flipping that table is the whole change.
 */
export function compilesAsMarketecture(ast: ArchDiagram): boolean {
  return (
    ast.marketecture !== undefined && IMPLEMENTED_KINDS.includes("marketecture")
  );
}

/**
 * DG-94 — THE switch between the architecture and the process pipeline, as
 * `compilesAsMarketecture` is for marketecture. A `kind: process` file compiles to the process
 * scene only once `IMPLEMENTED_KINDS` (src/spec/dialect/types.ts) includes "process" (P4a); until
 * then it compiles through `compileArch` from its shared keys, with the `kind-not-implemented`
 * warning. Flipping that table is the whole change.
 */
export function compilesAsProcess(ast: ArchDiagram): boolean {
  return ast.process !== undefined && IMPLEMENTED_KINDS.includes("process");
}

/**
 * DG-96 — THE switch between the architecture and the tree pipeline, as `compilesAsProcess` is
 * for process. A `kind: tree` file compiles to the tree scene only once `IMPLEMENTED_KINDS`
 * (src/spec/dialect/types.ts) includes "tree" (the switch-on phase); until then it compiles
 * through `compileArch` from its shared keys, with the `kind-not-implemented` warning. Flipping
 * that table is the whole change.
 */
export function compilesAsTree(ast: ArchDiagram): boolean {
  return ast.tree !== undefined && IMPLEMENTED_KINDS.includes("tree");
}

/**
 * DG-95 — THE switch between the architecture and the ERD pipeline, as `compilesAsTree` is for
 * tree. A `kind: erd` file compiles to the ERD scene only once `IMPLEMENTED_KINDS`
 * (src/spec/dialect/types.ts) includes "erd" (the switch-on step); until then it compiles
 * through `compileArch` from its shared keys, with the `kind-not-implemented` warning. Flipping
 * that table is the whole change.
 */
export function compilesAsErd(ast: ArchDiagram): boolean {
  return ast.erd !== undefined && IMPLEMENTED_KINDS.includes("erd");
}

/**
 * DG-174 — THE switch for the illustration pipeline, as `compilesAsErd` is for ERD. An
 * illustration has no architecture reading: until `IMPLEMENTED_KINDS` includes it, the file is
 * checked but not drawn as anything else.
 */
export function compilesAsIllustration(ast: ArchDiagram): boolean {
  return (
    ast.illustration !== undefined && IMPLEMENTED_KINDS.includes("illustration")
  );
}

/** Each kind pipeline's compile view, by the `CheckedText` key that carries it. */
interface KindViews {
  sequence: SequenceCompileView; // DG-92
  marketecture: MarketectureCompileView; // DG-93
  process: ProcessCompileView; // DG-94
  tree: TreeCompileView; // DG-96
  erd: ErdCompileView; // DG-95
  illustration: IllustrationCompileView; // DG-174
}
type ViewKey = keyof KindViews;

/** True only when A and B are the same type, not merely assignable one way. */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** One kind's pipeline as written in the table, before it is wrapped. */
interface KindPipelineEntry<K extends ViewKey, V> {
  /** The `CheckedText` key the view goes under. */
  viewKey: K;
  /** The kind's one switch (`compilesAs…`). */
  applies(ast: ArchDiagram): boolean;
  /** DG-94 P4d: `components` is the file's reference table (a process expands subprocesses). */
  compile(
    ast: ArchDiagram,
    components?: ComponentTable,
    /** DG-116: the frame overrides, reported sizes and nesting scope. */
    inputs?: FrameInputs,
  ): {
    spec: FlowSpec;
    view: V;
    origin: Record<string, string>;
    /** DG-94 P4d: issues only the compile can see (a process's `expand-limit`). */
    issues?: readonly ArchIssue[];
  };
  /** The definitions the scene is checked against. */
  definitions: FlowSpecDefinitions;
  /** Puts the view under its key (typed, so a wrong key fails to compile). */
  attach(view: V): Required<Pick<CheckedText, K>>;
}

/** A table row: the switch and the whole check of a file of that kind. */
interface KindPipeline {
  applies(ast: ArchDiagram): boolean;
  check(
    text: string,
    ast: ArchDiagram,
    issues: DiagramIssue[],
    components?: ComponentTable,
    inputs?: FrameInputs,
  ): CheckedText;
}

/**
 * Wraps one pipeline. `tsc` refuses an entry whose compiler's view is not exactly the view its
 * key carries (`KindViews`), even one that would be structurally assignable (a process view under
 * `marketecture`); scripts/tests/fixtures/check-text.type-test.ts pins that.
 */
export function kindPipeline<K extends ViewKey, V>(
  entry: KindPipelineEntry<K, V> &
    (Same<V, KindViews[K]> extends true ? unknown : { viewMismatch: never }),
): KindPipeline {
  return {
    applies: (ast) => entry.applies(ast),
    check: (text, ast, issues, components, inputs) =>
      checkKind(text, ast, issues, entry, components, inputs),
  };
}

/** Tried in order; the first whose switch is on compiles the file. */
const KIND_PIPELINES: readonly KindPipeline[] = [
  kindPipeline({
    viewKey: "sequence",
    applies: compilesAsSequence,
    compile: compileSequence,
    definitions: SEQUENCE_DEFINITIONS,
    attach: (sequence) => ({ sequence }),
  }),
  kindPipeline({
    viewKey: "marketecture",
    applies: compilesAsMarketecture,
    compile: compileMarketecture,
    definitions: MARKETECTURE_DEFINITIONS,
    attach: (marketecture) => ({ marketecture }),
  }),
  kindPipeline({
    viewKey: "process",
    applies: compilesAsProcess,
    compile: compileProcess,
    definitions: PROCESS_DEFINITIONS,
    attach: (process) => ({ process }),
  }),
  kindPipeline({
    viewKey: "tree",
    applies: compilesAsTree,
    compile: compileTree,
    definitions: TREE_DEFINITIONS,
    attach: (tree) => ({ tree }),
  }),
  kindPipeline({
    viewKey: "erd",
    applies: compilesAsErd,
    compile: compileErd,
    definitions: ERD_DEFINITIONS,
    attach: (erd) => ({ erd }),
  }),
  kindPipeline({
    viewKey: "illustration",
    applies: compilesAsIllustration,
    compile: compileIllustration,
    definitions: ILLUSTRATION_DEFINITIONS,
    attach: (illustration) => ({ illustration }),
  }),
];

/**
 * A kind's scene, checked against its definitions; a flow-spec issue goes on the line of the
 * dialect entry it came from. `view` is null and the kind's own view is under its key.
 */
function checkKind<K extends ViewKey, V>(
  text: string,
  ast: ArchDiagram,
  issues: DiagramIssue[],
  pipeline: KindPipelineEntry<K, V>,
  components?: ComponentTable,
  inputs?: FrameInputs,
): CheckedText {
  const {
    spec,
    view,
    origin,
    issues: compileIssues = [],
  } = pipeline.compile(ast, components, inputs);
  if (compileIssues.length) {
    const { sourceMap } = parseArchYaml(text);
    for (const found of compileIssues)
      issues.push({
        ...found,
        stage: "dialect",
        range: locate(sourceMap, found.path, "value"),
      });
    issues.sort(
      (a, b) => (a.range?.offset[0] ?? 0) - (b.range?.offset[0] ?? 0),
    );
  }
  const specIssues = validateFlowSpec(spec, pipeline.definitions);
  if (specIssues.length > 0) {
    const { sourceMap } = parseArchYaml(text);
    for (const i of specIssues) {
      const prefix = /^(nodes|edges)\[\d+\]/.exec(i.path)?.[0];
      const from = prefix !== undefined ? origin[prefix] : undefined;
      issues.push({
        ...i,
        stage: "flow-spec",
        ...(from !== undefined
          ? { range: locate(sourceMap, from, "value") }
          : {}),
      });
    }
  }
  return {
    ast,
    spec,
    view: null,
    ...pipeline.attach(view),
    origin,
    issues,
    ok: !issues.some((i) => i.severity === "error"),
  };
}

export function checkText(
  text: string,
  iconNames: ReadonlySet<string>,
  sources: ReferenceSources = {},
): CheckedText {
  const checked = checkArchYaml(text, iconNames, sources);
  const issues: DiagramIssue[] = checked.issues.map((i) => ({
    ...i,
    stage: "dialect",
  }));
  if (!checked.ast) {
    return { ast: null, spec: null, view: null, origin: {}, issues, ok: false };
  }
  // DG-92/93/94: a kind's own pipeline, once the kind is implemented (each kind's one switch).
  // DG-93 D4b: they carry the reference table on, for their elements' drill-ins.
  const table = checked.components ? { components: checked.components } : {};
  const pipeline = KIND_PIPELINES.find((p) => p.applies(checked.ast!));
  if (pipeline)
    return {
      ...pipeline.check(text, checked.ast, issues, checked.components, sources),
      ...table,
    };
  const {
    spec,
    view,
    origin,
    issues: compileIssues,
  } = compileArch(checked.ast, checked.components, sources);
  if (compileIssues.length) {
    const { sourceMap } = parseArchYaml(text);
    for (const found of compileIssues) {
      if (
        issues.some(
          (item) => item.code === found.code && item.path === found.path,
        )
      )
        continue;
      issues.push({
        ...found,
        stage: "dialect",
        range: locate(sourceMap, found.path, "value"),
      });
    }
  }
  // A flow inside a revealed instance is drawable; the collapsed-loop warning no longer applies.
  for (let i = issues.length - 1; i >= 0; i--) {
    const found = issues[i]!;
    if (
      found.code === "inner-flow" &&
      spec.edges.some(
        (edge, index) =>
          origin[`edges[${index}]`] === found.path &&
          edge.source !== edge.target,
      )
    )
      issues.splice(i, 1);
  }
  const specIssues = validateFlowSpec(spec, ARCH_DEFINITIONS);
  if (specIssues.length > 0) {
    // DG-09's `checkArchYaml` does not return its source map; parse once more to put a
    // flow-spec issue on the line of the dialect entry it came from.
    const { sourceMap } = parseArchYaml(text);
    for (const i of specIssues) {
      const prefix = /^(nodes|edges)\[\d+\]/.exec(i.path)?.[0];
      const from = prefix !== undefined ? origin[prefix] : undefined;
      issues.push({
        ...i,
        stage: "flow-spec",
        ...(from !== undefined
          ? { range: locate(sourceMap, from, "value") }
          : {}),
      });
    }
    issues.sort(
      (a, b) =>
        (a.range?.offset[0] ?? Number.MAX_SAFE_INTEGER) -
        (b.range?.offset[0] ?? Number.MAX_SAFE_INTEGER),
    );
  }
  return {
    ast: checked.ast,
    spec,
    view,
    origin,
    issues,
    ok: !issues.some((i) => i.severity === "error"),
  };
}
