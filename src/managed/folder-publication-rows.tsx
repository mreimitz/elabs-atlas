/**
 * DG-181: folder publications in the Reviews list, as a variant of its proposal rows. "My
 * proposals" lists the caller's own (`role=requester`, published and decided ones included);
 * "To review" the submitted requests the caller decides (`role=reviewer`). The server lists at
 * most 50 of each, newest first, with no continuation.
 */
import { useEffect, useState } from "react";
import { Badge, cn } from "@elabs-ai/components-ui";
import { toHash } from "../routes/use-hash";
import { isAbort, managedErrorMessage } from "./client";
import {
  FOLDER_REVIEW_LABELS,
  folderSubmittedText,
  type FolderPublicationStatus,
  type FolderPublicationSummary,
} from "./folder-publications";
import { formatWhen } from "./session";
import { managedClient } from "./store";

const STATUS_VARIANT: Record<
  FolderPublicationStatus,
  "info" | "success" | "destructive" | "secondary" | "warning"
> = {
  submitted: "info",
  // DG-341: still going (info, as waiting), and stopped part way: some of it is in Public.
  publishing: "info",
  approved: "success",
  rejected: "destructive",
  withdrawn: "secondary",
  stopped: "warning",
};

export function FolderPublicationStatusBadge({
  status,
}: {
  status: FolderPublicationStatus;
}) {
  return (
    <Badge variant={STATUS_VARIANT[status]} data-folder-status={status}>
      {FOLDER_REVIEW_LABELS.status[status]}
    </Badge>
  );
}

export interface FolderPublicationList {
  status: "idle" | "loading" | "ready" | "error";
  items: FolderPublicationSummary[];
  error: string | null;
  retry: () => void;
}

/** The caller's folder publications for one tab; read once `enabled`, again on `retry`. */
export function useFolderPublications(
  role: "requester" | "reviewer",
  enabled: boolean,
): FolderPublicationList {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<FolderPublicationList, "retry">>({
    status: "idle",
    items: [],
    error: null,
  });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState((current) => ({ ...current, status: "loading", error: null }));
    managedClient()
      .listFolderPublications(role, controller.signal)
      .then(
        (items) => {
          if (!controller.signal.aborted)
            setState({ status: "ready", items, error: null });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setState((current) => ({
            ...current,
            status: "error",
            error: managedErrorMessage(error),
          }));
        },
      );
    return () => controller.abort();
  }, [role, enabled, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** One folder publication in the Reviews list: the proposal row's look, a folder's words. */
export function FolderPublicationRow({
  entry,
  subjectId,
  current = false,
}: {
  entry: FolderPublicationSummary;
  subjectId: string | null;
  /** DG-215: the row shown in the Reviews modal's entry column. */
  current?: boolean;
}) {
  return (
    <a
      href={toHash({ kind: "managed", view: "folder-review", id: entry.id })}
      data-managed-folder-publication={entry.id}
      aria-current={current ? "true" : undefined}
      className={cn(
        "flex flex-col gap-1 rounded-md border border-border p-3 hover:bg-accent focus-ring",
        current && "border-primary bg-accent",
      )}
    >
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate font-medium">{entry.name}</span>
        <FolderPublicationStatusBadge status={entry.status} />
      </span>
      <span className="text-meta text-muted-foreground">
        {folderSubmittedText(entry, subjectId, formatWhen(entry.createdAt))}
      </span>
      <span className="text-meta break-words">
        {FOLDER_REVIEW_LABELS.documents(entry.itemCount)}
      </span>
      {entry.summary ? (
        <span className="text-meta break-words">{entry.summary}</span>
      ) : null}
    </a>
  );
}
