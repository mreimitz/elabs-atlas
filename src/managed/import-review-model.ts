/**
 * DG-131: what the reference review offers and what the person's picks mean. Pure: the dialog
 * (`import-review.tsx`) renders it and the import (`import-yaml.ts`) carries it out.
 */
import type { ModelPickerGroup } from "@elabs-ai/components-ui";
import type { CatalogRefEntry } from "../spec/dialect";
import type { DiagramDependencySelection, ManagedClient } from "./client";
import type { ReferenceEdit } from "./import-rewrite";
import {
  reaches,
  type BatchLink,
  type ImportScan,
  type ReferenceKind,
  type ReviewRow,
} from "./import-scan";

/** What one row is replaced with. */
export type Choice =
  | { type: "remove" }
  | { type: "catalog"; name: string }
  | { type: "document"; documentId: string; publicationId: string }
  | { type: "file"; index: number };

/** The person's choice per row value. */
export type Picks = ReadonlyMap<string, Choice>;

/** A published diagram or component the person may read. */
export interface PublishedCandidate {
  documentId: string;
  publicationId: string;
  title: string;
  /** The folder's name, else the kind's label; never an ID. */
  place: string;
}

export const IMPORT_REVIEW_LABELS = {
  title: "Review references",
  description: (references: number, files: number) =>
    `${references === 1 ? "1 reference" : `${references} references`} in ${files === 1 ? "1 file" : `${files} files`} ${references === 1 ? "points" : "point"} to nothing in this Atlas. Pick a replacement, or leave one empty to remove that link.`,
  remove: "Remove link",
  noLink: "No link",
  files: "Files in this import",
  catalog: "Catalog",
  published: "Published diagrams and components",
  publishedLoading: "Loading published diagrams and components…",
  publishedFailed: "Published diagrams and components could not be loaded.",
  kinds: {
    catalog: "Catalog part",
    document: "Diagram or component",
    protocol: "Protocol",
  } satisfies Record<ReferenceKind, string>,
  usage: (kinds: string, uses: number, names: readonly string[]) =>
    `${kinds} · ${uses === 1 ? "used once" : `used ${uses} times`} in ${names.join(", ")}`,
  cycle: (a: string, b: string) => `${a} and ${b} would link to each other`,
  replacementFor: (value: string) => `Replacement for ${value}`,
  search: "Search…",
  cancel: "Cancel",
  import: "Import",
  diagram: "Diagram",
  component: "Component",
} as const;

export function choiceId(choice: Choice): string {
  switch (choice.type) {
    case "remove":
      return "remove";
    case "catalog":
      return `catalog:${choice.name}`;
    case "document":
      return `document:${choice.documentId}:${choice.publicationId}`;
    case "file":
      return `file:${choice.index}`;
  }
}

export function parseChoice(id: string): Choice | null {
  if (id === "remove") return { type: "remove" };
  const [type, first, second] = id.split(":");
  if (type === "catalog" && first) return { type: "catalog", name: first };
  if (type === "document" && first && second)
    return { type: "document", documentId: first, publicationId: second };
  if (type === "file" && first && /^\d+$/.test(first))
    return { type: "file", index: Number(first) };
  return null;
}

/** Each row starts on the checker's suggestion when the catalog has it, else on "Remove link". */
export function initialPicks(rows: readonly ReviewRow[]): Map<string, Choice> {
  return new Map(
    rows.map((row): [string, Choice] => [
      row.value,
      row.suggestion !== null && row.groups.includes("catalog")
        ? { type: "catalog", name: row.suggestion }
        : { type: "remove" },
    ]),
  );
}

/** Every link between files of the import: the scan's own, then the file picks but `except`'s. */
function linkEdges(scan: ImportScan, picks: Picks, except: string) {
  const edges = new Map<number, Set<number>>();
  const add = (from: number, to: number) =>
    edges.set(from, (edges.get(from) ?? new Set()).add(to));
  for (const [index, file] of scan.files.entries())
    for (const link of file.links) add(index, link.target);
  for (const row of scan.rows) {
    const choice = picks.get(row.value);
    if (row.value === except || choice?.type !== "file") continue;
    for (const from of row.files) add(from, choice.index);
  }
  return edges;
}

/** The two files that would link to each other if `row` linked to file `target`, else null. */
export function wouldCycle(
  scan: ImportScan,
  picks: Picks,
  row: ReviewRow,
  target: number,
): { a: string; b: string } | null {
  const edges = linkEdges(scan, picks, row.value);
  for (const from of row.files)
    if (reaches(edges, target, from))
      return { a: scan.files[from]!.name, b: scan.files[target]!.name };
  return null;
}

export interface PickerContext {
  scan: ImportScan;
  picks: Picks;
  /** One per catalog entry (the lookup also holds aliases). */
  catalog: readonly CatalogRefEntry[];
  published:
    | { status: "loading" | "error" }
    | { status: "ready"; items: readonly PublishedCandidate[] };
}

const L = IMPORT_REVIEW_LABELS;

