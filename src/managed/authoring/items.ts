/**
 * DG-139 step 2: what the reference completion may offer, built only from reads the app already
 * has. A typed query goes through the full-text search (`GET /api/v1/search`, one page); an empty
 * query lists what the person has (`listDocuments` mine, `listLibrary`, and what they changed or
 * opened last, `listRecent`); catalog entries come
 * from the catalog read the palette uses. The server decides what each read returns; nothing is
 * filtered here for permission and nothing is added that a read did not return. No Monaco, no
 * React; the reads are injected so tests pass a fake client.
 */
import { rankIconMatches } from "../../catalog/icon-search";
import type { ManagedClient } from "../client";
import {
  SEARCH_DEBOUNCE_MS,
  searchHosted,
  searchText,
} from "../full-text-search";
import type { DocumentKind } from "../guards";
import { listed, wasCut, type Listed } from "../list-cut";
import type { ReferenceWant } from "./commands";

/** Most items one completion offers. */
export const ITEM_LIMIT = 50;
const LIST_LIMIT = 100;
const LIST_PAGES = 5;
const CATALOG_REF = /^catalog(?:\/[a-z0-9][a-z0-9-]*){2,9}$/;

/** DG-256: `product` is the reference picker's Products filter (product files only). */
export type Want =
  | ReferenceWant
  | "any"
  | "product"
  | "presentation"
  | "project"
  /** DG-554: the reference picker's Charts view (saved charts, `::chart-asset`). */
  | "chart"
  /** DG-540: the reference picker's Whiteboards view (`::whiteboard`). */
  | "whiteboard";

export type Candidate =
  | { source: "ws"; documentId: string; title: string; kind: DocumentKind }
  | { source: "catalog"; ref: string; title: string; name: string };

/** One catalog entry as the catalog read returns it. */
export interface CatalogChoice {
  name: string;
  label: string;
  vendor: string;
  aliases?: readonly string[];
  tags?: readonly string[];
}

export interface ReferenceReads {
  client: Pick<
    ManagedClient,
    "searchDocuments" | "listDocuments" | "listLibrary" | "listRecent"
  >;
  /** The catalog entries the person's catalog view holds. */
  catalog(): readonly CatalogChoice[] | Promise<readonly CatalogChoice[]>;
}

/** The document kinds a directive's `ref` may name (DG-137: diagram, story and element take diagrams). */
export function documentKindsFor(want: Want): readonly DocumentKind[] {
  switch (want) {
    case "diagram":
    case "story":
    case "element":
      return ["diagram", "component"];
    case "include":
      return ["doc"];
    case "catalog":
      return [];
    case "product":
      return ["product"];
    case "presentation":
      return ["story"];
    case "project":
      return ["project"];
    case "chart":
      return ["chart"];
    case "whiteboard":
      return ["whiteboard"];
    case "any":
      // DG-261: a project file is embedded as its card (`::project`); DG-258 a product file too
      // (`::product`).
      return ["diagram", "component", "doc", "story", "project", "product"];
  }
}

const KIND_LABELS: Readonly<Record<DocumentKind, string>> = {
  diagram: "Diagram",
  component: "Component",
  doc: "Document",
  "catalog-entry": "Catalog entry",
  image: "Image",
  story: "Story",
  "story-template": "Story template",
  project: "Project",
  product: "Product",
  theme: "Theme",
  "document-design": "Document design",
  whiteboard: "Whiteboard",
  chart: "Chart",
  "design-package": "Theme package",
  table: "Table",
  workbook: "Workbook",
  form: "Form",
};

/** The kind as the completion's muted detail says it. */
export function kindLabel(candidate: Candidate): string {
  return candidate.source === "catalog"
    ? `Catalog entry · ${candidate.name}`
    : KIND_LABELS[candidate.kind];
}

/** Text safe to show in the suggestion list: control characters become spaces, bounded. */
export function plainLabel(text: string, fallback = "Untitled"): string {
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback;
  return [...clean].length > 120
    ? `${[...clean].slice(0, 119).join("")}…`
    : clean;
}

