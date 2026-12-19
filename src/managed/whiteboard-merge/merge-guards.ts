/**
 * DG-543: the response shapes of the whiteboard merge routes (`schema/managed-api.v1.json`,
 * `WhiteboardMergePreview`, `WhiteboardMerge`, `WhiteboardMergeList`, `WhiteboardMergedInto`),
 * read as exactly as the rest of `guards.ts`: a body that deviates is refused as a whole.
 */
import {
  array,
  boolean,
  dateTime,
  fail,
  integer,
  nullable,
  oneOf,
  shape,
  string,
  uuid,
} from "../guards";

export const MERGE_BLOCKER_TYPES = [
  "approval-pending",
  "cannot-edit",
  "unreadable",
  "unsupported",
  "unchanged",
  "late-reference",
  "permission-changed",
  "source-approval-pending",
] as const;
export type MergeBlockerType = (typeof MERGE_BLOCKER_TYPES)[number];

export const MERGE_STAGES = [
  "transfer",
  "references",
  "check",
  "retire",
] as const;
export type MergeStage = (typeof MERGE_STAGES)[number];

export const MERGE_STATUSES = [
  "running",
  "waiting",
  "done",
  "abandoned",
] as const;
export type MergeStatus = (typeof MERGE_STATUSES)[number];

/** One board of a merge. */
export interface MergeBoard {
  id: string;
  title: string;
}

/** A document a merge changes (`outcome: "updated"`) or keeps. */
export interface MergeDocument {
  documentId: string;
  kind: string;
  title: string;
  outcome?: "updated";
}

/** What stops the source from retiring; `unreadable` carries a count only. */
export interface MergeBlocker {
  type: MergeBlockerType;
  documentId?: string;
  kind?: string;
  title?: string;
  count?: number;
}

export interface MergePreview {
  source: MergeBoard;
  target: MergeBoard;
  placeable: boolean;
  refusal?: string;
  comments: number;
  updates: MergeDocument[];
  stays: MergeDocument[];
  blockers: MergeBlocker[];
  retireable: boolean;
  activeMergeId: string | null;
}

