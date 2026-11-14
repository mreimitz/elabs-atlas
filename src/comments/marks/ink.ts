/**
 * DG-207-b — the six marker inks. Colour is the person: their ink comes from a stable hash of
 * their id, the same on every surface (owner decision 2026-10-29, "one avatar colour
 * everywhere"): their avatar's initials wherever they appear, and their comment marks and chips.
 * This replaces DG-207-b's "stored ink wins": the server still stores and sends an index
 * (`subjects.marker_color` as `markerColor`, DG-203), but no colour reads it any more. Two people
 * may share an ink; the owner accepted that.
 *
 * Each ink is a brand-ui chart token per theme (`--comment-ink-N` in `src/index.css`). The pack's
 * dark theme may order its chart ramp differently, so the dark column names the lifted variant of
 * the same hue rather than the same token number. Contrast of the pen stroke against the
 * canvas (`--canvas`), computed from the tokens' oklch values (WCAG relative luminance):
 *
 * | ink | hue     | light token        | on light | dark token         | on dark |
 * | --- | ------- | ------------------ | -------- | ------------------ | ------- |
 * | 0   | blue    | `--chart-5`        | 8.0:1    | `--chart-2`        | 6.3:1   |
 * | 1   | magenta | `--chart-12`       | 6.7:1    | `--chart-8`        | 4.0:1   |
 * | 2   | orange  | `--chart-div-neg-2`| 5.3:1    | `--chart-div-neg-1`| 5.6:1   |
 * | 3   | green   | `--chart-8`        | 4.4:1    | `--chart-7`        | 6.9:1   |
 * | 4   | teal    | `--chart-1`        | 6.3:1    | `--chart-1`        | 7.8:1   |
 * | 5   | coral   | `--chart-7`        | 3.1:1    | `--chart-3`        | 4.7:1   |
 *
 * Every ink clears the 3:1 non-text contrast the marks need. The resolved pencil grey is
 * `--muted-foreground`.
 *
 * An avatar's initials (`inkWash`) are letters of 45% ink in `--foreground` on a wash of 24% ink
 * in `--card`. At DG-273's 50% the light coral letters read 4.4:1, under the 4.5:1 text needs;
 * at 45% every ink clears it (light 4.7–6.2:1, dark 5.6–6.0:1; the token test computes them).
 */

export const INK_COUNT = 6;

/** The tokens behind each ink, per theme (documentation and the token test read this). */
export const INK_TOKENS = {
  light: [
    "--chart-5",
    "--chart-12",
    "--chart-div-neg-2",
    "--chart-8",
    "--chart-1",
    "--chart-7",
  ],
  dark: [
    "--chart-2",
    "--chart-8",
    "--chart-div-neg-1",
    "--chart-7",
    "--chart-1",
    "--chart-3",
  ],
} as const;

/** FNV-1a, so a person's ink is the same in every browser and session. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** A person's ink index, from their id alone. */
export function inkIndex(subjectId: string): number {
  return hash(subjectId) % INK_COUNT;
}

/** The CSS colour of an ink; it follows the theme through `--comment-ink-N`. */
export function inkColor(index: number): string {
  return `var(--comment-ink-${index})`;
}

/** A person's colour (a theme token): their avatar's initials and their marks. */
export function personInk(subjectId: string): string {
  return inkColor(inkIndex(subjectId));
}

/** How much ink an avatar's wash and letters take, in percent (see the table above). */
export const INK_WASH = { fill: 24, letters: 45 } as const;

/** An avatar's initials in a colour: a light wash of it behind darker letters of the same hue. */
export function inkWash(ink: string): {
  backgroundColor: string;
  color: string;
} {
  return {
    backgroundColor: `color-mix(in oklab, ${ink} ${INK_WASH.fill}%, var(--card))`,
    color: `color-mix(in oklab, ${ink} ${INK_WASH.letters}%, var(--foreground))`,
  };
}

/** Pencil grey, the colour of a resolved thread's mark and ring. */
export const RESOLVED_INK = "var(--muted-foreground)";

/** The colour a thread draws in. */
export function threadInk(thread: {
  authorId: string;
  status: "open" | "resolved";
}): string {
  return thread.status === "resolved"
    ? RESOLVED_INK
    : personInk(thread.authorId);
}
