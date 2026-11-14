/**
 * DG-139 step 2: fragment completion. Inside `step=`, `node=` and `section=` of a directive whose
 * `ref` is a `ws/` document, the target is read through the authorized reads the app already uses
 * (the author read first, the published read when that is refused: `readDocumentOrPublished`) and
 * its story step ids, element ids or heading ids are offered. Read results are cached per target
 * and revision for the editor's life. A target that cannot be read offers nothing, and no error
 * text, so the completion reveals nothing about whether it exists. No Monaco, no React.
 */
import { parse } from "yaml";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import type { ManagedClient } from "../client";
import type { DocumentKind } from "../guards";
import { readDocumentOrPublished } from "../published-read";
import type { FragmentAttr } from "./context";

export interface FragmentItem {
  /** The id written into the attribute. */
  value: string;
  /** The step's title, the element's title or the heading's text. */
  title?: string;
}

const MAX_YAML_CHARS = 1_000_000;
const MAX_ITEMS = 200;
const STEP_ID = /^st-[a-z0-9]{3,8}$/;
const AUTHORED_ID = /^[A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function readYaml(text: string): unknown {
  if (text.length > MAX_YAML_CHARS) return null;
  try {
    return parse(text, { maxAliasCount: 0, logLevel: "silent" });
  } catch {
    return null;
  }
}

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;

/** The story steps that carry an id, with their titles. */
export function stepsOf(text: string): FragmentItem[] {
  const root = readYaml(text);
  const steps =
    isRecord(root) && isRecord(root.story) ? root.story.steps : null;
  if (!Array.isArray(steps)) return [];
  const items: FragmentItem[] = [];
  for (const step of steps) {
    if (
      !isRecord(step) ||
      typeof step.id !== "string" ||
      !STEP_ID.test(step.id)
    )
      continue;
    items.push({ value: step.id, title: textOf(step.title) });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

/**
 * The element ids of a diagram, as the server reads them (`elementIdsOf`): the first `id` of
 * any mapping outside `story`. Titles come from the element's `title`, `name` or `label`.
 */
export function elementsOf(text: string): FragmentItem[] {
  const root = readYaml(text);
  if (!isRecord(root)) return [];
  const found = new Map<string, FragmentItem>();
  const stack: unknown[] = Object.entries(root)
    .filter(([key]) => key !== "story")
    .map(([, child]) => child)
    .reverse();
  while (stack.length && found.size < MAX_ITEMS) {
    const item = stack.pop();
    if (Array.isArray(item)) {
      for (let i = item.length - 1; i >= 0; i--) stack.push(item[i]);
      continue;
    }
    if (!isRecord(item)) continue;
    if (
      typeof item.id === "string" &&
      AUTHORED_ID.test(item.id) &&
      !found.has(item.id)
    )
      found.set(item.id, {
        value: item.id,
        title: textOf(item.title) ?? textOf(item.name) ?? textOf(item.label),
      });
    const children = Object.values(item);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return [...found.values()];
}

/** The headings of a document that carry an id (a heading without one gets its id on save). */
export function headingsOf(text: string): FragmentItem[] {
  const { headings } = parseDocumentBody(text, documentBodyStart(text));
  const items: FragmentItem[] = [];
  for (const heading of headings) {
    if (heading.id === null) continue;
    items.push({ value: heading.id, title: textOf(heading.text) });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

/** The fragment attribute a target of `kind` can answer, or null. */
function readerFor(
  attr: FragmentAttr,
  kind: DocumentKind,
): ((text: string) => FragmentItem[]) | null {
  const isDiagram = kind === "diagram" || kind === "component";
  if (attr === "step") return isDiagram ? stepsOf : null;
  if (attr === "node") return isDiagram ? elementsOf : null;
  return kind === "doc" ? headingsOf : null;
}

type FragmentClient = Pick<
  ManagedClient,
  "getDocument" | "getPublishedDocument" | "getRevision"
>;

export interface FragmentSource {
  items(
    documentId: string,
    attr: FragmentAttr,
    signal?: AbortSignal,
  ): Promise<FragmentItem[]>;
}

const CACHE_LIMIT = 64;

/**
 * A fragment source over `client`. The target's document is read each time (one small read tells
 * its head revision); its text is read and parsed once per document and revision.
 */
export function createFragmentSource(client: FragmentClient): FragmentSource {
  const cache = new Map<
    string,
    {
      kind: DocumentKind;
      text: string;
      parsed: Map<FragmentAttr, FragmentItem[]>;
    }
  >();
  return {
    async items(documentId, attr, signal) {
      try {
        const read = await readDocumentOrPublished(client, documentId, signal);
        let kind: DocumentKind;
        let revisionId: string;
        let load: () => Promise<string>;
        if (read.source === "head") {
          kind = read.document.kind;
          revisionId = read.document.headRevisionId;
          load = async () =>
            (await client.getRevision(documentId, revisionId, signal)).yaml;
        } else {
          kind = read.published.document.kind;
          revisionId = read.published.snapshot.root.revisionId;
          load = async () => read.published.snapshot.root.yaml;
        }
        const reader = readerFor(attr, kind);
        if (!reader) return [];
        const key = `${documentId}:${revisionId}`;
        let entry = cache.get(key);
        if (!entry) {
          entry = { kind, text: await load(), parsed: new Map() };
          cache.set(key, entry);
          while (cache.size > CACHE_LIMIT)
            cache.delete(cache.keys().next().value!);
        }
        let items = entry.parsed.get(attr);
        if (!items) {
          items = reader(entry.text);
          entry.parsed.set(attr, items);
        }
        return items;
      } catch {
        return [];
      }
    },
  };
}
