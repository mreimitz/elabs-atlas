/**
 * The document page's question before edit mode, or the page, is left and something would be lost:
 * text that cannot be saved ("Discard changes", which names images on their way too), or only images on their way onto a whiteboard
 * ("Leave", DG-536), which keeps the text.
 */
import { useLayoutEffect, useRef } from "react";
import { ConfirmDialog } from "@elabs-ai/components-ui";
import {
  activeElement,
  focusAfterClose,
  workspaceElement,
} from "../shell/focus";
import { modeActions, modeStore, useMode } from "../shell/mode-store";
import {
  DOCUMENT_LABELS,
  uploadQuestion,
  uploadsLostToo,
  type DocumentLabels,
} from "./document-labels";

const DIALOG = '[data-slot="confirm-dialog"]';

export function LeaveDialog({
  path,
  labels,
  onDiscarded,
}: {
  path: string;
  labels: DocumentLabels;
  /** The unsaved text was dropped; the page reads the saved document again. */
  onDiscarded: () => void;
}) {
  const open = useMode((s) => s.pendingLeave === path);
  const uploads = useMode((s) => s.pendingUploads);
  const discard = useMode((s) => s.pendingDiscard);
  const returnTo = useRef<HTMLElement | null>(null);
  // Before the dialog's focus scope moves focus in (its effect runs after this layout effect).
  useLayoutEffect(() => {
    if (open) returnTo.current = activeElement();
  }, [open]);
  // `ConfirmDialog` leaves focus on `<body>`: hand it back to where it was (the canvas, Done), or
  // to the workspace once edit mode ended.
  const settle = () => {
    const before = returnTo.current;
    focusAfterClose(DIALOG, () =>
      before?.isConnected && modeStore.get().modes[path] === "edit"
        ? before
        : workspaceElement(),
    );
  };
  const words = discard
    ? {
        title: DOCUMENT_LABELS.leaveTitle,
        description: labels.leaveDescription + uploadsLostToo(uploads),
        confirm: DOCUMENT_LABELS.leaveConfirm,
      }
    : uploadQuestion("Leave", uploads);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        modeActions.cancelLeave();
        settle();
      }}
      tone="destructive"
      title={words.title}
      description={words.description}
      confirmLabel={words.confirm}
      cancelLabel={DOCUMENT_LABELS.leaveKeep}
      onConfirm={() => {
        // First, so that a page the answer opens can still place focus itself.
        settle();
        if (modeActions.confirmLeave()) onDiscarded();
      }}
    />
  );
}
