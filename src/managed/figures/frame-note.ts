/**
 * DG-476 slice 2 (lead calls 2026-12-19, Q2): what the person exporting is told when a figure's
 * style frame could not be drawn, or came out over the budget. The note is short and quiet,
 * in the caption style under the figure, on paper and the story's print page only, never on
 * screen; it names the style, never the cause. The render service also writes one log line per
 * such frame (`frameLogNotes`, read from the print page), with the reason in a fixed word.
 */
import type { FigureFrameReport } from "./figure-renderer";

export const FRAME_NOTE_LABELS = {
  styles: { dots: "Dots", pencil: "Pencil", walls: "Walls" } as Record<
    string,
    string
  >,
  failed: (style: string) =>
    `Shown as a line drawing instead of the ${style} style.`,
  overBudget: (style: string) => `The ${style} style makes a large image here.`,
};

/** A style's name as a reader reads it; an unknown one is left out of the note. */
function styleName(style: string): string | null {
  return Object.hasOwn(FRAME_NOTE_LABELS.styles, style)
    ? FRAME_NOTE_LABELS.styles[style]!
    : null;
}

/** The note under a figure whose frames did not all come out drawn; null when they did. */
export function frameNote(
  frames: readonly FigureFrameReport[] | undefined,
): string | null {
  const said = new Set<string>();
  for (const frame of frames ?? []) {
    if (frame.state === "drawn") continue;
    const name = styleName(frame.style);
    if (!name) continue;
    said.add(
      frame.state === "failed"
        ? FRAME_NOTE_LABELS.failed(name)
        : FRAME_NOTE_LABELS.overBudget(name),
    );
  }
  return said.size ? [...said].join(" ") : null;
}

export type FrameLogReason = "draw-failed" | "over-50MB";

export interface FrameLogNote {
  readonly figure: string;
  readonly style: string;
  readonly reason: FrameLogReason;
}

/** One log note per frame that did not come out drawn, for the figure `figure`. */
export function frameLogNotes(
  figure: string,
  frames: readonly FigureFrameReport[] | undefined,
): FrameLogNote[] {
  return (frames ?? []).flatMap((frame) =>
    frame.state === "drawn"
      ? []
      : [
          {
            figure,
            style: frame.style,
            reason:
              frame.state === "failed"
                ? ("draw-failed" as const)
                : ("over-50MB" as const),
          },
        ],
  );
}
