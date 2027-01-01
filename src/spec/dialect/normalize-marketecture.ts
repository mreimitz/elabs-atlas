/**
 * DG-93 — the marketecture vocabulary of a `diagram: "2"`, `kind: marketecture` file →
 * `MarketectureSpec`. Structural checks, sugar and id derivation; cross-references (arrow ends,
 * duplicate ids, story targets) are `validate-marketecture.ts`'s. Called by `normalizeArch`
 * with its own `check`, so issues and bad-key handling are exactly the architecture
 * vocabulary's. React-free.
 *
 * A region's `children` list holds four kinds of entry, told apart by their keys (as
 * `normalizeArch` tells a zone from a node): `type` and the other region-only keys make a
 * region, `text` a caption, `badge` a badge; anything else, a bare string included, is a tile.
 */
import {
  ARROW_DEF,
  BADGE_DEF,
  CAPTION_DEF,
  REGION_DEF,
  TILE_DEF,
} from "./definitions";
import {
  FILL_LABEL,
  FILL_NAMES,
  OUTLINE_LABEL,
  OUTLINES,
  readFill,
} from "./fill-names";
import { MK_ARROW_RE } from "./ids";
import { nearestName } from "./nearest-name";
import { issue, type ArchIssue } from "./issues";
import {
  checkEdge,
  checkId,
  deriveEdgeIds,
  deriveIds as deriveFrom,
  isRecord,
  pick,
  readProtocol,
  readRef as readKindRef,
  readSugarList,
  refTail,
  slugBase,
  written,
  type KindContext,
  type Rec,
  readExpand,
} from "./kind-shared";
import { indexPath, joinPath } from "./source-map";
import {
  DEFAULT_MK_TITLE_FILL,
  DEFAULT_TILE_SIZE,
  MK_DENSITIES,
  MK_SHEETS,
  REGION_TYPE_KEYS,
  type ArrowRoute,
  type MarketectureSpec,
  type MkItemStyle,
  MK_ITEM_STYLES,
  type MkArrowSpec,
  type MkBadgeSpec,
  type MkCaptionSpec,
  type MkChildSpec,
  type MkItem,
  type MkLegendEntry,
  type MkMemberSpec,
  type MkPadding,
  type MkRegionRole,
  type MkRegionSpec,
  type MkDensity,
  type MkSheet,
  type MkTileEmphasis,
  type MkTileSpec,
  type RegionAlign,
  type RegionConnector,
  type RegionDirection,
  type RegionJustify,
  type RegionType,
  type TileSize,
} from "./types";

/** `normalizeArch`'s checker context (kind-shared.ts). */
export type MarketectureContext = KindContext;

/** Keys only one kind of child has: they decide what an entry is. */
const OWN_KEYS: Readonly<Record<MkItem, readonly string[]>> = {
  region: [
    "type",
    "title",
    "direction",
    "gap",
    "padding",
    "align",
    "justify",
    "columns",
    "connector",
    "titlePlacement", // DG-417
    "titleFill", // DG-417
    "children",
  ],
  tile: ["label", "caption", "size", "badges", "members"],
  caption: ["text"],
  badge: ["badge"],
};
const ITEM_KEYS = (Object.keys(OWN_KEYS) as MkItem[]).map(
  (item) => [item, OWN_KEYS[item]] as const,
);
const quoteAll = (keys: readonly string[]) =>
  keys.map((k) => `"${k}"`).join(", ");

/** What a child entry is, by its keys; `ambiguous` lists the clashing kinds. */
export function classifyChild(
  entry: unknown,
): { item: MkItem } | { ambiguous: [MkItem, string[]][] } | undefined {
  if (typeof entry === "string") return { item: "tile" };
  if (!isRecord(entry)) return undefined;
  const found = ITEM_KEYS.map(
    ([item, keys]) =>
      [item, keys.filter((key) => key in entry)] as [MkItem, string[]],
  ).filter(([, keys]) => keys.length > 0);
  if (found.length > 1) return { ambiguous: found };
  return { item: found[0]?.[0] ?? "tile" };
}

