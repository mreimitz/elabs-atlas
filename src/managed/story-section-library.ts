/**
 * The hosted page's reads behind the story studio's reusable sections (`SectionLibrary`,
 * `src/story-studio/section-model.ts`) and its Atlas assets (the chooser's `findAssets`). Every
 * read is an existing permissioned route, so the server alone decides who may read what:
 *
 * - The picker lists the sections of the published stories the person may read: the library
 *   (`GET /api/v1/library`) narrowed to stories, each read through its current publication
 *   (`GET /api/v1/documents/{id}/published`). No route lists sections, so this costs one read per
 *   story; `MAX_LISTED_STORIES` bounds it and each story is read once per open story. A query also
 *   asks the hosted search (`GET /api/v1/search`), whose index holds section titles, so it reaches
 *   a section in any story the person may read; another `MAX_LISTED_STORIES` bounds those reads.
 *   Either bound answers `cut`, and the picker says so.
 * - DG-613 "Other story" (`findStoryParts`) reads the same stories the same way and lists
 *   each one's routes and scenes, which any reader may link live (owner decision C): no read of
 *   its own, so no route beyond the picker's.
 * - A linked instance's state comes from the story's session manifest
 *   (`GET /api/v1/stories/{id}/manifest?view=revision-live`, handed in through `update`), which
 *   tells a restricted source from a withdrawn one and leaks nothing of either. Its title and
 *   scenes come from the source's text, read like the picker's; a source the person edits but
 *   never published is read through its head revision (the draft the manifest's revision views
 *   follow). A link the manifest does not know yet (an instance added since the last save) is
 *   only what those reads answer.
 */
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  STORY_COMPLETION_EXIT,
  storyLinkTarget,
} from "../../server/managed/story-envelope.mjs";
import type { StoryScene } from "../../server/managed/story-envelope.mjs";
import { normalizeText, queryWords } from "../spec/search-fields";
import type { ManagedClient } from "./client";
import { ConvertedSourceError } from "./source-update-model";
import type {
  DocumentKind,
  SearchHit,
  StoryConsumers,
  SubjectDisplay,
} from "./guards";
import type { StoryManifest } from "../story-player/manifest";
import type { ChooserAsset } from "../story-studio/studio-chooser";
import type {
  ReusableSectionEntry,
  SectionFindings,
  SectionLibrary,
  SectionSourceState,
  SectionUsage,
  StoryParts,
  StoryPartFindings,
} from "../story-studio/section-model";
import { readStudio, routeName, titleOf } from "../story-studio/studio-model";
import { ITEM_LIMIT } from "./authoring/items";
import { searchHosted, searchText } from "./full-text-search";
import { listed, wasCut, type Listed } from "./list-cut";

export type StudioReads = Pick<
  ManagedClient,
  | "listLibrary"
  | "listDocuments"
  | "listRecent"
  | "searchDocuments"
  | "getPublishedDocument"
  | "getDocument"
  | "getRevision"
  | "getStoryConsumers"
>;

/** The most library pages and published stories one picker list reads. */
const LIST_PAGES = 3;
const LIST_LIMIT = 50;
export const MAX_LISTED_STORIES = 12;
const READ_AT_ONCE = 4;
/** How the section picker orders what it lists: by title, numbers in order, case ignored (P6). */
const SECTION_ORDER = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
const LISTING_MS = 30_000;

/**
 * How close a name is to what was typed: 0 the exact name, 1 a name that begins with it, 2 any
 * other match (the words match anywhere, so "Pricing 1" also finds "Pricing 11").
 */
function closeness(name: string | undefined, typed: string): number {
  const held = normalizeText(name ?? "");
  return held === typed ? 0 : held.startsWith(typed) ? 1 : 2;
}

/** An Atlas document's own page, opened in a new tab by the links that take it. */
export const documentHref = (documentId: string) => `#m/doc/${documentId}`;

const WS_REF =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#(.+))?$/;

/** The document and part an Atlas reference names, or null for any other text. */
export function parseWorkspaceRef(
  ref: string,
): { documentId: string; part: string | null } | null {
  const match = WS_REF.exec(ref);
  return match ? { documentId: match[1]!, part: match[2] ?? null } : null;
}

