/**
 * DG-174 — the illustration vocabulary of a `diagram: "2"`, `kind: illustration` file →
 * `IllustrationSpec` (docs/dialect-v2.md §14). Structural checks: the projection, each element's
 * type and the keys that type reads, `at` and sizes on the flat 8 px grid, a stack's layers, a
 * ring's segments, the one `emphasis: subject`, the arrow sugar and id derivation.
 * DG-472: a figure model (`figure`) is `normalize-illustration-figure.ts`'s.
 * Cross-references (duplicate ids, arrow ends, `for`, icons, art, notes and story targets) are
 * `validate-illustration.ts`'s. Called by `normalizeArch` with its own `check`, so issues and
 * bad-key handling are the architecture vocabulary's. React-free.
 */
import {
  ILLUSTRATION_ARROW_DEF,
  ILLUSTRATION_ELEMENT_DEF,
  ILLUSTRATION_LAYER_DEF,
  ILLUSTRATION_SEGMENT_DEF,
} from "./illustration-definitions";
import {
  DEFAULT_PROJECTION,
  ILLUSTRATION_ARROW_HEAD,
  ILLUSTRATION_ARROW_RE,
  ILLUSTRATION_COMMON_KEYS,
  ILLUSTRATION_ELEMENT_KEYS,
  ILLUSTRATION_ELEMENT_TYPES,
  ILLUSTRATION_GRID,
  ILLUSTRATION_ISO_ONLY,
  ILLUSTRATION_PANEL_FACINGS,
  ILLUSTRATION_PART_ID_RE,
  ILLUSTRATION_PROJECTIONS,
  IMPLEMENTED_PROJECTIONS,
  type IllustrationAnchor,
  type IllustrationPanelFacing,
  type IllustrationSceneSpec,
  type IllustrationArrowSpec,
  type IllustrationElementSpec,
  type IllustrationElementType,
  type IllustrationEmphasis,
  type IllustrationFill,
  type IllustrationHead,
  type IllustrationLayerSpec,
  type IllustrationLine,
  type IllustrationProjection,
  type IllustrationRegionLine,
  type IllustrationTileFrame,
  type IllustrationRoute,
  type IllustrationSegmentSpec,
  type IllustrationSpec,
} from "./illustration-types";
import { refForm } from "./ids";
import {
  isoDetails,
  isoLengths,
  isoPipePath,
  isoPoint,
  isoRefuse,
  isoScene,
  isoSize,
} from "./normalize-illustration-iso";
import { normalizeIllustrationDrawing } from "./normalize-illustration-svg";
import {
  figureWritten,
  normalizeIllustrationFigure,
} from "./normalize-illustration-figure";
import { issue, type ArchIssue } from "./issues";
import {
  checkEdge,
  checkId,
  deriveEdgeIds,
  deriveIds,
  isRecord,
  pick,
  readRef,
  readSugarList,
  refTail,
  slugBase,
  uniqueId,
  written,
  type KindContext,
  type Rec,
} from "./kind-shared";
import { indexPath, joinPath } from "./source-map";

const ARROW_SUGAR_HINT =
  'write "a -> b", "a <- b" or "a <-> b" between element ids, with an optional label after a colon (a -> b: label, unquoted)';

/** The boxed types whose `size` is `[w, h]`; a cube's is one number. */
const PAIR_SIZED: ReadonlySet<IllustrationElementType> = new Set([
  "tile",
  "region",
  "slab",
  "stack",
  "card",
  "screen",
  "block",
  "panel",
]);

const article = (type: string) => (/^[aeiou]/.test(type) ? "an" : "a");

/** `bad-id` unless `id` can be a drawing part id (a letter first, at most 64 characters). */
function checkPartId(issues: ArchIssue[], id: string, path: string): void {
  if (!ILLUSTRATION_PART_ID_RE.test(id))
    issues.push(
      issue(
        "bad-id",
        path,
        `"${id}" is not a valid id: start with a letter, then letters, digits, "_" and "-", at most 64 characters.`,
      ),
    );
}

/** `base-suffix`, with `base` cut so the whole stays a part id (at most 64 characters). */
function innerBase(base: string, suffix: string): string {
  return `${base.slice(0, 63 - suffix.length).replace(/-+$/, "")}-${suffix}`;
}

/** The nearest grid value of `v`. */
const snap = (v: number) =>
  Math.round(v / ILLUSTRATION_GRID) * ILLUSTRATION_GRID;

