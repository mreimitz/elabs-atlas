/**
 * DG-532 study, S6: the editor's link to its hosted board (`hosted-board.ts`). Saves each change
 * a short pause after the last edit, one save at a time; a failure stops saving and hands the
 * person its recovery (`RecoveryBar`), so nothing is retried behind their back:
 *
 * - failed save (the server answered with a failure) and lost acknowledgement (no answer):
 *   "Try again" reads the head first (`confirmSave`), so a save that landed is adopted, not
 *   repeated;
 * - stale save (412 or 409): "Reload and keep my changes" reads the head and re-applies the
 *   person's pending edits on it (`keepMyEdits`), then saves; "Discard my changes" takes the head
 *   (and drops a failed upload). A stale outcome that names the person's own landed save
 *   (`adopted`) becomes the base first, so those edits are not re-applied a second time;
 * - a lost save whose landing could not be checked (`unchecked`, a very long chain of other
 *   saves): shown as stale, but only "Discard my changes" is offered, since keeping could add
 *   the person's edits twice;
 * - failed upload: "Try again" uploads the pictures not yet filed and then places them once;
 *   "Cancel" places nothing.
 *
 * Pictures filed before a Cancel or a discard stay in the companion document's Media, placed
 * nowhere: their IDs are kept in `orphanMediaIds` (and noted on the console) for the study's
 * findings. The study does not delete them.
 *
 * The save state is reported as `saveState` for the canvas's `data-wb-save` attribute only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { managedClient } from "../managed/store";
import {
  boardText,
  confirmSave,
  keepMyEdits,
  openHostedBoard,
  saveHostedBoard,
  type HostedBase,
  type HostedBoardApi,
  type SaveOutcome,
} from "./hosted-board";
import type { Whiteboard } from "./model";
import type { RecoveryProblem } from "./recovery-bar";

/** A pause after the last edit before it is saved, so a drag saves once, at its end. */
export const SAVE_PAUSE_MS = 400;

export type SaveState =
  "off" | "saved" | "pending" | "saving" | "failed" | "lost" | "stale";

interface PendingUpload {
  files: File[];
  /** The Media item ID of each file already filed. */
  ids: (string | undefined)[];
  place: (ids: string[]) => void;
}

export interface HostedBoardLink {
  saveState: SaveState;
  problem: RecoveryProblem | null;
  busy: boolean;
  /** Pictures are filed on the server (`&wb-media`); else they stay in memory. */
  uploads: boolean;
  /**
   * Files each picture and calls `place` with their Media item IDs once all are filed; on a
   * failure the recovery bar offers Try again (which resumes here) and Cancel.
   */
  uploadPictures: (files: File[], place: (ids: string[]) => void) => void;
  tryAgain: () => void;
  keepMine: () => void;
  discardMine: () => void;
  cancelUpload: () => void;
  /** Media items filed for an upload that was then cancelled or discarded (never placed). */
  orphanMediaIds: readonly string[];
}

