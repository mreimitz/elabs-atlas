/**
 * DG-580: the one draft of the Create window. It says which text a new asset gets, the first thing
 * still missing, and what survives choosing something else. The preview and Create read the same
 * text from here. Pure: what the target has read is handed in as `Loaded`.
 */
import {
  CHART_DEFAULT_START,
  formFit,
  houseChartText,
  newChartText,
  type ChartTable,
  type TableProfile,
} from "../../chart/chart-create-model.mjs";
import type { ChartTemplate } from "../../chart/chart-create";
import { KIND_LABELS } from "../../chrome/kind-chrome";
import type { HostedDesign } from "../../design/design-source";
import { CHART_LABELS } from "../../managed/charts/labels";
import { documentPreselection } from "../../managed/design-default";
import {
  BLANK_CHOICE,
  type DocumentChoiceId,
  type DocumentTemplate,
} from "../../managed/document-kinds";
import {
  builtFromOutline,
  preselectedDesign,
  slideKindChoices,
  starterInForce,
  starterRefusal,
  STORY_CREATE_LABELS,
  STORY_STARTERS,
  storyStartText,
  type StoryStarterId,
  type StoryStartSet,
} from "../../managed/story-starters";
import { chartForm } from "../../spec/chart-schema.mjs";
import { loadChart } from "../../spec/chart-source.mjs";
import {
  CHART_STARTER_LABELS,
  type ChartStarterId,
} from "../../spec/chart-starters.mjs";
import {
  DEFAULT_DIAGRAM_KIND,
  IMPLEMENTED_KINDS,
  type DiagramKind,
} from "../../spec/dialect/types";
import { setDesignName } from "../../story-player/compare/template-pin";
import {
  templateStartId,
  whiteboardStarts,
  whiteboardStartText,
} from "../../whiteboard/create-start";
import { WHITEBOARD_LABELS } from "../../whiteboard/labels";
import type {
  CreateDialogProps,
  CreateSources,
  CreateTarget,
  FromTemplate,
} from "../create-dialog";
import {
  DOCUMENT_STEP_CHOICES,
  documentPreview,
  documentStartOptions,
  FILE_OPTION,
  OUTLINE_OPTION,
  type DocumentStartOption,
  type FileImportState,
} from "../document-create-start";
import {
  BLANK_STARTER,
  listStarters,
  textFor,
  type CreateRole,
  type StarterEntry,
  type StarterSource,
  type WriteInput,
} from "../starters";
import type { GalleryData, Tile, TileGroup } from "./gallery-model";
import { CREATE_LABELS, TABLE_START_LABELS, TYPE_LABELS } from "./labels";
import {
  hasExamples,
  initialTable,
  isExcelName,
  keptTables,
  makesWorkbook,
  noSheet,
  SHEET_START,
  tableStart,
  tableText,
  type ExcelAs,
  type TableDraft,
} from "./table-draft";
import type { AssetType } from "./types";

export interface ChartData {
  from: "sample" | "paste" | "file";
  /** Kept while the sample is shown, so that going back needs no second paste. */
  table: ChartTable | null;
  profile: TableProfile | null;
  error: string;
  /** What the chart's source line says: "pasted data", or the file's name. */
  source: string;
}

export interface Draft {
  type: AssetType;
  name: string;
  description: string;
  /** The workbook made around the table a new one stands beside; "" elsewhere. */
  workbook: string;
  pickedFolder: string | null;
  diagram: { kind: DiagramKind; startId: string };
  document: {
    choice: DocumentChoiceId;
    startId: string;
    design: string | null;
    file: File | null;
    /** DG-592: what an Excel file is to become. */
    makes: ExcelAs;
  };
  story: {
    starter: StoryStarterId;
    slideKind: string | null;
    design: string | null;
  };
  whiteboard: { startId: string };
  chart: {
    form: string;
    arrangement: ChartStarterId;
    templateId: string | null;
    data: ChartData;
  };
  table: TableDraft;
}

export type Part<T> = "loading" | "failed" | T;

/** What the target has returned so far. */
export interface Loaded {
  target: CreateTarget;
  initial: CreateDialogProps["initial"];
  sources: Part<CreateSources>;
  documentTemplates: Part<readonly DocumentTemplate[]>;
  files: FileImportState;
  stories: Part<StoryStartSet>;
  /** null: the target has no Design area, so a text names what its starter names. */
  designs: Part<HostedDesign> | null;
  whiteboardTemplates: Part<readonly DocumentTemplate[]>;
  chartTemplates: Part<readonly ChartTemplate[]>;
  tableTemplates: Part<readonly DocumentTemplate[]>;
}

