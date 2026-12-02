/**
 * DG-191: the editor's `@` menu, apart from React. The list is the parts recently opened
 * (`recentSection`) first, then what the query finds, each part once. DG-485: a typed query asks
 * the server's reference search, the request the search window's insert mode sends
 * (`referenceOptions`, objective `reference`) with the document being edited as `target`, so the
 * server leaves out the document itself and every document that includes it; each found item
 * becomes the picker's own choice (`referenceChoice`) and writes the line the insert mode writes
 * for it (`directiveFor`, `directiveLine`). Catalog entries stay local (`catalogCandidates`, the
 * catalog the palette reads). With nothing typed the menu reads no documents: the Recent section
 * (the server's recent read, one page) and the catalog entries are the list. The server decides
 * what each read returns; nothing is filtered or added here for permission.
 */
import {
  Box,
  FileText,
  FolderKanban,
  History,
  Package,
  Presentation,
  Shapes,
} from "lucide-react";
import {
  flatSuggestions,
  rankSuggestions,
  type Suggestion,
} from "../../document-editor/suggest/engine";
import type { ToolIcon } from "../../document-editor/toolbar/tools";
import { referenceOptions } from "../../shell/search-modal/use-reference-answer";
import type { ManagedClient } from "../client";
import { catalogCandidates, type CatalogChoice } from "../authoring/items";
import { FIND_DEBOUNCE_MS, searchText } from "../full-text-search";
import {
  choiceNeedsStep,
  referenceChoice,
  referenceKinds,
  type ReferenceChoice,
} from "./reference-choice";
import {
  defaultForm,
  directiveFor,
  pickOf,
  PICKER_LOAD_TIMEOUT_MS,
  PICKER_SECTION_LABELS,
  type DirectiveSpec,
  type PartPick,
  type PickerTimers,
  type TreeSection,
} from "./model";

export const MENTION_GROUPS = {
  recent: PICKER_SECTION_LABELS.recent,
  diagram: "Diagrams",
  doc: "Documents",
  /** DG-224 (S23): a story, inserted as its default route (`::section`). */
  story: "Stories",
  project: "Projects",
  product: "Products",
  catalog: "Catalog",
} as const;

const GROUP_ORDER: readonly string[] = [
  MENTION_GROUPS.diagram,
  MENTION_GROUPS.doc,
  MENTION_GROUPS.story,
  MENTION_GROUPS.project,
  // DG-258: products before the catalog, the reuse order (components, products, catalog).
  MENTION_GROUPS.product,
  MENTION_GROUPS.catalog,
];

const KIND_SUBTEXT: Readonly<Record<string, string>> = {
  diagram: "Diagram",
  component: "Component",
  doc: "Document",
  story: "Story",
  project: "Project",
  product: "Product",
};

/** DG-485: a part's word in the row's subtext, as the search window names it. */
const FORM_WORD: Readonly<Record<string, string>> = {
  element: "Element",
  story: "Step",
  include: "Section",
  section: "Section",
  scene: "Slide",
};

/** The part's one key (`ws:<id>`, `catalog:<ref>`), as the picker dialog keys it. */
export function mentionKey(pick: PartPick): string {
  return pick.source === "ws" ? `ws:${pick.documentId}` : `catalog:${pick.ref}`;
}

function iconOf(pick: PartPick): ToolIcon {
  if (pick.source === "catalog") return Package;
  if (pick.kind === "doc") return FileText;
  if (pick.kind === "component") return Box;
  if (pick.kind === "project") return FolderKanban;
  if (pick.kind === "product") return Package;
  if (pick.kind === "story") return Presentation;
  return Shapes;
}

function kindGroup(pick: PartPick): string {
  if (pick.source === "catalog") return MENTION_GROUPS.catalog;
  if (pick.kind === "project") return MENTION_GROUPS.project;
  if (pick.kind === "product") return MENTION_GROUPS.product;
  if (pick.kind === "story") return MENTION_GROUPS.story;
  return pick.kind === "doc" ? MENTION_GROUPS.doc : MENTION_GROUPS.diagram;
}

/** The directive the picker dialog inserts for `pick` with its default embed form. */
export function mentionDirective(pick: PartPick): DirectiveSpec {
  return directiveFor(pick, defaultForm(pick));
}

/** One part as a suggestion under `group`; its value is the directive it inserts. */
export function mentionSuggestion(
  pick: PartPick,
  group: string,
): Suggestion<DirectiveSpec> {
  return {
    id: mentionKey(pick),
    title: pick.title,
    subtext:
      pick.source === "catalog"
        ? pick.name
        : (KIND_SUBTEXT[pick.kind] ?? pick.kind),
    icon: group === MENTION_GROUPS.recent ? History : iconOf(pick),
    group,
    // A search by reference finds the part too, as the picker's search does.
    aliases:
      pick.source === "catalog"
        ? [pick.ref, pick.name]
        : [`ws/${pick.documentId}`],
    value: mentionDirective(pick),
  };
}

