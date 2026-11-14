import type { FrameRect } from "./frame-math";
import { canvasChrome } from "../chrome/canvas-chrome";

/**
 * The rectangles (pane-relative px) the story camera must keep clear: the title card, legend,
 * minimap and zoom controls, and the caption. Read from the DOM so they follow resize and the
 * legend's open or closed state. Expanded documentation is reading space and must remain
 * clear just like the caption; counting only its header would hide the framed targets.
 */
export function storyOverlays(pane: HTMLElement): FrameRect[] {
  const box = pane.getBoundingClientRect();
  const rel = (r: DOMRect): FrameRect => ({
    x: r.left - box.left,
    y: r.top - box.top,
    width: r.width,
    height: r.height,
  });
  const selector = ".react-flow__panel";
  const panels = [
    ...pane.querySelectorAll<HTMLElement>(selector),
    ...(canvasChrome(pane)?.querySelectorAll<HTMLElement>(selector) ?? []),
  ];
  const out: FrameRect[] = [];
  for (const panel of panels) {
    if (panel.parentElement?.closest('[data-slot="canvas-navigation"]'))
      continue;
    if (panel.dataset.slot === "step-player") continue; // the bar itself, below
    const r = panel.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push(rel(r));
  }
  for (const element of canvasChrome(pane)?.querySelectorAll<HTMLElement>(
    '[data-slot="story-bar"],[data-slot="story-reading-panel"]',
  ) ?? []) {
    const bounds = element.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) out.push(rel(bounds));
  }
  return out;
}
