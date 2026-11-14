/**
 * DG-244 — the calm ink of the sequence, process, tree, erd and marketecture drawings.
 * Neutral tokens only (no hue in either shipped theme); green (`--primary`, reached through `--ring`
 * on a selected edge) is the one accent. A meaning a colour used to carry is said by a head, a
 * dash, a label or a glyph instead (WCAG 1.4.1).
 *
 * Kept apart from the architecture flow tokens (`--flow-edge*`, `KIND_STROKE`): those belong to
 * the architecture flow look and may change underneath these kinds.
 */

/** Every connector line and its head: messages, process flows, tree links, relations, arrows. */
export const CALM_LINE = "var(--muted-foreground)";

/** Frames and quiet strips: a fragment's frame, an activation bar, a schema or entity strip. */
export const CALM_FRAME = "var(--border-strong)";
