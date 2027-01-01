/** DG-588: what a request to publish a table or a workbook does with its rows, for the person who decides. */
import { useEffect, useState } from "react";
import { Text } from "@elabs-ai/components-ui";
import { isAbort } from "../client";
import { PUBLISH_TABLE_LABELS } from "./labels";
import { fetchProposalTable, type ProposalTable } from "./table-client";
import { fixedDay } from "./table-public-marks";

const L = PUBLISH_TABLE_LABELS.request;

export function ReviewTableRows({
  proposalId,
}: {
  readonly proposalId: string;
}) {
  const [table, setTable] = useState<ProposalTable | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setTable(null);
    setFailed(false);
    fetchProposalTable(proposalId, { signal: controller.signal }).then(
      (read) => {
        if (!controller.signal.aborted) setTable(read);
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error)) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [proposalId]);
  if (failed)
    return (
      <Text variant="meta" role="alert" className="mb-3">
        {L.failed}
      </Text>
    );
  if (!table) return null;
  return (
    <section
      data-slot="review-table-rows"
      aria-label={L.title}
      className="mb-4 text-sm"
    >
      <p className="font-medium">
        {table.rows === "move"
          ? L.move(table.rowCount, table.tables)
          : L.copy(table.rowCount, table.tables)}
      </p>
      {table.rowsChanged > 0 ? (
        <p data-slot="review-table-changed">{L.changed(table.rowsChanged)}</p>
      ) : null}
      {table.sources.length > 0 ? (
        <ul className="mt-1 list-disc pl-5 text-muted-foreground">
          {table.sources.map(
            ({ documentId, title, answer, rowCount, asOf, columns, notes }) => {
              const name = title ?? PUBLISH_TABLE_LABELS.anotherTable;
              return (
                <li key={documentId}>
                  {answer === "show"
                    ? L.show(name, rowCount, columns, fixedDay(asOf))
                    : answer === "publish"
                      ? L.publish(name)
                      : L["leave-out"](name, columns)}
                  {notes.length > 0 ? (
                    <ul
                      data-slot="review-table-notes"
                      className="list-disc pl-5"
                    >
                      {notes.map(({ message }) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            },
          )}
        </ul>
      ) : null}
    </section>
  );
}
