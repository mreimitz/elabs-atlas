/**
 * DG-286 M6b: what readers see of an element's `links` (concept §8): the node badge's icons, the
 * reader's node card lines, and where each link goes. Shared by the canvas, the card and the edit
 * modal's links list; the published viewer draws it too (its access lookup is swapped for an
 * adapter, `managed/element-link-access`).
 *
 * - Every icon is the one registry's (`asset-kinds.ts`): a web address, a diagram's story, a
 *   document's section, or the target's own kind once it is read (the generic Atlas icon before).
 * - A link opens as DG-283's links do (`SurfaceLink`): an Atlas target in its Atlas tab, a web
 *   address in a browser tab, both with the hover card. A story link opens the diagram in present
 *   mode; a step id is not mapped to its index here, so it opens at the start.
 * - A link the reader may not open is locked (§8.3): its authored title, a lock and "Not available
 *   to you", the same for a missing target and one the reader may not read; nothing of the
 *   target is read into it.
 */
import { Button, Text, cn } from "@elabs-ai/components-ui";
import { Lock, type LucideIcon } from "lucide-react";
import { kindIcon, referenceIcon } from "../managed/asset-kinds";
import { useLinkAccess } from "../managed/element-link-access";
import type { DocumentKind } from "../managed/guards";
import { toHash } from "../routes/use-hash";
import {
  linkTarget,
  type ElementLink,
  type LinkTarget,
} from "../spec/dialect/element-links";
import { managedPath } from "../state/managed-path";
import { isLayerLink, SurfaceLink } from "./surface-link";

/** The words readers see, in one place (`conventions/i18n-strings`). */
export const ELEMENT_LINK_LABELS = {
  heading: "Links",
  locked: "Not available to you",
  /** A link with no authored title whose target is not readable (yet). */
  untitled: "Atlas item",
  newTab: "(opens in a new tab)",
  badge: (count: number) => (count === 1 ? "1 link" : `${count} links`),
  more: (count: number) => `+${count}`,
} as const;

/** How many link icons the badge draws before "+N" (concept §8.1). */
export const BADGE_ICONS = 2;

/** A link's icon: its target type's, or its kind's once the kind is known (the one registry). */
export function linkIcon(
  target: LinkTarget | null,
  kind: DocumentKind | undefined,
): LucideIcon {
  if (target?.kind === "web") return referenceIcon("web");
  if (target?.kind === "story") return referenceIcon("story");
  if (target?.kind === "section") return referenceIcon("section");
  if (kind) return kindIcon(kind);
  return referenceIcon("atlas");
}

/** Where a link goes: the web address, or the hosted route (a story in present mode). */
export function linkHref(target: LinkTarget): string {
  if (target.kind === "web") return target.url;
  const path = managedPath(target.id);
  if (target.kind === "story")
    return toHash({ kind: "doc", path, present: true });
  if (target.kind === "section")
    return toHash({
      kind: "doc",
      path,
      ...(target.part !== undefined ? { part: target.part } : {}),
      section: target.section,
    });
  return toHash({ kind: "doc", path });
}

/** The links that open something, with their targets, in authored order. */
export function openableLinks(
  links: readonly ElementLink[] | undefined,
): { link: ElementLink; target: LinkTarget }[] {
  return (links ?? []).flatMap((link) => {
    const target = linkTarget(link.to);
    return target ? [{ link, target }] : [];
  });
}

const BADGE_ICON_CLASS = "size-3 shrink-0";

function AtlasBadgeIcon({ target }: { target: LinkTarget & { id: string } }) {
  const access = useLinkAccess(target.id);
  const Icon = linkIcon(
    target,
    access.status === "ready" ? access.kind : undefined,
  );
  return <Icon aria-hidden="true" className={BADGE_ICON_CLASS} />;
}

function BadgeIcon({ target }: { target: LinkTarget }) {
  if (target.kind === "asset") return <AtlasBadgeIcon target={target} />;
  const Icon = linkIcon(target, undefined);
  return <Icon aria-hidden="true" className={BADGE_ICON_CLASS} />;
}

