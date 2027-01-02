/**
 * Hosted Atlas creates every new asset with the Create window (owner decision of
 * 2026-10-06; `home/create-dialog.tsx`). This target supplies what differs: the folders are the
 * caller's Personal tree (and the folder an entry point asked for, such as a shared folder's
 * "New diagram…"), named from the navigation store; "Start from" lists the starters bundled with
 * the release (DG-103) as Blank and Example, and under Template the diagrams of Public/Templates
 * the person can read (DG-200, owner decision 2026-10-26), written the same way as an Example
 * (`textFor`); creating sends the preview's exact text to `POST /documents`, with a template's
 * own pins for the components it links (`createPins`), and opens the document for editing.
 */
import type {
  CreateResult,
  StoryCreation,
  WhiteboardCreation,
  ChartCreation,
  TableCreation,
  WorkbookCreation,
  DocumentCreation,
  CreateSources,
  CreateTarget,
  FromTemplate,
} from "../home/create-dialog";
import { toast } from "@elabs-ai/components-ui";
import { readTableMake, storedTable } from "../home/create/table-draft";
import { textFor, type FolderNode, type StarterSource } from "../home/starters";
import { assetKind } from "./asset-kinds";
import { loadStoryStartSet } from "./story-starters";
import { focusDocTab } from "../shell/focus";
import { openDoc } from "../shell/mode-store";
import { loadDesigns } from "./design-default";
import { managedPath } from "../state/managed-path";
import { AREA_LABELS } from "./areas";
import { libraryRoleOf } from "./library-collections";
import { managedStarterSources } from "./bundled-starters";
import { declaredVersion } from "./editing/managed-editing";
import { nearestSlot } from "./folder-slots";
import type { FolderSlot, ManagedFolder } from "./guards";
import { ManagedApiError, type DiagramDependencySelection } from "./client";
import {
  loadDiagramTemplates,
  loadDocumentTemplates,
  loadChartTemplates,
  loadTableTemplates,
  loadWhiteboardTemplates,
  type DiagramTemplate,
} from "./document-create-templates";
import type { DocumentTemplate } from "./document-kinds";
import { newDocumentSource } from "./markdown-source";
import { importFileAsDraft } from "./file-import-flow";
import { FILE_IMPORT_LABELS, importOneFileByType } from "./file-import";
import { importYamlFileAsDocument } from "./import-yaml";
import { getSession } from "./session-api";
import { typedExamples } from "../spec/table-start.mjs";
import { refreshFamily } from "./tables/table-family";
import { openAmong } from "./tables/table-family-actions";
import {
  addTables,
  createWorkbook,
  fetchOwnTemplates,
  fillTable,
  workbookAround,
} from "./tables/workbook-client";
import {
  knownFolders,
  managedClient,
  managedNavActions,
  managedNavStore,
  personalDefaultFolder,
} from "./store";
import { openWorkbookImport } from "./workbook-import-host";

/**
 * The fixed folders (and every folder below them) that refuse a document: the Catalog root
 * (DG-136 owner decision 2026-10-14; Personal has none since DG-297, and the former Public
 * Components is an ordinary folder under Assets since DG-298, which takes any kind). Mirrors the
 * `doc` entry of the server's registry; the server enforces it.
 */
export const DOCUMENT_REFUSED_SLOTS: readonly FolderSlot[] = Object.freeze([
  "catalog-root",
]);

/**
 * Whether a document may be saved in `folderId`: none of the folder's own slot or its
 * ancestors' is a refused one. Pure over the loaded folders; a folder the navigation does not
 * know is judged by what is known of it (nothing refuses it).
 */
export function documentFolderAllowed(
  folderId: string,
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
): boolean {
  const slot = nearestSlot(folderId, folders);
  return !(slot && DOCUMENT_REFUSED_SLOTS.includes(slot));
}

/** The body of `POST /documents` for a new document: Markdown, schema version "1", no pins. */
export function documentCreateBody(
  name: string,
  folderId: string,
  text?: string,
) {
  return {
    folderId,
    title: name,
    kind: "doc" as const,
    // The text the preview showed: a copy of an outline or template, never a link (DG-140 D29).
    yaml: text ?? newDocumentSource(name),
    schemaVersion: "1",
    dependencySelections: [] as never[],
  };
}

