// DG-320 (RS-27 concept §3.1, H8): validation of a document design. The schema
// (document-design-schema.mjs, published as schema/document-design.v1.json) fixes the shape;
// this module rewrites its diagnostics as plain sentences and checks what a schema cannot: a
// document zone's rect is in page shares (`w` and `h` 0 to 1; `x` and `y` -1 to 1.5 with the
// centre -0.5 to 1.5, the positions a DG-178 page layout could hold and the page art draws, so a
// picture may hang off any page edge), and a document has no layouts to place on.
import { DOCUMENT_ZONE_OFFSET_MIN } from "./design-zone-schema.mjs";
import { stringify } from "yaml";
import schema from "./document-design-schema.mjs";
import { createSchemaCheck, isObject } from "./schema-check.mjs";
import { parseDesignYaml, plainThemeMessage } from "./theme.mjs";

export const DOCUMENT_DESIGN_SCHEMA = schema;
export const MAX_DOCUMENT_DESIGN_LENGTH = 256 * 1024;
const MAX_DIAGNOSTICS = 50;
/** A zone rect's highest `x` or `y`: a picture centred at most 1.5 starts at most there. */
const MAX_ZONE_OFFSET = 1.5;
/**
 * How far past a page edge a zone's centre may sit, in page shares: DG-178 stored a centre from
 * -0.5 to 1.5, and the page art reads no centre outside it (page-art.ts `position`).
 */
const MAX_CENTRE_OUTSIDE = 0.5;

const check = createSchemaCheck(schema, "document-design-schema");

const segments = (path) =>
  path
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));

function plainMessage(diagnostic) {
  const parts = segments(diagnostic.path);
  if (parts.length === 1 && diagnostic.keyword === "additionalProperties")
    return `${parts[0]} is not part of a document design. Colours, fonts and logos go under overrides.`;
  if (parts.length === 1 && diagnostic.keyword === "required")
    return `A document design needs ${parts[0]}.`;
  if (parts[0] === "family")
    return "family must be plain, whitepaper or basic, the fixed document layouts.";
  // DG-467: the default frame of the design's diagram embeds.
  if (parts[0] === "figures") {
    if (parts.length === 2 && diagnostic.keyword === "additionalProperties")
      return `figures takes diagram-frame only; ${parts[1]} is not one of them.`;
    if (parts[1] === "diagram-frame")
      return "figures.diagram-frame must be none, plain or card, the frame of a diagram embed without its own.";
  }
  if (parts[0] === "overrides") {
    if (parts.length === 2 && diagnostic.keyword === "additionalProperties")
      return `overrides takes tokens, brand, fonts, logos and document only; ${parts[1]} is not one of them.`;
    const plain = plainThemeMessage(diagnostic, parts.slice(1), {
      owner: "A document design",
    });
    if (plain) return plain;
  }
  return `${parts.join(".") || "The document design"}: ${diagnostic.message}`;
}

const problem = (keyword, path, message) => ({
  code: "document-design-schema",
  severity: "error",
  keyword,
  path,
  message,
});

function zoneProblems(zones) {
  const out = [];
  for (const [name, zone] of Object.entries(zones ?? {})) {
    if (zone.on?.startsWith("layout:"))
      out.push(
        problem(
          "zone-on",
          `/zones/${name}/on`,
          `Zone ${name}: a document has no layouts, so a document zone is on cover, chapter, every or closing.`,
        ),
      );
    // DG-581: a closing band is not a page; its zone has no page bounds.
    if (
      (zone["start-page"] !== undefined || zone["end-page"] !== undefined) &&
      zone.on !== "every"
    )
      out.push(
        problem(
          "zone-pages",
          `/zones/${name}/on`,
          zone.on === "closing"
            ? `Zone ${name}: a closing band is not a page, so on: closing takes no start-page or end-page; page bounds require on: every.`
            : `Zone ${name}: page bounds require on: every.`,
        ),
      );
    if (
      zone["end-page"] !== undefined &&
      zone["end-page"] < (zone["start-page"] ?? 1)
    )
      out.push(
        problem(
          "zone-pages",
          `/zones/${name}/end-page`,
          `Zone ${name}: end-page must be at least start-page.`,
        ),
      );
    if (!zone.rect) continue;
    for (const side of ["w", "h"])
      if (zone.rect[side] > 1)
        out.push(
          problem(
            "zone-rect",
            `/zones/${name}/rect/${side}`,
            `Zone ${name}: a document zone's rect is in page shares from 0 to 1, and ${side} is ${zone.rect[side]}.`,
          ),
        );
    for (const [side, size] of [
      ["x", "w"],
      ["y", "h"],
    ]) {
      const start = zone.rect[side];
      const centre = start + zone.rect[size] / 2;
      if (start > MAX_ZONE_OFFSET)
        out.push(
          problem(
            "zone-rect",
            `/zones/${name}/rect/${side}`,
            `Zone ${name}: a document zone's rect starts at ${DOCUMENT_ZONE_OFFSET_MIN} to ${MAX_ZONE_OFFSET} page shares (a picture may hang off the page), and ${side} is ${start}.`,
          ),
        );
      else if (centre < -MAX_CENTRE_OUTSIDE || centre > 1 + MAX_CENTRE_OUTSIDE)
        out.push(
          problem(
            "zone-rect",
            `/zones/${name}/rect/${side}`,
            `Zone ${name}: a document zone's centre is -0.5 to 1.5 page shares, and ${side} plus half of ${size} is ${centre}.`,
          ),
        );
    }
  }
  return out;
}

/** The diagnostics of a parsed document design; an empty list means valid. */
export function validateDocumentDesign(value) {
  const out = [];
  try {
    if (!isObject(value))
      out.push(problem("type", "", "A document design is a YAML mapping."));
    else {
      for (const diagnostic of check(value))
        out.push({ ...diagnostic, message: plainMessage(diagnostic) });
      if (!out.length) out.push(...zoneProblems(value.zones));
    }
  } catch (error) {
    out.push(
      problem(
        "internal",
        "",
        `The document design could not be checked: ${error?.message ?? error}`,
      ),
    );
  }
  return out.slice(0, MAX_DIAGNOSTICS);
}

/** Parses and validates a document design's YAML text. */
export function parseDocumentDesign(text) {
  const parsed = parseDesignYaml(text, {
    code: "document-design-yaml",
    what: "document design",
    limit: MAX_DOCUMENT_DESIGN_LENGTH,
  });
  if (parsed.diagnostics.length)
    return { manifest: null, diagnostics: parsed.diagnostics };
  const diagnostics = validateDocumentDesign(parsed.value);
  return { manifest: diagnostics.length ? null : parsed.value, diagnostics };
}

/** Read the identity even from an unfinished draft when checking for duplicate names. */
export function declaredDocumentDesignName(text) {
  const { value } = parseDesignYaml(text, {
    code: "document-design-yaml",
    what: "document design",
    limit: MAX_DOCUMENT_DESIGN_LENGTH,
  });
  return isObject(value) && typeof value.design === "string"
    ? value.design
    : null;
}
/** A new design starts from the built-in Base theme, or (DG-548) its new package's `theme`. */
export function newDocumentDesignText({
  name,
  label,
  family = "plain",
  theme = "base",
}) {
  return `design: ${name}\nversion: 1.0.0\ntheme: ${theme}\nfamily: ${family}\nlabel: ${stringify(label, { lineWidth: 0 }).trimEnd()}\n`;
}
