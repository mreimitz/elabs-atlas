/**
 * DG-137 D7a: the status placeholders of a document's embed directives, as a pure model. From the
 * document text and the resolved references of that text (`DocumentReferences`, or null while
 * they load or after a failure) it lists one entry per embed directive, keyed by the directive's
 * text offset. A resolved embed is used only when it points at the same directive (its index into
 * the parsed directives) and names the same reference; otherwise the directive is `unresolved`,
 * so stale references can never put one part's status on another directive. Only published,
 * draft and withdrawn entries carry part data (title, kind, changed flag, and since DG-138 the
 * part's identity and the directive's figure attributes); every other state carries none at
 * all, even when a malformed response sends a target. DG-177: a catalog entry also carries its
 * directive's own attributes (title, caption, width, align), which are document text.
 *
 * DG-138 step 7: override containers (`:::diagram`, `:::story`, `:::element`, `:::catalog`) are
 * listed too (`container: true`, with the resolved `override` check for a part), an embed the
 * grammar marks internal carries `internal: true`, and `documentBodyModel` also lists the
 * `:::internal` blocks. An entry carries neither key when it is not a container or not internal.
 * `documentBodyModel` also gives where each override container and `:::internal` block ends as
 * the Atlas grammar closes it (a `:::` line closes the innermost open container), so the preview
 * can nest its Markdown tree the same way.
 *
 * DG-142: a published, draft or withdrawn entry also carries the resolver's nested embeds of its
 * part (an included document's own directives) and, when the target has them, the included
 * document's owner's display name and publication number for the provenance card. A restricted
 * part keeps only its status, as before.
 */
import {
  isFigureHero,
  isFigureStyle,
  type FigureHero,
  type FigureStyle,
} from "../illustration/figure/display.mjs";
import {
  EMBED_DIRECTIVES,
  decodeDirectiveValue,
  documentBodyStart,
  parseDocumentBody,
  type EmbedDirectiveName as ServerEmbedName,
} from "../../server/managed/document-references.mjs";
import type { BoardScope } from "../spec/whiteboard-embed-scope.mjs";
import type { FigureLook } from "./figures/figure-renderer";
import {
  ManagedResponseError,
  PLAIN_TEXT,
  parseStalePins,
  type StalePin,
} from "./guards";

/**
 * An embed directive's name. DG-261: `project` (a project file's card or name) and DG-258:
 * `product` (a product's card, icon or name) are in the server's `EMBED_DIRECTIVES` at run time;
 * its declared type does not list them yet. DG-224: `scene` and `section` (story parts) likewise.
 * DG-224 (API 1.19.0): `slide`, a story's `::slide{ref= n=}`, only in a story's references.
 */
export type EmbedDirectiveName =
  | ServerEmbedName
  | "project"
  | "product"
  | "scene"
  | "section"
  | "slide"
  // DG-554: a saved chart drawn in place (`::chart-asset`).
  | "chart-asset"
  // DG-540: a board, or the part of it its `scope` names (`::whiteboard`).
  | "whiteboard";

export type EmbedStatus =
  | "published"
  | "draft"
  | "withdrawn"
  | "restricted"
  | "cycle"
  | "too-deep"
  | "over-budget";
export type EmbedState = EmbedStatus | "catalog" | "unresolved";
export type EmbedView = "live" | "pinned" | "approved";
export type PublicationView = "live" | "approved";
export type RevisionView = "live" | "pinned";

export interface ResolvedEmbedTarget {
  documentId: string;
  kind:
    | "diagram"
    | "component"
    | "catalog-entry"
    | "doc"
    | "project"
    | "product"
    | "story"
    // DG-554: a ::chart-asset's chart.
    | "chart"
    // DG-540: a ::whiteboard's board.
    | "whiteboard";
  title: string;
  revisionId: string;
  publicationId: string | null;
  /** DG-596: the day a publication was published (a date serial): `TODAY()` in its body. */
  today?: number;
  changedSinceApproval?: boolean;
  /** DG-142: the included document's owner; only for a readable `doc` include. */
  owner?: { id: string; displayName: string };
  /** DG-142: the number of `publicationId`; only for a readable `doc` include with a publication. */
  publicationNumber?: number;
}
export interface ResolvedEmbed {
  directive: number;
  name: EmbedDirectiveName;
  reference: string;
  /** DG-224: on a `slide` entry only, the slide number its `::slide` names ("1" when absent). */
  n?: string;
  status: EmbedStatus;
  target?: ResolvedEmbedTarget;
  /**
   * DG-258: on a resolved `::include{part=documentation}` of a product, the product; `target` is
   * then its documentation document, included whole.
   */
  via?: { documentId: string; kind: "product" };
  /** DG-138: present for a resolved override container (`:::diagram`, `:::story`, `:::element`). */
  override?: {
    sourceChanged: boolean;
    basisRevisionId?: string;
    basisPublicationId?: string;
  };
  embeds?: ResolvedEmbed[];
  /** DG-145: present with `embeds` (an include of a resolved document): its text's `ws/` images. */
  images?: ResolvedImage[];
  /**
   * DG-224: on a published, draft or withdrawn `::scene`, `::section` or `::slide` of a story, the scenes
   * the part shows for this reader (see `StoryPartScene`); `moreScenes` counts those past 60.
   */
  scenes?: StoryPartScene[];
  moreScenes?: number;
  /**
   * DG-540: on a readable `::whiteboard` entry whose directive names a scope, the scope as
   * written and whether the revision it resolves to still has that part.
   */
  scope?: { value: string; found: boolean };
}