export interface Missing {
  what: "loading" | "file" | "data" | "design" | "text" | "name";
  reason: string;
}

export interface DesignOption {
  name: string;
  label: string;
  isDefault: boolean;
}

const isRead = <T>(part: Part<T> | null): part is T =>
  part !== null && part !== "loading" && part !== "failed";
/** A list that is loading or did not load has nothing to offer: the built-in starts remain. */
const listOf = <T>(part: Part<readonly T[]>): readonly T[] =>
  isRead(part) ? part : [];
const storySet = (loaded: Loaded): StoryStartSet =>
  isRead(loaded.stories) ? loaded.stories : { templates: {}, brands: {} };

/** The types the target creates, in the window's order. */
export function offeredTypes(target: CreateTarget): AssetType[] {
  return [
    "diagram",
    ...(target.documents ? (["document"] as const) : []),
    ...(target.stories ? (["story"] as const) : []),
    ...(target.whiteboards ? (["whiteboard"] as const) : []),
    ...(target.charts ? (["chart"] as const) : []),
    ...(target.tables ? (["table"] as const) : []),
  ];
}

export function initialDraft(
  target: CreateTarget,
  initial: CreateDialogProps["initial"],
): Draft {
  const asked = initial?.kind === "doc" ? "document" : initial?.kind;
  return {
    type: asked && offeredTypes(target).includes(asked) ? asked : "diagram",
    name: initial?.name ?? "",
    description: initial?.description ?? "",
    workbook:
      initial?.into && "beside" in initial.into
        ? `${initial.into.name} and more`
        : "",
    pickedFolder: null,
    diagram: { kind: DEFAULT_DIAGRAM_KIND, startId: BLANK_STARTER },
    document: {
      choice: BLANK_CHOICE.id,
      startId: OUTLINE_OPTION,
      design: null,
      file: null,
      makes: "document",
    },
    story: { starter: "linear-deck", slideKind: null, design: null },
    whiteboard: { startId: "blank" },
    chart: {
      form: "line",
      arrangement: CHART_DEFAULT_START,
      templateId: null,
      data: {
        from: "sample",
        table: null,
        profile: null,
        error: "",
        source: "",
      },
    },
    table: initialTable(
      initial?.template === undefined
        ? undefined
        : templateStartId(initial.template),
    ),
  };
}

// ── What is in force ────────────────────────────────────────────────────────────────────

type Starts = Record<DiagramKind, StarterEntry[]>;
const startsRead = new WeakMap<readonly StarterSource[], Starts>();
const NO_SOURCES: readonly StarterSource[] = [];

/** Every kind's starts, parsed once for each reading of the sources. */
function allStarts(loaded: Loaded): Starts {
  const sources = isRead(loaded.sources) ? loaded.sources.sources : NO_SOURCES;
  let starts = startsRead.get(sources);
  if (!starts) {
    starts = Object.fromEntries(
      IMPLEMENTED_KINDS.map((kind) => [kind, listStarters(kind, sources)]),
    ) as Starts;
    startsRead.set(sources, starts);
  }
  return starts;
}

/** The starts of the chosen diagram kind. */
export const diagramStarts = (draft: Draft, loaded: Loaded): StarterEntry[] =>
  allStarts(loaded)[draft.diagram.kind] ?? [];

/** The diagram start in force: the chosen one, else the first (Blank). */
export function diagramStart(
  draft: Draft,
  loaded: Loaded,
): StarterEntry | undefined {
  const starts = diagramStarts(draft, loaded);
  return (
    starts.find((entry) => entry.id === draft.diagram.startId) ?? starts[0]
  );
}

const documentChoice = (draft: Draft) =>
  DOCUMENT_STEP_CHOICES.find((entry) => entry.id === draft.document.choice) ??
  BLANK_CHOICE;

/** "Start from" of the chosen document kind. */
export const documentStarts = (
  draft: Draft,
  loaded: Loaded,
): DocumentStartOption[] =>
  documentStartOptions(
    documentChoice(draft),
    listOf(loaded.documentTemplates),
    isRead(loaded.designs)
      ? loaded.designs.data.documentDesigns.map((design) => design.label)
      : [],
    loaded.files,
  );

