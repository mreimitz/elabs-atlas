/**
 * The illustration contract's design constants (docs/illustration-standard.md):
 * the eleven colour token names (the seven of every drawing and, DG-471, the three line tones and
 * the hero's side tone), the three stroke weights, the grid, the
 * isometric cell and level, slab thickness, the one-step drop, the dot pitch,
 * clearances, label typography and caps. No colour: the values an asset file
 * carries as its fallback are `file-palette.mjs`'s; what a drawing paints with
 * on a page is its theme's (`src/illustration/inline/tokens.ts`, DG-324).
 */
import { LINE_THEMES, SIDE_THEMES, THEMES } from "./file-palette.mjs";

export { LINE_THEMES, SIDE_THEMES, THEMES };

/** The only colour tokens an asset may name, as `var(--<token>)`. */
export const TOKENS = Object.freeze([
  "ink",
  "ink-faint",
  "paper",
  "wash",
  "shade",
  "accent",
  "accent-2",
  "ink-edge",
  "ink-mid",
  "ink-mark",
  "accent-side",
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

/**
 * DG-471: the line profile, and its one extra weight. A line figure draws its crease and its flat
 * marks at `THIN_STROKE` (0.5 px); only an explicit `LINE_PROFILE` reaches it. Every other profile,
 * and no profile, keeps the three `STROKE_WEIGHTS`, so a shaded drawing is still refused 0.5.
 */
export const LINE_PROFILE = "atlas-line/1";
export const THIN_STROKE = 0.5;
export const LINE_STROKE_WEIGHTS = Object.freeze([
  THIN_STROKE,
  ...STROKE_WEIGHTS,
]);

/** The stroke weights a profile allows: the line profile's four, or the three of any other. */
export function strokeWeightsOf(profile) {
  return profile === LINE_PROFILE ? LINE_STROKE_WEIGHTS : STROKE_WEIGHTS;
}

/**
 * DG-471: every theme profile the kit draws and the audits know. A sidecar that names any other
 * `themeProfile` is a `meta` finding. The hosted build input's closed enum is
 * `BUILD_PROFILES` in `src/illustration/authoring/contract.mjs` (and its JSON schema); it names
 * the same three since the build tools accept the line profile.
 */
export const REGISTERED_PROFILES = Object.freeze([
  "atlas-legacy/1",
  "atlas-brand/1",
  LINE_PROFILE,
]);

/**
 * DG-471: the three line tones and the hero's side tone (`accent-side`, one step darker than
 * `accent`, for the side faces of a solid accent hero); only a line figure paints with them.
 */
export const LINE_TONES = Object.freeze([
  "ink-edge",
  "ink-mid",
  "ink-mark",
  "accent-side",
]);

/**
 * DG-471: the line look (RS-15 line look, rules 1, 2, 6, 8 and 9). Faces are filled `face`; every
 * outline is `outline` px (`edge` for ordinary solids); flat marks on a face default to `mark` at
 * the thin weight; the seams between a solid's own faces keep `seam` px in the face's fill. The
 * plate is `plate` (width to height), and the figure's bounds take `fit` of its width (`fits` the
 * allowed range), centred; more than `solids` solids needs `dense: true`. `details` are the face
 * detail kinds a line figure does not carry.
 */
export const LINE_LOOK = Object.freeze({
  face: "paper",
  outline: 1,
  edge: "ink-edge",
  mark: "ink-mark",
  seam: 0.75,
  plate: Object.freeze([5, 4]),
  fit: 0.7,
  fits: Object.freeze([0.6, 0.75]),
  solids: 16,
  details: Object.freeze([
    "text",
    "label",
    "bars",
    "spark",
    "grille",
    "ports",
    "screen",
  ]),
});

/**
 * DG-471: the hero drawings of a line figure (rule 9), by name: the token of the hero's outline
 * and, for a filled hero, the tones of its top and side faces (`faces`, absent: the paper faces
 * of every other part). The choice is how a figure is shown, not its model: `render`'s `hero`
 * option, recorded in the sidecar as `line.hero`. `solid-accent` fills the hero's tops with
 * `accent` and its sides with `accent-side`, outlined in `accent-side` so the edge closes the
 * part without a lighter rim. A further drawing becomes available by adding its entry here.
 */
export const LINE_HEROES = Object.freeze({
  "accent-line": Object.freeze({ line: "accent" }),
  "dark-line": Object.freeze({ line: "ink" }),
  "solid-accent": Object.freeze({
    line: "accent-side",
    faces: Object.freeze({ top: "accent", side: "accent-side" }),
  }),
});
export const DEFAULT_HERO = "accent-line";
/** Drawings the audit knows but the kit cannot draw yet: none since the side tone exists. */
export const PLANNED_HEROES = Object.freeze([]);
export const HERO_DRAWINGS = Object.freeze([
  ...Object.keys(LINE_HEROES),
  ...PLANNED_HEROES,
]);

/** A weight list in words, "0.75, 1 or 1.5" (`joiner` "or") or "0.75, 1 and 1.5" ("and"). */
export function weightWords(weights, joiner) {
  return `${weights.slice(0, -1).join(", ")} ${joiner} ${weights.at(-1)}`;
}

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
  return `var(--${token}, ${THEMES.light[token] ?? LINE_THEMES.light[token] ?? SIDE_THEMES.light[token]})`;
}

/** CSS custom properties for one theme (light, dark or print). */
export function themeCss(theme) {
  if (!Object.hasOwn(THEMES, theme))
    throw new Error(`unknown theme "${theme}"`);
  const values = {
    ...THEMES[theme],
    ...LINE_THEMES[theme],
    ...SIDE_THEMES[theme],
  };
  return TOKENS.map((t) => `--${t}: ${values[t]};`).join(" ");
}
