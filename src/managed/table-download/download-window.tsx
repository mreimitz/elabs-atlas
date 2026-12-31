/**
 * DG-591: the window in which a person downloads a table or a workbook (slice 591-D2). The server
 * decides what a file may hold: every change of a choice asks for a new plan, an answer to an
 * older choice is thrown away, and no rule about columns or rows is worked out here.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Button,
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
} from "@elabs-ai/components-ui";
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import { saveBlob } from "../../io/element-picture";
import { organizationName, organizationShortName } from "../../pack/wording";
import { DialogShell } from "../../shell/dialog-shell";
import { themeName } from "../../themes/app-theme";
import { fetchTableTemplate, tableHtml } from "../../viewer/table-html";
import { tableSnapshot, tooLargeReason } from "../../viewer/table-snapshot";
import type { ManagedClient } from "../client";
import { useManagedSession } from "../session";
import { buildCsv } from "./csv-file";
import {
  DownloadChangedError,
  downloadErrorText,
  downloadSource,
  requestOf,
  runDownload,
  type DownloadKind,
  type DownloadProgress,
} from "./download-client";
import {
  countOf,
  factsSentence,
  leftOutSentence,
  namesOnlySentence,
  type DownloadPlan,
  type DownloadRows,
} from "./download-model";
import { DownloadPreview } from "./download-preview";
import { shownView } from "./download-store";
import {
  droppedSentence,
  printLayout,
  printRefusal,
  printTables,
} from "./print-page";
import { buildXlsx, cutColumns } from "./xlsx-file";

type Format = DownloadPlan["format"];
type Columns = DownloadPlan["columns"];
type Audience = DownloadPlan["audience"];

const FORMATS: readonly (readonly [Format, string, string])[] = [
  [
    "html",
    "Interactive page",
    "One file that opens in any browser. Search, sort and filter work, nothing can be changed",
  ],
  [
    "xlsx",
    "Excel workbook",
    "One sheet per table, values as they are today, and a sheet that explains the columns",
  ],
  ["csv", "CSV", "One table as plain text, for other programs"],
  [
    "pdf",
    "PDF",
    "For printing and for sending. Long tables continue on the next pages",
  ],
];
const COLUMNS: readonly (readonly [Columns, string])[] = [
  ["view", "As the view shows them"],
  ["all", "All columns"],
];
const AUDIENCES: readonly (readonly [Audience, string])[] = [
  ["internal", "People in our organization"],
  ["customer", "A customer"],
];

function Choices<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string, string?])[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-body font-medium">
        {label}
      </span>
      <RadioGroup
        value={value}
        onValueChange={(next) => onChange(next as T)}
        aria-labelledby={id}
        disabled={disabled}
        className="flex flex-col gap-1.5"
      >
        {options.map(([option, name, hint]) => (
          <div key={option} className="flex items-start gap-2">
            <RadioGroupItem
              id={`${id}-${option}`}
              value={option}
              data-download-choice={option}
              className="mt-0.5"
            />
            <Label
              htmlFor={`${id}-${option}`}
              className="flex flex-col items-start gap-0.5 font-normal"
            >
              <span className="text-body text-foreground">{name}</span>
              {hint ? (
                <span className="text-caption text-muted-foreground">
                  {hint}
                </span>
              ) : null}
            </Label>
          </div>
        ))}
      </RadioGroup>
    </div>
  );
}

interface Planned {
  readonly key: string;
  readonly plan?: DownloadPlan;
  readonly rows?: DownloadRows;
  readonly error?: string;
}

interface Message {
  readonly text: string;
  readonly problem?: boolean;
  readonly offerExcel?: boolean;
}

class TooLargeError extends Error {}

/** All rows drop other columns from the paper than the first page did. */
class PaperChangedError extends Error {
  constructor(readonly sentence: string) {
    super(
      "Longer text further down changes what fits the paper, so nothing was printed. Check what is listed and download again.",
    );
  }
}

