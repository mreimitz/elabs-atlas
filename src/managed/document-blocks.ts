/**
 * DG-165: a Markdown document's Blocks as the browser sees them. React-free.
 *
 * Contract ("Document Blocks (DG-165)" in docs/managed-platform-contract.md, schema
 * `BlockListing`, `BlockSummary`, `BlockDetail`, `BlockSaved`): `GET .../blocks` answers a
 * listing without an ETag; the block routes answer a block with the block's own ETag (also in
 * the body as `etag` for a writer's live block). Parsers are strict like the other managed
 * parsers (`document-media.ts`): a missing, extra or wrongly typed member throws
 * `ManagedResponseError`, which the client reports as an unexpected response.
 *
 * The body text shows a block with `::block{ref="blk/<block id>"}`; `blockIdOfRef` reads that
 * reference. The client methods are in `client.ts` (`listDocumentBlocks` to `deleteBlock`).
 */
import {
  array,
  boolean,
  dateTime,
  etagValue,
  fail,
  integer,
  oneOf,
  parseSubjectDisplay,
  shape,
  string,
  uuid,
  type SubjectDisplay,
} from "./guards";
import { CANONICAL_UUID } from "./uuid";

/** The kinds of a block (`BlockKind`), as `server/managed/block-kinds.mjs` names them. */
export const BLOCK_KINDS = [
  "chart",
  "datatable",
  "comparison",
  "pricing",
  "diagram-view",
  "hero",
] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export function isBlockKind(value: unknown): value is BlockKind {
  return (
    typeof value === "string" &&
    (BLOCK_KINDS as readonly string[]).includes(value)
  );
}

/** One problem or warning of a block definition (`BlockProblem`): `path` the dotted key. */
export interface BlockProblem {
  path: string;
  message: string;
}

/** The block revision shown: the latest for a writer, the pinned one otherwise. */
export interface BlockRevision {
  id: string;
  number: number;
  contentHash: string;
  createdAt: string;
  createdBy: SubjectDisplay;
}

/** A block as listed, without its definition. `etag` only for a writer's live block. */
export interface BlockSummary {
  id: string;
  /** The body reference: `blk/<id>`. */
  ref: string;
  kind: BlockKind;
  title: string;
  deleted: boolean;
  createdAt: string;
  createdBy: SubjectDisplay;
  revision: BlockRevision;
  /** Whether the document revision the answer was decided on pins the block. */
  pinnedInHead: boolean;
  etag?: string;
}

/** One block with its YAML definition and the inline directive it stands for. */
export interface BlockDefinitionFields {
  /** The block's YAML definition. */
  definition: string;
  /** The inline directive a chart, data table or hero stands for; null for the other kinds. */
  markdown: string | null;
}

/** `BlockDetail`: a block read, with the document revision it was decided on. */
export interface BlockDetail extends BlockSummary, BlockDefinitionFields {
  revisionId: string;
}

/** `BlockSaved`: a created or updated block, with the grammar's warnings on its inline form. */
export interface BlockSaved extends BlockSummary, BlockDefinitionFields {
  etag: string;
  warnings: BlockProblem[];
}

export interface BlockLimits {
  maxBlocks: number;
  titleCharacters: number;
  definitionBytes: Record<BlockKind, number>;
}

export interface BlockListing {
  documentId: string;
  /** The document revision the listing was decided on: the head for a writer, else the publication's. */
  revisionId: string;
  /** A display hint: every write is decided again. */
  canWrite: boolean;
  limits: BlockLimits;
  blocks: BlockSummary[];
}

/** `CreateBlock`. */
export interface CreateBlockInput {
  kind: BlockKind;
  title: string;
  /** The block's YAML definition. */
  definition: string;
}

const MAX_BLOCKS = 500;
const DEFINITION_MAX = 1_048_576;
/** Each kind's largest definition the contract allows (`BlockLimits.definitionBytes`). */
const KIND_DEFINITION_MAX: Record<BlockKind, number> = {
  chart: 262_144,
  datatable: 1_048_576,
  comparison: 131_072,
  pricing: 65_536,
  "diagram-view": 16_384,
  hero: 16_384,
};
const CONTENT_HASH = /^sha256:[a-f0-9]{64}$/;
const BLOCK_REF = new RegExp(`^blk/(${CANONICAL_UUID.source.slice(1, -1)})$`);

/** The block id of a body reference that is exactly `blk/<lower-case uuid>`, else null. */
export function blockIdOfRef(ref: unknown): string | null {
  if (typeof ref !== "string") return null;
  return BLOCK_REF.exec(ref)?.[1] ?? null;
}

/** The body reference of a block id. */
export function blockRefOf(blockId: string): string {
  return `blk/${blockId}`;
}

/** The directive that shows a block in a document's text. */
export function blockDirective(blockId: string): string {
  return `::block{ref="${blockRefOf(blockId)}"}`;
}

