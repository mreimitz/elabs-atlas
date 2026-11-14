/**
 * DG-218 — the comments of a diagram in presentation mode, read-only. The canvas draws the
 * marks and chips (the presentation's canvas has the same `CommentMarksProvider` as the page);
 * a click on one opens its thread here, over the corner of the presentation, with the shared
 * panel body in its read-only form: the thread or the list, never a composer, reply or any
 * other change. Escape closes it before it ends the presentation (`useLayer`).
 */
import { useEffect, useRef } from "react";
import { Heading, IconButton } from "@elabs-ai/components-ui";
import { X } from "lucide-react";
import { useLayer } from "../shell/layer-stack";
import { CommentsPanelBody, PANEL_LABELS } from "./comments-panel";
import { comments } from "./store";
import { useComments } from "./use-comments";

export const READER_LABELS = {
  close: "Close comments",
} as const;

export function CommentsReader() {
  const open = useComments((s) => s.panelOpen && s.visible && s.host !== null);
  const region = useRef<HTMLElement>(null);
  useLayer(open, "comments-reader", () => comments.closePanel());

  // Opened by a click on a mark or chip: the reader takes focus, so Escape and Tab reach it. It
  // takes it itself: a button would show its tooltip, which takes the first Escape.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const root = region.current;
      if (!root || root.contains(document.activeElement)) return;
      root.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open) return null;
  return (
    <aside
      ref={region}
      role="region"
      aria-label={PANEL_LABELS.title}
      tabIndex={-1}
      data-slot="comments-reader"
      data-read-only="true"
      data-diagram-export="exclude"
      className="absolute end-4 top-4 z-20 flex outline-none max-h-[calc(100svh-2rem)] w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Heading level={2} size="subtitle" className="me-auto">
          {PANEL_LABELS.title}
        </Heading>
        <IconButton
          label={READER_LABELS.close}
          icon={<X />}
          variant="ghost"
          size="icon-sm"
          onClick={() => comments.closePanel()}
        />
      </div>
      {/* Only the list scrolls (DG-273); the body's fixed rows stay put. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <CommentsPanelBody readOnly />
      </div>
    </aside>
  );
}
