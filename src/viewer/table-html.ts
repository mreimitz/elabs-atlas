/**
 * DG-591: a table or workbook as one offline page. Its viewer is a template of its own
 * (`/viewer.table.json`, `scripts/build-viewer.mjs`), as a chart's is.
 */
import type {
  DownloadPlan,
  DownloadRows,
} from "../managed/table-download/download-model";
import type { OrganizationNames } from "../pack/runtime-organization";
import { offlinePage } from "./page";
import {
  checkTableSnapshot,
  tableSnapshot,
  tooLargeReason,
  type TableSnapshotOptions,
} from "./table-snapshot";

export interface TableViewerTemplate {
  readonly code: string;
  readonly css: string;
}

const FAILED = "The offline page could not be built. Try exporting again.";

export async function fetchTableTemplate(
  load: (url: string) => Promise<Response> = (url) => fetch(url),
): Promise<TableViewerTemplate> {
  const response = await load("/viewer.table.json");
  if (!response.ok) throw new Error(FAILED);
  const { code, css } = (await response.json()) as Partial<TableViewerTemplate>;
  if (typeof code !== "string" || typeof css !== "string")
    throw new Error(FAILED);
  return { code, css };
}

/**
 * `theme`: the stored theme name the page is drawn in. A file that would be too large is refused
 * here, before it is handed over.
 */
export async function tableHtml(
  plan: DownloadPlan,
  rows: DownloadRows,
  theme: string,
  template: TableViewerTemplate,
  options: TableSnapshotOptions & {
    readonly organization?: OrganizationNames | undefined;
  } = {},
): Promise<string> {
  const snapshot = tableSnapshot(plan, rows, theme, options);
  const reason = tooLargeReason(snapshot);
  if (reason) throw new Error(reason);
  // The page refuses what this refuses: better now than in the reader's hands.
  checkTableSnapshot(snapshot);
  return offlinePage({
    snapshot,
    script: template.code,
    css: template.css,
    title: plan.title,
    organization: options.organization,
  });
}
