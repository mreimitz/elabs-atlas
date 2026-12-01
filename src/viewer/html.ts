import {
  safeSnapshotJson,
  validateSnapshot,
  type ViewerSnapshot,
} from "./manifest";
import { parse } from "yaml";
import { schemeOf } from "../themes/app-theme";
import {
  ORGANIZATION_META,
  type OrganizationNames,
} from "../pack/runtime-organization";
export interface ViewerTemplate {
  code: string;
  css: string;
  /**
   * DG-474: the live figure runtime with the reference engine and three, one classic script that
   * defines `AtlasLiveFigures` (`scripts/build-viewer.mjs`). Only a page that shows a figure
   * model carries it; a publish fetches it for such a page only (`src/io/viewer-template.ts`).
   */
  live?: string;
}

/**
 * DG-474: whether a published snapshot shows a figure model (docs/dialect-v2.md §16): an
 * illustration document whose root writes a `figure` mapping. Such a page carries the live figure
 * code; any other page is written exactly as before.
 */
export function snapshotHasFigure(snapshot: ViewerSnapshot): boolean {
  return Object.values(snapshot.documents).some((text) => {
    if (typeof text !== "string" || !text.includes("figure")) return false;
    try {
      const root: unknown = parse(text);
      if (!root || typeof root !== "object" || Array.isArray(root))
        return false;
      const { kind, figure } = root as Record<string, unknown>;
      return (
        kind === "illustration" &&
        !!figure &&
        typeof figure === "object" &&
        !Array.isArray(figure)
      );
    } catch {
      return false;
    }
  });
}
const htmlText = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
/**
 * DG-505: the two organization meta tags (src/pack/runtime-organization.ts), so the published page
 * names the organization in effect when it was published, not the pack's build-time name. Each
 * value is escaped as attribute text; an empty one is left out.
 */
function organizationMeta(organization: OrganizationNames | undefined): string {
  if (!organization) return "";
  return (
    [
      [ORGANIZATION_META.name, organization.name],
      [ORGANIZATION_META.shortName, organization.shortName],
    ] as const
  )
    .filter(([, value]) => typeof value === "string" && value.trim() !== "")
    .map(
      ([meta, value]) => `<meta name="${meta}" content="${htmlText(value)}">`,
    )
    .join("");
}

/**
 * Hash exactly the escaped script bytes that the HTML parser will execute. `organization` (DG-505)
 * is the organization's names in effect at publication; without it the page is written as before.
 */
export async function viewerHtml(
  snapshot: ViewerSnapshot,
  template: ViewerTemplate,
  title: string,
  organization?: OrganizationNames,
): Promise<string> {
  validateSnapshot(snapshot);
  // The neutral scheme marker core CSS keys light and dark on, as in the app (app-theme.ts).
  const colorScheme = schemeOf(snapshot.theme);
  if (typeof template.code !== "string" || typeof template.css !== "string")
    throw new Error("The offline viewer template is invalid.");
  if (template.live !== undefined && typeof template.live !== "string")
    throw new Error("The offline viewer template is invalid.");
  // DG-474: a page with a figure model runs the live figure code first, in the same one script,
  // so the policy below keeps its single hash; a fault in it leaves the viewer and the still.
  const script =
    template.live && snapshotHasFigure(snapshot)
      ? `try{${template.live}\n}catch(e){}\n${template.code}`
      : template.code;
  const code = script.replace(/<\/script/gi, "<\\/script");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(code),
  );
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="en" data-theme="${htmlText(snapshot.theme)}"${colorScheme ? ` data-color-scheme="${colorScheme}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${organizationMeta(organization)}<meta http-equiv="Content-Security-Policy" content="${htmlText(csp)}"><title>${htmlText(title)}</title><style>${template.css.replace(/<\/style/gi, "<\\/style")}</style></head><body><div id="root"></div><script id="atlas-snapshot" type="application/json">${safeSnapshotJson(snapshot)}</script><script>${code}</script></body></html>`;
}
