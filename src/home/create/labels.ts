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
};

export const NAME_PLACEHOLDERS: Readonly<Record<AssetType, string>> = {
  diagram: "Name this diagram",
  document: "Name this document",
  story: "Name this story",
  whiteboard: "Name this board",
  chart: "Name this chart",
};

export const CREATE_LABELS = {
  title: "New asset",
  titleTemplate: "New template",
  titleComponent: "New component",
  create: "Create",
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