// DG-94 P1 refine: the label form is shown unquoted; `- "a -> b: label"` is one YAML string.
// DG-417: `a <-> b` draws a head at each end.
const ARROW_SUGAR_HINT =
  'write "a -> b" (or "a <-> b" for a head at each end) between region or tile ids, with an optional label after a colon (a -> b: label, unquoted); ids use letters, digits, "_" and "-"';

/** What a derived id starts from, before de-duplication (an untitled region: its type). */
function idBase(child: MkChildSpec): string {
  const from =
    child.item === "region"
      ? (child.title ?? (child.ref ? refTail(child.ref) : ""))
      : child.item === "tile"
        ? child.ref
          ? refTail(child.ref)
          : (child.label ?? "")
        : child.item === "badge"
          ? child.label
          : "";
  return slugBase(
    from,
    child.item === "region" ? child.type : child.item,
    child.item,
  );
}

/**
 * Every child without an authored id gets one: its base (`idBase`), else `<base>-2`, `-3`, … in
 * document order, never equal to an authored id (an entry's or an arrow's: arrows share the id
 * space) or an earlier derived one. Deterministic for a given text. Returns every entry id.
 */
function deriveIds(
  regions: readonly MkRegionSpec[],
  arrowIds: Iterable<string>,
): Set<string> {
  const all: MkChildSpec[] = [];
  const visit = (child: MkChildSpec) => {
    all.push(child);
    if (child.item === "region") child.children.forEach(visit);
  };
  regions.forEach(visit);
  deriveFrom(all, (child) => child, idBase, arrowIds);
  return new Set(all.map((c) => c.id));
}

/**
 * What each type-owned region key does, for the message ("Only a grid has columns"). A key added
 * to REGION_TYPE_KEYS is reported without an entry here (as `has "<key>"`); reading its value into
 * the scene, and a more specific message, are still written by hand in `readRegion`.
 */
const REGION_KEY_DOES: Readonly<Record<string, string>> = {
  columns: "has columns",
  connector: "draws chevrons between its children",
};

/**
 * DG-121: keys only one kind of entry reads, and what they do there. Written on another kind they
 * are `not-for-element` (on the key) and not read; they decide nothing about what an entry is, so
 * `{ label: …, role: … }` stays a tile with a clear message instead of an ambiguous entry.
 */
const ENTRY_OWNED_KEYS: Readonly<Record<string, [MkItem, string]>> = {
  role: [
    "region",
    "has a role (layer, pillar, platform, foundation, hub, aside)",
  ],
  emphasis: ["tile", "has an emphasis (hero, normal, muted)"],
};

/** The default number of grid columns (REGION_DEF `columns`, the engine's default). */
const GRID_COLUMNS = 3;

/**
 * `bad-region` on each key of `owners` (key to owning region type) that is written on a region of
 * another type. Reads the table, so a key added to REGION_TYPE_KEYS is reported with no change here.
 */
export function regionOwnedKeyIssues(
  owners: Readonly<Record<string, string>>,
  entry: Rec,
  bad: ReadonlySet<string>,
  type: string,
  path: string,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  for (const [key, owner] of Object.entries(owners))
    if (
      pick<unknown>(entry, key, bad as Set<string>) !== undefined &&
      type !== owner
    )
      out.push(
        issue(
          "bad-region",
          joinPath(path, key),
          `Only a ${owner} ${REGION_KEY_DOES[key] ?? `has "${key}"`}; this region is a ${type}. Write type: ${owner} or remove "${key}".`,
        ),
      );
  return out;
}

/** DG-415: a tile's or region's `{ fill, outline }` when written and valid, else nothing. */
function paintOf(
  entry: Rec,
  found: Set<string>,
): { fill?: string; outline?: "solid" | "dashed" } {
  const fill = readFill(pick<string>(entry, "fill", found)); // DG-610
  const outline = pick<"solid" | "dashed">(entry, "outline", found);
  return {
    ...(fill !== undefined && { fill }),
    ...(outline !== undefined && { outline }),
  };
}