/**
 * The node's link marker (§8.1): up to two icons, then "+N". It cannot be clicked (the card
 * lists the links), and static picture exports leave it out (`data-diagram-export`).
 */
export function ElementLinkBadge({
  links,
  className,
}: {
  links: readonly ElementLink[] | undefined;
  className?: string;
}) {
  const shown = openableLinks(links);
  if (shown.length === 0) return null;
  const rest = shown.length - BADGE_ICONS;
  return (
    <span
      role="img"
      aria-label={ELEMENT_LINK_LABELS.badge(shown.length)}
      data-slot="arch-link-badge"
      data-diagram-export="exclude"
      data-link-count={shown.length}
      className={cn(
        "pointer-events-none absolute -bottom-2 -end-2 inline-flex items-center gap-0.5 rounded-full border bg-card px-1.5 py-0.5 text-meta leading-none text-muted-foreground",
        className,
      )}
    >
      {shown.slice(0, BADGE_ICONS).map(({ link, target }, index) => (
        <BadgeIcon key={`${link.to}-${index}`} target={target} />
      ))}
      {rest > 0 ? (
        <span aria-hidden="true">{ELEMENT_LINK_LABELS.more(rest)}</span>
      ) : null}
    </span>
  );
}

function LockedLink({ title }: { title: string }) {
  return (
    <span
      className="inline-flex flex-wrap items-center gap-x-1.5 text-meta"
      data-slot="element-link-locked"
    >
      <Lock aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="break-words">{title}</span>
      <Text as="span" variant="meta" tone="muted">
        {ELEMENT_LINK_LABELS.locked}
      </Text>
    </span>
  );
}

function OpenLink({
  href,
  title,
  icon,
  outside,
}: {
  href: string;
  title: string;
  icon: LucideIcon;
  outside: boolean;
}) {
  if (isLayerLink(href))
    return (
      <SurfaceLink
        href={href}
        className="text-meta"
        atlasIcon={outside ? undefined : icon}
        data-slot="element-link"
      >
        {title}
        {outside ? (
          <span className="sr-only">{ELEMENT_LINK_LABELS.newTab}</span>
        ) : null}
      </SurfaceLink>
    );
  const Icon = icon;
  return (
    <Button
      asChild
      variant="link"
      size="sm"
      className="h-auto whitespace-normal break-words px-0 text-left"
    >
      <a
        href={href}
        data-slot="element-link"
        {...(outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        <Icon aria-hidden="true" />
        {title}
        {outside ? (
          <span className="sr-only">{ELEMENT_LINK_LABELS.newTab}</span>
        ) : null}
      </a>
    </Button>
  );
}

function AtlasLinkLine({
  link,
  target,
}: {
  link: ElementLink;
  target: Exclude<LinkTarget, { kind: "web" }>;
}) {
  const access = useLinkAccess(target.id);
  const authored = link.title?.trim() || undefined;
  if (access.status === "unavailable")
    return <LockedLink title={authored ?? ELEMENT_LINK_LABELS.untitled} />;
  const kind = access.status === "ready" ? access.kind : undefined;
  return (
    <OpenLink
      href={linkHref(target)}
      title={
        authored ??
        (access.status === "ready"
          ? access.title
          : ELEMENT_LINK_LABELS.untitled)
      }
      icon={linkIcon(target, kind)}
      outside={false}
    />
  );
}

/** The reader's node card lines (§8.2): every link that opens something, in authored order. */
export function ElementLinksSection({
  links,
}: {
  links: readonly ElementLink[] | undefined;
}) {
  const shown = openableLinks(links);
  if (shown.length === 0) return null;
  return (
    <div
      className="flex flex-col items-start gap-1"
      data-slot="details-card-links"
    >
      <Text variant="meta" tone="muted">
        {ELEMENT_LINK_LABELS.heading}
      </Text>
      <ul className="flex flex-col items-start gap-1">
        {shown.map(({ link, target }, index) => (
          <li key={`${link.to}-${index}`} data-to={link.to}>
            {target.kind === "web" ? (
              <OpenLink
                href={target.url}
                title={link.title?.trim() || target.url}
                icon={referenceIcon("web")}
                outside
              />
            ) : (
              <AtlasLinkLine link={link} target={target} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
