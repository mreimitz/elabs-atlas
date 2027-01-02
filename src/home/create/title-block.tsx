/**
 * DG-580: the foot of the sheet, like the title block of a drawing: the name, and the one or two
 * choices the type has. It is equally high for every type, so Name never moves.
 */
import type { ReactNode, RefObject } from "react";
import { cn } from "@elabs-ai/components-ui";
import {
  CHART_STARTER_LABELS,
  type ChartStarterId,
} from "../../spec/chart-starters.mjs";
import { FILE_OPTION, OUTLINE_OPTION } from "../document-create-start";
import { starterGroup } from "../starters";
import {
  asksExcelAs,
  asksFor,
  chooseData,
  chooseDesign,
  chooseExcelAs,
  chooseSheet,
  dataChoices,
  describeDraft,
  designInForce,
  designOptions,
  diagramStart,
  diagramStarts,
  documentStart,
  documentStarts,
  excelAs,
  excelFile,
  fromFile,
  isCardForm,
  makesTables,
  offersExamples,
  sheetChoices,
  slideKindLabel,
  storySlideKind,
  storySlideKinds,
  storyStarter,
  tableChoices,
  tablesKeepNames,
  takesExcel,
  type Draft,
  type Loaded,
} from "./draft-model";
import {
  CELL,
  CELL_LABEL,
  ChoiceCell,
  type CellName,
  type Choice,
} from "./choice-cell";
import { CREATE_LABELS, NAME_PLACEHOLDERS, NAME_WORKBOOK } from "./labels";
import { SHEET_START, toggleTable } from "./table-draft";

export interface TitleBlockProps {
  draft: Draft;
  loaded: Loaded;
  /** Something is being created: nothing can be changed. */
  locked: boolean;
  nameRef: RefObject<HTMLInputElement | null>;
  /** `say`: what to tell someone who cannot see the picture; none while they type. */
  onChange: (draft: Draft, say?: string) => void;
  onPeek: (draft: Draft | null) => void;
  onRetryDesigns: () => void;
}

/** One choice: what it offers, and the draft each option makes. */
interface Cell {
  cell: CellName;
  label: string;
  value: string;
  current: string | null;
  choices: Choice[];
  /** Any number of the choices may be on; choosing one turns it on or off. */
  chosen?: readonly string[];
  state?: "loading" | "failed";
  pick: (id: string) => { draft: Draft; say: string };
}

const STARTER_GROUP_LABELS = {
  blank: undefined,
  template: CREATE_LABELS.templates,
  example: CREATE_LABELS.examples,
};

function cellsOf(draft: Draft, loaded: Loaded): Cell[] {
  const said = (next: Draft) => ({
    draft: next,
    say: describeDraft(next, loaded),
  });
  switch (draft.type) {
    case "diagram": {
      const start = diagramStart(draft, loaded);
      return [
        {
          cell: "start",
          label: CREATE_LABELS.start,
          value: start?.label ?? "",
          current: start?.id ?? null,
          choices: diagramStarts(draft, loaded).map((entry) => ({
            id: entry.id,
            label: entry.label,
            group: STARTER_GROUP_LABELS[starterGroup(entry)],
          })),
          state: loaded.sources === "loading" ? "loading" : undefined,
          pick: (startId) =>
            said({ ...draft, diagram: { ...draft.diagram, startId } }),
        },
      ];
    }
    case "document": {
      const start = documentStart(draft, loaded);
      const starts: Cell = {
        cell: "start",
        label: CREATE_LABELS.start,
        value: start.label,
        current: start.id,
        choices: documentStarts(draft, loaded)
          .filter((option) => !option.disabled)
          .map(({ id, label }) => ({
            id,
            label,
            group:
              id === OUTLINE_OPTION
                ? undefined
                : id === FILE_OPTION
                  ? CREATE_LABELS.importGroup
                  : CREATE_LABELS.templates,
          })),
        state: loaded.documentTemplates === "loading" ? "loading" : undefined,
        pick: (startId) =>
          said({ ...draft, document: { ...draft.document, startId } }),
      };
      return fromFile(draft, loaded)
        ? [starts, ...excelCells(draft, loaded, said)]
        : [starts, designCell("document", draft, loaded)];
    }
    case "story": {
      const kinds = storySlideKinds(draft, loaded);
      const kind = storySlideKind(draft, loaded);
      const waiting =
        loaded.designs === "loading" &&
        storyStarter(draft, loaded) === "linear-deck";
      const slides: Cell = {
        cell: "slides",
        label: CREATE_LABELS.slides,
        value: kind ? slideKindLabel(kind.id) : "",
        current: kind?.id ?? null,
        choices: kinds.map(({ id }) => ({ id, label: slideKindLabel(id) })),
        // The design says which kinds there are; until then the cell keeps its place.
        state: waiting ? "loading" : undefined,
        pick: (slideKind) =>
          said({ ...draft, story: { ...draft.story, slideKind } }),
      };
      const design = designCell("story", draft, loaded);
      return kind || waiting ? [slides, design] : [design];
    }
    case "whiteboard":
      return [];
    case "chart": {
      const { arrangement, templateId } = draft.chart;
      const data: Cell = {
        cell: "data",
        label: CREATE_LABELS.data,
        ...(isCardForm(draft)
          ? { value: CREATE_LABELS.exampleFigures, current: null, choices: [] }
          : { value: "", ...dataChoices(draft) }),
        pick: (id) => said(chooseData(draft, id)),
      };
      data.value ||=
        data.choices.find((option) => option.id === data.current)?.label ?? "";
      if (isCardForm(draft) || templateId !== null) return [data];
      return [
        data,
        {
          cell: "arrangement",
          label: CREATE_LABELS.arrangement,
          value: CHART_STARTER_LABELS[arrangement],
          current: arrangement,
          choices: Object.entries(CHART_STARTER_LABELS).map(([id, label]) => ({
            id,
            label,
          })),
          pick: (id) =>
            said({
              ...draft,
              chart: { ...draft.chart, arrangement: id as ChartStarterId },
            }),
        },
      ];
    }
    case "table":
      return tableCells(draft, loaded, said);
  }
}

