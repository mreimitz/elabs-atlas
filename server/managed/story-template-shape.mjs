// Whether a parsed YAML value is a story-template manifest (DG-222), told apart from a
// diagram by its top-level shape alone, before any validation: a manifest names its `template`
// and carries `layouts` and `primitives` mappings, and never declares a `kind:`. No diagram of
// the dialect has a top-level `layouts` or `primitives`. Client-safe and dependency-free, so the
// starter and template lists (src/home) and the server can share one definition.

const isMapping = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** True for a value shaped like a story-template manifest, valid or not. */
export function isPresentationTemplateManifest(value) {
  return (
    isMapping(value) &&
    !Object.hasOwn(value, "kind") &&
    typeof value.template === "string" &&
    isMapping(value.layouts) &&
    isMapping(value.primitives)
  );
}