/** Folders by ID, and the Personal root's ID, from what the navigation has loaded. */
function snapshot(): {
  byId: Map<string, ManagedFolder>;
  rootId: string | null;
} {
  const state = managedNavStore.get();
  const area = state.personal.area;
  return {
    byId: new Map(knownFolders(state).map((folder) => [folder.id, folder])),
    rootId: area?.status === "ready" ? area.root.id : null,
  };
}

/** `folderId` and the folders above it, outermost first (bounded: folders form a tree). */
function chain(folderId: string): ManagedFolder[] {
  const { byId } = snapshot();
  const folders: ManagedFolder[] = [];
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    folders.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return folders;
}

function nameOf(folder: ManagedFolder, rootId: string | null): string {
  return folder.id === rootId ? AREA_LABELS.personal : folder.name;
}

/**
 * The Personal tree as the dialog's folder tree, plus `extra` folders (an entry point's folder
 * outside it), each with the folders above it that the navigation knows.
 */
export function managedFolderTree(extra: readonly string[]): FolderNode[] {
  const { byId, rootId } = snapshot();
  const nodes = new Map<string, FolderNode>();
  const roots: FolderNode[] = [];
  const ensure = (folder: ManagedFolder): FolderNode => {
    const known = nodes.get(folder.id);
    if (known) return known;
    const node: FolderNode = {
      path: folder.id,
      name: nameOf(folder, rootId),
      children: [],
    };
    nodes.set(folder.id, node);
    const parent = folder.parentId ? byId.get(folder.parentId) : undefined;
    if (parent) ensure(parent).children.push(node);
    else roots.push(node);
    return node;
  };
  const state = managedNavStore.get();
  const area = state.personal.area;
  if (area?.status === "ready")
    for (const folder of [area.root, ...area.folders]) ensure(folder);
  for (const id of extra) {
    const folder = byId.get(id);
    if (folder) ensure(folder);
  }
  const sort = (list: FolderNode[]) => {
    list.sort((a, b) =>
      a.path === rootId
        ? -1
        : b.path === rootId
          ? 1
          : a.name.localeCompare(b.name),
    );
    for (const node of list) sort(node.children);
  };
  sort(roots);
  return roots;
}

/** `nodes` without the folders (and their subtrees) that refuse a document. */
function allowedOnly(
  nodes: readonly FolderNode[],
  folders: readonly ManagedFolder[],
): FolderNode[] {
  return nodes
    .filter((node) => documentFolderAllowed(node.path, folders))
    .map((node) => ({
      ...node,
      children: allowedOnly(node.children, folders),
    }));
}

/** The folders a document may be saved in, from the Personal tree and `extra`. */
export function documentFolderTree(extra: readonly string[]): FolderNode[] {
  return allowedOnly(
    managedFolderTree(extra),
    knownFolders(managedNavStore.get()),
  );
}

export const TEMPLATE_CREATE_LABELS = {
  moved:
    "This template was published again meanwhile. Close this window and open it again to see and use the new version.",
} as const;

/** DG-557: the server's copy of `template` in `folder`. */
async function createFrom(
  template: Pick<FromTemplate, "id" | "publicationId" | "design">,
  name: string,
  folder: string,
) {
  const { id, ...from } = template;
  try {
    return await managedClient().createFromTemplate(id, {
      folderId: folder,
      title: name,
      ...from,
    });
  } catch (error) {
    if (
      error instanceof ManagedApiError &&
      error.code === "precondition-failed"
    )
      throw new Error(TEMPLATE_CREATE_LABELS.moved, { cause: error });
    throw error;
  }
}

