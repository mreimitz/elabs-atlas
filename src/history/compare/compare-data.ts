/**
 * DG-214: the history compare response (`GET /documents/{id}/history/compare`, DG-212) as the
 * compare review reads it, with its check. The same closed shape as the contract's
 * `HistoryCompare`; anything else is an unexpected response.
 */
import { ManagedResponseError } from "../../managed/guards";

export type ChangeKind = "added" | "changed" | "removed";
export const CHANGE_KINDS: readonly ChangeKind[] = [
  "added",
  "changed",
  "removed",
];

export interface StructuredField {
  name: string;
  before: string | null;
  after: string | null;
}

export interface StructuredChange {
  /** `node`, `zone`, `flow`, `edge`, `element`, `setting`, or a Markdown block type. */
  kind: string;
  change: ChangeKind;
  id: string | null;
  name: string;
  label: string;
  heading?: string | null;
  fields: StructuredField[];
}

export interface CompareHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  section: string | null;
  /** Each line prefixed " ", "-" or "+". */
  lines: string[];
}

export interface CompareMark {
  elementId: string;
  change: ChangeKind;
  side: "before" | "after";
}

export interface ResolvedThread {
  id: string;
  revisionId: string;
  anchorLabel: string | null;
  resolvedBy: string;
  resolvedAt: string;
}

export interface HistoryCompare {
  fromRevisionId: string;
  toRevisionId: string;
  semanticStatus: "available" | "unavailable";
  summary: {
    added: number;
    changed: number;
    removed: number;
    linesAdded: number;
    linesRemoved: number;
    resolvedThreads: number;
  };
  structured: StructuredChange[];
  structuredTruncated: boolean;
  hunks: CompareHunk[];
  hunksTruncated: boolean;
  visual: { before: string; after: string; marks: CompareMark[] };
  resolvedThreads: ResolvedThread[];
}

type Obj = Record<string, unknown>;

function fail(where: string): never {
  throw new ManagedResponseError(where);
}

function record(value: unknown, where: string, keys: readonly string[]): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(where);
  const v = value as Obj;
  for (const key of Object.keys(v))
    if (!keys.includes(key)) fail(`${where}.${key}`);
  return v;
}

function text(value: unknown, where: string, nullable = false) {
  if (nullable && value === null) return null;
  if (typeof value !== "string") fail(where);
  return value;
}

function count(value: unknown, where: string): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  )
    fail(where);
  return value;
}

function list<T>(
  value: unknown,
  where: string,
  max: number,
  read: (item: unknown, where: string) => T,
): T[] {
  if (!Array.isArray(value) || value.length > max) fail(where);
  return value.map((item, index) => read(item, `${where}[${index}]`));
}

function change(value: unknown, where: string): ChangeKind {
  if (value !== "added" && value !== "changed" && value !== "removed")
    fail(where);
  return value;
}

