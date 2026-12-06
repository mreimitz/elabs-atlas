/**
 * DG-91 D4 — the Create dialog: one entry for a new diagram, component or template. Ported from
 * the owner-approved mock (`docs/findings/2026-10-04-create-dialog-mock.html`): six kind cards,
 * a note and a "Layout engine / Draggable / Lenses" strip for the selected kind, Name and
 * Description, Folder, Start from, and a live "What Atlas will write" preview.
 *
 * Owner refinements (2026-10-05): the folder decides what is saved (`roleOfFolder`: under
 * Components a component, under Templates a template, else a diagram), so there is no "Save as";
 * Folder is a tree preset to the folder the user is in; and the dialog has one fixed height,
 * whatever the kind, starter or preview.
 *
 * DG-200 (owner decision 2026-10-24): "Start from" is Blank, Template or Example, and Template or
 * Example lists its entries below in this same dialog (`starter-choice.tsx`; there is no second
 * dialog). Every kind card shows without scrolling at 1456×821 (four a row), "What Atlas will
 * write" is a disclosure, closed by default, and the keyboard hint sits in a tooltip.
 *
 * A kind in `IMPLEMENTED_KINDS` is selectable (Architecture, Sequence since DG-92, Marketecture
 * since DG-93 and Process since DG-94); the others
 * say "Coming next", cannot be selected and are skipped by the arrow keys, and nothing here ever
 * writes them. Architecture is written as today's dialect (`diagram: "1"`, no `kind:`); every
 * other kind as its starter says (`diagram: "2"` + `kind:`). The preview is exactly the file text.
 * A new document opens in Edit like "New diagram" did.
 *
 * Owner decision of 2026-10-06: hosted (managed) Atlas uses this same dialog. Where a new diagram
 * is saved, which folders and starters there are, and how it is created and opened come from a
 * `CreateTarget`: the managed server's folders, bundled starters and Public/Templates' diagrams
 * (`managed/create-target.ts`). DG-113 slice 7b removed local mode's workspace-file target.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  FieldDescription,
  FieldError,
  FieldRoot,
  FieldControl,
  FieldLabel,
  Input,
  Kbd,
  Label,
  Text,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { ChevronRight, Keyboard } from "lucide-react";
import { ChoiceCards, type ChoiceCard } from "./choice-cards";
import { FolderPicker } from "./folder-picker";
import {
  DOCUMENT_CREATE_LABELS,
  DocumentChoicePicker,
  DocumentStartFrom,
  FILE_OPTION,
  OUTLINE_OPTION,
  documentPreview,
  documentStartOptions,
  type FileImportState,
} from "./document-create-start";
import { FILE_IMPORT_LABELS, IMPORT_FILE_ACCEPT } from "../managed/file-import";
import {
  StoryPlaceholderList,
  StorySlideKind,
  StorySlideKindWaiting,
  StoryStarterPicker,
  StoryLinearDeckLoading,
} from "./story-create-start";
import { KindIllustration } from "./kind-illustrations";
import { MORE_BELOW_FADE, useMoreBelow } from "./more-below";
import { StarterChoice } from "./starter-choice";
import {
  BLANK_STARTER,
  groupStarter,
  isCreatableKind,
  listStarters,
  listText,
  textFor,
  type CatalogLink,
  type CreateRole,
  type FolderNode,
  type StarterGroup,
  type StarterSource,
  type WriteInput,
} from "./starters";
import { KIND_BEST_FOR, KIND_LABELS } from "../chrome/kind-chrome";
import { wording } from "../pack/wording";
import {
  BLANK_CHOICE,
  DOCUMENT_KIND_CHOICES,
  type DocumentChoiceId,
  type DocumentKindChoice,
  type DocumentTemplate,
} from "../managed/document-kinds";
import {
  STORY_CREATE_LABELS,
  STORY_STARTERS,
  preselectedDesign,
  starterAvailable,
  starterInForce,
  storyStartText,
  type StoryStarterId,
  type StoryStartSet,
} from "../managed/story-starters";
import { DESIGN_CHOICE_LABELS, DesignChoice } from "./design-choice";
import { rememberDesignCounts } from "../managed/design-count";
import type { HostedDesign } from "../design/design-source";
import {
  documentPreselection,
  type DesignsState,
} from "../managed/design-default";
import { setDesignName } from "../story-player/compare/template-pin";
import { DialogShell } from "../shell/dialog-shell";
import { assetKind } from "../managed/asset-kinds";
import { WHITEBOARD_LABELS } from "../whiteboard/labels";
import { CHART_LABELS } from "../managed/charts/labels";
import {
  ChartFormFields,
  ChartStartFields,
  useChartCreate,
  type ChartTemplate,
} from "../chart/chart-create";
import {
  WhiteboardStarterPicker,
  whiteboardStartText,
} from "../whiteboard/create-start";
import {
  DEFAULT_DIAGRAM_KIND,
  DIAGRAM_KINDS,
  IMPLEMENTED_KINDS,
} from "../spec/dialect/types";
import type { DiagramKind } from "../spec/dialect/types";
import type { WorkspaceFile } from "../workspace/workspace-file";

/** The dialog's strings, in one place (`conventions/i18n-strings`). */
export const CREATE_LABELS = {
  create: "Create",
  title: "Create",
  description:
    "Name your asset, choose a starting point, and open it for editing.",
  kinds: "Diagram kind",
  comingNext: "Coming next",
  name: "Name",
  nameError: "Give it a name; Atlas uses it as the title and the file name.",
  nameHint: "Becomes the title and the file name:",
  descriptionField: "Description",
  descriptionHint: "One sentence, shown under the title and in exports.",
  folder: "Folder",
  folders: "Folders",
  /** The folder decides what is saved; the hint says which, and why. */
  savesAs: {
    diagram: "Saved as a diagram.",
    component: "Saved as a component: everything under Components is one.",
    template: "Saved as a template: everything under Templates is one.",
  },
  linked: (label: string) =>
    `Linked to the catalog entry ${label}: its icon and reference are written.`,
  unlinked: (label: string) =>
    `Only a component keeps the link to ${label}; pick a folder under Components to keep it.`,
  willWrite: "What Atlas will write",
  /** The footer button whose tooltip holds the keyboard hint. */
  keys: "Keyboard shortcuts",
  layoutEngine: "Layout engine",
  draggable: "Draggable",
  lenses: "Lenses",
  cancel: "Cancel",
  submit: {
    diagram: "Create and open",
    component: "Create component and open",
    template: "Create template",
  },
  choose: "choose a kind",
  toTheForm: "to the form",
  createKey: "create",
  createFailed: {
    diagram: "Could not create the diagram",
    component: "Could not create the component",
    template: "Could not create the template",
  },
  createdNotOpened: "Created, but not opened",
  previewFailed: "Atlas cannot write this file",
  required: "required",
  announceKind: (label: string, lead: string, note: string) =>
    `${label} selected. ${lead} ${note}`,
  announceComing: (label: string) =>
    `${label} is coming next and cannot be selected yet. Only ${listText(
      IMPLEMENTED_KINDS.map((kind) => KIND_LABELS[kind]),
    )} can be created now.`,
  /** The Document step (hosted only). */
  makes: "What are you making",
  makeDiagram: "Diagram",
  makeDocument: "Document",
  documentNote: "Written as Markdown, with a live preview and saved versions.",
  documentDescription:
    "Name your document and choose a starting point. Atlas opens it for editing.",
  /** The Document step's kind cards and "Start from" list (`document-create-start.tsx`). */
  documentStep: DOCUMENT_CREATE_LABELS,
  documentSubmit: "Create document and open",
  documentFailed: "Could not create the document",
  whiteboardSubmit: "Create whiteboard and open",
  whiteboardFolderRefused:
    "Whiteboards are saved with diagrams, never under Components or Catalog.",
  /** The Story step (hosted only; DG-228): its words are `STORY_CREATE_LABELS`. */
  makeStory: "Story",
  announceStory:
    "Story selected. A story with a default route, made from a starter.",
  makeWhiteboard: "Whiteboard",
  announceWhiteboard:
    "Whiteboard selected. A board of notes, shapes and frames, made from a starter.",
  documentFolderRefused:
    "Documents are saved with diagrams, never under Components or Catalog.",
  announceDocument:
    "Document selected. Markdown page. Written next to your diagrams, with a live preview.",
  menuCreate: "Create…",
  menuNewComponent: "New component…",
} as const;

