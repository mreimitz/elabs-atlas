/**
 * DG-609: the "Check this" marks a theme draft's editor shows on its rows, and (DG-652) a story
 * design draft's editor on its layouts. The marks live in the package draft's text, a different
 * document from the design draft being edited: this reads the package draft that draft belongs
 * to (the draft's package answer names it and its head),
 * takes its marks through the package page's own reader, and confirms one in the package draft
 * (the same request the package page makes), then reads again. Nothing is shown while any read
 * fails or the draft is in no package draft.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "@elabs-ai/components-ui";
import type { RowChecks } from "../../design/row-checks";
import { managedErrorMessage } from "../client";
import { managedClient } from "../store";
import {
  CHECK_WORDS,
  readPackageChecks,
  type PackageCheck,
} from "./package-checks-model";

interface Read {
  /** The design draft these marks were read for. */
  documentId: string;
  marks: PackageCheck[];
  packageDraftId: string;
  revisionId: string;
}

/**
 * `documentId` is null where the person cannot change the draft (nothing is read). `headId`
 * changes with every save of the design draft, which reads the package answer again.
 */
export function useThemeChecks(
  documentId: string | null,
  headId: string | null,
): RowChecks | null {
  const [read, setRead] = useState<Read | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (documentId === null) {
      setRead(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      const { bump } = await managedClient().getDesignDraftPackage(
        documentId,
        signal,
      );
      if (!bump) return null;
      const revision = await managedClient().getRevision(
        bump.packageDraftId,
        bump.packageDraftRevisionId,
        signal,
      );
      return {
        documentId,
        marks: readPackageChecks(revision.yaml),
        packageDraftId: bump.packageDraftId,
        revisionId: bump.packageDraftRevisionId,
      };
    })().then(
      (next) => {
        if (!signal.aborted) setRead(next);
      },
      () => {
        // An unread package shows no mark; the package page still holds them.
        if (!signal.aborted) setRead(null);
      },
    );
    return () => controller.abort();
  }, [documentId, headId, attempt]);
  const confirm = useCallback(
    (mark: PackageCheck) => {
      if (!read || busy) return;
      setBusy(true);
      managedClient()
        .confirmDesignChecks(read.packageDraftId, {
          keys: [mark],
          expectedRevisionId: read.revisionId,
        })
        .then(
          () => {
            setBusy(false);
            setAttempt((n) => n + 1);
          },
          (error: unknown) => {
            setBusy(false);
            // A refused confirm (a 409 after a newer save) reads again, so a stale mark goes.
            setAttempt((n) => n + 1);
            toast.error(CHECK_WORDS.failed, {
              description: managedErrorMessage(error),
            });
          },
        );
    },
    [read, busy],
  );
  // DG-652: a read of another draft, still held while this one is read, shows nothing.
  const current = read?.documentId === documentId ? read : null;
  return useMemo(
    () =>
      current && current.marks.length
        ? { marks: current.marks, confirm, busy }
        : null,
    [current, confirm, busy],
  );
}
