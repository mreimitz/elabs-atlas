/**
 * DG-261: the Projects board's rules, React free so they are tested without a browser (RS-23
 * contract §7). The board and the list draw one `listProjects` series under one filter state;
 * this module turns the filters into that query, keeps them per person in the browser, groups
 * the cards into stage columns and collects the filter choices from the cards in use.
 */
import type { ListProjectsQuery } from "../client";
import { PROJECT_STAGES, PROJECT_TYPES, type ProjectStage } from "../guards";
import { isCanonicalUuid } from "../uuid";
import type { ProjectCard } from "./project-guards";
import type { ProjectType } from "../guards";

/** The board's persisted filters (contract §7: `localStorage` under this key). */
export const PROJECT_FILTERS_KEY = "atlas.projects.filters";

/** Mine, Contributing and Following are one `scope`: at most one is on. */
export type ProjectScope = "all" | "mine" | "contributing" | "following";
export type ProjectView = "board" | "list";

export interface ProjectFilters {
  q: string;
  type: ProjectType | null;
  tag: string | null;
  /** A product's document id. */
  product: string | null;
  /** An owner's subject id. */
  owner: string | null;
  scope: ProjectScope;
  archived: boolean;
  view: ProjectView;
}

export const DEFAULT_PROJECT_FILTERS: ProjectFilters = Object.freeze({
  q: "",
  type: null,
  tag: null,
  product: null,
  owner: null,
  scope: "all",
  archived: false,
  view: "board",
});

/** The longest search text sent (the server's `PROJECT_QUERY_MAX`). */
export const PROJECT_QUERY_MAX = 200;
const SCOPES: readonly ProjectScope[] = [
  "all",
  "mine",
  "contributing",
  "following",
];

/** The four columns, and Archived after Released only when shown. */
export function boardStages(archived: boolean): ProjectStage[] {
  return PROJECT_STAGES.filter((stage) => archived || stage !== "archived");
}

/** The `listProjects` query of a filter state (blank and unset filters are not sent). */
export function filtersQuery(filters: ProjectFilters): ListProjectsQuery {
  const q = filters.q.trim().slice(0, PROJECT_QUERY_MAX);
  return {
    ...(filters.scope !== "all" ? { scope: filters.scope } : {}),
    ...(q ? { q } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.tag ? { tag: filters.tag } : {}),
    ...(filters.product ? { product: filters.product } : {}),
    ...(filters.owner ? { owner: filters.owner } : {}),
    ...(filters.archived ? { archived: true } : {}),
  };
}

/** How many filters narrow the set (the phone's "Filters (n)"); the view is not a filter. */
export function activeFilterCount(filters: ProjectFilters): number {
  return [
    filters.q.trim() !== "",
    filters.type !== null,
    filters.tag !== null,
    filters.product !== null,
    filters.owner !== null,
    filters.scope !== "all",
    filters.archived,
  ].filter(Boolean).length;
}

/** A stored value read back field by field: anything unknown falls back to the default. */
export function parseFilters(value: unknown): ProjectFilters {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return { ...DEFAULT_PROJECT_FILTERS };
  const v = value as Record<string, unknown>;
  const text = (x: unknown) =>
    typeof x === "string" ? x.slice(0, PROJECT_QUERY_MAX) : "";
  const uuid = (x: unknown) =>
    typeof x === "string" && isCanonicalUuid(x) ? x : null;
  return {
    q: text(v.q),
    type: PROJECT_TYPES.includes(v.type as ProjectType)
      ? (v.type as ProjectType)
      : null,
    tag:
      typeof v.tag === "string" && v.tag.trim() && v.tag.length <= 40
        ? v.tag
        : null,
    product: uuid(v.product),
    owner: uuid(v.owner),
    scope: SCOPES.includes(v.scope as ProjectScope)
      ? (v.scope as ProjectScope)
      : "all",
    archived: v.archived === true,
    view: v.view === "list" ? "list" : "board",
  };
}

/** The part of `Storage` the filters use; injected so tests need no browser. */
export type FilterStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): FilterStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The filters this person left, else the defaults. The value names the account it belongs to
 * (`tenant:subject`); another account's value is removed, never read (contract §7: cleared on
 * account change). Blocked or broken storage reads as the defaults.
 */
export function readFilters(
  account: string | null,
  storage: FilterStorage | null = browserStorage(),
): ProjectFilters {
  if (!account || !storage) return { ...DEFAULT_PROJECT_FILTERS };
  try {
    const raw = storage.getItem(PROJECT_FILTERS_KEY);
    if (raw === null) return { ...DEFAULT_PROJECT_FILTERS };
    const stored: unknown = JSON.parse(raw);
    const owner =
      stored && typeof stored === "object"
        ? (stored as { account?: unknown }).account
        : undefined;
    if (owner !== account) {
      storage.removeItem(PROJECT_FILTERS_KEY);
      return { ...DEFAULT_PROJECT_FILTERS };
    }
    return parseFilters((stored as { filters?: unknown }).filters);
  } catch {
    return { ...DEFAULT_PROJECT_FILTERS };
  }
}

