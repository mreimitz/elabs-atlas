/**
 * DG-611: where a conflict notice is drawn when the design cards carry the choice: above the
 * cards, so it is read before a card is chosen. Its own small module: the Properties window
 * reads it at once, while the design blocks that draw into it load on demand.
 */
import { createContext } from "react";

/** The element above the cards; null: the notice stays in its block. */
export const DesignNoticeSlot = createContext<HTMLElement | null>(null);
