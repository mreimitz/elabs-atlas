/**
 * DG-373 (RS-33 contract 3 §2, decision D6): the Web presentation's layout with the masthead.
 *
 * `readerWebLayoutExtension` is the Web layout (`webLayoutExtension`) whose synthesised main hero
 * is drawn as the masthead: the default opening of every document whose body writes no main hero
 * and whose front matter names no `hero` variant. Such a document used to open with its kind's
 * RS-20 default hero; that default is gone (D6). A hero the author chose, in the body or by the
 * front matter's `hero`, draws as RS-20 defines, unchanged.
 *
 * The masthead takes the hero's title (or the body's first heading when it repeats the title),
 * its eyebrow from the kind's label and the front matter's `category`, the subtitle as its dek and
 * the trust strip (`TrustStrip`). The opening band's lead the hero would have taken as its dek is
 * drawn under the masthead as the document's lead paragraph, not inside it. The band's picture is
 * the masthead's picture only when `heroPicture` allows it (`MastheadPicture`); the band's brand
 * artwork decorates the masthead's corner at its own shape and is never stretched into a picture
 * box. The trust strip's facts are the page's (`useMastheadFacts`). The block keeps its placement
 * (`hero#main`) but is always on the wide track (contract 3 §2), whatever track the kind's default
 * hero variant would have taken: a split or cover default puts the hero on the full track, whose
 * padded subgrid would set the text off the body's start line and squeeze the lead into a gutter.
 *
 * DG-374 fix round 3 (RS-33 contract 2 §3): the masthead is drawn from the first paint with what
 * the text gives (eyebrow, the front matter's title, dek); its title from the page's name and its
 * strip's facts (owner, date, references chip, copy actions) come with the page's document and
 * references. Until both are there, the masthead of a page (`place`, the page's document path)
 * holds the height it was last drawn at (`useRememberedBox`, under `masthead|d:<digest of the
 * path>`), so a repeat visit does not push the body down when they arrive.
 */
import { useRef, type ReactNode } from "react";
import {
  documentKind,
  MAIN_HERO_VARIANTS,
} from "../../../server/managed/document-kinds.mjs";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../../documentation/documentation-markdown";
import { coverFields } from "../document-export/cover-fields";
import { readFrontMatter } from "../document-front-matter";
import { DocumentHero } from "./document-hero";
import { MastheadPicture, TrustStrip, type MastheadFacts } from "./masthead";
import { refDigest } from "./figure-size-memory";
import { bodyWords } from "./reading-time";
import { useRememberedBox } from "./remembered-box";
import { webLayoutExtension, type WebHeroMeta } from "./web-layout-extension";

/** The synthesised hero as the Web layout leaves it (`WebHeroNode` of web-layout-extension). */
interface HeroNode extends MarkdownNode {
  type: "atlasWebHero";
  webOffset?: number;
  hero: { title?: string; subtitle?: string };
  parts: { picture: boolean; background: boolean; heading: boolean };
}

interface MastheadNode extends MarkdownNode {
  type: "atlasWebMasthead";
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  /** The body's own words (`bodyWords`); the strip adds the includes'. */
  words: number;
  frontMatter: Record<string, unknown> | null;
  /** Which children there are, in this order. */
  parts: { picture: boolean; decoration: boolean; heading: boolean };
}

interface MastheadArtNode extends MarkdownNode {
  type: "atlasWebMastheadArt";
  src: string;
  at: string;
}

/** The synthesised hero has no text: its placement key is -1 (`SYNTHESISED_HERO`). */
const SYNTHESISED_OFFSET = -1;

/** Whether the front matter names the main hero's variant (an author's RS-20 choice). */
function chosenVariant(frontMatter: Record<string, unknown> | null): boolean {
  const hero = frontMatter?.hero;
  return (
    typeof hero === "string" &&
    (MAIN_HERO_VARIANTS as readonly string[]).includes(hero)
  );
}

/** The masthead's eyebrow: the kind's label and the front matter's `category`, when present. */
export function mastheadEyebrow(
  frontMatter: Record<string, unknown> | null,
): string | undefined {
  const kind = documentKind(frontMatter?.kind)?.label;
  const { category } = coverFields({
    frontMatter,
    name: "",
    exportDate: new Date(0),
  });
  return [kind, category].filter(Boolean).join(" · ") || undefined;
}

