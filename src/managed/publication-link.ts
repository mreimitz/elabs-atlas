/**
 * DG-58: the stable link to one pinned publication (`#m/pub/<publicationId>`) and what its page
 * shows when the read fails. The server decides who may read (`publication.read`, the folder's
 * current authorization); this only names the answer so each case has its own screen.
 */
import { isManagedApiError } from "./client";

export type PublicationLinkProblem =
  | "expired" // 401: the session ended; sign in again
  | "denied" // 403: not allowed to read it (access revoked or never granted)
  | "missing" // 404: gone, or hidden from this person (the server does not tell which)
  | "unsupported" // the snapshot is in a shape this version cannot read (invalid-response)
  | "unavailable"; // anything else: retry

export const PUBLICATION_LINK_LABELS = {
  loading: "Opening published version…",
  readOnly: "Published version",
  copyLink: "Copy link",
  copied: "Link copied",
  copyFailed: "The link could not be copied.",
  expiredTitle: "Your session has ended",
  expiredDetail: "Sign in again to open this published version.",
  signIn: "Sign in again",
  deniedTitle: "You do not have access to this published version",
  deniedDetail:
    "Ask the owner of its folder to share it with you. Access can also have been removed.",
  missingTitle: "This published version was not found",
  missingDetail:
    "It does not exist, or you no longer have access to it. Ask the person who sent the link.",
  unavailableTitle: "This published version could not be opened",
  unsupportedTitle: "This published version cannot be drawn",
  unsupportedDetail:
    "It was published in a format this version of Atlas cannot show.",
  retry: "Retry",
  home: "Go to Home",
} as const;

/** Which screen a failed read of a publication gets. */
export function publicationLinkProblem(error: unknown): PublicationLinkProblem {
  if (isManagedApiError(error)) {
    if (error.status === 401 || error.code === "authentication-required")
      return "expired";
    if (error.status === 403 || error.code === "forbidden") return "denied";
    if (error.code === "invalid-response") return "unsupported";
    if (error.status === 404 || error.code === "not-found") return "missing";
  }
  return "unavailable";
}

/** The absolute, shareable address of a publication. */
export function publicationLinkUrl(
  publicationId: string,
  location: Pick<Location, "origin" | "pathname">,
): string {
  return `${location.origin}${location.pathname}#m/pub/${publicationId}`;
}
