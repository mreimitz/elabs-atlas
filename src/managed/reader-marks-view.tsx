/**
 * DG-143 reader marks in the hosted UI. Opening a document page records the visit once for the
 * source it shows (`useReaderVisit`); the answer feeds one small store, read by the page header's
 * "What changed" notice and by the "Updated" marker a changed part's embed carries
 * (`UpdatedMarker`, `usePartUpdated`). A failed visit shows nothing at all. Only a signed-in
 * person visits; without a session nothing is read.
 *
 * The notice is the document page's existing header notice (`source-update.tsx`
 * `SourceUpdateNotice`: the same band, icon and outline Compare button), and Compare opens
 * History's comparison (`client.compare` shown by `CompareResult`) for the part's two revisions.
 * The marker is the inbox's "Unread" badge pattern: the existing status badge, label only, in the
 * calm info tone.
 *
 * GitHub #19: the server counts the changes as seen as soon as it answers the visit (the next
 * visit reports none), but the answer kept for the page load showed them again on every return to
 * the page. A change the reader reviewed (its comparison closed, its part opened) and the whole
 * notice closed with its X (top right, the panels' close button) are now seen in the kept answer
 * too: its row and marker go, and the notice with its last row.
 */
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Info, X } from "lucide-react";
import { invalidateRecent } from "./recent-store";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
  StatePanel,
  StatusBadge,
  Text,
} from "@elabs-ai/components-ui";
import { createStore, type Store } from "../state/create-store";
import { WIDE_DIALOG_CLASS } from "../shell/dialog-sizes";
import { isAbort, managedErrorMessage, type ManagedClient } from "./client";
import type { DocumentVisit, ManagedCompare } from "./guards";
import {
  READER_MARKS_LABELS as L,
  changedPartIds,
  pageVisitKey,
  visitSource,
  whatChangedRows,
  type ChangeAction,
  type PageVisit,
} from "./reader-marks";
import { managedClient } from "./store";

// Loaded when a comparison is shown, not imported: History's module reaches the Markdown preview
// and so the embeds, which import the marker from here; a static import would close that loop.
// It stays in the main chunk (Vite says so at build time); splitting it is not the aim.
const CompareResult = lazy(() =>
  import("./history-panel").then((module) => ({
    default: module.CompareResult,
  })),
);

/** The marker: the existing status badge, label only, in the calm info tone. */
const UPDATED_STATUS = { label: L.updated, tone: "info" } as const;

export interface ReaderMarksState {
  /** The document the answer belongs to; `null` before an answer and after leaving. */
  documentId: string | null;
  visit: DocumentVisit | null;
  /** The parts to mark (none on a first visit). */
  changed: ReadonlySet<string>;
}

const EMPTY: ReaderMarksState = {
  documentId: null,
  visit: null,
  changed: new Set(),
};

export interface ReaderVisits {
  store: Store<ReaderMarksState>;
  /**
   * The page shows `visit`. The first time a document or publication is shown in this page load
   * it is recorded; showing it again (coming back to its page) reuses that answer, so its changes
   * stay listed. `null` (loading, an error, presenting) records nothing and keeps the answer shown.
   */
  show(visit: PageVisit | null): void;
  /** The page went away: stop showing its answer (the answer is kept for coming back). */
  leave(): void;
  /**
   * GitHub #19: the reader saw the change to `partDocumentId` (every change when absent): it
   * leaves the answer shown and the one kept for coming back. The server already counted it as
   * seen when it answered the visit.
   */
  seen(partDocumentId?: string): void;
}

export function createReaderVisits(
  client: () => Pick<ManagedClient, "visitDocument"> = managedClient,
): ReaderVisits {
  const store = createStore<ReaderMarksState>(EMPTY);
  // One visit per source per page load. The server records a visit as soon as it gets one, so
  // a second one would report nothing new and the reader would lose the changes.
  const answers = new Map<string, Promise<DocumentVisit | null>>();
  let current: string | null = null;
  return {
    store,
    show(visit) {
      const key = pageVisitKey(visit);
      if (!visit || key === null || key === current) return;
      current = key;
      store.set(EMPTY);
      const { documentId } = visit;
      let answer = answers.get(key);
      if (!answer) {
        answer = client()
          .visitDocument(
            documentId,
            visitSource(visit),
            ...(visit.viewSource ? [visit.viewSource] : []),
          )
          // A failed visit shows nothing: no marker, no list, no error.
          .catch(() => null);
        answers.set(key, answer);
      }
      void answer.then((shown) => {
        // The server recorded the visit (what Home lists as recently opened): read that list again.
        if (shown) invalidateRecent();
        // A late answer for a page no longer shown is kept, not shown.
        if (!shown || current !== key) return;
        store.set({
          documentId,
          visit: shown,
          changed: changedPartIds(shown),
        });
      });
    },
    leave() {
      current = null;
      store.set(EMPTY);
    },
    seen(partDocumentId) {
      const { documentId, visit } = store.get();
      if (current === null || !visit) return;
      const left: DocumentVisit = {
        ...visit,
        changes:
          partDocumentId === undefined
            ? []
            : visit.changes.filter(
                (change) => change.documentId !== partDocumentId,
              ),
      };
      answers.set(current, Promise.resolve(left));
      store.set({ documentId, visit: left, changed: changedPartIds(left) });
    },
  };
}

/** One controller per page load: the page header, the embeds and the page share its answer. */
let shared: ReaderVisits | null = null;

function sharedReaderVisits(): ReaderVisits {
  return (shared ??= createReaderVisits());
}

/** Tests only: start over, optionally with a stand-in client; returns the new controller. */
export function resetSharedReaderVisits(
  client?: () => Pick<ManagedClient, "visitDocument">,
): ReaderVisits | null {
  shared?.leave();
  shared = client ? createReaderVisits(client) : null;
  return shared;
}

