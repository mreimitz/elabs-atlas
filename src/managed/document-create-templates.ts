/**
 * DG-140 D4a: the templates the Document step of the Create dialog offers. Hosted templates are
 * the `doc` documents of Public/Templates the signed-in person can read, used by making a copy
 * (D29: no link; DG-557: the server makes it, `createFromTemplate`). Read once per opening of the
 * Document step; a template that cannot be read is left out, and a failed listing offers nothing
 * (the dialog then shows only the outlines).
 *
 * DG-200 (owner decision 2026-10-26): the same read gives the diagram step its templates, the
 * `diagram` documents of that folder (`loadDiagramTemplates`); the server decides who may read
 * them, exactly as for the Document step. A diagram template keeps the pins its published
 * snapshot holds for the `ws/` references its own text names (`templatePins`), so a diagram
 * created from it resolves them as the template does (the starter seed pins the same way).
 */
import { diagramRefsOf, refFileOf } from "../spec/dialect/ids";
import { normalizeArch } from "../spec/dialect/normalize";
import { parseArchYaml } from "../spec/dialect/parse";
import { loadsAs, templateParts } from "../spec/table-workbook.mjs";
import type { DiagramDependencySelection, ManagedClient } from "./client";
import type {
  DocumentKind,
  ManagedFolder,
  PublishedDocument,
  PublishedDocumentItem,
  RenderSnapshot,
} from "./guards";
import type { DocumentTemplate } from "./document-kinds";

/** A diagram of Public/Templates: its published text and the pins a copy of it needs. */
export interface DiagramTemplate extends DocumentTemplate {
  pins: DiagramDependencySelection[];
}

/**
 * The pins for the `ws/` references `text` names directly, each from the component the
 * template's snapshot resolved it to: its exact publication, or its exact revision for a
 * revision pin. A reference the snapshot does not show a source for is left unpinned (the
 * server then refuses the create, as for any unresolved reference). Text that does not parse
 * names nothing.
 */
export function templatePins(
  text: string,
  components: RenderSnapshot["components"],
): DiagramDependencySelection[] {
  let named: Set<string>;
  try {
    const parsed = parseArchYaml(text);
    const ast = normalizeArch(parsed.raw, parsed.sourceMap).ast;
    named = new Set(ast ? diagramRefsOf(ast) : []);
  } catch {
    return [];
  }
  const pins: DiagramDependencySelection[] = [];
  const seen = new Set<string>();
  for (const component of components) {
    const file = refFileOf(component.reference);
    const source = component.source;
    if (!file || !named.has(file) || !source || seen.has(file)) continue;
    seen.add(file);
    pins.push({
      kind: "diagram",
      reference: component.reference,
      source:
        source.publicationId !== null
          ? { type: "publication", publicationId: source.publicationId }
          : {
              type: "revision",
              documentId: source.documentId,
              revisionId: source.revisionId,
            },
    });
  }
  return pins;
}

const PAGE = 100;
/** Bounds so a hostile or huge folder cannot turn one opening into a scan. */
const MAX_PAGES = 5;
/** Template texts read at the same time. */
const READS = 6;

/** The client calls the loader uses. */
export type TemplateReader = Pick<
  ManagedClient,
  "getPublicArea" | "listLibrary" | "getPublishedDocument"
>;

/** One page of an area root's fixed children, as `getPublicArea` answers it. */
type AreaPage = (options: { cursor: string | null; limit: number }) => Promise<{
  value: {
    children: { items: readonly ManagedFolder[]; nextCursor: string | null };
  };
}>;

/** The fixed child with `slot` of an area root (`area` reads its pages); null when none. */
async function slotFolder(
  area: AreaPage,
  known: readonly ManagedFolder[],
  slot: string,
): Promise<string | null> {
  const found = known.find((folder) => folder.slot === slot);
  if (found) return found.id;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { value } = await area({ cursor, limit: PAGE });
    const hit = value.children.items.find((folder) => folder.slot === slot);
    if (hit) return hit.id;
    cursor = value.children.nextCursor;
    if (!cursor) return null;
  }
  return null;
}

/** The Templates folder among the Public root's fixed children; null when there is none. */
export function templatesFolder(
  client: TemplateReader,
  known: readonly ManagedFolder[],
): Promise<string | null> {
  return slotFolder(
    (options) => client.getPublicArea(options),
    known,
    "public-templates",
  );
}

/** `templatesFolder`, null too where there is no Public area to look in (404). */
export async function templatesFolderIfAny(
  client: TemplateReader,
  known: readonly ManagedFolder[],
): Promise<string | null> {
  try {
    return await templatesFolder(client, known);
  } catch (error) {
    if ((error as { status?: unknown } | null)?.status === 404) return null;
    throw error;
  }
}

/**
 * DG-323: what the story design read needs besides `TemplateReader`: the Design area's first
 * page (`GET /api/v1/design-area`, DG-320; the client call is DG-325's). Optional, so a reader
 * without it reads the story designs of `known` alone.
 */
export type StoryDesignReader = TemplateReader & { getDesignArea?: AreaPage };

/**
 * The readable `doc` documents of the Templates folder with their current published text.
 * `known` is what the navigation already loaded (saves a request). Throws when the listing
 * fails; an unreadable single template is skipped.
 */
