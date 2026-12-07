/**
 * DG-247: the Web presentation's renderer extension. It lays the body out (`readWebBody`,
 * `layoutWebBody`) and wraps each top-level node, and each child of a full-track container, in
 * a block that names its track, so the grid of `web-grid.css` places it. A node is matched to
 * its block by where it starts in the text, so it runs after every extension that replaces
 * nodes (they keep the position, `document-embeds-extension.tsx`). A node with no block (front
 * matter, a guidance box) stays on the body track; the footnotes list, which has no place in the
 * text, is wrapped as the role table's footnotes block (`wrapFootnotes`).
 *
 * The track is the one for a container below the wide breakpoint; where a wide container
 * changes it (`@wide` keys: a strip gallery) the block also names the wide
 * track. DG-253 (owner decision 2026-10-29): without a lane an aside, a margin callout and the
 * footnotes sit on the body track as notes. DG-372 (RS-33 contract 1): where the frame has a lane
 * (`reader-frame.ts`) such a block also names the margin track (`data-lane-track`), which
 * `web-grid.css` gives it only in those containers. DG-248: the block also names where it starts
 * in the text (`data-offset`), which the section menu goes to.
 *
 * DG-372 (RS-33 contract 3, section 1): in the Web presentation a chapter (`#`) is drawn as h2,
 * a section as h3, a subsection as h4 (`headingBase`); the Pages view and the PDF keep theirs.
 *
 * DG-249 (contract §2 P1-P3): heroes are drawn as `DocumentHero`. A body without a main hero
 * gets one from the front matter and the page (`WebHeroMeta`); an opening band's lead becomes
 * the main hero's dek, the band's tone its fill (cover, split), and what else the band holds
 * follows it; a sub hero takes the heading above it in as its title. Split sub heroes without
 * `align` alternate their text left, right, left.
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../../documentation/documentation-markdown";
import { documentKind } from "../../../server/managed/document-kinds.mjs";
import { decorationMarker } from "../../../server/managed/design-catalog.mjs";
import {
  contentDesignPieces,
  type ContentArtwork,
} from "../../catalog/design-overrides";
import type { HeroModel } from "../../document-editor/blocks/brand-blocks";
import type { StructureBlock } from "../document-embeds";
import { coverFields } from "../document-export/cover-fields";
import { resolveArtSource } from "../document-export/designs/page-art";
import { readFrontMatter } from "../document-front-matter";
import {
  DocumentHero,
  HERO_FILLS,
  type HeroAvatar,
  type HeroTone,
} from "./document-hero";
import { readWebBody, type WebBlock, type WebBody } from "./web-blocks";
import { WebBandFormContext } from "./web-band-form";
import { layoutWebBody, type WebPlacement } from "./web-layout";
import { laneGroups, type FigureTrack, type LaneBlock } from "./figure-rules";
import {
  arrangeEndMatter,
  footnoteCopies,
  type EndPart,
} from "./web-end-matter";
import {
  WebEnd,
  WebFootnoteCopy,
  WebFootnoteCopyItem,
  WebFootnoteMark,
  WebFootnoteRef,
  WebHeadingAnchor,
  WebNotes,
} from "./web-end-matter-view";
import {
  FIGURE_ROLES,
  WebBlockContext,
  authorSized,
  type WebBlockFigure,
} from "./web-block-context";

/** What the synthesised main hero reads beyond the front matter: the page's document. */
export interface WebHeroMeta {
  /** The document's name (the title without a front matter `title`). */
  name: string;
  /** The reader's own name when they own the document (the export cover's author rule). */
  ownerName?: string | null;
  /** The owner's subject id, for the byline's avatar when the owner is the author. */
  ownerId?: string | null;
  publicationNumber?: number | null;
  /** When the shown text last changed (ISO), for the byline. */
  updatedAt?: string | null;
  /** Tests fix these; default: the browser's. */
  locale?: string;
  timeZone?: string;
}

export const WEB_HERO_LABELS = {
  version: (version: string) => `Version ${version}`,
  updated: (date: string) => `Updated ${date}`,
} as const;

const VARIANTS = new Set(["editorial", "split", "cover", "plain"]);
const TONES = new Set<string>(["light", "dark", "teal"]);

