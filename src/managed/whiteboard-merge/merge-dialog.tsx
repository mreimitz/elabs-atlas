/**
 * DG-543: "Merge into another whiteboard…" (item.md, "Interaction specification"). Step 1 is the
 * shared picker, limited to whiteboards; step 2 the preview, read from the server; step 3 the
 * four stage rows while the merge runs. The dialog can be closed while it runs: the request
 * goes on, and the banner on both boards shows the merge until it is done.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Circle,
  CircleCheck,
  CircleX,
  LoaderCircle,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { Dialog, Text, cn, textVariants, toast } from "@elabs-ai/components-ui";
import { DIALOG_SHELL_LABELS, DialogShell } from "../../shell/dialog-shell";
import { navigate } from "../../routes/use-hash";
import { forgetExternalDocument } from "../../state/external-documents";
import { managedPath } from "../../state/managed-path";
import {
  explainedConflict,
  isAbort,
  isManagedApiError,
  managedErrorMessage,
} from "../client";
import { ReferencePickerDialog } from "../reference-picker/reference-picker-dialog";
import { forgetRecent } from "../recent-store";
import { rememberedDocuments } from "../remembered-documents";
import { managedClient, managedNavActions } from "../store";
import type {
  MergeBlocker,
  MergeBoard,
  MergeDocument,
  MergePreview,
  MergeStage,
  WhiteboardMerge,
} from "./merge-guards";
import { mergeKindLabel } from "./merge-labels";
import {
  MERGE_LABELS,
  ROW_STATE_LABELS,
  blockerReason,
  blockerTitle,
  boardItemCount,
  changedRow,
  doneToast,
  primaryLabel,
  stageRows,
  summaryLine,
  type RowState,
  type StageRow,
} from "./merge-model";

/** The board the merge starts from. */
export interface MergeSource {
  id: string;
  title: string;
  /** Its folder, refreshed in the side bar once it moved to the trash; unknown on the target. */
  folderId?: string;
  /** Its saved text: what the summary counts. */
  text?: string;
}

type Activity = "idle" | "running" | "failed";

type Phase =
  | { kind: "pick" }
  | {
      kind: "preview";
      target: MergeBoard;
      state:
        | { kind: "loading" }
        | { kind: "ready"; preview: MergePreview }
        | { kind: "refused"; message: string };
    }
  | {
      kind: "progress";
      target: MergeBoard | null;
      merge: WhiteboardMerge | null;
      activity: Activity;
      error: string | null;
    };

/** A finished merge: say so, forget the original, and open the board it moved into. */
export function finishMerge(merge: WhiteboardMerge, source: MergeSource): void {
  toast.success(doneToast(source.title));
  managedNavActions.forgetDocument(merge.sourceDocumentId);
  forgetRecent(merge.sourceDocumentId);
  if (source.folderId) managedNavActions.refreshFolder(source.folderId);
  navigate({ kind: "doc", path: managedPath(merge.targetDocumentId) });
  // The original's tab leaves, and with it the page's kept copy: an old link to it is read
  // again and follows the merge instead of showing the original as it was.
  forgetExternalDocument(managedPath(merge.sourceDocumentId));
  rememberedDocuments.forget(merge.sourceDocumentId);
}

const ROW_ICONS: Record<RowState, LucideIcon> = {
  waiting: Circle,
  running: LoaderCircle,
  done: CircleCheck,
  attention: TriangleAlert,
  failed: CircleX,
};
const ROW_ICON_CLASS: Record<RowState, string> = {
  waiting: "text-muted-foreground",
  running: "text-muted-foreground motion-safe:animate-spin",
  done: "text-success-text",
  attention: "text-warning-text",
  failed: "text-destructive-text",
};