/** DG-417 (RS-36 A6): region types and roles that run left to right and so can have a title cell. */
const TITLE_CELL_TYPES: ReadonlySet<string> = new Set(["row", "band"]);
const LAYER_LIKE_ROLES: ReadonlySet<string> = new Set([
  "layer",
  "platform",
  "foundation",
]);
/** Types whose children are not one flex row a cell can start: a grid's tracks, a hub's centre. */
const NO_TITLE_CELL_TYPES: ReadonlySet<string> = new Set(["grid", "hub"]);

/** Whether a region runs left to right, so that a title cell can start it. */
export function takesTitleCell(
  type: unknown,
  role: unknown,
  direction: unknown,
): boolean {
  return (
    typeof type === "string" &&
    !NO_TITLE_CELL_TYPES.has(type) &&
    direction !== "column" &&
    (TITLE_CELL_TYPES.has(type) ||
      (typeof role === "string" && LAYER_LIKE_ROLES.has(role)))
  );
}

/**
 * DG-417 (RS-36 A7): the sheet key's entries from `legend` (`auto`: every fill, then outline,
 * in first-use order over `regions`, read depth first in document order; a map: its entries
 * in written order). `auto` leaves a custom colour out: it has no role to name (DG-610).
 * Undefined when nothing is to be drawn.
 */
function legendEntries(
  legend: unknown,
  regions: readonly MkRegionSpec[],
  issues: ArchIssue[],
): readonly MkLegendEntry[] | undefined {
  const entryOf = (key: string, label?: string): MkLegendEntry =>
    (OUTLINES as readonly string[]).includes(key)
      ? {
          key,
          swatch: "outline",
          label: label ?? OUTLINE_LABEL[key as "solid" | "dashed"],
        }
      : { key, swatch: "fill", label: label ?? FILL_LABEL[key] ?? key };
  const out: MkLegendEntry[] = [];
  if (legend === "auto") {
    const seen = new Set<string>();
    const known: readonly string[] = [...FILL_NAMES, ...OUTLINES];
    const note = (key: string | undefined) => {
      if (key === undefined || seen.has(key) || !known.includes(key)) return;
      seen.add(key);
      out.push(entryOf(key));
    };
    const visit = (child: MkChildSpec) => {
      if (child.item === "region") {
        note(child.fill);
        note(child.outline);
        if (child.titlePlacement === "cell")
          note(child.titleFill ?? DEFAULT_MK_TITLE_FILL);
        child.children.forEach(visit);
      } else if (child.item === "tile") {
        note(child.fill);
        note(child.outline);
      }
    };
    regions.forEach(visit);
  } else if (isRecord(legend)) {
    const known = [...FILL_NAMES, ...OUTLINES];
    for (const [key, label] of Object.entries(legend)) {
      const at = joinPath("legend", key);
      if (!known.includes(key)) {
        const near = nearestName(key, known);
        issues.push({
          ...issue(
            "not-in-enum",
            at,
            `"${key}" is not a fill name or outline; use one of ${known.join(", ")}.${near ? ` Did you mean "${near}"?` : ""}`,
          ),
          ...(near && { suggestion: near }),
        });
        continue;
      }
      if (typeof label !== "string" || label.trim() === "") {
        issues.push(
          issue(
            "wrong-type",
            at,
            `The label of "${key}" must be text, the words the key shows beside its swatch.`,
          ),
        );
        continue;
      }
      out.push(entryOf(key, label));
    }
  }
  if (out.length === 0) return undefined;
  return out;
}

/**
 * DG-426: the keys a guessed marketecture shape writes, by where they stand, and the message
 * that names the shape to write. The code stays `unknown-prop` (a warning); only its words change.
 */
const GUESSED_KEYS: readonly [RegExp, (key: string) => string][] = [
  [
    /^(bands|layers|rows)$/,
    (key) =>
      `"${key}" is not a key of a marketecture; it draws regions. Write regions: with type: band on each entry, its tiles under children:.`,
  ],
  [
    /^regions\[\d+\](\.children\[\d+\])*\.(tiles|items)$/,
    (key) =>
      `"${key}" is not a key here; a region lists its tiles under children: (labels, or { label: … }).`,
  ],
];

