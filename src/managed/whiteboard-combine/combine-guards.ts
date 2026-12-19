/**
 * DG-567: the response shapes of the whiteboard combine routes (`schema/managed-api.v1.json`,
 * `WhiteboardCombinePreview`, `WhiteboardCombination`), read as exactly as the rest of
 * `guards.ts`: a body that deviates is refused as a whole.
 */
import {
  array,
  fail,
  nullable,
  oneOf,
  parseProposal,
  shape,
  string,
  uuid,
  type Proposal,
} from "../guards";

export const COMBINE_ITEMS = [
  "object",
  "area",
  "guide",
  "step",
  "layout",
  "board",
] as const;
export type CombineItem = (typeof COMBINE_ITEMS)[number];

export const COMBINE_CONFLICT_KINDS = [
  "both-changed",
  "deleted-in-published",
  "deleted-in-yours",
] as const;
export type CombineConflictKind = (typeof COMBINE_CONFLICT_KINDS)[number];

export const COMBINE_SIDES = ["yours", "published"] as const;
export type CombineSide = (typeof COMBINE_SIDES)[number];

export const COMBINE_NOTE_CODES = [
  "membership-published",
  "group-dissolved",
  "unbound",
  "left-out",
  "step-kept",
] as const;
export type CombineNoteCode = (typeof COMBINE_NOTE_CODES)[number];

/** One item both sides changed, or one side deleted while the other changed. */
export interface CombineConflict {
  /** The item's ID, or `board.title` / `board.style` / `board.overview`. */
  id: string;
  item: CombineItem;
  type: string | null;
  kind: CombineConflictKind;
  /** The properties both changed differently; empty for a deletion. */
  properties: string[];
  choice: CombineSide | null;
}

/** What the copy rules did on their own. */
export interface CombineNote {
  code: CombineNoteCode;
  id: string;
  container?: string;
  end?: "from" | "to";
}

export interface CombineRename {
  from: string;
  to: string;
}

export interface WhiteboardCombinePreview {
  proposalId: string;
  outcome: "clean" | "conflicts" | "invalid";
  conflicts: CombineConflict[];
  notes: CombineNote[];
  renamed: CombineRename[];
  detail?: string;
  headRevisionId: string;
  basePublicationId: string;
  currentPublicationId: string;
  /** The copy head's YAML. */
  yours: string;
  /** The YAML of the publication the copy started from. */
  earlier: string;
  /** The YAML Public holds now. */
  published: string;
}

export interface WhiteboardCombination {
  proposalId: string;
  outcome: "combined" | "conflicts" | "invalid";
  /** The new proposal (outcome combined). */
  proposal?: Proposal;
  /** The proposal it replaces (outcome combined). */
  previousProposalId?: string;
  conflicts: CombineConflict[];
  notes: CombineNote[];
  renamed: CombineRename[];
  detail?: string;
}

const LIST_MAX = 2000;
const ID_MAX = 256;
const YAML_MAX = 2_000_000;

const itemId = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: ID_MAX });

function parseConflict(value: unknown, where: string): CombineConflict {
  const v = shape(value, where, [
    "id",
    "item",
    "type",
    "kind",
    "properties",
    "choice",
  ]);
  return {
    id: itemId(v.id, `${where}.id`),
    item: oneOf(v.item, `${where}.item`, COMBINE_ITEMS),
    type: nullable(v.type, `${where}.type`, (x, w) =>
      string(x, w, { min: 1, max: 64 }),
    ),
    kind: oneOf(v.kind, `${where}.kind`, COMBINE_CONFLICT_KINDS),
    properties: array(v.properties, `${where}.properties`, 64, (x, w) =>
      string(x, w, { min: 1, max: 128 }),
    ),
    choice: nullable(v.choice, `${where}.choice`, (x, w) =>
      oneOf(x, w, COMBINE_SIDES),
    ),
  };
}

