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
  asksFor,
  chooseData,
  chooseDesign,
  dataChoices,
  describeDraft,
  designInForce,
  designOptions,
  diagramStart,
  diagramStarts,
  documentStart,
  documentStarts,
  fromFile,
  isCardForm,
  slideKindLabel,
  storySlideKind,
  storySlideKinds,
  storyStarter,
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
import { CREATE_LABELS, NAME_PLACEHOLDERS } from "./labels";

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
        ? [starts]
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
  }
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
  if (draft.type === "diagram")
    row.push(
      <label
        key="description"
        data-slot="create-cell"
        data-cell="description"
        className={cn(
          CELL,
          "cursor-text has-[input:focus-visible]:focus-ring-static-inset",
        )}
      >
        <span className={CELL_LABEL}>{CREATE_LABELS.description}</span>
        <input
          type="text"
          autoComplete="off"
          placeholder={CREATE_LABELS.optional}
          value={draft.description}
          readOnly={locked}
          onChange={(event) =>
            onChange({ ...draft, description: event.currentTarget.value })
          }
          className="w-full min-w-0 text-ellipsis bg-transparent text-sm leading-5 outline-none placeholder:text-muted-foreground max-[860px]:text-base max-[860px]:leading-5"
        />
      </label>,
    );
  return (
    <div className="flex h-28 shrink-0 flex-col border-t border-border">
      <label
        className={cn(
          "flex min-h-0 flex-1 flex-col justify-center px-3 has-[input:focus-visible]:focus-ring-static-inset",
          file ? "cursor-default" : "cursor-text",
        )}
      >
        <span className={CELL_LABEL}>{CREATE_LABELS.name}</span>
        <input
          ref={nameRef}
          type="text"
          data-slot="create-name"
          autoComplete="off"
          aria-required={!file}
          disabled={file}
          readOnly={locked}
          placeholder={
            file ? CREATE_LABELS.nameFromFile : NAME_PLACEHOLDERS[draft.type]
          }
          // A typed name is kept for when another start is chosen.
          value={file ? "" : draft.name}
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
