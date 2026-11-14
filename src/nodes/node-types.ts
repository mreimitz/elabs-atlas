import type { NodeTypes } from "@xyflow/react";
// DG-05 — service / actor / datastore / queue / external / note imports
import { ARCH_COMPOSITE_TYPE, ARCH_NODE_TYPE } from "./arch-node-data"; // DG-26 adds ARCH_COMPOSITE_TYPE
import { ActorNode } from "./actor-node";
import { DatastoreNode } from "./datastore-node";
import { ExternalNode } from "./external-node";
import { NoteNode } from "./note-node";
import { QueueNode } from "./queue-node";
import { ServiceNode } from "./service-node";
import { CompositeNode } from "./composite-node";
// end DG-05
// DG-06 — zone imports
import { ZONE_NODE_TYPE } from "./zone-data";
import { ZoneNode } from "./zone-node";
// end DG-06
// DG-92 — sequence diagram kind (inert until the sequence scene is switched on)
import {
  SEQ_FRAGMENT_TYPE,
  SEQ_NOTE_TYPE,
  SEQ_PARTICIPANT_TYPE,
} from "../spec/flow-spec/sequence";
import { FragmentNode } from "./sequence/fragment-node";
import { ParticipantNode } from "./sequence/participant-node";
import { SequenceNoteNode } from "./sequence/sequence-note-node";
// end DG-92
// DG-93 — marketecture regions, tiles, captions, badges and the Slide lens's sheet
import {
  MK_BADGE_TYPE,
  MK_CAPTION_TYPE,
  MK_REGION_TYPE,
  MK_TILE_TYPE,
} from "../spec/flow-spec/marketecture";
import { MK_SHEET_TYPE } from "./marketecture/marketecture-data";
import { RegionNode } from "./marketecture/region-node";
import { TileNode } from "./marketecture/tile-node";
import { BadgeNode, CaptionNode, SheetNode } from "./marketecture/text-nodes";
// end DG-93
// DG-94 — process lanes, phases and steps (inert until the process scene is switched on)
import {
  PROC_LANE_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
} from "../spec/flow-spec/process";
import { LaneNode, PhaseNode } from "./process/band-nodes";
import { StepNode } from "./process/step-node";
// end DG-94
// DG-95 — entity-relationship schema frames and entity cards
import { ERD_ENTITY_TYPE, ERD_SCHEMA_TYPE } from "../spec/flow-spec/erd";
import { EntityNode } from "./erd/entity-node";
import { SchemaNode } from "./erd/schema-node";
// end DG-95
// DG-96 — tree cards
import { TREE_NODE_TYPE } from "../spec/flow-spec/tree";
import { TreeNode } from "./tree/tree-node";
// end DG-96
// DG-174 — illustration figures
import { ILLUSTRATION_FIGURE_TYPE } from "../spec/flow-spec/illustration";
import { IllustrationFigure } from "./illustration/figure-node";
// end DG-174

/**
 * The app's custom node components, keyed by their `arch/*` type. Declared once at module
 * level: React Flow warns when `nodeTypes` is a fresh object every render. Each item adds
 * its entries in its own delimited section.
 */
export const archNodeTypes = {
  // DG-05 — service / actor / datastore / queue / external / note nodes
  [ARCH_NODE_TYPE.service]: ServiceNode,
  [ARCH_NODE_TYPE.actor]: ActorNode,
  [ARCH_NODE_TYPE.datastore]: DatastoreNode,
  [ARCH_NODE_TYPE.queue]: QueueNode,
  [ARCH_NODE_TYPE.external]: ExternalNode,
  [ARCH_NODE_TYPE.note]: NoteNode,
  // end DG-05
  // DG-06 — zone boundaries (replaces the interim `group: FlowGroupNode` entry)
  [ZONE_NODE_TYPE]: ZoneNode,
  // end DG-06
  // DG-26 — collapsed diagram references (interim; DG-27 replaces ServiceNode with its composite node)
  [ARCH_COMPOSITE_TYPE]: CompositeNode,
  // end DG-26
  // DG-92 — sequence participants (lifelines), fragment frames and notes
  [SEQ_PARTICIPANT_TYPE]: ParticipantNode,
  [SEQ_FRAGMENT_TYPE]: FragmentNode,
  [SEQ_NOTE_TYPE]: SequenceNoteNode,
  // end DG-92
  // DG-93 — marketecture
  [MK_REGION_TYPE]: RegionNode,
  [MK_TILE_TYPE]: TileNode,
  [MK_CAPTION_TYPE]: CaptionNode,
  [MK_BADGE_TYPE]: BadgeNode,
  [MK_SHEET_TYPE]: SheetNode,
  // end DG-93
  // DG-94 — process
  [PROC_LANE_TYPE]: LaneNode,
  [PROC_PHASE_TYPE]: PhaseNode,
  [PROC_STEP_TYPE]: StepNode,
  // end DG-94
  // DG-95 — entity-relationship
  [ERD_SCHEMA_TYPE]: SchemaNode,
  [ERD_ENTITY_TYPE]: EntityNode,
  // end DG-95
  // DG-96 — tree
  [TREE_NODE_TYPE]: TreeNode,
  // end DG-96
  // DG-174 — illustration (the whole figure is one node)
  [ILLUSTRATION_FIGURE_TYPE]: IllustrationFigure,
  // end DG-174
} satisfies NodeTypes;
