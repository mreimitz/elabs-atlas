/**
 * Published diagrams carry no notes (they are private), but a note takes room on the canvas
 * and the layout arranges everything around it. So a published file keeps each note as an
 * invisible placeholder of the same height: the offline viewer then lays out the same scene
 * the editor did. `NoteNode` draws a text that starts with this mark as nothing.
 */
export const NOTE_PLACEHOLDER_MARK = "⁠";

/** One word per line: wider than half a note's text column, narrower than the column. */
const LINE_WORD = "mmmmmmmmmmmm";

/** A placeholder text that wraps to `lines` lines in a note card. */
export function notePlaceholder(lines: number): string {
  const count = Math.max(1, Math.min(40, Math.round(lines)));
  return NOTE_PLACEHOLDER_MARK + Array(count).fill(LINE_WORD).join(" ");
}

/** Whether a note's text is a placeholder (draw nothing). */
export function isNotePlaceholder(text: string | undefined): boolean {
  return text?.startsWith(NOTE_PLACEHOLDER_MARK) === true;
}

/** Lines a note of `text` needs when the canvas could not be measured (about 30 characters a line). */
export function estimateNoteLines(text: string): number {
  return Math.max(1, Math.ceil(text.length / 30));
}