export function MergeDialog({
  source,
  merge: initialMerge = null,
  onClose,
  onCloseAutoFocus,
  onMergeChange,
}: {
  source: MergeSource;
  /** Open on a merge already under way (the banner's View status): its rows, no picker. */
  merge?: WhiteboardMerge | null;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  /** The record changed (the banner redraws from it). */
  onMergeChange?: (merge: WhiteboardMerge) => void;
}) {
  // The picker closes itself after handing over its choice: that close goes to the preview, not
  // out of the merge.
  const handedOver = useRef(false);
  const [phase, setPhase] = useState<Phase>(() =>
    initialMerge
      ? {
          kind: "progress",
          target: null,
          merge: initialMerge,
          activity: "idle",
          error: null,
        }
      : { kind: "pick" },
  );
  const items = useMemo(
    () => (source.text === undefined ? 0 : boardItemCount(source.text)),
    [source.text],
  );

  // Step 2: read what the merge would change, again for every target chosen.
  const previewTarget = phase.kind === "preview" ? phase.target : null;
  useEffect(() => {
    if (!previewTarget) return;
    const controller = new AbortController();
    managedClient()
      .previewWhiteboardMerge(source.id, previewTarget.id, controller.signal)
      .then(
        (preview) => {
          if (controller.signal.aborted) return;
          setPhase({
            kind: "preview",
            target: { id: preview.target.id, title: preview.target.title },
            state: preview.placeable
              ? { kind: "ready", preview }
              : {
                  kind: "refused",
                  message: preview.refusal ?? MERGE_LABELS.notEditable,
                },
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          const message =
            isManagedApiError(error) && error.status === 404
              ? MERGE_LABELS.notEditable
              : (explainedConflict(error) ?? managedErrorMessage(error));
          setPhase({
            kind: "preview",
            target: previewTarget,
            state: { kind: "refused", message },
          });
        },
      );
    return () => controller.abort();
  }, [previewTarget, source.id]);

  const run = (target: MergeBoard | null, merge: WhiteboardMerge | null) => {
    setPhase({
      kind: "progress",
      target,
      merge,
      activity: "running",
      error: null,
    });
    const request = merge
      ? managedClient().resumeWhiteboardMerge(merge.id)
      : target
        ? managedClient().startWhiteboardMerge(source.id, target.id)
        : null;
    if (!request) return;
    request.then(
      (next) => {
        onMergeChange?.(next);
        if (next.status === "done") {
          finishMerge(next, source);
          onClose();
          return;
        }
        setPhase({
          kind: "progress",
          target,
          merge: next,
          activity: "idle",
          error: null,
        });
      },
      (error: unknown) => {
        setPhase({
          kind: "progress",
          target,
          merge,
          activity: "failed",
          error: explainedConflict(error) ?? managedErrorMessage(error),
        });
      },
    );
  };

  if (phase.kind === "pick")
    return (
      <ReferencePickerDialog
        open
        selfId={source.id}
        onClose={() => {
          if (handedOver.current) handedOver.current = false;
          else onClose();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        choose={{
          kinds: ["whiteboard"],
          // A board found by search is chosen first; "Next" confirms it.
          review: true,
          title: MERGE_LABELS.pickerTitle,
          labels: {
            description: MERGE_LABELS.pickerDescription,
            choose: MERGE_LABELS.pickerChoose,
          },
          onChoose: (pick) => {
            if (pick.source !== "ws") return;
            handedOver.current = true;
            setPhase({
              kind: "preview",
              target: { id: pick.documentId, title: pick.title },
              state: { kind: "loading" },
            });
          },
        }}
      />
    );

  const shell =
    phase.kind === "preview" ? (
      <PreviewShell
        phase={phase}
        items={items}
        onCloseAutoFocus={onCloseAutoFocus}
        onChooseAnother={() => setPhase({ kind: "pick" })}
        onMerge={() => run(phase.target, null)}
      />
    ) : (
      <ProgressShell
        phase={phase}
        onCloseAutoFocus={onCloseAutoFocus}
        onTryAgain={() => run(phase.target, phase.merge)}
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // Closing never stops the merge: the request goes on, and the banner shows it.
        if (!open) onClose();
      }}
    >
      {shell}
    </Dialog>
  );
}

function PreviewShell({
  phase,
  items,
  onChooseAnother,
  onMerge,
  onCloseAutoFocus,
}: {
  phase: Extract<Phase, { kind: "preview" }>;
  items: number;
  onCloseAutoFocus?: (event: Event) => void;
  onChooseAnother: () => void;
  onMerge: () => void;
}) {
  const { state, target } = phase;
  const preview = state.kind === "ready" ? state.preview : null;
  return (
    <DialogShell
      size="md"
      data-slot="whiteboard-merge-preview"
      data-state={state.kind}
      onCloseAutoFocus={onCloseAutoFocus}
      title={MERGE_LABELS.title}
      description={
        state.kind === "loading"
          ? MERGE_LABELS.loading
          : state.kind === "ready"
            ? summaryLine(items, target.title)
            : state.message
      }
      bodyClassName="flex flex-col gap-4"
      secondary={{ label: DIALOG_SHELL_LABELS.cancel }}
      primary={
        state.kind === "refused"
          ? { label: MERGE_LABELS.chooseAnother, onClick: onChooseAnother }
          : {
              label: primaryLabel(preview?.blockers ?? []),
              disabled: !preview,
              busy: state.kind === "loading",
              slot: "whiteboard-merge-start",
              onClick: onMerge,
            }
      }
    >
      {preview ? (
        <>
          <DocumentList
            slot="whiteboard-merge-updates"
            title={MERGE_LABELS.willUpdate}
            rows={preview.updates}
            empty={MERGE_LABELS.willUpdateNone}
          />
          {preview.stays.length > 0 ? (
            <DocumentList
              slot="whiteboard-merge-stays"
              title={MERGE_LABELS.stays}
              rows={preview.stays}
              note={MERGE_LABELS.staysNote}
            />
          ) : null}
          {preview.blockers.length > 0 ? (
            <BlockerList
              blockers={preview.blockers}
              note={MERGE_LABELS.waitNote}
            />
          ) : null}
        </>
      ) : null}
    </DialogShell>
  );
}

function ListSection({
  slot,
  title,
  showTitle = true,
  note,
  children,
}: {
  slot: string;
  title: string;
  /** Off where the same words already show the state (the progress rows' "Needs attention"). */
  showTitle?: boolean;
  note?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      data-slot={slot}
      aria-labelledby={showTitle ? id : undefined}
      aria-label={showTitle ? undefined : title}
      className="flex flex-col gap-1"
    >
      {showTitle ? (
        <h3
          id={id}
          className={cn(
            textVariants({ variant: "meta", tone: "muted" }),
            "font-medium",
          )}
        >
          {title}
        </h3>
      ) : null}
      {children}
      {note ? (
        <Text variant="meta" tone="muted">
          {note}
        </Text>
      ) : null}
    </section>
  );
}

function DocumentList({
  slot,
  title,
  rows,
  empty,
  note,
}: {
  slot: string;
  title: string;
  rows: readonly MergeDocument[];
  empty?: string;
  note?: string;
}) {
  return (
    <ListSection slot={slot} title={title} note={note}>
      {rows.length === 0 ? (
        <Text tone="muted">{empty}</Text>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((row) => (
            <li
              key={row.documentId}
              data-document-id={row.documentId}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="min-w-0 truncate">{row.title}</span>
              <Text as="span" variant="meta" tone="muted">
                {mergeKindLabel(row.kind)}
              </Text>
            </li>
          ))}
        </ul>
      )}
    </ListSection>
  );
}

function BlockerList({
  blockers,
  showTitle = true,
  note,
}: {
  blockers: readonly MergeBlocker[];
  showTitle?: boolean;
  note?: string;
}) {
  const Icon = ROW_ICONS.attention;
  return (
    <ListSection
      slot="whiteboard-merge-blockers"
      title={MERGE_LABELS.attention}
      showTitle={showTitle}
      note={note}
    >
      <ul className="flex flex-col gap-1">
        {blockers.map((blocker, index) => {
          const title = blockerTitle(blocker);
          return (
            <li
              key={`${blocker.type}:${blocker.documentId ?? index}`}
              data-blocker={blocker.type}
              className="flex items-center gap-2"
            >
              <Icon
                aria-hidden="true"
                className={`size-4 shrink-0 ${ROW_ICON_CLASS.attention}`}
              />
              {title ? (
                <span className="min-w-0 flex-1 truncate">{title}</span>
              ) : null}
              <Text
                as="span"
                variant={title ? "meta" : "body"}
                tone={title ? "muted" : "default"}
              >
                {blockerReason(blocker)}
              </Text>
            </li>
          );
        })}
      </ul>
    </ListSection>
  );
}

function ProgressShell({
  phase,
  onTryAgain,
  onCloseAutoFocus,
}: {
  phase: Extract<Phase, { kind: "progress" }>;
  onTryAgain: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { merge, activity, error } = phase;
  const rows = stageRows(merge, activity);
  const failed = activity === "failed";
  const blockers = merge?.status === "waiting" ? merge.blockers : [];
  const list = (
    <>
      <StageList rows={rows} />
      {failed ? (
        <div role="alert" className="flex flex-col gap-1">
          <Text>{MERGE_LABELS.stepFailed}</Text>
          {error ? (
            <Text variant="meta" tone="muted">
              {error}
            </Text>
          ) : null}
        </div>
      ) : null}
      {blockers.length > 0 ? (
        <BlockerList
          blockers={blockers}
          showTitle={false}
          note={MERGE_LABELS.waitNote}
        />
      ) : null}
    </>
  );
  const common = {
    size: "md" as const,
    "data-slot": "whiteboard-merge-progress",
    "data-state": merge?.status ?? activity,
    title: MERGE_LABELS.title,
    description: null,
    bodyClassName: "flex flex-col gap-4",
    onCloseAutoFocus,
  };
  return failed ? (
    <DialogShell
      {...common}
      secondary={{ label: MERGE_LABELS.close }}
      primary={{
        label: MERGE_LABELS.tryAgain,
        slot: "whiteboard-merge-retry",
        onClick: onTryAgain,
      }}
    >
      {list}
    </DialogShell>
  ) : (
    <DialogShell
      {...common}
      variant="read-only"
      closeLabel={MERGE_LABELS.close}
    >
      {list}
    </DialogShell>
  );
}

/**
 * The four stage rows: an ordinary list in a polite live region. When a row changes, the focus
 * moves to it, so a keyboard or screen reader user stays with the merge as it goes.
 */
function StageList({ rows }: { rows: readonly StageRow[] }) {
  const refs = useRef(new Map<MergeStage, HTMLLIElement>());
  const before = useRef<readonly StageRow[]>(rows);
  useEffect(() => {
    const stage = changedRow(before.current, rows);
    before.current = rows;
    if (stage) refs.current.get(stage)?.focus();
  }, [rows]);
  return (
    <div aria-live="polite">
      <ol aria-label={MERGE_LABELS.progress} className="flex flex-col gap-1">
        {rows.map((row) => {
          const Icon = ROW_ICONS[row.state];
          return (
            <li
              key={row.stage}
              ref={(element) => {
                if (element) refs.current.set(row.stage, element);
                else refs.current.delete(row.stage);
              }}
              tabIndex={-1}
              data-stage={row.stage}
              data-state={row.state}
              className="flex items-center gap-2 rounded-md px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon
                aria-hidden="true"
                className={`size-4 shrink-0 ${ROW_ICON_CLASS[row.state]}`}
              />
              <span className="flex-1">{row.label}</span>
              <Text as="span" variant="meta" tone="muted">
                {ROW_STATE_LABELS[row.state]}
              </Text>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
