import { isColourLiteral } from "../../src/spec/brand-rules.mjs";

/**
 * DG-610: the CSS colour names, for the check of what an asset's text holds (brand-mode.mjs)
 * and the answer that lists it (http.mjs). The list itself is src/spec/brand-rules.mjs's. Pure.
 */

/** Colour words that carry no colour of their own; the system colours are not in the list. */
const NO_COLOUR = ["transparent", "currentcolor"];

/** Whether `value` is exactly one CSS colour name, in any case. */
export const isColourName = (value) =>
  /^[a-z]+$/i.test(value) &&
  isColourLiteral(value) &&
  !NO_COLOUR.includes(value.toLowerCase());

/** The CSS properties whose value can hold a colour; a custom property (`--x`) can hold any. */
const COLOUR_PROPERTY =
  /^(?:[a-z-]*color|background(?:-image)?|border(?:-[a-z-]+)?|outline|fill|stroke|column-rule|text-decoration|text-emphasis|(?:box|text)-shadow|filter|--[\w-]+)$/i;

/**
 * The colour names in the declarations of a `style` attribute's value, each as `{ at, value }`
 * with its place in `style`: only in a property that takes a colour, and not in a string, a
 * comment, a `url()` or a longer word (`--red`, `red.png`).
 */
export function colourNamesIn(style) {
  // What holds no colour is blanked, so every place stays. A comment or a `url()` that never ends
  // runs to the end, as in CSS: the rest is not searched again for each one that opens.
  const plain = style.replace(
    /"[^"]*"|'[^']*'|\/\*.*?(?:\*\/|$)|\burl\([^)]*(?:\)|$)/gis,
    (part) => " ".repeat(part.length),
  );
  const found = [];
  let from = 0;
  for (const declaration of plain.split(";")) {
    const colon = declaration.indexOf(":");
    if (
      colon !== -1 &&
      COLOUR_PROPERTY.test(declaration.slice(0, colon).trim())
    )
      for (const word of declaration
        .slice(colon + 1)
        .matchAll(/(?<![\w.#-])[a-z]+(?![\w.(-])/gi))
        if (isColourName(word[0]))
          found.push({ at: from + colon + 1 + word.index, value: word[0] });
    from += declaration.length + 1;
  }
  return found;
}