/** DG-224: the scene types of a story (server/managed/story-resolution.mjs). */
export const STORY_SCENE_TYPES = [
  "slide",
  "diagram",
  "illustration",
  "chart",
  "whiteboard",
  "document-excerpt",
  "image",
  "demo",
  "video",
] as const;
export type StorySceneType = (typeof STORY_SCENE_TYPES)[number];
/** DG-224: the statuses of a scene a reader may not see (the DG-288 placeholder). */
export const STORY_PLACEHOLDER_STATUSES = [
  "restricted",
  "withdrawn",
  "missing",
  "cycle",
  "too-deep",
  "over-budget",
] as const;
/**
 * DG-224 (`ResolvedEmbed.scenes` items): a readable scene carries what its thumbnail needs; any
 * other is exactly the DG-288 placeholder (its key, status and the story author's fallback),
 * nothing of the unreadable target.
 */
export type StoryPartScene =
  | {
      id: string;
      status: "ok";
      type: StorySceneType;
      title: string;
      documentId: string;
      revisionId: string;
      publicationId?: string;
      revisionKind: "draft" | "publication";
    }
  | {
      id: string;
      status: (typeof STORY_PLACEHOLDER_STATUSES)[number];
      fallback: string;
    };
export interface DocumentReferences {
  view: EmbedView;
  documentId: string;
  revisionId: string;
  publicationId: string | null;
  /** DG-596: the day a publication was published (a date serial): `TODAY()` in its body. */
  today?: number;
  changedSinceApproval: number;
  embeds: ResolvedEmbed[];
  /**
   * DG-145: the text's Markdown images with a `ws/` destination, one per distinct target in order
   * of first use. `parseDocumentReferences` always sets it (an empty list when the answer has none).
   */
  images?: ResolvedImage[];
  /**
   * DG-469: for a person who may save the document only, each `ws/` pin of this revision whose
   * target's current readable head is another revision. Absent for anyone else; a target they
   * cannot read never has a row.
   */
  stalePins?: StalePin[];
}

/** DG-145: a resolved image's status; restricted and over-budget carry nothing else. */
export type ImageStatus =
  "published" | "draft" | "withdrawn" | "restricted" | "over-budget";
/** DG-145: an image's `ResolvedEmbedTarget`: kind image, never an owner or publication number. */
export interface ResolvedImageTarget {
  documentId: string;
  kind: "image";
  title: string;
  revisionId: string;
  publicationId: string | null;
  changedSinceApproval?: boolean;
}
/** DG-145: the image object of a readable Image asset and its descriptor's text fields. */
export interface ResolvedImageObject {
  assetId: string;
  contentType: string;
  title?: string;
  alt?: string;
  caption?: string;
  credit?: string;
}
/**
 * DG-145 (`ResolvedImage`): published, draft and withdrawn carry `target` (kind image) and `image`;
 * restricted and over-budget only `reference` and `status`. Bytes: published and withdrawn through
 * `/api/v1/publications/{target.publicationId}/assets/{image.assetId}/content`, a draft through
 * `/api/v1/assets/{image.assetId}/content?revisionId={target.revisionId}`.
 */
export type ResolvedImage =
  | {
      reference: string;
      status: "published" | "draft" | "withdrawn";
      target: ResolvedImageTarget;
      image: ResolvedImageObject;
    }
  | { reference: string; status: "restricted" | "over-budget" };

/** What a placeholder may show of a part: nothing else leaves the model. */
export interface EmbedPart {
  title: string;
  kind: ResolvedEmbedTarget["kind"];
  changedSinceApproval: boolean;
  /** DG-142: the included document's owner's display name; only when the target carries one. */
  owner?: string;
  /** DG-142: the included publication's number; only when the target carries one. */
  publicationNumber?: number;
}
/**
 * DG-138: which part a figure draws, fetched through the existing snapshot reads (the
 * publication's when `publicationId` is set, else the revision's), authorized as they are.
 */
export interface EmbedPartIdentity {
  documentId: string;
  revisionId: string;
  publicationId: string | null;
}
/**
 * DG-138: the directive's own attributes a figure needs, from the document text. Only valid
 * values are kept (the parser reports the others); an empty caption counts as none.
 */
