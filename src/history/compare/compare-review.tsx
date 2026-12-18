/**
 * DG-214: the compare review. Two versions of one document in one large dialog: a header with
 * both versions and swap (and Restore left/right), summary tiles, and three tabs. A diagram
 * opens on Visual, a document on Text. J and K step through the changes of the open tab while
 * the dialog has focus; Escape closes the dialog (DG-186) and nothing else.
 *
 * DG-213 mounts it from the history panel: `<CompareReview open onOpenChange document etag
 * canRestore pair onPairChange onRestored />`. Until then `CompareRouteHost` opens it from the
 * address (`&compare=<from>..<to>`).
 */
import { useRef, useState } from "react";
import {
  ConfirmDialog,
  Dialog,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { Link2 } from "lucide-react";
import { copyLink } from "../../io/document-controls";
import { managedErrorMessage } from "../../managed/client";
import type { ManagedDocument } from "../../managed/guards";
import { formatWhen } from "../../managed/session";
import { managedClient } from "../../managed/store";
import { DialogShell } from "../../shell/dialog-shell";
import { useNestedDialogEscape } from "../../shell/layer-stack";
import { restoreBoardObjects } from "../../whiteboard/compare/object-restore";
import { compareUrl, swapPair, type ComparePair } from "./compare-link";
import { stepForKey } from "./compare-model";
import {
  COMPARE_BODY_LABELS,
  CompareReviewBody,
  useCompareReview,
} from "./compare-review-body";

export const COMPARE_LABELS = {
  title: "Compare versions",
  description: (left: string, right: string) =>
    `Changes from the version of ${left} (left) to the version of ${right} (right).`,
  loading: COMPARE_BODY_LABELS.loading,
  failed: COMPARE_BODY_LABELS.failed,
  retry: COMPARE_BODY_LABELS.retry,
  tabs: COMPARE_BODY_LABELS.tabs,
  visual: COMPARE_BODY_LABELS.visual,
  structured: COMPARE_BODY_LABELS.structured,
  text: COMPARE_BODY_LABELS.text,
  footer: "Compared on the server from the exact stored text.",
  copyLink: "Copy link to this comparison",
  copied: "Link copied",
  copiedDetail: "Anyone with access to this document can open the comparison.",
  copyFailed: "The link was not copied",
  restoreTitle: (side: string) => `Restore the ${side} version as a new draft?`,
  restoreDescription: (when: string) =>
    `Atlas adds the version of ${when} as a new draft on top of the history. No version is removed. If this document is published, readers keep seeing the published version until a proposal with this change is approved.`,
  restoreConfirm: "Restore as new draft",
  restoreSummary: (when: string) => `Restored the version of ${when}`,
  restored: "Restored as a new draft",
  restoredDetail:
    "Published content changes only after a proposal is approved.",
  restoreFailed: "The version was not restored.",
  keys: "J and K step through the changes.",
  position: COMPARE_BODY_LABELS.position,
} as const;

export interface CompareReviewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: Pick<ManagedDocument, "id" | "title" | "kind" | "headRevisionId">;
  /** The document's current ETag, for Restore. */
  etag: string;
  canRestore: boolean;
  /** The two versions: `from` on the left, `to` on the right. */
  pair: ComparePair | null;
  /** Swap asks for the exchanged pair; the host keeps it (and the address) in step. */
  onPairChange: (pair: ComparePair) => void;
  /** A restore wrote a new draft; the host reloads the document. The dialog closes itself. */
  onRestored: () => void;
}

