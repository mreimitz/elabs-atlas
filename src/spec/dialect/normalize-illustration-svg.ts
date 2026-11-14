/**
 * DG-183 — a free-drawn illustration (docs/dialect-v2.md §14.9): the root `svg`, one drawing
 * checked by the same SVG rules as an uploaded picture in their figure mode
 * (`server/managed/svg-contract.mjs`: animation over shapes, colours and transforms and one
 * restricted stylesheet admitted; script, links, images and external references refused), and
 * `parts`, a title and documentation per `data-part` id. A refused drawing is a `bad-svg` error
 * at the line of the drawing where the check stopped, so a hosted save and an MCP write refuse it.
 * React-free.
 */
import { checkSvgText } from "../../../server/managed/svg-contract.mjs";
import { ILLUSTRATION_PART_DEF } from "./illustration-definitions";
import {
  ILLUSTRATION_MAX,
  type IllustrationDrawingSpec,
  type IllustrationPartDoc,
} from "./illustration-types";
import { issue } from "./issues";
import { isRecord, type KindContext, type Rec } from "./kind-shared";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";

/** The root keys a free drawing replaces. */
export const DRAWING_EXCLUDES = ["elements", "arrows", "scene"] as const;

/** A number attribute of the drawing's root start tag (`width="320"`, `width="320px"`). */
function rootNumber(tag: string, name: string): number | undefined {
  const match = new RegExp(
    `\\s${name}\\s*=\\s*(["'])\\s*([^"']*?)\\s*\\1`,
  ).exec(tag);
  if (!match) return undefined;
  const value = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(match[2] ?? "");
  const n = value ? Number(value[1]) : NaN;
  return n > 0 ? n : undefined;
}

/** The drawing's size: its width and height, else its viewBox; capped at the figure maximum. */
export function drawingSize(
  svg: string,
): { width: number; height: number } | undefined {
  const tag = /<svg\b[^>]*>/.exec(svg)?.[0] ?? "";
  const box = /\sviewBox\s*=\s*(["'])([^"']*)\1/
    .exec(tag)?.[2]
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const boxed =
    box?.length === 4 &&
    box.every(Number.isFinite) &&
    box[2]! > 0 &&
    box[3]! > 0
      ? { width: box[2]!, height: box[3]! }
      : undefined;
  const w = rootNumber(tag, "width");
  const h = rootNumber(tag, "height");
  let size =
    w && h
      ? { width: w, height: h }
      : boxed && w
        ? { width: w, height: (w * boxed.height) / boxed.width }
        : boxed && h
          ? { width: (h * boxed.width) / boxed.height, height: h }
          : boxed;
  if (!size) return undefined;
  const scale = Math.min(
    1,
    ILLUSTRATION_MAX / Math.max(size.width, size.height),
  );
  size = { width: size.width * scale, height: size.height * scale };
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

/** The 1-based line and column of `offset` in `text`. */
function lineOf(text: string, offset: number): { line: number; col: number } {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, col: offset - before.lastIndexOf("\n") };
}

/**
 * The root's free drawing, or undefined when the file writes no `svg`. Issues: the drawing
 * refused or without a size; `svg` beside elements, arrows or a scene; `parts` without `svg`, an
 * entry that is not `{ title, documentation }`, or one naming no `data-part` of the drawing.
 */
export function normalizeIllustrationDrawing(
  raw: Rec,
  ctx: KindContext,
): IllustrationDrawingSpec | undefined {
  const { check, issues } = ctx;
  const written = raw.svg !== undefined && raw.svg !== null;
  if (!written) {
    if (raw.parts !== undefined && raw.parts !== null)
      issues.push(
        issue(
          "bad-svg",
          "parts",
          "parts documents the parts of a free drawing; write the drawing as svg: |, or remove parts.",
        ),
      );
    return undefined;
  }
  if (typeof raw.svg !== "string") return undefined; // the root definition's wrong-type
  const svg = raw.svg;
  for (const key of DRAWING_EXCLUDES)
    if (raw[key] !== undefined && raw[key] !== null)
      issues.push(
        issue(
          "bad-svg",
          key,
          `A free drawing (svg) is the whole figure; remove ${key}, or remove svg and place elements.`,
        ),
      );

  const checked = checkSvgText(svg, { figure: true });
  if (!checked.ok) {
    const at = lineOf(svg, checked.offset);
    issues.push({
      ...issue(
        "bad-svg",
        "svg",
        `${checked.message} (line ${at.line}, column ${at.col} of the drawing)`,
      ),
      valueOffset: checked.offset,
    });
  }
  const size = drawingSize(svg);
  if (checked.ok && !size)
    issues.push(
      issue(
        "bad-svg",
        "svg",
        'The drawing needs a size: write viewBox="0 0 <width> <height>" (or width and height) on its <svg>.',
      ),
    );
  const partIds = checked.ok ? checked.parts : [];

  const parts: Record<string, IllustrationPartDoc> = {};
  if (raw.parts !== undefined && raw.parts !== null && isRecord(raw.parts)) {
    const known = new Set(partIds);
    for (const [id, entry] of Object.entries(raw.parts)) {
      const path = joinPath("parts", id);
      if (checked.ok && !known.has(id)) {
        const near = nearestName(id, known);
        issues.push({
          ...issue(
            "unknown-part",
            path,
            `The drawing has no data-part="${id}"${near ? `; did you mean "${near}"?` : partIds.length ? `; its parts are ${partIds.join(", ")}.` : "; name a part with data-part on one of its elements."}`,
          ),
          ...(near ? { suggestion: near } : {}),
        });
        continue;
      }
      if (!isRecord(entry)) {
        issues.push(
          issue(
            "bad-svg",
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
  return {
    svg,
    ok: checked.ok && size !== undefined,
    partIds,
    parts,
    width: size?.width ?? 0,
    height: size?.height ?? 0,
  };
}
