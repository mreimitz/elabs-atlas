/**
 * DG-166: what a document design is. A design is data: its name and label, the print CSS it adds
 * to the shared page frame (`../print.css`), the palette that CSS reads, its cover, whether it
 * has a contents page, the running boxes of its page frame, and where its artwork goes. The paged
 * view and the PDF read the same design (`print-document.tsx` lays both out), so they match.
 *
 * Every rule of a design's CSS is scoped under `[data-slot="document-print"][data-design="<id>"]`
 * (the print view's root carries the attribute) except its page-box rules, which are handed to
 * Paged.js only for a document of that design. Paged.js splits a selector list on every comma,
 * so no selector may hold one inside parentheses (no `:is(a, b)`).
 */
import type { DiagramFrame } from "../../figures/diagram-frame";
import type { ComponentType } from "react";
import type { DocumentDesignId } from "../../../../server/managed/document-kinds.mjs";
import type { CoverFields } from "../cover-fields";
import type { DocumentCoverMark } from "./cover-logo";

export type { DocumentDesignId };

/** A page-margin box a design can write into. */
export type RunningBoxName =
  "top-center" | "bottom-left" | "bottom-center" | "bottom-right";

/**
 * What a running box shows: the document title (`--atlas-print-title`), the page number
 * (`--atlas-page-label`), the footer mark ("Internal", `--atlas-print-mark`), or the title and
 * the number as `title | n`.
 */
export type RunningContent = "title" | "page" | "mark" | "title-page";

export interface RunningBox {
  box: RunningBoxName;
  content: RunningContent;
  /** The font size, a CSS length (default `8.5pt`). */
  size?: string;
  /** The font weight (default: the page's). */
  weight?: number;
  /** The text colour, a CSS colour or `var()` (default `var(--muted-foreground)`). */
  color?: string;
  /** A hairline above the box (default none). */
  rule?: boolean;
}

/**
 * Where a decoration sits on its page (`page-art.ts`): a corner, the middle of a side, the middle
 * of the top or bottom edge, or `behind-next` (full page width, centred on the next figure or
 * card on that page).
 */
export type DecorationAnchor =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "left-middle"
  | "right-middle"
  | "top"
  | "bottom"
  | "behind-next";

/** A design's artwork: `design/<slug>`, drawn from its release file (`designSrc`). */
export type DesignArt = `design/${string}`;

/**
 * A placement rule: the design puts `art` at `at` on the cover, or on chapter openers (the
 * headings of the body's top level). `every` places it on every n-th opener (default 1, all);
 * `alternate` swaps a left anchor for its right one (and back) on every other placed opener.
 * `closing` (DG-581) puts it in the document's closing band: the body's last band, when nothing
 * printed follows it, drawn as a band's own picture (under the band text, over the band fill).
 */
export interface DesignPlacement {
  on: "cover" | "chapter" | "every" | "closing";
  startPage?: number;
  endPage?: number;
  art: DesignArt;
  at: DecorationAnchor;
  /** The art's width as a share of the page width, 0.05 to 1. */
  size: number;
  /** Runs off the page edge (true) or stays inside the page margins (false). */
  bleed: boolean;
  every?: number;
  alternate?: boolean;
  /**
   * DG-178: moved by hand: the art's centre as shares of the page width and height (-0.5 to
   * 1.5), always together. The art then sits there; `at` names the side `alternate` mirrors.
   */
  x?: number;
  y?: number;
}

export interface DocumentFrame {
  "closing-bottom"?: number;
  margin?: Partial<Record<"top" | "right" | "bottom" | "left", number>>;
  "page-number-offset"?: number;
  "running-start-page"?: 1 | 2;
}
export interface DocumentDesign {
  /** Published identity is separate from the fixed rendering family. */
  name?: string;
  artSources?: Readonly<Record<string, string | null>>;
  frame?: DocumentFrame;
  theme?: import("../../../themes/content-root.mjs").ContentThemeInput;
  cover?: boolean;
  id: DocumentDesignId;
  /** The design's name for people, such as "Whitepaper". */
  label: string;
  /** The print CSS the design adds to the shared page frame. */
  css: string;
  /** The palette its CSS reads: custom properties set on the element the pages are drawn in. */
  variables: Readonly<Record<string, string>>;
  /** The cover: the first page. */
  Cover: ComponentType<{
    fields: CoverFields;
    /** The placements the document is laid out with (DG-178: the tenant's layout, if stored). */
    placements: readonly DesignPlacement[];
    /**
     * DG-328 G: the published document design's cover logo, its picture and place; absent: the
     * theme's place and the base lockup, as before.
     */
    logo?: DocumentCoverMark;
  }>;
  /** Whether the document gets a contents page after the cover. */
  contents: boolean;
  /** Optional saved native contents typography or leaders. */
  nativeContents?: boolean;
  nativeLists?: boolean;
  /** The running boxes of every page after the cover; the cover has none. */
  running: readonly RunningBox[];
  /** Where the design's artwork goes. */
  placements: readonly DesignPlacement[];
  /** DG-328 G: the cover logo the published document design gives (`loadDocumentCoverMark`). */
  logo?: DocumentCoverMark;
  /**
   * DG-467: the published document design's default frame for its diagram embeds
   * (`figures.diagram-frame`); absent: none chosen (an embed without a frame draws as before).
   */
  diagramFrame?: DiagramFrame;
}