export function CompareReview({
  open,
  onOpenChange,
  document,
  etag,
  canRestore,
  pair,
  onPairChange,
  onRestored,
}: CompareReviewProps) {
  const state = useCompareReview({
    documentId: document.id,
    kind: document.kind,
    pair,
    active: open,
  });
  const { result } = state;
  const [restoring, setRestoring] = useState<"left" | "right" | null>(null);
  const [busy, setBusy] = useState(false);
  const documentId = document.id;

  const restore = async (side: "left" | "right") => {
    if (result.kind !== "ready") return;
    const revision = side === "left" ? result.before : result.after;
    setBusy(true);
    try {
      await managedClient().restoreRevision(
        documentId,
        {
          revisionId: revision.id,
          expectedRevisionId: document.headRevisionId,
          summary: COMPARE_LABELS.restoreSummary(
            formatWhen(revision.createdAt),
          ),
        },
        etag,
      );
      toast.success(COMPARE_LABELS.restored, {
        description: COMPARE_LABELS.restoredDetail,
      });
      setRestoring(null);
      onRestored();
      onOpenChange(false);
    } catch (caught) {
      toast.error(COMPARE_LABELS.restoreFailed, {
        description: managedErrorMessage(caught),
      });
    } finally {
      setBusy(false);
    }
  };

  // DG-541: a phone reads a board and compares its versions; it changes neither.
  const phone = useIsMobile();
  const pickable = document.kind === "whiteboard" && canRestore && !phone;
  const restoreObjects = async (ids: string[]) => {
    if (result.kind !== "ready") return;
    setBusy(true);
    const { id, yaml } = result.before;
    const done = await restoreBoardObjects({
      documentId,
      from: { revisionId: id, text: yaml },
      ids,
      onChanged: onRestored,
    });
    setBusy(false);
    if (done) onOpenChange(false);
  };

  const copy = async () => {
    if (!pair) return;
    try {
      await copyLink(
        compareUrl(window.location, documentId, pair),
        document.title,
      );
      toast.success(COMPARE_LABELS.copied, {
        description: COMPARE_LABELS.copiedDetail,
      });
    } catch {
      toast.error(COMPARE_LABELS.copyFailed);
    }
  };

  const ready = result.kind === "ready" ? result : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (busy ? null : onOpenChange(next))}
    >
      <DialogShell
        size="xl"
        variant="read-only"
        data-slot="compare-review"
        title={COMPARE_LABELS.title}
        description={
          ready
            ? COMPARE_LABELS.description(
                formatWhen(ready.before.createdAt),
                formatWhen(ready.after.createdAt),
              )
            : undefined
        }
        footerStart={
          <span className="text-meta text-muted-foreground">
            {COMPARE_LABELS.footer} {COMPARE_LABELS.keys}
          </span>
        }
        actions={[
          {
            label: (
              <>
                <Link2 aria-hidden="true" />
                {COMPARE_LABELS.copyLink}
              </>
            ),
            slot: "compare-copy-link",
            onClick: () => void copy(),
          },
        ]}
        onKeyDown={(event) => {
          const delta = stepForKey(event);
          if (delta === null || event.defaultPrevented) return;
          event.preventDefault();
          state.step(delta);
        }}
      >
        <CompareReviewBody
          state={state}
          document={document}
          pair={pair}
          canRestore={canRestore}
          busy={busy}
          onSwap={() => pair && onPairChange(swapPair(pair))}
          onRestore={setRestoring}
          restoreObjects={
            pickable
              ? { busy, run: (ids) => void restoreObjects(ids) }
              : undefined
          }
        />
      </DialogShell>
      <CompareRestoreConfirm
        side={restoring}
        when={
          ready && restoring
            ? formatWhen(
                (restoring === "left" ? ready.before : ready.after).createdAt,
              )
            : null
        }
        busy={busy}
        onClose={() => setRestoring(null)}
        onConfirm={() => {
          if (restoring) void restore(restoring);
        }}
      />
    </Dialog>
  );
}

/**
 * Restore's confirmation over the compare review. It owns an Escape pressed inside it, so the
 * review beneath stays open (DG-215, `useNestedDialogEscape`); while a restore is in flight it
 * does not close.
 */
export function CompareRestoreConfirm({
  side,
  when,
  busy,
  onClose,
  onConfirm,
}: {
  side: "left" | "right" | null;
  /** When the version to restore was saved, once the comparison has loaded. */
  when: string | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const open = side !== null;
  const marker = useRef<HTMLSpanElement>(null);
  useNestedDialogEscape(open, marker, () => {
    if (!busy) onClose();
  });
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title={COMPARE_LABELS.restoreTitle(side ?? "")}
      description={side && when ? COMPARE_LABELS.restoreDescription(when) : ""}
      confirmLabel={COMPARE_LABELS.restoreConfirm}
      loading={busy}
      onConfirm={onConfirm}
    >
      <span ref={marker} hidden />
    </ConfirmDialog>
  );
}