/**
 * DG-485: what one search found: a part of the reference search as the picker's choice (its
 * document and the form it is embedded with), or a catalog entry (or, from a caller that has
 * one, a whole document) as a pick with its default form.
 */
export type MentionFound = PartPick | MentionChoice;

/** A found item of the reference search with the part label it was found by. */
export interface MentionChoice extends ReferenceChoice {
  /** The part's label; absent for a whole document. */
  label?: string;
}

const isChoice = (found: MentionFound): found is MentionChoice =>
  "pick" in found;

/** The part a choice embeds, after its document's key (`#element:api`); "" for a whole one. */
function formKey(choice: ReferenceChoice): string {
  const form = choice.form;
  switch (form.form) {
    case "element":
      return `#element:${form.node}`;
    case "story":
      return form.step ? `#step:${form.step}` : "";
    case "include":
      return form.section ? `#section:${form.section}` : "";
    case "section":
      return form.section ? `#section:${form.section}` : "";
    case "scene":
      return `#scene:${form.scene}`;
    default:
      return "";
  }
}

/**
 * DG-485: a found item as a suggestion: a whole document as `mentionSuggestion` lists it (the
 * same key, so a recent part is listed once), a part under its document's group with its label
 * and "Element · <document>". Its value is the directive the insert mode writes for it.
 */
export function mentionChoiceSuggestion(
  choice: MentionChoice,
): Suggestion<DirectiveSpec> {
  const part = formKey(choice);
  const pick = choice.pick;
  const group = kindGroup(pick);
  const value = directiveFor(pick, choice.form);
  if (!part) return { ...mentionSuggestion(pick, group), value };
  return {
    id: `${mentionKey(pick)}${part}`,
    title: choice.label || pick.title,
    subtext: `${FORM_WORD[choice.form.form] ?? "Part"} · ${pick.title}`,
    icon: iconOf(pick),
    group,
    aliases: [`ws/${pick.documentId}`],
    value,
  };
}

const foundSuggestion = (found: MentionFound): Suggestion<DirectiveSpec> =>
  isChoice(found)
    ? mentionChoiceSuggestion(found)
    : mentionSuggestion(found, kindGroup(found));

/**
 * The `@` menu's list for `query`: the recent parts that match it (ranked by the editor's
 * engine), then the found parts, each part once, under Diagrams, Documents and Catalog. `found`
 * answered `foundQuery`; the answer to `query` itself is kept as it came (the server decides
 * what matches). DG-485: an answer to an earlier query (`foundQuery !== query`) is never shown
 * as this one's: what the server found for it is left out, and only its catalog entries (read
 * here, not from the server) are narrowed to `query`, until the answer to `query` comes.
 */
export function mentionSuggestions({
  recent,
  found,
  foundQuery,
  query,
}: {
  recent: TreeSection;
  found: readonly MentionFound[];
  foundQuery: string | null;
  query: string;
}): Suggestion<DirectiveSpec>[] {
  const recentItems = recent.nodes.flatMap((node) =>
    node.pick ? [mentionSuggestion(node.pick, MENTION_GROUPS.recent)] : [],
  );
  const shownRecent = flatSuggestions(rankSuggestions(recentItems, query));
  const seen = new Set(shownRecent.map((item) => item.id));
  const current = foundQuery === query;
  const foundItems: Suggestion<DirectiveSpec>[] = [];
  for (const entry of found) {
    if (!current && (isChoice(entry) || entry.source !== "catalog")) continue;
    const item = foundSuggestion(entry);
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    foundItems.push(item);
  }
  const narrowed = current
    ? foundItems
    : flatSuggestions(rankSuggestions(foundItems, query));
  // Grouped in a fixed order, each group keeping the order it was found in.
  const grouped = GROUP_ORDER.flatMap((group) =>
    narrowed.filter((item) => item.group === group),
  );
  return [...shownRecent, ...grouped];
}

/**
 * One search's answer: what was found, or "failed" when the reference search failed or did not
 * answer in time (the catalog entries found for the query are kept then: they are read here).
 */
export type MentionSearch =
  | { status: "ready"; found: MentionFound[] }
  | { status: "failed"; found: MentionFound[] };

/** What the `@` search reads: the reference search and the catalog the palette reads. */
export interface MentionReads {
  client: Pick<ManagedClient, "searchReferences">;
  /** The catalog entries; a search that is given up aborts `signal`. */
  catalog(
    signal?: AbortSignal,
  ): readonly CatalogChoice[] | Promise<readonly CatalogChoice[]>;
}

