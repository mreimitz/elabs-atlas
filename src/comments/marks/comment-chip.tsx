/**
 * DG-207-b, DG-664 — a thread's chip beside its mark: the author's face ringed in their hand, name,
 * age, the thread's hand-written number and the first line of the comment (two-line clamp).
 * A resolved thread's ring is pencil grey and its line is struck through. Several chips closer
 * than 24 px collapse into a cluster: a face stack with the count. Both are buttons: Enter,
 * Space or a click opens the thread in the panel (a cluster: the panel listing only its
 * threads), and hovering or focusing one focuses its marks.
 *
 * DG-273 visual design (owner 2026-10-27): the chip is the panel's card in small, a raised card
 * with an edge in the author's ink and a primary outline while its marks are focused.
 * Examples 6–8 (owner 2026-10-27): the pin is the author's face (their picture, else initials
 * washed in their ink), the chip lifts 1 px on hover, and a focused chip takes the light accent
 * wash of the panel's selected card.
 */
import { cn } from "@elabs-ai/components-ui";
import type { CSSProperties } from "react";
import { PersonFace } from "../../managed/person-face";
import { FaceStack } from "../../managed/person-face-stack";
import { CLUSTER_AVATARS } from "./chip-layout";
import { threadInk } from "./ink";
import type { MarkThread } from "./types";

/** The chips' strings, in one place (`conventions/i18n-strings`). */
export const CHIP_LABELS = {
  chip: (thread: Pick<MarkThread, "number" | "authorName" | "status">) =>
    `Comment ${thread.number} by ${thread.authorName}, ${thread.status === "resolved" ? "resolved" : "open"}`,
  cluster: (threads: readonly MarkThread[]) =>
    `${threads.length} comments: ${threads.map((thread) => CHIP_LABELS.chip(thread)).join("; ")}`,
  number: (n: number) => `#${n}`,
  now: "now",
  minutes: (n: number) => `${n} min`,
  hours: (n: number) => `${n} h`,
  days: (n: number) => `${n} d`,
  weeks: (n: number) => `${n} w`,
  months: (n: number) => `${n} mo`,
} as const;

/** "now", "5 min", "2 h", "3 d", "2 w", "4 mo": the age of a thread at `now`. */
export function ageLabel(createdAt: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(createdAt)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 1) return CHIP_LABELS.now;
  if (minutes < 60) return CHIP_LABELS.minutes(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return CHIP_LABELS.hours(hours);
  const days = Math.floor(hours / 24);
  if (days < 14) return CHIP_LABELS.days(days);
  if (days < 60) return CHIP_LABELS.weeks(Math.floor(days / 7));
  return CHIP_LABELS.months(Math.floor(days / 30));
}

/** A chip's face: the author's, ringed in their hand, pencil grey once resolved. */
function ChipFace({
  thread,
  className,
}: {
  thread: MarkThread;
  className?: string;
}) {
  return (
    <span
      data-slot="comment-chip-avatar"
      className={cn("inline-flex shrink-0", className)}
    >
      <PersonFace
        subjectId={thread.authorId}
        name={thread.authorName}
        ring
        resolved={thread.status === "resolved"}
      />
    </span>
  );
}

const CHIP_FRAME =
  "pointer-events-auto absolute rounded-lg rounded-bl-sm border border-card-border bg-card text-left text-foreground shadow-sm focus-ring motion-safe:transition-[transform,box-shadow,border-color,background-color] motion-safe:duration-150 motion-safe:ease-out hover:shadow-md motion-safe:hover:-translate-y-px";

/** The chip whose marks are focused: lifted, with the panel's selected edge and wash. */
const CHIP_FOCUSED =
  "motion-safe:-translate-y-px border-primary bg-[color-mix(in_oklab,var(--primary)_7%,var(--card))] shadow-md";

export interface ChipProps {
  x: number;
  y: number;
  width: number;
  height: number;
  focused: boolean;
  now: number;
  onOpen(threadId: string): void;
  onFocus(threadId: string | null): void;
}

