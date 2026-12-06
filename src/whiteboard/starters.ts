/**
 * DG-533: the text a new whiteboard is created with: a starter (blank first) with the name the
 * author typed as its title. Pure, so the Create dialog's text is tested without a browser.
 */
import {
  WHITEBOARD_STARTERS,
  type WhiteboardStarterId,
} from "../spec/whiteboard-starters.mjs";
import { WHITEBOARD_LABELS } from "./labels";

export type { WhiteboardStarterId };

/** The built-in starters in the order the Create dialog shows them: blank first. */
export const WHITEBOARD_STARTER_IDS: readonly WhiteboardStarterId[] =
  Object.freeze(["blank", "architecture-review", "decision-board"]);

export interface WhiteboardStarter {
  readonly id: string;
  readonly label: string;
  readonly text: string;
}

/** The built-in starters as cards. */
export function builtInWhiteboardStarters(): WhiteboardStarter[] {
  return WHITEBOARD_STARTER_IDS.map((id) => ({
    id,
    label: WHITEBOARD_LABELS.starterNames[id],
    text: WHITEBOARD_STARTERS[id],
  }));
}

const TOP_TITLE = /^title:[^\n]*$/m;

/**
 * `text` with its top-level `title:` line set to `name` (a JSON string, which YAML reads as the
 * same string). Every other byte stays. A source without a top-level title gets one first.
 * An empty `name` leaves the text as it is.
 */
export function namedWhiteboardText(text: string, name: string): string {
  const title = name.trim();
  if (!title) return text;
  const line = `title: ${JSON.stringify(title)}`;
  return TOP_TITLE.test(text)
    ? text.replace(TOP_TITLE, () => line)
    : `${line}\n${text}`;
}
