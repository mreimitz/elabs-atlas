import { useEffect } from "react";
import { CommentsReader } from "../comments/comments-reader";
import { layoutBridge } from "../layout/layout-bridge";
import { CanvasPane } from "../panes/canvas-pane";
import { WORKSPACE_ID } from "../shell/diagram-shell";
import {
  exitPresentation,
  markPresented,
  presentingEscape,
} from "./presentation-mode";

/** The view's strings, in one place (`conventions/i18n-strings`). */
const PRESENTATION_LABELS = {
  region: "Diagram presentation",
} as const;

/**
 * DG-18 — the canvas alone, full viewport: no sidebar, top bar, editor, issues or inspector.
 * A fresh canvas mount, so the diagram is laid out and fitted to the whole screen; the title
 * block and legend come with the canvas. Esc leaves (unless a card or menu takes it first:
 * Radix marks the event handled; or an open comments reader, which closes instead). View-only (review-wave3 M3): the canvas takes no edit, and a
 * DG-15 layout prompt left open by the editor's canvas is dropped on the way in and out.
 * DG-218: a hosted diagram's comment marks show on the canvas; a click on one opens its thread
 * read-only (`CommentsReader`), and no comment is written here.
 */
export function PresentationView() {
  useEffect(() => {
    markPresented();
    layoutBridge.dismiss();
    document.getElementById(WORKSPACE_ID)?.focus();
    let frame = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      const outcome = presentingEscape(event);
      if (outcome === null) return;
      if (outcome === "exit") {
        exitPresentation();
        return;
      }
      // A card, a menu or the comments reader took this Escape. A node or flow React Flow
      // blurred on it gets focus back from the canvas (`use-canvas-interaction.ts`, review-wave3
      // M3), a frame earlier than this; anything else that left focus on <body> (the closed
      // reader's) lands on the presentation region.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) {
          document.getElementById(WORKSPACE_ID)?.focus();
        }
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      cancelAnimationFrame(frame);
      layoutBridge.dismiss();
    };
  }, []);

  return (
    <main
      id={WORKSPACE_ID}
      tabIndex={-1}
      aria-label={PRESENTATION_LABELS.region}
      className="relative h-svh w-full bg-background focus-ring-inset"
    >
      <CanvasPane presenting />
      <CommentsReader />
    </main>
  );
}