/** The picker's groups for `row`: "Remove link", then the groups every use allows. */
export function pickerGroups(
  row: ReviewRow,
  context: PickerContext,
): ModelPickerGroup[] {
  const groups: ModelPickerGroup[] = [
    {
      key: "none",
      label: L.noLink,
      items: [{ id: choiceId({ type: "remove" }), label: L.remove }],
    },
  ];
  if (row.groups.includes("files")) {
    const items = context.scan.files.flatMap((file, index) => {
      if (row.files.includes(index) || file.failure) return [];
      const cycle = wouldCycle(context.scan, context.picks, row, index);
      return [
        {
          id: choiceId({ type: "file", index }),
          label: file.name,
          keywords: [file.name],
          ...(cycle
            ? { disabled: true, description: L.cycle(cycle.a, cycle.b) }
            : {}),
        },
      ];
    });
    if (items.length > 0) groups.push({ key: "files", label: L.files, items });
  }
  if (row.groups.includes("catalog")) {
    const protocolFirst = row.kinds.includes("protocol");
    const entries = protocolFirst
      ? [...context.catalog].sort(
          (a, b) =>
            Number(!!b.tags?.includes("protocol")) -
            Number(!!a.tags?.includes("protocol")),
        )
      : context.catalog;
    groups.push({
      key: "catalog",
      label: L.catalog,
      items: entries.map((entry) => ({
        id: choiceId({ type: "catalog", name: entry.name }),
        label: entry.label,
        description: `catalog/${entry.name}`,
        keywords: [entry.label, entry.name, ...(entry.aliases ?? [])],
      })),
    });
  }
  if (row.groups.includes("published")) {
    const { published } = context;
    groups.push({
      key: "published",
      label: L.published,
      items:
        published.status === "ready"
          ? published.items.map((item) => ({
              id: choiceId({
                type: "document",
                documentId: item.documentId,
                publicationId: item.publicationId,
              }),
              label: item.title,
              description: item.place,
              keywords: [item.title, item.place],
            }))
          : [
              {
                id: `status:${published.status}`,
                label:
                  published.status === "loading"
                    ? L.publishedLoading
                    : L.publishedFailed,
                disabled: true,
              },
            ],
    });
  }
  return groups;
}

/** What one file of the import will be created with. */
export interface PlannedFile {
  /** Catalog and published picks, and removals. */
  edits: ReferenceEdit[];
  /** Links to files of this import: auto-linked and picked. */
  links: BatchLink[];
  pins: DiagramDependencySelection[];
  failure: string | null;
}

export interface ImportPlan {
  files: PlannedFile[];
  /** Linked-to files first, otherwise the files' order. */
  order: number[];
}

export function planImport(scan: ImportScan, picks: Picks): ImportPlan {
  const files = scan.files.map((file): PlannedFile => {
    const planned: PlannedFile = {
      edits: [],
      links: [...file.links],
      pins: [...file.pins],
      failure: file.failure,
    };
    for (const ref of file.broken) {
      const choice = picks.get(ref.value) ?? { type: "remove" };
      if (choice.type === "file") {
        planned.links.push({ ...ref, target: choice.index });
      } else if (choice.type === "catalog") {
        planned.edits.push({ ...ref, to: `catalog/${choice.name}` });
      } else if (choice.type === "document") {
        const reference = `ws/${choice.documentId}`;
        planned.edits.push({ ...ref, to: reference });
        if (!planned.pins.some((pin) => pin.reference === reference))
          planned.pins.push({
            kind: "diagram",
            reference,
            source: {
              type: "publication",
              publicationId: choice.publicationId,
            },
          });
      } else {
        planned.edits.push({ ...ref, to: null });
      }
    }
    return planned;
  });
  const order: number[] = [];
  const visiting = new Set<number>();
  const visit = (index: number) => {
    if (order.includes(index) || visiting.has(index)) return;
    visiting.add(index);
    for (const link of files[index]!.links) visit(link.target);
    order.push(index);
  };
  files.forEach((_, index) => visit(index));
  return { files, order };
}

/**
 * Every published diagram and component the person may read, for the review's third group:
 * the library listing (`GET /api/v1/library`, authorized per item by the server), page by page.
 * `folderName` names a folder the browser has loaded, else null.
 */
export async function loadPublishedCandidates(
  client: Pick<ManagedClient, "listLibrary">,
  folderName: (folderId: string) => string | null,
  signal?: AbortSignal,
): Promise<PublishedCandidate[]> {
  const found: PublishedCandidate[] = [];
  let cursor: string | null = null;
  do {
    const page = await client.listLibrary({ cursor, limit: 100, signal });
    for (const item of page.items)
      if (item.kind === "diagram" || item.kind === "component")
        found.push({
          documentId: item.id,
          publicationId: item.publicationId,
          title: item.title,
          place:
            folderName(item.folderId) ??
            (item.kind === "component" ? L.component : L.diagram),
        });
    cursor = page.nextCursor;
  } while (cursor !== null);
  return found;
}
