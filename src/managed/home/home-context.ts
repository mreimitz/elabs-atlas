/**
 * DG-489: what the Home frame hands every slot. A slot reads its own loader from `slots`, draws
 * its own skeleton, failure and rows, and never waits for another slot.
 */
import type { PersonState } from "./model";
import type { HomeSlots } from "./slot-loader";

export interface HomeContext {
  /** The page's server reads, one timed loader each. */
  slots: HomeSlots;
  /** The body is one column (under the frame's breakpoint). */
  narrow: boolean;
  /** The page's clock for relative dates, read once per render of the frame. */
  now: number;
  /** The person's state, or `null` until the reads that decide it answered. */
  state: PersonState | null;
}

/** Every slot component takes the frame's context and nothing else. */
export interface HomeSlotProps {
  home: HomeContext;
}