function parseNote(value: unknown, where: string): CombineNote {
  const v = shape(value, where, ["code", "id"], ["container", "end"]);
  return {
    code: oneOf(v.code, `${where}.code`, COMBINE_NOTE_CODES),
    id: itemId(v.id, `${where}.id`),
    ...(v.container !== undefined
      ? { container: itemId(v.container, `${where}.container`) }
      : {}),
    ...(v.end !== undefined
      ? { end: oneOf(v.end, `${where}.end`, ["from", "to"] as const) }
      : {}),
  };
}

function parseRename(value: unknown, where: string): CombineRename {
  const v = shape(value, where, ["from", "to"]);
  return {
    from: itemId(v.from, `${where}.from`),
    to: itemId(v.to, `${where}.to`),
  };
}

function findings(v: Record<string, unknown>, where: string) {
  return {
    conflicts: array(
      v.conflicts,
      `${where}.conflicts`,
      LIST_MAX,
      parseConflict,
    ),
    notes: array(v.notes, `${where}.notes`, LIST_MAX, parseNote),
    renamed: array(v.renamed, `${where}.renamed`, LIST_MAX, parseRename),
    ...(v.detail !== undefined
      ? { detail: string(v.detail, `${where}.detail`, { min: 1, max: 4000 }) }
      : {}),
  };
}

export function parseWhiteboardCombinePreview(
  value: unknown,
): WhiteboardCombinePreview {
  const where = "WhiteboardCombinePreview";
  const v = shape(
    value,
    where,
    [
      "proposalId",
      "outcome",
      "conflicts",
      "notes",
      "renamed",
      "headRevisionId",
      "basePublicationId",
      "currentPublicationId",
      "yours",
      "earlier",
      "published",
    ],
    ["detail"],
  );
  const out: WhiteboardCombinePreview = {
    proposalId: uuid(v.proposalId, `${where}.proposalId`),
    outcome: oneOf(v.outcome, `${where}.outcome`, [
      "clean",
      "conflicts",
      "invalid",
    ] as const),
    ...findings(v, where),
    headRevisionId: uuid(v.headRevisionId, `${where}.headRevisionId`),
    basePublicationId: uuid(v.basePublicationId, `${where}.basePublicationId`),
    currentPublicationId: uuid(
      v.currentPublicationId,
      `${where}.currentPublicationId`,
    ),
    yours: string(v.yours, `${where}.yours`, { max: YAML_MAX }),
    earlier: string(v.earlier, `${where}.earlier`, { max: YAML_MAX }),
    published: string(v.published, `${where}.published`, { max: YAML_MAX }),
  };
  // The outcome follows from the findings: conflicts without one, a detail only when invalid.
  if ((out.outcome === "invalid") !== (out.detail !== undefined))
    fail(`${where}.detail`);
  if (out.outcome === "clean" && out.conflicts.length > 0)
    fail(`${where}.conflicts`);
  return out;
}

export function parseWhiteboardCombination(
  value: unknown,
): WhiteboardCombination {
  const where = "WhiteboardCombination";
  const v = shape(
    value,
    where,
    ["proposalId", "outcome", "conflicts", "notes", "renamed"],
    ["proposal", "previousProposalId", "detail"],
  );
  const out: WhiteboardCombination = {
    proposalId: uuid(v.proposalId, `${where}.proposalId`),
    outcome: oneOf(v.outcome, `${where}.outcome`, [
      "combined",
      "conflicts",
      "invalid",
    ] as const),
    ...findings(v, where),
    ...(v.proposal !== undefined
      ? { proposal: parseProposal(v.proposal, `${where}.proposal`) }
      : {}),
    ...(v.previousProposalId !== undefined
      ? {
          previousProposalId: uuid(
            v.previousProposalId,
            `${where}.previousProposalId`,
          ),
        }
      : {}),
  };
  // A combination names its new proposal and the one it replaces; findings never do.
  const combined = out.outcome === "combined";
  if (combined !== (out.proposal !== undefined)) fail(`${where}.proposal`);
  if (combined !== (out.previousProposalId !== undefined))
    fail(`${where}.previousProposalId`);
  if ((out.outcome === "invalid") !== (out.detail !== undefined))
    fail(`${where}.detail`);
  return out;
}
