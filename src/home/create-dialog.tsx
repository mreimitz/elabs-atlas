/**
 * DG-580 (RS-43): the Create window: one window for every kind of asset. The person picks a
 * picture in the gallery and sees on the sheet beside it exactly what they will get; the sheet's
 * title block takes the name and the few choices the type has.
 *
 * The parts stand in `create/`: the gallery and its model, the draft and what it writes
 * (`draft-model.ts`), the sheet with one live preview per type, and the window's state
 * (`use-create-draft.ts`). This file puts them together, and holds the window's keys and focus.
 *
 * Where a new asset is saved, which folders and starters there are, and how it is created and
 * opened come from a `CreateTarget` (`managed/create-target.ts`).
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Dialog, toast, TooltipProvider } from "@elabs-ai/components-ui";
import { NotebookTabs } from "lucide-react";
import type { ChartTemplate } from "../chart/chart-create";
import type { HostedDesign } from "../design/design-source";
import type { DocumentTemplate } from "../managed/document-kinds";
import type { StoryStartSet } from "../managed/story-starters";
import { DialogShell } from "../shell/dialog-shell";
import type { WorkspaceFile } from "../workspace/workspace-file";
import { FolderPicker } from "./folder-picker";
import type {
  CatalogLink,
  CreateRole,
  FolderNode,
  StarterSource,
  WriteInput,
} from "./starters";
import {
  chosenKey,
  excelAs,
  folderFor,
  galleryData,
  offeredTypes,
  placeOf,
  windowTitle,
  type Missing,
} from "./create/draft-model";
import { Gallery } from "./create/gallery";
import { galleryGroups, searchGallery } from "./create/gallery-model";
import { isComposingKey } from "./create/keys";
import { CREATE_LABELS } from "./create/labels";
import { Sheet } from "./create/sheet";
import { TypeList } from "./create/type-list";
import { useCreateDraft } from "./create/use-create-draft";
import {
  isFullScreen,
  useKeyboardFrame,
  useTilesPerRow,
} from "./create/use-viewport";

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
  /** What makes tables (DG-587). Absent where the target creates none. */
  tables?: TableCreation;
  /** DG-592: what makes a workbook of an Excel file. Absent where the target imports none. */
  workbooks?: WorkbookCreation;
  /**
   * DG-329: the designs the Story and Document steps offer, read once per opening. Absent where
   * the target has none: the story or document then names what its starter names.
   */
  designs?(): Promise<HostedDesign>;
}