interface KindCopy {
  label: string;
  best: string;
  lead: string;
  note: string;
  facts: readonly [string, string, string];
}

/**
 * Card copy, from the mock. The names are D3's `KIND_LABELS` and the "best for" lines DG-99's
 * `KIND_BEST_FOR` (shared with MCP `diagram_kinds`); the rest is this dialog's.
 */
const KIND_COPY: Record<DiagramKind, KindCopy> = {
  architecture: {
    label: KIND_LABELS.architecture,
    best: KIND_BEST_FOR.architecture,
    lead: "Technical graph.",
    note: "Connect systems and flows, arranged automatically. Switch between technical and visual views.",
    facts: [
      "ELK layered",
      "Free positions under layout: manual",
      "Technical · Visual",
    ],
  },
  marketecture: {
    label: KIND_LABELS.marketecture,
    best: KIND_BEST_FOR.marketecture,
    lead: "Box model, no wires needed.",
    // DG-93 D2c: the strip says what ships: the lane-grid engine, tile reorder and region
    // weights under layout: manual (an order and weights, never positions) and Slide / Canvas.
    note: "Arrange regions and tiles into a clear overview. Reorder tiles and resize regions in manual layout.",
    facts: [
      "Lane-grid box model",
      "Reorder tiles and resize regions under layout: manual",
      "Slide · Canvas",
    ],
  },
  process: {
    label: KIND_LABELS.process,
    best: KIND_BEST_FOR.process,
    lead: "Flowchart with swimlanes.",
    // DG-94: the strip says what ships: the swimlane-layered engine, dragging a step within its
    // lane under Manual (P4c) and no lenses.
    note: "Show steps, decisions, lanes and phases. Steps stay in their lanes; manual layout lets you adjust their positions.",
    facts: ["Swimlane layered", "Drag within a lane", "No lenses"],
  },
  sequence: {
    label: KIND_LABELS.sequence,
    best: KIND_BEST_FOR.sequence,
    lead: "Two-axis grid.",
    // DG-92: the strip says what ships: participants reorder under manual layout; Full and Compact.
    note: "Participants across, time down; activations and alt/loop fragments come from the messages. Only participant order is draggable.",
    facts: [
      "Two-axis grid",
      "Participants reorder under layout: manual",
      "Full · Compact",
    ],
  },
  erd: {
    label: KIND_LABELS.erd,
    best: KIND_BEST_FOR.erd,
    lead: "Entities with column rows.",
    // DG-95 E5: the strip says what ships: ELK layered (or stress, or a star) with row-anchored
    // relations, no dragging (the layout is always the family's) and the three view modes.
    // The organization pack may name where a data model is imported from (`erd.createNote`).
    note: wording(
      "erd.createNote",
      "Relations attach to the right row with crow's-foot ends. The layout is always automatic.",
    ),
    facts: [
      "ELK layered with row ports",
      "No dragging",
      "All columns · Keys · Names",
    ],
  },
  tree: {
    label: KIND_LABELS.tree,
    best: KIND_BEST_FOR.tree,
    lead: "Tidy tree or radial.",
    // DG-96 T3: the strip says what ships: d3-hierarchy tidy (TB or LR) or radial, and no lenses.
    // DG-96 T4: under manual layout a card reorders among its siblings (the order is written).
    note: "Nodes with children; cross links are dashed and never move anything. Under manual layout you reorder siblings; only the order is written.",
    facts: [
      "Tidy tree (d3-hierarchy) or radial",
      "Reorder siblings under layout: manual",
      "Tidy · Radial",
    ],
  },
  illustration: {
    label: KIND_LABELS.illustration,
    best: KIND_BEST_FOR.illustration,
    lead: "A whitepaper figure, placed on a grid.",
    // DG-174: the strip says what ships: the flat projection on the 8 px grid, no dragging (every
    // `at` is written in the file) and no lenses.
    note: "Tiles, regions, stacks, rings and arrows drawn in the brand line style; every element sits where its at: puts it on the 8 px grid.",
    facts: [
      "Flat projection, 8 px grid",
      "Positions written in the file",
      "No lenses",
    ],
  },
};

// ── Where a new diagram goes ────────────────────────────────────────────────────────────

/** What one opening of the dialog reads: the starters, and the folders it can save into. */
export interface CreateSources {
  sources: StarterSource[];
  /** Workspace files the starters were read from (none in hosted mode). */
  files: readonly WorkspaceFile[];
  /** The folder tree, keeping `selected` even when nothing lists it yet. */
  folders(selected: string): readonly FolderNode[];
}

/** Created: `open` shows it (after the dialog closed); or created but not opened, and why. */
export type CreateResult = { open: () => void } | { notOpened: string };

/**
 * Where the dialog saves (owner decision of 2026-10-06). A folder value is a folder ID; the
 * target names it.
 */
export interface CreateTarget {
  initialFolder(initial: CreateDialogProps["initial"]): string;
  load(): Promise<CreateSources>;
  /**
   * The role a new item has in `folder`. `requested` is the role the entry point asked for
   * ("New component…"): hosted Personal has no Components folder (DG-297), so it honors it there.
   */
  roleOf(folder: string, requested?: CreateRole): CreateRole;
  /** How the folder button reads the selected folder, outermost first. */
  trail(folder: string): string[];
  /** The folders above `folder`, outermost first: what the tree opens to show it. */
  ancestors(folder: string): string[];
  /** Where the new document will be, shown under Name and above the preview. */
  location(role: CreateRole, name: string, folder: string): string;
  /** The words before `location` under Name. */
  nameHint: string;
  /** The line under Folder: what a document saved there is. */
  savesAs(role: CreateRole): string;
  /** Create it. Throws, with nothing created, when it cannot be. */
  create(input: WriteInput): Promise<CreateResult>;
  /**
   * The Document step (DG-136). Absent where the target stores no
   * documents.
   */
  documents?: DocumentCreation;
  /** The Story step (DG-228). Absent where the target creates no stories. */
  stories?: StoryCreation;
  /** The Whiteboard step (DG-533). Absent where the target creates no whiteboards. */
  whiteboards?: WhiteboardCreation;
  /** The Chart step (DG-554). Absent where the target creates no charts. */
  charts?: ChartCreation;
  /**
   * DG-329: the designs the Story and Document steps offer, read once per opening. Absent where
   * the target has none: the story or document then names what its starter names.
   */
  designs?(): Promise<HostedDesign>;
}

/** What a target that creates stories adds to the dialog. */
export interface StoryCreation {
  /** Whether a story may be saved in this folder. */
  allowed(folder: string): boolean;
  /** The folder a new story starts in: the entry point's when allowed, else the default. */
  initialFolder(initial: CreateDialogProps["initial"]): string;
  /** The folders a story may be saved in, keeping `selected` when it is one of them. */
  folders(selected: string): readonly FolderNode[];
  /** The starters (Public › Templates) and the brand's outlines, read once per opening. */
  load(): Promise<StoryStartSet>;
  /** Create it with `text` as the first revision (the preview's exact text). Throws on failure. */
  create(input: {
    name: string;
    folder: string;
    text: string;
  }): Promise<CreateResult>;
}

/** What a target that creates whiteboards adds to the dialog (DG-533). */
export interface WhiteboardCreation {
  /** Whether a whiteboard may be saved in this folder. */
  allowed(folder: string): boolean;
  /** The folder a new whiteboard starts in: the entry point's when allowed, else the default. */
  initialFolder(initial: CreateDialogProps["initial"]): string;
  /** The folders a whiteboard may be saved in, keeping `selected` when it is one of them. */
  folders(selected: string): readonly FolderNode[];
  /** The line under Folder. */
  savesAs: string;
  /**
   * The whiteboards of Public › Templates, offered after the built-in starters (read once per
   * opening of the step). A failure leaves only the built-in starters.
   */
  templates?(): Promise<DocumentTemplate[]>;
  /** Create it with `text` as the first revision (the preview's exact text). Throws on failure. */
  create(input: {
    name: string;
    folder: string;
    text: string;
  }): Promise<CreateResult>;
}