const personOf = (owner: SubjectDisplay | undefined) =>
  owner ? { subjectId: owner.id, name: owner.displayName } : undefined;

/** A story's sections other stories may link: its own, with their interface and scenes. */
export function sectionEntriesOf(
  documentId: string,
  text: string,
  owner?: SubjectDisplay,
): ReusableSectionEntry[] {
  // Read as the studio reads a story, so slide scenes are scenes too.
  const story = readStudio(text).story;
  if (!story) return [];
  const slides = parsePresentation(text).slides;
  const person = personOf(owner);
  return story.sections.flatMap((section): ReusableSectionEntry[] => {
    if (section.kind !== "owned") return [];
    const scenes = section.scenes.flatMap((id) =>
      story.scenes.filter((scene) => scene.id === id),
    );
    if (!scenes.length) return [];
    return [
      {
        link: `ws/${documentId}#${section.id}`,
        access: "available",
        title: section.title ?? "",
        ...(section.purpose ? { purpose: section.purpose } : {}),
        ...(person ? { owner: person } : {}),
        ...(section.estimate ? { estimate: section.estimate } : {}),
        ...(section.audience ? { audience: section.audience } : {}),
        exits: section.exits.map((exit) => exit.name),
        inputs: (section.inputSchema ?? []).map((input) => ({
          name: input.name,
          type: input.type,
          ...(input.label ? { label: input.label } : {}),
          ...(input.required ? { required: true } : {}),
        })),
        scenes,
        slides,
      },
    ];
  });
}

/**
 * DG-613: the scenes and routes of a story another story may link live, each an entry with the
 * one exit `done` and no inputs: the routes first (the main one leading, each with the scenes it
 * plays, an owned section on it expanded as the resolver expands it), then every scene in the
 * source's order. A scene is named as the source's map names it; a route with no scene is left
 * out.
 */
export function storyPartEntriesOf(
  documentId: string,
  text: string,
  storyTitle: string,
  owner?: SubjectDisplay,
): ReusableSectionEntry[] {
  const model = readStudio(text);
  const story = model.story;
  if (!story) return [];
  const slides = parsePresentation(text).slides;
  const person = personOf(owner);
  const named = (id: string): StoryScene[] => {
    const scene = story.scenes.find((s) => s.id === id);
    return scene ? [{ ...scene, title: titleOf(model, id) }] : [];
  };
  const entry = (
    id: string,
    part: "scene" | "route",
    title: string,
    scenes: StoryScene[],
  ): ReusableSectionEntry => ({
    link: `ws/${documentId}#${id}`,
    access: "available",
    part,
    story: storyTitle,
    title,
    ...(person ? { owner: person } : {}),
    exits: [STORY_COMPLETION_EXIT],
    inputs: [],
    scenes,
    slides,
  });
  const main = model.route;
  const routes = [
    ...(main ? [main] : []),
    ...story.routes.filter((r) => r !== main),
  ];
  return [
    ...routes.flatMap((route) => {
      const target = route.id ? storyLinkTarget(story, route.id) : null;
      if (target?.kind !== "route") return [];
      const scenes = target.scenes.flatMap(named);
      return scenes.length
        ? [entry(route.id!, "route", routeName(model, route), scenes)]
        : [];
    }),
    ...story.scenes.flatMap((scene) =>
      scene.id && storyLinkTarget(story, scene.id)?.kind === "scene"
        ? [entry(scene.id, "scene", titleOf(model, scene.id), named(scene.id))]
        : [],
    ),
  ];
}

/** The stories the unsearched picker reads, and whether there were more than it reads. */
interface ListedStories {
  ids: readonly string[];
  cut: boolean;
}

/** One source story as this person may read it. */
type SourceRead =
  | {
      state: "read";
      text: string;
      title: string;
      owner?: SubjectDisplay;
      entries: readonly ReusableSectionEntry[];
      /** DG-613: its scenes and routes another story may link live. */
      parts: readonly ReusableSectionEntry[];
      /** Read through a current publication; a head draft is read only for its own link. */
      published: boolean;
      /** DG-557: `text` is shown converted: it is listed from, never copied from. */
      converted?: boolean;
    }
  | { state: "refused" };