const managedDocuments: DocumentCreation = {
  allowed: (folderId) =>
    documentFolderAllowed(folderId, knownFolders(managedNavStore.get())),
  // DG-297: the open folder when a document may go there, else the Personal top.
  initialFolder(initial) {
    const state = managedNavStore.get();
    if (
      initial?.folder &&
      documentFolderAllowed(initial.folder, knownFolders(state))
    )
      return initial.folder;
    return personalDefaultFolder(state) ?? "";
  },
  folders: (selected) => documentFolderTree(selected ? [selected] : []),
  source: newDocumentSource,
  templates: () =>
    loadDocumentTemplates(managedClient(), knownFolders(managedNavStore.get())),
  async create({ name, folder, text, template }): Promise<CreateResult> {
    if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
      throw new Error(
        "A document cannot be saved under Catalog; choose another folder.",
      );
    const created = template
      ? await createFrom(template, name, folder)
      : await managedClient().createDocument(
          documentCreateBody(name, folder, text),
        );
    return afterCreate(folder, created.id);
  },
  files: {
    available: async () =>
      (await managedClient().fileImportService()).available,
    async create({ folder, file, convert }): Promise<CreateResult> {
      if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
        throw new Error(
          "A document cannot be saved under Catalog; choose another folder.",
        );
      // A YAML file goes through the YAML import, a PDF or Office file to the convert service
      // (refused, nothing sent, on an Atlas without one), any other type is refused (owner,
      // 2026-11-24).
      return importOneFileByType<CreateResult>(file, {
        yaml: async (yaml) => {
          const imported = await importYamlFileAsDocument(yaml, folder);
          if (imported === null) throw new Error(FILE_IMPORT_LABELS.cancelled);
          return imported;
        },
        convert: convert
          ? (converted) => importFileAsDraft(folder, converted)
          : null,
      });
    },
  },
};

/**
 * DG-228 D2: the Story step. A story is saved where a document is (never under Catalog), made
 * from a starter (the server's copy of it, DG-557) or an outline, and created with the story
 * create; it then opens as a story opens today (`afterCreate`).
 */
const managedStories: StoryCreation = {
  allowed: managedDocuments.allowed,
  initialFolder: managedDocuments.initialFolder,
  folders: managedDocuments.folders,
  load: () =>
    loadStoryStartSet(managedClient(), knownFolders(managedNavStore.get())),
  async create({ name, folder, text, template }): Promise<CreateResult> {
    if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
      throw new Error(
        "A story cannot be saved under Catalog; choose another folder.",
      );
    const created = template
      ? await createFrom(template, name, folder)
      : await managedClient().createStory({
          folderId: folder,
          title: name,
          yaml: text,
        });
    return afterCreate(folder, created.id);
  },
};

/**
 * DG-533: the Whiteboard step. A whiteboard is saved where a document is (never under Catalog),
 * made from a starter (blank first) or a whiteboard of Public › Templates with the author's name
 * as its title, and created with the generic create. It opens in view: the board view is read
 * only until its editor (DG-534).
 */
const managedWhiteboards: WhiteboardCreation = {
  allowed: managedDocuments.allowed,
  initialFolder: managedDocuments.initialFolder,
  folders: managedDocuments.folders,
  templates: () =>
    loadWhiteboardTemplates(
      managedClient(),
      knownFolders(managedNavStore.get()),
    ),
  async create({ name, folder, text, template }): Promise<CreateResult> {
    if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
      throw new Error(
        "A whiteboard cannot be saved under Catalog; choose another folder.",
      );
    const created = template
      ? await createFrom(template, name, folder)
      : await managedClient().createDocument({
          folderId: folder,
          title: name,
          kind: "whiteboard",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        });
    return afterCreate(folder, created.id, "view");
  },
};

/**
 * DG-554: the Chart step. A chart is saved where a document is (never under Catalog) and created
 * with the generic create, with the author's name as its title. DG-555: made from the Create
 * step's question, form, start (an arrangement or a chart of Public › Templates) and data. It
 * opens in view; Edit on its page opens the editor.
 */
const managedCharts: ChartCreation = {
  allowed: managedDocuments.allowed,
  initialFolder: managedDocuments.initialFolder,
  folders: managedDocuments.folders,
  templates: () =>
    loadChartTemplates(managedClient(), knownFolders(managedNavStore.get())),
  async create({ name, folder, text }): Promise<CreateResult> {
    if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
      throw new Error(
        "A chart cannot be saved under Catalog; choose another folder.",
      );
    const created = await managedClient().createDocument({
      folderId: folder,
      title: name,
      kind: "chart",
      yaml: text,
      schemaVersion: "1",
      dependencySelections: [],
    });
    return afterCreate(folder, created.id, "view");
  },
};