/** DG-557: the template a new document, story or whiteboard is a copy of. */
export interface FromTemplate {
  id: string;
  /** The publication the preview showed; another one meanwhile is refused. */
  publicationId: string;
  /** The design to name, null for none; left out keeps the template's. */
  design?: string | null;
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
    /** DG-557: made by the server from this template, not from `text`. */
    template?: FromTemplate;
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
    /** DG-557: made by the server from this template, not from `text`. */
    template?: FromTemplate;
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

/**
 * DG-587: what new tables go into: a workbook or document that exists (`parent`), or a workbook
 * made around the table `beside`, which stands alone until then. `name` is that asset's own.
 */
export type TablesInto =
  { parent: string; name: string } | { beside: string; name: string };

/** What a target that creates tables adds to the dialog (DG-587). */
export interface TableCreation {
  /** Whether a table may be saved in this folder. */
  allowed(folder: string): boolean;
  /** The folder a new table starts in: the entry point's when allowed, else the default. */
  initialFolder(initial: CreateDialogProps["initial"]): string;
  /** The folders a table may be saved in, keeping `selected` when it is one of them. */
  folders(selected: string): readonly FolderNode[];
  /** The tables of Public › Templates; a failure leaves only the built-in ones. */
  templates?(): Promise<DocumentTemplate[]>;
  /** Create what `text` holds (`TableMake`): one table, or a workbook. Throws on failure. */
  create(input: {
    name: string;
    folder: string;
    text: string;
  }): Promise<CreateResult>;
  /** Create them inside `into`; `workbook` names the workbook a table comes into. */
  addTo?(input: {
    into: TablesInto;
    name: string;
    workbook: string;
    text: string;
  }): Promise<CreateResult>;
}

/** What a target that imports Excel files into workbooks adds to the dialog (DG-592). */
export interface WorkbookCreation {
  /**
   * `open` takes `file` on to where the workbook is named and made; nothing is made before.
   * `returnFocus` is where focus goes if none is. Throws when `folder` takes no workbook.
   */
  create(input: {
    folder: string;
    file: File;
    returnFocus?: () => HTMLElement | null;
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
    /** DG-557: made by the server from this template, not from `text`. */
    template?: FromTemplate;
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

// ── The window ──────────────────────────────────────────────────────────────────────────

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
    kind?: "diagram" | "doc" | "story" | "whiteboard" | "chart" | "table";
    /** Prefilled Name and Description (Catalog's "Create component": the entry's own). */
    name?: string;
    description?: string;
    /** The catalog entry a new component links to; written only while saving a component. */
    link?: CatalogLink & { label: string };
    /** DG-587: the new tables belong to this; nothing else can be made then. */
    into?: TablesInto;
    /** DG-587: the document id of the template new tables start from. */
    template?: string;
  };
  /** Where focus goes back to when the dialog closes without creating. */
  returnFocus?: () => HTMLElement | null;
  /** Where the new document goes (hosted: `managed/create-target.ts`). */
  target: CreateTarget;
}

/** Where a missing thing is added, in the order to look for it. */
const PLACE_OF: Record<Missing["what"], string | null> = {
  loading: null,
  file: "[data-own-start-action]",
  data: "[data-own-start-action]",
  design: 'button[data-cell="design"], [data-cell="design"] button',
  text: "button[data-cell]",
  name: '[data-slot="create-name"]',
};

/** The fields in which Enter alone creates. */
const ENTER_CREATES = '[data-slot="create-name"], [data-cell="description"]';

export function CreateDialog({
  open,
  onOpenChange,
  ...props
}: CreateDialogProps) {
  // Mounted per open: every opening starts from the entry point's own preselection.
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <CreateWindow {...props} close={() => onOpenChange(false)} />
      ) : null}
    </Dialog>
  );
}