const isMissing = (error: unknown) =>
  (error as { status?: unknown } | null)?.status === 404;

/** A manifest placeholder's status for an instance as the section state it shows. */
function stateOfStatus(status: string): SectionSourceState | null {
  if (status === "ok") return null;
  // A withdrawn or missing source shows nothing, a section the person cannot read names nothing.
  return status === "withdrawn" || status === "missing"
    ? { state: "unavailable" }
    : { state: "restricted" };
}

export interface HostedSectionLibrary extends SectionLibrary {
  /** The current text and the head revision's manifest, or null while it is not known. */
  update(text: string, manifest: StoryManifest | null): void;
  /** A source whose read has not answered yet: the card and panel wait instead of guessing. */
  pending(link: string): boolean;
}

/**
 * The library of one open story. `onChange` fires when a read settles, because `sourceOf` is
 * synchronous: the studio asks again and now finds the answer.
 */
export function createHostedSectionLibrary({
  storyId,
  reads,
  onChange,
}: {
  storyId: string;
  reads: StudioReads;
  onChange(): void;
}): HostedSectionLibrary {
  const sources = new Map<string, Promise<SourceRead>>();
  const settled = new Map<string, SourceRead>();
  let statuses = new Map<string, string>();
  let listing: { at: number; stories: Promise<ListedStories> } | null = null;
  /** DG-294 "Used by": one read of the open story's consumers, kept like the picker's list. */
  let consumers: {
    at: number;
    answer: Promise<StoryConsumers | null>;
  } | null = null;
  const readConsumers = (): Promise<StoryConsumers | null> => {
    if (consumers && Date.now() - consumers.at < LISTING_MS)
      return consumers.answer;
    // Only the story's editors see its impact: a 403 (a reader) or a 404 shows nothing.
    const answer = reads.getStoryConsumers(storyId).catch((error: unknown) => {
      const status = (error as { status?: unknown } | null)?.status;
      if (status === 403 || status === 404) return null;
      consumers = null;
      throw error;
    });
    consumers = { at: Date.now(), answer };
    return answer;
  };

  const readText = async (
    documentId: string,
  ): Promise<{
    text: string;
    title: string;
    owner?: SubjectDisplay;
    published: boolean;
    converted?: boolean;
  }> => {
    try {
      const published = await reads.getPublishedDocument(documentId);
      return {
        text: published.snapshot.root.yaml,
        title: published.document.title,
        owner: published.document.owner,
        published: true,
        ...(published.snapshot.root.convertedCharts ? { converted: true } : {}),
      };
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    const { value: document } = await reads.getDocument(documentId);
    const head = await reads.getRevision(documentId, document.headRevisionId);
    return {
      text: head.yaml,
      title: document.title,
      owner: document.owner,
      published: false,
    };
  };

  const readSource = (documentId: string): Promise<SourceRead> => {
    const known = sources.get(documentId);
    if (known) return known;
    const read = readText(documentId)
      .then(({ text, title, owner, published, converted }): SourceRead => ({
        state: "read",
        ...(converted ? { converted } : {}),
        text,
        title,
        ...(owner ? { owner } : {}),
        published,
        entries: sectionEntriesOf(documentId, text, owner),
        parts: storyPartEntriesOf(documentId, text, title, owner),
      }))
      .catch((error: unknown): SourceRead => {
        // A failure that is not a refusal is asked again; a 404 stays this session's answer.
        if (!isMissing(error)) sources.delete(documentId);
        return { state: "refused" };
      })
      .then((answer) => {
        settled.set(documentId, answer);
        onChange();
        return answer;
      });
    sources.set(documentId, read);
    return read;
  };

  const listedStories = (signal: AbortSignal): Promise<ListedStories> => {
    if (listing && Date.now() - listing.at < LISTING_MS) return listing.stories;
    const stories = (async () => {
      const found: string[] = [];
      let cursor: string | undefined;
      let more = false;
      for (let page = 0; page < LIST_PAGES; page += 1) {
        const answer = await reads.listLibrary({
          limit: LIST_LIMIT,
          cursor,
          signal,
        });
        for (const item of answer.items)
          if (item.kind === "story" && item.id !== storyId) found.push(item.id);
        cursor = answer.nextCursor ?? undefined;
        more = Boolean(cursor);
        if (!cursor || found.length > MAX_LISTED_STORIES) break;
      }
      return {
        ids: found.slice(0, MAX_LISTED_STORIES),
        cut: more || found.length > MAX_LISTED_STORIES,
      };
    })();
    listing = { at: Date.now(), stories };
    stories.catch(() => {
      listing = null;
    });
    return stories;
  };

  const readInBatches = async (ids: readonly string[]) => {
    const answers: SourceRead[] = [];
    for (let at = 0; at < ids.length; at += READ_AT_ONCE)
      answers.push(
        ...(await Promise.all(
          ids.slice(at, at + READ_AT_ONCE).map(readSource),
        )),
      );
    return answers;
  };

  /** The stories the hosted search finds for a query, read up to the bound. */
  const storiesFound = async (text: string, signal: AbortSignal) => {
    const found = await searchHosted(reads, text, signal);
    // The search answers in document order, not by match: before the bound cuts the hits, the
    // stories whose title or a section's title (a box title in the index) is what was typed come
    // first, then those where one begins with it, so an exact name is never cut behind wider
    // matches ("Pricing 1" also finds "Pricing 10" to "Pricing 19").
    const typed = normalizeText(text);
    const nearest = (hit: SearchHit) =>
      Math.min(
        closeness(hit.title, typed),
        ...(hit.matches ?? [])
          .filter(
            (match) => match.field === "title" || match.field === "boxTitle",
          )
          .map((match) => closeness(match.text, typed)),
      );
    const ids = [
      ...new Set(
        found.hits
          .filter((hit) => hit.kind === "story" && hit.id !== storyId)
          .map((hit, at) => ({ id: hit.id, rank: nearest(hit), at }))
          .sort((a, b) => a.rank - b.rank || a.at - b.at)
          .map((hit) => hit.id),
      ),
    ];
    return {
      ids: ids.slice(0, MAX_LISTED_STORIES),
      cut: !found.complete || ids.length > MAX_LISTED_STORIES,
    };
  };

  return {
    async findSections(query, signal): Promise<SectionFindings> {
      const text = searchText(query);
      const listed = await listedStories(signal);
      const searched = text ? await storiesFound(text, signal) : null;
      const answers = await readInBatches([
        ...new Set([...(searched?.ids ?? []), ...listed.ids]),
      ]);
      signal.throwIfAborted();
      const words = queryWords(query);
      const sections = answers.flatMap((answer) =>
        answer.state === "read" && answer.published
          ? answer.entries.filter((entry) => {
              const held = normalizeText(
                [
                  entry.title,
                  entry.purpose,
                  entry.owner?.name,
                  answer.title,
                ].join(" "),
              );
              return words.every((word) => held.includes(word));
            })
          : [],
      );
      // A section's exact name stands first, then names that begin with what was typed: the
      // words match anywhere, so "Pricing 1" also finds "Pricing 11".
      const typed = normalizeText(query.trim());
      const rank = (title: string | undefined) => closeness(title, typed);
      // P6: within a rank the list reads by section title (numbers in order, "2" before "11"),
      // never in the order the story reads happened to answer.
      sections.sort(
        (a, b) =>
          (typed ? rank(a.title) - rank(b.title) : 0) ||
          SECTION_ORDER.compare(a.title ?? "", b.title ?? ""),
      );
      const cut = searched
        ? searched.cut
          ? "search"
          : null
        : listed.cut
          ? "list"
          : null;
      return { sections, cut };
    },
    async findStoryParts(query, signal): Promise<StoryPartFindings> {
      const text = searchText(query);
      const listed = await listedStories(signal);
      const searched = text ? await storiesFound(text, signal) : null;
      const ids = [...new Set([...(searched?.ids ?? []), ...listed.ids])];
      const answers = await readInBatches(ids);
      signal.throwIfAborted();
      const words = queryWords(query);
      const holds = (...names: (string | undefined)[]) => {
        const held = normalizeText(names.join(" "));
        return words.every((word) => held.includes(word));
      };
      const stories: StoryParts[] = [];
      ids.forEach((documentId, at) => {
        const answer = answers[at];
        // Like the sections, a story is listed through its publication only.
        if (answer?.state !== "read" || !answer.published) return;
        const owner = personOf(answer.owner);
        // A story whose title or owner matches lists every part; else the parts that match.
        const parts = holds(answer.title, owner?.name)
          ? answer.parts
          : answer.parts.filter((part) =>
              holds(part.title, answer.title, owner?.name),
            );
        if (parts.length)
          stories.push({
            documentId,
            title: answer.title,
            ...(owner ? { owner } : {}),
            parts,
          });
      });
      // An exact story name first, then names that begin with what was typed, then by title.
      const typed = normalizeText(query.trim());
      stories.sort(
        (a, b) =>
          (typed ? closeness(a.title, typed) - closeness(b.title, typed) : 0) ||
          SECTION_ORDER.compare(a.title, b.title),
      );
      const cut = searched
        ? searched.cut
          ? "search"
          : null
        : listed.cut
          ? "list"
          : null;
      return { stories, cut };
    },
    sourceOf(link) {
      const from = statuses.get(link);
      const refused = from ? stateOfStatus(from) : null;
      if (refused) return refused;
      const ref = parseWorkspaceRef(link);
      if (!ref?.part) return { state: "unavailable" };
      const read = settled.get(ref.documentId);
      if (!read) {
        // Asked during a render: the read starts after it, and `onChange` brings the answer.
        queueMicrotask(() => void readSource(ref.documentId));
        return { state: "available", entry: { link, access: "available" } };
      }
      if (read.state === "refused") return { state: "restricted" };
      const entry =
        read.entries.find((e) => e.link === link) ??
        read.parts.find((e) => e.link === link);
      return entry ? { state: "available", entry } : { state: "unavailable" };
    },
    sourceHref(link) {
      const ref = parseWorkspaceRef(link);
      return ref ? documentHref(ref.documentId) : "";
    },
    async readSource(link) {
      const ref = parseWorkspaceRef(link);
      const read = ref ? await readSource(ref.documentId) : null;
      if (read?.state !== "read") throw new Error("The source cannot be read.");
      // DG-557: a copy would carry chart references no story may hold.
      if (read.converted) throw new ConvertedSourceError();
      return { text: read.text, title: read.title };
    },
    update(text, manifest) {
      const next = new Map<string, string>();
      const byId = new Map(manifest?.sections.map((s) => [s.id, s.status]));
      const story = readStudio(text).story;
      for (const section of story?.sections ?? [])
        if (section.kind === "linked" && section.link) {
          const status = section.id ? byId.get(section.id) : null;
          if (status) next.set(section.link, status);
          // A card waits while `pending` is true and asks nothing, so the read starts here.
          const ref = parseWorkspaceRef(section.link);
          if (ref?.part) void readSource(ref.documentId);
        }
      const same =
        next.size === statuses.size &&
        [...next].every(([link, status]) => statuses.get(link) === status);
      statuses = next;
      if (!same) onChange();
    },
    async usedBy(sectionId, signal): Promise<SectionUsage | null> {
      const answer = await readConsumers();
      signal.throwIfAborted();
      if (!answer) return null;
      const used: SectionUsage["consumers"][number][] = [];
      for (const item of answer.items) {
        const section = item.sections.find((s) => s.sectionId === sectionId);
        if (section)
          used.push({
            documentId: item.documentId,
            title: item.title,
            href: documentHref(item.documentId),
            instanceCount: section.instanceCount,
            exits: section.exits,
          });
      }
      return {
        consumers: used,
        unreadable: answer.unreadable,
        capped: answer.capped,
      };
    },
    pending(link) {
      if (statuses.has(link) && stateOfStatus(statuses.get(link)!))
        return false;
      const ref = parseWorkspaceRef(link);
      return Boolean(ref?.part && !settled.has(ref.documentId));
    },
  };
}

/** The document kinds a full-stage scene shows, and the scene type each is shown as. */
const SCENE_TYPE_OF: Partial<Record<DocumentKind, ChooserAsset["type"]>> = {
  diagram: "diagram",
  component: "diagram",
  chart: "chart",
  whiteboard: "whiteboard",
  doc: "document-excerpt",
  image: "image",
};

interface AssetRow {
  id: string;
  title: string;
  kind: DocumentKind;
  owner?: SubjectDisplay;
  updatedAt?: string;
}

/**
 * The Atlas assets a query finds, every one a document the server let this person read: a typed
 * query through search, no query the person's own drafts, the published library and what they
 * changed or opened last, newest first. With nothing typed, the answer says when a list had more
 * than the page read (`list-cut.ts`). A person's name comes from the lists that send it; the
 * search sends none, so its rows take the library's where the same query finds them there.
 */
export async function findStudioAssets(
  reads: StudioReads,
  query: string,
  signal: AbortSignal,
): Promise<Listed<ChooserAsset>> {
  const text = searchText(query);
  let more = false;
  const rows = new Map<string, AssetRow>();
  const add = (row: AssetRow) => {
    const known = rows.get(row.id);
    if (!known) return void rows.set(row.id, row);
    // The later of the two times: a row opened since it was changed counts as opened.
    const updatedAt =
      (row.updatedAt ?? "") > (known.updatedAt ?? "")
        ? row.updatedAt
        : known.updatedAt;
    rows.set(row.id, {
      ...row,
      ...known,
      owner: known.owner ?? row.owner,
      updatedAt,
    });
  };
  if (text) {
    const found = await searchHosted(reads, text, signal, 1);
    for (const hit of found.hits)
      add({ id: hit.id, title: hit.title, kind: hit.kind });
    const library = await reads
      .listLibrary({ query: text, limit: LIST_LIMIT, signal })
      .catch(() => null);
    for (const item of library?.items ?? []) add(item);
  } else {
    // Each list is one page in id order, so a document just made or opened may be on none of
    // them: recent work offers it all the same, as the reference picker does (`items.ts`).
    const recent = (async () =>
      (await reads.listRecent({ limit: ITEM_LIMIT, signal })).items.map(
        (row) => ({
          id: row.documentId,
          title: row.title,
          kind: row.kind,
          updatedAt: row.at,
        }),
      ))().catch((): AssetRow[] => []);
    const lists = await Promise.allSettled([
      reads.listDocuments({ view: "mine", limit: LIST_LIMIT, signal }),
      reads.listDocuments({ view: "shared-drafts", limit: LIST_LIMIT, signal }),
      reads.listLibrary({ limit: LIST_LIMIT, signal }),
    ]);
    if (lists.every((list) => list.status === "rejected"))
      throw (lists[0] as PromiseRejectedResult).reason;
    for (const list of lists)
      if (list.status === "fulfilled") {
        for (const item of list.value.items) add(item);
        more ||= Boolean(list.value.nextCursor);
      }
    for (const item of await recent) add(item);
  }
  const sorted = text
    ? [...rows.values()]
    : [...rows.values()].sort((a, b) =>
        (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
      );
  const assets = sorted.flatMap((row): ChooserAsset[] => {
    const type = SCENE_TYPE_OF[row.kind];
    if (!type) return [];
    const owner = personOf(row.owner);
    return [
      {
        id: row.id,
        title: row.title,
        type,
        access: "available",
        ...(owner ? { owner } : {}),
      },
    ];
  });
  // No limit on how many are listed, so only a list with a next page cuts it.
  return listed(assets, wasCut(query, assets.length, Infinity, more));
}

/**
 * The finder of the story studio: `findStudioAssets`, and the title of one asset by its id, for a
 * picked asset that no list holds. Both are reads the server permits or refuses; a refused or
 * missing asset has no title here.
 */
export function studioAssetFinder(reads: StudioReads) {
  const find = (query: string, signal: AbortSignal) =>
    findStudioAssets(reads, query, signal);
  return Object.assign(find, {
    // The draft's title first, as the lists do; a reader of the publication only has that one.
    titleOf: (id: string, signal: AbortSignal): Promise<string | null> =>
      reads
        .getDocument(id, signal)
        .then(({ value }) => value.title)
        .catch(async () => {
          const published = await reads.getPublishedDocument(id, signal);
          return published.document.title;
        })
        .catch(() => null),
  });
}
