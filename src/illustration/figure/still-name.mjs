/**
 * DG-472: the accessible name of a figure model's still (its root `aria-label` and `<title>`),
 * shared by the dialect compile and the hosted figure build so both draw the same still. It is
 * the figure's title without what the figure contract refuses in an attribute value
 * (`checkAttributeValue` and `checkCssValue` in server/managed/svg-contract.mjs). Taken out:
 * control and format characters (hidden characters), a backslash, the comment opener `/*` (kept
 * as `/ *`) and every colon (the check reads a value without its spaces, so a colon after any
 * letter is a scheme, `javascript:` among them). An opening bracket would read as a function
 * call, so `(` and its partner `)` become `[` and `]`. A character XML 1.0 does not allow (the
 * contract's `isXmlChar`: U+FFFE, U+FFFF and a lone surrogate) is dropped. Whitespace collapses,
 * and the name keeps at most `STILL_NAME_MAX` characters (code points, never half a pair); an
 * empty name is "Illustration". Pure; never throws.
 */

/**
 * The longest still name, in code points: the longest title a recipe build takes
 * (`BUILD_SCHEMA`'s `title`, 160), so a figure's still is named within the same bound a recipe
 * still is.
 */
export const STILL_NAME_MAX = 160;

/** The characters XML 1.0 allows (the same ranges as the contract's `isXmlChar`). */
const isXmlChar = (c) =>
  c === 0x09 ||
  c === 0x0a ||
  c === 0x0d ||
  (c >= 0x20 && c <= 0xd7ff) ||
  (c >= 0xe000 && c <= 0xfffd) ||
  (c >= 0x10000 && c <= 0x10ffff);

/** The still's accessible name for figure title `title`. */
export function figureStillName(title) {
  const text = (typeof title === "string" ? title : "")
    // eslint-disable-next-line no-control-regex -- the contract's hidden characters
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  const kept = Array.from(text)
    .filter((ch) => isXmlChar(ch.codePointAt(0) ?? 0))
    .join("");
  const name = Array.from(
    kept
      .replace(/\p{Cf}/gu, "")
      .replace(/\\/g, " ")
      .replace(/\/(?=\*)/g, "/ ")
      .replace(/:/g, " ")
      .replace(/\(/g, "[")
      .replace(/\)/g, "]")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, STILL_NAME_MAX)
    .join("")
    .trim();
  return name || "Illustration";
}
