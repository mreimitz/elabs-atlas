/**
 * DG-588: Take back from Public. What leaves with the table or workbook, what stays and who uses it is said
 * first; the rows and the draft are the author's again. Taken back already, it says where the
 * published version is: restoring it from Trash shows it in Public again.
 */
import { Dialog, Skeleton, toast } from "@elabs-ai/components-ui";
import { useEffect, useState } from "react";
import { navigate } from "../../routes/use-hash";
import { TRASH_COPY } from "../../shell/copy";
import { DIALOG_SHELL_LABELS, DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import { requestDocumentRefresh } from "../document-refresh";
import { forgetRecent } from "../recent-store";
import { managedClient, managedNavActions } from "../store";
import { TAKE_BACK_LABELS as L } from "./labels";
import {
  fetchPublishPlan,
  type PublishWay,
  type TableInPublic,
} from "./table-client";

export interface TakeBackTarget {
  readonly id: string;
  readonly title: string;
}

/** What the dialog says before anything happens. */
export function takeBackLines(
  at: TableInPublic,
  way: PublishWay | null,
  /** A workbook, which comes back with all its tables. */
  book = false,
): readonly string[] {
  return [
    way === "copy" ? L.whatCopy(book) : L.what(book),
    ...(at.shows.length ? [L.shows(at.shows)] : []),
    ...(at.stays.length ? [L.stays(at.stays)] : []),
    ...(at.usedBy.length
      ? [L.usedBy(at.usedBy.map(({ title }) => title))]
      : []),
  ];
}

export function TakeBackDialog({
  target,
  open,
  onClose,
  onTakenBack,
}: {
  target: TakeBackTarget;
  open: boolean;
  onClose: () => void;
  onTakenBack: () => void;
}) {
  // Undefined while it is read; null once the table is in Public no more.
  const [at, setAt] = useState<TableInPublic | null | undefined>(undefined);
  const [way, setWay] = useState<PublishWay | null>(null);
  const [book, setBook] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchPublishPlan(target.id, { signal: controller.signal }).then(
      (plan) => {
        if (controller.signal.aborted) return;
        setWay(plan.way);
        setBook(plan.tables !== null);
        setAt(plan.inPublic);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailed(managedErrorMessage(error));
      },
    );
    return () => controller.abort();
  }, [target.id]);

  const takeBack = async () => {
    if (!at) return;
    setBusy(true);
    try {
      await managedClient().deleteDocument(at.documentId, at.etag);
    } catch (error) {
      toast.error(L.refused, { description: managedErrorMessage(error) });
      setBusy(false);
      return;
    }
    managedNavActions.forgetDocument(at.documentId);
    forgetRecent(at.documentId);
    void managedNavActions.refreshAll();
    requestDocumentRefresh();
    toast.success(L.done(target.title));
    onTakenBack();
    onClose();
  };

  const gone = at === null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogShell
        size="sm"
        title={gone ? L.goneTitle(target.title) : L.title(target.title)}
        description={gone ? L.gone : L.where}
        secondary={{ label: DIALOG_SHELL_LABELS.cancel }}
        primary={
          gone
            ? {
                label: TRASH_COPY.openTrash,
                onClick: () => {
                  onClose();
                  navigate({ kind: "managed", view: "trash" });
                },
              }
            : {
                label: L.confirm,
                busy,
                disabled: !at,
                onClick: () => void takeBack(),
              }
        }
      >
        {gone ? null : (
          <div data-slot="take-back" className="flex flex-col gap-2 text-body">
            {failed ? (
              <p role="alert">{failed}</p>
            ) : at ? (
              takeBackLines(at, way, book).map((line) => (
                <p key={line}>{line}</p>
              ))
            ) : (
              <Skeleton className="h-10 w-full" />
            )}
          </div>
        )}
      </DialogShell>
    </Dialog>
  );
}
