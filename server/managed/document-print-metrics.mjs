/** Bounded, company-independent print controls shared by schema and renderer. */
const points = (minimum = 0, maximum = 100) => ({
  type: "number",
  minimum,
  maximum,
});
export const DOCUMENT_TYPOGRAPHY_METRICS = Object.freeze({
  ...Object.fromEntries(
    [
      "body-size",
      "body-leading",
      "title-size",
      "title-leading",
      "heading-size",
      "heading-leading",
      "subheading-size",
      "subheading-leading",
      "list-size",
      "list-leading",
      "list-small-size",
      "list-small-leading",
      "list-large-size",
      "list-large-leading",
      "lead-size",
      "lead-leading",
      "lead-small-size",
      "lead-small-leading",
      "lead-large-size",
      "lead-large-leading",
      "sidebar-small-size",
      "sidebar-small-leading",
      "sidebar-large-size",
      "sidebar-large-leading",
      "contents-title-size",
      "contents-title-leading",
      "contents-row-size",
      "contents-row-leading",
      "list-marker-size",
      "sidebar-size",
      "sidebar-leading",
      "sidebar-title-size",
      "descriptor-size",
      "closing-size",
      "closing-leading",
      "closing-heading-size",
      "closing-heading-leading",
      "legal-size",
      "legal-leading",
      "footer-title-size",
      "footer-page-size",
    ].map((name) => [name, points(1)]),
  ),
  ...Object.fromEntries(
    [
      "paragraph-before",
      "paragraph-after",
      "heading-before",
      "subheading-before",
      "subheading-after",
      "subheading-tracking",
      "contents-title-after",
      "contents-row-after",
      "title-after",
      "heading-tracking",
      "sidebar-title-tracking",
      "opening-space",
    ].map((name) => [name, points()]),
  ),
  "closing-tracking": points(-2, 2),
});
export const DOCUMENT_LAYOUT_METRICS = Object.freeze({
  ...Object.fromEntries(
    [
      "aside-padding",
      "aside-padding-bottom",
      "aside-padding-right",
      "column-aside-before",
      "list-after",
      "ordered-list-after",
      "ordered-list-indent",
      "unordered-list-indent",
      "ordered-marker-offset",
      "page-break-title-after",
      "heading-after",
      "footer-title-inset",
      "legal-code-inset",
      "contents-indent",
    ].map((name) => [name, points()]),
  ),
  ...Object.fromEntries(
    ["descriptor-top", "band-inset", "columns-after", "footer-offset"].map(
      (name) => [name, points(-200, 200)],
    ),
  ),
  // DG-571: the first page's title, apart from `typography.opening-space`.
  "cover-title-top": points(0, 600),
  "cover-title-width": points(36, 600),
});
/**
 * DG-571: the theme colour roles a print role may name. Each is a role the content theme root
 * always emits (`contentThemeRoot`), so a named role is a colour of the design's own theme.
 */
