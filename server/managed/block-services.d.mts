/** Types of block-services.mjs: a Markdown document's Blocks (DG-165). */

import type { BlockKind, BlockProblem } from "./block-kinds.d.mts";

export const BLOCK_AUDIT_ACTIONS: {
  readonly create: "block.create";
  readonly update: "block.update";
  readonly rename: "block.rename";
  readonly remove: "block.delete";
  readonly adopt: "block.adopt";
};

export const BLOCK_ETAG_KIND: "document-block";

export interface BlockPerson {
  id: string;
  displayName: string;
}

/** A block as listed (no definition). `etag` only for a live block a writer sees. */
export interface BlockSummary {
  id: string;
  /** The body reference: `blk/<id>`. */
  ref: string;
  kind: BlockKind;
  title: string;
  deleted: boolean;
  createdAt: string;
  createdBy: BlockPerson;
  /** The block revision shown: the head for a writer, the pinned one otherwise. */
  revision: {
    id: string;
    number: number;
    contentHash: string;
    createdAt: string;
    createdBy: BlockPerson;
  };
  /** Whether the listing's document revision pins the block. */
  pinnedInHead: boolean;
  etag?: string;
}

/** One block with its YAML definition and the inline directive it stands for. */
export interface BlockDetail extends BlockSummary {
  definition: string;
  markdown: string | null;
}

export interface BlockLimits {
  maxBlocks: number;
  titleCharacters: number;
  definitionBytes: Record<BlockKind, number>;
}

export interface BlockListing {
  documentId: string;
  /** The document revision the listing was decided on. */
  revisionId: string;
  canWrite: boolean;
  limits: BlockLimits;
  blocks: BlockSummary[];
}

type Actor = Record<string, unknown>;

export interface BlockServices {
  readonly limits: BlockLimits;
  list(input: {
    actor: Actor;
    documentId: string;
  }): Promise<{ value: BlockListing }>;
  get(input: {
    actor: Actor;
    documentId: string;
    blockId: string;
    revisionId?: string;
  }): Promise<{ value: BlockDetail & { revisionId: string }; etag?: string }>;
  create(input: {
    actor: Actor;
    documentId: string;
    input: { kind: string; title: string; definition: string };
    requestId: string;
  }): Promise<{
    value: BlockDetail & { warnings: BlockProblem[] };
    etag: string;
  }>;
  update(input: {
    actor: Actor;
    documentId: string;
    blockId: string;
    input: { definition: string };
    ifMatch: string;
    requestId: string;
  }): Promise<{
    value: BlockDetail & { warnings: BlockProblem[] };
    etag: string;
  }>;
  rename(input: {
    actor: Actor;
    documentId: string;
    blockId: string;
    input: { title: string };
    ifMatch: string;
    requestId: string;
  }): Promise<{ value: BlockSummary; etag: string }>;
  remove(input: {
    actor: Actor;
    documentId: string;
    blockId: string;
    ifMatch: string;
    requestId: string;
  }): Promise<void>;
}

export function createBlockServices(
  config: Record<string, unknown> & { blockLimits?: { maxBlocks?: number } },
): BlockServices;
