/**
 * DG-499: Administration › Audit. An administrator reads the audit record through Atlas itself:
 * a range of days and an action prefix, one table page at a time (oldest first, Next page while
 * the server has more), and Download, which pages through the same filters and saves NDJSON. The
 * server answers everyone else 404, so hiding the tab is presentation; every page read, the
 * download's included, writes an `admin.audit.read` row on the server.
 *
 * Nothing is read until the administrator selects Show: opening the tab is not reading the
 * record. Rows of the last five minutes are not exportable yet (the server clamps `to` and says
 * where it stopped, shown above the table). A row's `details` is user data: it is drawn as text
 * (React escapes it), one line, truncated, with the whole text in its title and for screen
 * readers. No CSV: a spreadsheet can run formulas written into `details` (see `audit-model.ts`).
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Download } from "lucide-react";
import {
  Button,
  DialogSection,
  Input,
  Label,
  StatePanel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  downloadBlob,
} from "@elabs-ai/components-ui";
import { isAbort, isManagedApiError, type AuditQuery } from "../client";
import { LoadFailure } from "../load-failure";
import { PageEmptyState } from "../page-grid";
import { managedClient } from "../store";
import { isLoaderTimeout, withDeadline } from "../timed-loader";
import {
  AdminUnavailable,
  adminErrorMessage,
  isAdminUnavailable,
} from "./common";
import type { AuditRecordPage } from "./guards";
import {
  AUDIT_ACTION_MAX,
  AUDIT_DOWNLOAD_LIMIT,
  AUDIT_DOWNLOAD_MAX_PAGES,
  AUDIT_FILE_TYPE,
  AUDIT_TABLE_LIMIT,
  actorLabel,
  auditFileName,
  auditQueryFrom,
  collectAuditRecords,
  compactDetails,
  defaultAuditFilters,
  ndjsonText,
  type AuditFilterField,
  type AuditFilterInput,
} from "./audit-model";

const COUNT = new Intl.NumberFormat("en");
const TIME = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : TIME.format(date);
}

export const AUDIT_LABELS = {
  title: "Audit record",
  description:
    "Who did what in Atlas, oldest first. Reading the record is recorded too: every page you show or download adds a row.",
  from: "From",
  to: "To",
  toHint: "Empty: up to now.",
  action: "Action starts with",
  actionPlaceholder: "For example admin.",
  show: "Show",
  loading: "Reading the audit record…",
  idle: "Choose a range and select Show to read the audit record.",
  empty: "No audit rows in this range.",
  until: (when: string) =>
    `Rows up to ${when}; the last five minutes are not shown yet.`,
  table: "Audit rows",
  time: "Time",
  person: "Person",
  actionColumn: "Action",
  resource: "Resource",
  details: "Details",
  page: (n: number) => `Page ${COUNT.format(n)}`,
  next: "Next page",
  nextLoading: "Loading…",
  download: "Download",
  downloadHint: `Download saves every row of the range as NDJSON, one JSON object per line, at most ${COUNT.format(AUDIT_DOWNLOAD_MAX_PAGES * AUDIT_DOWNLOAD_LIMIT)} rows.`,
  downloading: (rows: number) =>
    `Downloading… ${COUNT.format(rows)} ${rows === 1 ? "row" : "rows"} read`,
  saved: (rows: number) =>
    `Saved ${COUNT.format(rows)} ${rows === 1 ? "row" : "rows"}.`,
  more: (rows: number) =>
    `Saved the first ${COUNT.format(rows)} rows. More rows remain: narrow the range.`,
  nothing: "No audit rows in this range. Nothing was saved.",
  failed: (message: string) =>
    `The download stopped: ${message} Nothing was saved.`,
  invalid:
    "Atlas refused this range. Check that the first day is not after the last, and that the action is one line of plain text.",
  restart:
    "The list moved on since this page was read. Select Show to start again.",
} as const;

/** What a failed read says, in this tab's words. */
function auditErrorMessage(error: unknown): string {
  if (isLoaderTimeout(error)) return error.message;
  if (isManagedApiError(error) && error.code === "invalid-cursor")
    return AUDIT_LABELS.restart;
  return adminErrorMessage(error, { invalid: AUDIT_LABELS.invalid });
}

