/**
 * DG-158 polish (owner report 2026-10-18): one header row for every editing mode. The page
 * draws the row and pins the switches at its end; the visual editor draws its fixed toolbar
 * into the row's slot (a portal), so nothing moves when the mode changes. Without a slot
 * (a phone's pane, a test), the editor draws its own row as before.
 */
import { createContext, useContext } from "react";

export interface ToolbarSlot {
  /** Where the fixed toolbar is drawn; null until the row has mounted. */
  element: HTMLElement | null;
}

export const ToolbarSlotContext = createContext<ToolbarSlot | null>(null);

/** The page's toolbar slot, or null when the editor keeps its own row. */
export function useToolbarSlot(): ToolbarSlot | null {
  return useContext(ToolbarSlotContext);
}