export function parseHistoryCompare(
  value: unknown,
  where = "HistoryCompare",
): HistoryCompare {
  const v = record(value, where, [
    "fromRevisionId",
    "toRevisionId",
    "semanticStatus",
    "summary",
    "structured",
    "structuredTruncated",
    "hunks",
    "hunksTruncated",
    "visual",
    "resolvedThreads",
  ]);
  const status = v.semanticStatus;
  if (status !== "available" && status !== "unavailable")
    fail(`${where}.semanticStatus`);
  const s = record(v.summary, `${where}.summary`, [
    "added",
    "changed",
    "removed",
    "linesAdded",
    "linesRemoved",
    "resolvedThreads",
  ]);
  const visual = record(v.visual, `${where}.visual`, [
    "before",
    "after",
    "marks",
  ]);
  if (
    typeof v.structuredTruncated !== "boolean" ||
    typeof v.hunksTruncated !== "boolean"
  )
    fail(`${where}.truncated`);
  return {
    fromRevisionId: text(v.fromRevisionId, `${where}.fromRevisionId`) as string,
    toRevisionId: text(v.toRevisionId, `${where}.toRevisionId`) as string,
    semanticStatus: status,
    summary: {
      added: count(s.added, `${where}.summary.added`),
      changed: count(s.changed, `${where}.summary.changed`),
      removed: count(s.removed, `${where}.summary.removed`),
      linesAdded: count(s.linesAdded, `${where}.summary.linesAdded`),
      linesRemoved: count(s.linesRemoved, `${where}.summary.linesRemoved`),
      resolvedThreads: count(
        s.resolvedThreads,
        `${where}.summary.resolvedThreads`,
      ),
    },
    structured: list(v.structured, `${where}.structured`, 1000, (item, w) => {
      const e = record(item, w, [
        "kind",
        "change",
        "id",
        "name",
        "label",
        "heading",
        "fields",
      ]);
      for (const key of ["kind", "change", "id", "name", "label", "fields"])
        if (!(key in e)) fail(`${w}.${key}`);
      // `heading` is sent for Markdown blocks only.
      const withHeading = "heading" in e;
      return {
        kind: text(e.kind, `${w}.kind`) as string,
        change: change(e.change, `${w}.change`),
        id: text(e.id, `${w}.id`, true),
        name: text(e.name, `${w}.name`) as string,
        label: text(e.label, `${w}.label`) as string,
        ...(withHeading
          ? { heading: text(e.heading, `${w}.heading`, true) }
          : {}),
        fields: list(e.fields, `${w}.fields`, 1000, (f, fw) => {
          const o = record(f, fw, ["name", "before", "after"]);
          return {
            name: text(o.name, `${fw}.name`) as string,
            before: text(o.before, `${fw}.before`, true),
            after: text(o.after, `${fw}.after`, true),
          };
        }),
      };
    }),
    structuredTruncated: v.structuredTruncated,
    hunks: list(v.hunks, `${where}.hunks`, 2000, (item, w) => {
      const h = record(item, w, [
        "oldStart",
        "oldLines",
        "newStart",
        "newLines",
        "section",
        "lines",
      ]);
      return {
        oldStart: count(h.oldStart, `${w}.oldStart`),
        oldLines: count(h.oldLines, `${w}.oldLines`),
        newStart: count(h.newStart, `${w}.newStart`),
        newLines: count(h.newLines, `${w}.newLines`),
        section: text(h.section, `${w}.section`, true),
        lines: list(h.lines, `${w}.lines`, 2000, (line, lw) =>
          text(line, lw),
        ) as string[],
      };
    }),
    hunksTruncated: v.hunksTruncated,
    visual: {
      before: text(visual.before, `${where}.visual.before`) as string,
      after: text(visual.after, `${where}.visual.after`) as string,
      marks: list(visual.marks, `${where}.visual.marks`, 1000, (item, w) => {
        const m = record(item, w, ["elementId", "change", "side"]);
        if (m.side !== "before" && m.side !== "after") fail(`${w}.side`);
        return {
          elementId: text(m.elementId, `${w}.elementId`) as string,
          change: change(m.change, `${w}.change`),
          side: m.side,
        };
      }),
    },
    resolvedThreads: list(
      v.resolvedThreads,
      `${where}.resolvedThreads`,
      200,
      (item, w) => {
        const t = record(item, w, [
          "id",
          "revisionId",
          "anchorLabel",
          "resolvedBy",
          "resolvedAt",
        ]);
        return {
          id: text(t.id, `${w}.id`) as string,
          revisionId: text(t.revisionId, `${w}.revisionId`) as string,
          anchorLabel: text(t.anchorLabel, `${w}.anchorLabel`, true),
          resolvedBy: text(t.resolvedBy, `${w}.resolvedBy`) as string,
          resolvedAt: text(t.resolvedAt, `${w}.resolvedAt`) as string,
        };
      },
    ),
  };
}