/** DG-426: rewords the `unknown-prop` issues of GUESSED_KEYS in place. */
function hintGuessedKeys(issues: ArchIssue[]): void {
  issues.forEach((i, n) => {
    if (i.code !== "unknown-prop") return;
    const hint = GUESSED_KEYS.find(([at]) => at.test(i.path));
    if (!hint) return;
    issues[n] = { ...i, message: hint[1](i.path.split(".").pop()!) };
  });
}

/** `raw` is the whole root mapping; `rejected` keys are not read. */
export function normalizeMarketecture(
  raw: Rec,
  ctx: MarketectureContext,
): MarketectureSpec {
  const { check, issues } = ctx;
  const list = (key: string): readonly unknown[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
  const badId = (id: string, path: string) => checkId(issues, id, path);
  const readRef = (rec: Rec, found: Set<string>, path: string) =>
    readKindRef(ctx, rec, found, path);
  const base = (rec: Rec, found: Set<string>, path: string) => {
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    return {
      path,
      id: id ?? "",
      idWritten: id !== undefined,
      ...(pick<number>(rec, "weight", found) !== undefined && {
        weight: pick<number>(rec, "weight", found),
      }),
      ...(pick<number>(rec, "slot", found) !== undefined && {
        slot: pick<number>(rec, "slot", found),
      }),
      ...(pick<number>(rec, "span", found) !== undefined && {
        span: pick<number>(rec, "span", found),
      }),
    };
  };
  /**
   * DG-121: `entry` without the keys another kind owns (ENTRY_OWNED_KEYS), each reported
   * `not-for-element`, so the definition check does not also call it an unknown key.
   */
  const ownKeysOnly = (entry: Rec, item: MkItem, path: string): Rec => {
    let out = entry;
    for (const [key, [owner, does]] of Object.entries(ENTRY_OWNED_KEYS)) {
      if (owner === item || !(key in entry)) continue;
      issues.push(
        issue(
          "not-for-element",
          joinPath(path, key),
          `Only a ${owner} ${does}; this entry is a ${item}. Remove "${key}"${owner === "region" ? " or write it on the region around this entry" : ""}.`,
        ),
      );
      if (out === entry) out = { ...entry };
      delete out[key];
    }
    return out;
  };

  const readTile = (
    entry: string | Rec,
    path: string,
  ): MkTileSpec | undefined => {
    if (typeof entry === "string")
      return {
        item: "tile",
        form: "string",
        path,
        id: "",
        idWritten: false,
        label: entry,
        size: DEFAULT_TILE_SIZE,
      };
    const found = check(TILE_DEF, ownKeysOnly(entry, "tile", path), path);
    const ref = readRef(entry, found, path);
    const label = pick<string>(entry, "label", found);
    if (label === undefined && ref === undefined && !found.has("label"))
      issues.push(
        issue(
          "missing-prop",
          path,
          'A tile needs a "label" or a "ref" that supplies one.',
        ),
      );
    const emphasis = pick<MkTileEmphasis>(entry, "emphasis", found);
    const writtenSize = pick<TileSize>(entry, "size", found);
    // DG-121: an unwritten size follows the emphasis (the lane-grid engine's own defaults).
    const emphasisSize: TileSize | undefined =
      emphasis === "hero"
        ? "card"
        : emphasis === "muted"
          ? "bullet"
          : undefined;
    const size = writtenSize ?? emphasisSize ?? DEFAULT_TILE_SIZE;
    const membersPath = joinPath(path, "members");
    const members = pick<readonly (string | Rec)[]>(entry, "members", found);
    if (members !== undefined && size !== "card")
      issues.push(
        issue(
          "bad-tile",
          membersPath,
          `Only a card draws member rows; this tile is size ${size}. Write size: card or remove "members".`,
        ),
      );
    const caption = pick<string>(entry, "caption", found);
    const icon = pick<string>(entry, "icon", found);
    const art = pick<string>(entry, "art", found);
    const badges = pick<readonly string[]>(entry, "badges", found);
    const paint = paintOf(entry, found); // DG-415
    return {
      item: "tile",
      form: "object",
      ...base(entry, found, path),
      ...(label !== undefined && { label }),
      ...(caption !== undefined && { caption }),
      ...(icon !== undefined && { icon }),
      ...(art !== undefined && { art }),
      size,
      ...(writtenSize === undefined &&
        emphasisSize !== undefined && { sizeFrom: "emphasis" as const }),
      ...(emphasis !== undefined && { emphasis }),
      ...readExpand(entry, found), // DG-116
      ...(ref !== undefined && {
        ref,
        unwritten: (["label", "caption", "icon"] as const).filter(
          (key) => !written(entry, key),
        ),
      }),
      ...(badges !== undefined && { badges: [...badges] }),
      ...(members !== undefined && {
        members: members.map((m): MkMemberSpec =>
          typeof m === "string"
            ? { label: m }
            : {
                label: m.label as string,
                ...(typeof m.icon === "string" && { icon: m.icon }),
              },
        ),
      }),
      ...paint,
    };
  };

  const readRegion = (entry: Rec, path: string): MkRegionSpec | undefined => {
    const found = check(REGION_DEF, ownKeysOnly(entry, "region", path), path);
    const type = pick<RegionType>(entry, "type", found);
    if (type === undefined) return undefined; // REGION_DEF reported it (required)
    const ref = readRef(entry, found, path);
    const direction = pick<RegionDirection>(entry, "direction", found);
    const columns = pick<number>(entry, "columns", found);
    const connector = pick<RegionConnector>(entry, "connector", found);
    // Keys of one region type only (REGION_TYPE_KEYS); on another type the value is not read.
    issues.push(
      ...regionOwnedKeyIssues(REGION_TYPE_KEYS, entry, found, type, path),
    );
    if (
      connector !== undefined &&
      type === REGION_TYPE_KEYS.connector &&
      direction === "column"
    )
      issues.push(
        issue(
          "bad-region",
          joinPath(path, "connector"),
          'Chevrons point along a row; this row runs as a column. Remove "direction: column" or "connector".',
        ),
      );
    const title = pick<string>(entry, "title", found);
    const icon = pick<string>(entry, "icon", found);
    const role = pick<MkRegionRole>(entry, "role", found);
    // DG-417 (RS-36 A6): a title cell needs a horizontal region and a title; else the key is an
    // error and is not used, and titleFill without it a warning.
    const placement = pick<"header" | "cell">(entry, "titlePlacement", found);
    const titleFill = readFill(pick<string>(entry, "titleFill", found)); // DG-610
    let titleCell = false;
    if (placement === "cell") {
      if (!takesTitleCell(type, role, direction))
        issues.push(
          issue(
            "bad-region",
            joinPath(path, "titlePlacement"),
            `A title cell starts a horizontal region (a row or band, or a layer, platform or foundation); this region is a ${type}${direction === "column" ? " running as a column" : ""}. Remove "titlePlacement: cell" or make the region horizontal.`,
          ),
        );
      else if (!title?.trim())
        issues.push(
          issue(
            "bad-region",
            joinPath(path, "titlePlacement"),
            'A title cell shows the region\'s title; this region has none. Write a "title" or remove "titlePlacement: cell".',
          ),
        );
      else titleCell = true;
    }
    if (titleFill !== undefined && placement !== "cell")
      issues.push({
        ...issue(
          "bad-region",
          joinPath(path, "titleFill"),
          'titleFill paints a title cell; this region draws its title in the header. Write "titlePlacement: cell" or remove "titleFill".',
        ),
        severity: "warning",
      });
    const childrenPath = joinPath(path, "children");
    // Read item by item even when one is bad (REGION_DEF reported it), as the root lists are.
    const children: readonly unknown[] = Array.isArray(entry.children)
      ? entry.children
      : [];
    const own = base(entry, found, path); // before the children: issues keep document order
    const read = children
      .map((child, j) => readChild(child, indexPath(childrenPath, j)))
      .filter((c): c is MkChildSpec => c !== undefined);
    // DG-121: a span wider than a grid's row is clamped to the row; say so.
    if (type === "grid") {
      const tracks = columns ?? GRID_COLUMNS;
      for (const child of read)
        if (child.span !== undefined && child.span > tracks)
          issues.push(
            issue(
              "bad-span",
              joinPath(child.path, "span"),
              `This entry spans ${child.span} cells but its grid has ${tracks} column${tracks === 1 ? "" : "s"}, so it is drawn ${tracks} wide. Lower "span" to ${tracks} or raise the grid's "columns".`,
            ),
          );
    }
    return {
      item: "region",
      ...own,
      type,
      ...(role !== undefined && { role }),
      ...(title !== undefined && { title }),
      ...(icon !== undefined && { icon }),
      ...readExpand(entry, found), // DG-116
      ...(ref !== undefined && {
        ref,
        unwritten: (["title", "icon"] as const).filter(
          (key) => !written(entry, key),
        ),
      }),
      ...(direction !== undefined && { direction }),
      ...(pick<number>(entry, "gap", found) !== undefined && {
        gap: pick<number>(entry, "gap", found),
      }),
      ...(pick<MkPadding>(entry, "padding", found) !== undefined && {
        padding: pick<MkPadding>(entry, "padding", found),
      }),
      ...(pick<RegionAlign>(entry, "align", found) !== undefined && {
        align: pick<RegionAlign>(entry, "align", found),
      }),
      ...(pick<RegionJustify>(entry, "justify", found) !== undefined && {
        justify: pick<RegionJustify>(entry, "justify", found),
      }),
      ...(columns !== undefined &&
        type === REGION_TYPE_KEYS.columns && { columns }),
      ...(connector !== undefined &&
        type === REGION_TYPE_KEYS.connector &&
        direction !== "column" && {
          connector,
        }),
      ...paintOf(entry, found), // DG-415
      ...(titleCell && {
        titlePlacement: "cell" as const,
        ...(titleFill !== undefined && { titleFill }),
      }),
      children: read,
    };
  };

  const readChild = (entry: unknown, path: string): MkChildSpec | undefined => {
    const kind = classifyChild(entry);
    if (kind === undefined) return undefined; // already reported by REGION_DEF's children field
    if ("ambiguous" in kind) {
      issues.push(
        issue(
          "ambiguous-entry",
          path,
          `This entry mixes ${kind.ambiguous
            .map(([item, keys]) => `${item} keys (${quoteAll(keys)})`)
            .join(" and ")}; split it into separate entries.`,
        ),
      );
      return undefined;
    }
    if (kind.item === "tile") return readTile(entry as string | Rec, path);
    const rec = entry as Rec;
    if (kind.item === "region") return readRegion(rec, path);
    if (kind.item === "caption") {
      const found = check(CAPTION_DEF, ownKeysOnly(rec, "caption", path), path);
      const text = pick<string>(rec, "text", found);
      if (text === undefined) return undefined;
      const caption: MkCaptionSpec = {
        item: "caption",
        ...base(rec, found, path),
        text,
      };
      return caption;
    }
    const found = check(BADGE_DEF, ownKeysOnly(rec, "badge", path), path);
    const label = pick<string>(rec, "badge", found);
    if (label === undefined) return undefined;
    const badge: MkBadgeSpec = {
      item: "badge",
      ...base(rec, found, path),
      label,
    };
    return badge;
  };

  // Top-level `regions`: regions only (a tile, caption or badge sits inside a region).
  const regions: MkRegionSpec[] = [];
  list("regions").forEach((entry, i) => {
    const path = indexPath("regions", i);
    if (!isRecord(entry)) return; // already reported by the root definition
    const kind = classifyChild(entry);
    if (kind && "item" in kind && kind.item !== "region") {
      issues.push(
        issue(
          "misplaced-item",
          path,
          `A ${kind.item} sits inside a region; "regions" lists regions only. Give this entry a "type" or move it into a region's "children".`,
        ),
      );
      return;
    }
    const child = readChild(entry, path);
    if (child?.item === "region") regions.push(child);
  });

  // Arrows: `- a -> b`, `- a -> b: label | { …keys }`, or `- { from, to, … }`.
  const arrows: MkArrowSpec[] = [];
  for (const { path, form, rec, arrow } of readSugarList(
    list("arrows"),
    "arrows",
    ctx,
    {
      pattern: MK_ARROW_RE,
      fields: ARROW_DEF.fields,
      code: "bad-arrow",
      notSugar: (text) =>
        `Arrow "${text}" is not an arrow; ${ARROW_SUGAR_HINT}.`,
      noun: "arrow",
      labelOf: "arrow",
      // DG-417: `a <-> b` already says both; a direction in its value would contradict or repeat it.
      checkValue: (value, written) =>
        written === "<->" && "direction" in value
          ? `The shorthand "<->" already draws a head at each end; remove "direction" from its value.`
          : undefined,
    },
  )) {
    const found = checkEdge(ctx, ARROW_DEF, rec, path);
    const direction =
      arrow === "<->"
        ? "both"
        : pick<"forward" | "both">(rec, "direction", found);
    const from = pick<string>(rec, "from", found);
    const to = pick<string>(rec, "to", found);
    if (from === undefined || to === undefined) continue;
    if (form === "object") {
      badId(from, joinPath(path, "from"));
      badId(to, joinPath(path, "to"));
    }
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    arrows.push({
      ...readProtocol(rec, found, path, issues),
      path,
      form,
      id: id ?? "",
      idWritten: id !== undefined,
      from,
      to,
      ...(pick<string>(rec, "label", found) !== undefined && {
        label: pick<string>(rec, "label", found),
      }),
      ...(pick<ArrowRoute>(rec, "route", found) !== undefined && {
        route: pick<ArrowRoute>(rec, "route", found),
      }),
      ...(direction === "both" && { direction: "both" as const }),
    });
  }
  // Entry ids are derived once the authored arrow ids are known (one id space).
  const authoredArrows = arrows.filter((a) => a.idWritten).map((a) => a.id);
  const entryIds = deriveIds(regions, authoredArrows);
  // Derived arrow ids: `<from>-><to>`, then `#2`, `#3` for repeats. A valid id has no ">", so
  // only an entry id already reported bad-id could match; it is stepped around all the same.
  deriveEdgeIds(arrows, new Set([...entryIds, ...authoredArrows]));

  // `items:` — a value the root check reported (not-in-enum) is left out, so it draws the default.
  const itemsValue = raw.items;
  const itemStyle =
    typeof itemsValue === "string" &&
    (MK_ITEM_STYLES as readonly string[]).includes(itemsValue)
      ? (itemsValue as MkItemStyle)
      : undefined;
  // DG-121 `sheet:` — read as `items:` is; absent (or reported) means the 16:9 default.
  const sheetValue = raw.sheet;
  const sheet =
    typeof sheetValue === "string" &&
    (MK_SHEETS as readonly string[]).includes(sheetValue)
      ? (sheetValue as MkSheet)
      : undefined;
  // DG-417 `legend:` — the sheet key (a string mode or a list the root check reported is not read).
  const legend = legendEntries(raw.legend, regions, issues);
  // DG-416 `density:` — likewise; absent (or reported) means `standard`.
  const densityValue = raw.density;
  const density =
    typeof densityValue === "string" &&
    (MK_DENSITIES as readonly string[]).includes(densityValue)
      ? (densityValue as MkDensity)
      : undefined;
  // DG-426: a file in a guessed shape (bands of tiles) is told the shape to write, and a sheet
  // with no region to draw says so instead of drawing an empty frame without a word.
  hintGuessedKeys(issues);
  // A `regions` value of the wrong type is already reported (wrong-type); it is not repeated.
  if (
    raw.regions === undefined ||
    raw.regions === null ||
    (Array.isArray(raw.regions) && raw.regions.length === 0)
  )
    issues.push(
      issue(
        "empty-marketecture",
        Object.hasOwn(raw, "regions") ? "regions" : "kind",
        "This marketecture draws nothing: it has no regions. Write regions: with one entry per box, for example - { type: band, title: Platform, children: [Ingest, Analyze] }.",
      ),
    );
  return {
    regions,
    arrows,
    ...(itemStyle && { itemStyle }),
    ...(sheet && { sheet }),
    ...(legend && { legend }),
    ...(density && { density }),
  };
}

// DG-94 P1 refine: the slug helper moved to kind-shared.ts; re-exported for existing callers.
export { slugId } from "./kind-shared";
