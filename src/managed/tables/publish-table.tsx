/**
 * DG-588: the part of the publish dialogs that is about a table or a workbook: how its rows go into Public (the
 * table itself, or a fixed copy), who may change them there, and one question for each table it
 * shows that the new readers may not open. No question is answered beforehand, except as it was
 * for the version published now. The server decides what may be asked and answered
 * (`GET …/publish-plan`); this only shows it, and the request waits until every question has an
 * answer.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { X } from "lucide-react";
import { parse } from "yaml";
import {
  Button,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@elabs-ai/components-ui";
import type { RowRight } from "../../spec/table-define.mjs";
import {
  isAbort,
  managedErrorMessage,
  type CreateProposalInput,
  type SourceAnswer,
} from "../client";
import type { ManagedDocument, ManagedRevision } from "../guards";
import { PeoplePicker } from "../people-picker";
import { KindIcon } from "../publish-steps";
import { PUBLISH_TABLE_LABELS as L } from "./labels";
import {
  fetchPublishPlan,
  readTableDefinition,
  searchTablePeople,
  type ColumnNote,
  type PublishPlan,
  type PublishSource,
  type PublishWay,
} from "./table-client";
import { usePersonSearch } from "./table-cell-picker";
import { fixedDay } from "./table-public-marks";
import { headForReview } from "./table-view-save";

interface Chosen {
  readonly id: string;
  /** Null for a person chosen before, whose name the table does not hold. */
  readonly name: string | null;
}

interface Rights {
  readonly rows: RowRight;
  readonly people: readonly Chosen[];
}

const RIGHTS: readonly RowRight[] = ["owners", "chosen", "readers"];

/** Who may change the rows by the table's own text; null when it does not say. */
export function rowRightsOf(yaml: string): Rights | null {
  let rows: unknown;
  try {
    rows = (parse(yaml) as { rows?: unknown } | null)?.rows;
  } catch {
    return null;
  }
  if (rows === null || typeof rows !== "object") return null;
  const { change, people } = rows as { change?: unknown; people?: unknown };
  const right = ([...RIGHTS, "contributors"] as const).find(
    (one) => one === change,
  );
  if (!right) return null;
  return {
    rows: right,
    people: (Array.isArray(people) ? people : [])
      .filter((id): id is string => typeof id === "string")
      .map((id) => ({ id, name: null })),
  };
}

interface Question {
  readonly source: PublishSource;
  /** The table that shows it. */
  readonly shownBy: string;
}

/**
 * The questions to answer now: the table's own, and those of a table that goes along with it.
 * `waiting` names a table that goes along whose questions are not read yet.
 */
export function openQuestions(
  plan: PublishPlan,
  answers: Readonly<Record<string, SourceAnswer>>,
  more: Readonly<Record<string, PublishPlan>>,
): { readonly questions: readonly Question[]; readonly waiting: string[] } {
  const questions: Question[] = [];
  const waiting: string[] = [];
  const seen = new Set([plan.documentId]);
  const queue = [plan];
  for (let next = queue.shift(); next; next = queue.shift())
    for (const source of next.sources) {
      if (seen.has(source.documentId)) continue;
      seen.add(source.documentId);
      questions.push({ source, shownBy: next.title });
      if (answers[source.documentId] !== "publish") continue;
      const along = more[source.documentId];
      if (along) queue.push(along);
      else waiting.push(source.documentId);
    }
  return { questions, waiting };
}

export interface PublishTable {
  /** What the dialog says instead of its hint while a question is open. */
  readonly missing: string | null;
  readonly ready: boolean;
  /** The head to send and what the request says about the rows; saves the row rights first. */
  readonly prepare: () => Promise<{
    readonly head: ManagedRevision;
    readonly said: Pick<CreateProposalInput, "rows" | "sourceAnswers">;
  }>;
  readonly section: PublishTableSectionProps;
}

/**
 * The state of the table part; null for every other kind of document. A workbook goes as one:
 * its tables keep who may change their rows, and only tables outside it are asked about.
 */