/** The document start in force: a start that is no longer offered is the outline. */
export function documentStart(
  draft: Draft,
  loaded: Loaded,
): DocumentStartOption {
  const starts = documentStarts(draft, loaded);
  return (
    starts.find(
      (entry) => entry.id === draft.document.startId && !entry.disabled,
    ) ?? starts[0]!
  );
}

/** Whether the document is made from a file: it brings its own name and no design. */
export const fromFile = (draft: Draft, loaded: Loaded): boolean =>
  draft.type === "document" && documentStart(draft, loaded).id === FILE_OPTION;

/** Whether an Excel file can become a workbook here: never for tables that go into something. */
export const takesExcel = (loaded: Loaded): boolean =>
  loaded.target.workbooks !== undefined && loaded.initial?.into === undefined;

/** The Excel file the draft is made from, where one can become a workbook; else null. */
export function excelFile(draft: Draft, loaded: Loaded): File | null {
  if (!takesExcel(loaded)) return null;
  if (fromFile(draft, loaded)) {
    const { file } = draft.document;
    return file && isExcelName(file.name) ? file : null;
  }
  return draft.type === "table" && draft.table.startId === SHEET_START
    ? (draft.table.data.excel ?? null)
    : null;
}

/** Whether a person can choose: a document needs the convert service, which takes no .xlsm. */
export function asksExcelAs(draft: Draft, loaded: Loaded): boolean {
  const file = excelFile(draft, loaded);
  return (
    file !== null &&
    /\.xlsx$/i.test(file.name) &&
    loaded.files === "available" &&
    loaded.target.documents?.files !== undefined
  );
}

/** What the draft's Excel file becomes; null when it is made from none. */
export function excelAs(draft: Draft, loaded: Loaded): ExcelAs | null {
  if (!excelFile(draft, loaded)) return null;
  if (!asksExcelAs(draft, loaded)) return "workbook";
  return draft.type === "document" ? draft.document.makes : draft.table.makes;
}

/** The draft with its Excel file becoming `makes`. */
export const chooseExcelAs = (draft: Draft, makes: ExcelAs): Draft =>
  draft.type === "document"
    ? { ...draft, document: { ...draft.document, makes } }
    : { ...draft, table: { ...draft.table, makes } };

/** The designs the story or the document can use: the default first, then by label. */
export function designOptions(
  type: "document" | "story",
  loaded: Loaded,
): DesignOption[] {
  // Without a Design area a story is drawn by the designs its starters came with.
  if (loaded.designs === null)
    return type === "story"
      ? Object.keys(storySet(loaded).brands).map((name) => ({
          name,
          label: name,
          isDefault: false,
        }))
      : [];
  if (!isRead(loaded.designs)) return [];
  const { storyDesigns, documentDesigns } = loaded.designs.data;
  return (type === "story" ? storyDesigns : documentDesigns)
    .map(({ name, label, isDefault }) => ({ name, label, isDefault }))
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        a.label.localeCompare(b.label),
    );
}

/** The design in force: the picked one while it is offered, else the one preselected. */
export function designInForce(draft: Draft, loaded: Loaded): string | null {
  if (draft.type !== "document" && draft.type !== "story") return null;
  const options = designOptions(draft.type, loaded);
  const names = options.map((option) => option.name);
  const { design } = draft[draft.type];
  if (design !== null && names.includes(design)) return design;
  const byDefault = options.find((option) => option.isDefault)?.name ?? null;
  return draft.type === "story"
    ? preselectedDesign(names, byDefault)
    : documentPreselection(
        documentText(draft, loaded, CREATE_LABELS.untitled).text,
        names,
        byDefault,
      );
}

/** The story starter in force: the pick, while the design can draw it. */
export const storyStarter = (draft: Draft, loaded: Loaded): StoryStarterId =>
  starterInForce(
    isRead(loaded.stories) ? loaded.stories : null,
    draft.story.starter,
    designInForce({ ...draft, type: "story" }, loaded),
  );

/** The slide kinds a linear deck can follow in the design in force; none for other starters. */
export function storySlideKinds(draft: Draft, loaded: Loaded) {
  return storyStarter(draft, loaded) === "linear-deck"
    ? slideKindChoices(
        storySet(loaded),
        designInForce({ ...draft, type: "story" }, loaded),
      )
    : [];
}

