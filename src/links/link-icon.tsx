/**
 * DG-283 (owner decision 2026-10-31): the icon in front of every link. A globe for an outside
 * link; the target's asset-type icon for a readable Atlas target (the asset-kind registry's
 * glyph: diagram, document, project, catalog entry, …); the generic Atlas icon while the target
 * is being read, when it is unavailable, and for an Atlas page that is no asset. Decorative: it
 * is hidden from assistive technology, so the link's accessible name is its text, unchanged. A
 * plain link (`mailto:`, an in-page anchor) gets no icon. DG-286: a surface may hand in the icon a
 * ready target shows instead (`atlasIcon`: a diagram's story, a document's section). DG-338
 * (pages in one hop): a surface that already read its target's kind (a page whose resolve names
 * the asset) hands it in (`atlasKind`), and the icon draws from it without reading the document.
 * A surface whose read of the kind is still on its way hands in `null`: the generic Atlas icon
 * shows, as it does while a target is read, and nothing is read (the surface's own read names it).
 */
import { cn } from "@elabs-ai/components-ui";
import type { LucideIcon } from "lucide-react";
import { kindIcon, referenceIcon } from "../managed/asset-kinds";
import type { DocumentKind } from "../managed/guards";
import type { AtlasTarget, ClassifiedLink } from "./classify-link";
import { ATLAS_LINK_ICON, useAtlasTarget } from "./atlas-target";

/** Sized to the text it stands in front of, in the link's own colour. */
const ICON_CLASS = "me-1 inline-block size-[0.95em] shrink-0 align-[-0.125em]";

function AtlasTargetIcon({
  target,
  atlasIcon,
  className,
}: {
  target: AtlasTarget;
  atlasIcon?: LucideIcon;
  className?: string;
}) {
  const model = useAtlasTarget(target, false);
  const { status } = model;
  const Icon = status === "ready" && atlasIcon ? atlasIcon : model.icon;
  // An Atlas page that is no asset is "ready" with the generic icon.
  const asset = status === "ready" && Icon !== ATLAS_LINK_ICON;
  return (
    <Icon
      aria-hidden="true"
      focusable="false"
      data-slot="link-icon"
      data-link-icon={asset ? "asset" : "atlas"}
      className={cn(ICON_CLASS, className)}
    />
  );
}

/**
 * The icon of a target whose kind the surface already knows: no read. `null`: the surface is
 * still reading it, so the generic Atlas icon shows meanwhile (never a guessed kind's).
 */
function KnownTargetIcon({
  kind,
  atlasIcon,
  className,
}: {
  kind: DocumentKind | null;
  atlasIcon?: LucideIcon;
  className?: string;
}) {
  const Icon = kind === null ? ATLAS_LINK_ICON : (atlasIcon ?? kindIcon(kind));
  return (
    <Icon
      aria-hidden="true"
      focusable="false"
      data-slot="link-icon"
      data-link-icon={kind === null ? "atlas" : "asset"}
      className={cn(ICON_CLASS, className)}
    />
  );
}

export function LinkIcon({
  link,
  atlasIcon,
  atlasKind,
  className,
}: {
  link: ClassifiedLink;
  atlasIcon?: LucideIcon;
  /**
   * The kind of a hosted document target, when the surface already knows it; `null` while the
   * surface's own read of it is on its way.
   */
  atlasKind?: DocumentKind | null;
  className?: string;
}) {
  if (link.kind === "plain") return null;
  if (
    link.kind === "atlas" &&
    link.target.kind === "document" &&
    atlasKind !== undefined
  )
    return (
      <KnownTargetIcon
        kind={atlasKind}
        atlasIcon={atlasIcon}
        className={className}
      />
    );
  if (link.kind === "atlas")
    return (
      <AtlasTargetIcon
        target={link.target}
        atlasIcon={atlasIcon}
        className={className}
      />
    );
  const Outside = referenceIcon("web");
  return (
    <Outside
      aria-hidden="true"
      focusable="false"
      data-slot="link-icon"
      data-link-icon="outside"
      className={cn(ICON_CLASS, className)}
    />
  );
}
