/**
 * The offline viewer template a publish writes its page with (`viewerHtml`). DG-474: the live
 * figure code is a file of its own (`/viewer.live.json`, `scripts/build-viewer.mjs`), fetched only
 * when the snapshot shows a figure model, so a publish without a figure downloads exactly what it
 * did before.
 */
import { snapshotHasFigure, type ViewerTemplate } from "../viewer/html";
import type { ViewerSnapshot } from "../viewer/manifest";

const FAILED = "The offline viewer could not be built. Try publishing again.";

export async function fetchViewerTemplate(
  snapshot: ViewerSnapshot,
  load: (url: string) => Promise<Response> = (url) => fetch(url),
): Promise<ViewerTemplate> {
  const response = await load("/viewer.template.json");
  if (!response.ok) throw new Error(FAILED);
  const template = (await response.json()) as ViewerTemplate;
  if (!snapshotHasFigure(snapshot)) return template;
  const live = await load("/viewer.live.json");
  if (!live.ok) throw new Error(FAILED);
  const { code } = (await live.json()) as { code?: unknown };
  if (typeof code !== "string") throw new Error(FAILED);
  return { ...template, live: code };
}