export interface WhiteboardMerge {
  id: string;
  status: MergeStatus;
  sourceDocumentId: string;
  targetDocumentId: string;
  frameId: string | null;
  stages: { stage: MergeStage; state: "done" | "waiting" }[];
  blockers: MergeBlocker[];
  updated: MergeDocument[];
  mine: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Where a retired board went, with the asked scope moved onto it (scope grammar, as JSON). */
export interface MergedInto {
  documentId: string;
  scope?: Record<string, unknown>;
}

const TITLE_MAX = 1024;

function parseBoard(value: unknown, where: string): MergeBoard {
  const v = shape(value, where, ["id", "title"]);
  return {
    id: uuid(v.id, `${where}.id`),
    title: string(v.title, `${where}.title`, { max: TITLE_MAX }),
  };
}

function parseMergeDocument(value: unknown, where: string): MergeDocument {
  const v = shape(value, where, ["documentId", "kind", "title"], ["outcome"]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    kind: string(v.kind, `${where}.kind`, { min: 1, max: 64 }),
    title: string(v.title, `${where}.title`, { max: TITLE_MAX }),
    ...(v.outcome !== undefined
      ? { outcome: oneOf(v.outcome, `${where}.outcome`, ["updated"] as const) }
      : {}),
  };
}

function parseBlocker(value: unknown, where: string): MergeBlocker {
  const v = shape(
    value,
    where,
    ["type"],
    ["documentId", "kind", "title", "count"],
  );
  return {
    type: oneOf(v.type, `${where}.type`, MERGE_BLOCKER_TYPES),
    ...(v.documentId !== undefined
      ? { documentId: uuid(v.documentId, `${where}.documentId`) }
      : {}),
    ...(v.kind !== undefined
      ? { kind: string(v.kind, `${where}.kind`, { min: 1, max: 64 }) }
      : {}),
    ...(v.title !== undefined
      ? { title: string(v.title, `${where}.title`, { max: TITLE_MAX }) }
      : {}),
    ...(v.count !== undefined
      ? {
          count: integer(v.count, `${where}.count`, 1, Number.MAX_SAFE_INTEGER),
        }
      : {}),
  };
}

export function parseMergePreview(value: unknown): MergePreview {
  const where = "WhiteboardMergePreview";
  const v = shape(
    value,
    where,
    [
      "source",
      "target",
      "placeable",
      "comments",
      "updates",
      "stays",
      "blockers",
      "retireable",
      "activeMergeId",
    ],
    ["refusal"],
  );
  return {
    source: parseBoard(v.source, `${where}.source`),
    target: parseBoard(v.target, `${where}.target`),
    placeable: boolean(v.placeable, `${where}.placeable`),
    ...(v.refusal !== undefined
      ? { refusal: string(v.refusal, `${where}.refusal`, { min: 1 }) }
      : {}),
    comments: integer(
      v.comments,
      `${where}.comments`,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    updates: array(v.updates, `${where}.updates`, 500, parseMergeDocument),
    stays: array(v.stays, `${where}.stays`, 500, parseMergeDocument),
    blockers: array(v.blockers, `${where}.blockers`, 504, parseBlocker),
    retireable: boolean(v.retireable, `${where}.retireable`),
    activeMergeId: nullable(v.activeMergeId, `${where}.activeMergeId`, uuid),
  };
}

function parseStage(value: unknown, where: string) {
  const v = shape(value, where, ["stage", "state"]);
  return {
    stage: oneOf(v.stage, `${where}.stage`, MERGE_STAGES),
    state: oneOf(v.state, `${where}.state`, ["done", "waiting"] as const),
  };
}

export function parseWhiteboardMerge(
  value: unknown,
  where = "WhiteboardMerge",
): WhiteboardMerge {
  const v = shape(value, where, [
    "id",
    "status",
    "sourceDocumentId",
    "targetDocumentId",
    "frameId",
    "stages",
    "blockers",
    "updated",
    "mine",
    "createdAt",
    "updatedAt",
  ]);
  return {
    id: uuid(v.id, `${where}.id`),
    status: oneOf(v.status, `${where}.status`, MERGE_STATUSES),
    sourceDocumentId: uuid(v.sourceDocumentId, `${where}.sourceDocumentId`),
    targetDocumentId: uuid(v.targetDocumentId, `${where}.targetDocumentId`),
    frameId: nullable(v.frameId, `${where}.frameId`, (item, at) =>
      string(item, at, { min: 1 }),
    ),
    stages: array(v.stages, `${where}.stages`, 4, parseStage),
    blockers: array(v.blockers, `${where}.blockers`, 504, parseBlocker),
    updated: array(v.updated, `${where}.updated`, 500, parseMergeDocument),
    mine: boolean(v.mine, `${where}.mine`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
    updatedAt: dateTime(v.updatedAt, `${where}.updatedAt`),
  };
}

export function parseWhiteboardMergeList(value: unknown): WhiteboardMerge[] {
  const v = shape(value, "WhiteboardMergeList", ["items"]);
  return array(v.items, "WhiteboardMergeList.items", 100, parseWhiteboardMerge);
}

const SCOPE_KEYS = ["type", "id", "name", "rect", "ids"];

export function parseMergedInto(value: unknown): MergedInto {
  const v = shape(value, "WhiteboardMergedInto", ["documentId"], ["scope"]);
  let scope: Record<string, unknown> | undefined;
  if (v.scope !== undefined) {
    const s = v.scope;
    if (s === null || typeof s !== "object" || Array.isArray(s))
      fail("WhiteboardMergedInto.scope");
    const keys = Object.keys(s);
    if (keys.length > 3 || keys.some((key) => !SCOPE_KEYS.includes(key)))
      fail("WhiteboardMergedInto.scope");
    scope = s as Record<string, unknown>;
  }
  return {
    documentId: uuid(v.documentId, "WhiteboardMergedInto.documentId"),
    ...(scope ? { scope } : {}),
  };
}