/** Every catalog entry `query` finds, best first (`catalogCandidates` without its limit). */
function catalogFound(
  choices: readonly CatalogChoice[],
  query: string,
): Candidate[] {
  const referable = choices.filter(
    (choice) =>
      choice.vendor !== "lucide" && CATALOG_REF.test(`catalog/${choice.name}`),
  );
  return rankIconMatches(referable, query).map((choice) => ({
    source: "catalog",
    ref: `catalog/${choice.name}`,
    name: choice.name,
    title: choice.label,
  }));
}

/**
 * Catalog candidates for `query`, best first (DG-202, `rankIconMatches`): no icon-only vendor,
 * only names a `catalog/` reference can hold, at most `ITEM_LIMIT`.
 */
export function catalogCandidates(
  choices: readonly CatalogChoice[],
  query: string,
): Listed<Candidate> {
  const found = catalogFound(choices, query);
  return listed(
    found.slice(0, ITEM_LIMIT),
    wasCut(query, found.length, ITEM_LIMIT),
  );
}

/** What a document or library list item offers a candidate. */
interface ListedItem {
  id: string;
  title: string;
  kind: DocumentKind;
  updatedAt?: string;
}

/** Every page of one list, at most `LIST_PAGES` pages; `stopped` when more were left. */
async function allPages<T>(
  read: (
    cursor?: string,
  ) => Promise<{ items: T[]; nextCursor?: string | null }>,
  stopped: () => void,
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let n = 0; n < LIST_PAGES; n += 1) {
    const answer = await read(cursor);
    out.push(...answer.items);
    if (!answer.nextCursor) return out;
    cursor = answer.nextCursor;
  }
  stopped();
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function documentCandidates(
  reads: ReferenceReads,
  kinds: readonly DocumentKind[],
  query: string,
  signal: AbortSignal,
): Promise<{ found: Candidate[]; more: boolean }> {
  const text = searchText(query);
  let more = false;
  const stopped = () => {
    more = true;
  };
  const seen = new Map<string, Candidate>();
  const add = (id: string, title: string, kind: DocumentKind) => {
    if (UUID.test(id) && kinds.includes(kind) && !seen.has(id))
      seen.set(id, { source: "ws", documentId: id, title, kind });
  };
  if (text) {
    const result = await searchHosted(reads.client, text, signal, 1);
    for (const hit of result.hits) add(hit.id, hit.title, hit.kind);
  } else {
    // Owner report 2026-10-18: a draft in a shared folder is the person's too, so "mine"
    // (private documents only) alone left it out.
    const lists = await Promise.allSettled([
      allPages(
        (cursor) =>
          reads.client.listDocuments({
            view: "mine",
            limit: LIST_LIMIT,
            cursor,
            signal,
          }),
        stopped,
      ),
      allPages(
        (cursor) =>
          reads.client.listDocuments({
            view: "shared-drafts",
            limit: LIST_LIMIT,
            cursor,
            signal,
          }),
        stopped,
      ),
      allPages(
        (cursor) =>
          reads.client.listLibrary({ limit: LIST_LIMIT, cursor, signal }),
        stopped,
      ),
      // The lists stop after `LIST_PAGES` pages in id order, so for a person with more documents
      // than that a diagram just made may be on none of them (2026-12-01 night walk): what they
      // changed or opened last, newest first, offers it all the same. The read holds one row per
      // document with its latest action, so one made and then opened says "opened". With one kind
      // wanted, the rows asked for are all of that kind.
      (async (): Promise<ListedItem[]> =>
        (
          await reads.client.listRecent({
            kind: kinds.length === 1 ? kinds[0] : undefined,
            limit: ITEM_LIMIT,
            signal,
          })
        ).items.map((row) => ({
          id: row.documentId,
          title: row.title,
          kind: row.kind,
          updatedAt: row.at,
        })))(),
    ]);
    if (signal.aborted) return { found: [], more: false };
    // The lists come in id order, so their first page is an arbitrary part of what the person
    // has: offer the most recently changed or opened first (a diagram just made among the
    // first).
    const ordered = lists
      .flatMap((list): readonly ListedItem[] =>
        list.status === "fulfilled" ? list.value : [],
      )
      .map((item, at) => ({ item, at }))
      .sort(
        (a, b) =>
          (b.item.updatedAt ?? "").localeCompare(a.item.updatedAt ?? "") ||
          a.at - b.at,
      );
    for (const { item } of ordered) add(item.id, item.title, item.kind);
  }
  return { found: [...seen.values()], more };
}