/** What a target that creates charts adds to the dialog (DG-554). */
export interface ChartCreation {
  /** Whether a chart may be saved in this folder. */
  allowed(folder: string): boolean;
  /** The folder a new chart starts in: the entry point's when allowed, else the default. */
  initialFolder(initial: CreateDialogProps["initial"]): string;
  /** The folders a chart may be saved in, keeping `selected` when it is one of them. */
  folders(selected: string): readonly FolderNode[];
  /** The line under Folder. */
  savesAs: string;
  /**
   * DG-555: the charts of Public › Templates, offered after the three arrangements (read once
   * per opening of the step). A failure leaves only the arrangements.
   */
  templates?(): Promise<ChartTemplate[]>;
  /** Create it with `text` as the first revision (the preview's exact text). Throws on failure. */
  create(input: {
    name: string;
    folder: string;
    text: string;
  }): Promise<CreateResult>;
}

/** What a target that stores Markdown documents adds to the dialog. */
export interface DocumentCreation {
  /** Whether a document may be saved in this folder. */
  allowed(folder: string): boolean;
  /** The folder a new document starts in: the entry point's when allowed, else the default. */
  initialFolder(initial: CreateDialogProps["initial"]): string;
  /** The folders a document may be saved in, keeping `selected` when it is one of them. */
  folders(selected: string): readonly FolderNode[];
  /** The first revision's text for a name: what the preview shows and Create sends. */
  source(name: string): string;
  /** The line under Folder. */
  savesAs: string;
  /**
   * The templates the Document step may start from (read once per opening of the step). A
   * failure leaves only the kinds' outlines.
   */
  templates?(): Promise<DocumentTemplate[]>;
  /**
   * Create it with `text` as the first revision (the preview's exact text; a copy, never a link).
   * Without `text` the target writes `source(name)`. Throws, with nothing created, when it cannot.
   */
  create(input: {
    name: string;
    folder: string;
    text?: string;
  }): Promise<CreateResult>;
  /**
   * DG-388: "Start from: A file": a YAML file imported as a document, or a PDF or Office file
   * converted into a private draft (each by its type). Absent where the target imports no files.
   */
  files?: FileImportCreation;
}

/** What a target that imports files adds to the Document step. */
export interface FileImportCreation {
  /** Whether this Atlas has a convert service (read once per opening of the step). */
  available(): Promise<boolean>;
  /**
   * Import `file` into `folder` by its type; `convert`: whether this Atlas converts PDF and
   * Office files (as `available` answered). Throws, with nothing created, when refused.
   */
  create(input: {
    folder: string;
    file: File;
    convert: boolean;
  }): Promise<CreateResult>;
}

// ── The dialog ──────────────────────────────────────────────────────────────────────────

export interface CreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * What an entry point preselects: the folder the user is in. A `role` with no folder of its
   * own starts in that role's base folder ("New component…" outside Components: `components/`).
   */
  initial?: {
    role?: CreateRole;
    folder?: string;
    /** Preserve the asset kind named by the entry command. */
    kind?: "diagram" | "doc" | "story" | "whiteboard" | "chart";
    /** Prefilled Name and Description (Catalog's "Create component": the entry's own). */
    name?: string;
    description?: string;
    /** The catalog entry a new component links to; written only while saving a component. */
    link?: CatalogLink & { label: string };
  };
  /** Where focus goes back to when the dialog closes without creating. */
  returnFocus?: () => HTMLElement | null;
  /** Where the new document goes (hosted: `managed/create-target.ts`). */
  target: CreateTarget;
}

/**
 * Dark only: the selected segment's fill sits within a few values of its track, so a ring is its
 * shape, as on Properties' `segmented-field-segment` (src/index.css). A keyboard focus keeps its own.
 */
/** What the dialog makes: a diagram, or where the target stores them a document, story or board. */
type Making = "diagram" | "doc" | "story" | "whiteboard" | "chart";

/** DG-533: the whiteboard kind's icon, as the folder lists and search show it. */
const WhiteboardIcon = assetKind("whiteboard").icon;

/** DG-554: the chart kind's icon, as the folder lists and search show it. */
const ChartIcon = assetKind("chart").icon;

const MAKING_SEGMENT =
  "dark:data-[state=on]:not-focus-visible:[box-shadow:inset_0_0_0_1px_var(--input)]";

/**
 * The Name field's blur handler: marks the name touched, but when a pointer press took focus off
 * the field, only once that press has ended. Shown at once, the name's error line pushes
 * everything below the field down under the pointer, so the press's release lands beside the
 * control it started on (Document, Story, a kind card) and its click is lost: the first click on
 * Document in a just-opened dialog did nothing (DG-359, `imageAssetWalk`).
 */
function useTouchAfterPress(setTouched: (touched: true) => void): () => void {
  const pressing = useRef(false);
  useEffect(() => {
    const down = () => {
      pressing.current = true;
    };
    const up = () => {
      pressing.current = false;
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
    };
  }, []);
  return useCallback(() => {
    if (!pressing.current) {
      setTouched(true);
      return;
    }
    const ended = () => {
      document.removeEventListener("pointerup", ended, true);
      document.removeEventListener("pointercancel", ended, true);
      // After the release's click, which the browser dispatches right after `pointerup`.
      setTimeout(() => setTouched(true), 0);
    };
    document.addEventListener("pointerup", ended, true);
    document.addEventListener("pointercancel", ended, true);
  }, [setTouched]);
}

export function CreateDialog({
  open,
  onOpenChange,
  initial,
  returnFocus,
  target,
}: CreateDialogProps) {
  // Mounted per open: every opening starts from the entry point's own preselection.
  // While a create is in flight nothing may close the dialog (Escape, a click outside, the close
  // button, Cancel): the write could otherwise finish behind it, or fail unseen.
  const pending = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && pending.current) return;
        onOpenChange(next);
      }}
    >
      {open ? (
        <CreateDialogContent
          pendingRef={pending}
          close={() => onOpenChange(false)}
          initial={initial}
          returnFocus={returnFocus}
          target={target}
        />
      ) : null}
    </Dialog>
  );
}

