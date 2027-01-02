/** DG-580: every text of the Create window, and the one short line under a tile's name. */
import type { DocumentChoiceId } from "../../managed/document-kinds";
import type { StoryStarterId } from "../../managed/story-starters";
import type { AssetType } from "./types";

export const TYPE_LABELS: Readonly<Record<AssetType, string>> = {
  diagram: "Diagram",
  document: "Document",
  story: "Story",
  whiteboard: "Whiteboard",
  chart: "Chart",
  table: "Table",
};

export const NAME_PLACEHOLDERS: Readonly<Record<AssetType, string>> = {
  diagram: "Name this diagram",
  document: "Name this document",
  story: "Name this story",
  whiteboard: "Name this board",
  chart: "Name this chart",
  table: "Name this table",
};
/** Two or more tables are made as a workbook. */
export const NAME_WORKBOOK = "Name this workbook";

export const CREATE_LABELS = {
  title: "New asset",
  titleTemplate: "New template",
  titleComponent: "New component",
  create: "Create",
  /** DG-592: the workbook of an Excel file is named and made in the next window. */
  next: "Next",
  /** What a failed create says before the reason. */
  notCreated: (what: string) => `Could not create the ${what}.`,
  type: "Type",
  gallery: "What to create",
  search: "Search all types",
  noMatch: (query: string) => `Nothing matches “${query}”.`,
  templates: "Templates",
  fits: "Fits your data",
  untitled: "Your title",
  nameMissing: "Type a name first",
  fileMissing: "Choose a file first",
  dataMissing: "Add your data first",
  designMissing: "Choose a design first",
  storyDesignsFailed: "The story designs did not load",
  storyDesignsNone:
    "A new story needs a design, so it cannot be created until one is available to you.",
  designOwners: "These people manage the designs:",
  exampleFigures: "Example figures",
  cardKeepsExample: "Uses example figures. Put yours in after creating.",
  pasted: (rows: number) => `Pasted, ${rows} ${rows === 1 ? "row" : "rows"}`,
  nameFromFile: "Taken from the file",
  fileDraft: "Atlas turns the file into a private draft",
  chooseFile: "Choose file",
  loading: "Loading…",
  notLoaded: "Did not load",
  retry: "Try again",
  chooseDesign: "Choose a design",
  /** A story's design cell when there is none to choose. */
  noDesign: "None available",
  /** Beside the design the organization set as its default. */
  defaultDesign: "Default",
  plain: "Plain",
  // The title block's cells.
  name: "Name",
  start: "Start from",
  description: "Description",
  optional: "Optional",
  design: "Design",
  slides: "Slides for",
  data: "Data",
  arrangement: "Arrangement",
  rows: "Rows",
  tables: "Tables",
  searchMenu: (cell: string) => `Search ${cell.toLowerCase()}`,
  // The groups of "Start from".
  examples: "Examples",
  importGroup: "Import",
  // A chart's data, and the place for it.
  sampleNumbers: "Sample numbers",
  pasteData: "Paste data",
  dataFile: "A file",
  pasteHint: "Paste rows from a spreadsheet, first row as column names",
  dataFileHint: "Atlas draws the chart from a CSV or Excel file",
  chooseOther: "Choose another file",
  // A table: what it starts from, its rows and its tables.
  copiedRows: "Copied rows",
  csvFile: "A CSV file",
  tablePasteHint: "Paste rows here, first row as column names",
  tableFileHint: "Atlas makes a table of a CSV file",
  tableFileHintExcel:
    "Atlas makes a table of a CSV file, or a workbook of an Excel file",
  // DG-592: what an Excel file becomes.
  excelAs: "A workbook or a document",
  asWorkbook: "Workbook",
  asWorkbookLine: "A workbook has tables that calculate",
  asDocument: "Document",
  asDocumentLine: "A document has the file’s content as text",
  // Why an Excel file can only become a workbook.
  onlyWorkbook: "This Atlas makes a workbook of an Excel file, not a document",
  onlyWorkbookMacro: "An .xlsm file becomes a workbook, not a document",
  yamlOrWorkbook:
    "This Atlas takes YAML files here, and Excel files for a workbook",
  nameNext: "Asked in the next step",
  rowsEmpty: "Empty",
  rowsEmptyLine: "Columns, views and connections, ready for your rows",
  rowsExamples: "Examples",
  rowsExamplesLine: "With the rows shown here, to see how it works",
  startsEmpty: "Example rows. Your table starts empty.",
  allStartEmpty: "Example rows. Your tables start empty.",
  keepOne: "Keep at least one table",
  looks: "Look at",
  howConnected: "How they connect",
  tablesKept: (kept: number, all: number) =>
    all === 1 ? "1" : kept === all ? `All ${all}` : `${kept} of ${all}`,
  into: (name: string) => `Into ${name}`,
  /** Tables that go into something keep the names they have. */
  namesStay: "The tables keep their names",
  together: "Together in a workbook",
  cannotAdd: "A table cannot be added here.",
  togetherMissing: "Name the workbook",
  // Where it is kept.
  folders: "Folders",
  folderAt: (trail: readonly string[]) => `Folder: ${trail.join(" / ")}`,
  createdNotOpened: "Created, but not opened",
  // The entries of a menu that open this window.
  menuCreate: "Create…",
  menuNewComponent: "New component…",
} as const;

export const DOCUMENT_LINES: Readonly<Record<DocumentChoiceId, string>> = {
  blank: "Start writing",
  "solution-design": "A proposal for one customer",
  "reference-architecture": "A pattern to build from",
  "product-description": "One product, for customers",
  research: "A question and its findings",
  "customer-story": "What a customer achieved",
};

export const STORY_LINES: Readonly<Record<StoryStarterId, string>> = {
  "linear-deck": "One slide after the other",
  "walkthrough-with-detours": "A main route with side trips",
  "demo-story": "A live demo with a fallback",
};

export const WHITEBOARD_LINES: Readonly<Record<string, string>> = {
  blank: "An open surface",
  "architecture-review": "Context, risks and decisions",
  "decision-board": "Options, criteria and outcome",
};

/** The two starts of a table that are no template, and the groups of the rest. */
export const TABLE_START_LABELS = {
  sheet: "From a spreadsheet",
  sheetLine: "Copied rows or a CSV file",
  sheetLineExcel: "Excel, CSV or copied rows",
  one: "One table",
  several: "Several that work together",
  yours: "Your templates",
} as const;