/** The slide kind in force: the picked one while the design has it, else its first. */
export function storySlideKind(draft: Draft, loaded: Loaded) {
  const kinds = storySlideKinds(draft, loaded);
  return (
    kinds.find((kind) => kind.id === draft.story.slideKind) ?? kinds[0] ?? null
  );
}

const houseTemplate = (draft: Draft, loaded: Loaded) =>
  listOf(loaded.chartTemplates).find(
    (template) => template.id === draft.chart.templateId,
  );

/** Whether the chosen chart form is a key-figure card, which has no table to fill. */
export const isCardForm = (draft: Draft): boolean =>
  chartForm(draft.chart.form)?.card === true;

const usesOwnData = (draft: Draft) =>
  draft.type === "chart" && draft.chart.data.from !== "sample";

// ── The text ────────────────────────────────────────────────────────────────────────────

type Made = { text: string; error: string };
const made = (from: { text: string | null; error: string | null }): Made => ({
  text: from.text ?? "",
  error: from.error ?? "",
});

/** What a diagram is written from; also what the target's `create` is given. */
export function writeInput(
  draft: Draft,
  loaded: Loaded,
  name: string,
): WriteInput {
  const folder = folderFor(draft, loaded);
  return {
    kind: draft.diagram.kind,
    role: loaded.target.roleOf(folder, loaded.initial?.role),
    name,
    description: draft.description.trim(),
    folder,
    starter: diagramStart(draft, loaded)!,
    link: loaded.initial?.link ?? null,
  };
}

const documentText = (draft: Draft, loaded: Loaded, name: string) =>
  documentPreview(
    draft.document.choice,
    documentStart(draft, loaded).id,
    listOf(loaded.documentTemplates),
    name,
  );

const TEXTS: Record<
  AssetType,
  (draft: Draft, loaded: Loaded, name: string) => Made