/** A table's cells: where its own rows come from, or the start's rows and tables. */
function tableCells(
  draft: Draft,
  loaded: Loaded,
  said: (next: Draft) => { draft: Draft; say: string },
): Cell[] {
  if (draft.table.startId === SHEET_START) {
    const { current, choices } = sheetChoices(draft, takesExcel(loaded));
    return [
      ...excelCells(draft, loaded, said),
      {
        cell: "data",
        label: CREATE_LABELS.data,
        value: choices.find(({ id }) => id === current)?.label ?? "",
        current,
        choices,
        pick: (id) => said(chooseSheet(draft, id)),
      },
    ];
  }
  const cells: Cell[] = [];
  if (offersExamples(draft, loaded)) {
    const { rows } = draft.table;
    cells.push({
      cell: "rows",
      label: CREATE_LABELS.rows,
      value:
        rows === "examples"
          ? CREATE_LABELS.rowsExamples
          : CREATE_LABELS.rowsEmpty,
      current: rows,
      choices: [
        {
          id: "empty",
          label: CREATE_LABELS.rowsEmpty,
          line: CREATE_LABELS.rowsEmptyLine,
        },
        {
          id: "examples",
          label: CREATE_LABELS.rowsExamples,
          line: CREATE_LABELS.rowsExamplesLine,
        },
      ],
      pick: (id) =>
        said({
          ...draft,
          table: {
            ...draft.table,
            rows: id === "examples" ? "examples" : "empty",
          },
        }),
    });
  }
  const { all, kept } = tableChoices(draft, loaded);
  if (all.length > 1)
    cells.push({
      cell: "tables",
      label: CREATE_LABELS.tables,
      value: CREATE_LABELS.tablesKept(kept.length, all.length),
      current: null,
      chosen: kept,
      choices: all.map(({ key, title }) => ({ id: key, label: title })),
      pick: (key) =>
        kept.length === 1 && kept[0] === key
          ? { draft, say: CREATE_LABELS.keepOne }
          : said({ ...draft, table: toggleTable(draft.table, all, kept, key) }),
    });
  return cells;
}

/** DG-592: what a chosen Excel file becomes, asked only where both can be done. */
function excelCells(
  draft: Draft,
  loaded: Loaded,
  said: (next: Draft) => { draft: Draft; say: string },
): Cell[] {
  if (!asksExcelAs(draft, loaded)) return [];
  const current = excelAs(draft, loaded);
  return [
    {
      cell: "makes",
      label: CREATE_LABELS.excelAs,
      value:
        current === "document"
          ? CREATE_LABELS.asDocument
          : CREATE_LABELS.asWorkbook,
      current,
      choices: [
        {
          id: "workbook",
          label: CREATE_LABELS.asWorkbook,
          line: CREATE_LABELS.asWorkbookLine,
        },
        {
          id: "document",
          label: CREATE_LABELS.asDocument,
          line: CREATE_LABELS.asDocumentLine,
        },
      ],
      pick: (id) =>
        said(chooseExcelAs(draft, id === "document" ? "document" : "workbook")),
    },
  ];
}

