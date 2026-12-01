/**
 * DG-401 slice C2: the organization's names in the served page, so the browser shows the
 * names in effect (the environment's, else what the setup wizard stored, else the pack's;
 * organization.mjs, currentOrganization) without a rebuild. The frontend reads the two meta
 * tags (src/pack/runtime-organization.ts) and falls back to the pack's names without them.
 */

export const ORGANIZATION_META = Object.freeze({
  name: "atlas-organization",
  shortName: "atlas-organization-short",
});

const ESCAPES = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

/** `text` safe inside a double-quoted HTML attribute. */
export const escapeAttribute = (text) =>
  String(text).replace(/[&<>"']/g, (character) => ESCAPES[character]);

/**
 * `html` with the two meta tags inserted before its first `</head>`; unchanged when it has
 * none. A name that is not a non-empty string is left out, so the pack's name stands.
 */
export function withOrganizationMeta(html, { name, shortName } = {}) {
  const at = html.indexOf("</head>");
  if (at < 0) return html;
  const tags = [
    [ORGANIZATION_META.name, name],
    [ORGANIZATION_META.shortName, shortName],
  ]
    .filter(([, value]) => typeof value === "string" && value !== "")
    .map(
      ([meta, value]) =>
        `<meta name="${meta}" content="${escapeAttribute(value)}" />`,
    )
    .join("");
  return tags ? `${html.slice(0, at)}${tags}${html.slice(at)}` : html;
}