/** A main hero's words from the front matter and the page (`coverFields`' rules). */
export function heroText(
  frontMatter: Record<string, unknown> | null,
  meta: WebHeroMeta | null | undefined,
): {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  byline: string[];
  avatar?: HeroAvatar;
} {
  const updated = meta?.updatedAt ? new Date(meta.updatedAt) : null;
  const dated = updated && !Number.isNaN(updated.getTime()) ? updated : null;
  const fields = coverFields({
    frontMatter,
    name: meta?.name ?? "",
    ownerName: meta?.ownerName,
    publicationNumber: meta?.publicationNumber,
    exportDate: dated ?? new Date(0),
    locale: meta?.locale,
    timeZone: meta?.timeZone,
  });
  const label = fields.category ?? documentKind(frontMatter?.kind)?.label;
  const eyebrow = [label, fields.customer].filter(Boolean).join(" · ");
  const written =
    frontMatter?.version !== undefined || meta?.publicationNumber
      ? WEB_HERO_LABELS.version(fields.version)
      : fields.version;
  // The author is a person when it is the owner's name; free text (a company name) has no face.
  const person = Boolean(fields.author && fields.author === meta?.ownerName);
  return {
    ...(eyebrow ? { eyebrow } : {}),
    title: fields.title,
    ...(fields.subtitle ? { subtitle: fields.subtitle } : {}),
    ...(person
      ? { avatar: { name: fields.author!, subjectId: meta?.ownerId ?? null } }
      : {}),
    byline: [
      ...(fields.author ? [fields.author] : []),
      written,
      ...(dated ? [WEB_HERO_LABELS.updated(fields.date)] : []),
    ],
  };
}

interface WebBlockNode extends MarkdownNode {
  type: "atlasWebBlock";
  placement: WebPlacement;
  wideTrack?: string;
  /** DG-372: the block's track in a container with a lane, when it is the margin. */
  laneTrack?: "margin";
  /** DG-374: the block's track in a container with a lane, whatever it is (lane grouping). */
  laneLayoutTrack?: string;
  /** DG-378: an end matter part (`web-end-matter.ts`): no block id, no offset. */
  end?: EndPart;
  /** DG-378: a lane copy of notes: no block id, no offset, drawn only in an active lane stack. */
  copy?: true;
  /** DG-378: a heading's title, for its section link. */
  title?: string;
}

/**
 * DG-374 (RS-33 contract 2 section 4): a lane group, one wrapper around existing block wrappers:
 * the body blocks in the text column and, in one stack, the margin blocks beside them.
 * `conditional`: its lane holds only figures that may earn the lane by their size; the group
 * takes effect only once one of them does (`data-size="margin"`), else it draws no box.
 */
interface WebLaneGroupNode extends MarkdownNode {
  type: "atlasWebLaneGroup";
  /** The anchor's block id. */
  anchor: string;
  /** How many body blocks the group holds: its rows (`--atlas-lane-rows`). */
  rows: number;
  /** The role of its first block, for the space above it (`web-grid.css`). */
  role: string;
  conditional: boolean;
}

/** DG-374: the margin blocks of a lane group, stacked in the lane in their text order. */
interface WebLaneStackNode extends MarkdownNode {
  type: "atlasWebLaneStack";
}

/**
 * Each placement, the wide container's and the lane container's placement of the same block, by
 * text offset.
 */
type Placed = Map<
  number,
  [WebPlacement, WebPlacement | undefined, WebPlacement | undefined]
>;

function byOffset(
  placements: readonly WebPlacement[],
  wide: readonly WebPlacement[] | undefined,
  lane: readonly WebPlacement[] | undefined,
): Placed {
  const placed: Placed = new Map();
  placements.forEach((p, i) => placed.set(p.offset, [p, wide?.[i], lane?.[i]]));
  return placed;
}

/** DG-249: a hero as the Web view draws it; its children are its parts in `parts` order. */
export interface WebTitleAnchor {
  block: string;
  offset: number;
  title: string;
}

interface WebHeroNode extends MarkdownNode {
  type: "atlasWebHero";
  titleAnchor?: WebTitleAnchor;
  /** The synthesised hero's placement key (it has no text). */
  webOffset?: number;
  hero: {
    position: "main" | "sub";
    variant: string;
    align: "left" | "right";
    tone: HeroTone | null;
    eyebrow?: string;
    title?: string;
    subtitle?: string;
    byline?: string[];
    avatar?: HeroAvatar;
    lead: string[];
    links: HeroModel["links"];
  };
  /** Which children there are: picture, fill, heading, then the dek's nodes. A main hero's
   * heading is the body's first heading when it repeats the title: it is drawn as the title. */
  parts: { picture: boolean; background: boolean; heading: boolean };
}