> = {
  diagram: (draft, loaded, name) => {
    try {
      return { text: textFor(writeInput(draft, loaded, name)), error: "" };
    } catch (error) {
      return {
        text: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
  document: (draft, loaded, name) => {
    // The file is the text: Atlas reads it when it is created.
    if (fromFile(draft, loaded)) return { text: "", error: "" };
    const base = documentText(draft, loaded, name);
    const design = designInForce(draft, loaded);
    return made(
      base.text === null || design === null
        ? base
        : { text: setDesignName(base.text, "design", design), error: null },
    );
  },
  story: (draft, loaded, name) =>
    made(
      storyStartText(
        storySet(loaded),
        storyStarter(draft, loaded),
        draft.story.slideKind,
        name,
        designInForce(draft, loaded),
      ),
    ),
  whiteboard: (draft, loaded, name) => ({
    text: whiteboardStartText(
      listOf(loaded.whiteboardTemplates),
      draft.whiteboard.startId,
      name,
    ),
    error: "",
  }),
  chart: (draft, loaded, name) => {
    const { form, arrangement, data } = draft.chart;
    const own = usesOwnData(draft) && data.table ? data : null;
    const added = own ? { table: own.table, source: own.source } : {};
    const template = houseTemplate(draft, loaded);
    return template
      ? houseChartText({ template: template.text, name, ...added })
      : newChartText({
          form,
          start: arrangement,
          name,
          headline: true,
          ...added,
        });
  },
  table: (draft, loaded, name) =>
    tableText(draft.table, listOf(loaded.tableTemplates), name),
};

/** Whether Create makes a workbook: a start of which two or more tables come along. */
export const makesTables = (draft: Draft, loaded: Loaded): boolean =>
  draft.type === "table" &&
  makesWorkbook(draft.table, listOf(loaded.tableTemplates));

/** Whether no name is asked for: several tables go into something that has one. */
export const tablesKeepNames = (draft: Draft, loaded: Loaded): boolean =>
  loaded.initial?.into !== undefined && makesTables(draft, loaded);

/** The start's tables with those that come along; none for a person's own rows. */
export function tableChoices(draft: Draft, loaded: Loaded) {
  if (draft.table.startId === SHEET_START) return { all: [], kept: [] };
  const start = tableStart(draft.table, listOf(loaded.tableTemplates));
  return { all: start.tables, kept: keptTables(start, draft.table) };
}

/** Whether the start has example rows to take along. */
export const offersExamples = (draft: Draft, loaded: Loaded): boolean =>
  hasExamples(draft.table, listOf(loaded.tableTemplates));

/**
 * The draft's text, named `name`; "" with the reason when there is none. Create sends exactly this,
 * except from a template (`draftTemplate`), where the server writes it.
 */
export const draftText = (draft: Draft, loaded: Loaded, name: string): Made =>
  TEXTS[draft.type](draft, loaded, name);

/** The template the draft is made from; undefined for an outline, a built-in start or a file. */
function templateOf(
  draft: Draft,
  loaded: Loaded,
): DocumentTemplate | undefined {
  switch (draft.type) {
    case "document": {
      const { id } = documentStart(draft, loaded);
      return listOf(loaded.documentTemplates).find((entry) => entry.id === id);
    }
    case "story": {
      const starter = storyStarter(draft, loaded);
      const set = storySet(loaded);
      return builtFromOutline(set, starter, designInForce(draft, loaded))
        ? undefined
        : set.templates[starter];
    }
    case "whiteboard":
      return listOf(loaded.whiteboardTemplates).find(
        (entry) => templateStartId(entry.id) === draft.whiteboard.startId,
      );
    default:
      return undefined;
  }
}

/**
 * DG-557: what Create names instead of sending a text: the server then copies the template with
 * the charts that belong to it. A story always says its design. A document says one only when it
 * is not the template's own.
 */
export function draftTemplate(
  draft: Draft,
  loaded: Loaded,
): FromTemplate | undefined {
  const template = templateOf(draft, loaded);
  if (!template?.publicationId) return undefined;
  const from = { id: template.id, publicationId: template.publicationId };
  const design = designInForce(draft, loaded);
  if (draft.type === "story") return { ...from, design };
  return design === null ||
    setDesignName(template.text, "design", design) === template.text
    ? from
    : { ...from, design };
}

/** The charts of a template shown converted, for the preview of a draft made from it. */
export const draftCharts = (draft: Draft, loaded: Loaded) =>
  templateOf(draft, loaded)?.charts;

// ── What is missing ─────────────────────────────────────────────────────────────────────

/** Why the story or the document has no design yet; null when it has one or needs none. */
function missingDesign(draft: Draft, loaded: Loaded): string | null {
  if (draft.type !== "document" && draft.type !== "story") return null;
  if (designInForce(draft, loaded) !== null) return null;
  if (designOptions(draft.type, loaded).length > 0)
    return CREATE_LABELS.designMissing;
  // A document prints plain until it has a design; a story cannot be saved without one.
  if (draft.type === "document" || loaded.designs === null) return null;
  return loaded.designs === "failed"
    ? CREATE_LABELS.storyDesignsFailed
    : CREATE_LABELS.storyDesignsNone;
}

/** The first thing that keeps Create unavailable, in the order it is asked for; null when ready. */
export function missingThing(draft: Draft, loaded: Loaded): Missing | null {
  const file = fromFile(draft, loaded);
  const waits =
    loaded.sources === "loading" ||
    // A template asked for by name is waited for, or a blank table would be made.
    (draft.type === "table" &&
      loaded.tableTemplates === "loading" &&
      draft.table.startId.startsWith(templateStartId(""))) ||
    (draft.type === "story" && loaded.stories === "loading") ||
    ((draft.type === "story" || (draft.type === "document" && !file)) &&
      loaded.designs === "loading");
  if (waits) return { what: "loading", reason: CREATE_LABELS.loading };
  if (file)
    return draft.document.file
      ? null
      : { what: "file", reason: CREATE_LABELS.fileMissing };
  const { data } = draft.chart;
  if (usesOwnData(draft) && !isCardForm(draft) && (data.error || !data.table))
    return { what: "data", reason: data.error || CREATE_LABELS.dataMissing };
  const sheet = draft.table.data;
  const excel = excelFile(draft, loaded) !== null;
  if (
    draft.type === "table" &&
    draft.table.startId === SHEET_START &&
    sheet.yaml === null &&
    !excel
  )
    return { what: "data", reason: sheet.error || CREATE_LABELS.dataMissing };
  const design = missingDesign(draft, loaded);
  if (design !== null) return { what: "design", reason: design };
  const { into } = loaded.initial ?? {};
  if (into && "beside" in into && draft.workbook.trim() === "")
    return { what: "name", reason: CREATE_LABELS.togetherMissing };
  // An Excel file brings its name along, or is named in the import window.
  const name =
    excel || tablesKeepNames(draft, loaded)
      ? CREATE_LABELS.untitled
      : draft.name.trim();
  const { error } = draftText(draft, loaded, name || CREATE_LABELS.untitled);
  if (error) return { what: "text", reason: error };
  return name ? null : { what: "name", reason: CREATE_LABELS.nameMissing };
}

// ── Choosing ────────────────────────────────────────────────────────────────────────────

const CHOSEN: Record<
  AssetType,
  (draft: Draft, tile: Tile, loaded: Loaded) => Partial<Draft>
> = {
  diagram: (draft, tile) => {
    const kind = tile.id as DiagramKind;
    const kept =
      kind === draft.diagram.kind ? draft.diagram.startId : BLANK_STARTER;
    return { diagram: { kind, startId: tile.startId ?? kept } };
  },
  document: (draft, tile) => {
    const choice = tile.id as DocumentChoiceId;
    return choice === draft.document.choice
      ? {}
      : {
          document: { ...draft.document, choice, startId: OUTLINE_OPTION },
        };
  },
  story: (draft, tile) => ({
    story: { ...draft.story, starter: tile.id as StoryStarterId },
  }),
  whiteboard: (_draft, tile) => ({ whiteboard: { startId: tile.id } }),
  chart: (draft, tile) => {
    const { template } = tile;
    if (!template)
      return { chart: { ...draft.chart, form: tile.id, templateId: null } };
    const form = loadChart(template.text).chart?.form ?? draft.chart.form;
    return { chart: { ...draft.chart, form, templateId: template.id } };
  },
  // Which tables stay out belongs to one start; the rows' choice goes along.
  table: (draft, tile) =>
    tile.id === draft.table.startId
      ? {}
      : { table: { ...draft.table, startId: tile.id, leaveOut: [] } },
};

/** The draft after choosing a tile, and what to tell someone who cannot see it. */
export function chooseTile(
  draft: Draft,
  tile: Tile,
  loaded: Loaded,
): { draft: Draft; say: string } {
  if (tile.refusal !== null) return { draft, say: tile.refusal };
  const next = {
    ...draft,
    type: tile.type,
    ...CHOSEN[tile.type](draft, tile, loaded),
  };
  return { draft: next, say: describeDraft(next, loaded) };
}

/** The draft with another design; a starter it cannot draw gives way, and `say` names both. */
export function chooseDesign(
  draft: Draft,
  design: string,
  loaded: Loaded,
): { draft: Draft; say: string } {
  if (draft.type === "document") {
    const next = { ...draft, document: { ...draft.document, design } };
    return { draft: next, say: describeDraft(next, loaded) };
  }
  const next = { ...draft, story: { ...draft.story, design } };
  const before = storyStarter(draft, loaded);
  const after = storyStarter(next, loaded);
  // Coming back to the person's own pick is no move away from it.
  const moved = before !== after && after !== next.story.starter;
  return {
    draft: next,
    say: moved
      ? STORY_CREATE_LABELS.movedTo(starterLabel(before), starterLabel(after))
      : describeDraft(next, loaded),
  };
}

/** The source line of a chart drawn from pasted rows. */
export const PASTED_SOURCE = "pasted data";

/** A chart's Data choices: the sample, the person's own rows once read, and the ways to add some. */
export function dataChoices(draft: Draft): {
  current: string;
  choices: { id: string; label: string }[];
} {
  const { from, table, source } = draft.chart.data;
  const own = table?.rows && {
    id: "own",
    label:
      source === PASTED_SOURCE
        ? CREATE_LABELS.pasted(table.rows.length)
        : source,
  };
  return {
    current: from === "sample" ? "sample" : own ? "own" : from,
    choices: [
      { id: "sample", label: CREATE_LABELS.sampleNumbers },
      ...(own ? [own] : []),
      { id: "paste", label: CREATE_LABELS.pasteData },
      { id: "file", label: CREATE_LABELS.dataFile },
    ],
  };
}

/** The draft with another Data choice; "paste" and "file" start over with nothing added. */
export function chooseData(draft: Draft, id: string): Draft {
  const { data } = draft.chart;
  const next: ChartData =
    id === "sample"
      ? { ...data, from: "sample" }
      : id === "own"
        ? { ...data, from: data.source === PASTED_SOURCE ? "paste" : "file" }
        : {
            from: id === "file" ? "file" : "paste",
            table: null,
            profile: null,
            error: "",
            source: "",
          };
  return { ...draft, chart: { ...draft.chart, data: next } };
}

/** Where a table's own rows come from: those read, copied rows, or a CSV file. */
export function sheetChoices(draft: Draft, excelToo = false) {
  const { from, yaml, rows, source, excel } = draft.table.data;
  const own = (yaml !== null || (excelToo && excel !== undefined)) && {
    id: "own",
    label: source || CREATE_LABELS.pasted(rows.length),
  };
  return {
    current: own ? "own" : from,
    choices: [
      ...(own ? [own] : []),
      { id: "paste", label: CREATE_LABELS.copiedRows },
      {
        id: "file",
        label: excelToo ? CREATE_LABELS.dataFile : CREATE_LABELS.csvFile,
      },
    ],
  };
}

/** The draft with other rows of its own; choosing a way to add some starts over. */
export const chooseSheet = (draft: Draft, id: string): Draft =>
  id === "own"
    ? draft
    : {
        ...draft,
        table: {
          ...draft.table,
          data: noSheet(id === "file" ? "file" : "paste"),
        },
      };

/** What the picture's place asks for before there is a picture: a file, or the data for it. */
export function asksFor(draft: Draft, loaded: Loaded): "file" | "paste" | null {
  if (fromFile(draft, loaded)) return "file";
  if (draft.type === "table")
    return draft.table.startId === SHEET_START && draft.table.data.yaml === null
      ? draft.table.data.from
      : null;
  const { data } = draft.chart;
  if (data.from === "sample" || !usesOwnData(draft) || isCardForm(draft))
    return null;
  return data.error || !data.table ? data.from : null;
}

// ── Folder, note, title, words ──────────────────────────────────────────────────────────

const PLACES = {
  document: "documents",
  story: "stories",
  whiteboard: "whiteboards",
  chart: "charts",
  table: "tables",
} as const;

/** What the target says about where this type is kept; none for a diagram, kept anywhere. */
export const placeOf = (type: AssetType, target: CreateTarget) =>
  type === "diagram" ? undefined : target[PLACES[type]];

/** The folder Create saves into: the picked one where the type allows it, else the type's own. */
export function folderFor(draft: Draft, loaded: Loaded): string {
  const place = placeOf(draft.type, loaded.target);
  const picked = draft.pickedFolder;
  if (picked === null)
    return (place ?? loaded.target).initialFolder(loaded.initial);
  if (!place || place.allowed(picked)) return picked;
  return place.initialFolder(undefined);
}

/** The one line at the picture's foot, when the result may surprise. */
export function previewNote(draft: Draft, loaded: Loaded): string | null {
  if (draft.type === "table") {
    if (draft.table.rows === "examples" || !offersExamples(draft, loaded))
      return null;
    return makesTables(draft, loaded)
      ? CREATE_LABELS.allStartEmpty
      : CREATE_LABELS.startsEmpty;
  }
  const { form, data } = draft.chart;
  if (!usesOwnData(draft) || !data.table) return null;
  if (isCardForm(draft)) return CREATE_LABELS.cardKeepsExample;
  const fit = formFit(form, data.profile);
  return fit.fits === false ? fit.reason : null;
}

export function windowTitle(
  draft: Draft,
  role: CreateRole | null,
  folderRole: CreateRole,
): string {
  if (draft.type !== "diagram") return CREATE_LABELS.title;
  if (role === "component") return CREATE_LABELS.titleComponent;
  return folderRole === "template"
    ? CREATE_LABELS.titleTemplate
    : CREATE_LABELS.title;
}

/** What a failed create of this draft says: what was not created, then why. */
export function failureText(
  draft: Draft,
  loaded: Loaded,
  reason: string,
): string {
  const { type } = draft;
  const excel = excelAs(draft, loaded);
  const role = loaded.target.roleOf(
    folderFor(draft, loaded),
    loaded.initial?.role,
  );
  const lead =
    type === "chart"
      ? CHART_LABELS.createFailed
      : type === "whiteboard"
        ? WHITEBOARD_LABELS.createFailed
        : CREATE_LABELS.notCreated(
            excel ??
              (type === "diagram"
                ? role
                : makesTables(draft, loaded)
                  ? "workbook"
                  : type),
          );
  return `${lead} ${reason}`.trim();
}

/** What the gallery shows and searches for this draft. */
export function galleryData(draft: Draft, loaded: Loaded): GalleryData {
  const design = designInForce({ ...draft, type: "story" }, loaded);
  const { data } = draft.chart;
  return {
    types: offeredTypes(loaded.target),
    starts: allStarts(loaded),
    whiteboardTemplates: listOf(loaded.whiteboardTemplates),
    chartTemplates: listOf(loaded.chartTemplates),
    tableTemplates: listOf(loaded.tableTemplates),
    excel: takesExcel(loaded),
    profile: data.from === "sample" ? null : data.profile,
    // Until the starters are read, none is refused.
    storyRefusal: (id) =>
      isRead(loaded.stories)
        ? (starterRefusal(loaded.stories, id, design)?.reason ?? null)
        : null,
  };
}

const starterLabel = (id: StoryStarterId) =>
  STORY_STARTERS.find((entry) => entry.id === id)?.label ?? id;

/** `customer-pitch` as a person reads it: "Customer pitch". */
export const slideKindLabel = (id: string) =>
  id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ");

const PARTS: Record<
  AssetType,
  (draft: Draft, loaded: Loaded) => (string | null | undefined)[]
> = {
  diagram: (draft, loaded) => [
    KIND_LABELS[draft.diagram.kind],
    diagramStart(draft, loaded)?.label,
  ],
  document: (draft, loaded) => {
    const start = documentStart(draft, loaded);
    const { label } = documentChoice(draft);
    return [label, start.label === label ? null : start.label];
  },
  story: (draft, loaded) => {
    const kind = storySlideKind(draft, loaded);
    return [
      starterLabel(storyStarter(draft, loaded)),
      kind && slideKindLabel(kind.id),
    ];
  },
  whiteboard: (draft, loaded) => [
    whiteboardStarts(listOf(loaded.whiteboardTemplates)).find(
      (start) => start.id === draft.whiteboard.startId,
    )?.label,
  ],
  chart: (draft, loaded) => {
    const template = houseTemplate(draft, loaded);
    const form = chartForm(draft.chart.form)?.label;
    if (template) return [template.title, form];
    return [
      form,
      isCardForm(draft) ? null : CHART_STARTER_LABELS[draft.chart.arrangement],
    ];
  },
  table: (draft, loaded) => {
    if (draft.table.startId === SHEET_START) return [TABLE_START_LABELS.sheet];
    const { all, kept } = tableChoices(draft, loaded);
    return [
      tableStart(draft.table, listOf(loaded.tableTemplates)).name,
      ...(all.length > 1
        ? all.filter(({ key }) => kept.includes(key)).map(({ title }) => title)
        : []),
      offersExamples(draft, loaded)
        ? draft.table.rows === "examples"
          ? CREATE_LABELS.rowsExamples
          : CREATE_LABELS.rowsEmpty
        : null,
    ];
  },
};

/** The draft in a few words: "Story: Linear deck, Customer pitch, Corporate". */
export function describeDraft(draft: Draft, loaded: Loaded): string {
  const design = fromFile(draft, loaded) ? null : designInForce(draft, loaded);
  const designLabel =
    design !== null && (draft.type === "document" || draft.type === "story")
      ? designOptions(draft.type, loaded).find((item) => item.name === design)
          ?.label
      : null;
  const parts = [...PARTS[draft.type](draft, loaded), designLabel];
  return `${TYPE_LABELS[draft.type]}: ${parts.filter(Boolean).join(", ")}`;
}

/** The key of the tile that is chosen now, among the tiles in `groups`. */
export function chosenKey(
  draft: Draft,
  loaded: Loaded,
  groups: readonly TileGroup[] = [],
): string {
  switch (draft.type) {
    case "diagram": {
      // Search shows a start as a tile of its own; the gallery shows only its kind.
      const { kind, startId } = draft.diagram;
      const start = `diagram:${kind}/${startId}`;
      return groups.some(({ tiles }) => tiles.some(({ key }) => key === start))
        ? start
        : `diagram:${kind}`;
    }
    case "document":
      return `document:${draft.document.choice}`;
    case "story":
      return `story:${storyStarter(draft, loaded)}`;
    case "whiteboard":
      return `whiteboard:${draft.whiteboard.startId}`;
    case "chart":
      return draft.chart.templateId === null
        ? `chart:${draft.chart.form}`
        : `chart:${templateStartId(draft.chart.templateId)}`;
    case "table":
      return `table:${draft.table.startId}`;
  }
}