function CreateDialogContent({
  close,
  pendingRef,
  initial,
  returnFocus,
  target,
}: {
  close: () => void;
  pendingRef: { current: boolean };
  initial: CreateDialogProps["initial"];
  returnFocus: CreateDialogProps["returnFocus"];
  target: CreateTarget;
}) {
  const fieldsColumn = useMoreBelow<HTMLElement>();
  const [kind, setKind] = useState<DiagramKind>(DEFAULT_DIAGRAM_KIND);
  // Diagram or (where the target stores them) Document. A document is not a diagram kind: the
  // kind cards, starters and description do not apply to it.
  const documents = target.documents;
  const stories = target.stories;
  const whiteboards = target.whiteboards;
  const charts = target.charts;
  const [making, setMaking] = useState<Making>(() =>
    initial?.kind === "doc" && documents
      ? "doc"
      : initial?.kind === "story" && stories
        ? "story"
        : initial?.kind === "whiteboard" && whiteboards
          ? "whiteboard"
          : initial?.kind === "chart" && charts
            ? "chart"
            : "diagram",
  );
  const isDocument = making === "doc" && documents !== undefined;
  const isStory = making === "story" && stories !== undefined;
  // DG-533: the Whiteboard step: the start (blank first) and the templates, read lazily the
  // first time the step is shown (null until then).
  const isWhiteboard = making === "whiteboard" && whiteboards !== undefined;
  // DG-554: the Chart step. DG-555: the reader's question, the form, how it starts (an
  // arrangement or a house template, read lazily the first time the step is shown) and the
  // author's own data.
  const isChart = making === "chart" && charts !== undefined;
  const [chartTemplates, setChartTemplates] = useState<ChartTemplate[] | null>(
    null,
  );
  const chartStep = useChartCreate(chartTemplates ?? []);
  const [boardStart, setBoardStart] = useState("blank");
  const [boardTemplates, setBoardTemplates] = useState<
    DocumentTemplate[] | null
  >(null);
  // Bumped by a failed whiteboard create: focus goes back to Create once it is enabled again.
  const [focusCreate, setFocusCreate] = useState(0);
  // The Story step: the starter, the slide kind a linear deck follows, and the starters read
  // lazily the first time the step is shown (null until then).
  const [storyPick, setStoryChoice] = useState<StoryStarterId>("linear-deck");
  const [slideKind, setSlideKind] = useState<string | null>(null);
  const [storySet, setStorySet] = useState<StoryStartSet | null>(null);
  // The designs (DG-329), read the first time a step that offers them is shown; the pick is the
  // person's own, the default stays preselected until they make one.
  const designsTarget = target.designs;
  const [designs, setDesigns] = useState<DesignsState | null>(null);
  const [storyDesignPick, setStoryDesignPick] = useState<string | null>(null);
  const [docDesignPick, setDocDesignPick] = useState<string | null>(null);
  // The folder decides the role; there is nothing else to choose.
  const [folder, setFolder] = useState(() => target.initialFolder(initial));
  // Whether the person chose the folder: until then switching between Diagram and Document
  // follows each one's default folder (DG-180: a document defaults to the open folder, else the Personal top).
  const [folderPicked, setFolderPicked] = useState(false);
  const pickFolder = (next: string) => {
    setFolderPicked(true);
    setFolder(next);
  };
  const role = target.roleOf(folder, initial?.role);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const link = initial?.link ?? null;
  const [touched, setTouched] = useState(false);
  const touchAfterPress = useTouchAfterPress(setTouched);
  const [starterId, setStarterId] = useState(BLANK_STARTER);
  // Blank, Template or Example (DG-200); Template and Example list their entries below.
  const [starterGroup, setStarterGroup] = useState<StarterGroup>("blank");
  const [previewOpen, setPreviewOpen] = useState(false);
  // The Document step: the kind (Blank first), what to start from, and the templates, read
  // lazily the first time the step is shown (null until then).
  const [docChoice, setDocChoice] = useState<DocumentChoiceId>(BLANK_CHOICE.id);
  const [docStart, setDocStart] = useState(OUTLINE_OPTION);
  const [docTemplates, setDocTemplates] = useState<DocumentTemplate[] | null>(
    null,
  );
  // DG-388: whether a file may be the start (asked the first time the step is shown), and it.
  const [fileImport, setFileImport] = useState<FileImportState>(null);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState<CreateSources | null>(null);
  const [pending, setPending] = useState(false);
  const created = useRef(false);
  const ids = useId();

  useEffect(() => {
    let cancelled = false;
    void target
      .load()
      .then((result) => !cancelled && setLoaded(result))
      .catch(
        () =>
          !cancelled &&
          setLoaded({ sources: [], files: [], folders: () => [] }),
      );
    return () => {
      cancelled = true;
    };
  }, [target]);

  useEffect(() => {
    if (!isDocument || docTemplates !== null) return;
    let cancelled = false;
    // No listing, or a failed one: only the outlines are offered.
    void (documents?.templates?.() ?? Promise.resolve([] as DocumentTemplate[]))
      .catch(() => [] as DocumentTemplate[])
      .then((list) => !cancelled && setDocTemplates(list));
    return () => {
      cancelled = true;
    };
  }, [isDocument, docTemplates, documents]);
  useEffect(() => {
    if (!isWhiteboard || boardTemplates !== null) return;
    let cancelled = false;
    // No listing, or a failed one: only the built-in starters are offered.
    void (
      whiteboards?.templates?.() ?? Promise.resolve([] as DocumentTemplate[])
    )
      .catch(() => [] as DocumentTemplate[])
      .then((list) => !cancelled && setBoardTemplates(list));
    return () => {
      cancelled = true;
    };
  }, [isWhiteboard, boardTemplates, whiteboards]);
  useEffect(() => {
    if (!isChart || chartTemplates !== null) return;
    let cancelled = false;
    // No listing, or a failed one: only the arrangements are offered.
    void (charts?.templates?.() ?? Promise.resolve([] as ChartTemplate[]))
      .catch(() => [] as ChartTemplate[])
      .then((list) => !cancelled && setChartTemplates(list));
    return () => {
      cancelled = true;
    };
  }, [isChart, chartTemplates, charts]);
  useEffect(() => {
    if (focusCreate === 0) return;
    document
      .getElementById(`${ids}-name`)
      ?.closest('[role="dialog"]')
      ?.querySelector<HTMLButtonElement>('[data-slot="dialog-shell-primary"]')
      ?.focus();
  }, [focusCreate, ids]);
  useEffect(() => {
    const files = documents?.files;
    if (!isDocument || !files || fileImport !== null) return;
    setFileImport("checking");
    // A failed read is an Atlas that cannot import files now: the option says so.
    void files.available().then(
      (available) => setFileImport(available ? "available" : "unavailable"),
      () => setFileImport("unavailable"),
    );
  }, [isDocument, documents, fileImport]);
  useEffect(() => {
    if (!isStory || storySet !== null || !stories) return;
    let cancelled = false;
    // A failed read leaves an empty set: every starter then says it is not available.
    void stories
      .load()
      .catch((): StoryStartSet => ({ templates: {}, brands: {} }))
      .then((set) => {
        if (cancelled) return;
        setStorySet(set);
        // The first available starter, when the default is not. Which design is chosen only
        // matters to a linear deck without its own starter text, when there is one design.
        const only = preselectedDesign(Object.keys(set.brands), null);
        const first = STORY_STARTERS.find((entry) =>
          starterAvailable(set, entry.id, only),
        );
        if (first)
          setStoryChoice((now) =>
            starterAvailable(set, now, only) ? now : first.id,
          );
      });
    return () => {
      cancelled = true;
    };
  }, [isStory, storySet, stories]);
  // The latest read answers. Starting one ends `designsWanted`, so the effect that started it must
  // not cancel it on that change, or the read's answer is dropped and the cards load for ever.
  const designsRead = useRef(0);
  const readDesigns = useCallback(() => {
    if (!designsTarget) return;
    designsRead.current += 1;
    const read = designsRead.current;
    setDesigns({ status: "loading" });
    designsTarget().then(
      (hosted) => {
        rememberDesignCounts(hosted.data);
        if (designsRead.current === read)
          setDesigns({ status: "ready", hosted });
      },
      () => {
        if (designsRead.current === read) setDesigns({ status: "failed" });
      },
    );
  }, [designsTarget]);
  const designsWanted = (isStory || isDocument) && designs === null;
  // Once read it stays; Try again reads it anew.
  useEffect(() => {
    if (designsWanted) readDesigns();
  }, [designsWanted, readDesigns]);
  const designData = designs?.status === "ready" ? designs.hosted.data : null;
  const docChoiceEntry =
    DOCUMENT_KIND_CHOICES.find((entry) => entry.id === docChoice) ??
    BLANK_CHOICE;
  const docOptions = useMemo(
    () =>
      documentStartOptions(
        docChoiceEntry,
        docTemplates ?? [],
        designData?.documentDesigns.map((design) => design.label),
        fileImport,
      ),
    [docChoiceEntry, docTemplates, designData, fileImport],
  );
  const docStartId = docOptions.some(
    (option) => option.id === docStart && !option.disabled,
  )
    ? docStart
    : OUTLINE_OPTION;
  // The draft's title and text come from the file: no name, no preview, a file to choose.
  const fromFile = isDocument && docStartId === FILE_OPTION;

  const starters = useMemo(
    () => listStarters(kind, loaded?.sources ?? []),
    [kind, loaded],
  );
  const starter =
    starters.find((entry) => entry.id === starterId) ?? starters[0] ?? null;
  // A folder an entry point asked for that the tree does not list yet stays selectable.
  const folders = useMemo(
    () =>
      isStory
        ? (stories?.folders(folder) ?? [])
        : isWhiteboard
          ? (whiteboards?.folders(folder) ?? [])
          : isChart
            ? (charts?.folders(folder) ?? [])
            : isDocument
              ? (documents?.folders(folder) ?? [])
              : (loaded?.folders(folder) ?? []),
    [
      loaded,
      folder,
      isDocument,
      documents,
      isStory,
      stories,
      isWhiteboard,
      whiteboards,
      isChart,
      charts,
    ],
  );

  const trimmed = name.trim();
  // Hosted Create makes documents and stories too: the "What are you making" choice beside Name.
  const hasMaking = Boolean(documents || stories || whiteboards || charts);
  const empty = trimmed === "" && !fromFile;
  const showError = empty && touched;
  const path = target.location(role, trimmed || "Untitled", folder);
  // The design a new story names: the pick, else the tenant's default, else the only one. Without
  // a design list (no `target.designs`) the designs whose outlines the starters read.
  const storyDesignNames = designsTarget
    ? (designData?.storyDesigns.map((design) => design.name) ?? [])
    : Object.keys(storySet?.brands ?? {});
  const storyDesign =
    storyDesignPick && storyDesignNames.includes(storyDesignPick)
      ? storyDesignPick
      : preselectedDesign(
          storyDesignNames,
          designData?.storyDesigns.find((design) => design.isDefault)?.name ??
            null,
        );
  // The starter in force: the person's, while the design chosen can draw it.
  const storyChoice = starterInForce(storySet, storyPick, storyDesign);
  // A linear deck's slide kinds and placeholders come from the design: unknown until both reads.
  const storyDesignWaits =
    isStory &&
    Boolean(stories) &&
    (storySet === null ||
      (designsTarget !== undefined &&
        (designs === null || designs.status === "loading")));
  const docDesignNames =
    designData?.documentDesigns.map((design) => design.name) ?? [];
  const docBase = useMemo(
    () =>
      isDocument && documents
        ? documentPreview(
            docChoice,
            docStartId,
            docTemplates ?? [],
            trimmed || "Untitled",
          )
        : null,
    [isDocument, documents, docChoice, docStartId, docTemplates, trimmed],
  );
  const docDesign =
    docDesignPick && docDesignNames.includes(docDesignPick)
      ? docDesignPick
      : documentPreselection(
          docBase?.text ?? null,
          docDesignNames,
          designData?.documentDesigns.find((design) => design.isDefault)
            ?.name ?? null,
        );
  const chartMade = isChart ? chartStep.textFor(trimmed || "Untitled") : null;
  const chartText = chartMade?.text ?? "";
  const chartError = chartMade?.error ?? "";
  const preview = useMemo(() => {
    if (isChart)
      return chartError
        ? { text: null, error: chartError as string | null }
        : { text: chartText, error: null as string | null };
    if (isWhiteboard)
      return {
        text: whiteboardStartText(
          boardTemplates ?? [],
          boardStart,
          trimmed || "Untitled",
        ),
        error: null as string | null,
      };
    if (isStory && stories)
      return storySet === null
        ? { text: null, error: STORY_CREATE_LABELS.readingTemplates }
        : storyDesignWaits && storyChoice === "linear-deck"
          ? { text: null, error: STORY_CREATE_LABELS.readingDesigns }
          : storyStartText(
              storySet,
              storyChoice,
              slideKind,
              trimmed || "Untitled",
              storyDesign,
            );
    if (isDocument && documents)
      return docBase?.text && docDesign
        ? {
            text: setDesignName(docBase.text, "design", docDesign),
            error: null as string | null,
          }
        : (docBase ?? { text: null, error: null as string | null });
    try {
      return {
        text: textFor({
          kind,
          role,
          name: trimmed || "Untitled",
          description: description.trim(),
          folder,
          starter,
          link,
        }),
        error: null as string | null,
      };
    } catch (failure) {
      return {
        text: null,
        error: failure instanceof Error ? failure.message : String(failure),
      };
    }
  }, [
    kind,
    role,
    trimmed,
    description,
    folder,
    starter,
    link,
    isDocument,
    documents,
    docBase,
    docDesign,
    isStory,
    stories,
    storySet,
    storyDesignWaits,
    storyChoice,
    slideKind,
    storyDesign,
    isWhiteboard,
    boardTemplates,
    boardStart,
    isChart,
    chartText,
    chartError,
  ]);
  // While the designs load nothing is written yet; several without a default wait for a pick. A
  // story with no design to name cannot be saved at all (a document can: it prints plain).
  const designBlocks =
    (isStory || isDocument) &&
    designsTarget !== undefined &&
    (designs === null ||
      designs.status === "loading" ||
      (isStory && designData !== null && storyDesignNames.length === 0) ||
      (designData !== null &&
        (isStory ? storyDesignNames : docDesignNames).length > 1 &&
        (isStory ? storyDesign : docDesign) === null));
  const ready =
    loaded !== null &&
    (fromFile ? docFile !== null : preview.error === null && !designBlocks);
  // A file Atlas cannot write opens the disclosure: its reason is why Create is disabled. Starters
  // still being read are no such reason: the disclosure would open and close by itself.
  const previewReading =
    preview.error === STORY_CREATE_LABELS.readingTemplates ||
    preview.error === STORY_CREATE_LABELS.readingDesigns;
  const showPreview =
    previewOpen || (preview.error !== null && !previewReading && !fromFile);
  // Read, and none to name: a story that cannot be saved has nothing left to fill in.
  const noStoryDesign =
    designsTarget !== undefined &&
    designData !== null &&
    storyDesignNames.length === 0;

  const submit = () => {
    if (pending) return;
    if (empty) {
      setTouched(true);
      document.getElementById(`${ids}-name`)?.focus();
      return;
    }
    if (!ready) return;
    setPending(true);
    pendingRef.current = true;
    setError(null);
    (fromFile && documents?.files && docFile
      ? documents.files.create({
          folder,
          file: docFile,
          convert: fileImport === "available",
        })
      : isChart && charts
        ? charts.create({ name: trimmed, folder, text: preview.text ?? "" })
        : isWhiteboard && whiteboards
          ? whiteboards.create({
              name: trimmed,
              folder,
              // Exactly what the preview shows.
              text: preview.text ?? "",
            })
          : isStory && stories
            ? stories.create({
                name: trimmed,
                folder,
                // Exactly what the preview shows.
                text: preview.text ?? "",
              })
            : isDocument && documents
              ? documents.create({
                  name: trimmed,
                  folder,
                  // Exactly what the preview shows.
                  text: preview.text ?? undefined,
                })
              : target.create({
                  kind,
                  role,
                  name: trimmed,
                  description: description.trim(),
                  folder,
                  starter,
                  link,
                })
    ).then(
      (result) => {
        created.current = true;
        pendingRef.current = false;
        close();
        if ("open" in result) {
          result.open();
          return;
        }
        // It exists; only the navigation was refused. Say so, once.
        toast.error(CREATE_LABELS.createdNotOpened, {
          description: result.notOpened,
        });
      },
      (failure: unknown) => {
        // Nothing was written: keep every field and say why, here.
        pendingRef.current = false;
        setPending(false);
        setError(failure instanceof Error ? failure.message : String(failure));
        // DG-533: focus goes back to Create, so trying again is one key away.
        if (isWhiteboard || isChart) setFocusCreate((n) => n + 1);
      },
    );
  };

  const selectMaking = (next: Making) => {
    if (next === making) return;
    setMaking(next);
    // Until the person picks a folder, each choice starts in its own default folder. A document
    // is refused in some folders a diagram goes to: move a picked one to where it is allowed.
    if (next === "story" && stories) {
      if (!folderPicked) setFolder(stories.initialFolder(initial));
      else if (!stories.allowed(folder))
        setFolder(stories.initialFolder(undefined));
    } else if (next === "doc" && documents) {
      if (!folderPicked) setFolder(documents.initialFolder(initial));
      else if (!documents.allowed(folder))
        setFolder(documents.initialFolder(undefined));
    } else if (next === "whiteboard" && whiteboards) {
      if (!folderPicked) setFolder(whiteboards.initialFolder(initial));
      else if (!whiteboards.allowed(folder))
        setFolder(whiteboards.initialFolder(undefined));
    } else if (next === "chart" && charts) {
      if (!folderPicked) setFolder(charts.initialFolder(initial));
      else if (!charts.allowed(folder))
        setFolder(charts.initialFolder(undefined));
    } else if (
      next === "diagram" &&
      (documents || stories || whiteboards || charts) &&
      !folderPicked
    )
      setFolder(target.initialFolder(initial));
    setError(null);
    setAnnouncement((previous) => {
      const text =
        next === "story"
          ? CREATE_LABELS.announceStory
          : next === "whiteboard"
            ? CREATE_LABELS.announceWhiteboard
            : next === "chart"
              ? CHART_LABELS.announce
              : next === "doc"
                ? CREATE_LABELS.announceDocument
                : CREATE_LABELS.announceKind(
                    KIND_COPY[kind].label,
                    KIND_COPY[kind].lead,
                    KIND_COPY[kind].note,
                  );
      return previous === text ? `${text}\u00a0` : text;
    });
  };
  const selectDocChoice = (next: DocumentKindChoice) => {
    setDocChoice(next.id);
    // Another kind has other templates: start from its outline again.
    if (next.id !== docChoice) setDocStart(OUTLINE_OPTION);
    setAnnouncement((previous) => {
      const text = CREATE_LABELS.documentStep.announce(next);
      return previous === text ? `${text}\u00a0` : text;
    });
  };
  const selectKind = (next: DiagramKind) => {
    setKind(next);
    // Another kind has other starters: start from its Blank again.
    if (next !== kind) {
      setStarterId(BLANK_STARTER);
      setStarterGroup("blank");
    }
    setAnnouncement((previous) => {
      const text = CREATE_LABELS.announceKind(
        KIND_COPY[next].label,
        KIND_COPY[next].lead,
        KIND_COPY[next].note,
      );
      // An identical string is not announced twice: alternate a trailing space.
      return previous === text ? `${text}\u00a0` : text;
    });
  };
  const selectStarterGroup = (next: StarterGroup) => {
    setStarterGroup(next);
    setStarterId(groupStarter(starters, next));
  };
  const refuseKind = (next: DiagramKind) =>
    setAnnouncement((previous) => {
      const text = CREATE_LABELS.announceComing(KIND_COPY[next].label);
      return previous === text ? `${text}\u00a0` : text;
    });

  const mac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A portalled popover (the folder tree) keeps its own keys: they are not this form's.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  };

  const copy = KIND_COPY[kind];

  // DG-200: the keyboard shortcuts, in a tooltip on a small button beside the kind heading
  // (hover or focus shows it), not a line of footer text. Hidden on a phone, as before.
  const keysHint = (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={CREATE_LABELS.keys}
            data-slot="create-keys"
            className="hidden text-muted-foreground sm:inline-flex"
          >
            <Keyboard aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" data-slot="create-keys-hint">
          <span className="flex items-center gap-1">
            {isDocument ? null : (
              <>
                <Kbd>←</Kbd> <Kbd>→</Kbd> {CREATE_LABELS.choose} ·{" "}
              </>
            )}
            <Kbd>Tab</Kbd> {CREATE_LABELS.toTheForm} ·{" "}
            <Kbd>{mac ? "⌘" : "Ctrl"}</Kbd>
            <Kbd>↵</Kbd> {CREATE_LABELS.createKey}
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  return (
    <DialogShell
      size="xl"
      onSubmit={() => submit()}
      title={CREATE_LABELS.title}
      description={
        isChart
          ? CHART_LABELS.description
          : isWhiteboard
            ? WHITEBOARD_LABELS.description
            : isStory
              ? STORY_CREATE_LABELS.description
              : isDocument
                ? CREATE_LABELS.documentDescription
                : CREATE_LABELS.description
      }
      secondary={{ label: CREATE_LABELS.cancel, disabled: pending }}
      primary={{
        label: isChart
          ? CHART_LABELS.submit
          : isWhiteboard
            ? CREATE_LABELS.whiteboardSubmit
            : isStory
              ? STORY_CREATE_LABELS.submit
              : isDocument
                ? CREATE_LABELS.documentSubmit
                : CREATE_LABELS.submit[role],
        // Disabled while the name is empty, the starters load, or the file cannot be built.
        disabled: empty || pending || !ready,
        // DG-533: a whiteboard's create says it is running.
        busy: (isWhiteboard || isChart) && pending,
      }}
      onKeyDown={onKeyDown}
      onEscapeKeyDown={(event) => pendingRef.current && event.preventDefault()}
      onInteractOutside={(event) =>
        pendingRef.current && event.preventDefault()
      }
      onCloseAutoFocus={(event) => {
        const back = returnFocus?.();
        if (created.current || !back?.isConnected) return;
        event.preventDefault();
        back.focus();
      }}
      // The error sits at the start of the footer row. The shell has no row between body and
      // footer, where the error was before DG-188. DG-200: the shortcut hint left the footer for
      // a tooltip beside the kind heading (`keysHint`); the footer holds only its two buttons.
      footerStart={
        <div className="flex flex-col items-start gap-2">
          {error !== null ? (
            <p
              role="alert"
              data-slot="create-error"
              className="rounded-md border border-destructive-text/40 px-3 py-2 text-caption text-destructive-text"
            >
              <strong className="font-semibold">
                {isChart
                  ? CHART_LABELS.createFailed
                  : isWhiteboard
                    ? WHITEBOARD_LABELS.createFailed
                    : `${
                        isStory
                          ? STORY_CREATE_LABELS.failed
                          : isDocument
                            ? CREATE_LABELS.documentFailed
                            : CREATE_LABELS.createFailed[role]
                      }.`}
              </strong>{" "}
              {error}
            </p>
          ) : null}
        </div>
      }
      // One fixed height (owner rule: a modal never resizes with its content), capped at the
      // viewport less 1rem each side as before (the xl size alone caps at 90dvh). The xl size
      // lays the dialog out as a column, so the body grows to fill that height. Only the body
      // scrolls, and on wide screens only the preview inside it.
      className="h-[min(48rem,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)]"
      bodyClassName="grid flex-1 gap-x-6 gap-y-5 min-[820px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[820px]:grid-rows-[minmax(0,1fr)] min-[820px]:overflow-hidden"
    >
      <section
        className={cn(
          "@container flex min-w-0 flex-col min-[820px]:-m-1 min-[820px]:overflow-y-auto min-[820px]:border-e min-[820px]:border-border min-[820px]:p-1 min-[820px]:pe-6",
          // A document's step has the note's two lines more to hold above the fold.
          "gap-3",
        )}
      >
        {/*
          Name and "What are you making" share one row once the column is wide enough (DG-359):
          with Name above the kinds (Name first, focused on open) the stacked pair pushed the
          seventh kind card below the column at 1456x821 (DG-200). The path line, or in its
          place the error, spans the row: one line either way, so an empty Name's error does
          not grow the column (and the press that blurred Name waits for `useTouchAfterPress`).
        */}
        <div
          data-slot="create-name-row"
          className={cn(
            "grid grid-cols-1 gap-y-2",
            hasMaking &&
              "@min-[32rem]:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]:items-center @min-[32rem]:gap-x-4 @min-[32rem]:gap-y-1.5",
          )}
        >
          <FieldRoot
            invalid={showError}
            required={!fromFile}
            className="contents *:my-0"
          >
            <FieldLabel className="@min-[32rem]:col-start-1 @min-[32rem]:row-start-1">
              {CREATE_LABELS.name}
              {fromFile ? null : (
                <span
                  aria-hidden="true"
                  className="ms-0.5 text-destructive-text"
                >
                  *
                </span>
              )}
            </FieldLabel>
            <FieldControl>
              <Input
                id={`${ids}-name`}
                value={fromFile ? "" : name}
                disabled={fromFile}
                autoComplete="off"
                className="@min-[32rem]:col-start-1 @min-[32rem]:row-start-2"
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setTouched(true);
                }}
                onBlur={touchAfterPress}
              />
            </FieldControl>
            {showError ? (
              <FieldError
                role="alert"
                className="@min-[32rem]:col-span-full @min-[32rem]:row-start-3"
              >
                {CREATE_LABELS.nameError}
              </FieldError>
            ) : fromFile ? (
              <FieldDescription className="min-w-0 @min-[32rem]:col-span-full @min-[32rem]:row-start-3">
                {FILE_IMPORT_LABELS.fileHint}
              </FieldDescription>
            ) : (
              <FieldDescription className="min-w-0 @min-[32rem]:col-span-full @min-[32rem]:row-start-3">
                {target.nameHint}{" "}
                <code
                  data-slot="create-path"
                  title={path}
                  className="inline-block max-w-full truncate rounded-sm bg-surface-muted px-1 align-bottom font-mono text-meta"
                >
                  {path}
                </code>
              </FieldDescription>
            )}
          </FieldRoot>
          {hasMaking ? (
            <>
              <Text
                variant="eyebrow"
                tone="muted"
                id={`${ids}-making`}
                className="mt-1 @min-[32rem]:col-start-2 @min-[32rem]:row-start-1 @min-[32rem]:mt-0"
              >
                {CREATE_LABELS.makes}
              </Text>
              <ToggleGroup
                type="single"
                variant="segmented"
                size="sm"
                value={making}
                aria-labelledby={`${ids}-making`}
                className="justify-start @min-[32rem]:col-start-2 @min-[32rem]:row-start-2"
                onValueChange={(value) => {
                  if (value) selectMaking(value as Making);
                }}
              >
                <ToggleGroupItem value="diagram" className={MAKING_SEGMENT}>
                  {CREATE_LABELS.makeDiagram}
                </ToggleGroupItem>
                {documents ? (
                  <ToggleGroupItem value="doc" className={MAKING_SEGMENT}>
                    {CREATE_LABELS.makeDocument}
                  </ToggleGroupItem>
                ) : null}
                {stories ? (
                  <ToggleGroupItem value="story" className={MAKING_SEGMENT}>
                    {CREATE_LABELS.makeStory}
                  </ToggleGroupItem>
                ) : null}
                {whiteboards ? (
                  <ToggleGroupItem
                    value="whiteboard"
                    className={MAKING_SEGMENT}
                  >
                    <WhiteboardIcon aria-hidden="true" />
                    {CREATE_LABELS.makeWhiteboard}
                  </ToggleGroupItem>
                ) : null}
                {charts ? (
                  <ToggleGroupItem value="chart" className={MAKING_SEGMENT}>
                    <ChartIcon aria-hidden="true" />
                    {CHART_LABELS.kind}
                  </ToggleGroupItem>
                ) : null}
              </ToggleGroup>
            </>
          ) : null}
        </div>
        {isChart ? (
          <ChartFormFields step={chartStep} titleEnd={keysHint} />
        ) : isWhiteboard ? (
          <WhiteboardStarterPicker
            titleEnd={keysHint}
            templates={boardTemplates ?? []}
            value={boardStart}
            onChange={setBoardStart}
            labelId={`${ids}-board-starters`}
          />
        ) : isStory ? (
          <StoryStarterPicker
            titleEnd={keysHint}
            set={storySet}
            design={storyDesign}
            starter={storyChoice}
            onChange={(id) => {
              setStoryChoice(id);
              setAnnouncement((previous) => {
                const text = STORY_CREATE_LABELS.announce(
                  STORY_STARTERS.find((entry) => entry.id === id)?.label ?? id,
                );
                return previous === text ? `${text}\u00a0` : text;
              });
            }}
            onRefuse={(reason) =>
              setAnnouncement((previous) =>
                previous === reason ? `${reason}\u00a0` : reason,
              )
            }
            labelId={`${ids}-story-starters`}
          />
        ) : isDocument ? (
          <DocumentChoicePicker
            titleEnd={keysHint}
            choice={docChoice}
            onChange={selectDocChoice}
            labelId={`${ids}-doc-kinds`}
          />
        ) : (
          <KindPicker
            titleEnd={keysHint}
            kind={kind}
            onChange={selectKind}
            onRefuse={refuseKind}
            labelId={`${ids}-kinds`}
          />
        )}
        {/* A story's and a whiteboard's card already say all this, word for word. */}
        {isStory || isWhiteboard || isChart ? null : (
          <p
            data-slot="document-kind-note"
            className={cn(
              "text-caption text-muted-foreground",
              // Exactly its two lines where the design choice waits below it. On a phone the room
              // above takes its third line wholly below the fold, not cut through.
              isDocument ? "min-h-9 max-[819px]:mt-1.5" : "min-h-10",
            )}
          >
            <strong className="font-semibold text-foreground">
              {isDocument ? `${docChoiceEntry.label}.` : copy.lead}
            </strong>{" "}
            {isDocument
              ? `${docChoiceEntry.description} ${CREATE_LABELS.documentNote}`
              : copy.note}
          </p>
        )}
        {(isStory || isDocument) && designs ? (
          <DesignChoice
            id={`${ids}-design`}
            section={isStory ? "story" : "document"}
            state={designs}
            value={isStory ? storyDesign : docDesign}
            onChange={(name, label) => {
              if (isStory) setStoryDesignPick(name);
              else setDocDesignPick(name);
              // The starter moves when this design cannot draw it: said, not only shown.
              const moved = isStory
                ? starterInForce(storySet, storyPick, name)
                : storyChoice;
              const said = DESIGN_CHOICE_LABELS.announce(label);
              const starterLabel = (id: StoryStarterId) =>
                STORY_STARTERS.find((entry) => entry.id === id)?.label ?? id;
              setAnnouncement((previous) => {
                const text =
                  moved === storyChoice
                    ? said
                    : `${said} ${STORY_CREATE_LABELS.movedTo(starterLabel(storyChoice), starterLabel(moved))}`;
                return previous === text ? `${text}\u00a0` : text;
              });
            }}
            onRetry={readDesigns}
          />
        ) : null}
        {!isDocument && !isStory && !isWhiteboard && !isChart ? (
          <Collapsible>
            <CollapsibleTrigger className="flex items-center gap-1 text-meta text-muted-foreground focus-ring">
              <ChevronRight aria-hidden="true" className="size-4" />
              Layout and editing details
            </CollapsibleTrigger>
            <CollapsibleContent>
              <dl
                className={cn(
                  "grid grid-cols-3 gap-2 border-t border-border pt-3",
                  (isDocument || isStory) && "hidden",
                )}
              >
                {(
                  [
                    CREATE_LABELS.layoutEngine,
                    CREATE_LABELS.draggable,
                    CREATE_LABELS.lenses,
                  ] as const
                ).map((heading, index) => (
                  <div key={heading} className="min-w-0">
                    <dt className="mb-0.5 text-eyebrow tracking-wider text-muted-foreground uppercase">
                      {heading}
                    </dt>
                    <dd className="text-caption leading-snug">
                      {copy.facts[index]}
                    </dd>
                  </div>
                ))}
              </dl>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </section>

      {/* Wide, the column scrolls on its own; while more of it is below, its edge fades (P20). */}
      <section
        ref={fieldsColumn}
        data-slot="create-fields"
        className={cn(
          "flex min-w-0 flex-col gap-4 min-[820px]:-m-1 min-[820px]:min-h-0 min-[820px]:overflow-y-auto min-[820px]:p-1",
          MORE_BELOW_FADE,
        )}
      >
        <div hidden={isDocument || isStory || isWhiteboard || isChart}>
          <FieldRoot>
            <FieldLabel>{CREATE_LABELS.descriptionField}</FieldLabel>
            <FieldControl>
              <Textarea
                value={description}
                rows={2}
                onChange={(event) => setDescription(event.currentTarget.value)}
              />
            </FieldControl>
            <FieldDescription>{CREATE_LABELS.descriptionHint}</FieldDescription>
          </FieldRoot>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${ids}-folder`}>{CREATE_LABELS.folder}</Label>
          <FolderPicker
            id={`${ids}-folder`}
            label={CREATE_LABELS.folders}
            folders={folders}
            value={folder}
            onChange={pickFolder}
            describedBy={`${ids}-saves-as`}
            trail={target.trail}
            ancestors={target.ancestors}
          />
          <p
            id={`${ids}-saves-as`}
            data-slot="saves-as"
            className="text-body text-muted-foreground"
          >
            {isChart && charts
              ? `${charts.savesAs} ${CHART_LABELS.folderRefused}`
              : isWhiteboard && whiteboards
                ? `${whiteboards.savesAs} ${CREATE_LABELS.whiteboardFolderRefused}`
                : isStory
                  ? STORY_CREATE_LABELS.savesAs
                  : isDocument && documents
                    ? `${documents.savesAs} ${CREATE_LABELS.documentFolderRefused}`
                    : target.savesAs(role)}
          </p>
          {link && !isDocument && !isStory && !isWhiteboard && !isChart ? (
            <p
              data-slot="catalog-link"
              className={cn(
                "text-caption",
                role === "component"
                  ? "text-muted-foreground"
                  : "text-warning-text",
              )}
            >
              {role === "component"
                ? CREATE_LABELS.linked(link.label)
                : CREATE_LABELS.unlinked(link.label)}
            </p>
          ) : null}
        </div>

        {isChart ? (
          <ChartStartFields step={chartStep} />
        ) : isWhiteboard ? null : isStory ? (
          storyDesignWaits && storyChoice === "linear-deck" ? (
            <StoryLinearDeckLoading set={storySet} slideKind={slideKind} />
          ) : (
            <>
              {storyChoice !== "linear-deck" ? null : designsTarget &&
                storyDesign === null ? (
                <StorySlideKindWaiting />
              ) : (
                <StorySlideKind
                  id={`${ids}-story-kind`}
                  set={storySet}
                  design={storyDesign}
                  value={slideKind}
                  onChange={setSlideKind}
                />
              )}
              {noStoryDesign ? null : (
                <StoryPlaceholderList text={preview.text} />
              )}
            </>
          )
        ) : isDocument ? (
          <>
            <DocumentStartFrom
              id={`${ids}-doc-start`}
              options={docOptions}
              value={docStartId}
              loading={docTemplates === null}
              onChange={setDocStart}
            />
            {fromFile ? (
              <div className="flex flex-col gap-2" data-slot="import-file">
                <Label htmlFor={`${ids}-file`}>
                  {FILE_IMPORT_LABELS.fileField}
                </Label>
                <Input
                  id={`${ids}-file`}
                  type="file"
                  accept={IMPORT_FILE_ACCEPT}
                  aria-describedby={`${ids}-file-hint`}
                  onChange={(event) =>
                    setDocFile(event.currentTarget.files?.[0] ?? null)
                  }
                />
                <p
                  id={`${ids}-file-hint`}
                  className="text-caption text-muted-foreground"
                >
                  {docFile
                    ? FILE_IMPORT_LABELS.willWrite
                    : FILE_IMPORT_LABELS.noFile}
                </p>
              </div>
            ) : null}
          </>
        ) : (
          <StarterChoice
            id={`${ids}-starter`}
            kind={kind}
            starters={starters}
            group={starterGroup}
            starter={starter?.id ?? BLANK_STARTER}
            loading={loaded === null}
            onGroupChange={selectStarterGroup}
            onChange={setStarterId}
          />
        )}

        <Collapsible
          open={showPreview}
          onOpenChange={(next) => {
            setPreviewOpen(next);
            // Opened at the foot of the form: bring the text into view.
            if (next)
              requestAnimationFrame(() =>
                document
                  .getElementById(`${ids}-preview`)
                  ?.scrollIntoView({ block: "nearest" }),
              );
          }}
          data-slot="create-preview"
          className={cn(
            "flex flex-none flex-col gap-2",
            // A file's text is the converter's: there is nothing to show before Create.
            fromFile && "hidden",
            showPreview &&
              "h-64 min-[820px]:h-auto min-[820px]:min-h-36 min-[820px]:flex-1",
          )}
        >
          <CollapsibleTrigger asChild>
            <button
              type="button"
              id={`${ids}-preview-label`}
              data-slot="create-preview-toggle"
              className="-ms-1 flex w-fit items-center gap-1 rounded-sm px-1 text-body font-medium text-foreground focus-ring"
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 transition-transform duration-fast ease-standard motion-reduce:transition-none",
                  showPreview && "rotate-90",
                )}
              />
              {CREATE_LABELS.willWrite}
            </button>
          </CollapsibleTrigger>
          {/* Kept mounted while closed: the text is the file Create writes, and stays readable. */}
          <CollapsibleContent
            forceMount
            id={`${ids}-preview`}
            role="group"
            aria-labelledby={`${ids}-preview-label`}
            className="flex min-h-0 min-w-0 flex-1 flex-col rounded-md border border-border bg-surface-muted px-3 py-2.5 data-[state=closed]:hidden"
          >
            <div className="mb-1.5 flex flex-none justify-between gap-3 font-mono text-meta whitespace-nowrap text-muted-foreground">
              <span className="truncate" data-slot="preview-path">
                {path}
              </span>
              <span className="font-medium text-primary-text">
                {isChart
                  ? CHART_LABELS.kind
                  : isWhiteboard
                    ? CREATE_LABELS.makeWhiteboard
                    : isStory
                      ? CREATE_LABELS.makeStory
                      : isDocument
                        ? CREATE_LABELS.makeDocument
                        : copy.label}
                {!isDocument &&
                !isStory &&
                !isWhiteboard &&
                !isChart &&
                role !== "diagram"
                  ? ` · ${role}`
                  : ""}
              </span>
            </div>
            {preview.text !== null ? (
              <pre
                tabIndex={0}
                aria-label={CREATE_LABELS.willWrite}
                data-slot="preview-yaml"
                className="min-h-0 flex-1 overflow-auto rounded-sm font-mono text-meta leading-normal focus-ring"
              >
                {preview.text}
              </pre>
            ) : previewReading ? (
              <p
                role="status"
                data-slot="preview-reading"
                className="text-caption text-muted-foreground"
              >
                {preview.error}
              </p>
            ) : (
              <p
                role="alert"
                data-slot="preview-error"
                className="text-caption text-destructive-text"
              >
                <strong className="font-semibold">
                  {CREATE_LABELS.previewFailed}.
                </strong>{" "}
                {preview.error}
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </section>
    </DialogShell>
  );
}

// ── Kind cards ──────────────────────────────────────────────────────────────────────────

function KindPicker({
  kind,
  onChange,
  onRefuse,
  labelId,
  titleEnd,
}: {
  kind: DiagramKind;
  titleEnd?: ReactNode;
  onChange: (kind: DiagramKind) => void;
  /** A "Coming next" card was chosen: it stays unselected and the dialog says so. */
  onRefuse: (kind: DiagramKind) => void;
  labelId: string;
}) {
  // "Coming next" kinds are shown but skipped by the arrow keys: only a shipped kind can take
  // the selection.
  const cards: ChoiceCard<DiagramKind>[] = DIAGRAM_KINDS.map((id) => ({
    id,
    label: KIND_COPY[id].label,
    caption: KIND_COPY[id].best,
    illustration: <KindIllustration kind={id} className="block size-full" />,
    unavailable: isCreatableKind(id)
      ? undefined
      : { badge: CREATE_LABELS.comingNext },
  }));
  return (
    <ChoiceCards
      title={CREATE_LABELS.kinds}
      labelId={labelId}
      cards={cards}
      value={kind}
      onChange={onChange}
      onRefuse={onRefuse}
      dataAttribute="data-kind"
      titleEnd={titleEnd}
      wide
    />
  );
}

// ── Entry points ────────────────────────────────────────────────────────────────────────
