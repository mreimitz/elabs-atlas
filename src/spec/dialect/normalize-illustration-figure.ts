/**
 * DG-472 — a figure model (docs/dialect-v2.md §16): the root `figure`, an `atlas-figure/1` body
 * (solids, mounting, one hero or hero family and its states), and `parts`, a title and
 * documentation per model part id. The body is checked by the figure model's own validator and
 * by the geometry rules of its still (a part seated on the face it mounts on, a state that does
 * not push a part into its parent, the crease share); every finding is a `bad-figure` error on
 * the field it names (`figure.parts[2].mounts.on`). The body is kept as written: the still is
 * derived by the compile, never stored. Never throws. React-free.
 */
import { figureContext } from "../../illustration/figure/derive.mjs";
import { ILLUSTRATION_PART_DEF } from "./illustration-definitions";
import type {
  IllustrationFigureSpec,
  IllustrationPartDoc,
} from "./illustration-types";
import { issue, type ArchIssue } from "./issues";
import { isRecord, type KindContext, type Rec } from "./kind-shared";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";

/** The root keys a figure model replaces: the three other bodies. */
export const FIGURE_EXCLUDES = ["elements", "arrows", "scene", "svg"] as const;

/** Whether the file writes a `figure` body. */
export const figureWritten = (raw: Rec): boolean =>
  raw.figure !== undefined && raw.figure !== null;

/** A figure finding (`{ path, message }`, the message beginning with the path) as an issue. */
export function figureIssue(finding: {
  path: string;
  message: string;
}): ArchIssue {
  return issue("bad-figure", finding.path, finding.message);
}

/** The model's part ids in model order: every part whose id is a string, once. */
function modelPartIds(model: Rec): string[] {
  const parts = Array.isArray(model.parts) ? (model.parts as unknown[]) : [];
  const ids = new Set<string>();
  for (const p of parts)
    if (isRecord(p) && typeof p.id === "string") ids.add(p.id);
  return [...ids];
}

/**
 * The root's figure model, or undefined when the file writes no `figure` (or one that is not a
 * mapping, which the root definition reports). Issues: a second body beside it; every finding of
 * the model and of its still's geometry; a `parts` entry that is not `{ title, documentation }`
 * or names no part of the model.
 */
export function normalizeIllustrationFigure(
  raw: Rec,
  ctx: KindContext,
): IllustrationFigureSpec | undefined {
  const { check, issues } = ctx;
  if (!figureWritten(raw) || !isRecord(raw.figure)) return undefined;
  const model = raw.figure;
  for (const key of FIGURE_EXCLUDES)
    if (raw[key] !== undefined && raw[key] !== null)
      issues.push(
        issue(
          "bad-figure",
          key,
          `A figure model (figure) is the whole figure; remove ${key}, or remove figure.`,
        ),
      );

  let findings: readonly { path: string; message: string }[];
  try {
    const prepared = figureContext(model);
    findings = prepared.ok ? [] : prepared.findings;
  } catch (error) {
    // The model's checks never throw; a fault past them is still a refusal, not a crash.
    findings = [
      {
        path: "figure",
        message: `figure: the still cannot be derived: ${error instanceof Error ? error.message : String(error)}`,
      },
    ];
  }
  for (const finding of findings) issues.push(figureIssue(finding));
  const ok = findings.length === 0;
  const partIds = modelPartIds(model);

  const parts: Record<string, IllustrationPartDoc> = {};
  if (raw.parts !== undefined && raw.parts !== null && isRecord(raw.parts)) {
    const known = new Set(partIds);
    for (const [id, entry] of Object.entries(raw.parts)) {
      const path = joinPath("parts", id);
      if (!known.has(id)) {
        const near = nearestName(id, known);
        issues.push({
          ...issue(
            "unknown-part",
            path,
            `The figure has no part "${id}"${near ? `; did you mean "${near}"?` : partIds.length ? `; its parts are ${partIds.join(", ")}.` : "; name a part with id under figure.parts."}`,
          ),
          ...(near ? { suggestion: near } : {}),
        });
        continue;
      }
      if (!isRecord(entry)) {
        issues.push(
          issue(
            "bad-figure",
            path,
            `A part's entry is { title, documentation }; write "${id}": { title: …, documentation: … }.`,
          ),
        );
        continue;
      }
      const bad = check(ILLUSTRATION_PART_DEF, entry, path);
      const doc: IllustrationPartDoc = {};
      if (typeof entry.title === "string" && !bad.has("title"))
        doc.title = entry.title;
      if (typeof entry.documentation === "string" && !bad.has("documentation"))
        doc.documentation = entry.documentation;
      parts[id] = doc;
    }
  }
  return { model, ok, partIds, parts };
}
