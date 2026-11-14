import type { PublishedViewState } from "../viewer/manifest";
import { currentMode } from "../shell/mode-store";
import { viewOverridesOf } from "../shell/view-overrides-store";
import { overrideDocKey } from "../state/override-key";
import { parseRoute } from "../routes/use-hash";

/**
 * What the live canvas shows that the file's text does not say, so the offline viewer lays the
 * same scene out: this viewer's direction and node-style choice (view mode only, as the canvas
 * applies it), the zones folded on the canvas, and the number of lines each note took. Read
 * from the mounted technical canvas; anything it cannot read is left out and the viewer falls
 * back to the file's own values (a note then gets an estimated height).
 */
export function liveViewState(
  path: string | null,
  /** DG-234: zones the detail level folds (not the reader's folds): never listed. */
  detailFolded: ReadonlySet<string> = new Set(),
): PublishedViewState {
  const state: PublishedViewState = {};
  if (currentMode() === "view") {
    const route = parseRoute(window.location.hash);
    const overrides = viewOverridesOf(
      overrideDocKey(path, route.kind === "doc" ? route.share : undefined),
    );
    if (overrides.direction) state.direction = overrides.direction;
    if (overrides.nodeStyle) state.nodeStyle = overrides.nodeStyle;
  }
  const flow = document.querySelector<HTMLElement>(
    '[data-lens-pane="technical"] .react-flow',
  );
  if (!flow) return state;
  const collapsed: string[] = [];
  const noteLines: (number | undefined)[] = [];
  for (const node of flow.querySelectorAll<HTMLElement>(
    ".react-flow__node[data-id]",
  )) {
    const id = node.dataset.id ?? "";
    if (
      node.querySelector(
        '[data-slot="arch-zone-header"] [aria-expanded="false"]',
      ) &&
      !detailFolded.has(id)
    )
      collapsed.push(id);
    const index = /^note:(\d+)$/.exec(id)?.[1];
    const text = node.querySelector("p");
    if (index !== undefined && text) {
      const line = parseFloat(getComputedStyle(text).lineHeight);
      if (line > 0) noteLines[Number(index)] = text.offsetHeight / line;
    }
  }
  state.collapsed = collapsed;
  state.noteLines = noteLines;
  return state;
}
