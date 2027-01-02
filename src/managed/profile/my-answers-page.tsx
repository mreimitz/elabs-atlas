/**
 * DG-615 milestone 3: My answers, in Settings → Personal beside the person's other own things.
 * Lists the person's form answers by table (title, count, each answer as a compact row), lets
 * them download a copy (always available) and erase selected answers or all of them. Erasing
 * goes through a dialog that shows the dry-run counts first. While the server switch is off the
 * erase controls are disabled with one line; list and download keep working. While it is on,
 * "Erase all" is there for everyone, also with an empty list, and the page says how long deleted
 * answers can be kept (DG-590): whether any are never shows here.
 */
import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import {
  Button,
  Checkbox,
  DialogSection,
  StatePanel,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import {
  answersClient,
  type AnswersClient,
  type AnswerTable,
  type ErasureSwitch,
} from "../answers-client";
import { isAbort } from "../client";
import { LoadFailure } from "../load-failure";
import { formatWhen } from "../session";
import { EraseAnswersDialog } from "./erase-answers-dialog";
import {
  ANSWERS_LABELS,
  answerKey,
  answersErrorMessage,
  cellText,
  downloadMyAnswers,
  eraseState,
  eraseBodies,
  loadNextPage,
  previewBodies,
  splitBody,
  saveJson,
  selectedBody,
  selectedCount,
  toggleAnswer,
  totalAnswers,
  type Selection,
} from "./my-answers-model";

/** One table's answers: title and count, then a compact row per answer. */
export function AnswerTableList({
  table,
  selection,
  disabled,
  onToggle,
}: {
  table: AnswerTable;
  selection: Selection;
  disabled: boolean;
  onToggle: (key: string, on: boolean) => void;
}) {
  return (
    <section
      data-slot="my-answers-table"
      aria-label={table.title}
      className="flex flex-col gap-1"
    >
      <div className="flex items-baseline gap-2">
        <Text as="span" className="font-medium">
          {table.title}
        </Text>
        <Text as="span" variant="meta" tone="muted">
          {ANSWERS_LABELS.tableCount(table.answers.length)}
        </Text>
      </div>
      <ul className="flex flex-col divide-y divide-border">
        {table.answers.map((answer) => {
          const key = answerKey(table.tableId, answer.rowId);
          const when = formatWhen(answer.answeredAt);
          return (
            <li
              key={answer.rowId}
              data-slot="my-answer"
              className="flex items-start gap-3 py-2"
            >
              <Checkbox
                aria-label={ANSWERS_LABELS.selectAnswer(when)}
                checked={selection.has(key)}
                disabled={disabled}
                onCheckedChange={(next) => onToggle(key, next === true)}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Text as="span" variant="meta" tone="muted">
                    <time dateTime={answer.answeredAt}>{when}</time>
                  </Text>
                  {answer.private ? (
                    <Text as="span" variant="meta" tone="muted">
                      {ANSWERS_LABELS.private}
                    </Text>
                  ) : null}
                  {answer.changed ? (
                    <Text as="span" variant="meta" tone="muted">
                      {ANSWERS_LABELS.changed}
                    </Text>
                  ) : null}
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-sm">
                  {table.columns.map((column) => (
                    <div key={column.key} className="contents">
                      <dt className="text-muted-foreground">{column.label}</dt>
                      <dd className="min-w-0 break-words">
                        {cellText(answer.cells[column.key])}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      erasure: ErasureSwitch;
      deletedKeptDays: number;
      tables: AnswerTable[];
      nextCursor: string | null;
    };

export function MyAnswersView({
  state,
  selection,
  paused,
  downloading,
  onRetry,
  onDownload,
  onErase,
  onToggle,
  onMore,
  children,
}: {
  state: State;
  selection: Selection;
  paused: boolean;
  downloading: boolean;
  onRetry: () => void;
  onDownload: () => void;
  onErase: (which: "selected" | "all") => void;
  onToggle: (key: string, on: boolean) => void;
  onMore: () => void;
  /** The erase dialog, drawn inside the section. */
  children?: React.ReactNode;
}) {
  const ready = state.status === "ready" ? state : null;
  const erase = eraseState(ready?.erasure ?? null);
  const tables = ready?.tables ?? [];
  const picked = selectedCount(tables, selection);
  const none = ready !== null && totalAnswers(tables) === 0;
  const eraseAll = (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      data-slot="my-answers-erase-all"
      className="text-destructive"
      disabled={erase.disabled || paused}
      onClick={() => onErase("all")}
    >
      {ANSWERS_LABELS.eraseAll}
    </Button>
  );
  const kept =
    ready?.erasure === "on" ? (
      <Text variant="meta" tone="muted" data-slot="my-answers-deleted-kept">
        {ANSWERS_LABELS.deletedKept(ready.deletedKeptDays)}
      </Text>
    ) : null;

  return (
    <DialogSection
      data-settings-section="my-answers"
      title={ANSWERS_LABELS.title}
      description={ANSWERS_LABELS.description}
    >
      {state.status === "loading" ? (
        <StatePanel
          kind="loading"
          size="sm"
          title={ANSWERS_LABELS.loading}
          className="min-h-0 py-4"
        />
      ) : state.status === "error" ? (
        <LoadFailure
          neutral
          message={state.message}
          onRetry={() => onRetry()}
        />
      ) : none ? (
        <div className="flex flex-col items-start gap-4">
          <Text tone="muted" data-slot="my-answers-empty">
            {ANSWERS_LABELS.empty}
          </Text>
          {kept ? eraseAll : null}
          {kept}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-slot="my-answers-download"
              disabled={downloading}
              onClick={onDownload}
            >
              <Download aria-hidden="true" />
              {downloading
                ? ANSWERS_LABELS.downloading
                : ANSWERS_LABELS.download}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-slot="my-answers-erase-selected"
              disabled={erase.disabled || paused || picked === 0}
              onClick={() => onErase("selected")}
            >
              {ANSWERS_LABELS.eraseSelected}
            </Button>
            {eraseAll}
          </div>
          {kept}
          {erase.line ? (
            <Text variant="meta" tone="muted" data-slot="my-answers-off">
              {erase.line}
            </Text>
          ) : null}
          {tables.map((table) => (
            <AnswerTableList
              key={table.tableId}
              table={table}
              selection={selection}
              disabled={erase.disabled || paused}
              onToggle={onToggle}
            />
          ))}
          {ready?.nextCursor ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="self-start"
              onClick={onMore}
            >
              {ANSWERS_LABELS.moreAnswers}
            </Button>
          ) : null}
        </div>
      )}
      {children}
    </DialogSection>
  );
}

export function MyAnswersSection({
  client = answersClient(),
  paused = false,
  save = saveJson,
}: {
  client?: AnswersClient;
  /** Directory-outage grace: writes are refused, so none are offered. */
  paused?: boolean;
  save?: (text: string, fileName: string) => void;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Selection>(new Set());
  const [dialog, setDialog] = useState<"selected" | "all" | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    setState({ status: "loading" });
    setSelection(new Set());
    client.listMine({ signal: request.signal }).then(
      (page) => {
        if (!request.signal.aborted) setState({ status: "ready", ...page });
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setState({ status: "error", message: answersErrorMessage(error) });
      },
    );
    return () => request.abort();
  }, [client, attempt]);

  const more = useCallback(async () => {
    if (state.status !== "ready") return;
    try {
      const next = await loadNextPage(client, state);
      if (next)
        setState((now) => (now.status === "ready" ? { ...now, ...next } : now));
    } catch (error) {
      toast.error(answersErrorMessage(error));
    }
  }, [client, state]);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadMyAnswers(client, save);
    } catch (error) {
      toast.error(ANSWERS_LABELS.downloadFailed, {
        description: answersErrorMessage(error),
      });
    } finally {
      setDownloading(false);
    }
  };

  const ready = state.status === "ready" ? state : null;
  const tables = ready?.tables ?? [];
  const picked = selectedCount(tables, selection);
  const body =
    dialog === "all"
      ? ({ all: true } as const)
      : selectedBody(tables, selection);

  const bodies = body ? splitBody(body) : [];

  return (
    <MyAnswersView
      state={state}
      selection={selection}
      paused={paused}
      downloading={downloading}
      onRetry={() => setAttempt((n) => n + 1)}
      onDownload={() => void download()}
      onErase={setDialog}
      onToggle={(key, on) =>
        setSelection((held) => toggleAnswer(held, key, on))
      }
      onMore={() => void more()}
    >
      <EraseAnswersDialog
        open={dialog !== null && body !== null}
        title={
          dialog === "all"
            ? ANSWERS_LABELS.dialogAllTitle
            : ANSWERS_LABELS.dialogTitle(picked)
        }
        all={dialog === "all"}
        preview={() => previewBodies(client, bodies)}
        run={() => eraseBodies(client, bodies)}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        onDone={() => setAttempt((n) => n + 1)}
      />
    </MyAnswersView>
  );
}
