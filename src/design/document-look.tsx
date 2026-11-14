/**
 * DG-325: a document design's pages as its stored settings draw them (schema/document-design.v1:
 * `family`, `contents`, `zones`), for the Document designs cards, the overview and the read
 * screen. Each zone sits where the paged export puts it: anchors, size and bleed go through the
 * export's own placement rule (`decorationStyle`, page-art.ts), an explicit `rect` is shares of
 * the page. Artwork is the catalog piece the zone names; the cover's logo is the organization
 * pack's logo piece for light pages (`designLogoSrc`), the picture the theme's primary logo falls
 * back to (none when the pack names no logo).
 *
 * What the stored designs do not hold is the document's own title, headings and text (the design
 * places no text of its own). The cards draw them as neutral sample bars, so a reader compares
 * what the designs set at thumbnail scale: logo position, cover art, chapter art, the contents
 * page and the theme's colours. The read screen draws sample copy in the theme's document roles,
 * so its type can be judged too; Plain's cover title there is in ink, as on its card, and
 * Whitepaper's is in the heading role.
 */
import { cn } from "@elabs-ai/components-ui";
import type { CSSProperties } from "react";
import {
  designLogoSrc,
  designSrc,
} from "../../server/managed/design-files.mjs";
import { decorationStyle } from "../managed/document-export/designs/page-art";
import type { DecorationAnchor } from "../managed/document-export/designs/types";
import { useDesignData } from "./design-data";
import type { DocumentLook, DocumentZoneLook } from "./design-fixtures";

export type DocumentPageKind = "cover" | "contents" | "chapter";

const PAGE_LABELS: Readonly<Record<DocumentPageKind, string>> = {
  cover: "Cover",
  contents: "Contents page",
  chapter: "Chapter opener",
};

const ANCHORS = new Set<string>([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-middle",
  "right-middle",
  "top",
  "bottom",
  "behind-next",
]);

/** The pages a design draws: the cover, its contents page when on, a chapter opener. */
export function documentPages(look: DocumentLook): DocumentPageKind[] {
  return [
    "cover",
    ...(look.contents ? (["contents"] as const) : []),
    "chapter",
  ];
}

/** The two pages a card shows: the cover, then chapter art if any, else the contents page. */
function cardPages(look: DocumentLook): DocumentPageKind[] {
  const chapterArt = look.zones.some(
    (zone) => zone.on === "chapter" && zone.content === "art",
  );
  return ["cover", chapterArt || !look.contents ? "chapter" : "contents"];
}

const onPage = (zone: DocumentZoneLook, page: DocumentPageKind) =>
  zone.on === page ||
  (zone.on === "every" && page !== "cover") ||
  (zone.on === "chapter" && page === "chapter");

/** Where a zone sits on the page, in shares of the page box. */
function zoneStyle(zone: DocumentZoneLook, width: number): CSSProperties {
  if (zone.rect)
    return {
      left: `${zone.rect.x * 100}%`,
      top: `${zone.rect.y * 100}%`,
      width: `${zone.rect.w * 100}%`,
      height: `${zone.rect.h * 100}%`,
    };
  const at = (
    zone.anchor && ANCHORS.has(zone.anchor) ? zone.anchor : "top-left"
  ) as DecorationAnchor;
  return decorationStyle({
    at,
    size: zone.size ?? width,
    bleed: zone.bleed === true,
  }) as CSSProperties;
}

function Bar({
  className,
  colour = "var(--atlas-brand-document-body)",
}: {
  className?: string;
  colour?: string;
}) {
  return (
    <span
      className={cn("block h-[1.3cqw] rounded-full opacity-60", className)}
      style={{ background: colour }}
    />
  );
}