export function CommentChip({
  thread,
  x,
  y,
  width,
  height,
  focused,
  now,
  onOpen,
  onFocus,
}: ChipProps & { thread: MarkThread }) {
  const resolved = thread.status === "resolved";
  const style: CSSProperties = { left: x, top: y, width, height };
  return (
    <button
      type="button"
      data-thread={thread.id}
      data-comment-chip=""
      data-focused={focused || undefined}
      data-resolved={resolved || undefined}
      aria-label={CHIP_LABELS.chip(thread)}
      className={cn(
        CHIP_FRAME,
        "flex items-start gap-2 overflow-hidden py-1.5 ps-3 pe-2.5",
        focused && CHIP_FOCUSED,
        resolved && "bg-surface-muted shadow-none",
      )}
      style={style}
      onClick={() => onOpen(thread.id)}
      onPointerEnter={() => onFocus(thread.id)}
      onPointerLeave={() => onFocus(null)}
      onFocus={() => onFocus(thread.id)}
      onBlur={() => onFocus(null)}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 start-0 w-1"
        style={{ backgroundColor: threadInk(thread) }}
      />
      <ChipFace thread={thread} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex items-center gap-1.5 text-caption font-semibold">
          <span className="truncate">{thread.authorName}</span>
          <span className="whitespace-nowrap font-normal text-muted-foreground">
            {ageLabel(thread.createdAt, now)}
          </span>
          <span
            data-slot="comment-chip-number"
            className="ms-auto inline-block -rotate-6 font-display italic text-muted-foreground"
          >
            {CHIP_LABELS.number(thread.number)}
          </span>
        </span>
        <span
          className={cn(
            "line-clamp-2 text-caption",
            resolved && "text-muted-foreground line-through",
          )}
        >
          {thread.firstLine}
        </span>
      </span>
    </button>
  );
}

/** Chips closer than 24 px: the first three faces stacked, each ringed in its author's hand,
 * and the count. */
export function CommentCluster({
  threads,
  x,
  y,
  width,
  height,
  focused,
  gone,
  onOpenMany,
  onFocus,
}: Omit<ChipProps, "now" | "onOpen"> & {
  threads: readonly MarkThread[];
  /** DG-541: why the pin stands alone (its target was removed): a dashed, quiet pin. */
  gone?: string;
  onOpenMany(threadIds: readonly string[]): void;
}) {
  const first = threads[0]!;
  return (
    <button
      type="button"
      data-thread={first.id}
      data-threads={threads.map((thread) => thread.id).join(" ")}
      data-comment-chip=""
      data-comment-cluster=""
      data-focused={focused || undefined}
      data-gone={gone ? "" : undefined}
      aria-label={[
        threads.length === 1
          ? CHIP_LABELS.chip(first)
          : CHIP_LABELS.cluster(threads),
        ...(gone ? [gone] : []),
      ].join(". ")}
      className={cn(
        CHIP_FRAME,
        "flex items-center rounded-full ps-1",
        focused && CHIP_FOCUSED,
        // DG-541 craft review: a removed target's pin must read as such in both themes.
        gone && "border-2 border-dashed border-foreground/70 bg-surface-muted",
      )}
      style={{ left: x, top: y, width, height }}
      onClick={() => onOpenMany(threads.map((thread) => thread.id))}
      onPointerEnter={() => onFocus(first.id)}
      onPointerLeave={() => onFocus(null)}
      onFocus={() => onFocus(first.id)}
      onBlur={() => onFocus(null)}
    >
      {/* One face is no stack. A stack gets only the faces it draws: the badge beside them says
          how many threads there are. */}
      {threads.length === 1 ? (
        <ChipFace thread={first} />
      ) : (
        <FaceStack
          people={threads.slice(0, CLUSTER_AVATARS).map((thread) => ({
            id: thread.id,
            subjectId: thread.authorId,
            name: thread.authorName,
            resolved: thread.status === "resolved",
          }))}
          max={CLUSTER_AVATARS}
          ringed
          surface={gone ? "var(--surface-muted)" : "var(--card)"}
        />
      )}
      {/* DG-208: a narrow document margin draws a single chip as its avatar, without a count. */}
      {threads.length > 1 ? (
        <span
          data-slot="comment-cluster-count"
          className="absolute -end-2 -top-2 flex size-[18px] items-center justify-center rounded-full bg-foreground text-caption font-semibold text-background"
        >
          {threads.length}
        </span>
      ) : null}
    </button>
  );
}
