/**
 * DG-178: the arithmetic of the paged view's artwork layer (`design-edit-layer.tsx`): where a
 * dropped picture's centre sits on its page, and what a key does. Pure, so it is unit tested
 * without a browser.
 *
 * DG-328 (RS-27 concept section 4.1): a page design's own pictures are no longer moved or removed
 * here; the document's own decorations are (`decoration-edit.ts`). `documentDesignHome` finds
 * where a person who may change document designs changes this one: its entry in Design.
 */
import {
  readDocumentDesignsSection,
  type DocumentDesignsSectionReader,
} from "./document-export/designs/zones";
import { escapeOwnedByOverlay } from "../shell/layer-stack"; // DG-186

/**
 * The pictures the edit layer grabs: a design rule's (`data-rule`) and the document's own
 * decorations (`data-offset`), on the page box or inside a band (owner report 2026-10-21: a
 * design picture drawn in a band showed in edit mode but could not be grabbed).
 */
export const EDITABLE_PICTURES = [
  ".pagedjs_pagebox > img.atlas-page-art[data-rule]",
  ".pagedjs_pagebox > img.atlas-page-art[data-offset]",
  '[data-print-bleed="band"] > img.atlas-band-art[data-rule]',
  '[data-print-bleed="band"] > img.atlas-band-art[data-offset]',
].join(", ");

/** The range a stored centre may take (`server/managed/design-layouts.mjs`). */
const POSITION = { min: -0.5, max: 1.5 } as const;

const clamp = (value: number) =>
  Math.min(POSITION.max, Math.max(POSITION.min, value));
const round = (value: number) => Math.round(value * 10000) / 10000;
/** The shares a dropped centre snaps to: the page's edges, quarters and middle. */
const SNAP_STOPS = [0, 0.25, 0.5, 0.75, 1] as const;
const SNAP_WITHIN = 0.02;

/**
 * Owner walk-through 2026-10-19: a centre near an edge, a quarter or the middle of the page
 * settles on it, so pictures line up without a steady hand.
 */
export function snapShare(value: number): number {
  for (const stop of SNAP_STOPS)
    if (Math.abs(value - stop) <= SNAP_WITHIN) return stop;
  return value;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The centre of `picture` as shares of `page` (both in the same pixels). */
export function centreShare(picture: Box, page: Box): { x: number; y: number } {
  if (page.width <= 0 || page.height <= 0) return { x: 0.5, y: 0.5 };
  return {
    x: round(
      clamp((picture.left + picture.width / 2 - page.left) / page.width),
    ),
    y: round(
      clamp((picture.top + picture.height / 2 - page.top) / page.height),
    ),
  };
}

/** One arrow-key step, as a share of the page: 1 %, or 5 % with Shift. */
export function nudgeStep(shift: boolean): number {
  return shift ? 0.05 : 0.01;
}

/** What a key does while pictures are being edited; `null`: nothing, leave the key alone. */
export type DesignEditKey =
  | { kind: "end" }
  | { kind: "remove" }
  | { kind: "nudge"; dx: number; dy: number };

/**
 * The picture-editing keys: Escape ends picture editing, Delete or Backspace removes the
 * selected picture, the arrows move it. DG-186: while a dialog, menu, popover or list is open
 * anywhere, or another layer already used the key, every key is left alone; keys typed into a
 * field are too.
 */
export function designEditKey(
  event: Pick<
    KeyboardEvent,
    "key" | "shiftKey" | "defaultPrevented" | "target"
  >,
  hasSelection: boolean,
  root?: ParentNode,
): DesignEditKey | null {
  if (escapeOwnedByOverlay(event, root)) return null;
  const target = event.target as Element | null;
  if (
    typeof target?.closest === "function" &&
    target.closest(
      "input, textarea, select, [contenteditable], [role=listbox], [role=menu]",
    )
  )
    return null;
  if (event.key === "Escape") return { kind: "end" };
  if (!hasSelection) return null;
  if (event.key === "Delete" || event.key === "Backspace")
    return { kind: "remove" };
  const step = nudgeStep(event.shiftKey);
  const delta: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const at = delta[event.key];
  return at ? { kind: "nudge", dx: at[0], dy: at[1] } : null;
}

/** The reads `documentDesignHome` makes: the Design area, its section listing, publications. */
export type DesignHomeReader = DocumentDesignsSectionReader;

/**
 * Where design `name` is changed, for the person reading: `null` when they may not change
 * document designs (the Design area's viewer hint for its Document designs section, which the
 * server checks again on every draft), else the library id of the published document design
 * whose `design:` is `name` (`documentId`, null when none is listed, so the section itself is
 * the place). One unreadable design does not hide the others. The reads are the design
 * loader's own (`zones.ts` `readDocumentDesignsSection`), kept with it; a failed read rejects.
 */
export async function documentDesignHome(
  client: DesignHomeReader,
  name: string,
): Promise<{ documentId: string | null } | null> {
  const section = await readDocumentDesignsSection(client);
  if (!section?.mayChange) return null;
  const { current } = await section.designs();
  const found = current.find(({ manifest }) => manifest.design === name);
  return { documentId: found ? found.read.document.id : null };
}
