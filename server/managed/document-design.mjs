// DG-320 (RS-27 concept §3.1, H8): validation of a document design. The schema
// (document-design-schema.mjs, published as schema/document-design.v1.json) fixes the shape;
// this module rewrites its diagnostics as plain sentences and checks what a schema cannot: a
// document zone's rect is in page shares (0 to 1), and a document has no layouts to place on.
import schema from "./document-design-schema.mjs";
import { createSchemaCheck, isObject } from "./schema-check.mjs";
import { parseDesignYaml, plainThemeMessage } from "./theme.mjs";

export const DOCUMENT_DESIGN_SCHEMA = schema;
export const MAX_DOCUMENT_DESIGN_LENGTH = 256 * 1024;
const MAX_DIAGNOSTICS = 50;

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
    return "family must be plain or whitepaper, the fixed document layouts.";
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
          `Zone ${name}: a document has no layouts, so a document zone is on cover, chapter or every.`,
        ),
      );
    for (const side of ["x", "y", "w", "h"])
      if (zone.rect && zone.rect[side] > 1)
        out.push(
          problem(
            "zone-rect",
            `/zones/${name}/rect/${side}`,
            `Zone ${name}: a document zone's rect is in page shares from 0 to 1, and ${side} is ${zone.rect[side]}.`,
          ),
        );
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