function CreateWindow({
  close,
  initial,
  returnFocus,
  target,
}: Omit<CreateDialogProps, "open" | "onOpenChange"> & { close: () => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const created = useRef(false);
  const [query, setQuery] = useState("");
  const tilesPerRow = useTilesPerRow();
  const keyboardFrame = useKeyboardFrame(tilesPerRow === null);
  // A keyboard has opened and the window is shorter: what is typed in stays in sight, and from
  // the sheet's fields Create as well.
  const aboveKeyboard = keyboardFrame?.height;
  useLayoutEffect(() => {
    const field = document.activeElement;
    if (!aboveKeyboard || !frame.current?.contains(field)) return;
    field
      ?.closest('[data-slot="dialog-sheet-table"]')
      ?.scrollIntoView?.({ block: "end" });
    field?.scrollIntoView?.({ block: "nearest" });
  }, [aboveKeyboard]);
  const goTo = (selector: string) =>
    frame.current?.querySelector<HTMLElement>(selector)?.focus();

  const create = useCreateDraft({
    target,
    initial,
    returnFocus,
    searching: query.trim() !== "",
    onCreated: (result) => {
      created.current = true;
      close();
      if ("open" in result) result.open();
      // It exists; only the navigation was refused. Say so, once.
      else
        toast.error(CREATE_LABELS.createdNotOpened, {
          description: result.notOpened,
        });
    },
    // Trying again is one key away.
    onFailed: () => goTo('[data-slot="dialog-shell-primary"]'),
  });
  const { draft, loaded, missing, pending } = create;

  const groups = useMemo(() => {
    const data = galleryData(draft, loaded);
    return query.trim()
      ? searchGallery(query, data)
      : galleryGroups(draft.type, data);
  }, [draft, loaded, query]);
  const types = useMemo(
    () => (initial?.into ? (["table"] as const) : offeredTypes(target)),
    [initial?.into, target],
  );

  const folder = folderFor(draft, loaded);
  const place = placeOf(draft.type, target);
  const folders = useMemo(() => {
    if (place) return place.folders(folder);
    const { sources } = loaded;
    return typeof sources === "string" ? [] : sources.folders(folder);
  }, [place, folder, loaded]);

  // The draft Create was pressed for while something was still loading.
  const early = useRef<typeof draft | null>(null);
  const submit = () => {
    const at = create.submit();
    early.current = at?.what === "loading" ? draft : null;
    const selector = at && PLACE_OF[at.what];
    if (selector) goTo(selector);
  };
  useEffect(() => {
    if (!early.current || missing?.what === "loading") return;
    const unchanged = early.current === draft;
    early.current = null;
    // Something else missing is not looked for now: the person may have gone on.
    if (unchanged && !missing) create.submit();
  }, [create, draft, missing]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A menu or the folder tree is drawn outside the window and keeps its own keys.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.key !== "Enter" || event.defaultPrevented) return;
    if (isComposingKey(event.nativeEvent)) return;
    const anywhere = event.metaKey || event.ctrlKey;
    if (!anywhere && !(event.target as Element).closest(ENTER_CREATES)) return;
    event.preventDefault();
    // Enter still held down from choosing in the search does not go on to create.
    if (!event.repeat) submit();
  };

  return (
    <DialogShell
      variant="sheet"
      ref={frame}
      style={keyboardFrame}
      title={windowTitle(
        draft,
        initial?.role ?? null,
        target.roleOf(folder, initial?.role),
      )}
      side={
        <TypeList
          types={types}
          value={draft.type}
          locked={pending}
          onChange={(type) => {
            setQuery("");
            create.chooseType(type);
          }}
        />
      }
      sheet={
        <Sheet
          draft={draft}
          shown={create.shown}
          loaded={loaded}
          locked={pending}
          nameRef={nameField}
          onChange={create.change}
          onPeek={create.peek}
          onRetryDesigns={create.readDesigns}
          onFile={create.addFile}
          onPaste={create.addRows}
        />
      }
      actionsStart={
        // The sheet's own cell names the workbook that is made around a table.
        initial?.into && "beside" in initial.into ? null : initial?.into ? (
          <span
            data-slot="create-into"
            className="flex h-8 min-w-0 items-center gap-2 rounded-md bg-secondary px-2.5 text-sm"
          >
            <NotebookTabs aria-hidden className="size-4 shrink-0" />
            <span className="truncate">
              {CREATE_LABELS.into(initial.into.name)}
            </span>
          </span>
        ) : (
          <TooltipProvider>
            <FolderPicker
              plate={CREATE_LABELS.folderAt}
              label={CREATE_LABELS.folders}
              folders={folders}
              value={folder}
              onChange={(pickedFolder) =>
                create.change({ ...draft, pickedFolder })
              }
              trail={target.trail}
              ancestors={target.ancestors}
              disabled={pending}
            />
          </TooltipProvider>
        )
      }
      error={create.failure}
      primary={{
        // A workbook is named and made in the next window, so nothing is created yet.
        label:
          excelAs(draft, loaded) === "workbook"
            ? CREATE_LABELS.next
            : CREATE_LABELS.create,
        busy: pending,
        ariaDisabled: missing !== null,
        reason: missing?.reason,
        onClick: submit,
      }}
      onKeyDown={onKeyDown}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        // On a phone a focused field would open the keyboard over the gallery.
        if (isFullScreen()) frame.current?.focus();
        else if (initial?.kind || initial?.name || initial?.role)
          nameField.current?.focus();
        else search.current?.focus();
      }}
      onCloseAutoFocus={(event) => {
        const back = returnFocus?.();
        if (created.current || !back?.isConnected) return;
        event.preventDefault();
        back.focus();
      }}
    >
      <Gallery
        groups={groups}
        query={query}
        onQuery={setQuery}
        chosenKey={chosenKey(draft, loaded, groups)}
        onChoose={create.choose}
        onDone={() => nameField.current?.focus()}
        tilesPerRow={tilesPerRow}
        searchRef={search}
        locked={pending}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {create.said}
      </p>
    </DialogShell>
  );
}
