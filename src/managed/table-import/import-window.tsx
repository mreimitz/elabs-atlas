/**
 * DG-592 (slice 592-E): the window that takes an Excel or CSV file, sends it, and shows what
 * Atlas would make of it. "Create workbook" then makes the workbook with what the person chose,
 * and the caller is told its id once it is there. Nothing exists before that.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Dialog,
  Input,
  Label,
  Progress,
} from "@elabs-ai/components-ui";
import { DialogShell, type DialogShellAction } from "../../shell/dialog-shell";
import {
  buildChoices,
  NAME_MAX,
  startingPicks,
  savedFormulas,
  savedOffers,
  type ImportPicks,
} from "./import-choices";
import { ImportPlanTabs } from "./import-plan";
import {
  ACCEPTED,
  FILE_LIMIT_TEXT,
  ImportSession,
  refusedFile,
  type ImportApi,
  type ImportSessionOptions,
} from "./import-session";
import {
  canLiftLimits,
  cutConnections,
  keptTables,
  limitsNow,
  plural,
  savedCanLift,
  summaryLine,
  unlistedTables,
} from "./plan-view";

type Footer =
  | {
      variant: "read-only";
      closeLabel: string;
      actions: DialogShellAction[];
    }
  | {
      variant: "form";
      primary: DialogShellAction;
      secondary: DialogShellAction & { closes: boolean };
      actions?: DialogShellAction[];
    };

export interface ImportWindowProps {
  client: ImportApi;
  folderId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The workbook is there: called once, at once when there is nothing to tell, else when the
   * person presses "Open workbook". The caller closes the window.
   */
  onMade: (documentId: string) => void;
  /** A file already chosen or dropped elsewhere; it is sent once each time the window opens. */
  initialFile?: File;
  /** Where focus goes when the window closes. */
  onCloseAutoFocus?: ComponentProps<typeof DialogShell>["onCloseAutoFocus"];
  /** Timers and keys of a test. */
  sessionOptions?: ImportSessionOptions;
}

