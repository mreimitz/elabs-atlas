/**
 * DG-174 — cross-reference checks of an illustration file (docs/dialect-v2.md §14): one id space
 * for elements, layers, segments and arrows; arrow ends; a label's or leader's `for`; authored
 * icons and art; notes and story targets (an element, an arrow, or `<element>#<part>` naming one
 * of that element's layers or segments; DG-183: in a free drawing, a `data-part` id of the drawing;
 * DG-472: in a figure model, a part id of the model).
 * Structural checks are `normalize-illustration.ts`'s.
 * Pure and React-free.
 */
import { isArtReference } from "./art";
import {
  ILLUSTRATION_SHAPES,
  ILLUSTRATION_SOLID_FILLS,
  type IllustrationElementSpec,
  type IllustrationSpec,
} from "./illustration-types";
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import type { ArchDiagram } from "./types";

/** The separator of a story target that names a part inside an element (`stack#top`). */
export const ILLUSTRATION_PART_SEPARATOR = "#";

/**
 * What a story target names: the element (or arrow) it frames and, for `<element>#<part>`, the
 * inner part. Undefined when the target names nothing in the file.
 */
export function illustrationTarget(
  spec: IllustrationSpec,
  target: string,
):
  | { kind: "element"; element: string; part?: string }
  | { kind: "arrow"; arrow: string }
  | undefined {
  // DG-472: a figure model's parts are its part ids.
  if (spec.figure)
    return spec.figure.partIds.includes(target)
      ? { kind: "element", element: target }
      : undefined;
  // DG-183: a free drawing's parts are its `data-part` ids.
  if (spec.drawing)
    return spec.drawing.partIds.includes(target)
      ? { kind: "element", element: target }
      : undefined;
  const cut = target.indexOf(ILLUSTRATION_PART_SEPARATOR);
  if (cut === -1) {
    if (spec.elements.some((e) => e.id === target))
      return { kind: "element", element: target };
    if (spec.arrows.some((a) => a.id === target))
      return { kind: "arrow", arrow: target };
    return undefined;
  }
  const head = target.slice(0, cut);
  const part = target.slice(cut + 1);
  const element = spec.elements.find((e) => e.id === head);
  if (!element) return undefined;
  const inner = [...(element.layers ?? []), ...(element.segments ?? [])];
  return inner.some((p) => p.id === part)
    ? { kind: "element", element: head, part }
    : undefined;
}

