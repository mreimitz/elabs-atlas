/**
 * The illustration contract's design constants (docs/illustration-standard.md):
 * the seven colour token names, the three stroke weights, the grid, the
 * isometric cell and level, slab thickness, the one-step drop, the dot pitch,
 * clearances, label typography and caps. No colour: the values an asset file
 * carries as its fallback are `file-palette.mjs`'s; what a drawing paints with
 * on a page is its theme's (`src/illustration/inline/tokens.ts`, DG-324).
 */
import { THEMES } from "./file-palette.mjs";

export { THEMES };

/** The only colour tokens an asset may name, as `var(--<token>)`. */
export const TOKENS = Object.freeze([
  "ink",
  "ink-faint",
  "paper",
  "wash",
  "shade",
  "accent",
  "accent-2",
]);

/**
 * The three stroke weights, in screen pixels (non-scaling): `detail` for face details and the
 * seams a solid hides, `hairline` for lines, `emphasis` for a solid's outline and the subject.
 */
export const STROKE = Object.freeze({
  detail: 0.75,
  hairline: 1,
  emphasis: 1.5,
});
export const STROKE_WEIGHTS = Object.freeze([0.75, 1, 1.5]);

/** Layout constants, in pixels. RADIUS is the brand theme's 4 px corner. */
export const GRID = 8;
export const RADIUS = 4;
export const CELL = 32;
export const LEVEL = 16;
export const SLAB = 8;
export const DROP = 4;
export const DOT_PITCH = 8;
export const DOT_R = 2;
export const CLEARANCE = 4;
export const ARROW = Object.freeze({ length: 8, half: 3.5, doubleHalf: 5.5 });
export const DOUBLE_OFFSET = 2;

/** Label typography: the brand body font stack, one size, bold only for the subject. */
export const FONT = Object.freeze({
  family: "'Source Sans 3', 'Source Sans Pro', Inter, Arial, sans-serif",
  size: 12,
  small: 10,
  subjectWeight: 600,
  /** Average advance per character as a share of the size (audit estimate). */
  advance: 0.56,
});

/**
 * DG-237: the motion contract's one clock and its sequence limits. The modes are `none` (the
 * default), `reveal` (parts draw on in steps), `step` (parts appear with the story's steps) and
 * `loop` (flow or pulse repeats). The static frame is always the complete figure.
 */
export const MOTION_MODES = Object.freeze(["none", "reveal", "step", "loop"]);
export const CLOCK = Object.freeze({ fast: 160, step: 480, hold: 720 });
export const MOTION_LIMITS = Object.freeze({ steps: 8, perStep: 2 });

/** Caps on one asset. */
export const LIMITS = Object.freeze({ bytes: 256 * 1024, elements: 4000 });

const TOKEN_SET = new Set(TOKENS);

/**
 * The attribute value for a token: `var(--token, <light hex>)`, or `none`.
 * An unknown token throws; there is no way to write a raw colour.
 */
export function paint(token) {
  if (token === "none" || token == null) return "none";
  if (!TOKEN_SET.has(token))
    throw new Error(
      `unknown colour token "${token}"; use one of ${TOKENS.join(", ")}`,
    );
  return `var(--${token}, ${THEMES.light[token]})`;
}

/** CSS custom properties for one theme (light, dark or print). */
export function themeCss(theme) {
  const values = THEMES[theme];
  if (!values) throw new Error(`unknown theme "${theme}"`);
  return TOKENS.map((t) => `--${t}: ${values[t]};`).join(" ");
}
