/**
 * DG-490: a Markdown document's cover, a miniature first page. The kind label and the title sit
 * on the design's cover band (the title is real text, cut to three lines), a few text lines
 * below. The colours are the document design's own palette, the custom properties the web view
 * reads (`DocumentDesign.variables`), or theme utilities for a design with none; the page's
 * ground and ink are theme tokens. The page starts below the card's corner badge (`top-10`), so the
 * badge never covers the kind label.
 */
import { cn } from "@elabs-ai/components-ui";
import type { DocumentCoverParts } from "./asset-cover-model";

export function DocumentCoverPage({
  parts,
  compact,
}: {
  parts: DocumentCoverParts;
  compact: boolean;
}) {
  return (
    <div
      data-slot="document-cover"
      data-design={parts.design}
      style={parts.palette}
      className="absolute inset-x-4 top-10 bottom-0 flex flex-col overflow-hidden rounded-t-sm border border-b-0 border-border bg-card mask-b-from-60%"
    >
      <div
        data-slot="document-cover-band"
        style={parts.band.style}
        className={cn(
          "flex shrink-0 flex-col gap-1",
          compact ? "px-3 py-2" : "px-4 py-3",
          parts.band.brand ? null : "bg-surface-muted text-foreground",
        )}
      >
        <span
          data-slot="document-cover-kind"
          className="truncate text-eyebrow uppercase"
        >
          {parts.label}
        </span>
        <span
          data-slot="document-cover-title"
          style={{
            display: "-webkit-box",
            WebkitLineClamp: parts.titleLines,
            WebkitBoxOrient: "vertical",
          }}
          className="overflow-hidden text-body font-medium break-words"
        >
          {parts.title}
        </span>
      </div>
      {parts.lines.length > 0 ? (
        <div
          data-slot="document-cover-lines"
          style={parts.bodyInk ? { color: parts.bodyInk } : undefined}
          className={cn(
            "flex flex-col gap-1 text-meta break-words",
            compact ? "px-3 pt-2" : "px-4 pt-3",
            parts.bodyInk ? null : "text-muted-foreground",
          )}
        >
          {parts.lines.map((line, index) => (
            <span key={index} className="line-clamp-1">
              {line}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