export interface EmbedAttributes {
  lens?: "technical" | "visual";
  /** As written, with `&quot;`, `&amp;`, `&lt;`, `&gt;`, `&apos;` and numeric references decoded. */
  caption?: string;
  /** CSS pixels, 1–10000: the figure's maximum height. */
  height?: number;
  /** DG-161: the figure's framing as written (`figures/framing.ts` reads them). */
  width?: string;
  align?: string;
  crop?: string;
  /**
   * DG-167: `card` draws the figure on a card. DG-467: a diagram also takes `none` and `plain`
   * (`figures/diagram-frame.ts`); the parser refuses those on every other directive, and their
   * figures read `card` alone. Anything else is dropped.
   */
  frame?: "none" | "plain" | "card";
  /** DG-177: the reference's own title and description, shown above it (decoded, trimmed). */
  title?: string;
  description?: string;
  /** DG-177: the look of a drawn diagram or story step, when one is written (else `CLEAN_LOOK`). */
  look?: FigureLook;
  /**
   * Owner request 2026-10-19: `details=false`, the reference shows no hover card (its name and
   * link); absent, it shows one.
   */
  details?: false;
  /**
   * DG-476: `figurestyle` and `figurehero`, a figure model's display over the file's own
   * (`resolveDisplay`); a diagram that is no figure model ignores them.
   */
  figureStyle?: FigureStyle;
  figureHero?: FigureHero;
  /** A story step id (`st-…`). */
  step?: string;
  /** An authored element id, dot-qualified. */
  node?: string;
  /** DG-138 step 7: `::include{part=…}`, the part of the target included (`documentation`). */
  part?: string;
  /**
   * DG-138 step 7: `::include{section=…}`, a heading id (drawn by DG-142, a placeholder here);
   * DG-224: `::section{section=…}`, a section id of the story.
   */
  section?: string;
  /** DG-224: `::scene{scene=…}`, a scene id of the story. */
  scene?: string;
  /** DG-540: `::whiteboard{scope=…}`, the part of the board shown; absent: the whole board. */
  boardScope?: BoardScope;
  /**
   * DG-185: `::include{heading=false}`, a whole document placed without its title heading;
   * DG-562: `::chart-asset{heading=false}`, a chart placed without its headline and subheader.
   */
  heading?: false;
  /** Owner request 2026-10-21: `::include{newpage=…}`, whether it starts on a new page. */
  newpage?: boolean;
  /**
   * DG-261: `::project{show=…}`, the project's card (the default) or its name; DG-258:
   * `::product{show=…}` also its icon.
   */
  show?: "card" | "icon" | "name";
}
export type { FigureLook };

/** DG-177: the attributes of a figure's look. */
export const LOOK_KEYS = ["background", "dots", "titlecard", "legend"] as const;

/** DG-177: the clean drawing, what a reference shows when it writes no look. */
export const CLEAN_LOOK: FigureLook = {
  background: false,
  dots: false,
  titleCard: false,
  legend: false,
};

/**
 * DG-177: the look a directive writes. Every flag is off unless written (`background=color`,
 * `dots=true`, `titlecard=true`, `legend=true`): the clean drawing.
 */
export function lookOf(
  attributes: Record<string, string | undefined>,
): FigureLook {
  return {
    background: attributes.background === "color",
    dots: attributes.dots === "true",
    titleCard: attributes.titlecard === "true",
    legend: attributes.legend === "true",
  };
}

/** DG-138 step 7: a resolved override container's source check (`ResolvedEmbed.override`). */
export type EmbedOverride = NonNullable<ResolvedEmbed["override"]>;
export interface EmbedEntry {
  /** Offset of the directive's first colon in the whole text. */
  offset: number;
  directive: EmbedDirectiveName;
  state: EmbedState;
  /** The `catalog/…` reference as written; present only for the `catalog` state. */
  reference?: string;
  /** Present only for published, draft and withdrawn. */
  target?: EmbedPart;
  /** DG-138: present only for published, draft and withdrawn. */
  part?: EmbedPartIdentity;
  /**
   * DG-138: present only for published, draft and withdrawn; DG-177 also for catalog (its
   * title, caption, width, align and details).
   */
  attributes?: EmbedAttributes;
  /** DG-138 step 7: a container (override) form, `:::name` … `:::`; its body replaces source text. */
  container?: true;
  /**
   * DG-138 step 7: the grammar's internal flag (`internal=true`, or inside `:::internal` or an
   * internal container). Every hosted reader is internal today: it marks, never hides.
   */
  internal?: true;
  /** DG-138 step 7: the server's source check of an override; only for published, draft, withdrawn. */
  override?: EmbedOverride;
  /**
   * DG-142: the resolver's nested embeds of the part (an included document's own directives,
   * `directive` an index into that document's whole text); only for published, draft and
   * withdrawn, and only when the resolver sent them.
   */
  embeds?: readonly ResolvedEmbed[];
  /**
   * DG-145: the resolver's `ws/` image entries of the included document's text; only with
   * `embeds`. One list per resolver answer, so its identity is stable while the answer is.
   */
  images?: ResolvedImage[];
  /**
   * DG-224: a story part's scenes (`::scene`, `::section`), only for published, draft and
   * withdrawn, and only when the resolver sent them; `moreScenes` with them.
   */
  scenes?: readonly StoryPartScene[];
  moreScenes?: number;
  /**
   * DG-142: which of `section=` and `part=` the directive writes, valid or not (`attributes`
   * keeps only valid values, so a rejected `section=Intro` is not there). Only for published,
   * draft and withdrawn, and only when one is written: an include with a written but invalid
   * section names no section, so it shows its note and reads nothing, never the whole document.
   */
  written?: { section?: true; part?: true };
}