export function writeFilters(
  account: string | null,
  filters: ProjectFilters,
  storage: FilterStorage | null = browserStorage(),
): void {
  if (!account || !storage) return;
  try {
    storage.setItem(
      PROJECT_FILTERS_KEY,
      JSON.stringify({ account, filters: parseFilters(filters) }),
    );
  } catch {
    // Storage full or blocked: the filters are a convenience.
  }
}

/** Newest activity first; equal times keep a stable order by name. */
export function byActivity(a: ProjectCard, b: ProjectCard): number {
  const at = Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
  return at !== 0 && !Number.isNaN(at) ? at : a.name.localeCompare(b.name);
}

export interface BoardColumn<T extends ProjectCard = ProjectCard> {
  stage: ProjectStage;
  cards: T[];
}

/** The cards in their stage columns, each sorted by last activity. */
export function boardColumns<T extends ProjectCard>(
  cards: readonly T[],
  archived: boolean,
): BoardColumn<T>[] {
  return boardStages(archived).map((stage) => ({
    stage,
    cards: cards.filter((card) => card.stage === stage).sort(byActivity),
  }));
}

export interface FilterOption {
  value: string;
  label: string;
}

const byLabel = (a: FilterOption, b: FilterOption) =>
  a.label.localeCompare(b.label);

/**
 * The tag, product and owner choices: the ones in use on the cards seen so far, merged into
 * what was collected before so a narrowed list still offers the others.
 */
export interface FilterChoices {
  tags: string[];
  products: FilterOption[];
  owners: FilterOption[];
}

export const NO_CHOICES: FilterChoices = Object.freeze({
  tags: [],
  products: [],
  owners: [],
});

export function collectChoices(
  cards: readonly ProjectCard[],
  before: FilterChoices = NO_CHOICES,
): FilterChoices {
  const tags = new Set(before.tags);
  const products = new Map(before.products.map((o) => [o.value, o]));
  const owners = new Map(before.owners.map((o) => [o.value, o]));
  for (const card of cards) {
    card.tags.forEach((tag) => tags.add(tag));
    for (const product of card.products)
      products.set(product.documentId, {
        value: product.documentId,
        label: product.name,
      });
    if (card.owner)
      owners.set(card.owner.id, {
        value: card.owner.id,
        label: card.owner.displayName,
      });
  }
  return {
    tags: [...tags].sort(),
    products: [...products.values()].sort(byLabel),
    owners: [...owners.values()].sort(byLabel),
  };
}

/** A card after the server moved it: the new stage and ETag, most recent activity now. */
export function movedCard<T extends ProjectCard>(
  card: T,
  moved: { stage: ProjectStage; etag: string | null },
  now: Date = new Date(),
): T {
  return {
    ...card,
    stage: moved.stage,
    etag: moved.etag,
    lastActivityAt: now.toISOString(),
  };
}

/** Whether a moved card still belongs to the shown set (Archived hides without the filter). */
export function stillShown(
  card: Pick<ProjectCard, "stage">,
  filters: Pick<ProjectFilters, "archived">,
): boolean {
  return filters.archived || card.stage !== "archived";
}

/** The phone's one column: the chosen one when shown, else the first with cards, else the first. */
export function phoneStage(
  columns: readonly BoardColumn[],
  chosen: ProjectStage | null,
): ProjectStage {
  if (chosen && columns.some((column) => column.stage === chosen))
    return chosen;
  return (
    columns.find((column) => column.cards.length > 0)?.stage ??
    columns[0]?.stage ??
    "planning"
  );
}

/** The stages a card may move to from the kebab or stepper (all but its own). */
export function moveTargets(card: Pick<ProjectCard, "stage">): ProjectStage[] {
  return PROJECT_STAGES.filter((stage) => stage !== card.stage);
}

/**
 * Whether the Project page's stepper offers moves to this person: the owner, a co-owner
 * (contributor) or an administrator (contract §4 `setProjectStage`). The page has no
 * `permissions.setStage` of its own, so this only decides what is offered; the server decides.
 */
export function mayMoveStage(
  subjectId: string | null,
  administrator: boolean,
  project: {
    owner: { id: string } | null;
    contributors: readonly { id: string }[];
  } | null,
): boolean {
  if (!subjectId || !project) return false;
  return (
    administrator ||
    project.owner?.id === subjectId ||
    project.contributors.some((person) => person.id === subjectId)
  );
}

/** The card's tags: the first three, and how many more ("+n"). */
export function shownTags(tags: readonly string[]): {
  tags: string[];
  more: number;
} {
  return { tags: tags.slice(0, 3), more: Math.max(0, tags.length - 3) };
}

/** The people on a project: its owner and its contributors. */
export function peopleCount(
  card: Pick<ProjectCard, "contributorCount">,
): number {
  return 1 + card.contributorCount;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long ago a release was, as the card draws it ("today", "2 d"); else the date itself. */
export function releaseAge(date: string, now: Date = new Date()): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at)) return date;
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const days = Math.round((today - at) / DAY_MS);
  if (days < 0) return date;
  if (days === 0) return "today";
  return days < 100 ? `${days} d` : date;
}
