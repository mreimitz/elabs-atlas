/**
 * DG-191: the editor's `@` menu over the reference picker's reads, apart from React. The list is
 * the parts recently opened in this tab (`recentSection`) first, then what the picker's search
 * finds for the query (`searchPicks`: the full-text search for a typed query, the person's
 * lists and the catalog for none), each part once. Every suggestion carries the directive the
 * picker dialog would insert for that part with its default embed form (`defaultForm`,
 * `directiveFor`). The server decides what each read returns; nothing is filtered or added here
 * for permission.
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
import {
  defaultForm,
  directiveFor,
  PICKER_LOAD_TIMEOUT_MS,
  PICKER_SECTION_LABELS,
  searchPicks,
  type DirectiveSpec,
  type PartPick,
  type PickerReads,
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
 * The `@` menu's list for `query`: the recent parts that match it (ranked by the editor's
 * engine), then the found parts, each part once, under Diagrams, Documents and Catalog. `found`
 * answered `foundQuery`: while it is the answer to an earlier query (`foundQuery !== query`) it
 * is narrowed to `query` here, so typing narrows at once; the answer to `query` itself is kept
 * as the search returned it (the server decides what matches).
 */
export function mentionSuggestions({
  recent,
  found,
  foundQuery,
  query,
}: {
  recent: TreeSection;
  found: readonly PartPick[];
  foundQuery: string | null;
  query: string;
}): Suggestion<DirectiveSpec>[] {
  const recentItems = recent.nodes.flatMap((node) =>
    node.pick ? [mentionSuggestion(node.pick, MENTION_GROUPS.recent)] : [],
  );
  const shownRecent = flatSuggestions(rankSuggestions(recentItems, query));
  const seen = new Set(shownRecent.map((item) => item.id));
  const foundItems: Suggestion<DirectiveSpec>[] = [];
  for (const pick of found) {
    const item = mentionSuggestion(pick, kindGroup(pick));
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    foundItems.push(item);
  }
  const narrowed =
    foundQuery === query
      ? foundItems
      : flatSuggestions(rankSuggestions(foundItems, query));
  // Grouped in a fixed order, each group keeping the order it was found in.
  const grouped = GROUP_ORDER.flatMap((group) =>
    narrowed.filter((item) => item.group === group),
  );
  return [...shownRecent, ...grouped];
}

/** One search's answer: the parts found, or "failed" when it did not answer in time. */
export type MentionSearch =
  { status: "ready"; picks: PartPick[] } | { status: "failed" };

/**
 * The picker's search for `query` (`searchPicks`, all kinds), given up `timeoutMs` after it
 * started (the picker's own `PICKER_LOAD_TIMEOUT_MS`): its reads are aborted and the answer is
 * "failed", so the menu never stays on its loading row. An abort of `signal` ends it too.
 */
export function searchMentions(
  reads: PickerReads,
  query: string,
  signal: AbortSignal,
  {
    selfId,
    timers = {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
    timeoutMs = PICKER_LOAD_TIMEOUT_MS,
  }: {
    selfId?: string | null;
    timers?: PickerTimers;
    timeoutMs?: number;
  } = {},
): Promise<MentionSearch> {
  if (signal.aborted) return Promise.resolve({ status: "failed" });
  return new Promise<MentionSearch>((resolve) => {
    const reading = new AbortController();
    let ended = false;
    const end = (answer: MentionSearch) => {
      if (ended) return;
      ended = true;
      timers.clear(deadline);
      signal.removeEventListener("abort", aborted);
      if (answer.status === "failed") reading.abort();
      resolve(answer);
    };
    const aborted = () => end({ status: "failed" });
    signal.addEventListener("abort", aborted, { once: true });
    const deadline = timers.set(() => end({ status: "failed" }), timeoutMs);
    void searchPicks(
      reads,
      "any",
      query,
      reading.signal,
      selfId ?? undefined,
    ).then(
      (picks) => end({ status: "ready", picks }),
      () => end({ status: "failed" }),
    );
  });
}
