/**
 * The one file of an offline page, for every kind of asset that publishes one (a diagram,
 * `html.ts`; DG-560: a chart, `chart-html.ts`): its data, its one script, its styles, and a policy
 * that allows that script and no connection at all.
 */
import { schemeOf } from "../themes/app-theme";
import {
  ORGANIZATION_META,
  type OrganizationNames,
} from "../pack/runtime-organization";
import { safeSnapshotJson } from "./snapshot-json";
import { FIGURE_FRAMES_ELEMENT, type FigureFrames } from "./figure-frames";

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

export interface OfflinePage {
  /** What the page shows; the caller has validated it. Its theme is the page's. */
  readonly snapshot: { readonly theme: string };
  readonly script: string;
  readonly css: string;
  readonly title: string;
  /** DG-505: the organization's names in effect; without them the page names the pack's. */
  readonly organization?: OrganizationNames | undefined;
  /**
   * DG-476 slice 3: the engine frames of the page's figures in a shader style, already checked
   * (`figure-frames.ts`); written as their own JSON element only when there is one.
   */
  readonly figureFrames?: FigureFrames | undefined;
}

/** Hashes exactly the escaped script bytes that the HTML parser will execute. */
export async function offlinePage({
  snapshot,
  script,
  css,
  title,
  organization,
  figureFrames,
}: OfflinePage): Promise<string> {
  // The neutral scheme marker core CSS keys light and dark on, as in the app (app-theme.ts).
  const colorScheme = schemeOf(snapshot.theme);
  const code = script.replace(/<\/script/gi, "<\\/script");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(code),
  );
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const frames =
    figureFrames && Object.keys(figureFrames).length
      ? `<script id="${FIGURE_FRAMES_ELEMENT}" type="application/json">${safeSnapshotJson(figureFrames)}</script>`
      : "";
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="en" data-theme="${htmlText(snapshot.theme)}"${colorScheme ? ` data-color-scheme="${colorScheme}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${organizationMeta(organization)}<meta http-equiv="Content-Security-Policy" content="${htmlText(csp)}"><title>${htmlText(title)}</title><style>${css.replace(/<\/style/gi, "<\\/style")}</style></head><body><div id="root"></div><script id="atlas-snapshot" type="application/json">${safeSnapshotJson(snapshot)}</script>${frames}<script>${code}</script></body></html>`;
}
