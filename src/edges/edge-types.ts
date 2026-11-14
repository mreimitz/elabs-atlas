import { DataFlowEdge } from "./data-flow-edge";
import { FLOW_EDGE_TYPE_KEY } from "./data-flow-edge-data";
import { MessageEdge } from "./message-edge"; // DG-92
import { SEQ_MESSAGE_TYPE } from "../spec/flow-spec/sequence"; // DG-92
import { MkArrowEdgeView } from "./mk-arrow-edge"; // DG-93
import { MK_ARROW_TYPE } from "../spec/flow-spec/marketecture"; // DG-93
import { ProcAssociationEdgeView, ProcNextEdgeView } from "./process-edge"; // DG-94
import {
  PROC_ASSOCIATION_TYPE,
  PROC_NEXT_TYPE,
} from "../spec/flow-spec/process"; // DG-94
import { ErdRelationEdgeView } from "./erd-relation-edge"; // DG-95
import { ERD_RELATION_TYPE } from "../spec/flow-spec/erd"; // DG-95
import { TreeLinkEdgeView } from "./tree-link-edge"; // DG-96
import { TreeCrossEdgeView } from "./tree-cross-edge"; // DG-96
import { TREE_CROSS_TYPE, TREE_LINK_TYPE } from "../spec/flow-spec/tree"; // DG-96

/**
 * The app's edge types. Module-level on purpose: React Flow warns when `edgeTypes` is a
 * fresh object every render.
 */
export const archEdgeTypes = {
  [FLOW_EDGE_TYPE_KEY]: DataFlowEdge,
  // DG-92 — a sequence diagram's messages
  [SEQ_MESSAGE_TYPE]: MessageEdge,
  // DG-93 — a marketecture's arrows
  [MK_ARROW_TYPE]: MkArrowEdgeView,
  // DG-94 — a process's next flows and annotation associations
  [PROC_NEXT_TYPE]: ProcNextEdgeView,
  [PROC_ASSOCIATION_TYPE]: ProcAssociationEdgeView,
  // DG-95 — an ERD's relations with crow's-foot ends
  [ERD_RELATION_TYPE]: ErdRelationEdgeView,
  // DG-96 — a tree's parent → child links and dashed cross links
  [TREE_LINK_TYPE]: TreeLinkEdgeView,
  [TREE_CROSS_TYPE]: TreeCrossEdgeView,
};