function designCell(
  type: "document" | "story",
  draft: Draft,
  loaded: Loaded,
): Cell {
  const options = designOptions(type, loaded);
  const current = designInForce(draft, loaded);
  return {
    cell: "design",
    label: CREATE_LABELS.design,
    value:
      options.find((option) => option.name === current)?.label ??
      (options.length > 0
        ? CREATE_LABELS.chooseDesign
        : type === "story"
          ? CREATE_LABELS.noDesign
          : CREATE_LABELS.plain),
    current,
    choices: options.map(({ name, label, isDefault }) => ({
      id: name,
      label,
      mark: isDefault ? CREATE_LABELS.defaultDesign : undefined,
    })),
    state:
      loaded.designs === "loading" || loaded.designs === "failed"
        ? loaded.designs
        : undefined,
    pick: (design) => chooseDesign(draft, design, loaded),
  };
}

export function TitleBlock({
  draft,
  loaded,
  locked,
  nameRef,
  onChange,
  onPeek,
  onRetryDesigns,
}: TitleBlockProps) {
  const file = fromFile(draft, loaded);
  const excel = excelFile(draft, loaded) !== null;
  const unnamed = file || excel || tablesKeepNames(draft, loaded);
  const { into } = loaded.initial ?? {};
  const row: ReactNode[] = cellsOf(draft, loaded).map(({ pick, ...cell }) => (
    <ChoiceCell
      key={`${draft.type}/${cell.cell}`}
      {...cell}
      disabled={locked}
      onChoose={(id) => {
        const { draft: next, say } = pick(id);
        onChange(next, say);
      }}
      onPeek={(id) => {
        const next = id === null ? null : pick(id).draft;
        // An option that first asks for a file or rows has no picture to show yet.
        onPeek(next && asksFor(next, loaded) ? null : next);
      }}
      onRetry={onRetryDesigns}
    />
  ));
  if (into && "beside" in into)
    row.push(
      <TextCell
        key="workbook"
        cell="workbook"
        label={CREATE_LABELS.together}
        value={draft.workbook}
        placeholder={NAME_WORKBOOK}
        locked={locked}
        onChange={(workbook) => onChange({ ...draft, workbook })}
      />,
    );
  if (draft.type === "diagram")
    row.push(
      <TextCell
        key="description"
        cell="description"
        label={CREATE_LABELS.description}
        value={draft.description}
        placeholder={CREATE_LABELS.optional}
        locked={locked}
        onChange={(description) => onChange({ ...draft, description })}
      />,
    );
  return (
    <div className="flex h-28 shrink-0 flex-col border-t border-border">
      <label
        className={cn(
          "flex min-h-0 flex-1 flex-col justify-center px-3 has-[input:focus-visible]:focus-ring-static-inset",
          unnamed ? "cursor-default" : "cursor-text",
        )}
      >
        <span className={CELL_LABEL}>{CREATE_LABELS.name}</span>
        <input
          ref={nameRef}
          type="text"
          data-slot="create-name"
          autoComplete="off"
          aria-required={!unnamed}
          disabled={unnamed}
          readOnly={locked}
          placeholder={
            excelAs(draft, loaded) === "workbook"
              ? CREATE_LABELS.nameNext
              : file || excel
                ? CREATE_LABELS.nameFromFile
                : unnamed
                  ? CREATE_LABELS.namesStay
                  : makesTables(draft, loaded)
                    ? NAME_WORKBOOK
                    : NAME_PLACEHOLDERS[draft.type]
          }
          // A typed name is kept for when another start is chosen.
          value={unnamed ? "" : draft.name}
          onChange={(event) =>
            onChange({ ...draft, name: event.currentTarget.value })
          }
          className="w-full min-w-0 text-ellipsis bg-transparent text-xl leading-7 font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground"
        />
      </label>
      {/* A type without choices keeps the row's place, so Name stands where it always does. */}
      <div
        className={cn(
          "flex h-13 shrink-0",
          row.length > 0 && "border-t border-border",
        )}
      >
        {row}
      </div>
    </div>
  );
}

/** A cell a person types in. */
function TextCell({
  cell,
  label,
  value,
  placeholder,
  locked,
  onChange,
}: {
  cell: string;
  label: string;
  value: string;
  placeholder: string;
  locked: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label
      data-slot="create-cell"
      data-cell={cell}
      className={cn(
        CELL,
        "cursor-text has-[input:focus-visible]:focus-ring-static-inset",
      )}
    >
      <span className={CELL_LABEL}>{label}</span>
      <input
        type="text"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        readOnly={locked}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="w-full min-w-0 text-ellipsis bg-transparent text-sm leading-5 outline-none placeholder:text-muted-foreground max-[860px]:text-base max-[860px]:leading-5"
      />
    </label>
  );
}
