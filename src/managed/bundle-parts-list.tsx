/**
 * DG-146 step 6: the parts list of a research bundle, grouped like folders (owner decision of
 * 2026-10-16): the topic first, then `notes`, `outputs`, `sources` and deeper path segments as
 * folders, each part opening to its chapters. It composes the published `Tree` as the Create
 * dialog's folder picker does (`home/folder-picker.tsx`), so its keyboard is the Tree's: arrows
 * move, Right and Left open and close, Home and End jump, Enter or Space picks.
 *
 * It does not depend on the document page: it takes entries (`bundleEntries`, or the compare
 * view's own), what is selected and an `onPick` callback, and an optional mark per part shown
 * with the published `Badge` (DG-146 step 7 marks parts as added, removed or changed). The compare
 * view opens on the whole text, so `selected` may be null: no row is selected and only the
 * folders start open. It also sits in a dialog or tab that a pick must not scroll, so `reveal`
 * false leaves the shown row where it is.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Tree, cn, type TreeNode } from "@elabs-ai/components-ui";
import { FileText, Folder } from "lucide-react";
import {
  bundleTree,
  type BundleChapter,
  type BundleEntry,
  type BundlePartMark,
  type BundlePick,
  type BundleTreeNode,
} from "./bundle-parts";

/** The list's strings, in one place (`conventions/i18n-strings`). */
export const BUNDLE_PARTS_LABELS = {
  list: "Parts",
  topic: "Topic",
  /** A chapter whose heading has no text. */
  untitled: "Untitled section",
  marks: {
    added: "Added",
    removed: "Removed",
    changed: "Changed",
  } satisfies Record<BundlePartMark, string>,
} as const;

const MARK_VARIANTS = {
  added: "success",
  removed: "destructive",
  changed: "warning",
} as const satisfies Record<BundlePartMark, string>;

/** What the list draws of an entry. */
export type BundleListEntry = Pick<BundleEntry, "path" | "title" | "chapters">;

/** What is selected: an entry (null path: the topic) and, optionally, one of its chapters. */
export interface BundleSelection {
  part: string | null;
  /** The chosen chapter's `offset`. */
  chapter?: number | null;
}

const TOPIC_ID = "topic";
const entryId = (path: string | null) =>
  path === null ? TOPIC_ID : `part:${path}`;
const folderId = (path: string) => `folder:${path}`;
// A chapter row is keyed by its part and its place in the part's heading tree, never by its
// offset: typing above it keeps its row (its focus, whether it is open, its selection).
const chapterId = (path: string | null, key: string) =>
  `chapter:${path ?? ""}:${key}`;
const offsetKey = (path: string | null, offset: number) =>
  `${path ?? ""}\n${offset}`;

interface Built {
  nodes: TreeNode[];
  /** Each row's pick (folders have none). */
  picks: Map<string, BundlePick>;
  /** Each chapter row by its part and current offset (`offsetKey`). */
  offsets: Map<string, string>;
  /** Each row's ancestors, outermost first. */
  ancestors: Map<string, string[]>;
  folders: string[];
  /** Each entry's chapters that hold chapters (its heading tree opens with it). */
  openers: Map<string, string[]>;
}

function Label({
  text,
  mark,
}: {
  text: string;
  mark: BundlePartMark | undefined;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate">{text}</span>
      {mark ? (
        <Badge variant={MARK_VARIANTS[mark]} data-mark={mark}>
          {BUNDLE_PARTS_LABELS.marks[mark]}
        </Badge>
      ) : null}
    </span>
  );
}

