/**
 * The chrome the docked side panels share: the Inspector (DG-14) and the Details panel (DG-190)
 * are both the published `InspectorPanel` (`compat/flow`), beside the canvas or document on a
 * tablet or desktop and over it on a phone. One definition, so the two never drift.
 */

/** A phone: over the canvas while open; closed, the canvas under it takes the pointer again. */
export const PANEL_OVERLAY_CLASS =
  "absolute inset-0 z-10 data-[state=collapsed]:pointer-events-none";

/** A phone's open panel takes the whole width. */
export const PANEL_OVERLAY_WIDTH = "100%";