export function DownloadWindow({
  client,
  kind,
  id,
  opener,
  onClose,
}: {
  client: ManagedClient;
  kind: DownloadKind;
  id: string;
  opener: HTMLElement | null;
  onClose: () => void;
}) {
  const me = useManagedSession()?.subject.displayName;
  const source = useMemo(
    () => downloadSource(client, kind, id),
    [client, kind, id],
  );
  const [view] = useState(() => (kind === "table" ? shownView(id) : undefined));
  const [format, setFormat] = useState<Format>("html");
  const [columns, setColumns] = useState<Columns>("view");
  const [audience, setAudience] = useState<Audience>("internal");
  const [again, setAgain] = useState(0);
  const [planned, setPlanned] = useState<Planned | null>(null);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  // The columns all rows leave off the paper, once a print has read them; by choice.
  const [paper, setPaper] = useState<{ key: string; sentence: string } | null>(
    null,
  );
  const running = useRef<AbortController | null>(null);
  const choice = requestOf(kind, {
    format,
    columns,
    audience,
    ...(view ? { view } : {}),
  });
  const key = `${JSON.stringify(choice)}#${again}`;
  // An answer to an older choice is never shown.
  const current = planned?.key === key ? planned : null;
  const plan = current?.plan;

  useEffect(() => {
    const controller = new AbortController();
    const show = (next: Planned) => {
      if (!controller.signal.aborted) setPlanned(next);
    };
    void (async () => {
      let answered: DownloadPlan | undefined;
      try {
        answered = await source.plan(choice, controller.signal);
        show({ key, plan: answered });
        const first: Record<string, DownloadRows[string]> = {};
        for (const table of answered.tables) {
          if (controller.signal.aborted) return;
          first[table.id] = (
            await source.rows(table.id, choice, controller.signal)
          ).rows;
        }
        show({ key, plan: answered, rows: first });
      } catch (error) {
        show({
          key,
          ...(answered ? { plan: answered } : {}),
          error: downloadErrorText(error),
        });
      }
    })();
    return () => controller.abort();
    // `key` holds all of `choice`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key]);

  useEffect(() => () => running.current?.abort(), []);

  const busy = progress !== null;
  const nothing = !plan
    ? null
    : plan.tables.length === 0
      ? "This workbook holds no table you can open, so there is nothing to download."
      : plan.tables.every((table) => table.columns.length === 0)
        ? "No column may go into this file, so there is nothing to download."
        : null;
  const refusal =
    plan && format === "pdf" && !nothing ? printRefusal(plan) : null;
  const dropped =
    plan && current?.rows && format === "pdf" && !nothing
      ? paper?.key === key
        ? paper.sentence
        : droppedSentence(printLayout(plan, current.rows))
      : null;
  // A PDF's dropped columns are named before it is printed, which needs the first rows.
  const measuring = format === "pdf" && !current?.rows;
  const choose =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setMessage(null);
      set(value);
    };

  async function download() {
    if (!plan || running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setMessage(null);
    try {
      const done = await runDownload({
        source,
        plan,
        choice,
        signal: controller.signal,
        onProgress: (next) => {
          if (running.current === controller) setProgress(next);
        },
        make: async (made, rows) => {
          const name = made.fileName;
          if (made.format === "pdf") {
            const tooMany = printRefusal(made);
            if (tooMany) throw new Error(tooMany);
            const all = droppedSentence(printLayout(made, rows));
            if (all && all !== dropped) throw new PaperChangedError(all);
            return () => printTables(made, rows, { me });
          }
          if (made.format === "csv") {
            const blob = buildCsv(made, rows);
            return () => saveBlob(blob, name);
          }
          if (made.format === "xlsx") {
            const blob = await buildXlsx(made, rows, { me });
            return () => saveBlob(blob, name);
          }
          const theme = themeName(resolveThemeIsDark() ? "dark" : "light");
          const tooLarge = tooLargeReason(
            tableSnapshot(made, rows, theme, { me }),
          );
          if (tooLarge) throw new TooLargeError(tooLarge);
          const template = await fetchTableTemplate().catch(() => {
            throw new Error(
              "The interactive page could not be prepared, so no file was made. Try again.",
            );
          });
          const html = await tableHtml(made, rows, theme, template, {
            me,
            organization: {
              name: organizationName,
              shortName: organizationShortName,
            },
          });
          return () => saveBlob(new Blob([html], { type: "text/html" }), name);
        },
      });
      const cut =
        done.plan.format === "xlsx" ? cutColumns(done.plan, done.rows) : [];
      setMessage({
        text:
          done.plan.format === "pdf"
            ? "The print dialog was opened. Choose Save as PDF there."
            : `Downloaded ${done.plan.fileName}.${
                cut.length
                  ? ` Excel holds 32,767 characters a cell, so longer text was cut in: ${cut.join(", ")}.`
                  : ""
              }`,
      });
    } catch (error) {
      if (controller.signal.aborted && (error as Error)?.name === "AbortError")
        setMessage({ text: "Cancelled. No file was made." });
      else {
        setMessage({
          text: downloadErrorText(error),
          problem: true,
          offerExcel: error instanceof TooLargeError,
        });
        if (error instanceof PaperChangedError)
          setPaper({ key, sentence: error.sentence });
        // The new state of the table is asked for and shown.
        if (error instanceof DownloadChangedError) setAgain((n) => n + 1);
      }
    } finally {
      running.current = null;
      setProgress(null);
    }
  }

  const status = progress
    ? progress.stage === "rows"
      ? `Reading rows: ${countOf(progress.read, "row")} of ${progress.of.toLocaleString("en")}.`
      : "Making the file."
    : (message?.text ??
      current?.error ??
      nothing ??
      refusal ??
      (!current
        ? "Looking what goes into the file."
        : measuring
          ? "Checking what fits on the page."
          : ""));
  const problem = !progress && (message?.problem || Boolean(current?.error));
  const leftOut = plan ? leftOutSentence(plan) : null;
  const namesOnly = plan ? namesOnlySentence(plan) : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogShell
        size="xl"
        title={`Download ${kind}`}
        data-slot="download-window"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener?.focus();
        }}
        primary={{
          label: "Download",
          slot: "download-go",
          busy,
          disabled:
            busy || !plan || measuring || Boolean(nothing) || Boolean(refusal),
          onClick: () => void download(),
        }}
        secondary={{
          label: busy ? "Cancel" : "Close",
          slot: "download-cancel",
          closes: !busy,
          onClick: () => running.current?.abort(),
        }}
        footerStart={
          <p className="m-0 text-caption text-muted-foreground">
            The file leaves Atlas: who opens it is not checked. Atlas notes that
            you downloaded it.
          </p>
        }
      >
        <div className="flex flex-col gap-4 md:flex-row">
          <div className="flex shrink-0 flex-col gap-4 md:w-72">
            <Choices
              label="Format"
              value={format}
              options={FORMATS.filter(
                ([value]) => kind === "table" || value !== "csv",
              )}
              disabled={busy}
              onChange={choose(setFormat)}
            />
            <Choices
              label="Columns"
              value={columns}
              options={COLUMNS}
              disabled={busy}
              onChange={choose(setColumns)}
            />
            <Choices
              label="For"
              value={audience}
              options={AUDIENCES}
              disabled={busy}
              onChange={choose(setAudience)}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p
              role="status"
              aria-live="polite"
              data-slot="download-status"
              className={`m-0 text-body ${problem ? "text-destructive" : ""}`}
            >
              {status}
            </p>
            {message?.offerExcel ? (
              <Button
                variant="secondary"
                className="self-start"
                onClick={() => choose(setFormat)("xlsx")}
              >
                Download as Excel
              </Button>
            ) : null}
            {plan && !nothing ? (
              <div data-slot="download-facts" className="flex flex-col gap-1">
                <p className="m-0 text-caption">{factsSentence(plan)}</p>
                {[leftOut, namesOnly, dropped].map((line) =>
                  line ? (
                    <p key={line} className="m-0 text-caption">
                      {line}
                    </p>
                  ) : null,
                )}
              </div>
            ) : null}
            {plan && current?.rows && !nothing ? (
              <DownloadPreview
                key={current.key}
                plan={plan}
                rows={current.rows}
                me={me}
              />
            ) : null}
          </div>
        </div>
      </DialogShell>
    </Dialog>
  );
}