function toMasthead(
  block: MarkdownNode,
  frontMatter: Record<string, unknown> | null,
  words: number,
): MarkdownNode {
  const hero = block.children?.[0] as HeroNode | undefined;
  if (
    block.type !== "atlasWebBlock" ||
    hero?.type !== "atlasWebHero" ||
    hero.webOffset !== SYNTHESISED_OFFSET
  )
    return block;
  const kids = hero.children ?? [];
  let i = 0;
  const art = hero.parts.picture || hero.parts.background ? kids[i++] : null;
  const heading = hero.parts.heading ? kids[i++] : null;
  const lead = kids.slice(i);
  // Brand artwork (an opening band's decoration) decorates; a picture (the band's image) may draw.
  const artwork =
    art?.type === "atlasWebHeroArt"
      ? ({
          type: "atlasWebMastheadArt",
          src: (art as MarkdownNode & { src: string }).src,
          at: (art as MarkdownNode & { at: string }).at,
        } as MastheadArtNode)
      : null;
  const picture =
    art && !artwork
      ? hero.parts.background
        ? (art.children?.[0] ?? null)
        : art
      : null;
  const masthead: MastheadNode = {
    type: "atlasWebMasthead",
    position: hero.position,
    eyebrow: mastheadEyebrow(frontMatter),
    title: hero.hero.title,
    subtitle: hero.hero.subtitle,
    words,
    frontMatter,
    parts: {
      picture: Boolean(picture),
      decoration: Boolean(artwork),
      heading: Boolean(heading),
    },
    children: [
      ...(picture ? [picture] : []),
      ...(artwork ? [artwork] : []),
      ...(heading ? [heading] : []),
    ],
  };
  type Placed = MarkdownNode & {
    placement: Record<string, unknown>;
    wideTrack?: string;
  };
  const { placement, wideTrack: _wide, ...rest } = block as Placed;
  const placed: Placed = {
    ...rest,
    placement: { ...placement, track: "wide" },
    children: [
      masthead,
      ...(lead.length
        ? [{ type: "atlasWebMastheadLead", children: lead }]
        : []),
    ],
  };
  return placed;
}

/** The memory key of a page's masthead box; null without a page (nothing is held). */
export function mastheadSizeKey(place: string | null | undefined) {
  return place ? `masthead|d:${refDigest(place)}` : null;
}

/** The masthead, held at its remembered height until its title and its strip's facts are there. */
function WebMasthead({
  masthead,
  parts,
  facts,
  place,
}: {
  masthead: MastheadNode;
  /** The drawn children: picture, decoration, heading (`MastheadNode.parts`). */
  parts: ReactNode;
  facts: MastheadFacts | null | undefined;
  place: string | null | undefined;
}) {
  const ref = useRef<HTMLElement>(null);
  const held = useRememberedBox(
    ref,
    mastheadSizeKey(place),
    !facts || facts.embeds === null || !masthead.title,
  );
  const drawn: ReactNode[] = Array.isArray(parts)
    ? parts
    : parts == null
      ? []
      : [parts];
  let i = 0;
  const picture = masthead.parts.picture ? drawn[i++] : undefined;
  const decoration = masthead.parts.decoration ? drawn[i++] : undefined;
  const heading = masthead.parts.heading ? drawn[i++] : undefined;
  return (
    <DocumentHero
      rootRef={ref}
      style={held === null ? undefined : { minHeight: `${held}px` }}
      position="main"
      variant="masthead"
      align="left"
      tone={null}
      eyebrow={masthead.eyebrow}
      title={masthead.title}
      heading={heading}
      subtitle={masthead.subtitle}
      picture={
        picture ? <MastheadPicture>{picture}</MastheadPicture> : undefined
      }
      decoration={decoration}
      strip={
        <TrustStrip
          facts={facts}
          frontMatter={masthead.frontMatter}
          words={masthead.words}
        />
      }
    />
  );
}

/**
 * The Web presentation of `text` with its masthead; `meta` is what the synthesised hero reads
 * from the page (`webLayoutExtension`), `facts` what its trust strip says, `place` the page's
 * document path (the key its masthead's height is remembered under).
 */
export function readerWebLayoutExtension(
  text: string,
  meta?: WebHeroMeta | null,
  facts?: MastheadFacts | null,
  place?: string | null,
): MarkdownExtension {
  const inner = webLayoutExtension(text, meta);
  const frontMatter = readFrontMatter(text).value;
  if (chosenVariant(frontMatter)) return inner;
  let words: number | null = null;
  return {
    // The Web layout's own settings (its heading levels among them) stay.
    ...inner,
    transform: (tree) => {
      const laid = inner.transform ? inner.transform(tree) : tree;
      words ??= bodyWords(text);
      const counted = words;
      return {
        ...laid,
        children: (laid.children ?? []).map((node) =>
          toMasthead(node, frontMatter, counted),
        ),
      };
    },
    nodes: {
      ...inner.nodes,
      atlasWebMasthead: (node, children, key) => (
        <WebMasthead
          key={key}
          masthead={node as MastheadNode}
          facts={facts}
          place={place}
          parts={children}
        />
      ),
      atlasWebMastheadArt: (node, _children, key) => {
        const art = node as MastheadArtNode;
        return <img key={key} src={art.src} alt="" data-at={art.at} />;
      },
      atlasWebMastheadLead: (_node, children, key) => (
        <div key={key} data-slot="atlas-web-lead">
          {children}
        </div>
      ),
    },
  };
}
