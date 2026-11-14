/**
 * DG-308 — what a feedback submission says about where it was sent from: the page, the open
 * document, the viewport, the browser, the theme and the running release. React-free; the
 * window is passed in so a test can describe one.
 */
import { parseVersionResponse } from "../settings/release-notes";
import type { FeedbackContext } from "./client";

/** A hosted document route: `#m/doc/<uuid>…`. */
const DOCUMENT_ROUTE =
  /^#m\/doc\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/** The tab title Atlas sets is "Atlas · <document>"; the bare "Atlas" names no document. */
const TITLE_PREFIX = "Atlas · ";

export interface ContextWindow {
  location: { href: string; hash: string };
  document: { title: string; documentElement: { dataset: DOMStringMap } };
  navigator: { userAgent: string };
}

export function feedbackContext(
  view: ContextWindow,
  capture: {
    viewport: { width: number; height: number };
    devicePixelRatio: number;
  },
  releaseVersion: string | null,
): FeedbackContext {
  const route = view.location.hash;
  const title = view.document.title;
  return {
    url: view.location.href,
    route,
    documentId: DOCUMENT_ROUTE.exec(route)?.[1]?.toLowerCase() ?? null,
    documentTitle: title.startsWith(TITLE_PREFIX)
      ? title.slice(TITLE_PREFIX.length) || null
      : null,
    viewport: {
      width: Math.round(capture.viewport.width),
      height: Math.round(capture.viewport.height),
    },
    devicePixelRatio: capture.devicePixelRatio,
    userAgent: view.navigator.userAgent,
    theme: view.document.documentElement.dataset.theme ?? "",
    releaseVersion,
  };
}

/** The running release from `GET /api/version`; `null` when it cannot be read. */
export async function readReleaseVersion(
  fetcher: typeof fetch = (...args) => fetch(...args),
): Promise<string | null> {
  try {
    const response = await fetcher("/api/version", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;
    return parseVersionResponse(await response.json())?.version ?? null;
  } catch {
    return null;
  }
}
