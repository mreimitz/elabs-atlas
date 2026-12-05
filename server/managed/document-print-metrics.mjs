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
  return result;
}