function build(
  entries: readonly BundleListEntry[],
  marks: ReadonlyMap<string | null, BundlePartMark> | undefined,
): Built {
  const picks = new Map<string, BundlePick>();
  const offsets = new Map<string, string>();
  const ancestors = new Map<string, string[]>();
  const folders: string[] = [];
  const openers = new Map<string, string[]>();
  const chapters = (
    path: string | null,
    list: readonly BundleChapter[],
    above: string[],
  ): TreeNode[] =>
    list.map((chapter) => {
      const id = chapterId(path, chapter.key);
      offsets.set(offsetKey(path, chapter.offset), id);
      if (chapter.children.length) {
        const entry = entryId(path);
        openers.set(entry, [...(openers.get(entry) ?? []), id]);
      }
      picks.set(id, {
        part: path,
        chapter: {
          offset: chapter.offset,
          line: chapter.line,
          id: chapter.id,
          key: chapter.key,
        },
      });
      ancestors.set(id, above);
      return {
        id,
        label: chapter.text || BUNDLE_PARTS_LABELS.untitled,
        ...(chapter.children.length
          ? { children: chapters(path, chapter.children, [...above, id]) }
          : {}),
      };
    });
  const convert = (
    node: BundleTreeNode<BundleListEntry>,
    above: string[],
  ): TreeNode => {
    if (node.kind === "folder") {
      const id = folderId(node.path);
      folders.push(id);
      ancestors.set(id, above);
      return {
        id,
        label: node.name,
        icon: <Folder aria-hidden="true" className="size-4" />,
        children: node.children.map((child) => convert(child, [...above, id])),
      };
    }
    const id = entryId(node.path);
    picks.set(id, { part: node.path });
    ancestors.set(id, above);
    const inside = [...above, id];
    const children = [
      ...chapters(node.path, node.entry.chapters, inside),
      ...node.children.map((child) => convert(child, inside)),
    ];
    return {
      id,
      label: (
        <Label
          text={node.entry.title ?? BUNDLE_PARTS_LABELS.topic}
          mark={marks?.get(node.path)}
        />
      ),
      icon: <FileText aria-hidden="true" className="size-4" />,
      ...(children.length ? { children } : {}),
    };
  };
  const nodes = bundleTree(entries).map((node) => convert(node, []));
  return { nodes, picks, offsets, ancestors, folders, openers };
}

/** The rows opened with `id`: its ancestors and the shown entry with its whole heading tree. */
function openedWith(built: Built, id: string | null, part: string | null) {
  if (id === null) return [];
  return [
    ...(built.ancestors.get(id) ?? []),
    entryId(part),
    ...(built.openers.get(entryId(part)) ?? []),
  ];
}

/**
 * The parts list. `entries` in reading order (the topic first); `selected` the shown entry and
 * chapter, or null when no entry is shown on its own (the compare view's whole text); `onPick`
 * gets each pick of an entry or chapter (a folder only opens and closes); `marks` an optional
 * mark per part path (null: the topic). `label` names the tree. `reveal` (default true) scrolls
 * the shown row into view whenever it changes. As in the folder picker, a click on a row picks
 * it and only its chevron (or Right and Left) opens and closes it; a folder, which has no pick,
 * opens and closes on a click too.
 */
export function BundlePartsList({
  entries,
  selected,
  onPick,
  marks,
  label = BUNDLE_PARTS_LABELS.list,
  reveal = true,
  className,
}: {
  entries: readonly BundleListEntry[];
  selected: BundleSelection | null;
  onPick: (pick: BundlePick) => void;
  marks?: ReadonlyMap<string | null, BundlePartMark>;
  label?: string;
  reveal?: boolean;
  className?: string;
}) {
  const built = useMemo(() => build(entries, marks), [entries, marks]);
  const part = selected?.part ?? null;
  const chapter = selected?.chapter;
  const shownId =
    selected === null
      ? null
      : ((chapter !== undefined && chapter !== null
          ? built.offsets.get(offsetKey(part, chapter))
          : undefined) ?? entryId(part));
  // Folders start open, as do the selected row's ancestors and the shown entry with its whole
  // heading tree; they open again only when the shown row changes.
  const [expanded, setExpanded] = useState<string[]>(() => [
    ...built.folders,
    ...openedWith(built, shownId, part),
  ]);
  const lastShown = useRef(shownId);
  useEffect(() => {
    const reopen = lastShown.current !== shownId;
    lastShown.current = shownId;
    setExpanded((ids) => {
      // Rows that no longer exist are forgotten.
      const kept = ids.filter((id) => built.ancestors.has(id));
      const add = reopen
        ? openedWith(built, shownId, part).filter((id) => !kept.includes(id))
        : [];
      return add.length || kept.length !== ids.length ? [...kept, ...add] : ids;
    });
  }, [built, shownId, part]);
  return (
    <Tree
      aria-label={label}
      data-slot="bundle-parts-list"
      nodes={built.nodes}
      selectionMode="single"
      selectedIds={shownId === null ? [] : [shownId]}
      expandedIds={expanded}
      onExpandedChange={setExpanded}
      expandOn="chevron"
      scrollToId={reveal ? (shownId ?? undefined) : undefined}
      onSelectionChange={(ids) => {
        const id = ids[0];
        if (id === undefined) return;
        const pick = built.picks.get(id);
        if (pick) onPick(pick);
        else if (built.folders.includes(id))
          setExpanded((open) =>
            open.includes(id)
              ? open.filter((other) => other !== id)
              : [...open, id],
          );
      }}
      className={cn("min-w-0", className)}
    />
  );
}