/** Puts the rows in a new table; it stands even when some of them do not. */
async function fillRows(
  id: string,
  rows: Parameters<typeof fillTable>[1],
): Promise<void> {
  const added = await fillTable(
    id,
    rows,
    async () => (await getSession()).subject.id,
  );
  if (added < rows.length)
    toast.error(
      `${(rows.length - added).toLocaleString("en")} of ${rows.length.toLocaleString("en")} rows were not added`,
      { description: "The table is there. Paste the missing rows into it." },
    );
}

/**
 * DG-587: the Table step. One table is an ordinary document whose rows follow it; several are made
 * together with their workbook, by the server, so that they can name each other.
 */
const managedTables: TableCreation = {
  allowed: managedDocuments.allowed,
  initialFolder: managedDocuments.initialFolder,
  folders: managedDocuments.folders,
  templates: () =>
    loadTableTemplates(
      managedClient(),
      knownFolders(managedNavStore.get()),
      fetchOwnTemplates,
    ),
  async create({ name, folder, text }): Promise<CreateResult> {
    if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
      throw new Error(
        "A table cannot be saved under Catalog; choose another folder.",
      );
    const make = readTableMake(text);
    if (make.workbook !== null)
      return afterCreate(
        folder,
        await createWorkbook({
          folderId: folder,
          yaml: make.workbook,
          tables: make.tables,
          rows: make.withRows ? "examples" : "empty",
        }),
        "view",
      );
    const yaml = make.tables[0]!.yaml;
    const { id } = await managedClient().createDocument({
      folderId: folder,
      title: name,
      kind: "table",
      yaml: storedTable(yaml),
      schemaVersion: "1",
      dependencySelections: [],
    });
    const rows = make.rows ?? (make.withRows ? typedExamples(yaml) : []);
    await fillRows(id, rows);
    return afterCreate(folder, id, "view");
  },
  async addTo({ into, workbook, text }): Promise<CreateResult> {
    const make = readTableMake(text);
    const rows = make.rows ? "empty" : make.withRows ? "examples" : "empty";
    const tables = make.tables.map(({ key, yaml }) => ({ key, yaml }));
    let ids: string[];
    let parentId: string;
    if ("parent" in into) {
      parentId = into.parent;
      ids = await addTables(parentId, { tables, rows });
    } else {
      const { etag } = await managedClient().getDocument(into.beside);
      const made = await workbookAround(into.beside, etag, {
        title: workbook,
        tables,
        rows,
      });
      parentId = made.workbookId;
      // The table that was there comes first.
      ids = made.tables.filter((id) => id !== into.beside);
      void managedNavActions.refreshAll();
    }
    const first = ids[0]!;
    if (make.rows) await fillRows(first, make.rows);
    await refreshFamily(parentId);
    return {
      open: () =>
        openAmong(parentId, first, "beside" in into ? into.beside : null),
    };
  },
};

/**
 * DG-592: a workbook from an Excel file, by the import window, which asks the name and makes it.
 * The server decides whether the person may write to the folder.
 */
const managedWorkbooks: WorkbookCreation = {
  async create({ folder, file, returnFocus }): Promise<CreateResult> {
    if (!documentFolderAllowed(folder, knownFolders(managedNavStore.get())))
      throw new Error(
        "A workbook cannot be saved under Catalog; choose another folder.",
      );
    return {
      open: () =>
        openWorkbookImport({
          client: managedClient(),
          folderId: folder,
          file,
          made: (documentId) => afterCreate(folder, documentId, "view"),
          // Closed on its last page, the window has made a workbook nobody opened.
          closed: () => managedNavActions.refreshFolder(folder),
          returnFocus,
        }),
    };
  },
};

/** Expand and refresh the folder, then open the new document for editing (DG-311: also a product's New…). */
export function afterCreate(
  folderId: string,
  documentId: string,
  mode: "edit" | "view" = "edit",
): { open: () => void } {
  const { rootId } = snapshot();
  if (folderId !== rootId) managedNavActions.toggle(folderId, true);
  managedNavActions.refreshFolder(folderId);
  const path = managedPath(documentId);
  return {
    open: () => {
      openDoc(path, { mode });
      focusDocTab(path);
    },
  };
}

