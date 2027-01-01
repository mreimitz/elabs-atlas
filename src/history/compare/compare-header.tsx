/**
 * DG-214: the compare review's header: both versions as pills with a swap between them, and
 * "Restore left" / "Restore right" as new drafts.
 */
import { ArrowLeftRight, RotateCcw } from "lucide-react";
import { Button, IconButton } from "@elabs-ai/components-ui";
import type { ManagedRevision } from "../../managed/guards";
import { PersonButton } from "../../managed/person-card";
import { formatWhen } from "../../managed/session";
import { TIMELINE_LABELS } from "../timeline-entry";

export const HEADER_LABELS = {
  swap: "Swap the two versions",
  left: "Left",
  right: "Right",
  current: "Current draft",
  restoreLeft: "Restore left as new draft…",
  restoreRight: "Restore right as new draft…",
  restoreDisabled: "This is the current draft; there is nothing to restore.",
  pill: (side: string, when: string) => `${side} version: ${when}`,
  between: "Versions being compared",
} as const;

function Pill({
  side,
  revision,
  current,
}: {
  side: string;
  revision: ManagedRevision;
  current: boolean;
}) {
  return (
    <div
      data-slot="compare-version"
      data-side={side.toLowerCase()}
      className="flex min-w-0 flex-1 flex-col rounded-md border border-border px-3 py-2"
    >
      <span className="text-meta text-muted-foreground">
        {side}
        {current ? ` · ${HEADER_LABELS.current}` : ""}
      </span>
      <span className="font-medium">{formatWhen(revision.createdAt)}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
        {revision.author?.displayName ? (
          // The button is 24 px around a 16 px face; the row keeps the face's size.
          <span className="-m-1 inline-flex shrink-0">
            <PersonButton
              person={{
                subjectId: revision.author.id,
                name: revision.author.displayName,
              }}
              size="2xs"
              place="history"
              line={TIMELINE_LABELS.versionFrom(formatWhen(revision.createdAt))}
            />
          </span>
        ) : null}
        <span className="truncate">
          {revision.author?.displayName
            ? `${revision.author.displayName} · `
            : ""}
          {revision.summary}
        </span>
      </span>
    </div>
  );
}

export function CompareHeader({
  before,
  after,
  headRevisionId,
  canRestore,
  busy,
  onSwap,
  onRestore,
}: {
  before: ManagedRevision;
  after: ManagedRevision;
  headRevisionId: string;
  canRestore: boolean;
  busy: boolean;
  onSwap: () => void;
  onRestore: (side: "left" | "right") => void;
}) {
  return (
    <div
      data-slot="compare-header"
      role="group"
      aria-label={HEADER_LABELS.between}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
        <Pill
          side={HEADER_LABELS.left}
          revision={before}
          current={before.id === headRevisionId}
        />
        <IconButton
          label={HEADER_LABELS.swap}
          icon={<ArrowLeftRight aria-hidden="true" />}
          variant="outline"
          data-slot="compare-swap"
          disabled={busy}
          onClick={onSwap}
          className="self-center"
        />
        <Pill
          side={HEADER_LABELS.right}
          revision={after}
          current={after.id === headRevisionId}
        />
      </div>
      {canRestore ? (
        <div className="flex flex-wrap gap-2">
          {(["left", "right"] as const).map((side) => {
            const revision = side === "left" ? before : after;
            const isHead = revision.id === headRevisionId;
            return (
              <Button
                key={side}
                variant="outline"
                size="sm"
                data-slot={`compare-restore-${side}`}
                disabled={busy || isHead}
                title={isHead ? HEADER_LABELS.restoreDisabled : undefined}
                onClick={() => onRestore(side)}
              >
                <RotateCcw aria-hidden="true" />
                {side === "left"
                  ? HEADER_LABELS.restoreLeft
                  : HEADER_LABELS.restoreRight}
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