export function ImportWindow({
  client,
  folderId,
  open,
  onOpenChange,
  onMade,
  initialFile,
  onCloseAutoFocus,
  sessionOptions,
}: ImportWindowProps) {
  const [session] = useState(
    () => new ImportSession(client, folderId, sessionOptions),
  );
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  /** "Stop the import?" is open: to close the window, or to take this file instead. */
  const [asking, setAsking] = useState<{ file: File | null } | null>(null);
  const [stored, setStored] = useState<{
    importId: string;
    picks: ImportPicks;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** What had focus when the question was asked. */
  const askedFrom = useRef<HTMLElement | null>(null);
  /** The workbook the caller was told about. */
  const told = useRef<string | null>(null);
  /** The file the window was opened with is on its way. */
  const sentInitial = useRef(false);
  const nameId = useId();

  // A window taken away while it works leaves nothing running on the server.
  useEffect(() => () => session.close(), [session]);
  useEffect(() => {
    if (!open) {
      session.close();
      setAsking(null);
    }
  }, [open, session]);
  /** Asks first where work may still be running; false when nothing has to be asked. */
  const asks = useCallback(
    (file: File | null): boolean => {
      if (!session.busy()) return false;
      askedFrom.current = document.activeElement as HTMLElement | null;
      setAsking({ file });
      return true;
    },
    [session],
  );
  const take = useCallback(
    (file: File | undefined) => {
      // A file that is not taken stops nothing, so nothing is asked.
      if (file && (refusedFile(file) || !asks(file))) void session.choose(file);
    },
    [asks, session],
  );
  useEffect(() => {
    session.folderId = folderId;
  }, [folderId, session]);
  useEffect(() => {
    if (!open) {
      sentInitial.current = false;
      return;
    }
    if (!initialFile) return;
    // Later than this effect: React may take it back at once and run it again.
    let live = true;
    queueMicrotask(() => {
      if (!live || sentInitial.current) return;
      sentInitial.current = true;
      void session.choose(initialFile);
    });
    return () => {
      live = false;
    };
  }, [open, initialFile, session]);
  // A file let go anywhere while the window is open, also beside it, must not be opened by the
  // browser in place of Atlas.
  useEffect(() => {
    if (!open) return;
    const handle = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      const { phase } = session.snapshot();
      if (event.type === "drop" && (phase === "choose" || phase === "failed"))
        take(event.dataTransfer.files[0]);
    };
    window.addEventListener("dragover", handle);
    window.addEventListener("drop", handle);
    return () => {
      window.removeEventListener("dragover", handle);
      window.removeEventListener("drop", handle);
    };
  }, [open, session, take]);

  const made = state.phase === "done" ? state : null;
  const toTell =
    !!made && made.notFitting + made.unlinked.missing + made.unlinked.twice > 0;
  const tell = (documentId: string) => {
    if (told.current === documentId) return;
    told.current = documentId;
    onMade(documentId);
  };
  useEffect(() => {
    if (made && !toTell) tell(made.documentId);
  });
  const busy = session.busy();
  // The question is over when the work is.
  useEffect(() => {
    if (!busy) setAsking(null);
  }, [busy]);

  const plan = state.phase === "ready" ? state.plan : null;
  const picks =
    state.phase === "ready"
      ? stored?.importId === state.importId
        ? stored.picks
        : startingPicks(state.plan)
      : null;

  const close = () => {
    askedFrom.current = null;
    session.close();
    setAsking(null);
    onOpenChange(false);
  };
  const leave = () => {
    if (!asks(null)) close();
  };
  /** "Stop import": what was asked about is done. */
  const goOn = () => {
    if (!asking?.file) return close();
    askedFrom.current = body.current;
    setAsking(null);
    void session.choose(asking.file);
  };
  const pick = () => input.current?.click();
  const blocked =
    plan && picks
      ? limitsNow(plan, picks.leftOut, savedFormulas(plan, picks).length)
      : undefined;
  const later = blocked ? blocked.later.length + blocked.laterHidden : 0;
  const isBlocked = !!blocked && blocked.items.length + blocked.hidden > 0;
  const liftable = !!plan && isBlocked && canLiftLimits(plan);
  const savable =
    !!plan &&
    !!picks &&
    isBlocked &&
    savedCanLift(plan, savedOffers(plan, picks.leftOut).length);
  const ways = [
    ...(liftable ? ["Switch off tables"] : []),
    ...(savable
      ? [
          `${liftable ? "keep" : "Keep"} the values Excel saved under Formulas and rules`,
        ]
      : []),
  ];
  // What switching a table off turns into text is announced with the count.
  const cut =
    plan && picks
      ? [...plan.tables.items, ...unlistedTables(plan)].flatMap((table) =>
          picks.leftOut.has(table.key)
            ? (cutConnections(plan, table.key, picks.leftOut) ?? [])
            : [],
        )
      : [];
  const status =
    state.phase === "sending"
      ? "Sending the file."
      : state.phase === "reading"
        ? state.waiting
          ? "Atlas is working out another file. Trying again shortly."
          : state.stage === "comparing"
            ? "Comparing with the values Excel saved."
            : "Reading the file."
        : state.phase === "making"
          ? state.stopping
            ? "Stopping the import."
            : state.waiting
              ? "Atlas is working out another file. Trying again shortly."
              : "Making the workbook."
          : state.phase === "done"
            ? "The workbook is made."
            : plan && picks
              ? `The file is read. ${keptTables(plan, picks.leftOut)} of ${plural(plan.tables.count, "table")} will be brought in.${["", ...cut].join(" ")}${isBlocked ? " The workbook cannot be created." : ""}`
              : "";

  const cancel = { label: "Cancel", onClick: leave, closes: false };
  const another: DialogShellAction = {
    label: "Choose another file",
    onClick: pick,
  };
  const stop: DialogShellAction = {
    label: "Stop",
    onClick: () => {
      session.stop();
      body.current?.focus();
    },
    slot: "import-stop",
  };
  const stopOther: DialogShellAction = {
    label: "Stop the other import",
    slot: "import-stop-other",
    disabled:
      (state.phase === "failed" || state.phase === "ready") && state.stopping,
    onClick: () => void session.stopOther(),
  };

  const footer: Footer =
    state.phase === "sending" || state.phase === "reading"
      ? { variant: "read-only", closeLabel: "Close", actions: [stop] }
      : state.phase === "making"
        ? {
            variant: "read-only",
            closeLabel: "Close",
            actions: [
              state.stopping
                ? { ...stop, label: "Stopping…", disabled: true }
                : stop,
            ],
          }
        : made
          ? toTell
            ? {
                variant: "form",
                secondary: { label: "Close", onClick: close, closes: false },
                primary: {
                  label: "Open workbook",
                  slot: "import-open",
                  onClick: () => tell(made.documentId),
                },
              }
            : { variant: "read-only", closeLabel: "Close", actions: [] }
          : state.phase === "ready"
            ? {
                variant: "form",
                secondary: cancel,
                ...(state.other ? { actions: [stopOther] } : {}),
                primary: {
                  label: state.stopping ? "Stopping…" : "Create workbook",
                  slot: "import-create",
                  disabled:
                    state.stopping ||
                    isBlocked ||
                    !picks!.name.trim() ||
                    keptTables(state.plan, picks!.leftOut) === 0,
                  onClick: () => {
                    void session.create(buildChoices(state.plan, picks!));
                    body.current?.focus();
                  },
                },
              }
            : {
                variant: "form",
                secondary: cancel,
                ...(state.phase === "failed" && state.retry
                  ? {
                      actions: state.other ? [another, stopOther] : [another],
                      primary: {
                        label: state.stopping ? "Stopping…" : "Try again",
                        slot: "import-retry",
                        disabled: state.stopping,
                        onClick: () => {
                          void session.retry();
                          body.current?.focus();
                        },
                      },
                    }
                  : {
                      primary: {
                        label: "Choose file",
                        slot: "import-choose",
                        onClick: pick,
                      },
                    }),
              };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else leave();
      }}
    >
      <DialogShell
        {...footer}
        size="xl"
        title={state.phase === "choose" ? "Import a file" : state.fileName}
        description={
          plan
            ? `${plural(plan.sheets.count, "sheet")} read. Nothing is made until you press Create.`
            : state.phase === "making"
              ? "The workbook is in the folder once it is finished."
              : made
                ? "The workbook is in the folder."
                : state.phase === "failed" && state.making
                  ? "Whether the workbook was made is not known."
                  : "Nothing is made until you press Create."
        }
        data-slot="import-window"
        onCloseAutoFocus={onCloseAutoFocus}
        footerStart={
          plan && picks ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor={nameId}>Name</Label>
                <Input
                  id={nameId}
                  value={picks.name}
                  maxLength={NAME_MAX}
                  onChange={(event) =>
                    setStored({
                      importId: (state as { importId: string }).importId,
                      picks: { ...picks, name: event.target.value },
                    })
                  }
                />
              </div>
              <p
                data-slot="import-summary"
                className="text-xs text-muted-foreground"
              >
                {summaryLine(
                  plan,
                  picks.leftOut,
                  buildChoices(plan, picks).suggestions.length,
                  new Set(savedFormulas(plan, picks).map((f) => f.id)),
                )}
              </p>
            </div>
          ) : undefined
        }
      >
        <div
          ref={body}
          tabIndex={-1}
          className="min-w-0 flex flex-col gap-3 outline-none"
        >
          <p
            role="status"
            data-slot="import-status"
            className={
              ["sending", "reading", "making", "done"].includes(state.phase)
                ? undefined
                : "sr-only"
            }
          >
            {status}
          </p>
          <input
            ref={input}
            type="file"
            accept={ACCEPTED}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              take(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          {(state.phase === "choose" || state.phase === "failed") && (
            <div
              data-slot="import-drop"
              className="flex flex-col gap-2 rounded-lg bg-muted px-4 py-10 text-center"
            >
              <p>Drop an Excel or CSV file here, or choose one.</p>
              <p className="text-sm text-muted-foreground">
                {FILE_LIMIT_TEXT}{" "}
                <span data-slot="import-keeps-nothing">
                  Atlas does not keep the file.
                </span>
              </p>
            </div>
          )}
          {state.phase === "choose" && state.problem && (
            <p role="alert" className="text-sm text-destructive">
              {state.problem}
            </p>
          )}
          {state.phase === "choose" && state.notice && (
            <p
              role="alert"
              data-slot="import-notice"
              className="text-sm break-words"
            >
              {state.notice}
            </p>
          )}
          {state.phase === "ready" && state.problem && (
            <p role="alert" className="text-sm break-words text-destructive">
              {state.problem}
            </p>
          )}
          {state.phase === "failed" && (
            <p role="alert" className="text-sm break-words text-destructive">
              {state.message}
            </p>
          )}
          {state.phase === "failed" && state.problem && (
            <p
              role="alert"
              data-slot="import-not-taken"
              className="text-sm text-destructive"
            >
              {state.problem}
            </p>
          )}
          {(state.phase === "failed" || state.phase === "ready") &&
            state.other && (
              <p className="text-sm">
                The other import may be open in another tab. Stopping it loses
                it.
              </p>
            )}
          {state.phase === "sending" && (
            <>
              <Progress value={state.percent} aria-label="Sending the file" />
              <p data-slot="import-percent" className="text-sm">
                {state.percent}%
              </p>
            </>
          )}
          {state.phase === "reading" && state.rows > 0 && (
            <p data-slot="import-rows" className="text-sm">
              {plural(state.rows, "row")}{" "}
              {state.stage === "comparing" ? "compared" : "read"} so far.
            </p>
          )}
          {state.phase === "making" && !state.waiting && (
            <div data-slot="import-making" className="flex flex-col gap-2">
              {state.of ? (
                <Progress
                  value={Math.floor((state.rows / state.of) * 100)}
                  aria-label="Making the workbook"
                />
              ) : null}
              <p data-slot="import-rows" className="text-sm">
                {state.of !== null
                  ? `${state.rows.toLocaleString("en-US")} of ${plural(state.of, "row")} written so far.`
                  : `${plural(state.rows, "row")} written so far.`}
              </p>
            </div>
          )}
          {(state.phase === "reading" || state.phase === "making") &&
            !state.waiting &&
            !(state.phase === "making" && state.stopping) && (
              <p
                data-slot="import-closing-note"
                className="text-sm text-muted-foreground"
              >
                Closing this window stops the import. If the tab closes or the
                connection is lost, the import ends when your last sign-in check
                runs out, unless it is finished by then.
              </p>
            )}
          {made && (
            <div
              data-slot="import-done"
              className="flex flex-col gap-2 text-sm break-words"
            >
              <p>
                {plural(made.tables, "table")} and {plural(made.rows, "row")}{" "}
                brought in.
              </p>
              {made.notFitting > 0 && (
                <p>
                  {made.notFitting === 1
                    ? "1 cell does not fit its column. It is kept and marked in the table."
                    : `${plural(made.notFitting, "cell")} do not fit their column. They are kept and marked in the tables.`}
                </p>
              )}
              {made.unlinked.missing > 0 && (
                <p>
                  Not connected, because the name is not in the other table:{" "}
                  {plural(made.unlinked.missing, "cell")}.
                </p>
              )}
              {made.unlinked.twice > 0 && (
                <p>
                  Not connected, because the name is there more than once:{" "}
                  {plural(made.unlinked.twice, "cell")}.
                </p>
              )}
            </div>
          )}
          {state.phase === "ready" && picks && (
            <>
              {blocked && isBlocked && (
                <Alert role="group" aria-label="Limits" variant="warning">
                  <AlertTitle as="h3">
                    This workbook cannot be created
                  </AlertTitle>
                  <AlertDescription>
                    <ul className="break-words">
                      {blocked.items.map((limit, at) => (
                        <li key={at}>{limit.words}</li>
                      ))}
                    </ul>
                    {blocked.hidden > 0 && (
                      <p>and {plural(blocked.hidden, "more limit")}</p>
                    )}
                    <p data-slot="import-blocked">
                      {ways.length
                        ? `Create workbook is off while what is brought in is over a limit. ${ways.join(", ")}, or make the file smaller in Excel and import again.`
                        : "Create workbook is off because the file is over a limit. Make it smaller in Excel and import again."}
                    </p>
                  </AlertDescription>
                </Alert>
              )}
              {blocked && !isBlocked && later > 0 && (
                <Alert role="group" aria-label="Checked again">
                  <AlertTitle as="h3">Checked again after Create</AlertTitle>
                  <AlertDescription>
                    <p>
                      With what you changed, this may no longer be too much. If
                      it still is, no workbook is made and the file has to be
                      sent again.
                    </p>
                    <ul className="break-words">
                      {blocked.later.map((limit, at) => (
                        <li key={at}>{limit.words}</li>
                      ))}
                    </ul>
                    {blocked.laterHidden > 0 && (
                      <p>and {plural(blocked.laterHidden, "more limit")}</p>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              <ImportPlanTabs
                key={state.importId}
                plan={state.plan}
                picks={picks}
                onPicks={(next) =>
                  setStored({ importId: state.importId, picks: next })
                }
              />
            </>
          )}
        </div>
      </DialogShell>
      {asking && busy && (
        <Dialog open onOpenChange={() => setAsking(null)}>
          <DialogShell
            size="sm"
            variant="destructive"
            title="Stop the import?"
            description={
              state.phase === "making" || state.phase === "failed"
                ? state.phase === "failed" && !state.retry
                  ? "The workbook may not be finished yet. Atlas may not be able to stop it any more. Look in the folder before you import the file again."
                  : `The workbook may not be finished yet. ${asking.file ? "Taking another file" : "Closing"} stops the import. If Atlas finishes it at that moment, the workbook is in the folder.`
                : "The file is not imported yet. Closing stops the import and Atlas forgets the file."
            }
            data-slot="import-ask"
            onCloseAutoFocus={(event) => {
              // "Stop import" closes the window too; that one says where focus goes.
              const from = askedFrom.current;
              if (!from) return;
              event.preventDefault();
              (from.isConnected ? from : body.current)?.focus();
            }}
            secondary={{ label: "Keep going" }}
            primary={{ label: "Stop import", onClick: goOn }}
          />
        </Dialog>
      )}
    </Dialog>
  );
}
