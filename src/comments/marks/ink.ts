/**
 * DG-207-b, DG-664 — the eight inks (six until DG-664). Colour is the person: their ink comes from
 * a stable hash of their id, the same on every surface (owner decision 2026-10-29, "one avatar
 * colour everywhere"): their face wherever it appears, and their comment marks and chips.
 * This replaces DG-207-b's "stored ink wins": the server still stores and sends an index
 * (`subjects.marker_color` as `markerColor`, DG-203), but no colour reads it any more. Two people
 * may share an ink; the owner accepted that.
 *
 * `--comment-ink-N` (`src/index.css`) is the theme's own `--person-ink-N`. A pack that names no
 * people colours gets the chart token of `INK_TOKENS` instead, per scheme.
 *
 * Contrast in the neutral pack, computed from its theme files (WCAG): the pen stroke on
 * `--canvas` (needs 3:1), then an avatar's initials (`inkWash`: 45% ink in `--foreground` on 24%
 * ink in `--card`; needs 4.5:1). `scripts/tests/comment-marks-shapes.test.mjs` computes both sets.
 *
 * | ink | hue    | light       | dark         | chart token, light | chart token, dark |
 * | --- | ------ | ----------- | ------------ | ------------------ | ----------------- |
 * | 0   | blue   | 3.31 / 5.81 | 5.63 / 6.46  | 3.77 / 6.02        | 7.15 / 6.66       |
 * | 1   | teal   | 3.09 / 5.68 | 12.68 / 7.17 | 6.89 / 7.07        | 10.97 / 7.05      |
 * | 2   | green  | 7.04 / 7.11 | 5.53 / 6.42  | 8.26 / 7.40        | 5.42 / 6.40       |
 * | 3   | amber  | 3.06 / 5.66 | 12.14 / 7.13 | 3.41 / 5.86        | 3.94 / 6.09       |
 * | 4   | orange | 5.05 / 6.53 | 6.76 / 6.61  | 3.69 / 5.99        | 11.63 / 7.10      |
 * | 5   | red    | 3.04 / 5.56 | 9.25 / 6.89  | 9.33 / 7.60        | 14.93 / 7.30      |
 * | 6   | pink   | 4.55 / 6.36 | 6.02 / 6.51  | 12.32 / 8.09       | 3.73 / 6.04       |
 * | 7   | violet | 7.40 / 7.21 | 3.97 / 6.13  | 9.48 / 7.64        | 16.22 / 7.37      |
 *
 * The resolved pencil grey is `--muted-foreground`; the test keeps every ink 0.09 (OKLab) from it.
 */

export const INK_COUNT = 8;

/** The theme's own colour of an ink: optional in a pack (docs/organization-pack.md, "Theme"). */
export const personInkToken = (index: number) => `--person-ink-${index}`;

/** The chart token an ink takes, per scheme, where the theme names no people colours: the one
 * place they are chosen (`src/index.css` mirrors it, and the token test compares the two). */
export const INK_TOKENS = {
  light: [
    "--chart-seq-3",
    "--chart-seq-5",
    "--chart-div-neg-2",
    "--chart-8",
    "--chart-6",
    "--chart-seq-6",
    "--chart-seq-7",
    "--chart-mono-6",
  ],
  dark: [
    "--chart-seq-4",
    "--chart-4",
    "--chart-div-neg-1",
    "--chart-div-mid",
    "--chart-12",
    "--chart-7",
    "--chart-seq-2",
    "--chart-10",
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

/**
 * The four hands a person's ring is drawn in (DG-664): a full turn, one that stops short, a broad
 * nib, and two turns. With the eight inks they make 32 looks.
 */
export const HANDS = ["round", "open", "heavy", "double"] as const;
export type Hand = (typeof HANDS)[number];

/**
 * A person's hand, from the same hash as their ink but from other bits of it: the ink is the
 * hash's lowest three bits, so `% 4` would tie every ink to one hand.
 */
export function personHand(subjectId: string): Hand {
  return HANDS[(hash(subjectId) >>> 13) & 3]!;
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