/**
 * DG-208: what an embed's drawn group (`data-slot="document-embed"`) says about the directive it
 * draws, for the read view's comments: its name, its offset in the text it is written in, and
 * the part it draws. Attributes only: nothing styles them.
 */
export function embedDataProps(entry: EmbedEntry): {
  "data-embed-directive": string;
  "data-embed-offset": number;
  "data-embed-document"?: string;
} {
  return {
    "data-embed-directive": entry.directive,
    "data-embed-offset": entry.offset,
    ...(entry.part?.documentId
      ? { "data-embed-document": entry.part.documentId }
      : {}),
  };
}

/**
 * DG-159: a structure directive of the body (no part of its own): a page break, a grid, a column;
 * DG-161 a framed picture; DG-167 a whitepaper block (`blocks/whitepaper-blocks.tsx`); DG-250 a
 * question-and-answer block (`blocks/faq-block.tsx`); DG-252 a gallery (`blocks/gallery-block.tsx`).
 */
export interface StructureBlock {
  name: (typeof STRUCTURE_DIRECTIVES)[number];
  attributes: Record<string, string>;
}

/**
 * The structure directive names the body model lists (`StructureBlock.name`). Every one but
 * `pagebreak`, `space` and `image` is a container; `image` is DG-161, the whitepaper blocks
 * DG-167, `space` (one line of space) the owner request of 2026-10-21.
 */
export const STRUCTURE_DIRECTIVES = [
  "pagebreak",
  "space",
  "contents",
  "columns",
  "column",
  "image",
  "callout",
  "quote",
  "features",
  "feature",
  "steps",
  "band",
  "lead",
  "cta",
  "faq",
  "gallery",
  // DG-253: a side note, drawn as a note in the text column.
  "aside",
] as const;

/** The structure directives written as one `::name` line. */
export const LEAF_STRUCTURES = [
  "pagebreak",
  "space",
  "image",
  "contents",
] as const;

/**
 * DG-374: what a `ws/` embed directive asks for, as its own text writes it: the
 * reference and the directive's attributes (document text, never part data). Known before the
 * references answer, so the Web presentation can keep a figure's frame and box from its first
 * render (`document-embed.tsx`).
 */
export interface EmbedRequest {
  ref: string;
  attributes: EmbedAttributes;
}

/** DG-138 step 7: a document body's embeds and the offsets of its `:::internal` blocks. */
export interface DocumentBodyModel {
  embeds: EmbedEntry[];
  /** DG-374: each `ws/` embed directive's request, by its offset (`EmbedRequest`). */
  requests: Map<number, EmbedRequest>;
  /** The first colon of each `:::internal` block, in the whole text. */
  internalBlocks: number[];
  /** DG-159: each structure directive, keyed by its first colon in the whole text. */
  structure: Map<number, StructureBlock>;
  /**
   * Each override container's and `:::internal` block's extent in the whole text, keyed by its
   * first colon: the end of its closing `:::` line, or the end of the text when it is not closed.
   */
  containerEnds: Map<number, number>;
  /** DG-250: each question of a `:::faq` (a heading inside it), its id keyed by its first `#`. */
  faqQuestions: Map<number, string | null>;
}

const MAX_FIGURE_HEIGHT = 10000;
/** Decodes the character references a directive value may use for characters it cannot hold. */
export const decodeValue = decodeDirectiveValue;

/** A directive as `figureAttributes` and `resolvedEmbedEntry` read it: its attributes as written. */
export interface WrittenDirective {
  attributes: Record<string, string>;
  fragment?: {
    step?: string;
    node?: string;
    part?: string;
    section?: string;
    scene?: string;
    scope?: BoardScope;
  };
  container?: boolean;
}

/**
 * The attributes a figure takes from a directive as written. DG-165: a diagram view block's
 * fields go through here too, so it applies them exactly as `::diagram` does.
 */
export function figureAttributes(directive: WrittenDirective): EmbedAttributes {
  const {
    lens,
    caption,
    height,
    width,
    align,
    crop,
    frame,
    title,
    description,
  } = directive.attributes;
  const out: EmbedAttributes = {};
  // DG-177: the reference's own text, and the look of its drawing.
  const text = (value: string | undefined) =>
    value === undefined ? "" : decodeValue(value).trim();
  if (text(title)) out.title = text(title);
  if (text(description)) out.description = text(description);
  if (LOOK_KEYS.some((key) => directive.attributes[key] !== undefined))
    out.look = lookOf(directive.attributes);
  if (directive.attributes.details === "false") out.details = false;
  if (directive.attributes.heading === "false") out.heading = false;
  if (directive.attributes.newpage === "true") out.newpage = true;
  if (directive.attributes.newpage === "false") out.newpage = false;
  if (lens === "technical" || lens === "visual") out.lens = lens;
  const { figurestyle, figurehero } = directive.attributes;
  if (isFigureStyle(figurestyle)) out.figureStyle = figurestyle;
  if (isFigureHero(figurehero)) out.figureHero = figurehero;
  const { show } = directive.attributes;
  // The parser keeps only the values the directive takes (`icon` only on ::product).
  if (show === "card" || show === "icon" || show === "name") out.show = show;
  // DG-161: the framing, kept as written; `framingOf` validates when the figure is drawn.
  if (width !== undefined) out.width = width;
  if (align !== undefined) out.align = align;
  if (crop !== undefined) out.crop = crop;
  if (frame === "card" || frame === "none" || frame === "plain")
    out.frame = frame;
  if (caption !== undefined) {
    const text = decodeValue(caption).trim();
    if (text) out.caption = text;
  }
  if (height !== undefined && /^[0-9]{1,9}$/.test(height)) {
    const px = Number(height);
    if (px >= 1 && px <= MAX_FIGURE_HEIGHT) out.height = px;
  }
  if (directive.fragment?.step) out.step = directive.fragment.step;
  if (directive.fragment?.node) out.node = directive.fragment.node;
  if (directive.fragment?.part) out.part = directive.fragment.part;
  if (directive.fragment?.section) out.section = directive.fragment.section;
  if (directive.fragment?.scene) out.scene = directive.fragment.scene;
  if (directive.fragment?.scope) out.boardScope = directive.fragment.scope;
  return out;
}

