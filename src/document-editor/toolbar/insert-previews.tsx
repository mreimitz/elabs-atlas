/**
 * DG-285: the Insert gallery's previews (`ToolChoice.preview`). A band or a call to action is
 * drawn as a small page with the block in its own fill (the fills the blocks use, so a design's
 * colours show here too); a piece of artwork shows its current picture on its swatch. One
 * component per kind, memoised, so the gallery's tiles keep their identity across renders.
 */
import { cn } from "@elabs-ai/components-ui";
import type { CSSProperties } from "react";
import { useContentArtwork } from "../../catalog/content-artwork";
import { designPictureUrl } from "../../catalog/design-overrides";
import {
  BAND_FILL_DARK,
  BAND_FILL_LIGHT,
  BAND_FILL_TEAL,
} from "../../managed/blocks/whitepaper-blocks";
import type { ToolIcon, ToolIconProps } from "./tools";

const FRAME =
  "flex flex-col gap-1 overflow-hidden rounded-sm border border-border bg-card p-1.5";
const LINE = "h-1 shrink-0 rounded-full bg-muted-foreground/35";

export type BandPreviewKind = "dark" | "teal" | "light" | "cta";

const FILLS: Record<BandPreviewKind, string> = {
  dark: BAND_FILL_DARK,
  teal: BAND_FILL_TEAL,
  light: BAND_FILL_LIGHT,
  cta: BAND_FILL_DARK,
};

const bands = new Map<BandPreviewKind, ToolIcon>();

/** A band (or a call to action) between lines of text, in the block's own fill. */
export function bandPreview(kind: BandPreviewKind): ToolIcon {
  let preview = bands.get(kind);
  if (!preview) {
    const ink =
      kind === "light" ? "bg-foreground/35" : "bg-(--chart-ink-on-dark)/70";
    preview = function BandPreview({ className }: ToolIconProps) {
      return (
        <span
          aria-hidden
          data-slot="insert-preview"
          data-preview={kind}
          className={cn(FRAME, className)}
        >
          <span className={cn(LINE, "w-3/4")} />
          <span className={cn(LINE, "w-1/2")} />
          <span
            className="-mx-1.5 flex flex-1 flex-col justify-center gap-1 px-3"
            style={{ background: FILLS[kind] } as CSSProperties}
          >
            <span className={cn("h-1.5 w-1/2 rounded-full", ink)} />
            <span className={cn("h-1 w-3/4 rounded-full", ink)} />
            {kind === "cta" ? (
              <span className="mt-0.5 h-2 w-8 rounded-full bg-primary" />
            ) : null}
          </span>
          <span className={cn(LINE, "w-2/3")} />
        </span>
      );
    };
    bands.set(kind, preview);
  }
  return preview;
}

const pieces = new Map<string, ToolIcon>();

/** A design piece's current picture, large, on its light or dark swatch. */
export function designPiecePreview(
  slug: string,
  tone: "light" | "dark",
): ToolIcon {
  const key = `${slug}:${tone}`;
  let preview = pieces.get(key);
  if (!preview) {
    preview = function PiecePreview({ className }: ToolIconProps) {
      // DG-569: the picture of the document's own design first.
      const own = useContentArtwork();
      return (
        <span
          aria-hidden
          data-slot="insert-preview"
          data-preview={slug}
          className={cn(
            "flex items-center justify-center overflow-hidden rounded-sm border border-border p-1",
            tone === "dark" ? "bg-foreground" : "bg-background",
            className,
          )}
        >
          <img
            src={designPictureUrl(slug, own)}
            alt=""
            draggable={false}
            loading="lazy"
            className="h-full w-full object-contain"
          />
        </span>
      );
    };
    pieces.set(key, preview);
  }
  return preview;
}
