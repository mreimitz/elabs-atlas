/**
 * DG-592 (slice 592-E): the window that takes an Excel or CSV file, sends it, and shows what
 * Atlas would make of it. Nothing is made here: "Create workbook" hands the choices to the
 * caller. A later slice opens it from the Create window.
 */
import {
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
  type ImportChoices,
  type ImportPicks,
} from "./import-choices";
import { ImportPlanTabs } from "./import-plan";
import {
  ACCEPTED,
  ImportSession,
  type ImportApi,
  type ImportSessionOptions,
} from "./import-session";
import {
  blockingLimits,
  canLiftLimits,
  cutConnections,
  keptTables,
  plural,
  summaryLine,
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
  /** Makes the workbook (the next slice). The import is the caller's from here on. */
  onCreate: (choices: ImportChoices, importId: string) => void;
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
  onCreate,
  onCloseAutoFocus,
  sessionOptions,
}: ImportWindowProps) {
  const [session] = useState(
    () => new ImportSession(client, folderId, sessionOptions),
  );
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [asking, setAsking] = useState(false);
  const [stored, setStored] = useState<{
    importId: string;
    picks: ImportPicks;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** What had focus when closing was asked about. */
  const askedFrom = useRef<HTMLElement | null>(null);
  const nameId = useId();

  // A window taken away while it works leaves nothing running on the server.
  useEffect(() => () => session.stop(), [session]);
  useEffect(() => {
    if (!open) {
      session.stop();
      setAsking(false);
    }
  }, [open, session]);
  useEffect(() => {
    session.folderId = folderId;
  }, [folderId, session]);
  // A file let go anywhere while the window is open, also beside it, must not be opened by the
  // browser in place of Atlas.
  useEffect(() => {
    if (!open) return;
    const handle = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      const { phase } = session.snapshot();
      if (event.type === "drop" && (phase === "choose" || phase === "failed")) {
        const file = event.dataTransfer.files[0];
        if (file) void session.choose(file);
      }
    };
    window.addEventListener("dragover", handle);
    window.addEventListener("drop", handle);
    return () => {
      window.removeEventListener("dragover", handle);
      window.removeEventListener("drop", handle);
    };
  }, [open, session]);
  const plan = state.phase === "ready" ? state.plan : null;
  const picks =
    state.phase === "ready"
      ? stored?.importId === state.importId
        ? stored.picks
        : startingPicks(state.plan)
      : null;

  const close = () => {
    askedFrom.current = null;
    session.stop();
    setAsking(false);
    onOpenChange(false);
  };
  const pick = () => input.current?.click();
  const take = (file: File | undefined) => {
    if (file) void session.choose(file);
  };
  const blocked =
    plan && picks ? blockingLimits(plan, picks.leftOut) : undefined;
  const isBlocked = !!blocked && blocked.items.length + blocked.hidden > 0;
  const liftable = !!plan && isBlocked && canLiftLimits(plan);
  // What switching a table off turns into text is announced with the count.
  const cut =
    plan && picks
      ? plan.tables.items.flatMap((table) =>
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
        : plan && picks
          ? `The file is read. ${keptTables(plan, picks.leftOut)} of ${plural(plan.tables.count, "table")} will be brought in.${["", ...cut].join(" ")}${isBlocked ? " The workbook cannot be created." : ""}`
          : "";

  const cancel = { label: "Cancel", onClick: close, closes: false };
  const another: DialogShellAction = {
    label: "Choose another file",
    onClick: pick,
  };
  const stop: DialogShellAction = {
    label: "Stop",
    onClick: () => session.stop(),
    slot: "import-stop",
  };

  const footer: Footer =
    state.phase === "sending" || state.phase === "reading"
      ? { variant: "read-only", closeLabel: "Close", actions: [stop] }
      : state.phase === "ready"
        ? {
            variant: "form",
            secondary: cancel,
            primary: {
              label: "Create workbook",
              slot: "import-create",
              disabled:
                isBlocked ||
                !picks!.name.trim() ||
                keptTables(state.plan, picks!.leftOut) === 0,
              onClick: () => {
                session.handOver();
                onCreate(buildChoices(state.plan, picks!), state.importId);
              },
            },
          }
        : {
            variant: "form",
            secondary: cancel,
            ...(state.phase === "failed" && state.retry
              ? {
                  actions: state.other
                    ? [
                        another,
                        {
                          label: "Stop the other import",
                          slot: "import-stop-other",
                          onClick: () => void session.stopOther(),
                        },
                      ]
                    : [another],
                  primary: {
                    label: state.stopping ? "Stopping…" : "Try again",
                    slot: "import-retry",
                    disabled: state.stopping,
                    onClick: () => void session.retry(),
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
        else if (session.busy()) {
          askedFrom.current = document.activeElement as HTMLElement | null;
          setAsking(true);
        } else close();
      }}
    >
      <DialogShell
        {...footer}
        size="xl"
        title={state.phase === "choose" ? "Import a file" : state.fileName}
        description={
          plan
            ? `${plural(plan.sheets.count, "sheet")} read. Nothing is made until you press Create.`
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
              state.phase === "sending" || state.phase === "reading"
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
                .xlsx, .xlsm or .csv, at most 200 MiB.
              </p>
            </div>
          )}
          {state.phase === "choose" && state.problem && (
            <p role="alert" className="text-sm text-destructive">
              {state.problem}
            </p>
          )}
          {state.phase === "failed" && (
            <p role="alert" className="text-sm break-words text-destructive">
              {state.message}
            </p>
          )}
          {state.phase === "failed" && state.other && (
            <p className="text-sm">
              The other import may be open in another tab. Stopping it loses it.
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
                      {liftable
                        ? "Create workbook is off while what is brought in is over a limit. Switch off tables, or make the file smaller in Excel and import again."
                        : "Create workbook is off because the file is over a limit. Make it smaller in Excel and import again."}
                    </p>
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
      {asking && (
        <Dialog open onOpenChange={() => setAsking(false)}>
          <DialogShell
            size="sm"
            variant="destructive"
            title="Stop the import?"
            description="The file is not imported yet. Closing stops the import and Atlas forgets the file."
            data-slot="import-ask"
            onCloseAutoFocus={(event) => {
              // "Stop import" closes the window too; that one says where focus goes.
              const from = askedFrom.current;
              if (!from) return;
              event.preventDefault();
              (from.isConnected ? from : body.current)?.focus();
            }}
            secondary={{ label: "Keep going" }}
            primary={{ label: "Stop import", onClick: close }}
          />
        </Dialog>
      )}
    </Dialog>
  );
}
