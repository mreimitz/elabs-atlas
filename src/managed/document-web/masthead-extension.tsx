/**
 * The Web layout's default typographic masthead. Explicit author-selected heroes keep their
 * own presentation. The masthead uses the prose track; one with artwork that can accompany its
 * text uses the wide track. The authored heading node keeps its anchors when used as the title.
 * The trust strip reads page metadata and reference facts. An opening band's lead follows the
 * masthead; its illustration is qualified by heroPicture and is never stretched. Remembered
 * masthead height prevents late metadata from moving the body on a repeat visit.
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
import type { ContentArtwork } from "../../catalog/design-overrides";
import { coverFields } from "../document-export/cover-fields";
import { readFrontMatter } from "../document-front-matter";
import { DocumentHero } from "./document-hero";
import { WebHeadingAnchor } from "./web-end-matter-view";
import { MastheadPicture, TrustStrip, type MastheadFacts } from "./masthead";
import { refDigest } from "./figure-size-memory";
import { bodyWords } from "./reading-time";
import { useRememberedBox } from "./remembered-box";
import {
  webLayoutExtension,
  type WebHeroMeta,
  type WebTitleAnchor,
} from "./web-layout-extension";

/** The synthesised hero as the Web layout leaves it (`WebHeroNode` of web-layout-extension). */
interface HeroNode extends MarkdownNode {
  type: "atlasWebHero";
  titleAnchor?: WebTitleAnchor;
  webOffset?: number;
  hero: { title?: string; subtitle?: string };
  parts: { picture: boolean; background: boolean; heading: boolean };
}

interface MastheadNode extends MarkdownNode {
  type: "atlasWebMasthead";
  titleAnchor?: WebTitleAnchor;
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
    titleAnchor: hero.titleAnchor,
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
    placement: { ...placement, track: "body" },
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
    !facts || !masthead.title,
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
      headingAnchor={
        masthead.titleAnchor
          ? {
              block: masthead.titleAnchor.block,
              offset: masthead.titleAnchor.offset,
              action: (
                <WebHeadingAnchor
                  id={masthead.titleAnchor.block.slice("heading ".length)}
                  title={masthead.titleAnchor.title}
                />
              ),
            }
          : undefined
      }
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
 * document path (the key its masthead's height is remembered under), `own` the artwork of the
 * document's design (DG-569).
 */
export function readerWebLayoutExtension(
  text: string,
  meta?: WebHeroMeta | null,
  facts?: MastheadFacts | null,
  place?: string | null,
  own?: ContentArtwork,
): MarkdownExtension {
  const inner = webLayoutExtension(text, meta, own);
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
