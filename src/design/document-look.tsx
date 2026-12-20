/**
 * DG-325: a document design's pages as its stored settings draw them (schema/document-design.v1:
 * `family`, `contents`, `zones`), for the Document designs cards, the overview and the read
 * screen. Each zone sits where the paged export puts it: anchors, size and bleed go through the
 * export's own placement rule (`decorationStyle`, page-art.ts), an explicit `rect` places the
 * piece by its centre at the rect's width (`rectPlacement`, as zones.ts does). Artwork is the
 * catalog piece the zone names. The cover's logo is the one the document draws (DG-328 G): the
 * page's `logos` are resolved by the same rule as the print path (`coverLogoArt`: the design's
 * own logo, then the theme's logo of the zone's role); a zone's `piece` there is a role
 * (`primary`, `inverse`), never a slug. Without one it is the organization pack's logo piece
 * (`packLogoSrc`, for dark grounds on an `inverse` zone when the pack names one, placed or not,
 * as the document draws it), the picture the base lockup stands for (none when the pack names
 * no logo).
 *
 * What the stored designs do not hold is the document's own title, headings and text (the design
 * places no text of its own). The cards draw them as neutral sample bars, so a reader compares
 * what the designs set at thumbnail scale: logo position, cover art, chapter art, the contents
 * page and the theme's colours. The read screen draws sample copy in the theme's document roles,
 * so its type can be judged too; Plain's cover title there is in ink, as on its card, and
 * Whitepaper's is in the heading role.
 *
 * DG-581: the closing band page is a sample page ending in a band, the document's closing band,
 * where the design's `closing` zones sit as the paged view draws them: under the band text, over
 * the band fill, an anchored zone at its anchor in the band (`bandArtStyle`), a `rect` zone at its
 * centre on this sample page. The read preview shows it only for a design with a closing zone; the
 * editor always offers it. DG-598: the sample band's box is the frame of a hand-placed closing
 * zone (`page-art.ts` `CLOSING_SAMPLE_BAND_MM`): the paged view puts the zone at the same place in
 * the document's real closing band, and the closing art here is clipped to the band as it is there.
 */
import { cn } from "@elabs-ai/components-ui";
import { useState, type CSSProperties } from "react";
import { designSrc } from "../../server/managed/design-files.mjs";
import { packLogoSrc } from "../managed/document-export/designs/cover-logo";
import {
  bandArtStyle,
  CLOSING_SAMPLE_TOP,
  decorationStyle,
  MARGIN_MM,
  PAGE_MM,
} from "../managed/document-export/designs/page-art";
import type { DecorationAnchor } from "../managed/document-export/designs/types";
import { BrandLogo as BaseLockup } from "../shell/brand-logo";
import { useDesignData } from "./design-data";
import type { DocumentLook, DocumentZoneLook } from "./design-fixtures";
import { rectPlacement } from "./document-design-model";

/**
 * DG-328 G: the artwork logo the cover draws for each role (`coverLogoArt`); null or absent: the
 * base lockup's picture.
 */
export type CoverLogos = Readonly<{
  primary?: string | null;
  inverse?: string | null;
}>;

export type DocumentPageKind = "cover" | "contents" | "chapter" | "closing";

