/**
 * The changelog block: a history of releases, newest first, each with its day, its version
 * badge, an optional title, note and important callout, and its typed changes. It is the
 * brand-ui changelog block (`changelog-01`) without its release filter, subscription row and
 * banner. Settings → About Atlas feeds it Atlas's own release notes; a project's Releases tab
 * feeds it the releases its `release-notes` document lists (`releasesFromDocument`, DG-262).
 * DG-309: an entry may list the feedback it fixed, by title, folded away under "Fixed from
 * your feedback" (the collapsible of the details card's Technical part).
 */
import { useState } from "react";
import {
  Bug,
  ChevronRight,
  Sparkles,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  TimelineItem,
  TimelineRoot,
  cn,
} from "@elabs-ai/components-ui";
import type { ReleaseChange, ReleaseChangeType } from "./release-notes";
import { RELEASE_TIMELINE_LABELS } from "./release-timeline-labels";

export { RELEASE_TIMELINE_LABELS };

const CHANGE_TYPE: Record<
  ReleaseChangeType,
  { variant: "success" | "info" | "warning"; icon: LucideIcon }
> = {
  new: { variant: "success", icon: Sparkles },
  improved: { variant: "info", icon: Wrench },
  fixed: { variant: "warning", icon: Bug },
};

export const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A `YYYY-MM-DD` day as the viewer reads it (the day itself is UTC). */
export function formatReleaseDay(day: string): string {
  return dayFormat.format(new Date(`${day}T00:00:00Z`));
}

export interface TimelineRelease {
  key: string;
  /** `data-release` on the entry: its version, or a stand-in such as `next`. */
  marker: string;
  /** The release day, `YYYY-MM-DD`, when it has one. */
  date: string | null;
  /** The badge text (`v1.2`, "Next release"), when it has one. */
  badge: string | null;
  current: boolean;
  title: string | null;
  summary?: string | null;
  important?: { title: string; detail: string } | null;
  changes: readonly ReleaseChange[];
  /** DG-309: the titles of the feedback this release fixed; none: no fold. */
  fixed?: readonly string[] | null;
  /** DG-309: the fold starts open (the entry a link or notice pointed at). */
  fixedOpen?: boolean;
}

/** DG-309: the fixed feedback's titles, folded away unless `defaultOpen`. */
function FixedFeedbackList({
  titles,
  defaultOpen,
}: {
  titles: readonly string[];
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="release-fixed-feedback"
      className="flex flex-col items-start gap-2"
    >
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ms-2">
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "transition-transform duration-fast ease-standard motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          {RELEASE_TIMELINE_LABELS.fixedFromFeedback} ({titles.length})
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="w-full min-w-0">
        <ul className="flex list-disc flex-col gap-1.5 ps-5">
          {titles.map((title, index) => (
            <li className="text-body text-pretty" key={`${index}-${title}`}>
              {title}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ReleaseItem({
  release,
  id,
}: {
  release: TimelineRelease;
  id: string;
}) {
  return (
    <TimelineItem
      data-release={release.marker}
      className="pb-8 last:pb-0"
      current={release.current}
      label={
        <span className="flex flex-wrap items-center gap-2 @2xl:flex-col @2xl:items-start @2xl:gap-1.5">
          {release.date ? (
            <time dateTime={release.date}>
              {formatReleaseDay(release.date)}
            </time>
          ) : null}
          {release.badge ? (
            <Badge className="font-mono tabular-nums" variant="outline">
              {release.badge}
            </Badge>
          ) : null}
        </span>
      }
      detail={
        <article
          aria-labelledby={release.title ? id : undefined}
          aria-label={
            release.title ? undefined : (release.badge ?? release.date ?? "")
          }
          className="flex min-w-0 flex-col gap-4"
        >
          {release.title || release.summary ? (
            <div className="flex flex-col gap-1">
              {release.title ? (
                <h4 id={id} className="text-body font-semibold text-balance">
                  {release.title}
                </h4>
              ) : null}
              {(release.summary ?? "")
                .split(/\n{2,}/)
                .filter((paragraph) => paragraph.trim() !== "")
                .map((paragraph, index) => (
                  <p
                    className="text-body text-muted-foreground text-pretty"
                    key={index}
                  >
                    {paragraph}
                  </p>
                ))}
            </div>
          ) : null}
          {release.important ? (
            <Alert role="note" variant="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>
                {RELEASE_TIMELINE_LABELS.important}: {release.important.title}
              </AlertTitle>
              <AlertDescription>{release.important.detail}</AlertDescription>
            </Alert>
          ) : null}
          {release.changes.length > 0 ? (
            <ul className="flex flex-col gap-2.5">
              {release.changes.map((change, index) => {
                const meta = CHANGE_TYPE[change.type];
                const Icon = meta.icon;
                return (
                  <li
                    className="flex items-start gap-3"
                    key={`${index}-${change.text}`}
                  >
                    <Badge
                      appearance="tint"
                      className="mt-0.5 w-24 shrink-0 justify-center"
                      variant={meta.variant}
                    >
                      <Icon aria-hidden="true" className="size-3" />
                      {RELEASE_TIMELINE_LABELS.types[change.type]}
                    </Badge>
                    <span className="min-w-0 text-body text-pretty">
                      {change.text}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {release.fixed?.length ? (
            <FixedFeedbackList
              // Opens once a link's release resolves (the running release's unnamed entry).
              key={release.fixedOpen ? "open" : "closed"}
              titles={release.fixed}
              defaultOpen={Boolean(release.fixedOpen)}
            />
          ) : null}
        </article>
      }
    />
  );
}

/** The changelog block for any list of releases, newest first. */
export function ReleaseTimeline({
  label,
  releases,
  idPrefix,
}: {
  /** The accessible name of the timeline. */
  label: string;
  releases: readonly TimelineRelease[];
  /** A `useId()` value, so each entry's title has a unique id. */
  idPrefix: string;
}) {
  return (
    <TimelineRoot
      aria-label={label}
      className="[--timeline-label-width:10rem]"
      variant="plain"
    >
      {releases.map((release, index) => (
        <ReleaseItem
          key={release.key}
          release={release}
          id={`${idPrefix}-release-${index}`}
        />
      ))}
    </TimelineRoot>
  );
}
