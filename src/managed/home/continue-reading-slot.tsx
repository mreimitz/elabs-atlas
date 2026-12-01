/**
 * DG-492: Continue reading, the reader's list of what they opened last. It reads the page's own
 * recent answer (`home.slots.continue`, DG-487), so it asks for nothing: each row is the kind,
 * the title, the owner and, at the end, "Updated since you read it" when `changedSinceVisit` or
 * the relative date of the last read. One row height; text that does not fit ends in an
 * ellipsis. "All recent" opens the same Explorer view Continue's link does.
 */
import { Card } from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import { kindListIcon } from "../asset-kinds";
import { useTimedLoader } from "../timed-loader";
import type { HomeSlotProps } from "./home-context";
import { openAllRecent } from "./continue-slot";
import {
  READER_LABELS,
  continueReadingRow,
  continueReadingRows,
  type ContinueReadingRow,
} from "./reader-model";
import { slotFailureText, slotView } from "./slot-loader";
import { RowsSkeleton, SlotFailure, SlotHeading, SlotLink } from "./slot-parts";

export function ContinueReadingSlot({ home }: HomeSlotProps) {
  const view = slotView(useTimedLoader(home.slots.continue));
  if (view.phase === "ready" && view.value.items.length === 0) return null;
  return (
    <section
      aria-label={READER_LABELS.continueTitle}
      data-slot="home-continue-reading"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={READER_LABELS.continueTitle}
        description={READER_LABELS.continueDescription}
        link={
          <SlotLink
            label={READER_LABELS.allRecent}
            slot="home-all-recent"
            onClick={openAllRecent}
          />
        }
      />
      {view.phase === "skeleton" ? (
        <Card className="min-w-0 gap-0 overflow-hidden p-0">
          <RowsSkeleton count={3} />
        </Card>
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("continue")}
          onRetry={() => void home.slots.continue.retry()}
        />
      ) : (
        <Card className="min-w-0 gap-0 overflow-hidden p-0">
          <ul>
            {continueReadingRows(view.value.items).map((item) => (
              <li
                key={item.documentId}
                className="border-t border-rule first:border-t-0"
              >
                <ReadingRow row={continueReadingRow(item, home.now)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function ReadingRow({ row }: { row: ContinueReadingRow }) {
  const Icon = kindListIcon(row.kind);
  return (
    <a
      href={toHash({ kind: "managed", view: "document", id: row.documentId })}
      data-resource-id={row.documentId}
      data-slot="home-continue-reading-row"
      className="focus-ring flex h-11 min-w-0 items-center gap-3 px-4 text-body hover:bg-surface-muted"
    >
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {row.title}
      </span>
      <span className="hidden min-w-0 flex-1 truncate text-meta text-muted-foreground @2xl:block">
        {row.owner}
      </span>
      <span
        data-slot="home-continue-reading-state"
        className={
          row.changed
            ? "shrink-0 text-meta text-primary-text"
            : "shrink-0 text-meta text-muted-foreground"
        }
      >
        {row.state}
      </span>
    </a>
  );
}
