/**
 * The organization's name and the product wording, read from the active organization pack
 * (docs/organization-pack.md, "Wording"). Core text never names an organization: it inserts
 * these names into its own sentences, or asks for a wording key where a whole sentence belongs
 * to the organization. The managed server reads the same values through
 * server/managed/organization.mjs.
 */
import { pack } from "virtual:atlas-pack";
import { organizationFromPage } from "./runtime-organization";

// DG-401 slice C2: the names in effect come from the page the server sent (the environment's,
// else the ones the setup wizard stored), else the pack's.
const inEffect = organizationFromPage(
  typeof document === "undefined" ? null : document,
  pack.organization,
);

/** The organization's name as shown to people ("Example Corp"). */
export const organizationName = inEffect.name;
/** The organization's short name ("Example"). */
export const organizationShortName = inEffect.shortName;
/** The product's name ("Atlas"). */
export const productName = pack.product.name;

const NAMES: Readonly<Record<string, string>> = {
  organization: organizationName,
  organizationShort: organizationShortName,
  product: productName,
};

/**
 * `template` with `{organization}`, `{organizationShort}` and `{product}` replaced by the pack's
 * names, and any other `{name}` by `values[name]`. A placeholder with no value stays as written.
 */
export function fillWording(
  template: string,
  values: Readonly<Record<string, string>> = {},
): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (whole, name) => {
    const value = values[name] ?? NAMES[name];
    return value === undefined ? whole : value;
  });
}

/**
 * The pack's text for `key`, else the core's `fallback`; placeholders filled (fillWording).
 * Keys are defined in docs/organization-pack.md, "Wording keys".
 */
export function wording(
  key: string,
  fallback: string,
  values?: Readonly<Record<string, string>>,
): string {
  const own = Object.prototype.hasOwnProperty.call(pack.product.wording, key)
    ? pack.product.wording[key]
    : undefined;
  return fillWording(own ?? fallback, values);
}

/**
 * The organization's website (`organization.website`), or null when the pack names none.
 * `href` is the normalized address ("https://www.example.com/"), `site` the host name without a
 * leading "www." ("example.com").
 */
export function organizationWebsite(): { href: string; site: string } | null {
  const raw = wording("organization.website", "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return { href: url.href, site: url.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}
