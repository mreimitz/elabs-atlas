/**
 * DG-178: a design piece's picture as a menu icon (the Insert menu's "Design pictures" group,
 * owner report 2026-10-19): the piece's current picture on a light or dark swatch, so an author
 * sees what each entry places. One component per slug, memoised, so a menu's rows keep their
 * identity across renders.
 */
import { cn } from "@elabs-ai/components-ui";
import { useContentArtwork } from "../../catalog/content-artwork";
import { designPictureUrl } from "../../catalog/design-overrides";
import type { ToolIcon, ToolIconProps } from "./tools";

const icons = new Map<string, ToolIcon>();

export function DesignPieceIcon(
  slug: string,
  tone: "light" | "dark",
): ToolIcon {
  const key = `${slug}:${tone}`;
  let icon = icons.get(key);
  if (!icon) {
    icon = function PieceIcon({ className }: ToolIconProps) {
      // DG-569: the picture of the document's own design first.
      const own = useContentArtwork();
      return (
        <span
          aria-hidden
          data-slot="design-piece-icon"
          // Wider than a glyph (a streak is a wide picture); the row's icon size is overridden.
          className={cn(
            className,
            "inline-flex h-4 w-8 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border",
            tone === "dark" ? "bg-foreground" : "bg-background",
          )}
        >
          <img
            src={designPictureUrl(slug, own)}
            alt=""
            draggable={false}
            className="h-full w-full object-contain"
          />
        </span>
      );
    };
    icons.set(key, icon);
  }
  return icon;
}
