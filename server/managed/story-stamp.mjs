/**
 * DG-386: a story's stamp, the word its front matter `stamp` sets ("Draft", "Confidential",
 * "Internal"). The design draws it in its fixed text zone of kind `confidentiality` on every slide,
 * when presenting and in the PDF; a design without that zone draws none, and a story without the
 * key draws nothing (owner decision 2026-11-23: no stamp by default, no switch in the export
 * dialog).
 *
 * React free and without imports: the compiler, the studio's `setFrontmatter` operation and the
 * export record read the same rule.
 *
 * - `STORY_STAMP_MAX` the longest stamp, in code points.
 * - `stampProblem(value)` why a front matter value is not a stamp (`"not-text"`, `"too-long"`), or
 *   null when it is one.
 * - `storyStamp(value)` the stamp a value draws, trimmed, or null when it draws none.
 */
export const STORY_STAMP_MAX = 40;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

export function stampProblem(value) {
  if (typeof value !== "string" || CONTROL.test(value) || !value.trim())
    return "not-text";
  if ([...value.trim()].length > STORY_STAMP_MAX) return "too-long";
  return null;
}

export function storyStamp(value) {
  return stampProblem(value) === null ? value.trim() : null;
}
