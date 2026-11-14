/**
 * DG-137 — stable story step ids. A document references a story step by its `id`
 * (`::story{step=st-2m1}`), so every step needs one before a reference can name it. Meant for
 * DG-137's save paths: the hosted editor and the MCP diagram write give id-less steps ids with
 * `addStoryStepIds` before saving, and the server checks that a referenced step exists with
 * `storyStepIdsOf`.
 *
 * The writer is a text edit through write-back's `setEntriesKeys`, never a YAML round trip:
 * - A block step gets one new line, `id: st-xxx`, directly after its `title` line (after its
 *   last key when it has no `title`), at the step's key indent and in the file's line ending.
 *   The step's first (`- `) line and every other line stay byte-identical, so the change
 *   is exactly the added `id:` lines.
 * - A flow step (`- { title: …, targets: […] }`) gets `, id: st-xxx` after its last key, inside
 *   its braces, on the same line.
 * - A step that already has an `id` key is never touched, whatever its value: a malformed or
 *   duplicate id is the author's and is reported by validation (`bad-id`, `duplicate-id`).
 * - A step written as an alias (`- *name`) or carrying an anchor (`- &name …`) is left without
 *   an id: an id there would be shared by every use of the node. So is a story or `steps:`
 *   written as an alias, and an entry that is not a mapping.
 * - A step whose id line cannot follow its anchor key exactly is left without an id: the key
 *   the line goes after (`title`, or the last key) has an alias value (`title: *name`), or a
 *   block scalar with keep chomping (`|+`, `>+`) in its value, whose trailing blank lines the
 *   new line would cut off.
 * - These are the only steps left out: `storyStepIdsOf(text).idless` counts exactly the steps
 *   this writer fills.
 * - Text that does not parse (including a stream of more than one YAML document), has no
 *   `story.steps` list, or has no step to fill comes back unchanged with `added: 0`; so does any
 *   edit whose re-read is not exactly the old document plus the new ids (the edit is all or
 *   nothing; the rules above keep this from happening).
 * - A UTF-8 byte order mark at the start stays.
 *
 * Pure: React-free, no Node APIs (the default random source is Web Crypto when present).
 */
import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  Scalar,
  visit,
  type Document,
  type Pair,
} from "yaml";
import { parseArchYaml } from "./parse";
import { indexPath } from "./source-map";
import { STORY_STEP_ID_RE } from "./types";
import { setEntriesKeys, type EntryKeysPatch } from "./write-back";

export interface AddStoryStepIdsOptions {
  /**
   * `length` lowercase base-36 characters (`[a-z0-9]`), the part after `st-`. Injectable for
   * deterministic tests. Default: Web Crypto when present, else `Math.random`.
   */
  randomId?: (length: number) => string;
  /**
   * An id to give this step instead of a new random one (the step as written, without an
   * `id`, and its index). Used only when it is a valid step id that no step of the story has
   * taken yet; otherwise, or for `undefined`, the step gets a random id as usual.
   */
  reuseId?: (
    step: Record<string, unknown>,
    index: number,
  ) => string | undefined;
  /**
   * Ids a new random id must never be, besides the story's own: the ids of the text this one
   * replaces (the saved head), so a step that lost its id never hands it to another step.
   * `reuseId` may still give one of them back.
   */
  reserved?: Iterable<string>;
}

export interface AddStoryStepIdsResult {
  /** The new text, or the input itself when nothing was added. */
  text: string;
  /** How many steps got an id. */
  added: number;
}

export interface StoryStepIds {
  /** Every step id written as a string, in step order (as written, valid or not). */
  ids: string[];
  /**
   * Steps without an `id` key that `addStoryStepIds` gives one: exactly the steps it fills (see
   * its module comment for the few it leaves out).
   */
  idless: number;
}

const STEPS = "story.steps";
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
/** The id length starts here and grows by one per collision, up to `MAX_LENGTH`. */
const MIN_LENGTH = 3;
const MAX_LENGTH = 8;
/** Tries at `MAX_LENGTH` before giving up (only a broken `randomId` gets that far). */
const LAST_TRIES = 16;

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function defaultRandomId(length: number): string {
  const crypto = (
    globalThis as {
      crypto?: { getRandomValues?: (array: Uint32Array) => Uint32Array };
    }
  ).crypto;
  const values = new Uint32Array(length);
  if (crypto?.getRandomValues) crypto.getRandomValues(values);
  else
    for (let i = 0; i < length; i += 1)
      values[i] = Math.floor(Math.random() * 2 ** 32);
  return Array.from(values, (value) => ALPHABET[value % 36]).join("");
}

/** A step id that is not in `taken`: `st-` and 3 characters, one more per collision. */
function newStepId(
  taken: ReadonlySet<string>,
  randomId: (length: number) => string,
): string {
  for (let length = MIN_LENGTH; length <= MAX_LENGTH; length += 1) {
    const tries = length === MAX_LENGTH ? LAST_TRIES : 1;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      const id = `st-${randomId(length)}`;
      if (STORY_STEP_ID_RE.test(id) && !taken.has(id)) return id;
    }
  }
  throw new Error("Could not generate a unique story step id.");
}