export function normalizeIllustration(
  raw: Rec,
  ctx: KindContext,
): IllustrationSpec {
  const { check, issues } = ctx;
  const list = (key: string): readonly unknown[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];

  // `projection`: an unknown value is the root definition's not-in-enum (and draws flat); a known
  // one that does not draw yet is refused here, so the file is never drawn in the wrong space.
  const projection: IllustrationProjection = (
    ILLUSTRATION_PROJECTIONS as readonly unknown[]
  ).includes(raw.projection)
    ? (raw.projection as IllustrationProjection)
    : DEFAULT_PROJECTION;
  if (!IMPLEMENTED_PROJECTIONS.includes(projection))
    issues.push(
      issue(
        "projection-not-implemented",
        "projection",
        `The ${projection} projection is not implemented yet; write projection: flat (at is [x, y] pixels on the ${ILLUSTRATION_GRID} px grid).`,
      ),
    );
  const flat = projection === "flat";

  /** Off-grid values of a flat point or size, as one warning naming the nearest grid values. */
  const onGrid = (values: readonly number[], path: string, what: string) => {
    if (!flat || values.every((v) => v % ILLUSTRATION_GRID === 0)) return;
    const near = `[${values.map(snap).join(", ")}]`;
    issues.push(
      issue(
        "off-grid",
        path,
        `${what} [${values.join(", ")}] is off the ${ILLUSTRATION_GRID} px grid; the nearest grid point is ${near}, where it is drawn.`,
      ),
    );
  };
  /** A flat point: `[x, y]`; `[col, row, level]` is a cell of the iso projection. */
  const readPoint = (
    rec: Rec,
    key: string,
    found: Set<string>,
    path: string,
    what: string,
  ): readonly number[] | undefined => {
    const value = pick<number[]>(rec, key, found);
    if (value === undefined) return undefined;
    const at = joinPath(path, key);
    if (!flat)
      return isoPoint(
        issues,
        value,
        at,
        what === "point" ? "point" : "position",
      );
    if (value.length !== 2) {
      issues.push(
        issue(
          "bad-element",
          at,
          `A flat ${what} is [x, y] pixels; [col, row, level] cells belong to projection: iso.`,
        ),
      );
      return undefined;
    }
    onGrid(value, at, what === "point" ? "The point" : "The position");
    return value;
  };

  const emphasisOf = (
    rec: Rec,
    found: Set<string>,
  ): IllustrationEmphasis | undefined =>
    pick<IllustrationEmphasis>(rec, "emphasis", found);

  const elements: IllustrationElementSpec[] = [];
  list("elements").forEach((entry, i) => {
    const path = indexPath("elements", i);
    if (!isRecord(entry)) return; // already reported by the root definition
    const found = check(ILLUSTRATION_ELEMENT_DEF, entry, path);
    const type = pick<IllustrationElementType>(entry, "type", found);
    if (
      type === undefined ||
      !(ILLUSTRATION_ELEMENT_TYPES as readonly string[]).includes(type)
    )
      return; // missing-prop or not-in-enum, reported by the definition
    // `at` places every element but a pipe, which runs through its `path` (DG-182).
    const isPipe = type === "pipe";
    if (!isPipe && entry.at === undefined)
      issues.push(
        issue(
          "missing-prop",
          joinPath(path, "at"),
          `"${joinPath(path, "at")}" is required.`,
        ),
      );
    // A key of another type is refused and not read.
    const own = new Set([
      ...ILLUSTRATION_COMMON_KEYS.filter((key) => !isPipe || key !== "at"),
      ...ILLUSTRATION_ELEMENT_KEYS[type],
    ]);
    for (const key of Object.keys(entry)) {
      if (own.has(key) || !(key in ILLUSTRATION_ELEMENT_DEF.fields)) continue;
      found.add(key);
      issues.push(
        issue(
          "bad-element",
          joinPath(path, key),
          `"${key}" does not apply to ${article(type)} ${type}; remove it.`,
        ),
      );
    }
    if (!flat) {
      isoRefuse(issues, type, path);
      isoLengths(issues, entry, own, path);
    } else if (ILLUSTRATION_ISO_ONLY.has(type))
      issues.push(
        issue(
          "bad-element",
          joinPath(path, "type"),
          `${article(type) === "an" ? "An" : "A"} ${type} is a solid of projection: iso; write projection: iso, or draw it with a flat type (a card, cube or slab).`,
        ),
      );
    const id = pick<string>(entry, "id", found);
    if (id !== undefined) checkPartId(issues, id, joinPath(path, "id"));
    // DG-182: a pipe's cells, each leg along one axis; it is placed at its first cell.
    const cells =
      isPipe && !flat
        ? (() => {
            const value = pick<number[][]>(entry, "path", found);
            // A path the schema already refused (too many cells) is not also "missing".
            if (value === undefined && found.has("path")) return undefined;
            if (value === undefined) {
              issues.push(
                issue(
                  "missing-prop",
                  joinPath(path, "path"),
                  'A pipe needs "path", the cells it runs through: [[col, row, level], …].',
                ),
              );
              return undefined;
            }
            return isoPipePath(issues, value, joinPath(path, "path"));
          })()
        : undefined;
    const at = isPipe
      ? (cells?.[0] ?? (flat ? [0, 0] : [0, 0, 0]))
      : (readPoint(entry, "at", found, path, "position") ??
        (flat ? [0, 0] : [0, 0, 0]));

    // size: [w, h] on a boxed type, one number on a cube.
    let size: readonly number[] | undefined;
    const sizeValue = pick<number | number[]>(entry, "size", found);
    if (sizeValue !== undefined) {
      const sizePath = joinPath(path, "size");
      if (!flat)
        size = isoSize(issues, type, sizeValue, sizePath, PAIR_SIZED.has(type));
      else if (type === "cube" && typeof sizeValue === "number")
        size = [sizeValue];
      else if (PAIR_SIZED.has(type) && Array.isArray(sizeValue))
        size = sizeValue;
      else
        issues.push(
          issue(
            "bad-element",
            sizePath,
            type === "cube"
              ? "A cube's size is one number, its side in pixels."
              : `The size of ${article(type)} ${type} is [w, h] pixels.`,
          ),
        );
      if (size) onGrid(size, sizePath, "The size");
    }

    const required = (key: string, message: string) => {
      if (!written(entry, key) && !found.has(key))
        issues.push(issue("missing-prop", path, message));
    };
    let ref: string | undefined;
    if (type === "tile") {
      ref = readRef(ctx, entry, found, path);
      if (ref !== undefined && refForm(ref) === "diagram") {
        issues.push(
          issue(
            "bad-ref",
            joinPath(path, "ref"),
            `"${ref}" is a workspace diagram; a tile's ref names a catalog item (catalog/<vendor>/<folder>/…/<entry>).`,
          ),
        );
        ref = undefined;
      }
      if (ref === undefined && !found.has("ref"))
        required(
          "label",
          'A tile needs a "label", or a "ref" that supplies it.',
        );
    }
    if (type === "caption" || type === "label")
      required(
        "text",
        `${article(type) === "an" ? "An" : "A"} ${type} needs "text".`,
      );
    if (type === "badge") required("letter", 'A badge needs a "letter".');
    if (type === "leader") {
      required("to", 'A leader needs "to", the point where its text begins.');
      required("text", 'A leader needs "text".');
    }
    if (type === "stack")
      required("layers", 'A stack needs "layers", one entry per layer.');

    const layers: IllustrationLayerSpec[] = [];
    if (type === "stack")
      (pick<unknown[]>(entry, "layers", found) ?? []).forEach((layer, j) => {
        const layerPath = indexPath(joinPath(path, "layers"), j);
        if (!isRecord(layer)) {
          issues.push(
            issue(
              "bad-element",
              layerPath,
              "A layer is a mapping: { id, emphasis, texture }; write {} for a plain layer.",
            ),
          );
          return;
        }
        const bad = check(ILLUSTRATION_LAYER_DEF, layer, layerPath);
        const layerId = pick<string>(layer, "id", bad);
        if (layerId !== undefined)
          checkPartId(issues, layerId, joinPath(layerPath, "id"));
        const emphasis = emphasisOf(layer, bad);
        const texture = pick<boolean>(layer, "texture", bad);
        layers.push({
          path: layerPath,
          id: layerId ?? "",
          idWritten: layerId !== undefined,
          ...(emphasis && { emphasis }),
          ...(texture !== undefined && { texture }),
        });
      });
    const segments: IllustrationSegmentSpec[] = [];
    if (type === "ring")
      (pick<unknown[]>(entry, "segments", found) ?? []).forEach(
        (segment, j) => {
          const segmentPath = indexPath(joinPath(path, "segments"), j);
          if (!isRecord(segment)) {
            issues.push(
              issue(
                "bad-element",
                segmentPath,
                "A segment is a mapping: { id, label, icon, emphasis }.",
              ),
            );
            return;
          }
          const bad = check(ILLUSTRATION_SEGMENT_DEF, segment, segmentPath);
          const segmentId = pick<string>(segment, "id", bad);
          if (segmentId !== undefined)
            checkPartId(issues, segmentId, joinPath(segmentPath, "id"));
          const emphasis = emphasisOf(segment, bad);
          const label = pick<string>(segment, "label", bad);
          const icon = pick<string>(segment, "icon", bad);
          segments.push({
            path: segmentPath,
            id: segmentId ?? "",
            idWritten: segmentId !== undefined,
            ...(label !== undefined && { label }),
            ...(icon !== undefined && { icon }),
            ...(emphasis && { emphasis }),
          });
        },
      );

    const emphasis = emphasisOf(entry, found);
    const to =
      type === "leader"
        ? readPoint(entry, "to", found, path, "point")
        : undefined;
    const value = <T>(key: string) => pick<T>(entry, key, found);
    const element: IllustrationElementSpec = {
      path,
      id: id ?? "",
      idWritten: id !== undefined,
      type,
      at,
      ...(emphasis && { emphasis }),
    };
    const set = (key: keyof IllustrationElementSpec, v: unknown) => {
      if (v !== undefined) (element as unknown as Rec)[key] = v;
    };
    set("label", value<string>("label"));
    set("ref", ref);
    if (ref !== undefined)
      element.unwritten = (["label", "icon"] as const).filter(
        (key) => !written(entry, key),
      );
    set("icon", value<string>("icon"));
    set("art", value<string>("art"));
    set("caption", value<string>("caption"));
    set("size", size);
    set("text", value<string>("text"));
    set("anchor", value<IllustrationAnchor>("anchor"));
    set("textPlane", value<"screen" | "top">("textPlane"));
    set("width", value<number>("width"));
    set("strong", value<boolean>("strong"));
    set("small", value<boolean>("small"));
    set("letter", value<string>("letter"));
    set("title", value<string>("title"));
    set("fill", value<IllustrationFill>("fill"));
    set("line", value<IllustrationRegionLine>("line"));
    set("frame", value<IllustrationTileFrame>("frame"));
    set("texture", value<boolean>("texture"));
    if (type === "stack") element.layers = layers;
    set("gap", value<number>("gap"));
    set("radius", value<number>("radius"));
    set("height", value<number>("height"));
    set("count", value<number>("count"));
    set("thickness", value<number>("thickness"));
    if (type === "ring") element.segments = segments;
    set("to", to);
    set("for", value<string>("for"));
    // DG-182: the iso solids' keys.
    set("cells", cells);
    set("rounded", value<boolean>("rounded"));
    set("lift", value<number>("lift"));
    set("top", value<number>("top"));
    const facing = value<unknown>("facing");
    if (facing !== undefined) {
      if ((ILLUSTRATION_PANEL_FACINGS as readonly unknown[]).includes(facing))
        element.facing = facing as IllustrationPanelFacing;
      else
        issues.push(
          issue(
            "bad-element",
            joinPath(path, "facing"),
            `A panel faces left (its front on the +y face, the default) or right (its front on the +x face); "${String(facing)}" is neither.`,
          ),
        );
    }
    const details = value<unknown>("details");
    if (details !== undefined) {
      if (flat)
        issues.push(
          issue(
            "bad-element",
            joinPath(path, "details"),
            "Face details are drawn by projection: iso only; remove them, or write projection: iso.",
          ),
        );
      else
        set(
          "details",
          isoDetails(issues, element, details, joinPath(path, "details")),
        );
    }
    elements.push(element);
  });

  // Arrows: `- a -> b`, `- a <- b: label`, `- a <-> b: { …keys }`, or `- { from, to, … }`.
  const arrows: IllustrationArrowSpec[] = [];
  for (const { path, form, rec, arrow } of readSugarList(
    list("arrows"),
    "arrows",
    ctx,
    {
      pattern: ILLUSTRATION_ARROW_RE,
      fields: ILLUSTRATION_ARROW_DEF.fields,
      code: "bad-arrow",
      notSugar: (text) =>
        `Arrow "${text}" is not an arrow; ${ARROW_SUGAR_HINT}.`,
      noun: "arrow",
      labelOf: "arrow",
      checkValue: (value, sugar) =>
        "head" in value
          ? `The arrow "${sugar}" already places the heads; remove "head", or write the map form { from, to, head }.`
          : undefined,
    },
  )) {
    const found = checkEdge(ctx, ILLUSTRATION_ARROW_DEF, rec, path);
    const from = pick<string>(rec, "from", found);
    const to = pick<string>(rec, "to", found);
    if (from === undefined || to === undefined) continue;
    if (form === "object") {
      checkId(issues, from, joinPath(path, "from"));
      checkId(issues, to, joinPath(path, "to"));
    }
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) checkPartId(issues, id, joinPath(path, "id"));
    const head: IllustrationHead =
      (arrow !== undefined ? ILLUSTRATION_ARROW_HEAD[arrow] : undefined) ??
      pick<IllustrationHead>(rec, "head", found) ??
      "end";
    const label = pick<string>(rec, "label", found);
    const line = pick<IllustrationLine>(rec, "line", found);
    const route = pick<IllustrationRoute>(rec, "route", found);
    const emphasis = emphasisOf(rec, found);
    arrows.push({
      path,
      form,
      id: id ?? "",
      idWritten: id !== undefined,
      from,
      to,
      head,
      ...(label !== undefined && { label }),
      ...(line !== undefined && { line }),
      ...(route !== undefined && { route }),
      ...(emphasis && { emphasis }),
    });
  }

  // One id space: elements, layers, segments and arrows. Derived element ids come from the
  // label, title, text or ref, else the type; a layer's and a segment's from their element.
  const authoredInner = elements.flatMap((e) =>
    [...(e.layers ?? []), ...(e.segments ?? [])]
      .filter((p) => p.idWritten)
      .map((p) => p.id),
  );
  const authoredArrows = arrows.filter((a) => a.idWritten).map((a) => a.id);
  const taken = deriveIds(
    elements,
    (e) => e,
    (e) =>
      slugBase(
        e.label ?? e.title ?? e.text ?? (e.ref ? refTail(e.ref) : e.type),
        e.type,
        e.type,
      ),
    [...authoredInner, ...authoredArrows],
  );
  for (const element of elements) {
    (element.layers ?? []).forEach((layer, j) => {
      if (!layer.idWritten)
        layer.id = uniqueId(
          innerBase(element.id, `layer-${j + 1}`),
          taken,
          "-",
        );
    });
    (element.segments ?? []).forEach((segment, j) => {
      if (!segment.idWritten)
        segment.id = uniqueId(
          segment.label
            ? slugBase(segment.label, `segment-${j + 1}`, "segment")
            : innerBase(element.id, `segment-${j + 1}`),
          taken,
          "-",
        );
    });
  }
  deriveEdgeIds(arrows, taken);

  // `emphasis: subject` marks the figure's one accented thing. Checked once every id is known,
  // so the message names the subject already chosen (in file order) by its id.
  const subjects = [
    ...elements.flatMap((e) => [e, ...(e.layers ?? []), ...(e.segments ?? [])]),
    ...arrows,
  ].filter((thing) => thing.emphasis === "subject");
  for (const extra of subjects.slice(1))
    issues.push(
      issue(
        "too-many-subjects",
        joinPath(extra.path, "emphasis"),
        `Only one element, layer, segment or arrow may be the subject; "${subjects[0]!.id}" already is. Remove this emphasis.`,
      ),
    );

  // DG-182: the scene (floor grid, plinth, float) is the iso projection's.
  let scene: IllustrationSceneSpec | undefined;
  if (raw.scene !== undefined && raw.scene !== null) {
    if (flat)
      issues.push(
        issue(
          "bad-element",
          "scene",
          "A scene (the floor grid, a plinth, the float) belongs to projection: iso; remove it, or write projection: iso.",
        ),
      );
    else scene = isoScene(issues, raw.scene, "scene");
  }

  // DG-472: a figure model (the root `figure` and its `parts`) is the whole figure: beside it a
  // drawing is refused (`bad-figure` on `svg`), not read.
  const figure = normalizeIllustrationFigure(raw, ctx);

  // DG-183: a free drawing (the root `svg` and its `parts`).
  const drawing = figureWritten(raw)
    ? undefined
    : normalizeIllustrationDrawing(raw, ctx);

  return {
    projection,
    elements,
    arrows,
    ...(scene && { scene }),
    ...(drawing && { drawing }),
    ...(figure && { figure }),
  };
}
