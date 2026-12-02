/**
 * DG-476 M1: how a figure model is shown, never what it is. An illustration file's root
 * `display` (docs/dialect-v2.md §16.6) sets its default style and hero drawing beside the model,
 * and a host embed may override either (`::diagram{figurestyle=… figurehero=…}`). The model
 * stays the same data in every style.
 *
 * - `line` (the default) and `accent` are the kit's line looks: live, and as vector stills.
 *   `accent` is the solid-accent hero drawing; `hero` picks the line style's hero drawing.
 * - `dots`, `pencil` and `walls` are shader styles: drawn live only, each loaded on first use.
 *   Their still is the line still, which stands in wherever the live frame cannot be drawn.
 *
 * Shared by the dialect, the compile, the embeds and the live runtime. Pure; never throws.
 */

/** The figure styles, in the order the editor offers them. */
export const FIGURE_STYLES = Object.freeze([
  "line",
  "accent",
  "dots",
  "pencil",
  "walls",
]);
/** The styles drawn by a style module of their own, live only. */
export const SHADER_STYLES = Object.freeze(["dots", "pencil", "walls"]);
/** The hero drawings a file may choose for the line style. */
export const FIGURE_HEROES = Object.freeze(["accent-line", "dark-line"]);
export const DEFAULT_FIGURE_STYLE = "line";
export const DEFAULT_FIGURE_HERO = "accent-line";
/** The kit's hero drawing of the accent style. */
export const ACCENT_HERO = "solid-accent";

/** Whether `style` is a figure style. */
export const isFigureStyle = (style) =>
  typeof style === "string" && FIGURE_STYLES.includes(style);
/** Whether `hero` is a hero drawing a file may choose. */
export const isFigureHero = (hero) =>
  typeof hero === "string" && FIGURE_HEROES.includes(hero);
/** Whether `style` is a shader style (drawn live only, loaded on first use). */
export const isShaderStyle = (style) =>
  typeof style === "string" && SHADER_STYLES.includes(style);

/** The default display: the line style with the accent-line hero. */
export const DEFAULT_DISPLAY = Object.freeze({
  style: DEFAULT_FIGURE_STYLE,
  hero: DEFAULT_FIGURE_HERO,
});

/**
 * The display in effect: the file's `display` with a host override over it, key by key. A value
 * that is not a known style or hero is ignored (the dialect and the embed grammar report it).
 */
export function resolveDisplay(file, override) {
  const pick = (key, ok) =>
    ok(override?.[key])
      ? override[key]
      : ok(file?.[key])
        ? file[key]
        : DEFAULT_DISPLAY[key];
  return {
    style: pick("style", isFigureStyle),
    hero: pick("hero", isFigureHero),
  };
}

/**
 * The kit hero drawing of the still for display `display`: solid-accent for the accent style,
 * the chosen hero for line. A shader style's still is the default line still (its fallback; the
 * hero is the line style's choice and has no effect there). Undefined for the
 * kit's default, so a file without `display` derives the still it always did.
 */
export function stillHero(display) {
  const { style, hero } = resolveDisplay(display);
  if (style === "accent") return ACCENT_HERO;
  if (style !== "line") return undefined;
  return hero === DEFAULT_FIGURE_HERO ? undefined : hero;
}
