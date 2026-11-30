/** A live figure's name when its host gives none (`runtime.mjs`). */
export const LIVE_DEFAULT_NAME = "Live figure";

/**
 * The keyboard hint a live figure's container adds after its name (`runtime.mjs`). Its own small
 * module, so a page copy can take the hint off again (`stillLiveFigures`) without loading the
 * runtime. Keep it plain strings: the hosted walk's no-figure check lets every canvas page load
 * it because it carries no live code.
 */
export const LIVE_KEY_HINT = "Arrow keys step through its parts.";