export function useHostedBoard({
  initial,
  mediaDocumentId,
  board,
  boardRef,
  replaceBoard,
  retired,
  api: givenApi,
}: {
  initial: HostedBase | null;
  mediaDocumentId: string | null;
  board: Whiteboard;
  boardRef: { readonly current: Whiteboard };
  /** Replaces the board after a reload (the undo history starts again). */
  replaceBoard: (next: Whiteboard) => void;
  retired: ReadonlySet<string>;
  /** The server to use; the managed client unless a test hands in its own. */
  api?: HostedBoardApi;
}): HostedBoardLink {
  const api = useMemo(
    () => givenApi ?? (managedClient() as unknown as HostedBoardApi),
    [givenApi],
  );
  const baseRef = useRef(initial);
  const sentRef = useRef<string | null>(null);
  const inflight = useRef(false);
  const [saveState, setSaveState] = useState<SaveState>(
    initial ? "saved" : "off",
  );
  const [saveProblem, setSaveProblem] = useState<
    "failed" | "lost" | "stale" | "unchecked" | null
  >(null);
  const [upload, setUpload] = useState<PendingUpload | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [orphanMediaIds, setOrphanMediaIds] = useState<readonly string[]>([]);

  /** Drops a pending upload; any picture it already filed is recorded as an orphan. */
  const dropUpload = useCallback((pending: PendingUpload | null) => {
    setUpload(null);
    const filed = (pending?.ids ?? []).filter(
      (id): id is string => id !== undefined,
    );
    if (filed.length === 0) return;
    console.info(
      `wb-study: pictures filed but never placed (orphan Media items): ${filed.join(", ")}`,
    );
    setOrphanMediaIds((ids) => [...ids, ...filed]);
  }, []);

  const settle = useCallback((outcome: SaveOutcome) => {
    inflight.current = false;
    if (outcome.kind === "saved") {
      baseRef.current = outcome.base;
      sentRef.current = null;
      setSaveProblem(null);
      setSaveState("saved");
      // An edit made while the save ran is saved next.
      setTick((n) => n + 1);
      return;
    }
    if (outcome.kind === "stale" && outcome.adopted) {
      // The person's own save landed under the newer head: their pending edits are measured
      // from it from now on, so "Reload and keep my changes" does not add them again.
      baseRef.current = outcome.adopted;
      sentRef.current = null;
    }
    if (outcome.kind === "lost") {
      // The next Try again looks for exactly this save, on the base it was issued from.
      baseRef.current = outcome.base;
      sentRef.current = outcome.sentYaml;
    }
    setSaveProblem(outcome.kind);
    setSaveState(outcome.kind === "unchecked" ? "stale" : outcome.kind);
  }, []);

  const run = useCallback(
    async (save: () => Promise<SaveOutcome>) => {
      inflight.current = true;
      setSaveState("saving");
      settle(await save());
    },
    [settle],
  );

  useEffect(() => {
    const base = baseRef.current;
    if (!base || saveProblem || inflight.current) return;
    if (boardRef.current === base.board) return;
    setSaveState("pending");
    const timer = window.setTimeout(() => {
      const current = baseRef.current!;
      const next = boardRef.current;
      if (boardText(next) === current.yaml) {
        setSaveState("saved");
        return;
      }
      sentRef.current = boardText(next);
      void run(() => saveHostedBoard(api, current, next));
    }, SAVE_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [api, board, boardRef, run, saveProblem, tick]);

  /** Files every picture not yet filed; places them all, or leaves the upload for Try again. */
  const fileAll = useCallback(
    async (pending: PendingUpload) => {
      if (!mediaDocumentId) return;
      try {
        for (const [i, file] of pending.files.entries()) {
          if (pending.ids[i] !== undefined) continue;
          const filed = await api.uploadMediaPicture(mediaDocumentId, {
            file,
            contentType: file.type,
            name: file.name || "picture",
          });
          // A board names the stored picture, not its Media entry.
          pending.ids[i] = filed.value.assetId;
        }
      } catch {
        setUpload(pending);
        return;
      }
      setUpload(null);
      pending.place(pending.ids as string[]);
    },
    [api, mediaDocumentId],
  );

  const uploadPictures = useCallback(
    (files: File[], place: (ids: string[]) => void) => {
      void (async () => {
        const pending: PendingUpload = {
          files,
          ids: files.map(() => undefined),
          place,
        };
        await fileAll(pending);
      })();
    },
    [fileAll],
  );

  const tryAgain = useCallback(() => {
    if (busy) return;
    if (saveProblem === "failed" || saveProblem === "lost") {
      const base = baseRef.current;
      if (!base) return;
      setBusy(true);
      void run(() =>
        confirmSave(api, base, boardRef.current, sentRef.current),
      ).finally(() => setBusy(false));
      return;
    }
    if (upload) {
      setBusy(true);
      void fileAll(upload).finally(() => setBusy(false));
    }
  }, [api, boardRef, busy, fileAll, run, saveProblem, upload]);

  const keepMine = useCallback(() => {
    const base = baseRef.current;
    // Unchecked: the person's last save may be in the head already; keeping is not offered.
    if (!base || busy || saveProblem === "unchecked") return;
    setBusy(true);
    void (async () => {
      try {
        const head = await openHostedBoard(api, base.documentId);
        const merged = keepMyEdits(
          base.board,
          boardRef.current,
          head.board,
          retired,
        );
        baseRef.current = head;
        replaceBoard(merged);
        sentRef.current = boardText(merged);
        await run(() => saveHostedBoard(api, head, merged));
      } catch {
        // The head could not be read: the person's edits stay and the choice stays offered.
      } finally {
        setBusy(false);
      }
    })();
  }, [api, boardRef, busy, replaceBoard, retired, run, saveProblem]);

  const discardMine = useCallback(() => {
    const base = baseRef.current;
    if (!base || busy) return;
    setBusy(true);
    void (async () => {
      try {
        const head = await openHostedBoard(api, base.documentId);
        baseRef.current = head;
        sentRef.current = null;
        replaceBoard(head.board);
        dropUpload(upload);
        setSaveProblem(null);
        setSaveState("saved");
      } catch {
        // As above: nothing is dropped until the head has been read.
      } finally {
        setBusy(false);
      }
    })();
  }, [api, busy, dropUpload, replaceBoard, upload]);

  const cancelUpload = useCallback(
    () => dropUpload(upload),
    [dropUpload, upload],
  );

  return {
    saveState,
    problem: saveProblem ?? (upload ? "upload" : null),
    busy,
    uploads: Boolean(initial && mediaDocumentId),
    uploadPictures,
    tryAgain,
    keepMine,
    discardMine,
    cancelUpload,
    orphanMediaIds,
  };
}