function parseRevision(value: unknown, where: string): BlockRevision {
  const v = shape(value, where, [
    "id",
    "number",
    "contentHash",
    "createdAt",
    "createdBy",
  ]);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    number: integer(v.number, `${where}.number`, 1, Number.MAX_SAFE_INTEGER),
    contentHash: string(v.contentHash, `${where}.contentHash`, {
      min: 71,
      max: 71,
      pattern: CONTENT_HASH,
    }),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    createdBy: parseSubjectDisplay(v.createdBy, `${where}.createdBy`),
  };
}

function parseProblem(value: unknown, where: string): BlockProblem {
  const v = shape(value, where, ["path", "message"]);
  return {
    path: string(v.path, `${where}.path`, { max: 256 }),
    message: string(v.message, `${where}.message`, { min: 1, max: 2000 }),
  };
}

const SUMMARY_KEYS = [
  "id",
  "ref",
  "kind",
  "title",
  "deleted",
  "createdAt",
  "createdBy",
  "revision",
  "pinnedInHead",
] as const;

/** The summary members of `v` (already shape-checked by the caller). */
function summaryOf(v: Record<string, unknown>, where: string): BlockSummary {
  const id = uuid(v.id, `${where}.id`, 36);
  const ref = string(v.ref, `${where}.ref`, { min: 40, max: 40 });
  if (blockIdOfRef(ref) !== id) fail(`${where}.ref`);
  return {
    id,
    ref,
    kind: oneOf(v.kind, `${where}.kind`, BLOCK_KINDS),
    title: string(v.title, `${where}.title`, { min: 1, max: 200 }),
    deleted: boolean(v.deleted, `${where}.deleted`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    createdBy: parseSubjectDisplay(v.createdBy, `${where}.createdBy`),
    revision: parseRevision(v.revision, `${where}.revision`),
    pinnedInHead: boolean(v.pinnedInHead, `${where}.pinnedInHead`),
    ...("etag" in v ? { etag: etagValue(v.etag, `${where}.etag`) } : {}),
  };
}

function definitionOf(
  v: Record<string, unknown>,
  where: string,
): BlockDefinitionFields {
  return {
    definition: string(v.definition, `${where}.definition`, {
      min: 1,
      max: DEFINITION_MAX,
    }),
    markdown:
      v.markdown === null
        ? null
        : string(v.markdown, `${where}.markdown`, { max: DEFINITION_MAX }),
  };
}

export function parseBlockSummary(
  value: unknown,
  where = "BlockSummary",
): BlockSummary {
  return summaryOf(shape(value, where, SUMMARY_KEYS, ["etag"]), where);
}

export function parseBlockDetail(
  value: unknown,
  where = "BlockDetail",
): BlockDetail {
  const v = shape(
    value,
    where,
    [...SUMMARY_KEYS, "definition", "markdown", "revisionId"],
    ["etag"],
  );
  return {
    ...summaryOf(v, where),
    ...definitionOf(v, where),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
  };
}

export function parseBlockSaved(
  value: unknown,
  where = "BlockSaved",
): BlockSaved {
  const v = shape(value, where, [
    ...SUMMARY_KEYS,
    "etag",
    "definition",
    "markdown",
    "warnings",
  ]);
  return {
    ...summaryOf(v, where),
    etag: etagValue(v.etag, `${where}.etag`),
    ...definitionOf(v, where),
    warnings: array(v.warnings, `${where}.warnings`, 50, parseProblem),
  };
}

function parseLimits(value: unknown, where: string): BlockLimits {
  const v = shape(value, where, [
    "maxBlocks",
    "titleCharacters",
    "definitionBytes",
  ]);
  const bytes = shape(v.definitionBytes, `${where}.definitionBytes`, [
    ...BLOCK_KINDS,
  ]);
  const definitionBytes = {} as Record<BlockKind, number>;
  for (const kind of BLOCK_KINDS)
    definitionBytes[kind] = integer(
      bytes[kind],
      `${where}.definitionBytes.${kind}`,
      1,
      KIND_DEFINITION_MAX[kind],
    );
  return {
    maxBlocks: integer(v.maxBlocks, `${where}.maxBlocks`, 1, MAX_BLOCKS),
    titleCharacters: integer(
      v.titleCharacters,
      `${where}.titleCharacters`,
      1,
      200,
    ),
    definitionBytes,
  };
}

export function parseBlockListing(
  value: unknown,
  where = "BlockListing",
): BlockListing {
  const v = shape(value, where, [
    "documentId",
    "revisionId",
    "canWrite",
    "limits",
    "blocks",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
    canWrite: boolean(v.canWrite, `${where}.canWrite`),
    limits: parseLimits(v.limits, `${where}.limits`),
    blocks: array(v.blocks, `${where}.blocks`, MAX_BLOCKS, parseBlockSummary),
  };
}
