/**
 * DG-589 (S3): the two lines about live changes. The count of rows that wait stands beside the
 * tools, with Show, and only while rows wait; the line under the bar says that changes come every
 * ten seconds because too many people have a table open.
 */
import { Button } from "@elabs-ai/components-ui";
import { changedByOthers, LIVE_LABELS } from "./table-live-labels";

export function LiveChangesNote({
  count,
  onShow,
}: {
  readonly count: number;
  readonly onShow: () => void;
}) {
  if (count === 0) return null;
  return (
    <span
      data-slot="table-live-waiting"
      className="flex items-center gap-2 pe-1"
    >
      <span
        role="status"
        className="whitespace-nowrap text-caption text-muted-foreground"
      >
        {changedByOthers(count)}
      </span>
      <Button type="button" size="sm" variant="secondary" onClick={onShow}>
        {LIVE_LABELS.show}
      </Button>
    </span>
  );
}

export function LivePausedLine() {
  return (
    <p
      data-slot="table-live-paused"
      role="status"
      className="px-4 pt-1 text-caption text-muted-foreground"
    >
      {LIVE_LABELS.paused}
    </p>
  );
}