function useReaderMarks(): ReaderMarksState {
  const { store } = sharedReaderVisits();
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/**
 * The document page records its visit: once for each source it shows in a page load (see
 * `pageVisitKey`), never on a render or a save; coming back to the page shows the same answer.
 */
export function useReaderVisit(visit: PageVisit | null): void {
  const visits = sharedReaderVisits();
  const key = pageVisitKey(visit);
  const latest = useRef(visit);
  latest.current = visit;
  useEffect(() => {
    visits.show(latest.current);
  }, [visits, key]);
  useEffect(() => () => visits.leave(), [visits]);
}

/** Whether the part's embed carries the "Updated" marker. */
export function usePartUpdated(
  partDocumentId: string | null | undefined,
): boolean {
  const { changed } = useReaderMarks();
  return partDocumentId ? changed.has(partDocumentId) : false;
}

/** The "Updated" marker for a part's embed; nothing when the part did not change. */
export function UpdatedMarker({
  documentId,
}: {
  documentId: string | null | undefined;
}) {
  return usePartUpdated(documentId) ? (
    <StatusBadge status={UPDATED_STATUS} size="sm" />
  ) : null;
}

type Comparing = Extract<ChangeAction, { kind: "compare" }> & { line: string };

/** The page header's "What changed" notice for `documentId`, from the shared answer. */
export function WhatChangedNotice({ documentId }: { documentId: string }) {
  const marks = useReaderMarks();
  return marks.documentId === documentId ? (
    <WhatChanged
      visit={marks.visit}
      onSeen={(partDocumentId) => sharedReaderVisits().seen(partDocumentId)}
    />
  ) : null;
}

/**
 * The changes with their actions; nothing on a first visit or when nothing changed. `onSeen`
 * (GitHub #19): a change was reviewed (its comparison closed, its part opened), or every change
 * when the X closes the notice.
 */
export function WhatChanged({
  visit,
  onSeen,
}: {
  visit: DocumentVisit | null;
  onSeen?: (partDocumentId?: string) => void;
}) {
  const headingId = useId();
  const [comparing, setComparing] = useState<Comparing | null>(null);
  const rows = whatChangedRows(visit);
  if (rows.length === 0) return null;
  return (
    <div
      role="status"
      data-slot="managed-what-changed"
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted px-3 py-2"
    >
      <Info aria-hidden="true" className="size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text id={headingId} className="font-medium">
          {L.heading}
        </Text>
        <Text variant="meta" tone="muted">
          {L.since}
        </Text>
        <ul aria-labelledby={headingId} className="flex flex-col gap-2 pt-1">
          {rows.map(({ key, documentId, line, action }) => (
            <li
              key={key}
              data-slot="managed-what-changed-entry"
              className="flex flex-wrap items-center gap-3"
            >
              <Text className="min-w-0 flex-1 break-words">{line}</Text>
              {action.kind === "compare" ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-haspopup="dialog"
                  aria-label={L.compareOf(line)}
                  onClick={() => setComparing({ ...action, line })}
                >
                  {L.compare}
                </Button>
              ) : (
                <Button asChild size="sm" variant="outline">
                  <a
                    href={action.href}
                    aria-label={L.openOf(line)}
                    onClick={() => onSeen?.(documentId)}
                  >
                    {L.open}
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
      {/* The icon button sits in its own tooltip wrapper: this box holds it in the top corner. */}
      <div className="self-start">
        <IconButton
          label={L.close}
          icon={<X />}
          variant="ghost"
          size="icon-sm"
          data-slot="managed-what-changed-close"
          onClick={() => onSeen?.()}
        />
      </div>
      <PartCompareDialog
        comparing={comparing}
        onClose={() => {
          if (comparing) onSeen?.(comparing.documentId);
          setComparing(null);
        }}
      />
    </div>
  );
}

/** History's comparison of a changed part's two revisions. */
function PartCompareDialog({
  comparing,
  onClose,
}: {
  comparing: Comparing | null;
  onClose: () => void;
}) {
  const [result, setResult] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; compare: ManagedCompare }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const documentId = comparing?.documentId;
  const from = comparing?.fromRevisionId;
  const to = comparing?.toRevisionId;
  useEffect(() => {
    if (!documentId || !from || !to) return;
    const controller = new AbortController();
    setResult({ kind: "loading" });
    managedClient()
      .compare(documentId, from, to, controller.signal)
      .then(
        (compare) => {
          if (!controller.signal.aborted) setResult({ kind: "ready", compare });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setResult({ kind: "error", message: managedErrorMessage(error) });
        },
      );
    return () => controller.abort();
  }, [documentId, from, to, attempt]);
  const loading = <StatePanel kind="loading" title={L.compareLoading} />;
  return (
    <Dialog
      open={comparing !== null}
      onOpenChange={(open) => (open ? null : onClose())}
    >
      <DialogContent
        data-slot="managed-what-changed-compare"
        className={WIDE_DIALOG_CLASS}
      >
        <DialogHeader>
          <DialogTitle>{L.compareTitle}</DialogTitle>
          <DialogDescription>{comparing?.line ?? ""}</DialogDescription>
        </DialogHeader>
        <DialogBody className="min-h-0 flex-1 overflow-y-auto">
          {result.kind === "loading" ? (
            loading
          ) : result.kind === "error" ? (
            <StatePanel
              kind="error"
              title={L.compareFailed}
              description={result.message}
              actions={
                <Button onClick={() => setAttempt((n) => n + 1)}>
                  {L.retry}
                </Button>
              }
            />
          ) : (
            <Suspense fallback={loading}>
              <CompareResult
                compare={result.compare}
                kind={comparing?.documentKind}
              />
            </Suspense>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
