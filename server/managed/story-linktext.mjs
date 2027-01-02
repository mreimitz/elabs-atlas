/**
 * Markdown links to their words, for a slide's name and the compiler's plain text.
 *
 * Pure and without imports: story-compile.mjs and story-slide-name.mjs both run in the browser.
 */

/**
 * `text` with each `[label](target)` after `opener` (`[` a link, `![` an image) as its label:
 * `opener([^\]]*)\]\([^)]*\)` replaced by `$1`, reading every character once (DG-SLOW).
 */
export function linkText(text, opener) {
  let out = "";
  let kept = 0;
  let at = text.indexOf(opener);
  while (at !== -1) {
    const label = at + opener.length;
    const close = text.indexOf("]", label);
    if (close === -1) break;
    let from = close + 1;
    if (text[from] === "(") {
      const end = text.indexOf(")", from + 1);
      if (end === -1) break;
      out += text.slice(kept, at) + text.slice(label, close);
      kept = from = end + 1;
    }
    // Every opener before this `]` meets the same one: none of them is a link either.
    at = text.indexOf(opener, from);
  }
  return out + text.slice(kept);
}
