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
import { MK_ARROW_RE } from "./ids";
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
} from "./kind-shared";
import { indexPath, joinPath } from "./source-map";
import {
  DEFAULT_TILE_SIZE,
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
  type MkMemberSpec,
  type MkPadding,
  type MkRegionRole,
  type MkRegionSpec,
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
const ARROW_SUGAR_HINT =
  'write "a -> b" between region or tile ids, with an optional label after a colon (a -> b: label, unquoted); ids use letters, digits, "_" and "-"';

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
  for (const { path, form, rec } of readSugarList(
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
    },
  )) {
    const found = checkEdge(ctx, ARROW_DEF, rec, path);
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
  return {
    regions,
    arrows,
    ...(itemStyle && { itemStyle }),
    ...(sheet && { sheet }),
  };
}

// DG-94 P1 refine: the slug helper moved to kind-shared.ts; re-exported for existing callers.
export { slugId } from "./kind-shared";