export function loadDocumentTemplates(
  client: TemplateReader,
  known: readonly ManagedFolder[] = [],
): Promise<DocumentTemplate[]> {
  return loadTemplates(client, known, "doc", withPublication);
}

/**
 * The readable `diagram` documents of the Templates folder, as `loadDocumentTemplates`, each
 * with the pins its references need (`templatePins`).
 */
export function loadDiagramTemplates(
  client: TemplateReader,
  known: readonly ManagedFolder[] = [],
): Promise<DiagramTemplate[]> {
  return loadTemplates(client, known, "diagram", (template, { snapshot }) => ({
    ...template,
    pins: templatePins(template.text, snapshot.components),
  }));
}

/**
 * DG-533: the readable `whiteboard` documents of the Templates folder, as
 * `loadDocumentTemplates` reads `doc` ones; the Create dialog offers them after the built-in
 * starters.
 */
export function loadWhiteboardTemplates(
  client: TemplateReader,
  known: readonly ManagedFolder[] = [],
): Promise<DocumentTemplate[]> {
  return loadTemplates(client, known, "whiteboard", withPublication);
}

/**
 * DG-555: the readable `chart` documents of the Templates folder, as `loadDocumentTemplates`
 * reads `doc` ones; the chart Create step offers them after its three arrangements.
 */
export function loadChartTemplates(
  client: TemplateReader,
  known: readonly ManagedFolder[] = [],
): Promise<DocumentTemplate[]> {
  return loadTemplates(client, known, "chart", (template) => template);
}

/**
 * DG-587: the templates new tables start from: the person's own (`own`), then the readable
 * tables and saved templates of the Templates folder. One's own that everybody has too is
 * offered once. Either half is offered when the other cannot be read.
 */
export async function loadTableTemplates(
  client: TemplateReader,
  known: readonly ManagedFolder[] = [],
  own: () => Promise<readonly DocumentTemplate[]> = async () => [],
): Promise<DocumentTemplate[]> {
  const [mine, shared] = await Promise.all([
    own().catch(() => []),
    loadTemplates(client, known, ["table", "workbook"], (template) =>
      loadsAs(template.text, "workbook") && !templateParts(template.text)
        ? null
        : template,
    ).catch(() => []),
  ]);
  const texts = new Set(shared.map(({ text }) => text));
  return [...mine.filter(({ text }) => !texts.has(text)), ...shared];
}

/**
 * DG-228 D2: the readable `story` documents of the Templates folder (the narrative starters)
 * and its `story-template` documents (the brand templates `from: outline` reads), as
 * `loadDocumentTemplates` reads `doc` ones.
 */
export function loadStoryStarterTemplates(
  client: TemplateReader,
  known: readonly ManagedFolder[] = [],
  kind: "story" | "story-template" = "story",
): Promise<DocumentTemplate[]> {
  return loadTemplates(client, known, kind, withPublication);
}

/**
 * DG-323: the readable `story-template` documents of Design › Story designs (slot
 * `design-stories`, where the release seeds its story design), as `loadDocumentTemplates`
 * reads Templates. None when the folder is neither in `known` nor readable through
 * `getDesignArea`.
 */
export async function loadStoryDesigns(
  client: StoryDesignReader,
  known: readonly ManagedFolder[] = [],
): Promise<DocumentTemplate[]> {
  const area = client.getDesignArea?.bind(client);
  const folderId = await slotFolder(
    area ??
      (async () => ({ value: { children: { items: [], nextCursor: null } } })),
    known,
    "design-stories",
  );
  if (!folderId) return [];
  return loadTemplatesIn(client, folderId, "story-template", (t) => t);
}

/**
 * DG-557: the template with the publication its text was read from. The create of a document,
 * story or whiteboard sends it, so the server refuses when the template changed since.
 */
const withPublication = (
  template: DocumentTemplate,
  { publication }: PublishedDocument,
): DocumentTemplate => ({ ...template, publicationId: publication.id });

async function loadTemplates<T extends DocumentTemplate>(
  client: TemplateReader,
  known: readonly ManagedFolder[],
  kind: DocumentKind | readonly DocumentKind[],
  shape: (template: DocumentTemplate, published: PublishedDocument) => T | null,
): Promise<T[]> {
  const folderId = await templatesFolder(client, known);
  if (!folderId) return [];
  return loadTemplatesIn(client, folderId, kind, shape);
}

async function loadTemplatesIn<T extends DocumentTemplate>(
  client: TemplateReader,
  folderId: string,
  kind: DocumentKind | readonly DocumentKind[],
  shape: (template: DocumentTemplate, published: PublishedDocument) => T | null,
): Promise<T[]> {
  const kinds = [kind].flat();
  const items: PublishedDocumentItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await client.listLibrary({ folderId, cursor, limit: PAGE });
    items.push(...result.items.filter((item) => kinds.includes(item.kind)));
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  // At most READS in flight, in the listing's order; an unreadable template is skipped.
  const read: (T | null)[] = new Array(items.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      const item = items[index]!;
      try {
        const published = await client.getPublishedDocument(item.id);
        read[index] = shape(
          {
            id: item.id,
            title: item.title,
            text: published.snapshot.root.yaml,
            ...(published.snapshot.root.convertedCharts
              ? { charts: published.snapshot.root.convertedCharts }
              : {}),
          },
          published,
        );
      } catch {
        read[index] = null;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(READS, items.length) }, worker),
  );
  return read.filter((entry): entry is T => entry !== null);
}
