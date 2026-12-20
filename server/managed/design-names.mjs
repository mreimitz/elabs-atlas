import { parse } from "yaml";

/** A theme, story design or document design name (schema/theme.v1.json and its siblings). */
export const DESIGN_NAME = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * DG-611: the front-matter word that follows the nearest folder's design system
 * (`theme: follow`, `template: follow`, `design: follow`; src/spec/theme-resolution.mjs `FOLLOW`).
 * No design or theme package may take it as its name, or such a choice could not be told apart.
 */
export const FOLLOW_KEYWORD = "follow";

/**
 * DG-611: the sentence that refuses `name` for a design or package (`noun`, as "theme" or "theme
 * package"), or null when the name is not the follow keyword.
 */
export function followNameRefusal(name, noun) {
  return name === FOLLOW_KEYWORD
    ? `follow is a reserved word: front matter writes follow to use the folder's design system, so a ${noun} needs another name.`
    : null;
}
const MANIFEST_NAME_KEY = Object.freeze({
  theme: "theme",
  "document-design": "design",
  "story-template": "template",
});

/**
 * DG-323: the name a design manifest `text` of `kind` (`theme`, `document-design` or
 * `story-template`) gives itself, or null (invalid YAML, no name, not a design name).
 */
export function designNameOf(kind, text) {
  if (typeof text !== "string" || !Object.hasOwn(MANIFEST_NAME_KEY, kind))
    return null;
  let raw = null;
  try {
    raw = parse(text);
  } catch {
    return null;
  }
  const name =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? raw[MANIFEST_NAME_KEY[kind]]
      : null;
  return typeof name === "string" && DESIGN_NAME.test(name) ? name : null;
}

/**
 * DG-323: the document design names of the published manifests `texts`, sorted and unique;
 * null when none names one, so a save keeps the release's names (document-kinds.mjs
 * `publishedNames`) until the tenant publishes a design.
 */
export function publishedDesignNames(texts) {
  const names = new Set();
  for (const text of texts ?? []) {
    const name = designNameOf("document-design", text);
    if (name) names.add(name);
  }
  return names.size ? [...names].sort() : null;
}

/**
 * DG-323: whether a document `text` may name a document design in its front matter: a `design`
 * key at a line's start, bare or quoted (`design:`, `"design":`, `'design':`), or in a flow
 * mapping (`{design: …}`, `, design: …`). A pre-check only: a text it passes is inspected in
 * full, so a false positive costs one read and a false negative would check the name against
 * the release's names instead of the tenant's.
 */
export function mayNameDocumentDesign(text) {
  return typeof text === "string" && DESIGN_KEY.test(text);
}
const DESIGN_KEY = /(?:^|[{,])[ \t]*(?:"design"|'design'|design)[ \t]*:/m;