/** The sample text of a page: what the document brings, drawn as bars (module comment). */
function PageText({
  page,
  look,
}: {
  page: DocumentPageKind;
  look: DocumentLook;
}) {
  const heading = "var(--atlas-brand-document-heading-1)";
  if (page === "cover")
    return (
      <span
        className={cn(
          "absolute inset-x-[8.6%] flex flex-col gap-[2.2cqw]",
          look.family === "whitepaper" ? "top-[26%]" : "top-[42%]",
        )}
      >
        {look.family === "whitepaper" ? (
          <Bar className="w-1/4" colour={heading} />
        ) : null}
        <span
          className="block h-[5cqw] w-4/5 rounded-sm"
          style={{
            background:
              look.family === "whitepaper" ? heading : "var(--atlas-brand-ink)",
          }}
        />
        <span
          className="block h-[5cqw] w-3/5 rounded-sm"
          style={{
            background:
              look.family === "whitepaper" ? heading : "var(--atlas-brand-ink)",
          }}
        />
        <Bar className="mt-[2cqw] w-1/2" colour="var(--atlas-brand-muted)" />
      </span>
    );
  if (page === "contents")
    return (
      <span className="absolute inset-x-[8.6%] top-[8%] flex flex-col gap-[3.4cqw]">
        <span
          className="mb-[2cqw] block h-[3.6cqw] w-2/5 rounded-sm"
          style={{ background: heading }}
        />
        {[0.7, 0.55, 0.62, 0.48, 0.66].map((width, index) => (
          <span key={index} className="flex items-center justify-between">
            <span className="block" style={{ width: `${width * 100}%` }}>
              <Bar />
            </span>
            <Bar className="w-[4cqw]" />
          </span>
        ))}
      </span>
    );
  return (
    <span className="absolute inset-x-[8.6%] top-[8%] flex flex-col gap-[2.6cqw]">
      <span
        className="mb-[2cqw] block h-[4cqw] w-3/5 rounded-sm"
        style={{ background: heading }}
      />
      {[1, 0.94, 0.97, 0.6].map((width, index) => (
        <span
          key={index}
          className="block"
          style={{ width: `${width * 100}%` }}
        >
          <Bar />
        </span>
      ))}
    </span>
  );
}

const SAMPLE_CONTENTS: readonly (readonly [string, number])[] = [
  ["Where we started", 3],
  ["What changed", 5],
  ["What it cost", 8],
  ["What comes next", 11],
];

/** The read screen's page text: sample copy in the theme's document roles (module comment). */
function SamplePageText({
  page,
  look,
}: {
  page: DocumentPageKind;
  look: DocumentLook;
}) {
  const heading = { color: "var(--atlas-brand-document-heading-1)" };
  const body = { color: "var(--atlas-brand-document-body)" };
  if (page === "cover")
    return (
      <span
        className={cn(
          "absolute inset-x-[8.6%] flex flex-col gap-[2.2cqw]",
          look.family === "whitepaper" ? "top-[26%]" : "top-[42%]",
        )}
        aria-hidden="true"
        data-page-sample={page}
      >
        {look.family === "whitepaper" ? (
          <span
            className="text-[2.6cqw] font-semibold leading-tight"
            style={heading}
          >
            Whitepaper
          </span>
        ) : null}
        <span
          className="text-balance text-[7.4cqw] font-semibold leading-[1.08]"
          style={
            look.family === "whitepaper"
              ? heading
              : { color: "var(--atlas-brand-ink)" }
          }
        >
          The year on one platform
        </span>
        <span className="text-[3.4cqw] leading-snug" style={body}>
          What changed, and what comes next
        </span>
      </span>
    );
  if (page === "contents")
    return (
      <span
        className="absolute inset-x-[8.6%] top-[8%] flex flex-col gap-[2.6cqw]"
        aria-hidden="true"
        data-page-sample={page}
      >
        <span
          className="mb-[2cqw] text-[5.4cqw] font-semibold leading-tight"
          style={heading}
        >
          Contents
        </span>
        {SAMPLE_CONTENTS.map(([entry, number]) => (
          <span
            key={entry}
            className="flex justify-between gap-[2cqw] text-[3cqw] leading-snug"
            style={body}
          >
            <span>{entry}</span>
            <span className="tabular-nums">{number}</span>
          </span>
        ))}
      </span>
    );
  return (
    <span
      className="absolute inset-x-[8.6%] top-[8%] flex flex-col gap-[2.6cqw]"
      aria-hidden="true"
      data-page-sample={page}
    >
      <span
        className="mb-[1cqw] text-[5.4cqw] font-semibold leading-tight"
        style={heading}
      >
        Where we started
      </span>
      <span className="text-[3cqw] leading-snug" style={body}>
        Three regions ran their own systems, each with its own support desk and
        its own way of counting costs. Reports took a week to bring together,
        and no two agreed.
      </span>
      <span className="text-[3cqw] leading-snug" style={body}>
        This year two regions moved to one platform.
      </span>
    </span>
  );
}

/** The empty margin left of the mark in the logo piece (119 of 900), so its ink meets the text. */
const LOGO_CLEAR_SPACE = "-13.3%";

