/**
 * DG-283: the link the Atlas surfaces draw (documents, story captions, detail cards, figures,
 * project pages), without importing the link layer itself.
 *
 * The layer (`src/links`) reads hosted documents for its cards and Preview, so it reaches the
 * managed client, stores and views; a surface that the self-contained published view also draws
 * (Markdown, captions, the detail card) must not pull all that into the offline build, and the
 * figures the layer's Preview draws must not import it back. So the hosted app hands the layer's
 * `AtlasAwareLink` in once at start-up (`main.tsx`), and a surface draws `SurfaceLink`:
 *
 * - In Atlas, the layer's link: an Atlas link opens or focuses its Atlas tab on a plain click, an
 *   outside link opens a browser tab, both with their icon and card.
 * - In the published HTML view, which runs outside an Atlas session and keeps ordinary links
 *   (item DG-283), nothing is handed in: brand-ui's `ProseLink`, exactly as before.
 *
 * Only `classify-link.ts` (pure, reads the route table) is imported from the layer.
 */
import { ProseLink, type ProseLinkProps } from "@elabs-ai/components-ui";
import type { LucideIcon } from "lucide-react";
import { forwardRef, type ComponentType, type RefAttributes } from "react";
import { classifyLink } from "../links/classify-link";
import type { DocumentKind } from "../managed/guards";

/** The props a surface link takes: the layer's `AtlasAwareLinkProps`. */
export interface SurfaceLinkProps extends ProseLinkProps {
  cardOpenDelay?: number;
  cardCloseDelay?: number;
  /** DG-286: the layer's `atlasIcon` (a story or section link's own icon); the published view has none. */
  atlasIcon?: LucideIcon;
  /**
   * DG-338: the layer's `atlasKind` (the target's kind the surface already read, `null` while that
   * read is on its way); the published view has none.
   */
  atlasKind?: DocumentKind | null;
  /** DG-311: the layer's `withoutIcon` (the surface shows the target's own picture beside it). */
  withoutIcon?: boolean;
}

type LayerLink = ComponentType<
  SurfaceLinkProps & RefAttributes<HTMLAnchorElement>
>;

let layerLink: LayerLink | null = null;

/** The hosted app hands in the layer's link once, before it renders (`main.tsx`). */
export function provideLinkLayer(link: LayerLink | null): void {
  layerLink = link;
}

/** Whether the layer was handed in (Atlas), as opposed to the published view. */
export const linkLayerActive = (): boolean => layerLink !== null;

export const SurfaceLink = forwardRef<HTMLAnchorElement, SurfaceLinkProps>(
  function SurfaceLink(
    {
      cardOpenDelay,
      cardCloseDelay,
      atlasIcon,
      atlasKind,
      withoutIcon,
      ...props
    },
    ref,
  ) {
    const Layer = layerLink;
    if (!Layer) return <ProseLink {...props} ref={ref} />;
    return (
      <Layer
        {...props}
        ref={ref}
        cardOpenDelay={cardOpenDelay}
        cardCloseDelay={cardCloseDelay}
        atlasIcon={atlasIcon}
        atlasKind={atlasKind}
        withoutIcon={withoutIcon}
      />
    );
  },
);

/** Any Atlas page: a hash names a route the same way wherever Atlas runs. */
const ANY_ATLAS_PAGE = {
  href: "https://atlas.invalid/",
  origin: "https://atlas.invalid",
  pathname: "/",
};

/**
 * Whether `href` is a hash that names an Atlas route (`#m/doc/…`, `#home`), not an in-page
 * anchor (`#steps`, a footnote). Decided from the hash alone, so a server render agrees.
 */
export function isAtlasHashRoute(href: string): boolean {
  return (
    href.trim().startsWith("#") &&
    classifyLink(href, ANY_ATLAS_PAGE).kind === "atlas"
  );
}

/**
 * Whether a surface hands `href` to the link layer: an http(s) address or an Atlas hash route,
 * in Atlas. The published view keeps every link as it was.
 */
export function isLayerLink(href: string): boolean {
  if (!linkLayerActive()) return false;
  return /^https?:\/\//i.test(href.trim()) || isAtlasHashRoute(href);
}

/** What the link layer makes of `href` on this page (`plain` outside a browser). */
export function surfaceLinkKind(href: string): "atlas" | "outside" | "plain" {
  if (typeof window === "undefined") return "plain";
  return classifyLink(href, window.location).kind;
}
