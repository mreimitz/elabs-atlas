// DG-94 P1 refine 2 — compile-time test, run by `tsc` (pnpm typecheck): a kind pipeline whose
// compiler's view is not exactly the view its key carries must not compile. Each wrong pairing
// below carries `@ts-expect-error` on the line tsc reports, so the day one compiles, `tsc`
// reports the unused directive.
import { kindPipeline } from "../../../src/spec/check-text";
import {
  compileMarketecture,
  MARKETECTURE_DEFINITIONS,
} from "../../../src/spec/compile/compile-marketecture";
import {
  compileProcess,
  PROCESS_DEFINITIONS,
} from "../../../src/spec/compile/compile-process";
import {
  compileSequence,
  SEQUENCE_DEFINITIONS,
} from "../../../src/spec/compile/compile-sequence";
import {
  compileTree,
  TREE_DEFINITIONS,
} from "../../../src/spec/compile/compile-tree";

const never = () => false;

// A process view is structurally assignable to a marketecture view; the exact-type guard refuses.
// @ts-expect-error a process compiler under the marketecture key
export const processAsMarketecture = kindPipeline({
  viewKey: "marketecture",
  applies: never,
  compile: compileProcess,
  definitions: PROCESS_DEFINITIONS,
  attach: (marketecture) => ({ marketecture }),
});

export const marketectureAsSequence = kindPipeline({
  viewKey: "sequence",
  applies: never,
  compile: compileMarketecture,
  definitions: MARKETECTURE_DEFINITIONS,
  // @ts-expect-error a marketecture view put where a sequence view goes
  attach: (sequence) => ({ sequence }),
});

export const viewUnderAnotherKey = kindPipeline({
  viewKey: "process",
  applies: never,
  compile: compileProcess,
  definitions: PROCESS_DEFINITIONS,
  // @ts-expect-error the view put under another key
  attach: (view) => ({ sequence: view }),
});

// A pipeline that drops its view must not compile.
export const droppedView = kindPipeline({
  viewKey: "process",
  applies: never,
  compile: compileProcess,
  definitions: PROCESS_DEFINITIONS,
  // @ts-expect-error attach returns no view
  attach: () => ({}),
});

// The right pairing compiles.
export const rightPairing = kindPipeline({
  viewKey: "sequence",
  applies: never,
  compile: compileSequence,
  definitions: SEQUENCE_DEFINITIONS,
  attach: (sequence) => ({ sequence }),
});

// DG-96 P1 — a tree view is structurally assignable to a marketecture view too; refused the same.
// @ts-expect-error a tree compiler under the marketecture key
export const treeAsMarketecture = kindPipeline({
  viewKey: "marketecture",
  applies: never,
  compile: compileTree,
  definitions: TREE_DEFINITIONS,
  attach: (marketecture) => ({ marketecture }),
});

export const treeUnderAnotherKey = kindPipeline({
  viewKey: "tree",
  applies: never,
  compile: compileTree,
  definitions: TREE_DEFINITIONS,
  // @ts-expect-error the tree view put under another key
  attach: (view) => ({ process: view }),
});

export const treePairing = kindPipeline({
  viewKey: "tree",
  applies: never,
  compile: compileTree,
  definitions: TREE_DEFINITIONS,
  attach: (tree) => ({ tree }),
});