function ZonePicture({
  zone,
  artSrc,
}: {
  zone: DocumentZoneLook;
  artSrc: (slug: string) => string | null;
}) {
  const logo = zone.content === "logo" ? designLogoSrc() : null;
  if (zone.content === "logo")
    return (
      <span
        className="absolute"
        style={zoneStyle(zone, 0.2)}
        data-document-zone={zone.id}
        data-anchor={zone.anchor ?? undefined}
      >
        {logo ? (
          <img
            alt=""
            src={logo}
            className="block h-auto w-full"
            style={{ marginLeft: LOGO_CLEAR_SPACE }}
            draggable={false}
          />
        ) : null}
      </span>
    );
  if (zone.content === "art" && zone.piece) {
    const src = artSrc(zone.piece);
    if (!src) return null;
    return (
      <span
        className="absolute"
        style={zoneStyle(zone, 0.5)}
        data-document-zone={zone.id}
        data-anchor={zone.anchor ?? undefined}
        data-art={zone.piece}
      >
        <img
          alt=""
          src={src}
          className="block h-auto w-full"
          draggable={false}
        />
      </span>
    );
  }
  if (zone.content === "text" && zone.piece === "page-number")
    return (
      <span
        className="absolute text-[3.4cqw] leading-none tabular-nums"
        style={{
          ...zoneStyle(zone, 0.04),
          color: "var(--atlas-brand-muted)",
        }}
        data-document-zone={zone.id}
      >
        3
      </span>
    );
  return null;
}

/** One page of a document design, at its paper ratio (A4 portrait), as wide as its box. */
export function DocumentPage({
  look,
  page,
  className,
  sample,
}: {
  look: DocumentLook;
  page: DocumentPageKind;
  className?: string;
  /** Sample copy instead of bars: the read screen (module comment). */
  sample?: boolean;
}) {
  const { artwork } = useDesignData();
  const artSrc = (slug: string) =>
    artwork.find((piece) => piece.id === slug)?.src ?? designSrc(slug);
  return (
    <span
      className={cn(
        "relative block aspect-[210/297] overflow-hidden [container-type:inline-size]",
        className,
      )}
      style={{ background: "var(--atlas-brand-document-page)" }}
      data-document-page={page}
    >
      {look.zones
        .filter((zone) => zone.content === "art" && onPage(zone, page))
        .map((zone) => (
          <ZonePicture key={zone.id} zone={zone} artSrc={artSrc} />
        ))}
      {sample ? (
        <SamplePageText page={page} look={look} />
      ) : (
        <PageText page={page} look={look} />
      )}
      {look.zones
        .filter((zone) => zone.content !== "art" && onPage(zone, page))
        .map((zone) => (
          <ZonePicture key={zone.id} zone={zone} artSrc={artSrc} />
        ))}
    </span>
  );
}

/** A card's picture of a document design: its cover and one inner page on the card's ground. */
export function DocumentThumbnail({
  look,
  variables,
}: {
  look: DocumentLook;
  variables: Record<string, string>;
}) {
  return (
    <span
      className="flex aspect-video items-center justify-center gap-[6%] px-[8%]"
      style={variables as CSSProperties}
      aria-hidden="true"
      data-document-thumbnail={look.family}
    >
      {cardPages(look).map((page) => (
        <DocumentPage
          key={page}
          look={look}
          page={page}
          className="h-[82%] w-auto rounded-xs shadow-sm"
        />
      ))}
    </span>
  );
}

/**
 * The page grid of a stored design's preview; its skeleton draws the same one. One track under
 * 560 px, two under 848, three from there on: `auto-fill` keeps an empty slot, so a page's size
 * follows the pane and never how many pages the design has.
 */
export const DOCUMENT_PAGE_GRID =
  "grid w-full grid-cols-[repeat(auto-fill,minmax(min(100%,max(17rem,calc((100%-2rem)/3-1px))),1fr))] items-start gap-4";

/** The read screen's preview: every page the design draws, each with its name. */
export function DocumentLookPreview({
  look,
  variables,
}: {
  look: DocumentLook;
  variables: Record<string, string>;
}) {
  return (
    <ul
      className={DOCUMENT_PAGE_GRID}
      style={variables as CSSProperties}
      aria-label="Pages"
      data-page-preview=""
    >
      {documentPages(look).map((page) => (
        <li key={page} className="flex flex-col gap-1.5">
          <DocumentPage
            look={look}
            page={page}
            className="w-full rounded-sm border border-border shadow-sm"
            sample
          />
          <span className="text-caption text-muted-foreground">
            {PAGE_LABELS[page]}
          </span>
        </li>
      ))}
    </ul>
  );
}