export const DOCUMENT_PRINT_COLOUR_ROLES = Object.freeze({
  accent: "var(--atlas-brand-brand-accent)",
  "accent-strong": "var(--atlas-brand-brand-accent-strong)",
  "accent-2": "var(--atlas-brand-brand-accent-2)",
  ink: "var(--atlas-brand-brand-ink)",
  "ink-strong": "var(--atlas-brand-brand-ink-strong)",
  muted: "var(--atlas-brand-brand-muted)",
  rule: "var(--atlas-brand-brand-rule)",
  heading: "var(--atlas-brand-document-heading-2)",
  subheading: "var(--atlas-brand-document-heading-3)",
  bullet: "var(--atlas-brand-document-bullet)",
  "sidebar-title": "var(--atlas-brand-document-sidebar-light-title)",
});
/** DG-571: the font weights a print role may name. */
export const DOCUMENT_PRINT_WEIGHTS = Object.freeze({
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
});
export const DOCUMENT_PRINT_CHOICES = Object.freeze({
  "list-marker-colour": {
    accent: "var(--atlas-brand-brand-accent)",
    ink: "var(--atlas-brand-brand-ink)",
    bullet: "var(--atlas-brand-document-bullet)",
  },
  ligatures: { normal: "normal", none: "none" },
  "descriptor-position": { flow: "static", above: "absolute" },
  "descriptor-align": { start: "start", center: "center", end: "end" },
  "contents-leaders": { none: "none", dots: "block" },
  "unordered-list-markers": {
    disc: "disc",
    circle: "circle",
    square: "square",
  },
  "footer-title-align": { start: "start", center: "center", end: "end" },
  "legal-code-position": { flow: "static", end: "absolute" },
  "ordered-list-markers": { native: "decimal", tabbed: "none" },
  // DG-571: descriptor and contents-row weight and colour; the light aside as a border.
  "descriptor-weight": DOCUMENT_PRINT_WEIGHTS,
  "descriptor-colour": DOCUMENT_PRINT_COLOUR_ROLES,
  "contents-row-weight": DOCUMENT_PRINT_WEIGHTS,
  "contents-row-colour": DOCUMENT_PRINT_COLOUR_ROLES,
  "light-aside": { fill: "fill", border: "border" },
  "light-aside-stroke": DOCUMENT_PRINT_COLOUR_ROLES,
});
/** DG-571: the one fixed line on the first page, bottom left: one line of plain text. */
export const DOCUMENT_COVER_LINE = Object.freeze({
  type: "string",
  minLength: 1,
  maxLength: 160,
  pattern: "^[^\\u0000-\\u001f\\u007f\\u2028\\u2029]+$",
});
/** No arbitrary CSS values or property names reach the page through a design. */
export function documentPrintVariables(manifest) {
  const result = {};
  for (const [group, metrics] of [
    ["typography", DOCUMENT_TYPOGRAPHY_METRICS],
    ["layout", DOCUMENT_LAYOUT_METRICS],
  ]) {
    for (const [key, bounds] of Object.entries(metrics)) {
      const value = manifest?.[group]?.[key];
      if (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= bounds.minimum &&
        value <= bounds.maximum
      )
        result[`--basic-${key}`] = `${value}pt`;
    }
  }
  for (const [key, choices] of Object.entries(DOCUMENT_PRINT_CHOICES)) {
    const value = manifest?.layout?.[key];
    if (typeof value === "string" && Object.hasOwn(choices, value))
      result[`--basic-${key}`] = choices[value];
  }
  if (manifest?.layout?.["ordered-list-markers"] === "tabbed")
    result["--basic-ordered-marker-display"] = "block";
  const alignment = manifest?.layout?.["descriptor-align"];
  if (
    typeof alignment === "string" &&
    Object.hasOwn(DOCUMENT_PRINT_CHOICES["descriptor-align"], alignment)
  ) {
    result["--basic-descriptor-left"] = alignment === "end" ? "auto" : "0";
    result["--basic-descriptor-right"] = alignment === "start" ? "auto" : "0";
  }
  if (manifest?.layout?.["contents-leaders"] === "dots")
    result["--basic-contents-label-flex"] = "0 1 auto";
  const line = manifest?.["cover-line"];
  if (typeof line === "string" && coverLineAllowed(line))
    result["--basic-cover-line"] = cssString(line);
  return result;
}

/** A cover line as the schema takes it: 1 to 160 characters, no control or line separator. */
function coverLineAllowed(text) {
  return (
    text.length >= 1 &&
    [...text].length <= DOCUMENT_COVER_LINE.maxLength &&
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    !/[\u0000-\u001f\u007f\u2028\u2029]/.test(text)
  );
}

/** `value` as a CSS string token that nothing in it can leave (`paged-layout.ts` `cssString`). */
function cssString(value) {
  let escaped = "";
  for (const character of value) {
    if (character === "\\" || character === '"') escaped += `\\${character}`;
    else escaped += character;
  }
  return `"${escaped}"`;
}
