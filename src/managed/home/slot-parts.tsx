/**
 * DG-489: the small parts every Home slot shares, so each slot file only says what it shows.
 * A heading with its plain link, the failure line with "Try again" (a gray plate, `ui-controls.md`),
 * the loading shapes (`Skeleton`, in the slot's final shape) and the row of a list.
 * Colours, type and lines come from theme tokens and the ui parts only (build specification
 * sections 2 to 4).
 */
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import {
  Button,
  Card,
  Heading,
  SectionHeader,
  Skeleton,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { SLOT_LABELS } from "./slot-loader";

/** A plain link with its arrow ("All recent →", "Browse Public →", "Inbox"). */
export function SlotLink({
  label,
  onClick,
  arrow = true,
  slot,
}: {
  label: string;
  onClick: () => void;
  arrow?: boolean;
  slot?: string;
}) {
  return (
    <button
      type="button"
      data-slot={slot}
      onClick={onClick}
      className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-sm text-meta font-medium text-foreground hover:underline"
    >
      {label}
      {arrow ? <ArrowRight aria-hidden="true" className="size-4" /> : null}
    </button>
  );
}

/** A main-column slot's heading: title, one line under it, and its link at the end. */
export function SlotHeading({
  title,
  description,
  link,
}: {
  title: string;
  description?: string;
  link?: ReactNode;
}) {
  return (
    <SectionHeader
      as="h2"
      title={title}
      description={description}
      actions={link}
    />
  );
}

/** A side-column block's heading (Since your last visit): a rule under it, its link at the end. */
export function BlockHeading({
  title,
  link,
  children,
}: {
  title: string;
  link?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-rule pb-3">
      <Heading level={2} size="subtitle" className="min-w-0 truncate">
        {title}
      </Heading>
      {children}
      {link ? <div className="ms-auto">{link}</div> : null}
    </div>
  );
}

/** A slot that could not load: what failed, and a new request on "Try again". */
export function SlotFailure({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      data-slot="home-slot-failed"
      className={cn("flex flex-col items-start gap-3", className)}
    >
      <Text variant="caption" tone="muted">
        {message}
      </Text>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        {SLOT_LABELS.retry}
      </Button>
    </div>
  );
}

/** A cover card while it loads: the cover, then three lines. */
export function CardSkeleton() {
  return (
    <Card
      className="flex min-w-0 flex-col overflow-hidden p-0"
      aria-hidden="true"
    >
      <Skeleton className="h-32 rounded-none" />
      <div className="flex flex-col gap-2 p-3">
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </Card>
  );
}

/** Cover cards while they load, in the grid they arrive in. */
export function CardGridSkeleton({
  count,
  className,
}: {
  count: number;
  className: string;
}) {
  return (
    <div role="status" aria-busy="true" className={className}>
      {Array.from({ length: count }, (_, index) => (
        <CardSkeleton key={index} />
      ))}
    </div>
  );
}

/** List rows while they load: an icon plate and two lines each. */
export function RowsSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div role="status" aria-busy="true" className="flex flex-col">
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className="flex items-center gap-3 border-t border-rule px-4 py-3 first:border-t-0"
        >
          <Skeleton className="size-7 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-5/6" />
          </div>
        </div>
      ))}
    </div>
  );
}
