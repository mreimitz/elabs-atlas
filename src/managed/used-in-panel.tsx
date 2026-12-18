/**
 * DG-143 "Used in": the diagrams, components and documents that use this document, page by
 * page, newest rules of the server (title, then id). Read-only; the server hides what the person
 * may not read. DG-190: shown in the Details panel's Used in tab (`details-panel.tsx`), no
 * longer in a sheet of its own; a page that has not answered after 8 seconds shows "Could not
 * load" with Retry.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, StatePanel, Text } from "@elabs-ai/components-ui";
import type { UsedInEntry } from "./guards";
import { createPager, usePager } from "./pager";
import { managedClient } from "./store";
import { LOADER_TIMEOUT_MS } from "./timed-loader";
import { LoadFailure, LoadFailureLine } from "./load-failure";
import { USED_IN_LABELS, usedInRow, type UsedInRow } from "./used-in";

const USED_IN_PAGE_LIMIT = 50;

export function UsedInList({
  rows,
  label,
}: {
  rows: readonly UsedInRow[];
  label: string;
}) {
  return (
    <ol aria-label={label} className="flex flex-col gap-2">
      {rows.map((row) => (
        <li
          key={row.id}
          data-slot="managed-used-in"
          className="flex flex-col gap-1 rounded-md border border-border p-3"
        >
          <a
            href={row.href}
            className="rounded-sm font-medium underline underline-offset-2 focus-ring [overflow-wrap:anywhere]"
          >
            {row.title}
          </a>
          <Text variant="meta" tone="muted">
            {row.kind}
            {row.versions ? ` · ${row.versions}` : ""}
          </Text>
        </li>
      ))}
    </ol>
  );
}

export function UsedInBody<T extends UsedInEntry = UsedInEntry>({
  items,
  toRow = usedInRow,
  cursor,
  status,
  error,
  emptyContinuation = false,
  hidden = 0,
  onRetry,
  onMore,
}: {
  items: readonly T[];
  /** How an item reads as a row (the product page's View all words how each one uses it). */
  toRow?: (item: T) => UsedInRow;
  cursor: string | null | undefined;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  /** The last page was empty but continues: the server's scan budget stopped it. */
  emptyContinuation?: boolean;
  /** Uses found so far that the person may not open: only their number is known. */
  hidden?: number;
  onRetry: () => void;
  onMore: () => void;
}) {
  return (
    <div>
      {status === "error" && items.length === 0 ? (
        <LoadFailure message={error} onRetry={onRetry} />
      ) : items.length === 0 && status !== "ready" ? (
        <StatePanel kind="loading" title={USED_IN_LABELS.loading} />
      ) : items.length === 0 && !cursor && hidden === 0 ? (
        <Text tone="muted">{USED_IN_LABELS.empty}</Text>
      ) : items.length === 0 ? null : (
        <UsedInList rows={items.map(toRow)} label={USED_IN_LABELS.menu} />
      )}
      {hidden > 0 && status !== "error" ? (
        <Text
          variant="meta"
          tone="muted"
          data-slot="managed-used-in-hidden"
          className={items.length > 0 ? "mt-2" : undefined}
        >
          {USED_IN_LABELS.hidden(hidden, items.length)}
        </Text>
      ) : null}
      {items.length > 0 && status === "error" ? (
        <LoadFailureLine message={error} onRetry={onRetry} />
      ) : null}
      {emptyContinuation && status === "ready" ? (
        <Text variant="meta" tone="muted" role="status">
          {USED_IN_LABELS.budgetStop}
        </Text>
      ) : null}
      {cursor && status !== "error" ? (
        <Button
          variant="outline"
          className="mt-3 w-full"
          disabled={status === "loading"}
          onClick={() => onMore()}
        >
          {status === "loading"
            ? USED_IN_LABELS.loadingMore
            : USED_IN_LABELS.more}
        </Button>
      ) : null}
    </div>
  );
}

/** The Details panel's Used in tab: loads while `open`. */
export function UsedInSection({
  open,
  documentId,
}: {
  /** The tab is shown: (re)load from the first page. */
  open: boolean;
  documentId: string;
}) {
  const [hidden, setHidden] = useState(0);
  const pager = useMemo(
    () =>
      createPager<UsedInEntry>(
        async (cursor, signal) => {
          const page = await managedClient().usedIn(documentId, {
            cursor,
            limit: USED_IN_PAGE_LIMIT,
            signal,
          });
          if (!signal.aborted)
            setHidden(
              (before) =>
                (cursor === null ? 0 : before) + (page.unreadableCount ?? 0),
            );
          return page;
        },
        { timeoutMs: LOADER_TIMEOUT_MS },
      ),
    [documentId],
  );
  const { items, cursor, status, error, emptyContinuation } =
    usePager<UsedInEntry>(pager);
  useEffect(() => {
    if (!open) return;
    void pager.load();
    return () => pager.abort();
  }, [open, pager]);

  return (
    <div data-slot="managed-used-in-panel" className="flex flex-col gap-3">
      <Text variant="meta" tone="muted">
        {USED_IN_LABELS.description}
      </Text>
      <UsedInBody
        items={items}
        cursor={cursor}
        status={status}
        error={error}
        emptyContinuation={emptyContinuation}
        hidden={hidden}
        onRetry={() => void pager.retry()}
        onMore={() => void pager.load(true)}
      />
    </div>
  );
}