export function usePublishTable({
  open,
  document,
  head,
  me,
}: {
  readonly open: boolean;
  readonly document: ManagedDocument;
  readonly head: ManagedRevision;
  readonly me: string | null;
}): PublishTable | null {
  const isBook = document.kind === "workbook";
  const isTable = isBook || document.kind === "table";
  const [plan, setPlan] = useState<PublishPlan | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [way, setWay] = useState<PublishWay | null>(null);
  const [answers, setAnswers] = useState<Record<string, SourceAnswer>>({});
  const [more, setMore] = useState<Record<string, PublishPlan>>({});
  const [rights, setRights] = useState<Rights | null>(null);

  useEffect(() => {
    if (!open || !isTable) return;
    const controller = new AbortController();
    setPlan(null);
    setFailure(null);
    setAnswers({});
    setMore({});
    fetchPublishPlan(document.id, { signal: controller.signal }).then(
      (read) => {
        if (controller.signal.aborted) return;
        setPlan(read);
        // The table itself cannot go while it holds private answers.
        setWay(
          read.privateAnswers > 0 && read.ways.includes("copy")
            ? "copy"
            : read.way,
        );
        setAnswers(answeredBefore(read));
      },
      (caught: unknown) => {
        if (!controller.signal.aborted && !isAbort(caught))
          setFailure(managedErrorMessage(caught) || L.failed);
      },
    );
    return () => controller.abort();
  }, [open, isTable, document.id, attempt]);

  useEffect(() => {
    if (open && isTable)
      setRights(rowRightsOf(head.yaml) ?? { rows: "owners", people: [] });
    // Only when the dialog opens: a later head is the one this dialog saves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isTable, document.id]);

  const asked = useMemo(
    () =>
      plan
        ? openQuestions(plan, answers, more)
        : { questions: [], waiting: [] },
    [plan, answers, more],
  );
  // A table that goes along brings its own questions.
  const waiting = asked.waiting.join(" ");
  useEffect(() => {
    if (!open || waiting === "") return;
    const controller = new AbortController();
    for (const id of waiting.split(" "))
      fetchPublishPlan(id, { signal: controller.signal }).then(
        (read) => {
          if (controller.signal.aborted) return;
          setMore((held) => ({ ...held, [id]: read }));
          setAnswers((held) => ({ ...answeredBefore(read), ...held }));
        },
        (caught: unknown) => {
          if (!controller.signal.aborted && !isAbort(caught))
            setFailure(managedErrorMessage(caught) || L.failed);
        },
      );
    return () => controller.abort();
  }, [open, waiting]);

  if (!isTable) return null;
  const open_ = asked.questions.find(
    ({ source }) => answers[source.documentId] === undefined,
  );
  return {
    missing: open_ ? L.first(open_.source.title ?? L.closedTable) : null,
    ready:
      plan !== null &&
      failure === null &&
      !open_ &&
      asked.waiting.length === 0 &&
      !(way === "move" && plan.privateAnswers > 0),
    prepare: async () => ({
      head: await headForReview(
        document.id,
        way === "move" && rights && !isBook
          ? [
              {
                op: "setRights",
                rows: rights.rows,
                ...(rights.rows === "chosen"
                  ? { people: rights.people.map(({ id }) => id) }
                  : {}),
              },
            ]
          : [],
        me,
        isBook ? "" : L.rightsSaved,
      ),
      said: {
        ...(way ? { rows: way } : {}),
        ...(asked.questions.length
          ? {
              sourceAnswers: asked.questions.map(({ source }) => ({
                source: source.documentId,
                answer: answers[source.documentId]!,
              })),
            }
          : {}),
      },
    }),
    section: {
      document,
      yaml: head.yaml,
      mine: document.ownerId === me,
      plan,
      failure,
      onRetry: () => setAttempt((n) => n + 1),
      way,
      onWay: setWay,
      rights,
      onRights: setRights,
      questions: asked.questions,
      answers,
      onAnswer: (id, answer) =>
        setAnswers((held) => ({ ...held, [id]: answer })),
    },
  };
}

/** The answers of the version published now, where they may still be given. */
const answeredBefore = (plan: PublishPlan): Record<string, SourceAnswer> =>
  Object.fromEntries(
    plan.sources.flatMap(({ documentId, before, answers }) =>
      before && answers.includes(before) ? [[documentId, before]] : [],
    ),
  );

interface PublishTableSectionProps {
  readonly document: ManagedDocument;
  readonly yaml: string;
  readonly mine: boolean;
  readonly plan: PublishPlan | null;
  readonly failure: string | null;
  readonly onRetry: () => void;
  readonly way: PublishWay | null;
  readonly onWay: (way: PublishWay) => void;
  readonly rights: Rights | null;
  readonly onRights: (rights: Rights) => void;
  readonly questions: readonly Question[];
  readonly answers: Readonly<Record<string, SourceAnswer>>;
  readonly onAnswer: (documentId: string, answer: SourceAnswer) => void;
}

/** One choice of a group: a card with what it is and, in a quieter line, what it means. */
function Choice({
  value,
  title,
  hint,
  notes = [],
  disabled,
}: {
  readonly value: string;
  readonly title: string;
  readonly hint: string;
  /** Sentences on what this choice leaves empty, read out with the hint. */
  readonly notes?: readonly ColumnNote[];
  readonly disabled?: boolean;
}) {
  const id = useId();
  return (
    <Label
      htmlFor={id}
      data-choice={value}
      className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal has-data-[state=checked]:border-foreground has-disabled:cursor-default"
    >
      <RadioGroupItem
        value={value}
        id={id}
        disabled={disabled}
        aria-describedby={`${id}-hint${notes.length ? ` ${id}-notes` : ""}`}
        className="mt-0.5"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </span>
        {notes.length > 0 ? (
          <span
            id={`${id}-notes`}
            data-slot="publish-table-notes"
            className="mt-1 flex flex-col gap-1 text-xs"
          >
            {notes.map(({ message }) => (
              <span key={message}>{message}</span>
            ))}
          </span>
        ) : null}
      </span>
    </Label>
  );
}

/** The table, how its rows go, who may change them, and the open questions. */
export function PublishTableSection({
  document,
  yaml,
  mine,
  plan,
  failure,
  onRetry,
  way,
  onWay,
  rights,
  onRights,
  questions,
  answers,
  onAnswer,
}: PublishTableSectionProps) {
  const book = document.kind === "workbook";
  const hidden = useMemo(() => {
    const table = book ? null : readTableDefinition(yaml);
    if (!table?.views.length) return [];
    return table.columns
      .filter(({ key }) =>
        table.views.every((view) => view.hidden?.includes(key)),
      )
      .map(({ label }) => label);
  }, [yaml, book]);
  if (failure)
    return (
      <div
        role="alert"
        data-slot="publish-table-failed"
        className="flex flex-wrap items-center gap-3 text-sm"
      >
        <span className="text-destructive-text">{failure}</span>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          {L.retry}
        </Button>
      </div>
    );
  if (!plan)
    return (
      <Text variant="meta" tone="muted" role="status">
        {L.loading}
      </Text>
    );
  const held = plan.privateAnswers;
  return (
    <div data-slot="publish-table" className="flex shrink-0 flex-col gap-4">
      <div className="flex gap-3 text-sm">
        <KindIcon
          kind={document.kind}
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <div className="min-w-0">
          <b className="font-semibold">{document.title}</b>
          <p className="text-muted-foreground">
            {plan.tables !== null
              ? L.book(plan.tables, plan.rowCount)
              : plan.way === null
                ? L.carried
                : L.rows(plan.rowCount)}
          </p>
          {plan.gone > 0 ? (
            <p data-slot="publish-table-gone">{L.gone(plan.gone)}</p>
          ) : null}
          {hidden.length > 0 ? (
            <p
              data-slot="publish-table-hidden"
              className="text-muted-foreground"
            >
              {L.hidden(hidden)}
            </p>
          ) : null}
        </div>
      </div>
      {plan.ways.length > 1 ? (
        <RadioGroup
          aria-label={L.ways}
          data-slot="publish-table-way"
          value={way ?? ""}
          onValueChange={(value) => onWay(value as PublishWay)}
          className="grid gap-2 sm:grid-cols-2"
        >
          <Choice
            value="move"
            title={L.way.move(book)}
            hint={held ? L.heldBack(held) : L.wayHint.move(book)}
            disabled={held > 0}
          />
          <Choice
            value="copy"
            title={L.way.copy}
            hint={
              held ? `${L.wayHint.copy}. ${L.leftBehind(held)}` : L.wayHint.copy
            }
          />
        </RadioGroup>
      ) : null}
      {way === "move" && rights && !book ? (
        <RowRights
          tableId={document.id}
          mine={mine}
          rights={rights}
          onRights={onRights}
        />
      ) : null}
      {questions.map(({ source, shownBy }) => (
        <SourceQuestion
          key={source.documentId}
          source={source}
          shownBy={shownBy}
          answer={answers[source.documentId] ?? null}
          onAnswer={(answer) => onAnswer(source.documentId, answer)}
        />
      ))}
    </div>
  );
}

function SourceQuestion({
  source,
  shownBy,
  answer,
  onAnswer,
}: {
  readonly source: PublishSource;
  readonly shownBy: string;
  readonly answer: SourceAnswer | null;
  readonly onAnswer: (answer: SourceAnswer) => void;
}) {
  const id = useId();
  const numbers = source.kind === "numbers";
  const name = source.title ?? L.closedTable;
  return (
    <section
      data-slot="publish-table-source"
      data-source={source.documentId}
      className="flex flex-col gap-2"
    >
      <p id={id} className="text-sm">
        {L.asks(shownBy, source.columns, source.title, numbers)}
      </p>
      {source.notShown ? (
        <p
          id={`${id}-not-shown`}
          data-slot="publish-table-not-shown"
          className="text-xs text-muted-foreground"
        >
          {source.notShown}
        </p>
      ) : null}
      <RadioGroup
        aria-labelledby={id}
        aria-describedby={source.notShown ? `${id}-not-shown` : undefined}
        value={answer ?? ""}
        onValueChange={(value) => onAnswer(value as SourceAnswer)}
        className="flex flex-col gap-2"
      >
        {source.answers.map((one) =>
          one === "show" ? (
            <Choice
              key={one}
              value={one}
              title={L.answer.show(numbers, fixedDay(source.asOf))}
              hint={L.answerHint.show(
                numbers,
                source.usedRows,
                source.shownColumns,
              )}
              notes={source.notes}
            />
          ) : one === "publish" ? (
            <Choice
              key={one}
              value={one}
              title={L.answer.publish(name)}
              hint={L.answerHint.publish(source.rowCount, source.sourceColumns)}
            />
          ) : (
            <Choice
              key={one}
              value={one}
              title={L.answer["leave-out"](source.columns)}
              hint={L.answerHint["leave-out"]}
            />
          ),
        )}
      </RadioGroup>
    </section>
  );
}

function RowRights({
  tableId,
  mine,
  rights,
  onRights,
}: {
  readonly tableId: string;
  readonly mine: boolean;
  readonly rights: Rights;
  readonly onRights: (rights: Rights) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const { phase, people } = usePersonSearch(text, (q, signal) =>
    searchTablePeople(tableId, q, { signal }),
  );
  const offered: readonly RowRight[] =
    rights.rows === "contributors" ? ["contributors", ...RIGHTS] : RIGHTS;
  const named = rights.people.filter(({ name }) => name !== null);
  const before = rights.people.length - named.length;
  const status = {
    short: text.trim() === "" ? "" : L.peopleHint,
    searching: L.peopleSearching,
    found: people.length ? "" : L.peopleNone,
    failed: L.peopleFailed,
    limited: L.peopleFailed,
  }[phase];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span id={id}>{L.changedBy}</span>
        <Select
          value={rights.rows}
          onValueChange={(value) =>
            onRights({ ...rights, rows: value as RowRight })
          }
        >
          <SelectTrigger
            aria-labelledby={id}
            data-slot="publish-table-rights"
            className="w-auto"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {offered.map((one) => (
              <SelectItem key={one} value={one}>
                {L.rights[one](mine)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {rights.rows === "chosen" ? (
        <>
          <PeoplePicker
            label={L.people}
            placeholder={L.peopleHint}
            value={text}
            onValueChange={setText}
            options={people.map((person) => ({
              key: person.id,
              subjectId: person.id,
              name: person.displayName,
              ...(person.email ? { detail: person.email } : {}),
              state: rights.people.some(({ id: one }) => one === person.id)
                ? L.chosen
                : null,
            }))}
            listLabel={L.peopleFound}
            status={status}
            slot="publish-table-people"
            onPick={(key) => {
              const person = people.find((one) => one.id === key);
              if (!person) return;
              onRights({
                ...rights,
                people: [
                  ...rights.people,
                  { id: person.id, name: person.displayName },
                ],
              });
              setText("");
            }}
          />
          {named.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {named.map((person) => (
                <li
                  key={person.id}
                  className="flex items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-sm"
                >
                  {person.name}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={L.remove(person.name!)}
                    onClick={() =>
                      onRights({
                        ...rights,
                        people: rights.people.filter(
                          ({ id: one }) => one !== person.id,
                        ),
                      })
                    }
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {before > 0 ? (
            <Text variant="meta" tone="muted">
              {L.chosenBefore(before)}
            </Text>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
