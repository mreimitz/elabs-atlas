/**
 * DG-168: a Design piece shown where it lands, on a small A4 page thumbnail. The page is drawn
 * with a few grey lines of text; the artwork is placed at its anchor with its width as a share
 * of the page width, inset by the page margin when it does not bleed. A dark piece is shown on a
 * dark page. Only a preview: the print layout owns the real placement.
 */
import type { CSSProperties } from "react";
import { cn } from "@elabs-ai/components-ui";
import type { DecorationAnchor } from "../../server/managed/document-references.mjs";

/** The page margin of the thumbnail when a piece does not bleed, as a share of the page width. */
const MARGIN = 0.07;

/** Where the artwork's box stands on the page for each anchor. */
export function anchorStyle(
  at: DecorationAnchor,
  size: number,
  bleed: boolean,
): CSSProperties {
  const edge = bleed ? "0" : `${MARGIN * 100}%`;
  const width = `${Math.min(1, Math.max(0.05, size)) * 100}%`;
  const style: CSSProperties = { position: "absolute", width };
  switch (at) {
    case "top-left":
      return { ...style, top: edge, left: edge };
    case "top-right":
      return { ...style, top: edge, right: edge };
    case "bottom-left":
      return { ...style, bottom: edge, left: edge };
    case "bottom-right":
      return { ...style, bottom: edge, right: edge };
    case "left-middle":
      return { ...style, top: "50%", left: edge, transform: "translateY(-50%)" };
    case "right-middle":
      return {
        ...style,
        top: "50%",
        right: edge,
        transform: "translateY(-50%)",
      };
    case "top":
      return { ...style, top: edge, left: "50%", transform: "translateX(-50%)" };
    case "bottom":
      return {
        ...style,
        bottom: edge,
        left: "50%",
        transform: "translateX(-50%)",
      };
    case "behind-next":
      // Behind the block that follows the directive: shown behind the page's second paragraph.
      return { ...style, top: "38%", left: "50%", transform: "translateX(-50%)" };
  }
}

const LINES = [0.62, 0.9, 0.84, 0.88, 0.5, 0.9, 0.86, 0.7];

export function DesignPagePreview({
  src,
  at,
  size,
  bleed,
  tone = "light",
  className,
  label,
}: {
  src: string;
  at: DecorationAnchor;
  size: number;
  bleed: boolean;
  tone?: "light" | "dark";
  className?: string;
  /** The accessible name; without one the preview is decorative. */
  label?: string;
}) {
  const dark = tone === "dark";
  return (
    <div
      data-slot="atlas-design-preview"
      data-at={at}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "relative aspect-[210/297] overflow-hidden rounded-sm border border-border shadow-sm",
        dark ? "" : "bg-white",
        className,
      )}
      // A dark page is the brand navy itself (owner report 2026-10-19: the foreground token
      // flips to paper inside a dark band, which left the thumbnail white).
      style={dark ? { background: "var(--atlas-brand-navy)" } : undefined}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        style={anchorStyle(at, size, bleed)}
        className="pointer-events-none max-w-none select-none"
      />
      <div className="absolute inset-x-[12%] top-[14%] flex flex-col gap-[6%]">
        {LINES.map((width, index) => (
          <span
            key={index}
            className={cn(
              "block h-[3px] rounded-full",
              index === 0 ? "h-[5px]" : "",
              dark ? "bg-white/30" : "bg-muted-foreground/25",
            )}
            style={{ width: `${width * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}