/** DG-258: `attributes` without `part`. */
function withoutPart<T extends { part?: unknown }>(attributes: T): T {
  const { part: _part, ...rest } = attributes;
  return rest as T;
}

/** DG-142: the `section=` / `part=` attributes written, whatever their value. */
function writtenAttributes(attributes: Record<string, string>): {
  written?: NonNullable<EmbedEntry["written"]>;
} {
  const section = Object.hasOwn(attributes, "section");
  const part = Object.hasOwn(attributes, "part");
  return section || part
    ? {
        written: {
          ...(section ? { section: true as const } : {}),
          ...(part ? { part: true as const } : {}),
        },
      }
    : {};
}

const TARGET_STATES: ReadonlySet<string> = new Set([
  "published",
  "draft",
  "withdrawn",
]);
const BARE_STATES: ReadonlySet<string> = new Set([
  "restricted",
  "cycle",
  "too-deep",
  "over-budget",
]);

/** The directives that have an override (container) form. */
const OVERRIDE_CONTAINERS: ReadonlySet<string> = new Set([
  "diagram",
  "story",
  "element",
  "catalog",
]);

export function documentEmbeds(
  text: string,
  references: DocumentReferences | null | undefined,
): EmbedEntry[] {
  return documentBodyModel(text, references).embeds;
}

export function documentBodyModel(
  text: string,
  references: DocumentReferences | null | undefined,
): DocumentBodyModel {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const out: EmbedEntry[] = [];
  const requests = new Map<number, EmbedRequest>();
  const internalBlocks: number[] = [];
  const containerEnds = new Map<number, number>();
  const structure = new Map<number, StructureBlock>();
  parsed.directives.forEach((directive, index) => {
    if (directive.container && directive.name === "internal") {
      internalBlocks.push(directive.range[0]);
      containerEnds.set(directive.range[0], directive.range[1]);
      return;
    }
    if (
      (STRUCTURE_DIRECTIVES as readonly string[]).includes(directive.name) &&
      directive.container ===
        !(LEAF_STRUCTURES as readonly string[]).includes(directive.name)
    ) {
      structure.set(directive.range[0], {
        name: directive.name as StructureBlock["name"],
        attributes: { ...(directive.attributes as Record<string, string>) },
      });
      if (directive.container)
        containerEnds.set(directive.range[0], directive.range[1]);
      return;
    }
    if (!(EMBED_DIRECTIVES as readonly string[]).includes(directive.name))
      return;
    if (directive.container && !OVERRIDE_CONTAINERS.has(directive.name)) return;
    if (directive.container)
      containerEnds.set(directive.range[0], directive.range[1]);
    const name = directive.name as EmbedDirectiveName;
    const offset = directive.range[0];
    // Document facts, not part data: kept in every state.
    const marks: Pick<EmbedEntry, "container" | "internal"> = {
      ...(directive.container ? { container: true as const } : {}),
      ...(directive.internal ? { internal: true as const } : {}),
    };
    if (directive.ref?.form === "catalog") {
      out.push({
        offset,
        directive: name,
        state: "catalog",
        reference: directive.ref.ref,
        attributes: figureAttributes(directive),
        ...marks,
      });
      return;
    }
    if (directive.ref?.form !== "ws") return;
    const written = directive.attributes.ref;
    requests.set(offset, {
      ref: written ?? `ws/${directive.ref.documentId}`,
      attributes: figureAttributes(directive),
    });
    const match = references?.embeds?.find(
      (embed) =>
        embed.directive === index &&
        embed.name === directive.name &&
        embed.reference === written,
    );
    out.push(resolvedEmbedEntry(offset, name, directive, match, marks));
  });
  const faqQuestions = new Map(
    parsed.headings
      .filter((heading) => heading.inFaq)
      .map((heading) => [heading.range[0], heading.id] as const),
  );
  return {
    embeds: out,
    requests,
    internalBlocks,
    containerEnds,
    structure,
    faqQuestions,
  };
}