/** One table page: the filters it was read with, its cursor and its number. */
interface PageRequest {
  query: AuditQuery;
  cursor: string | null;
  number: number;
}

type TableState =
  | { status: "idle" }
  | {
      status: "loading" | "ready" | "error";
      request: PageRequest;
      /** The page on screen (the previous one while the next loads). */
      page: AuditRecordPage | null;
      error: string | null;
      unavailable: boolean;
    };

type DownloadState =
  | { status: "idle" }
  | { status: "running"; rows: number }
  | { status: "done"; rows: number; more: boolean }
  | { status: "error"; message: string };

function readPage(
  query: AuditQuery,
  cursor: string | null,
  limit: number,
  signal: AbortSignal,
): Promise<AuditRecordPage> {
  return withDeadline(
    (deadline) =>
      managedClient().listAuditRecords({
        ...query,
        cursor,
        limit,
        signal: deadline,
      }),
    { signal },
  );
}

/** Administration › Audit. Radix mounts it only while it is the shown section. */
export function AdminAuditTab() {
  const id = useId();
  const [filters, setFilters] = useState<AuditFilterInput>(() =>
    defaultAuditFilters(),
  );
  const [invalid, setInvalid] = useState<{
    field: AuditFilterField;
    error: string;
  } | null>(null);
  const [table, setTable] = useState<TableState>({ status: "idle" });
  const [download, setDownload] = useState<DownloadState>({ status: "idle" });
  const tableRequest = useRef<AbortController | null>(null);
  const downloadRequest = useRef<AbortController | null>(null);
  const tableBox = useRef<HTMLDivElement>(null);
  const focusTable = useRef(false);

  useEffect(
    () => () => {
      tableRequest.current?.abort();
      downloadRequest.current?.abort();
    },
    [],
  );

  const load = useCallback(async (request: PageRequest) => {
    tableRequest.current?.abort();
    const controller = new AbortController();
    tableRequest.current = controller;
    setTable((current) => ({
      status: "loading",
      request,
      // The previous page stays while the next one loads; a new range starts empty.
      page:
        current.status !== "idle" && request.number > 1 ? current.page : null,
      error: null,
      unavailable: false,
    }));
    try {
      const page = await readPage(
        request.query,
        request.cursor,
        AUDIT_TABLE_LIMIT,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setTable({
        status: "ready",
        request,
        page,
        error: null,
        unavailable: false,
      });
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      setTable({
        status: "error",
        request,
        page: null,
        error: auditErrorMessage(error),
        unavailable:
          isManagedApiError(error) && isAdminUnavailable(error.status),
      });
    } finally {
      if (tableRequest.current === controller) tableRequest.current = null;
    }
  }, []);

  // After Next page, the keyboard continues at the new page's table.
  useEffect(() => {
    if (table.status !== "ready" || !focusTable.current) return;
    focusTable.current = false;
    tableBox.current?.focus({ preventScroll: false });
  }, [table]);

  const query = (): AuditQuery | null => {
    const result = auditQueryFrom(filters);
    if (!result.ok) {
      setInvalid({ field: result.field, error: result.error });
      return null;
    }
    setInvalid(null);
    return result.query;
  };

  const show = (event: FormEvent) => {
    event.preventDefault();
    const next = query();
    if (next) void load({ query: next, cursor: null, number: 1 });
  };

  const save = async () => {
    const next = query();
    if (!next) return;
    downloadRequest.current?.abort();
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownload({ status: "running", rows: 0 });
    try {
      const collected = await collectAuditRecords(
        (cursor) =>
          readPage(next, cursor, AUDIT_DOWNLOAD_LIMIT, controller.signal),
        {
          onProgress: (rows) => {
            if (!controller.signal.aborted)
              setDownload({ status: "running", rows });
          },
        },
      );
      if (controller.signal.aborted) return;
      if (collected.records.length > 0)
        downloadBlob(
          new Blob([ndjsonText(collected.records)], { type: AUDIT_FILE_TYPE }),
          auditFileName(next.from, collected.to),
        );
      setDownload({
        status: "done",
        rows: collected.records.length,
        more: collected.more,
      });
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      setDownload({ status: "error", message: auditErrorMessage(error) });
    } finally {
      if (downloadRequest.current === controller)
        downloadRequest.current = null;
    }
  };

  const change =
    (field: AuditFilterField) => (event: { target: { value: string } }) => {
      setFilters((current) => ({ ...current, [field]: event.target.value }));
      if (invalid?.field === field) setInvalid(null);
    };
  const errorId = (field: AuditFilterField) => `${id}-${field}-error`;
  const fieldError = (field: AuditFilterField) =>
    invalid?.field === field ? (
      <p
        id={errorId(field)}
        role="alert"
        data-slot="admin-audit-filter-error"
        className="text-meta text-destructive"
      >
        {invalid.error}
      </p>
    ) : null;
  const described = (field: AuditFilterField, hint?: string) =>
    [hint, invalid?.field === field ? errorId(field) : null]
      .filter(Boolean)
      .join(" ") || undefined;

  const downloading = download.status === "running";
  const page = table.status === "idle" ? null : table.page;

  return (
    <DialogSection
      data-settings-section="admin-audit"
      title={AUDIT_LABELS.title}
      description={AUDIT_LABELS.description}
    >
      <form
        noValidate
        onSubmit={show}
        data-slot="admin-audit-filters"
        className="flex flex-wrap items-start gap-3"
      >
        <div className="flex w-40 flex-col gap-1.5">
          <Label htmlFor={`${id}-from`}>{AUDIT_LABELS.from}</Label>
          <Input
            id={`${id}-from`}
            name="from"
            type="date"
            required
            value={filters.from}
            aria-invalid={invalid?.field === "from" || undefined}
            aria-describedby={described("from")}
            onChange={change("from")}
          />
          {fieldError("from")}
        </div>
        <div className="flex w-40 flex-col gap-1.5">
          <Label htmlFor={`${id}-to`}>{AUDIT_LABELS.to}</Label>
          <Input
            id={`${id}-to`}
            name="to"
            type="date"
            min={filters.from || undefined}
            value={filters.to}
            aria-invalid={invalid?.field === "to" || undefined}
            aria-describedby={described("to", `${id}-to-hint`)}
            onChange={change("to")}
          />
          <Text variant="meta" tone="muted" id={`${id}-to-hint`}>
            {AUDIT_LABELS.toHint}
          </Text>
          {fieldError("to")}
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-action`}>{AUDIT_LABELS.action}</Label>
          <Input
            id={`${id}-action`}
            name="action"
            autoComplete="off"
            spellCheck={false}
            maxLength={AUDIT_ACTION_MAX}
            placeholder={AUDIT_LABELS.actionPlaceholder}
            value={filters.action}
            aria-invalid={invalid?.field === "action" || undefined}
            aria-describedby={described("action")}
            onChange={change("action")}
          />
          {fieldError("action")}
        </div>
        {/* The fields' label row: the buttons line up with the inputs, not the labels. */}
        <div className="flex flex-wrap gap-2 sm:pt-6">
          <Button
            type="submit"
            data-slot="admin-audit-show"
            disabled={table.status === "loading" && table.request.number === 1}
          >
            {AUDIT_LABELS.show}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-slot="admin-audit-download"
            disabled={downloading}
            aria-describedby={`${id}-download-hint`}
            onClick={() => void save()}
          >
            <Download aria-hidden="true" />
            {AUDIT_LABELS.download}
          </Button>
        </div>
      </form>
      <Text variant="meta" tone="muted" id={`${id}-download-hint`}>
        {AUDIT_LABELS.downloadHint}
      </Text>
      <p
        role="status"
        data-slot="admin-audit-download-status"
        data-state={download.status}
        className="text-meta text-muted-foreground empty:hidden"
      >
        {download.status === "running"
          ? AUDIT_LABELS.downloading(download.rows)
          : download.status === "done"
            ? download.rows === 0
              ? AUDIT_LABELS.nothing
              : download.more
                ? AUDIT_LABELS.more(download.rows)
                : AUDIT_LABELS.saved(download.rows)
            : download.status === "error"
              ? AUDIT_LABELS.failed(download.message)
              : ""}
      </p>
      {table.status === "idle" ? (
        <Text tone="muted" data-slot="admin-audit-idle">
          {AUDIT_LABELS.idle}
        </Text>
      ) : table.status === "error" && table.unavailable ? (
        <AdminUnavailable />
      ) : table.status === "error" ? (
        <div data-slot="admin-load-failure">
          <LoadFailure
            neutral
            message={table.error}
            onRetry={() => void load(table.request)}
          />
        </div>
      ) : page === null ? (
        <StatePanel
          kind="loading"
          title={AUDIT_LABELS.loading}
          className="min-h-0 py-8"
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <Text variant="meta" tone="muted" data-slot="admin-audit-until">
            {AUDIT_LABELS.until(formatTime(page.to))}
          </Text>
          {page.items.length === 0 ? (
            <PageEmptyState title={AUDIT_LABELS.empty} />
          ) : (
            <div
              ref={tableBox}
              tabIndex={-1}
              data-slot="admin-audit-table-box"
              className="min-w-0 rounded-sm focus-ring [&_td]:px-1.5 [&_th]:px-1.5"
            >
              <Table
                aria-label={AUDIT_LABELS.table}
                data-slot="admin-audit-table"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>{AUDIT_LABELS.time}</TableHead>
                    <TableHead>{AUDIT_LABELS.person}</TableHead>
                    <TableHead>{AUDIT_LABELS.actionColumn}</TableHead>
                    <TableHead>{AUDIT_LABELS.resource}</TableHead>
                    <TableHead>{AUDIT_LABELS.details}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((record) => {
                    const details = compactDetails(record.details);
                    return (
                      <TableRow
                        key={record.id}
                        data-slot="admin-audit-row"
                        data-action={record.action}
                      >
                        <TableCell className="whitespace-nowrap tabular-nums">
                          <time dateTime={record.createdAt}>
                            {formatTime(record.createdAt)}
                          </time>
                        </TableCell>
                        <TableCell>
                          <span
                            className="block max-w-[12rem] truncate"
                            title={actorLabel(record.actor)}
                          >
                            {actorLabel(record.actor)}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-meta">
                          {record.action}
                        </TableCell>
                        <TableCell className="font-mono text-meta">
                          <span
                            className="block max-w-[8rem] truncate"
                            title={record.resourceId}
                          >
                            {record.resourceId}
                          </span>
                        </TableCell>
                        <TableCell className="font-mono text-meta">
                          <span
                            data-slot="admin-audit-details"
                            className="block max-w-[16rem] truncate"
                            title={details}
                          >
                            {details}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Text variant="meta" tone="muted" data-slot="admin-audit-page">
              {AUDIT_LABELS.page(table.request.number)}
            </Text>
            {page.nextCursor ? (
              <Button
                type="button"
                variant="secondary"
                data-slot="admin-audit-next"
                disabled={table.status === "loading"}
                onClick={() => {
                  focusTable.current = true;
                  void load({
                    query: table.request.query,
                    cursor: page.nextCursor,
                    number: table.request.number + 1,
                  });
                }}
              >
                {table.status === "loading"
                  ? AUDIT_LABELS.nextLoading
                  : AUDIT_LABELS.next}
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </DialogSection>
  );
}