/**
 * The candidates for `want` and `query`, at most `ITEM_LIMIT`; `selfId` (the document being
 * edited) is never offered. A read that fails offers nothing, with no message. With nothing
 * typed, the answer says when it was cut (`list-cut.ts`).
 */
export async function loadCandidates(
  reads: ReferenceReads,
  want: Want,
  query: string,
  signal: AbortSignal,
  selfId?: string,
): Promise<Listed<Candidate>> {
  const kinds = documentKindsFor(want);
  const found: Candidate[] = [];
  let more = false;
  if (kinds.length) {
    try {
      const documents = await documentCandidates(reads, kinds, query, signal);
      found.push(...documents.found);
      more = documents.more;
    } catch {
      /* A refused or failed read offers nothing. */
    }
  }
  if (signal.aborted) return [];
  if (want === "catalog" || want === "any") {
    try {
      found.push(...catalogFound(await reads.catalog(), query.trim()));
    } catch {
      /* The catalog is not loaded: nothing to offer. */
    }
  }
  const offered = found.filter(
    (c) => !(c.source === "ws" && c.documentId === selfId),
  );
  return listed(
    offered.slice(0, ITEM_LIMIT),
    wasCut(query, offered.length, ITEM_LIMIT, more),
  );
}

/** The reference text a candidate is written as. */
export function referenceOf(candidate: Candidate): string {
  return candidate.source === "ws"
    ? `ws/${candidate.documentId}`
    : candidate.ref;
}

/** The leaf directive line a candidate inserts at the start of an empty line. */
export function directiveLineOf(candidate: Candidate): string {
  const ref = referenceOf(candidate);
  if (candidate.source === "catalog") return `::catalog{ref="${ref}"}`;
  if (candidate.kind === "project") return `::project{ref="${ref}"}`;
  if (candidate.kind === "product") return `::product{ref="${ref}"}`;
  if (candidate.kind === "chart") return `::chart-asset{ref="${ref}"}`;
  if (candidate.kind === "whiteboard") return `::whiteboard{ref="${ref}"}`;
  return candidate.kind === "doc"
    ? `::include{ref="${ref}"}`
    : `::diagram{ref="${ref}"}`;
}

export interface QueryGate {
  /** Run `task` for the newest query; an earlier unfinished one is aborted and gives `fallback`. */
  run<T>(
    fallback: T,
    wait: number,
    task: (signal: AbortSignal) => Promise<T>,
  ): Promise<T>;
}

export interface GateTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/**
 * Debounces like the search views (`SEARCH_DEBOUNCE_MS`) and aborts the request of a query the
 * next keystroke superseded. A failed task gives `fallback`: the person sees no error text.
 */
export function createQueryGate(
  timers: GateTimers = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
): QueryGate {
  let previous: { stop: () => void } | null = null;
  return {
    run<T>(
      fallback: T,
      wait: number,
      task: (signal: AbortSignal) => Promise<T>,
    ) {
      previous?.stop();
      return new Promise<T>((resolve) => {
        const controller = new AbortController();
        let timer: unknown = null;
        let done = false;
        const finish = (value: T) => {
          if (done) return;
          done = true;
          if (previous === self) previous = null;
          resolve(value);
        };
        const self = {
          stop: () => {
            timers.clear(timer);
            controller.abort();
            finish(fallback);
          },
        };
        previous = self;
        const start = () => {
          task(controller.signal).then(
            (value) => finish(controller.signal.aborted ? fallback : value),
            () => finish(fallback),
          );
        };
        if (wait <= 0) start();
        else timer = timers.set(start, wait);
      });
    },
  };
}

export { SEARCH_DEBOUNCE_MS };
