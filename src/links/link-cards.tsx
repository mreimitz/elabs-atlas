/**
 * DG-283: the link card's body.
 *
 * - An outside link: brand-ui's `LinkPreviewCard` itself, with the details the server's guarded
 *   fetch found (title, description, picture, site); its skeleton while the fetch runs; the
 *   site and the full address when the fetch failed.
 * - An Atlas link: the same card's anatomy and tokens, composed here because `LinkPreviewCard`
 *   draws a globe before its meta line and takes no icon: the target's type icon, its type and
 *   folder, its title and summary. A missing and an unreadable target draw the identical
 *   "unavailable" card (generic Atlas icon, no title, no type). The skeleton is the brand
 *   card's own.
 *
 * No `href` is passed to the brand card: its stretched link always opens a new browser tab. The
 * card's Open button (`atlas-aware-link.tsx`) is the action instead.
 */
import { LinkPreviewCard, cn } from "@elabs-ai/components-ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { AtlasTarget, ClassifiedLink } from "./classify-link";
import { useAtlasTarget } from "./atlas-target";
import { useLinkInfo } from "./link-info";
import { LINK_LABELS } from "./link-labels";

/**
 * Inside the popover the card is no second card: the popover is the one surface (its border,
 * shadow and background), so the brand card drops its own and reads as one with the actions row.
 */
const CARD_CLASS = "rounded-none border-0 bg-transparent shadow-none";

export function OutsideLinkCard({
  link,
}: {
  link: Extract<ClassifiedLink, { kind: "outside" }>;
}) {
  const result = useLinkInfo(link.url);
  if (!result)
    return (
      <LinkPreviewCard
        loading
        data-slot="link-card"
        data-link-card="outside"
        data-state="loading"
        className={CARD_CLASS}
      />
    );
  if (result.status === "failed")
    return (
      <LinkPreviewCard
        data-slot="link-card"
        data-link-card="outside"
        data-state="failed"
        className={CARD_CLASS}
        domain={link.domain}
        title={link.url}
      />
    );
  const { info } = result;
  return (
    <LinkPreviewCard
      data-slot="link-card"
      data-link-card="outside"
      data-state="ready"
      className={CARD_CLASS}
      domain={info.siteName ?? link.domain}
      title={info.title ?? link.url}
      description={info.description ?? undefined}
      image={info.image ?? undefined}
    />
  );
}

/** The brand card's anatomy with a type icon in place of its globe. */
function AtlasCardFrame({
  icon: Icon,
  meta,
  title,
  description,
  state,
}: {
  icon: LucideIcon;
  meta: ReactNode;
  title: string;
  description: string | null;
  state: "ready" | "unavailable";
}) {
  return (
    <div
      data-slot="link-card"
      data-link-card="atlas"
      data-state={state}
      className={cn(
        "relative overflow-hidden text-card-foreground",
        CARD_CLASS,
      )}
    >
      <div className="flex min-h-[5rem] min-w-0 flex-col justify-center gap-1.5 p-3">
        <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
          <Icon
            aria-hidden="true"
            focusable="false"
            data-slot="link-card-icon"
            className="size-3 shrink-0"
          />
          {meta}
        </p>
        <p
          data-slot="link-card-title"
          className="line-clamp-2 min-w-0 text-body font-medium leading-snug"
        >
          {title}
        </p>
        {description ? (
          <p
            data-slot="link-card-summary"
            className="line-clamp-2 min-w-0 text-caption text-muted-foreground"
          >
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The one card for a missing or unreadable target. */
export function UnavailableLinkCard({ icon }: { icon: LucideIcon }) {
  return (
    <AtlasCardFrame
      icon={icon}
      state="unavailable"
      meta={<span className="truncate">{LINK_LABELS.atlas}</span>}
      title={LINK_LABELS.unavailableTitle}
      description={LINK_LABELS.unavailableDescription}
    />
  );
}

export function AtlasLinkCard({ target }: { target: AtlasTarget }) {
  const model = useAtlasTarget(target, true);
  if (
    model.status === "loading" ||
    (model.status === "ready" && !model.complete)
  )
    return (
      <LinkPreviewCard
        loading
        data-slot="link-card"
        data-link-card="atlas"
        data-state="loading"
        className={CARD_CLASS}
      />
    );
  if (model.status === "unavailable")
    return <UnavailableLinkCard icon={model.icon} />;
  return (
    <AtlasCardFrame
      icon={model.icon}
      state="ready"
      meta={
        <>
          <span data-slot="link-card-type" className="shrink-0">
            {model.type}
          </span>
          {model.folder ? (
            <>
              <span aria-hidden="true">·</span>
              <span
                data-slot="link-card-folder"
                className="truncate"
                translate="no"
              >
                {model.folder}
              </span>
            </>
          ) : null}
        </>
      }
      title={model.title}
      description={model.summary}
    />
  );
}
