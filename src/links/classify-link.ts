/**
 * DG-283: what a link points at, decided from its authored address alone (React free, pure).
 *
 * - **Atlas link**: its resolved address is this Atlas page (same origin, and the app's own path
 *   or `/`), or it is a hash that names an Atlas route (`#m/doc/<uuid>`, `#home`, `#catalog/…`).
 *   A plain click opens or focuses the Atlas tab in this window (`link-navigation.ts`).
 * - DG-318: a link to an address Atlas was served from before (`EARLIER_ATLAS_ORIGINS`) is an
 *   Atlas link too: the old host is gone, so its address is moved onto this page's origin (same
 *   path and hash) and opens and previews here, as a link written on this host would.
 * - **Outside link**: an `http(s)` address on any other host, port or scheme-and-host pair, even
 *   another Atlas deployment. It opens a new browser tab with `rel="noopener noreferrer"`.
 * - **Plain link**: everything else (`mailto:`, `tel:`, an in-page anchor such as a heading's
 *   `#section-id` or a footnote, a same-origin file or API address, an address that does not
 *   parse). The layer leaves it exactly as the browser and the renderer draw it today.
 *
 * The authored `href` is never rewritten in the text: export and print keep it as written. Only
 * the anchor Atlas draws for an earlier address carries the moved one.
 */
import { parseRoute, type Route } from "../routes/use-hash";
import { managedDocumentId } from "../state/managed-path";
import { wording } from "../pack/wording";

/** What an Atlas link names, as far as the address tells. */
export type AtlasTarget =
  /** A hosted document of any asset kind (diagram, document, project, image, …). */
  | { kind: "document"; id: string }
  /** A catalog entry (`vendor/entry`). */
  | { kind: "catalog"; name: string }
  /** Another Atlas page that is no single asset (Home, Settings, Reviews, …). */
  | { kind: "page"; page: AtlasPage; name?: string };

export type AtlasPage =
  | "how-to-build"
  | "home"
  | "settings"
  | "catalog"
  | "projects"
  | "design"
  | "reviews"
  | "reviews-and-trash"
  | "review"
  | "folder-review"
  | "publication"
  | "block"
  | "trash"
  | "workspace"
  | "present"
  | "dev";

/**
 * DG-318: the origins Atlas was served from before, one entry per move. A link written for one
 * of them is an Atlas link, moved onto the current origin. They belong to a deployment, so the
 * organization pack lists them (wording key `links.earlierOrigins`, origins separated by
 * spaces); never a host that still serves something else.
 */
export const EARLIER_ATLAS_ORIGINS: readonly string[] = Object.freeze(
  wording("links.earlierOrigins", "").split(/\s+/).filter(Boolean),
);

export type ClassifiedLink =
  | {
      kind: "atlas";
      /**
       * The address the link's anchor carries: the authored one, unchanged, except an earlier
       * Atlas address (`moved`), which is moved onto this page's origin.
       */
      href: string;
      /** The resolved absolute address. */
      url: string;
      /** The route's hash (`#m/doc/…`), what in-window navigation sets. */
      hash: string;
      route: Route;
      target: AtlasTarget;
      /**
       * DG-318: written for an earlier Atlas origin. A plain click always changes only the hash,
       * whatever address the anchor carries, so the gone host is never loaded.
       */
      moved?: true;
    }
  | {
      kind: "outside";
      href: string;
      url: string;
      /** The host shown on the card, without a leading `www.`. */
      domain: string;
    }
  | { kind: "plain"; href: string };

/** The parts of `window.location` the classification reads. */
export type LinkLocation = Pick<Location, "href" | "origin" | "pathname">;

/** The route-naming part of a hash, read as `parseRoute` reads it. */
function routeHead(hash: string): string {
  return (
    hash
      .replace(/^#/, "")
      .split("&")
      .filter((part) => part !== "")
      .find((part) => !part.includes("=") && part !== "present") ?? ""
  );
}

/**
 * Whether a hash names an Atlas route. `parseRoute` reads an unknown hash as Home, so a hash that
 * parses as Home names a route only when it says so (`#home…`), or is a bare `#present` or an old
 * `#doc=` share link (both parse as a document).
 */
function namesRoute(hash: string, route: Route): boolean {
  if (route.kind !== "home") return true;
  return routeHead(hash) === "home";
}

/** The target an Atlas route names. */
export function atlasTargetOf(route: Route): AtlasTarget {
  switch (route.kind) {
    // DG-289: a story is a document; its player link names it as one.
    case "story":
      return { kind: "document", id: route.id };
    case "doc": {
      const id = managedDocumentId(route.path);
      if (id) return { kind: "document", id };
      if (route.path === null) return { kind: "page", page: "present" };
      // A workspace path (an old local file link): named by its file name.
      return {
        kind: "page",
        page: "workspace",
        name: route.path.split("/").pop() ?? route.path,
      };
    }
    case "catalog":
      return route.vendor && route.entry
        ? { kind: "catalog", name: `${route.vendor}/${route.entry}` }
        : { kind: "page", page: "catalog" };
    case "managed":
      return {
        kind: "page",
        page: route.view === "document" ? "publication" : route.view,
      };
    case "settings":
      return { kind: "page", page: "settings" };
    case "dev":
      return { kind: "page", page: "dev" };
    case "empty":
      return { kind: "page", page: "workspace" };
    case "home":
    default:
      return { kind: "page", page: "home" };
  }
}

/** Whether `pathname` is the Atlas app's own page at `location`. */
function isAppPath(pathname: string, location: LinkLocation): boolean {
  return (
    pathname === location.pathname ||
    pathname === "/" ||
    pathname === "/index.html"
  );
}

function atlas(href: string, url: URL, moved = false): ClassifiedLink {
  const route = parseRoute(url.hash);
  return {
    kind: "atlas",
    href: moved ? url.href : href,
    url: url.href,
    hash: url.hash,
    route,
    target: atlasTargetOf(route),
    ...(moved ? { moved: true as const } : {}),
  };
}

/** Whether `origin` is one Atlas was served from before (and is not this page's). */
export function isEarlierAtlasOrigin(
  origin: string,
  location: Pick<LinkLocation, "origin">,
): boolean {
  return origin !== location.origin && EARLIER_ATLAS_ORIGINS.includes(origin);
}

/** Classifies one authored link address against the current page's location. */
export function classifyLink(
  href: string | null | undefined,
  location: LinkLocation,
): ClassifiedLink {
  const authored = typeof href === "string" ? href : "";
  const trimmed = authored.trim();
  if (trimmed === "") return { kind: "plain", href: authored };
  let url: URL;
  try {
    url = new URL(trimmed, location.href);
  } catch {
    return { kind: "plain", href: authored };
  }
  if (trimmed.startsWith("#")) {
    // A hash on this page: a route, or an in-page anchor (a heading, a footnote).
    return namesRoute(url.hash, parseRoute(url.hash))
      ? atlas(authored, url)
      : { kind: "plain", href: authored };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return { kind: "plain", href: authored };
  if (url.origin === location.origin)
    return isAppPath(url.pathname, location)
      ? atlas(authored, url)
      : { kind: "plain", href: authored };
  if (
    isEarlierAtlasOrigin(url.origin, location) &&
    isAppPath(url.pathname, location)
  )
    return atlas(
      authored,
      new URL(`${url.pathname}${url.search}${url.hash}`, location.origin),
      true,
    );
  return {
    kind: "outside",
    href: authored,
    url: url.href,
    domain: url.hostname.replace(/^www\./, ""),
  };
}