export const PAGE_LABELS: Readonly<Record<DocumentPageKind, string>> = {
  cover: "Cover",
  contents: "Contents page",
  chapter: "Chapter opener",
  closing: "Closing band",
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

/**
 * The pages a design draws: the cover, its contents page when on, a chapter opener, and the
 * closing band when a zone is on it (DG-581).
 */
export function documentPages(look: DocumentLook): DocumentPageKind[] {
  return [
    "cover",
    ...(look.contents ? (["contents"] as const) : []),
    "chapter",
    ...(look.zones.some((zone) => zone.on === "closing")
      ? (["closing"] as const)
      : []),
  ];
}

/** The two pages a card shows: the cover, then chapter art if any, else the contents page. */
function cardPages(look: DocumentLook): DocumentPageKind[] {
  const chapterArt = look.zones.some(
    (zone) => zone.on === "chapter" && zone.content === "art",
  );
  return ["cover", chapterArt || !look.contents ? "chapter" : "contents"];
}

export const onPage = (zone: DocumentZoneLook, page: DocumentPageKind) =>
  zone.on === page ||
  (zone.on === "every" && page !== "cover") ||
  (zone.on === "chapter" && page === "chapter");

/**
 * Where a zone sits on the page, in shares of the page box. A `rect` places the piece by its
 * centre at the rect's width, keeping the piece's own proportions, exactly as the paged view does
 * (zones.ts `zonePlacement`, then `decorationStyle`).
 */
function zoneStyle(zone: DocumentZoneLook, width: number): CSSProperties {
  if (zone.rect)
    return decorationStyle({
      at: "top-left",
      bleed: false,
      ...rectPlacement(zone.rect),
    }) as CSSProperties;
  const at = (
    zone.anchor && ANCHORS.has(zone.anchor) ? zone.anchor : "top-left"
  ) as DecorationAnchor;
  return decorationStyle({
    at,
    size: zone.size ?? width,
    bleed: zone.bleed === true,
  }) as CSSProperties;
}

/** DG-581: the sample closing band's top, as a share of the page height (shared with the print). */
const CLOSING_BAND_TOP = CLOSING_SAMPLE_TOP;
/** The sample band's box in millimetres: inside the side margins, down to the content's foot. */
const BAND_MM = {
  left: MARGIN_MM.side,
  right: MARGIN_MM.side,
  top: CLOSING_BAND_TOP * PAGE_MM.height,
  bottom: MARGIN_MM.bottom,
  width: PAGE_MM.width - 2 * MARGIN_MM.side,
  height: PAGE_MM.height - MARGIN_MM.bottom - CLOSING_BAND_TOP * PAGE_MM.height,
} as const;
/** Millimetres as container-width units of a page as wide as A4. */
const cqw = (mm: number) =>
  `${Number(((mm * 100) / PAGE_MM.width).toFixed(4))}cqw`;
/** A `bandArtStyle` length (`0`, `<n>mm`, `<n>%` of the band) in millimetres. */
const bandLength = (value: string, along: number) =>
  value.endsWith("%")
    ? (Number.parseFloat(value) / 100) * along
    : Number.parseFloat(value) || 0;

/**
 * DG-581: where an anchored closing zone sits on the sample page: the band's own picture
 * (`bandArtStyle`, relative to the band) moved onto the page by the band's box, so the editor
 * measures and moves it as any other zone. A `rect` zone sits at its centre on this page
 * (`zoneStyle`); the paged view puts it at the same place in the real band (DG-598).
 */
function closingZoneStyle(zone: DocumentZoneLook): CSSProperties {
  if (zone.rect) return zoneStyle(zone, 0.5);
  const at = (
    zone.anchor && ANCHORS.has(zone.anchor) ? zone.anchor : "top"
  ) as DecorationAnchor;
  const band = bandArtStyle({
    at,
    size: zone.anchor === "full" ? 1 : (zone.size ?? 0.5),
    bleed: zone.bleed === true,
  });
  const style: Record<string, string> = {};
  for (const [name, value] of Object.entries(band)) {
    if (name === "left" || name === "right")
      style[name] = cqw(BAND_MM[name] + bandLength(value, BAND_MM.width));
    else if (name === "top" || name === "bottom")
      style[name] = cqw(BAND_MM[name] + bandLength(value, BAND_MM.height));
    else if (name === "width")
      style[name] = value.endsWith("mm") ? cqw(bandLength(value, 0)) : value;
    else style[name] = value;
  }
  return style as CSSProperties;
}

/** The band's box on the sample page: inside the side margins, from its top to the content's foot. */
const CLOSING_BAND_BOX: CSSProperties = {
  left: `${(MARGIN_MM.side / PAGE_MM.width) * 100}%`,
  right: `${(MARGIN_MM.side / PAGE_MM.width) * 100}%`,
  top: `${CLOSING_BAND_TOP * 100}%`,
  bottom: `${(MARGIN_MM.bottom / PAGE_MM.height) * 100}%`,
};
/**
 * DG-598: the closing art is clipped to the band's box, its side bleed kept, as the print clips
 * it (`print.css`, `[data-atlas-closing]`). The clip leaves the pictures' boxes alone, so the
 * editor still measures and moves a piece the band hides.
 */
const CLOSING_ART_CLIP: CSSProperties = {
  clipPath: `inset(${CLOSING_BAND_TOP * 100}% 0 ${Number(((MARGIN_MM.bottom / PAGE_MM.height) * 100).toFixed(4))}% 0)`,
};
const CLOSING_BAND_FILL = "var(--atlas-brand-document-band)";
const ON_BAND = "var(--atlas-brand-document-page)";

/** The sample closing band's fill: the whole page width, from its top to the page's foot. */
function ClosingBandFill() {
  return (
    <span
      className="absolute inset-x-0 bottom-0"
      style={{
        top: `${CLOSING_BAND_TOP * 100}%`,
        background: CLOSING_BAND_FILL,
      }}
      data-closing-band=""
    />
  );
}

/** The sample closing band's text, over its pictures. */
function ClosingBandText({ sample }: { sample: boolean }) {
  return (
    <span
      className="absolute flex flex-col gap-[2.4cqw] pt-[7cqw]"
      style={CLOSING_BAND_BOX}
      aria-hidden="true"
      data-page-sample={sample ? "closing-band" : undefined}
    >
      {sample ? (
        <>
          <span
            className="text-[5.4cqw] font-semibold leading-tight"
            style={{
              color: ON_BAND,
              fontFamily: "var(--atlas-theme-font-display, inherit)",
            }}
          >
            Talk to us
          </span>
          <span
            className="text-[3cqw] leading-snug"
            style={{
              color: ON_BAND,
              fontFamily: "var(--atlas-theme-font-body, inherit)",
            }}
          >
            We help teams move to one platform.
          </span>
        </>
      ) : (
        <>
          <Bar className="w-2/5" colour={ON_BAND} />
          <Bar className="w-3/5" colour={ON_BAND} />
        </>
      )}
    </span>
  );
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
  if (page === "closing")
    return (
      <span className="absolute inset-x-[8.6%] top-[8%] flex flex-col gap-[2.6cqw]">
        {[1, 0.94, 0.97, 0.88, 1, 0.92, 0.5].map((width, index) => (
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
  const heading = {
    color: "var(--atlas-brand-document-heading-1)",
    fontFamily: "var(--atlas-theme-font-display, inherit)",
  };
  const body = {
    color: "var(--atlas-brand-document-body)",
    fontFamily: "var(--atlas-theme-font-body, inherit)",
  };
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
  if (page === "closing")
    return (
      <span
        className="absolute inset-x-[8.6%] top-[8%] flex flex-col gap-[2.6cqw]"
        aria-hidden="true"
        data-page-sample={page}
      >
        <span className="text-[3cqw] leading-snug" style={body}>
          Two regions already run on the platform, and the third moves in the
          spring. Reports now come together in a day, and they agree.
        </span>
        <span className="text-[3cqw] leading-snug" style={body}>
          The next year is about what the platform makes possible.
        </span>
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

/**
 * The stand-in sits on the always-white paper, so it takes paper-relative colours (the ink and
 * the page of the draft theme), never the app theme: an edge at 3:1 and a quiet tint.
 */
const FALLBACK_STYLE: CSSProperties = {
  borderColor: "color-mix(in srgb, var(--atlas-brand-ink) 75%, transparent)",
  background:
    "color-mix(in srgb, var(--atlas-brand-ink) 8%, var(--atlas-brand-document-page))",
  color: "var(--atlas-brand-ink)",
};

/**
 * A piece's picture, or, when there is none or it will not load, a plain tile with the piece's
 * name: never the browser's broken-image icon.
 */
export function PieceImage({
  src,
  name,
  className,
  style,
  fallbackClassName,
  fallbackStyle,
}: {
  src: string | null;
  name: string;
  className?: string;
  style?: CSSProperties;
  fallbackClassName?: string;
  /**
   * The tile's colours where no document page sets the brand variables it reads (the Artwork
   * tiles: their own ground, DG-619).
   */
  fallbackStyle?: CSSProperties;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src)
    return (
      <span
        className={cn(
          "grid place-items-center overflow-hidden rounded-sm border border-dashed p-1 text-center text-caption leading-tight",
          fallbackClassName,
        )}
        style={
          fallbackStyle
            ? { ...FALLBACK_STYLE, ...fallbackStyle }
            : FALLBACK_STYLE
        }
        data-picture-fallback=""
      >
        {name}
      </span>
    );
  return (
    <img
      alt=""
      src={src}
      className={className}
      style={style}
      draggable={false}
      onError={() => setFailed(src)}
    />
  );
}

/**
 * The empty margin left of the mark in the logo piece (119 of 900), so its ink meets the text.
 * A logo placed by `rect` is drawn as the document draws it, its box exactly the rect's place.
 */
const LOGO_CLEAR_SPACE = "-13.3%";

/** One CSS pixel (96 per inch) as a share of the page width, in container-width units. */
const PX_IN_CQW = 100 / ((PAGE_MM.width / 25.4) * 96);

/**
 * The organization's base lockup, the document's logo when no picture exists (`CoverLogo`'s
 * `BaseLockup`), at the print's size on this scaled page: unplaced, the print's `h-10` (40 px) and
 * its 16 px / 28 px text, each as the share of an A4 page it is there; placed by `rect`, the
 * rect's box.
 */
function LockupSample({ rect }: { rect?: DocumentZoneLook["rect"] }) {
  const height = rect
    ? rect.h * (PAGE_MM.height / PAGE_MM.width) * 100
    : 40 * PX_IN_CQW;
  return (
    <span
      className="block"
      style={{
        height: `${height}cqw`,
        fontSize: `${16 * PX_IN_CQW}cqw`,
        lineHeight: `${28 * PX_IN_CQW}cqw`,
        // The sample paper is always white: the lockup takes the paper's ink, never the app theme's.
        color: "var(--atlas-brand-ink)",
      }}
      data-document-lockup=""
    >
      <BaseLockup className="h-full leading-[inherit] text-[color:var(--atlas-brand-ink)]" />
    </span>
  );
}

function ZonePicture({
  zone,
  artSrc,
  logos,
  bare = false,
  place,
}: {
  zone: DocumentZoneLook;
  artSrc: (slug: string) => string | null;
  logos?: CoverLogos | undefined;
  /** A card's page draws no words, so a logo without a picture is a bare tile there. */
  bare?: boolean;
  /** DG-581: the zone's place in the closing band's box instead of on the page (`zoneStyle`). */
  place?: CSSProperties | undefined;
}) {
  const { artwork } = useDesignData();
  const artName = (slug: string) =>
    artwork.find((piece) => piece.id === slug)?.label ?? slug;
  const inverse = zone.piece === "inverse";
  const art = logos?.[inverse ? "inverse" : "primary"] ?? null;
  const logo =
    zone.content === "logo"
      ? ((art ? artSrc(art) : null) ?? packLogoSrc(inverse))
      : null;
  if (zone.content === "logo" && !logo)
    return (
      <span
        className="absolute"
        // Unplaced, the zone hugs the lockup (the print draws it at its own width), so the
        // editor's frame measures what prints; a rect keeps the rect's width.
        style={{
          ...(place ?? zoneStyle(zone, 0.2)),
          ...(zone.rect ? {} : { width: "max-content" }),
        }}
        data-document-zone={zone.id}
        data-anchor={zone.anchor ?? undefined}
      >
        <LockupSample rect={zone.rect} />
      </span>
    );
  if (zone.content === "logo")
    return (
      <span
        className="absolute"
        style={place ?? zoneStyle(zone, 0.2)}
        data-document-zone={zone.id}
        data-anchor={zone.anchor ?? undefined}
      >
        <PieceImage
          src={logo}
          name={bare ? "" : "Logo"}
          className="block h-auto w-full"
          style={zone.rect ? undefined : { marginLeft: LOGO_CLEAR_SPACE }}
          fallbackClassName="aspect-[3/1] w-full"
        />
      </span>
    );
  if (zone.content === "art" && zone.piece) {
    const src = artSrc(zone.piece);
    if (!src) return null;
    return (
      <span
        className="absolute"
        style={place ?? zoneStyle(zone, 0.5)}
        data-document-zone={zone.id}
        data-anchor={zone.anchor ?? undefined}
        data-art={zone.piece}
      >
        <PieceImage
          src={src}
          name={artName(zone.piece)}
          className="block h-auto w-full"
          fallbackClassName="aspect-video w-full"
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
  logos,
}: {
  look: DocumentLook;
  page: DocumentPageKind;
  className?: string;
  /** Sample copy instead of bars: the read screen (module comment). */
  sample?: boolean;
  /** The cover logo the document draws (module comment); absent: the pack's logo piece. */
  logos?: CoverLogos | undefined;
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
        .filter(
          (zone) =>
            zone.content === "art" &&
            zone.on !== "closing" &&
            onPage(zone, page),
        )
        .map((zone) => (
          <ZonePicture key={zone.id} zone={zone} artSrc={artSrc} />
        ))}
      {sample ? (
        <SamplePageText page={page} look={look} />
      ) : (
        <PageText page={page} look={look} />
      )}
      {page === "closing" ? (
        <>
          <ClosingBandFill />
          {/* DG-581: the band's own pictures, under its text, over its fill; DG-598: clipped
              to the band. */}
          <span
            className="absolute inset-0"
            style={CLOSING_ART_CLIP}
            data-closing-clip=""
          >
            {look.zones
              .filter((zone) => zone.on === "closing")
              .map((zone) => (
                <ZonePicture
                  key={zone.id}
                  zone={zone}
                  artSrc={artSrc}
                  logos={logos}
                  bare={!sample}
                  place={closingZoneStyle(zone)}
                />
              ))}
          </span>
          <ClosingBandText sample={sample === true} />
        </>
      ) : null}
      {look.zones
        .filter(
          (zone) =>
            zone.content !== "art" &&
            zone.on !== "closing" &&
            onPage(zone, page),
        )
        .map((zone) => (
          <ZonePicture
            key={zone.id}
            zone={zone}
            artSrc={artSrc}
            logos={logos}
            bare={!sample}
          />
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
  logos,
}: {
  look: DocumentLook;
  variables: Record<string, string>;
  /** The cover logo the document draws (`DocumentPage`). */
  logos?: CoverLogos | undefined;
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
            logos={logos}
          />
          <span className="text-caption text-muted-foreground">
            {PAGE_LABELS[page]}
          </span>
        </li>
      ))}
    </ul>
  );
}