/** The written steps and the indexes of those the writer fills; `undefined` without a story. */
function readStory(text: string):
  | {
      raw: Rec;
      steps: unknown[];
      fillable: number[];
    }
  | undefined {
  const { doc, raw } = parseArchYaml(text);
  if (!isRecord(raw) || !isRecord(raw.story)) return undefined;
  const steps = raw.story.steps;
  if (!Array.isArray(steps)) return undefined;
  return { raw, steps, fillable: fillableSteps(doc, text, steps) };
}

/** A block scalar header with keep chomping: `|+`, `>+`, `|2+`, `|+2`. */
const KEEP_HEADER = /^[|>](?:[1-9]?\+|\+[1-9])/;

/** The pair the id goes after, as `setEntriesKeys` picks it: `title`, else the last key. */
function anchorPair(step: { flow?: boolean; items: Pair[] }): Pair | undefined {
  const keyOf = (pair: Pair) =>
    isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
  // A flow step takes the id after its last key, inside the braces.
  if (step.flow) return step.items.at(-1);
  const title = step.items.find((pair) => keyOf(pair) === "title");
  return (
    title ?? step.items.filter((pair) => keyOf(pair) !== "children").at(-1)
  );
}

/**
 * Whether a new line can follow `value` exactly: not an alias (its source range is the anchor's,
 * elsewhere in the text), and no keep-chomping block scalar inside it (its trailing blank lines
 * are part of the value, and the new line would go before them).
 */
function endsExactly(value: unknown, text: string): boolean {
  if (value === null || value === undefined) return true;
  if (isAlias(value)) return false;
  let exact = true;
  const check = (node: Scalar) => {
    const block =
      node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED;
    if (block && node.range && KEEP_HEADER.test(text.slice(node.range[0])))
      exact = false;
  };
  if (isScalar(value)) check(value);
  else
    visit(value as Parameters<typeof visit>[0], {
      Scalar: (_key, node) => {
        check(node);
        return exact ? undefined : visit.BREAK;
      },
    });
  return exact;
}

/**
 * The indexes of the steps the writer fills: a mapping written in place (not an alias, no
 * anchor), under a `story:` and `steps:` that are not aliases either, with no `id` key, whose
 * id line can follow its anchor key exactly.
 */
function fillableSteps(
  doc: Document.Parsed,
  text: string,
  raw: unknown[],
): number[] {
  const out: number[] = [];
  const root = doc.contents;
  if (!isMap(root)) return out;
  const story = root.get("story", true);
  if (!isMap(story)) return out;
  const steps = story.get("steps", true);
  if (!isSeq(steps)) return out;
  steps.items.forEach((item, index) => {
    const written = raw[index];
    if (!isMap(item) || item.anchor !== undefined) return;
    if (!isRecord(written) || Object.hasOwn(written, "id")) return;
    const anchor = anchorPair(item);
    if (anchor && !endsExactly(anchor.value, text)) return;
    out.push(index);
  });
  return out;
}

/** Structural equality of parsed YAML values; mapping key order does not count. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a))
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameValue(item, b[i]))
    );
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  );
}

/** Ids and id-less step count of the diagram's story; empty for text without one. */
export function storyStepIdsOf(yamlText: string): StoryStepIds {
  const read = readStory(yamlText);
  const ids: string[] = [];
  for (const step of read?.steps ?? [])
    if (isRecord(step) && typeof step.id === "string") ids.push(step.id);
  return { ids, idless: read?.fillable.length ?? 0 };
}

/**
 * Give every story step without an `id` key a new one (`st-` and 3 to 8 lowercase base-36
 * characters, unique among the story's step ids and never one of `reserved`). Every other byte
 * stays as written; see the module comment for where the key goes and which steps are left
 * alone.
 */
export function addStoryStepIds(
  yamlText: string,
  {
    randomId = defaultRandomId,
    reuseId,
    reserved = [],
  }: AddStoryStepIdsOptions = {},
): AddStoryStepIdsResult {
  const unchanged = { text: yamlText, added: 0 };
  const read = readStory(yamlText);
  if (!read) return unchanged;
  const taken = new Set<string>();
  for (const step of read.steps)
    if (isRecord(step) && typeof step.id === "string") taken.add(step.id);
  // A random id avoids the reserved ids too; a reused one only the story's.
  const avoided = new Set([...taken, ...reserved]);

  const patches: EntryKeysPatch[] = [];
  const expected = structuredClone(read.raw) as { story: { steps: Rec[] } };
  read.fillable.forEach((index) => {
    const step = read.steps[index];
    const wanted = isRecord(step) ? reuseId?.(step, index) : undefined;
    const id =
      wanted !== undefined &&
      STORY_STEP_ID_RE.test(wanted) &&
      !taken.has(wanted)
        ? wanted
        : newStepId(avoided, randomId);
    taken.add(id);
    avoided.add(id);
    const path = indexPath(STEPS, index);
    patches.push({ path, patch: { id }, options: { after: "title" } });
    (expected.story.steps[index] as Rec).id = id;
  });
  if (patches.length === 0) return unchanged;

  const text = setEntriesKeys(yamlText, patches);
  if (text === null) return unchanged;
  // All or nothing: the new text must read as the old document plus exactly the new ids.
  const { raw } = parseArchYaml(text);
  if (raw === undefined || !sameValue(raw, expected)) return unchanged;
  return { text, added: patches.length };
}