/** Where a hosted template sits, as its row's tooltip shows it and the search reads it. */
const TEMPLATES_TRAIL = [AREA_LABELS.public, "Templates"] as const;

/**
 * DG-200 (owner decision 2026-10-26): the readable diagrams of Public/Templates as "Start from"
 * sources. Each one is a template (`listStarters` lists it under Template for the kind its text
 * declares), named by its document ID and titled as the folder lists it.
 */
export function templateStarterSources(
  templates: readonly DocumentTemplate[],
): StarterSource[] {
  return templates.map((template) => ({
    path: [...TEMPLATES_TRAIL, template.title].join(" / "),
    text: template.text,
    title: template.title,
    template: { id: template.id },
  }));
}

/**
 * The pins a create from `starter` sends: a hosted template's own (`templatePins`, by its
 * document ID), so its `ws/` references resolve as in the template; none for anything else.
 */
export function createPins(
  starter: { id: string; origin: string } | null,
  templates: readonly Pick<DiagramTemplate, "id" | "pins">[],
): DiagramDependencySelection[] {
  if (starter?.origin !== "template") return [];
  return templates.find((template) => template.id === starter.id)?.pins ?? [];
}

/** The templates the dialog's latest opening listed, for the pins of a create from one. */
let listedTemplates: readonly DiagramTemplate[] = [];

/**
 * The hosted Create dialog's target: the Personal top by default (DG-297), or the entry
 * point's folder.
 */
export const managedCreateTarget: CreateTarget = {
  initialFolder: (initial) =>
    initial?.folder ?? personalDefaultFolder(managedNavStore.get()) ?? "",
  async load(): Promise<CreateSources> {
    // No templates when Public/Templates cannot be read (no such folder, no access, a failed
    // listing): the built-in starts remain, and the rest of the window is unchanged.
    const templates = await loadDiagramTemplates(
      managedClient(),
      knownFolders(managedNavStore.get()),
    ).catch(() => [] as DiagramTemplate[]);
    listedTemplates = templates;
    return {
      sources: [
        ...managedStarterSources(),
        ...templateStarterSources(templates),
      ],
      files: [],
      folders: (selected) => managedFolderTree(selected ? [selected] : []),
    };
  },
  // A component is what the entry point asked for ("New component…"), wherever it is saved
  // (DG-298: no folder makes one, and Public/Templates takes components too); otherwise
  // Public/Templates makes a template and every other folder a diagram.
  roleOf: (folderId, requested) =>
    requested === "component"
      ? "component"
      : libraryRoleOf(folderId, knownFolders(managedNavStore.get())),
  trail(folderId) {
    const { rootId } = snapshot();
    const folders = chain(folderId);
    return folders.length > 0
      ? folders.map((folder) => nameOf(folder, rootId))
      : [AREA_LABELS.personal];
  },
  ancestors: (folderId) =>
    chain(folderId)
      .slice(0, -1)
      .map((folder) => folder.id),
  async create(input): Promise<CreateResult> {
    // Exactly the preview's text, with the format version it declares.
    const yaml = textFor(input);
    const folderId = input.folder;
    const created = await managedClient().createDocument({
      folderId,
      title: input.name,
      kind:
        managedCreateTarget.roleOf(folderId, input.role) === "component"
          ? "component"
          : "diagram",
      yaml,
      schemaVersion: declaredVersion(yaml) ?? "1",
      dependencySelections: createPins(input.starter, listedTemplates),
    });
    return afterCreate(folderId, created.id);
  },
  documents: managedDocuments,
  designs: () => loadDesigns(managedClient()),
  stories: assetKind("story").creatable ? managedStories : undefined,
  whiteboards: assetKind("whiteboard").creatable
    ? managedWhiteboards
    : undefined,
  charts: assetKind("chart").creatable ? managedCharts : undefined,
  tables: assetKind("table").creatable ? managedTables : undefined,
  workbooks: assetKind("table").creatable ? managedWorkbooks : undefined,
};