/** An opening band's art as an editorial hero's lead picture: the band's tone under its piece. */
interface WebHeroArtNode extends MarkdownNode {
  type: "atlasWebHeroArt";
  src: string;
  at: string;
  tone: HeroTone;
}

/** Where a piece sits in the picture's frame: the corner or side its anchor names. */
const ART_POSITION: Record<string, string> = {
  "top-left": "left top",
  "top-right": "right top",
  "bottom-left": "left bottom",
  "bottom-right": "right bottom",
  "left-middle": "left center",
  "right-middle": "right center",
  top: "center top",
  bottom: "center bottom",
};

const isHeading = (node: MarkdownNode) =>
  node.type === "heading" || node.type === "atlasHeading";

/** A heading's words without a trailing `{#id}`, spaces collapsed. */
function headingText(node: MarkdownNode): string {
  const words = (n: MarkdownNode): string =>
    typeof n.value === "string"
      ? n.value
      : (n.children ?? []).map(words).join("");
  return words(node)
    .replace(/[ \t]*\{#[^{}]*\}$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wrap(nodes: readonly MarkdownNode[], placed: Placed): MarkdownNode[] {
  return nodes.map((node) => {
    const offset =
      (node as Partial<WebHeroNode>).webOffset ?? node.position?.start?.offset;
    const found = offset === undefined ? undefined : placed.get(offset);
    if (!found) return node;
    const [placement, wide, lane] = found;
    const children = placement.children ?? wide?.children;
    const inner =
      children && node.children
        ? {
            ...node,
            children: wrap(
              node.children,
              byOffset(
                children,
                wide?.children ?? placement.children,
                lane?.children,
              ),
            ),
          }
        : node;
    return {
      type: "atlasWebBlock",
      placement,
      ...(wide && wide.track !== placement.track
        ? { wideTrack: wide.track }
        : {}),
      ...(lane?.track === "margin" ? { laneTrack: "margin" } : {}),
      laneLayoutTrack: (lane ?? wide ?? placement).track,
      position: node.position,
      children: [inner],
    } as WebBlockNode;
  });
}

/**
 * DG-372: the footnotes list (`atlasFootnotes`, which `document-footnotes-extension.tsx` adds
 * after the body, with no place in the text) is the role table's `footnotes` block, wrapped like
 * any block. DG-378 (RS-33 contract 4 section 5): it is listed at the end on the text track at
 * every width; with a lane each note stands beside the block that refers to it instead
 * (`footnoteCopies`), so the list no longer takes the margin track. `offset` is the end of the
 * text, where the list is drawn.
 */
function wrapFootnotes(
  nodes: readonly MarkdownNode[],
  offset: number,
): MarkdownNode[] {
  const block: WebBlock = {
    id: "footnotes#0",
    role: "footnotes",
    offset,
    attributes: {},
    facts: {},
    marks: [],
    children: [],
  };
  return nodes.map((node) => {
    if (node.type !== "atlasFootnotes") return node;
    const [placement] = layoutWebBody([block]).placements;
    const [wide] = layoutWebBody([block], { wide: true }).placements;
    return {
      type: "atlasWebBlock",
      placement: placement!,
      ...(wide && wide.track !== placement!.track
        ? { wideTrack: wide.track }
        : {}),
      laneLayoutTrack: placement!.track,
      children: [node],
    } as WebBlockNode;
  });
}

/** Every block of the body by id, children included. */
function blocksById(blocks: readonly WebBlock[]): Map<string, WebBlock> {
  const out = new Map<string, WebBlock>();
  const visit = (list: readonly WebBlock[]) => {
    for (const b of list) {
      out.set(b.id, b);
      visit(b.children);
    }
  };
  visit(blocks);
  return out;
}

const isBlockNode = (node: MarkdownNode): node is WebBlockNode =>
  node.type === "atlasWebBlock";

/** A figure the author did not size: it may earn the lane by its drawn size (`sizeFigure`). */
const sizable = (node: WebBlockNode, byId: Map<string, WebBlock>): boolean => {
  if (!FIGURE_ROLES.has(node.placement.role)) return false;
  const block = byId.get(node.placement.block);
  return !block || !authorSized(block.attributes);
};

/**
 * DG-374 (RS-33 contract 2 section 4): the top level with its lane groups (`laneGroups`). A
 * margin block (an aside, a margin callout, the footnotes) and a figure the author did not size
 * take part; a figure is grouped as if it earned the lane, and its group takes effect only once
 * it does (`conditional`), so a figure that stays wide or on the body draws as before. A figure
 * next to a margin block on one anchor keeps its own track: the two never share a stack. A margin
 * block sent back to the body (`fallback`) stays outside every group, on the body track
 * (`web-grid.css`), keeping its `data-lane-track`. Nodes keep their order: a group
 * wraps a run of consecutive blocks, its stack the consecutive margin blocks inside it.
 */
function groupLanes(
  nodes: readonly MarkdownNode[],
  byId: Map<string, WebBlock>,
): MarkdownNode[] {
  const lanes: LaneBlock[] = [];
  const kind: ("static" | "figure" | null)[] = nodes.map((node) =>
    !isBlockNode(node)
      ? null
      : node.laneTrack === "margin"
        ? "static"
        : sizable(node, byId)
          ? "figure"
          : null,
  );
  // A figure right before or after a margin block keeps its own track (no mixed stacks).
  const speculative = kind.map(
    (k, i) =>
      k === "figure" && kind[i - 1] !== "static" && kind[i + 1] !== "static",
  );
  const idOf = (node: MarkdownNode, i: number) =>
    isBlockNode(node) ? node.placement.block : `node@${i}`;
  nodes.forEach((node, i) => {
    if (!isBlockNode(node)) {
      lanes.push({ id: idOf(node, i), track: "none" });
      return;
    }
    const role = node.placement.role;
    lanes.push({
      id: idOf(node, i),
      track:
        kind[i] === "static" || speculative[i]
          ? "margin"
          : (node.laneLayoutTrack ?? node.placement.track),
      ...(role === "heading" || role === "hero" ? { heading: true } : {}),
    });
  });
  // A margin block sent back (`fallback`) stays outside every group: on the body track.
  const { groups } = laneGroups(lanes);
  const at = new Map(nodes.map((node, i) => [idOf(node, i), i]));
  const out: MarkdownNode[] = [];
  let i = 0;
  const groupAt = new Map<number, (typeof groups)[number]>();
  for (const group of groups) {
    const members = [...group.lane, ...group.body].map((id) => at.get(id)!);
    groupAt.set(Math.min(...members), group);
  }
  while (i < nodes.length) {
    const group = groupAt.get(i);
    if (!group) {
      out.push(nodes[i]!);
      i += 1;
      continue;
    }
    const lane = new Set(group.lane);
    const members = [...group.lane, ...group.body].map((id) => at.get(id)!);
    const end = Math.max(...members);
    const children: MarkdownNode[] = [];
    let stack: WebLaneStackNode | null = null;
    for (let k = i; k <= end; k += 1) {
      const node = nodes[k]!;
      if (lane.has(idOf(node, k))) {
        if (!stack) {
          stack = { type: "atlasWebLaneStack", children: [] };
          children.push(stack);
        }
        stack.children!.push(node);
      } else children.push(node);
    }
    const first = nodes[i]!;
    out.push({
      type: "atlasWebLaneGroup",
      anchor: group.body[0]!,
      rows: group.body.length,
      role: isBlockNode(first) ? first.placement.role : "",
      conditional: group.lane.every((id) => kind[at.get(id)!] === "figure"),
      children,
    } as WebLaneGroupNode);
    i = end + 1;
  }
  return out;
}

const offsetOf = (node: MarkdownNode) => node.position?.start?.offset;
const structureOf = (node: MarkdownNode) =>
  node.type === "atlasStructure"
    ? (node as MarkdownNode & { block: StructureBlock }).block
    : null;
const toneOf = (value: string | undefined): HeroTone | null =>
  value && TONES.has(value) ? (value as HeroTone) : null;

/** The tree's top level with its heroes drawn (contract §2 P1-P3). */
function drawHeroes(
  nodes: readonly MarkdownNode[],
  body: WebBody,
  frontMatter: Record<string, unknown> | null,
  meta: WebHeroMeta | null | undefined,
  own: ContentArtwork,
): MarkdownNode[] {
  const blockAt = new Map(body.blocks.map((b) => [b.offset, b]));
  const blockOf = (node: MarkdownNode): WebBlock | undefined => {
    const at = offsetOf(node);
    return at === undefined ? undefined : blockAt.get(at);
  };
  const facts = heroText(frontMatter, meta);
  // P3: the opening band's lead leaves the band for the main hero's dek.
  let dek: MarkdownNode[] = [];
  let dekTone: HeroTone | null = null;
  let dekBackground: MarkdownNode | undefined;
  let dekArt: WebHeroArtNode | undefined;
  const opened: MarkdownNode[] = [];
  for (const node of nodes) {
    const band = structureOf(node);
    if (band?.name === "band" && blockOf(node)?.marks.includes("heroDek")) {
      const kids = node.children ?? [];
      const lead = kids.findIndex((k) => structureOf(k)?.name === "lead");
      if (lead >= 0) {
        dek = kids[lead]!.children ?? [];
        dekTone = toneOf(band.attributes.tone) ?? "dark";
        const rest = kids.filter((_, i) => i !== lead);
        if (
          rest.some(
            (k) => k.type !== "atlasDecoration" && k.type !== "atlasBackground",
          )
        ) {
          opened.push({ ...node, children: rest });
        } else {
          // Nothing but art is left: the picture fills the hero, the decoration markers stay.
          dekBackground = rest.find((k) => k.type === "atlasBackground");
          const art = rest.find((k) => k.type === "atlasDecoration") as
            | (MarkdownNode & {
                marker: { src: string; at: string } | null;
                attributes?: Readonly<Record<string, string | undefined>>;
              })
            | undefined;
          // DG-569: placed again among the pieces of the document's own design, as
          // `DecorationMarkerView` does, so one its theme adds is drawn and one it retires is not.
          const marker =
            own && art?.attributes
              ? decorationMarker(art.attributes, contentDesignPieces(own))
              : art?.marker;
          const src = marker ? resolveArtSource(marker.src, own) : null;
          if (marker && src)
            dekArt = {
              type: "atlasWebHeroArt",
              src,
              at: marker.at,
              tone: dekTone,
            };
          opened.push(...rest.filter((k) => k.type === "atlasDecoration"));
        }
        continue;
      }
    }
    opened.push(node);
  }
  // P1: a sub hero's heading is drawn inside it.
  const taken = new Set<number>();
  const headingAt = new Map<number, MarkdownNode>();
  for (const node of opened) {
    const block = blockOf(node);
    const heading =
      block?.role === "hero" && node.type === "atlasBrandBlock"
        ? block.facts.heading
        : undefined;
    if (heading !== undefined) taken.add(heading);
  }
  // The main hero's title: an authored main hero's, else the synthesised one's.
  const mainNode = opened.find((node) => {
    const block = blockOf(node);
    return (
      block?.role === "hero" &&
      node.type === "atlasBrandBlock" &&
      block.marks.includes("main")
    );
  });
  const firstHeading = opened.find(isHeading);
  // Explicit metadata wins. Otherwise a lone opening Markdown title is the document title,
  // even when the workspace uses a shorter name. Keep its node and anchors, drawing it once.
  const ownTitle =
    Boolean(meta?.name?.trim()) &&
    typeof frontMatter?.hero !== "string" &&
    body.synthesisedHero &&
    !(typeof frontMatter?.title === "string" && frontMatter.title.trim()) &&
    opened.find((node) => node.type !== "yaml") === firstHeading &&
    firstHeading?.depth === 1 &&
    opened.filter((node) => isHeading(node) && node.depth === 1).length === 1;
  if (ownTitle) facts.title = headingText(firstHeading);
  const mainTitle = mainNode
    ? (mainNode as MarkdownNode & { block: HeroModel }).block.title ||
      facts.title
    : body.synthesisedHero
      ? facts.title
      : undefined;
  const titleAt =
    firstHeading &&
    firstHeading.depth === 1 &&
    mainTitle !== undefined &&
    headingText(firstHeading) === mainTitle.replace(/\s+/g, " ").trim()
      ? offsetOf(firstHeading)
      : undefined;
  const titleHeading =
    titleAt !== undefined && !taken.has(titleAt) ? firstHeading : undefined;
  // Editorial: the opening band's picture, else its art on its tone, is the lead picture.
  const leadPicture: MarkdownNode | undefined =
    dekBackground?.children?.[0] ?? dekArt;
  const out: MarkdownNode[] = [];
  let splits = 0;
  const level = new Map<number, number>();
  const heroOf = (
    node: MarkdownNode,
    block: WebBlock,
    heading: MarkdownNode | undefined,
    number: number,
  ): WebHeroNode => {
    const model = (node as MarkdownNode & { block: HeroModel }).block;
    const main = block.marks.includes("main");
    const variant =
      block.marks.find((m) => VARIANTS.has(m)) ??
      (main ? "editorial" : "split");
    const written = block.attributes.align;
    const align =
      written === "left" || written === "right"
        ? written
        : !main && variant === "split" && splits % 2 === 1
          ? "right"
          : "left";
    if (!main && variant === "split") splits += 1;
    const tone =
      toneOf(block.attributes.tone) ??
      (main && variant !== "editorial" ? dekTone : null) ??
      (variant === "cover" ? "dark" : null);
    const own = main ? dek : [];
    const lead =
      main && variant === "editorial" && !model.picture
        ? leadPicture
        : undefined;
    const fill =
      main && !model.background && variant !== "editorial"
        ? dekBackground
        : undefined;
    const drawnHeading = main ? titleHeading : heading;
    return {
      type: "atlasWebHero",
      position: node.position,
      hero: {
        position: main ? "main" : "sub",
        variant,
        align,
        tone,
        ...(main
          ? {
              eyebrow: facts.eyebrow,
              title: model.title || facts.title,
              subtitle: model.subtitle || facts.subtitle,
              byline: facts.byline,
              avatar: facts.avatar,
            }
          : {
              eyebrow: heading ? String(number).padStart(2, "0") : undefined,
              title: heading ? undefined : model.title,
              subtitle: model.subtitle || undefined,
            }),
        lead: model.lead,
        links: model.links,
      },
      parts: {
        picture: Boolean(model.picture) || Boolean(lead),
        background: Boolean(model.background) || Boolean(fill),
        heading: Boolean(drawnHeading),
      },
      children: [
        ...(lead ? [lead] : []),
        ...(node.children ?? []),
        ...(fill ? [fill] : []),
        ...(drawnHeading ? [drawnHeading] : []),
        ...own,
      ],
    };
  };
  for (const node of opened) {
    const at = offsetOf(node);
    if (node === titleHeading) continue;
    if (isHeading(node)) {
      const depth = node.depth ?? 0;
      level.set(depth, (level.get(depth) ?? 0) + 1);
      if (at !== undefined && taken.has(at)) {
        headingAt.set(at, node);
        continue;
      }
    }
    const block = blockOf(node);
    if (block?.role === "hero" && node.type === "atlasBrandBlock") {
      const headingOffset = block.facts.heading;
      const heading =
        headingOffset === undefined ? undefined : headingAt.get(headingOffset);
      out.push(
        heroOf(node, block, heading, level.get(heading?.depth ?? 0) ?? 0),
      );
      continue;
    }
    out.push(node);
  }
  // P2: a body without a main hero opens with one drawn from the front matter.
  const synthesised = body.synthesisedHero;
  if (synthesised) {
    const variant =
      synthesised.marks.find((m) => VARIANTS.has(m)) ?? "editorial";
    const sourceHeading = titleHeading ? blockOf(titleHeading) : undefined;
    const hero: WebHeroNode = {
      type: "atlasWebHero",
      titleAnchor: sourceHeading?.id.startsWith("heading ")
        ? {
            block: sourceHeading.id,
            offset: sourceHeading.offset,
            title: headingText(titleHeading!),
          }
        : undefined,
      webOffset: synthesised.offset,
      hero: {
        position: "main",
        variant,
        align: "left",
        tone:
          (variant !== "editorial" ? dekTone : null) ??
          (variant === "cover" ? "dark" : null),
        ...facts,
        lead: [],
        links: [],
      },
      parts: {
        picture: variant === "editorial" && Boolean(leadPicture),
        background: variant !== "editorial" && Boolean(dekBackground),
        heading: Boolean(titleHeading),
      },
      children: [
        ...(variant === "editorial" && leadPicture ? [leadPicture] : []),
        ...(variant !== "editorial" && dekBackground ? [dekBackground] : []),
        ...(titleHeading ? [titleHeading] : []),
        ...dek,
      ],
    };
    const first = out.findIndex((n) => n.type !== "yaml");
    out.splice(first < 0 ? out.length : first, 0, hero);
  }
  return out;
}

/**
 * The Web presentation of `text` (the text the renderer is given, front matter included);
 * `meta` is what a synthesised main hero reads from the page. DG-569: `own` is the artwork of the
 * document's design, which the hero's picture resolves through first.
 */
export function webLayoutExtension(
  text: string,
  meta?: WebHeroMeta | null,
  own?: ContentArtwork,
): MarkdownExtension {
  return layoutExtension(text, meta, readWebBody, true, own);
}

/**
 * The Web layout of an included text (contract §5: `include` is `inherit`, the included body is
 * laid out by the same table). It is no page of its own: no main hero is drawn from its front
 * matter and its opening band keeps its lead.
 */
export function includedWebLayoutExtension(text: string): MarkdownExtension {
  return layoutExtension(text, null, (shown) => {
    const body = readWebBody(shown);
    return {
      ...body,
      heroSynthesised: false,
      synthesisedHero: null,
      blocks: body.blocks.map((block) =>
        block.marks.includes("heroDek")
          ? { ...block, marks: block.marks.filter((m) => m !== "heroDek") }
          : block,
      ),
    };
  });
}

/** A heading block's title, for its section link (`headingText`). */
function titled(nodes: MarkdownNode[]): MarkdownNode[] {
  return nodes.map((node) => {
    if (!isBlockNode(node) || node.placement.role !== "heading") return node;
    const heading = node.children?.[0];
    return heading && isHeading(heading)
      ? { ...node, title: headingText(heading) }
      : node;
  });
}

function layoutExtension(
  text: string,
  meta: WebHeroMeta | null | undefined,
  read: (text: string) => WebBody,
  /** DG-378: the page's own text (its end matter, its section links); an include is not. */
  page = false,
  own: ContentArtwork = null,
): MarkdownExtension {
  return {
    transform: (tree) => {
      const body = read(text);
      const blocks = body.synthesisedHero
        ? [body.synthesisedHero, ...body.blocks]
        : body.blocks;
      const narrow = layoutWebBody(blocks);
      const wide = layoutWebBody(blocks, { wide: true });
      // DG-372: only the margin blocks of this layout are drawn from it (`data-lane-track`).
      const lane = layoutWebBody(blocks, { wide: true, lane: true });
      const frontMatter = readFrontMatter(text).value;
      // DG-378: each note beside the block that refers to it, then a page's end matter.
      const wrapped = footnoteCopies(
        titled(
          wrap(
            drawHeroes(tree.children ?? [], body, frontMatter, meta, own),
            byOffset(narrow.placements, wide.placements, lane.placements),
          ),
        ),
      );
      const arranged = page ? arrangeEndMatter(wrapped, text.length) : wrapped;
      return {
        ...tree,
        children: groupLanes(
          wrapFootnotes(arranged, text.length),
          blocksById(blocks),
        ),
      };
    },
    headingBase: 2,
    nodes: {
      atlasWebHero: (node, children, key) => {
        const { hero, parts } = node as WebHeroNode;
        const drawn: ReactNode[] = Array.isArray(children)
          ? children
          : children == null
            ? []
            : [children];
        let i = 0;
        const picture = parts.picture ? drawn[i++] : undefined;
        const background = parts.background ? drawn[i++] : undefined;
        const heading = parts.heading ? drawn[i++] : undefined;
        const rest = drawn.slice(i);
        const dek =
          hero.lead.length || rest.length ? (
            <>
              {hero.lead.map((paragraph, j) => (
                <p key={`lead-${j}`}>{paragraph}</p>
              ))}
              {rest}
            </>
          ) : undefined;
        return (
          <DocumentHero
            key={key}
            {...hero}
            heading={heading}
            dek={dek}
            picture={picture}
            background={background}
          />
        );
      },
      atlasWebHeroArt: (node, _children, key) => {
        const art = node as WebHeroArtNode;
        return (
          <div
            key={key}
            data-slot="atlas-web-hero-art"
            data-tone={art.tone}
            style={
              { "--atlas-band-fill": HERO_FILLS[art.tone] } as CSSProperties
            }
          >
            <img
              src={art.src}
              alt=""
              style={{ objectPosition: ART_POSITION[art.at] ?? "center" }}
            />
          </div>
        );
      },
      atlasWebLaneGroup: (node, children) => {
        const group = node as WebLaneGroupNode;
        // Keyed by its anchor block, like the blocks (`atlasWebBlock`).
        return (
          <div
            key={`lane:${group.anchor}`}
            data-web-lane-group={group.anchor}
            data-role={group.role || undefined}
            data-conditional={group.conditional ? "" : undefined}
            style={{ "--atlas-lane-rows": group.rows } as CSSProperties}
          >
            {children}
          </div>
        );
      },
      atlasWebLaneStack: (_node, children, key) => (
        <div key={key} data-web-lane-stack="">
          {children}
        </div>
      ),
      atlasWebFootnoteRef: (node, children, key) => {
        const { number, occurrence, scope } = node as MarkdownNode & {
          number: number;
          occurrence: number;
          scope: string;
        };
        return (
          <WebFootnoteRef
            key={key}
            number={number}
            occurrence={occurrence}
            scope={scope}
          >
            {children}
          </WebFootnoteRef>
        );
      },
      atlasWebFootnoteMark: (node, _children, key) => (
        <WebFootnoteMark
          key={key}
          number={(node as MarkdownNode & { number: number }).number}
        />
      ),
      atlasWebFootnoteCopy: (_node, children, key) => (
        <WebFootnoteCopy key={key}>{children}</WebFootnoteCopy>
      ),
      atlasWebFootnoteCopyItem: (node, children, key) => {
        const { number, scope } = node as MarkdownNode & {
          number: number;
          scope: string;
        };
        return (
          <WebFootnoteCopyItem key={key} number={number} scope={scope}>
            {children}
          </WebFootnoteCopyItem>
        );
      },
      atlasFootnotes: (node, children, key) => (
        <WebNotes
          key={key}
          end={Boolean(
            (node as MarkdownNode & { endNotes?: boolean }).endNotes,
          )}
        >
          {children}
        </WebNotes>
      ),
      atlasWebEnd: (node, _children, key) => (
        <WebEnd
          key={key}
          part={(node as MarkdownNode & { part: string }).part}
        />
      ),
      atlasWebBlock: (node, children) => {
        const { placement, wideTrack, laneTrack, end, copy, title } =
          node as WebBlockNode;
        // DG-378: a section link beside a page's heading that has an id (`heading <id>`).
        const section =
          page && title !== undefined && placement.block.startsWith("heading ")
            ? placement.block.slice("heading ".length)
            : null;
        // DG-378: an end part and a lane copy are no authored block: no id, no offset.
        const authored = !end && !copy;
        // Keyed by its block, never by its place: a node drawn before it later (the main hero,
        // once the page's name is known) must not hand this block another block's wrapper.
        return (
          <WebBlockView
            key={placement.block}
            block={placement.block}
            sizes={FIGURE_ROLES.has(placement.role)}
            data-web-block={authored ? placement.block : undefined}
            data-offset={authored ? placement.offset : undefined}
            data-web-end={end}
            data-web-footnote-copy={copy ? "" : undefined}
            copy={copy === true}
            data-role={placement.role}
            data-track={placement.track}
            data-wide-track={wideTrack}
            data-lane-track={laneTrack}
            data-rule={placement.rule}
            data-flags={placement.flags.join(" ") || undefined}
            data-gap={placement.gap ? "" : undefined}
          >
            {placement.flags.includes("long") ? (
              <WebBandFormContext.Provider value="tinted">
                {children}
              </WebBandFormContext.Provider>
            ) : (
              children
            )}
            {section !== null ? (
              <WebHeadingAnchor id={section} title={title ?? ""} />
            ) : null}
          </WebBlockView>
        );
      },
    },
  };
}

/**
 * DG-374: a block wrapper. A block that is a figure takes the size class its figure reports
 * (`data-size`, RS-33 contract 2 section 2), which the grid reads; every block tells the figures
 * inside it that they stand in the Web presentation (`WebBlockContext`).
 */
function WebBlockView({
  block,
  sizes,
  children,
  copy = false,
  ...data
}: {
  block: string;
  sizes: boolean;
  children?: ReactNode;
  /** DG-378: a lane copy of notes, which the end list already gives assistive technology. */
  copy?: boolean;
} & Record<`data-${string}`, string | number | undefined>) {
  const [size, setSize] = useState<FigureTrack | null>(null);
  const role = String(data["data-role"] ?? "");
  const value = useMemo<WebBlockFigure>(
    () => (sizes ? { block, role, size: setSize } : { block, role }),
    [block, role, sizes],
  );
  return (
    <div
      {...data}
      data-size={size ?? undefined}
      aria-hidden={copy ? true : undefined}
    >
      <WebBlockContext.Provider value={value}>
        {children}
      </WebBlockContext.Provider>
    </div>
  );
}