const browserTimers: PickerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The kinds the `@` menu inserts: every kind a reference names (the picker's "any"). */
const MENTION_KINDS = referenceKinds("any");

/**
 * The `@` search for `query`. A typed query asks the reference search (`searchReferences`, the
 * insert mode's request, `target` the document being edited); nothing typed reads no
 * documents. The catalog entries matching it come from the catalog read. Given up `timeoutMs`
 * after it started (the picker's own `PICKER_LOAD_TIMEOUT_MS`): its reads are aborted and the
 * answer is "failed", so the menu never stays on its loading line. An abort of `signal` ends it
 * too.
 */
export function searchMentions(
  reads: MentionReads,
  query: string,
  signal: AbortSignal,
  {
    selfId,
    timers = browserTimers,
    timeoutMs = PICKER_LOAD_TIMEOUT_MS,
  }: {
    selfId?: string | null;
    timers?: PickerTimers;
    timeoutMs?: number;
  } = {},
): Promise<MentionSearch> {
  if (signal.aborted) return Promise.resolve({ status: "failed", found: [] });
  return new Promise<MentionSearch>((resolve) => {
    const reading = new AbortController();
    let ended = false;
    let references: MentionChoice[] | null = null;
    let catalog: PartPick[] | null = null;
    const end = (status: MentionSearch["status"]) => {
      if (ended) return;
      ended = true;
      timers.clear(deadline);
      signal.removeEventListener("abort", aborted);
      if (status === "failed") reading.abort();
      resolve({ status, found: [...(references ?? []), ...(catalog ?? [])] });
    };
    const settle = () => {
      if (references !== null && catalog !== null) end("ready");
    };
    const aborted = () => end("failed");
    signal.addEventListener("abort", aborted, { once: true });
    const deadline = timers.set(() => end("failed"), timeoutMs);
    const text = searchText(query);
    if (!text) references = [];
    else
      reads.client
        .searchReferences({
          ...referenceOptions({
            text,
            kinds: MENTION_KINDS,
            ...(selfId ? { target: selfId } : {}),
          }),
          signal: reading.signal,
        })
        .then(
          (page) => {
            references = page.items.flatMap((item): MentionChoice[] => {
              const choice = referenceChoice(item);
              if (!choice || choiceNeedsStep(choice)) return [];
              return [
                item.part ? { ...choice, label: item.part.label } : choice,
              ];
            });
            settle();
          },
          () => end("failed"),
        );
    void Promise.resolve()
      .then(() => reads.catalog(reading.signal))
      .then(
        (choices) =>
          catalogCandidates(choices, text || query.trim()).map((candidate) =>
            pickOf(candidate),
          ),
        // The catalog is not loaded: nothing to offer.
        () => [],
      )
      .then((picks) => {
        catalog = picks;
        settle();
      });
  });
}

/** One answer of the `@` search, for the query it answered. */
export interface MentionAnswer {
  query: string;
  search: MentionSearch;
}

/**
 * DG-485: the `@` menu's searches, one per query, apart from React. A query is asked
 * `debounceMs` after the last one (the insert mode's `FIND_DEBOUNCE_MS`); a newer query (or
 * none: the menu closed) aborts the one before, and an answer to any query but the newest is
 * dropped, so an older answer never replaces a newer query's. DG-524: the identity picker's
 * search goes through it too, with its own answer (`S`).
 */
export function mentionSearcher<S = MentionSearch>(
  search: (query: string, signal: AbortSignal) => Promise<S>,
  onAnswer: (answer: { query: string; search: S }) => void,
  {
    timers = browserTimers,
    debounceMs = FIND_DEBOUNCE_MS,
  }: { timers?: PickerTimers; debounceMs?: number } = {},
): { ask(query: string | null): void; stop(): void } {
  let newest = 0;
  let timer: unknown = null;
  let reading: AbortController | null = null;
  const cancel = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    reading?.abort();
    reading = null;
  };
  return {
    ask(query) {
      const mine = ++newest;
      cancel();
      if (query === null) return;
      const controller = new AbortController();
      reading = controller;
      timer = timers.set(() => {
        timer = null;
        void search(query, controller.signal).then((answer) => {
          if (mine === newest) onAnswer({ query, search: answer });
        });
      }, debounceMs);
    },
    stop() {
      newest += 1;
      cancel();
    },
  };
}

/**
 * DG-485: the menu's list for `query` (null: closed) from the newest answer: "loading" until
 * the answer to `query` itself came, then its status. An answer to an earlier query is never
 * listed as this one's (`mentionSuggestions`).
 */
export function mentionResults({
  query,
  answer,
  recent,
}: {
  query: string | null;
  answer: MentionAnswer | null;
  recent: TreeSection;
}): {
  status: "loading" | "ready" | "failed";
  items: Suggestion<DirectiveSpec>[];
} {
  if (query === null) return { status: "ready", items: [] };
  const current = answer?.query === query ? answer.search : null;
  return {
    status: current === null ? "loading" : current.status,
    items: mentionSuggestions({
      recent,
      found: answer?.search.found ?? [],
      foundQuery: answer?.query ?? null,
      query,
    }),
  };
}
