/**
 * DG-326: what a design's approval reached, shown in its review right after it is published: how
 * many took the version, stayed or are pinned, and the followers the approver may read.
 */
import { useState } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Text,
} from "@elabs-ai/components-ui";
import type { DesignMigrationReport } from "../managed/guards";
import {
  DESIGN_IMPACT_LABELS as LABELS,
  migrationBody,
  migrationListNote,
} from "./design-impact-model";
import { DesignFollowerRow } from "./design-follower-row";

/** Rows before Show all: the same six as a product's sub-products. */
const FOLLOWERS_SHOWN = 6;

export function DesignPublishedNotice({
  report,
}: {
  report: DesignMigrationReport;
}) {
  const [expanded, setExpanded] = useState(false);
  const followers = expanded
    ? report.followers
    : report.followers.slice(0, FOLLOWERS_SHOWN);
  const listNote = migrationListNote(report);
  return (
    // A status, not an alert: the entry's reload mounts it twice, and focus lands on it after that.
    <Alert
      role="status"
      tabIndex={-1}
      data-slot="design-impact-published"
      data-complete={report.complete}
      className="focus-ring"
    >
      <AlertTitle>{LABELS.migrationTitle(report.version)}</AlertTitle>
      <AlertDescription className="flex min-w-0 flex-col gap-2">
        <span>{migrationBody(report)}</span>
        {report.complete ? null : (
          <Text as="span" variant="meta" tone="muted">
            {LABELS.migrationCapped}
          </Text>
        )}
        {report.followers.length > 0 ? (
          <ul aria-label={LABELS.migrationList} className="flex flex-col gap-2">
            {followers.map((follower) => (
              <DesignFollowerRow
                key={follower.documentId}
                slot="design-impact-published-item"
                kind={follower.kind}
                documentId={follower.documentId}
                title={follower.title}
              >
                {follower.diagnosticTotal > 0 ? (
                  <Badge variant="warning" className="shrink-0">
                    {LABELS.problems(follower.diagnosticTotal)}
                  </Badge>
                ) : null}
                <Badge variant="secondary" className="shrink-0 tabular-nums">
                  {follower.stays
                    ? LABELS.migrationStayed(follower.version)
                    : LABELS.migrationMoved(follower.version)}
                </Badge>
              </DesignFollowerRow>
            ))}
          </ul>
        ) : null}
        {report.followers.length > FOLLOWERS_SHOWN ? (
          <Button
            type="button"
            variant="link"
            data-slot="design-impact-published-all"
            className="h-auto self-start p-0"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded
              ? LABELS.migrationShowFewer
              : LABELS.migrationShowAll(report.followers.length)}
          </Button>
        ) : null}
        {listNote ? (
          <Text
            as="span"
            variant="meta"
            tone="muted"
            data-slot="design-impact-published-note"
          >
            {listNote}
          </Text>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