/**
 * One `ws/` embed's entry from the resolver's answer for it (`match`, none: unresolved). DG-165:
 * a diagram view block's figure is built here too, so it takes the same states as `::diagram`.
 */
export function resolvedEmbedEntry(
  offset: number,
  name: EmbedDirectiveName,
  directive: WrittenDirective,
  match: ResolvedEmbed | undefined,
  marks: Pick<EmbedEntry, "container" | "internal">,
): EmbedEntry {
  if (!match) return { offset, directive: name, state: "unresolved", ...marks };
  if (TARGET_STATES.has(match.status) && match.target) {
    return {
      offset,
      directive: name,
      state: match.status,
      target: {
        title: match.target.title,
        kind: match.target.kind,
        changedSinceApproval: match.target.changedSinceApproval === true,
        ...(match.target.owner
          ? { owner: match.target.owner.displayName }
          : {}),
        ...(match.target.publicationNumber !== undefined
          ? { publicationNumber: match.target.publicationNumber }
          : {}),
      },
      part: {
        documentId: match.target.documentId,
        revisionId: match.target.revisionId,
        publicationId: match.target.publicationId,
      },
      // DG-258: a product's documentation is its document, whole: no part.
      attributes: match.via
        ? withoutPart(figureAttributes(directive))
        : figureAttributes(directive),
      ...writtenAttributes(
        match.via ? withoutPart(directive.attributes) : directive.attributes,
      ),
      ...marks,
      ...(directive.container && match.override
        ? { override: { ...match.override } }
        : {}),
      ...(Array.isArray(match.embeds) ? { embeds: match.embeds } : {}),
      ...(Array.isArray(match.images) ? { images: match.images } : {}),
      ...(Array.isArray(match.scenes) ? { scenes: match.scenes } : {}),
      ...(match.moreScenes === undefined
        ? {}
        : { moreScenes: match.moreScenes }),
    };
  }
  if (BARE_STATES.has(match.status))
    return { offset, directive: name, state: match.status, ...marks };
  // A published/draft/withdrawn embed without its target, or an unknown status.
  return { offset, directive: name, state: "unresolved", ...marks };
}

const NAMES: readonly string[] = [...EMBED_DIRECTIVES, "slide"];
const STATUSES: readonly string[] = [
  "published",
  "draft",
  "withdrawn",
  "restricted",
  "cycle",
  "too-deep",
  "over-budget",
];
const KINDS: readonly string[] = [
  "diagram",
  "component",
  "catalog-entry",
  "doc",
  "project",
  "product",
  "story",
  "chart",
  // DG-540: a `::whiteboard` resolves to its board.
  "whiteboard",
];
const IMAGE_STATUSES: readonly string[] = [
  "published",
  "draft",
  "withdrawn",
  "restricted",
  "over-budget",
];
/** DG-145: the descriptor's text fields and their limits in code points (image-descriptor.mjs). */
const IMAGE_TEXT_LIMITS: Readonly<Record<string, number>> = {
  title: 500,
  alt: 1000,
  caption: 2000,
  credit: 500,
};
/** The most image targets one text lists (the server's MAX_DOCUMENT_PINS). */
const MAX_IMAGES = 99;
const VIEWS: readonly string[] = ["live", "pinned", "approved"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A declaration, not an arrow const: TypeScript narrows after a call only to a declared function.
function fail(): never {
  throw new ManagedResponseError("document references");
}
const record = (
  value: unknown,
  keys: readonly string[],
  required: readonly string[],
): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) if (!keys.includes(key)) fail();
  for (const key of required) if (!(key in obj)) fail();
  return obj;
};
const uuid = (value: unknown) =>
  typeof value === "string" && UUID.test(value) ? value : fail();
/** A string of `min`..`max` code points: JSON Schema lengths count code points, not UTF-16 units. */
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && [...value].length <= max;
const choice = (value: unknown, allowed: readonly string[]) =>
  typeof value === "string" && allowed.includes(value) ? value : fail();

function parseTarget(
  value: unknown,
  kinds: readonly string[] = KINDS,
): ResolvedEmbedTarget {
  const t = record(
    value,
    [
      "documentId",
      "kind",
      "title",
      "revisionId",
      "publicationId",
      "changedSinceApproval",
      "owner",
      "publicationNumber",
    ],
    ["documentId", "kind", "title", "revisionId", "publicationId"],
  );
  if (!text(t.title, 512) || !PLAIN_TEXT.test(t.title)) fail();
  if (
    t.changedSinceApproval !== undefined &&
    typeof t.changedSinceApproval !== "boolean"
  )
    fail();
  // DG-142: provenance only on a document's target, a number only with its publication.
  if (
    (t.owner !== undefined || t.publicationNumber !== undefined) &&
    t.kind !== "doc"
  )
    fail();
  if (
    t.publicationNumber !== undefined &&
    (t.publicationId === null ||
      !Number.isSafeInteger(t.publicationNumber) ||
      (t.publicationNumber as number) < 1)
  )
    fail();
  return {
    documentId: uuid(t.documentId),
    kind: choice(t.kind, kinds) as ResolvedEmbedTarget["kind"],
    title: t.title as string,
    revisionId: uuid(t.revisionId),
    publicationId: t.publicationId === null ? null : uuid(t.publicationId),
    ...(t.changedSinceApproval === undefined
      ? {}
      : { changedSinceApproval: t.changedSinceApproval as boolean }),
    ...(t.owner === undefined ? {} : { owner: parseOwner(t.owner) }),
    ...(t.publicationNumber === undefined
      ? {}
      : { publicationNumber: t.publicationNumber as number }),
  };
}