export function validateIllustration(
  ast: ArchDiagram,
  spec: IllustrationSpec,
  iconNames: ReadonlySet<string>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  const duplicate = (path: string, id: string) =>
    out.push(
      issue(
        "duplicate-id",
        path,
        `The id "${id}" is used twice; ids must be unique.`,
      ),
    );

  // One id space. A derived id never clashes (it steps around every authored one).
  const byId = new Map<string, IllustrationElementSpec>();
  const seen = new Set<string>();
  for (const element of spec.elements) {
    if (seen.has(element.id))
      duplicate(joinPath(element.path, "id"), element.id);
    else byId.set(element.id, element);
    seen.add(element.id);
  }
  for (const element of spec.elements)
    for (const part of [
      ...(element.layers ?? []),
      ...(element.segments ?? []),
    ]) {
      if (seen.has(part.id)) duplicate(joinPath(part.path, "id"), part.id);
      seen.add(part.id);
    }
  for (const arrow of spec.arrows) {
    if (!arrow.idWritten) continue;
    if (seen.has(arrow.id)) duplicate(joinPath(arrow.path, "id"), arrow.id);
    seen.add(arrow.id);
  }

  // Arrows join two different shapes; a caption, badge, label or leader is not an end.
  const shapes = [...byId.values()]
    .filter((e) => ILLUSTRATION_SHAPES.has(e.type))
    .map((e) => e.id);
  for (const arrow of spec.arrows) {
    let ok = true;
    for (const end of ["from", "to"] as const) {
      const id = arrow[end];
      const path = joinPath(arrow.path, end);
      const found = byId.get(id);
      if (!found) {
        ok = false;
        const near = nearestName(id, shapes);
        out.push({
          ...issue(
            "unknown-endpoint",
            path,
            `No element has the id "${id}".${near ? ` Did you mean "${near}"?` : ""}`,
          ),
          ...(near ? { suggestion: near } : {}),
        });
      } else if (!ILLUSTRATION_SHAPES.has(found.type)) {
        ok = false;
        out.push(
          issue(
            "bad-arrow",
            path,
            `"${id}" is a ${found.type}; an arrow joins shapes (a tile, region, slab, stack, card, screen, cube, cylinder, disc-stack, hexagon or ring; in iso also a block, panel or cone).`,
          ),
        );
      }
    }
    if (ok && arrow.from === arrow.to)
      out.push(
        issue(
          "bad-arrow",
          arrow.path,
          `This arrow starts and ends at "${arrow.from}"; join two different elements.`,
        ),
      );
  }

  for (const element of spec.elements) {
    // A label or leader names the element it is about.
    if (element.for !== undefined && !byId.has(element.for)) {
      const near = nearestName(element.for, byId.keys());
      out.push({
        ...issue(
          "unknown-endpoint",
          joinPath(element.path, "for"),
          `No element has the id "${element.for}".${near ? ` Did you mean "${near}"?` : ""}`,
        ),
        ...(near ? { suggestion: near } : {}),
      });
    }
    // Authored icons (a catalog ref's icon is the catalog's own and is not checked here).
    if (
      element.icon !== undefined &&
      !element.unwritten?.includes("icon") &&
      !iconNames.has(element.icon)
    ) {
      const suggestion = nearestName(element.icon, iconNames);
      out.push({
        ...issue(
          "unknown-icon",
          joinPath(element.path, "icon"),
          `No icon named "${element.icon}"; the ${element.type} is drawn without it.` +
            (suggestion ? ` Did you mean "${suggestion}"?` : ""),
        ),
        ...(suggestion ? { suggestion } : {}),
      });
    }
    // A ring segment's icon, checked as an element's is.
    for (const segment of element.segments ?? [])
      if (segment.icon !== undefined && !iconNames.has(segment.icon)) {
        const suggestion = nearestName(segment.icon, iconNames);
        out.push({
          ...issue(
            "unknown-icon",
            joinPath(segment.path, "icon"),
            `No icon named "${segment.icon}"; the segment is drawn without it.` +
              (suggestion ? ` Did you mean "${suggestion}"?` : ""),
          ),
          ...(suggestion ? { suggestion } : {}),
        });
      }
    // DG-182: an icon detail's name, checked as an element's icon is.
    for (const list of Object.values(element.details ?? {}))
      for (const detail of list ?? [])
        if (detail.icon !== undefined && !iconNames.has(detail.icon)) {
          const suggestion = nearestName(detail.icon, iconNames);
          out.push({
            ...issue(
              "unknown-icon",
              joinPath(detail.path, "icon"),
              `No icon named "${detail.icon}"; the detail is not drawn.` +
                (suggestion ? ` Did you mean "${suggestion}"?` : ""),
            ),
            ...(suggestion ? { suggestion } : {}),
          });
        }
    // A region is a frame: it takes only the two light fills.
    if (
      element.type === "region" &&
      element.fill !== undefined &&
      ILLUSTRATION_SOLID_FILLS.includes(element.fill)
    )
      out.push(
        issue(
          "bad-element",
          joinPath(element.path, "fill"),
          `A region's fill is paper or wash; "${element.fill}" is for a card or hexagon.`,
        ),
      );
    if (element.art !== undefined && !isArtReference(element.art))
      out.push(
        issue(
          "unknown-art",
          joinPath(element.path, "art"),
          `"${element.art}" is not a drawing reference; write design/<slug>, catalog/illustration-primitives/<slug> or ws/<id>. The tile is drawn with its icon.`,
        ),
      );
  }

  // DG-472: a figure model's notes, story targets and callouts name its parts.
  if (spec.figure) {
    if (!spec.figure.ok) return out; // the model is already refused
    const parts = new Set(spec.figure.partIds);
    const unknown = (
      path: string,
      id: string,
      code: "unknown-note-target" | "unknown-story-target",
    ) => {
      const near = nearestName(id, parts);
      out.push({
        ...issue(
          code,
          path,
          `The figure has no part "${id}"${near ? `; did you mean "${near}"?` : "."}`,
        ),
        ...(near ? { suggestion: near } : {}),
      });
    };
    ast.notes.forEach((note) => {
      if (!parts.has(note.at))
        unknown(joinPath(note.path, "at"), note.at, "unknown-note-target");
    });
    for (const step of ast.story?.steps ?? []) {
      step.targets.forEach((target, j) => {
        if (!parts.has(target))
          unknown(
            `${joinPath(step.path, "targets")}[${j}]`,
            target,
            "unknown-story-target",
          );
      });
      for (const callout of step.callouts)
        if (!parts.has(callout.at))
          unknown(
            joinPath(callout.path, "at"),
            callout.at,
            "unknown-story-target",
          );
    }
    return out;
  }

  // DG-183: a free drawing's notes, story targets and callouts name its parts.
  if (spec.drawing) {
    if (!spec.drawing.ok) return out; // its parts are unknown; the drawing is already refused
    const parts = new Set(spec.drawing.partIds);
    const unknown = (
      path: string,
      id: string,
      code: "unknown-note-target" | "unknown-story-target",
    ) => {
      const near = nearestName(id, parts);
      out.push({
        ...issue(
          code,
          path,
          `The drawing has no data-part="${id}"${near ? `; did you mean "${near}"?` : "."}`,
        ),
        ...(near ? { suggestion: near } : {}),
      });
    };
    ast.notes.forEach((note) => {
      if (!parts.has(note.at))
        unknown(joinPath(note.path, "at"), note.at, "unknown-note-target");
    });
    for (const step of ast.story?.steps ?? []) {
      step.targets.forEach((target, j) => {
        if (!parts.has(target))
          unknown(
            `${joinPath(step.path, "targets")}[${j}]`,
            target,
            "unknown-story-target",
          );
      });
      for (const callout of step.callouts)
        if (!parts.has(callout.at))
          unknown(
            joinPath(callout.path, "at"),
            callout.at,
            "unknown-story-target",
          );
    }
    return out;
  }

  // Notes name elements; story steps name elements, arrows or `<element>#<part>`.
  ast.notes.forEach((note) => {
    if (!byId.has(note.at))
      out.push(
        issue(
          "unknown-note-target",
          joinPath(note.path, "at"),
          `No element has the id "${note.at}".`,
        ),
      );
  });
  for (const step of ast.story?.steps ?? []) {
    step.targets.forEach((target, j) => {
      if (illustrationTarget(spec, target)) return;
      const cut = target.indexOf(ILLUSTRATION_PART_SEPARATOR);
      const head = cut === -1 ? target : target.slice(0, cut);
      out.push(
        issue(
          "unknown-story-target",
          `${joinPath(step.path, "targets")}[${j}]`,
          cut !== -1 && byId.has(head)
            ? `"${head}" has no layer or segment "${target.slice(cut + 1)}"; an illustration story targets an element, an arrow, or <element>#<layer or segment>.`
            : `No element or arrow has the id "${target}"; an illustration story targets an element, an arrow, or <element>#<layer or segment>.`,
        ),
      );
    });
    for (const callout of step.callouts)
      if (!byId.has(callout.at))
        out.push(
          issue(
            "unknown-story-target",
            joinPath(callout.path, "at"),
            `No element has the id "${callout.at}".`,
          ),
        );
  }
  return out;
}
