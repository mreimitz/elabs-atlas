import { useCanvasPreview } from "./canvas-preview-context";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ReactFlowGraph } from "../spec/flow-spec";

export interface TreeBranchActions {
  /** A walkthrough temporarily reveals every branch without discarding the reader's choices. */
  disabled: boolean;
  toggle: (id: string) => void;
  expandAll: () => void;
  collapseAll: () => void;
  canExpand: boolean;
  canCollapse: boolean;
}

export const TreeBranchContext = createContext<TreeBranchActions | null>(null);
export function useTreeBranches() {
  const preview = useCanvasPreview();
  const actions = useContext(TreeBranchContext);
  return preview ? null : actions;
}

/** View state only: keep the complete source graph for stable level sizing and export. */
export function withTreeBranches(
  graph: ReactFlowGraph,
  collapsed: ReadonlySet<string>,
): ReactFlowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.type === "tree/node"
        ? {
            ...node,
            data: { ...node.data, treeCollapsed: collapsed.has(node.id) },
          }
        : node,
    ),
  };
}

const EMPTY: ReadonlySet<string> = new Set();

/** Scoped to a loaded canvas; never changes source text or any saved revision. */
export function useTreeBranchState(
  graph: ReactFlowGraph | null,
  documentKey: number,
  walking: boolean,
) {
  const [state, setState] = useState<{ key: number; ids: ReadonlySet<string> }>(
    {
      key: documentKey,
      ids: EMPTY,
    },
  );
  const branches = useMemo(
    () =>
      new Set(
        graph?.nodes
          .filter(
            (n) => n.type === "tree/node" && Number(n.data.childCount) > 0,
          )
          .map((n) => n.id),
      ),
    [graph],
  );
  const collapsed = useMemo(
    () =>
      walking || state.key !== documentKey
        ? EMPTY
        : new Set([...state.ids].filter((id) => branches.has(id))),
    [state, documentKey, walking, branches],
  );
  const toggle = useCallback(
    (id: string) => {
      if (walking || !branches.has(id)) return;
      setState((previous) => {
        const ids = new Set(
          previous.key === documentKey ? previous.ids : EMPTY,
        );
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        return { key: documentKey, ids };
      });
    },
    [walking, branches, documentKey],
  );
  const expandAll = useCallback(() => {
    if (!walking) setState({ key: documentKey, ids: EMPTY });
  }, [walking, documentKey]);
  const collapseAll = useCallback(() => {
    if (!walking) setState({ key: documentKey, ids: new Set(branches) });
  }, [walking, documentKey, branches]);
  const actions = useMemo<TreeBranchActions>(
    () => ({
      disabled: walking,
      toggle,
      expandAll,
      collapseAll,
      canExpand: collapsed.size > 0,
      canCollapse: collapsed.size < branches.size,
    }),
    [walking, toggle, expandAll, collapseAll, collapsed, branches],
  );
  const shown = useMemo(
    () => (graph && branches.size ? withTreeBranches(graph, collapsed) : graph),
    [graph, branches, collapsed],
  );
  return { graph: shown, key: JSON.stringify([...collapsed].sort()), actions };
}