/** `SubjectDisplay`: exactly an id and a display name of 1..256 code points. */
function parseOwner(value: unknown): NonNullable<ResolvedEmbedTarget["owner"]> {
  const o = record(value, ["id", "displayName"], ["id", "displayName"]);
  if (!text(o.displayName, 256)) fail();
  return { id: uuid(o.id), displayName: o.displayName };
}

function parseOverride(value: unknown): NonNullable<ResolvedEmbed["override"]> {
  const o = record(
    value,
    ["sourceChanged", "basisRevisionId", "basisPublicationId"],
    ["sourceChanged"],
  );
  if (typeof o.sourceChanged !== "boolean") fail();
  // The basis is named at most one way: a part revision or a publication.
  if (o.basisRevisionId !== undefined && o.basisPublicationId !== undefined)
    fail();
  return {
    sourceChanged: o.sourceChanged,
    ...(o.basisRevisionId === undefined
      ? {}
      : { basisRevisionId: uuid(o.basisRevisionId) }),
    ...(o.basisPublicationId === undefined
      ? {}
      : { basisPublicationId: uuid(o.basisPublicationId) }),
  };
}

/** DG-145 `ResolvedImageObject`: an image object id, its content type, at most the four text fields. */
function parseImageObject(value: unknown): ResolvedImageObject {
  const o = record(
    value,
    ["assetId", "contentType", ...Object.keys(IMAGE_TEXT_LIMITS)],
    ["assetId", "contentType"],
  );
  if (!text(o.contentType, 255)) fail();
  const out: ResolvedImageObject = {
    assetId: uuid(o.assetId),
    contentType: o.contentType,
  };
  for (const [key, limit] of Object.entries(IMAGE_TEXT_LIMITS)) {
    const field = o[key];
    if (field === undefined) continue;
    if (typeof field !== "string" || [...field].length > limit) fail();
    out[key as "title" | "alt" | "caption" | "credit"] = field;
  }
  return out;
}

/** DG-145 `ResolvedImage`: a restricted or over-budget entry with any other field is refused. */
function parseImage(value: unknown): ResolvedImage {
  const status =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>).status
      : undefined;
  const resolved =
    status === "published" || status === "draft" || status === "withdrawn";
  const keys = resolved
    ? ["reference", "status", "target", "image"]
    : ["reference", "status"];
  const i = record(value, keys, keys);
  if (!text(i.reference, 4096)) fail();
  choice(i.status, IMAGE_STATUSES);
  if (!resolved)
    return {
      reference: i.reference,
      status: i.status as "restricted" | "over-budget",
    };
  // DG-145: only kind image; the owner and number belong to a document's include only.
  const target = parseTarget(i.target, [
    "image",
  ]) as unknown as ResolvedImageTarget;
  return {
    reference: i.reference,
    status: status,
    target,
    image: parseImageObject(i.image),
  };
}
const parseImages = (value: unknown): ResolvedImage[] => {
  if (!Array.isArray(value) || value.length > MAX_IMAGES) fail();
  return value.map(parseImage);
};

/** DG-224: the most scenes one story part lists (server/managed/story-parts.mjs). */
const MAX_PART_SCENES = 60;

/** DG-224 `ResolvedEmbed.scenes` item: a readable scene or exactly the three-key placeholder. */
function parseScene(value: unknown): StoryPartScene {
  const status =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>).status
      : undefined;
  if (status !== "ok") {
    const keys = ["id", "status", "fallback"];
    const p = record(value, keys, keys);
    if (typeof p.id !== "string" || [...p.id].length > 400) fail();
    if (typeof p.fallback !== "string" || [...p.fallback].length > 2000) fail();
    return {
      id: p.id,
      status: choice(
        p.status,
        STORY_PLACEHOLDER_STATUSES,
      ) as (typeof STORY_PLACEHOLDER_STATUSES)[number],
      fallback: p.fallback,
    };
  }
  const o = record(
    value,
    [
      "id",
      "status",
      "type",
      "title",
      "documentId",
      "revisionId",
      "publicationId",
      "revisionKind",
    ],
    [
      "id",
      "status",
      "type",
      "title",
      "documentId",
      "revisionId",
      "revisionKind",
    ],
  );
  if (!text(o.id, 400)) fail();
  if (typeof o.title !== "string" || [...o.title].length > 400) fail();
  return {
    id: o.id,
    status: "ok",
    type: choice(o.type, STORY_SCENE_TYPES) as StorySceneType,
    title: o.title,
    documentId: uuid(o.documentId),
    revisionId: uuid(o.revisionId),
    ...(o.publicationId === undefined
      ? {}
      : { publicationId: uuid(o.publicationId) }),
    revisionKind: choice(o.revisionKind, ["draft", "publication"]) as
      "draft" | "publication",
  };
}

/** DG-258: a product documentation include's `via`. */
function parseVia(value: unknown): NonNullable<ResolvedEmbed["via"]> {
  const v = record(value, ["documentId", "kind"], ["documentId", "kind"]);
  if (v.kind !== "product") fail();
  return { documentId: uuid(v.documentId), kind: "product" };
}

function parseEmbed(value: unknown, depth = 0): ResolvedEmbed {
  if (depth > 4) fail();
  const e = record(
    value,
    [
      "directive",
      "name",
      "reference",
      "status",
      "target",
      "via",
      "override",
      "embeds",
      "images",
      "scenes",
      "moreScenes",
      "n",
      "scope",
    ],
    ["directive", "name", "reference", "status"],
  );
  const directive = e.directive;
  if (
    !Number.isInteger(directive) ||
    (directive as number) < 0 ||
    (directive as number) > 1999
  )
    fail();
  if (!text(e.reference, 4096)) fail();
  if (
    e.embeds !== undefined &&
    (!Array.isArray(e.embeds) || e.embeds.length > 2000)
  )
    fail();
  // DG-145: an include's images come only with its embeds.
  if (e.images !== undefined && e.embeds === undefined) fail();
  // DG-224: scenes only on a story part, at most 60; moreScenes only with them.
  if (
    e.scenes !== undefined &&
    (!Array.isArray(e.scenes) ||
      e.scenes.length > MAX_PART_SCENES ||
      !["scene", "section", "slide"].includes(e.name as string))
  )
    fail();
  // DG-224: a slide entry names its slide number, and only a slide entry does.
  if (
    (e.name === "slide") !== (e.n !== undefined) ||
    (e.n !== undefined && !text(e.n, 16))
  )
    fail();
  if (
    e.moreScenes !== undefined &&
    (e.scenes === undefined ||
      !Number.isSafeInteger(e.moreScenes) ||
      (e.moreScenes as number) < 1)
  )
    fail();
  // DG-540: a scope only on a readable whiteboard entry (schema `ResolvedEmbed.scope`).
  const scope =
    e.scope === undefined
      ? undefined
      : e.name === "whiteboard" && TARGET_STATES.has(e.status as string)
        ? parseBoardScope(e.scope)
        : fail();
  return {
    directive: directive as number,
    name: choice(e.name, NAMES) as EmbedDirectiveName,
    reference: e.reference,
    ...(e.n === undefined ? {} : { n: e.n as string }),
    status: choice(e.status, STATUSES) as EmbedStatus,
    ...(e.target === undefined ? {} : { target: parseTarget(e.target) }),
    ...(e.via === undefined ? {} : { via: parseVia(e.via) }),
    ...(e.override === undefined
      ? {}
      : { override: parseOverride(e.override) }),
    ...(e.embeds === undefined
      ? {}
      : {
          embeds: (e.embeds as unknown[]).map((n) => parseEmbed(n, depth + 1)),
        }),
    ...(e.images === undefined ? {} : { images: parseImages(e.images) }),
    ...(e.scenes === undefined
      ? {}
      : { scenes: (e.scenes as unknown[]).map(parseScene) }),
    ...(e.moreScenes === undefined
      ? {}
      : { moreScenes: e.moreScenes as number }),
    ...(scope === undefined ? {} : { scope }),
  };
}

function parseBoardScope(value: unknown): { value: string; found: boolean } {
  const o = record(value, ["value", "found"], ["value", "found"]);
  if (!text(o.value, 8192)) fail();
  if (typeof o.found !== "boolean") fail();
  return { value: o.value, found: o.found };
}

/** Strict guard for `DocumentReferences` (schema/managed-api.v1.json); throws on any deviation. */
export function parseDocumentReferences(value: unknown): DocumentReferences {
  const r = record(
    value,
    [
      "view",
      "documentId",
      "revisionId",
      "publicationId",
      "changedSinceApproval",
      "embeds",
      "images",
      "stalePins",
    ],
    [
      "view",
      "documentId",
      "revisionId",
      "publicationId",
      "changedSinceApproval",
      "embeds",
    ],
  );
  const changed = r.changedSinceApproval;
  if (
    !Number.isInteger(changed) ||
    (changed as number) < 0 ||
    (changed as number) > 1_000_000
  )
    fail();
  if (!Array.isArray(r.embeds) || r.embeds.length > 2000) fail();
  return {
    view: choice(r.view, VIEWS) as EmbedView,
    documentId: uuid(r.documentId),
    revisionId: uuid(r.revisionId),
    publicationId: r.publicationId === null ? null : uuid(r.publicationId),
    changedSinceApproval: changed as number,
    embeds: r.embeds.map((embed) => parseEmbed(embed)),
    // DG-145: the server always sends `images`; an answer without it lists none.
    images: r.images === undefined ? [] : parseImages(r.images),
    ...(r.stalePins === undefined
      ? {}
      : {
          stalePins: parseStalePins(
            r.stalePins,
            "DocumentReferences.stalePins",
          ),
        }),
  };
}
