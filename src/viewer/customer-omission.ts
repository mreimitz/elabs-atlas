/**
 * DG-138 (item step 6, Assumption D22): customer omission. `customerText(text)` turns an
 * architecture diagram's YAML text into the text a customer may see: every zone and node marked
 * `audience: internal` is left out together with everything that names it. `customerSource`
 * applies the same function to a figure source (the diagram's text and every component file its
 * render snapshot supplies) before composition, so an internal element inside an expanded
 * diagram reference is left out too. Pure: no React, no store; DG-141 applies it to its exports.
 *
 * What is left out:
 * - every zone and node with `audience: internal`, with everything inside it (nested `children`
 *   and flat entries whose `parent` is a removed element); a reference node marked internal is
 *   removed with its expansion;
 * - every zone left empty by that (it had children and none is left), repeated upwards;
 * - inside a kept diagram reference, every inner id its component file lost (`tenant.qca`), and
 *   anything below a removed id (`tenant.qca.x`).
 *
 * The id-bearing fields (src/spec/dialect/definitions.ts) and what happens to each:
 * - `zones[]`, `nodes[]`, `children[]` entries (`id`, `parent`): the entry is removed.
 * - `flows[]` in every form (`a -> b` string, `{"a -> b": …}` shorthand, `{from, to}` object):
 *   the flow is removed when either end is removed. Chain cut: flows are pairs, so a path
 *   `a -> x -> c` through a removed `x` loses both `a -> x` and `x -> c`; no flow bridging
 *   `a -> c` is invented, and the kept ends stay in the figure.
 * - `notes[].at`: the note is removed.
 * - `supports[]` on a kept zone or node: the removed id is dropped; an emptied list is removed.
 * - `story.steps[].targets[]` (ids, qualified ids, flow expressions): a target naming a removed
 *   element, or a flow expression with a removed end, is dropped; a step left with no target is
 *   removed; when every step goes, `steps: []` stays so no implicit story appears instead.
 * - `story.steps[].callouts[].at`: the callout is removed; an emptied list is removed.
 * - `acts[][]` (top-level zone ids): the id is dropped, then an emptied act; when every act
 *   goes, `acts: []` (acts off).
 * - `visual.hide[]`, `visual.controlPlane[]`, `visual.lanes[].of[]`, `visual.boxes[].sub[]`: the
 *   id is dropped; an emptied list is removed.
 * - `visual.boxes[]`: removed when its `boundary` is removed or no member and no boundary is
 *   left; otherwise removed `members` are dropped.
 * - `visual.flows[]` (`from`/`to` name boxes): removed when an end names a removed box or
 *   element, a box that lost a member, or a zone that lost something (the annotated technical
 *   connection may be gone).
 * Not id-bearing, so untouched: zone `peers` (an enum), zone `stages` and node `stage` (column
 * names or numbers), `styles` and `class` (class names), `ref` (a file, removed with its node),
 * and `component.extensionPoints` (open entries the compiler does not read).
 *
 * Text, not a re-serialised document: only the removed entries' lines change; every other
 * byte and comment stays. Comments attached to a removed entry go with it: the comment lines
 * right above it at its marker's indentation or less, its own lines, and the comment lines
 * below it indented deeper than its marker. Flow style (`[…]`, `{…}`) gives a comment no owner,
 * so a flow collection that loses an entry loses every comment between its entries and the one
 * after its closing bracket. Any remaining comment that names a removed id, title or
 * description is removed too. Prose in kept fields (a label, a step's text) is kept as written.
 * A diagram with nothing to leave out is returned as the same string; the text is always parsed
 * and every `audience` it writes is read as the compiler reads it (keys by value, so
 * `"\x61udience"` is `audience`; aliases resolved). Rather than return text that might still
 * show an internal element, this throws `CustomerOmissionError` for: invalid YAML; text
 * declaring zones or nodes that does not normalize; an `audience` anywhere that is neither
 * `internal` nor `customer`; an `audience: internal` anywhere but on an element this removes (an
 * entry the compiler skipped, a map that is no zone or node); a diagram with errors that has
 * something to leave out; YAML aliases with something to leave out; and a shape this cannot cut
 * exactly.
 */
import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  Parser,
  visit,
  type Document,
  type Pair,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";
import { normalizeArch, parseArchYaml } from "../spec/dialect";
import { ARROW_RE, refFileOf } from "../spec/dialect/ids";
import type { ComponentFile, ComponentFiles } from "../spec/compose/resolver";

export class CustomerOmissionError extends Error {
  constructor(message: string) {
    super(`Customer output cannot be prepared: ${message}`);
    this.name = "CustomerOmissionError";
  }
}

export interface CustomerOmission {
  /** The customer text; the same string when nothing is left out. */
  text: string;
  /** Every id left out, as this diagram addresses it (qualified through its references). */
  removed: ReadonlySet<string>;
  /**
   * The written story steps the text keeps: `"all"` when nothing was left out, the 0-based
   * indices of the kept `story.steps` entries in order, or `"unknown"` when something was left
   * out and the diagram has no written step list (a derived story may then differ).
   */
  steps: StepsKept;
}

/** Which written story steps a customer text keeps (`CustomerOmission.steps`). */
export type StepsKept = "all" | "unknown" | readonly number[];

/** The ids a referenced file left out, by workspace file path (`refFileOf`), if known. */
export type OmittedIn = (file: string) => ReadonlySet<string> | undefined;

const NONE: ReadonlySet<string> = new Set();
const AUDIENCES: ReadonlySet<unknown> = new Set(["internal", "customer"]);

/** The customer text of one diagram file (references are not followed). */
export function customerText(text: string): string {
  return omitInternal(text).text;
}

/**
 * A figure source for a customer: the diagram text and every component file, each with its
 * internal elements left out. Returns the same object when nothing is left out.
 */
export function customerSource<
  S extends { yaml: string; files: ComponentFiles },
>(source: S): S {
  return customerSourceSteps(source).source;
}

/**
 * `customerSource`, with the story steps the diagram's own text keeps, so a step number can be
 * read against the written story.
 */
export function customerSourceSteps<
  S extends { yaml: string; files: ComponentFiles },
>(source: S): { source: S; steps: StepsKept } {
  const textOf = (file: string) => {
    const entry = source.files.get(file);
    return entry && "text" in entry ? entry.text : undefined;
  };
  const done = new Map<string, CustomerOmission>();
  const busy = new Set<string>();
  const omittedIn: OmittedIn = (file) => {
    const known = done.get(file);
    if (known) return known.removed;
    const text = textOf(file);
    // Missing, unreadable or a cycle: composition reports it; nothing of it is drawn.
    if (text === undefined || busy.has(file)) return undefined;
    busy.add(file);
    const result = omitInternal(text, omittedIn);
    busy.delete(file);
    done.set(file, result);
    return result.removed;
  };
  for (const file of source.files.keys()) omittedIn(file);
  const root = omitInternal(source.yaml, omittedIn);
  let files: Map<string, ComponentFile> | undefined;
  for (const [file, entry] of source.files) {
    const text = done.get(file)?.text;
    if (
      !entry ||
      !("text" in entry) ||
      text === undefined ||
      text === entry.text
    )
      continue;
    files ??= new Map(source.files);
    files.set(file, { ...entry, text });
  }
  if (root.text === source.yaml && !files) return { source, steps: "all" };
  return {
    source: { ...source, yaml: root.text, files: files ?? source.files },
    steps: root.steps,
  };
}

/**
 * The customer text of one diagram file and the ids it left out. `omittedIn` supplies what a
 * referenced file left out, so flows, targets and callouts into it are cut too.
 */
export function omitInternal(
  text: string,
  omittedIn?: OmittedIn,
): CustomerOmission {
  const unchanged: CustomerOmission = { text, removed: NONE, steps: "all" };
  // Always parsed: the compiler reads keys by value, so a raw-text shortcut could miss an
  // escaped or quoted `audience` key and hand an internal element out.
  const parsed = parseArchYaml(text);
  const marked = internalMarks(parsed.doc);
  const { ast, issues } = normalizeArch(parsed.raw, parsed.sourceMap);
  const broken =
    parsed.doc.errors.length > 0 ||
    [...parsed.issues, ...issues].some((entry) => entry.severity === "error");
  if (!ast) {
    // Fail closed: text that declares zones or nodes but does not normalize may hold an internal
    // element this cannot see.
    const raw = parsed.raw as Record<string, unknown> | null | undefined;
    if (
      parsed.doc.errors.length > 0 ||
      (raw && typeof raw === "object" && ("nodes" in raw || "zones" in raw)) ||
      marked.size
    )
      throw new CustomerOmissionError("the diagram has errors.");
    return unchanged;
  }
  // Only an architecture zone or node accepts `audience`; other kinds stay as written, unless
  // they mark something internal this could not leave out.
  if (ast.kind !== undefined && ast.kind !== "architecture") {
    if (marked.size) unhonoured();
    return unchanged;
  }

  // 1. What leaves: internal elements with everything inside them, then emptied zones.
  const elements = [
    ...ast.zones.map((zone) => ({ ...zone, zone: true as const })),
    ...ast.nodes.map((node) => ({ ...node, zone: false as const })),
  ];
  const children = new Map<string, string[]>();
  for (const element of elements)
    if (element.parent !== undefined)
      children.set(element.parent, [
        ...(children.get(element.parent) ?? []),
        element.id,
      ]);
  const removed = new Set<string>();
  const drop = (id: string) => {
    if (removed.has(id)) return;
    removed.add(id);
    for (const child of children.get(id) ?? []) drop(child);
  };
  for (const element of elements)
    if (element.audience === "internal") drop(element.id);
  for (let changed = true; changed;) {
    changed = false;
    for (const element of elements) {
      const inside = children.get(element.id);
      if (!element.zone || removed.has(element.id) || !inside?.length) continue;
      if (inside.every((id) => removed.has(id))) {
        drop(element.id);
        changed = true;
      }
    }
  }
  // Every `audience: internal` the text writes must sit on an element leaving now: one the
  // compiler skipped (a broken entry) or a map that is no element would otherwise stay.
  const leaving = new Set<unknown>();
  for (const element of elements)
    if (removed.has(element.id))
      leaving.add(
        resolved(parsed.doc, parsed.doc.getIn(pathKeys(element.path), true)),
      );
  for (const map of marked) if (!leaving.has(map)) unhonoured();
  const inner = new Set<string>();
  for (const node of ast.nodes) {
    const file = node.ref !== undefined ? refFileOf(node.ref) : undefined;
    if (!file || removed.has(node.id)) continue;
    for (const id of omittedIn?.(file) ?? NONE) inner.add(`${node.id}.${id}`);
  }
  if (!removed.size && !inner.size) return unchanged;
  if (broken) throw new CustomerOmissionError("the diagram has errors.");
  // An alias may repeat what leaves where no cut reaches it, a reference's inner id included.
  if (hasAlias(parsed.doc))
    throw new CustomerOmissionError("the diagram uses YAML aliases.");

  const gone = (id: string): boolean => {
    for (let end = id.length; end > 0; end = id.lastIndexOf(".", end - 1)) {
      const head = id.slice(0, end);
      if (removed.has(head) || inner.has(head)) return true;
    }
    return false;
  };
  const flowGone = (target: string): boolean => {
    const arrow = ARROW_RE.exec(target);
    return arrow ? gone(arrow[1]!) || gone(arrow[3]!) : gone(target);
  };
  // Zones that lost something (for derived visual boxes).
  const touched = new Set<string>();
  for (const element of elements)
    if (removed.has(element.id))
      for (
        let parent = element.parent;
        parent !== undefined;
        parent = elements.find((entry) => entry.id === parent)?.parent
      )
        touched.add(parent);

  // 2. Where it is written: deletions in the text.
  const edits = new TextEdits(text, parsed.doc);
  const byContainer = new Map<YAMLSeq, Set<number>>();
  for (const element of elements) {
    if (!removed.has(element.id)) {
      const entry = parsed.doc.getIn(pathKeys(element.path), true);
      if (isMap(entry)) edits.filterList(entry, "supports", (id) => !gone(id));
      continue;
    }
    const keys = pathKeys(element.path);
    const container = parsed.doc.getIn(keys.slice(0, -1), true);
    const index = keys.at(-1);
    if (!isSeq(container) || typeof index !== "number")
      throw new CustomerOmissionError(`no list entry at ${element.path}.`);
    byContainer.set(
      container,
      (byContainer.get(container) ?? new Set()).add(index),
    );
  }
  for (const [container, indices] of byContainer)
    edits.dropItems(container, indices, "empty");
  // A flow or note the AST does not hold (none, for a diagram without errors) is read as
  // written, so nothing naming a removed id can stay by being skipped.
  edits.filterRootNodes("flows", (item, index) => {
    const flow = ast.flows.find((entry) => entry.path === `flows[${index}]`);
    const ends = flow ? [flow.from, flow.to] : writtenEnds(item);
    return !ends.some(gone);
  });
  edits.filterRootNodes("notes", (item, index) => {
    const note = ast.notes.find((entry) => entry.path === `notes[${index}]`);
    const at = note ? note.at : isMap(item) ? item.get("at") : undefined;
    return !(typeof at === "string" && gone(at));
  });

  const story = parsed.doc.getIn(["story"], true);
  const steps = isMap(story) ? story.get("steps", true) : undefined;
  let keptSteps: StepsKept = "unknown";
  if (isSeq(steps)) {
    const dropSteps = new Set<number>();
    steps.items.forEach((step, index) => {
      if (!isMap(step)) return;
      const targets = step.get("targets", true);
      if (isSeq(targets)) {
        const kept = targets.items.filter(
          (target) => !flowGone(scalarText(target)),
        );
        if (!kept.length) {
          dropSteps.add(index);
          return;
        }
        edits.filterList(step, "targets", (target) => !flowGone(target));
      }
      const callouts = step.get("callouts", true);
      if (isSeq(callouts)) {
        const dropCallouts = new Set<number>();
        callouts.items.forEach((callout, item) => {
          const at = isMap(callout) ? callout.get("at") : undefined;
          if (typeof at === "string" && gone(at)) dropCallouts.add(item);
        });
        edits.dropItems(callouts, dropCallouts, pairOf(step, "callouts"));
      }
    });
    edits.dropItems(steps, dropSteps, "empty");
    keptSteps = steps.items.flatMap((_, index) =>
      dropSteps.has(index) ? [] : [index],
    );
  }

  const acts = parsed.doc.getIn(["acts"], true);
  if (isSeq(acts)) {
    const dropActs = new Set<number>();
    acts.items.forEach((act, index) => {
      if (!isSeq(act)) return;
      const left = act.items.filter((id) => !gone(scalarText(id)));
      if (!left.length) dropActs.add(index);
      else
        edits.dropItems(
          act,
          indicesOf(act, (id) => gone(id)),
          "empty",
        );
    });
    edits.dropItems(acts, dropActs, "empty");
  }

  const visual = parsed.doc.getIn(["visual"], true);
  if (isMap(visual)) {
    edits.filterList(visual, "hide", (id) => !gone(id));
    edits.filterList(visual, "controlPlane", (id) => !gone(id));
    const lanes = visual.get("lanes", true);
    if (isSeq(lanes))
      for (const lane of lanes.items)
        if (isMap(lane)) edits.filterList(lane, "of", (id) => !gone(id));
    const boxes = visual.get("boxes", true);
    const boxIds = new Set<string>();
    const lostBoxes = new Set<string>();
    if (isSeq(boxes)) {
      const dropBoxes = new Set<number>();
      boxes.items.forEach((box, index) => {
        if (!isMap(box)) return;
        const id = box.get("id");
        if (typeof id === "string") boxIds.add(id);
        const boundary = box.get("boundary");
        const members = box.get("members", true);
        const all = isSeq(members) ? members.items.map(scalarText) : [];
        const left = all.filter((member) => !gone(member));
        const boundaryGone = typeof boundary === "string" && gone(boundary);
        if (
          left.length < all.length ||
          boundaryGone ||
          touched.has(boundary as string)
        )
          if (typeof id === "string") lostBoxes.add(id);
        if (boundaryGone || (!left.length && typeof boundary !== "string")) {
          dropBoxes.add(index);
          return;
        }
        if (isSeq(members))
          edits.dropItems(
            members,
            indicesOf(members, (member) => gone(member)),
            "empty",
          );
        edits.filterList(box, "sub", (member) => !gone(member));
      });
      edits.dropItems(boxes, dropBoxes, pairOf(visual, "boxes"));
    }
    const flows = visual.get("flows", true);
    if (isSeq(flows)) {
      const endGone = (end: unknown) => {
        if (typeof end !== "string") return false;
        const id = end.replace(/^box:/, "");
        if (boxIds.has(id)) return lostBoxes.has(id);
        return gone(id) || touched.has(id);
      };
      const dropFlows = new Set<number>();
      flows.items.forEach((flow, index) => {
        if (
          isMap(flow) &&
          (endGone(flow.get("from")) || endGone(flow.get("to")))
        )
          dropFlows.add(index);
      });
      edits.dropItems(flows, dropFlows, pairOf(visual, "flows"));
    }
  }

  const cut = edits.apply();

  // 3. Comments still naming what left.
  const terms = new Set<string>([...removed, ...inner]);
  for (const element of elements)
    if (removed.has(element.id))
      for (const words of [element.title, element.description])
        if (words && words.trim().length > 2) terms.add(words.trim());
  return {
    text: scrubComments(cut, [...terms]),
    removed: new Set([...removed, ...inner]),
    steps: keptSteps,
  };
}

/** A deletion or replacement in the original text. */
interface Edit {
  from: number;
  to: number;
  insert: string;
}

type EmptyList = "empty" | { map: YAMLMap; pair: Pair };

class TextEdits {
  private readonly edits: Edit[] = [];
  constructor(
    private readonly text: string,
    private readonly doc: Document,
  ) {}

  /** Root list `key`: drop the entries `keep` rejects. */
  filterRootNodes(
    key: string,
    keep: (item: unknown, index: number) => boolean,
  ) {
    const list = this.doc.getIn([key], true);
    if (!isSeq(list)) return;
    const indices = new Set<number>();
    list.items.forEach((item, index) => {
      if (!keep(item, index)) indices.add(index);
    });
    this.dropItems(list, indices, "empty");
  }

  /** A string list under `key` in `map`: drop the ids `keep` rejects, the key when emptied. */
  filterList(map: YAMLMap, key: string, keep: (value: string) => boolean) {
    const list = map.get(key, true);
    if (!isSeq(list)) return;
    this.dropItems(
      list,
      indicesOf(list, (value) => !keep(value)),
      pairOf(map, key),
    );
  }

  dropItems(list: YAMLSeq, indices: ReadonlySet<number>, empty: EmptyList) {
    if (!indices.size) return;
    if (indices.size >= list.items.length) {
      if (empty === "empty") this.emptyValue(list);
      else
        this.dropPairs(
          empty.map,
          new Set([empty.map.items.indexOf(empty.pair)]),
        );
      return;
    }
    const spans = list.items.map((item) => spanOf(item));
    this.dropSpans(spans, indices, Boolean(list.flow), true);
    if (list.flow) this.dropFlowComments(list, spans);
  }

  dropPairs(map: YAMLMap, indices: ReadonlySet<number>) {
    if (indices.size >= map.items.length) {
      const range = map.range;
      if (!range) throw new CustomerOmissionError("an entry has no position.");
      this.edits.push({ from: range[0], to: range[1], insert: "{}" });
      if (map.flow) this.dropTrailingComment(range[1]);
      return;
    }
    const spans = map.items.map((pair) => {
      const key = spanOf(pair.key);
      const value = pair.value ? spanOf(pair.value) : key;
      return { start: key.start, end: Math.max(key.end, value.end) };
    });
    this.dropSpans(spans, indices, Boolean(map.flow), false);
    if (map.flow) this.dropFlowComments(map, spans);
  }

  /**
   * Flow style gives a comment no owner, so a flow collection that loses an entry loses every
   * comment between its entries and the one after its closing bracket: none may outlive what
   * it described. Each sits in a gap no entry cut straddles, so the cuts nest or stay apart.
   */
  private dropFlowComments(
    node: YAMLSeq | YAMLMap,
    spans: readonly { start: number; end: number }[],
  ) {
    const range = node.range;
    if (!range) throw new CustomerOmissionError("a list has no position.");
    const bounds = [
      range[0],
      ...spans.flatMap((span) => [span.start, span.end]),
      range[1],
    ];
    // Between entries only separators and comments are written, so every `#` there starts one.
    for (let gap = 0; gap < bounds.length; gap += 2)
      for (
        let at = this.text.indexOf("#", bounds[gap]);
        at !== -1 && at < bounds[gap + 1]!;
        at = this.text.indexOf("#", at)
      ) {
        const end = lineContentEnd(this.text, at + 1);
        this.edits.push({ ...commentCut(this.text, at, end), insert: "" });
        at = end;
      }
    this.dropTrailingComment(range[1]);
  }

  /** The comment after a flow collection closing at `at`, on the same line. */
  private dropTrailingComment(at: number) {
    const end = lineContentEnd(this.text, at + 1);
    const rest = /^[ \t,\]}]*#/.exec(this.text.slice(at, end));
    if (rest)
      this.edits.push({
        ...commentCut(this.text, at + rest[0].length - 1, end),
        insert: "",
      });
  }

  /** Replace a list's whole value with `[]`, keeping its key. */
  private emptyValue(list: YAMLSeq) {
    const range = list.range;
    if (!range) throw new CustomerOmissionError("a list has no position.");
    if (list.flow) {
      this.edits.push({ from: range[0], to: range[1], insert: "[]" });
      this.dropTrailingComment(range[1]);
      return;
    }
    // A block list is a key's value: replace from just after that key's `:`.
    let key: unknown;
    visit(this.doc, {
      Pair(_, pair) {
        if (pair.value !== list) return undefined;
        key = pair.key;
        return visit.BREAK;
      },
    });
    const colon = this.text.indexOf(":", spanOf(key).end);
    if (colon === -1 || this.text.slice(spanOf(key).end, colon).trim())
      throw new CustomerOmissionError(
        "a list is written in an unexpected shape.",
      );
    const last = spanOf(list.items.at(-1));
    const dash = dashBefore(this.text, last.start);
    this.edits.push({
      from: colon + 1,
      to: ownedEnd(this.text, last.end, columnOf(this.text, dash)),
      insert: " []",
    });
  }

  private dropSpans(
    spans: readonly { start: number; end: number }[],
    indices: ReadonlySet<number>,
    flow: boolean,
    item: boolean,
  ) {
    const text = this.text;
    if (flow) {
      // Runs of dropped items with their separator: before the next kept item, or after the
      // previous kept one at the end.
      for (let index = 0; index < spans.length; index++) {
        if (!indices.has(index)) continue;
        let last = index;
        while (indices.has(last + 1)) last++;
        if (last + 1 < spans.length)
          this.edits.push({
            from: spans[index]!.start,
            to: spans[last + 1]!.start,
            insert: "",
          });
        else
          this.edits.push({
            from: spans[index - 1]!.end,
            to: spans[last]!.end,
            insert: "",
          });
        index = last;
      }
      return;
    }
    const starts = spans.map((span) => blockStart(text, span.start, item));
    for (const index of indices) {
      const { from, inline, marker } = starts[index]!;
      let to: number;
      if (index + 1 < spans.length)
        to = inline ? starts[index + 1]!.marker : starts[index + 1]!.from;
      else
        to = lineEnd(
          text,
          ownedEnd(text, spans[index]!.end, columnOf(text, marker)),
        );
      this.edits.push({ from, to, insert: "" });
    }
  }

  /** The text with every edit applied; an edit inside another one is part of it. */
  apply(): string {
    const sorted = [...this.edits].sort(
      (a, b) => a.from - b.from || b.to - a.to,
    );
    const kept: Edit[] = [];
    for (const edit of sorted) {
      const last = kept.at(-1);
      if (last && edit.from < last.to) {
        if (edit.to <= last.to) continue;
        throw new CustomerOmissionError("two cuts overlap.");
      }
      kept.push(edit);
    }
    let out = "";
    let at = 0;
    for (const edit of kept) {
      out += this.text.slice(at, edit.from) + edit.insert;
      at = edit.to;
    }
    return out + this.text.slice(at);
  }
}

/** A flow's ends as written: `a -> b`, `{ "a -> b": … }` or `{ from, to }`. */
function writtenEnds(item: unknown): string[] {
  const arrow = (value: unknown) => {
    const match = typeof value === "string" ? ARROW_RE.exec(value) : null;
    return match ? [match[1]!, match[3]!] : [];
  };
  if (isScalar(item)) return arrow(item.value);
  if (!isMap(item)) return [];
  const from = item.get("from");
  const to = item.get("to");
  if (typeof from === "string" || typeof to === "string")
    return [from, to].filter((end): end is string => typeof end === "string");
  return item.items.flatMap((pair) =>
    isScalar(pair.key) ? arrow(pair.key.value) : [],
  );
}

/** "zones[0].children[1]" → ["zones", 0, "children", 1]. */
function pathKeys(path: string): (string | number)[] {
  const keys: (string | number)[] = [];
  for (const match of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g))
    keys.push(match[2] !== undefined ? Number(match[2]) : match[1]!);
  return keys;
}

function pairOf(map: YAMLMap, key: string): { map: YAMLMap; pair: Pair } {
  const pair = map.items.find(
    (entry) => isScalar(entry.key) && entry.key.value === key,
  );
  if (!pair) throw new CustomerOmissionError(`no "${key}" key.`);
  return { map, pair };
}

function scalarText(node: unknown): string {
  return isScalar(node) && typeof node.value === "string" ? node.value : "";
}

function indicesOf(
  list: YAMLSeq,
  test: (value: string) => boolean,
): Set<number> {
  const indices = new Set<number>();
  list.items.forEach((item, index) => {
    const value = scalarText(item);
    if (value && test(value)) indices.add(index);
  });
  return indices;
}

function spanOf(node: unknown): { start: number; end: number } {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  if (!range) throw new CustomerOmissionError("an entry has no position.");
  return { start: range[0], end: range[1] };
}

const resolved = (doc: Document, node: unknown): unknown =>
  isAlias(node) ? node.resolve(doc) : node;

function unhonoured(): never {
  throw new CustomerOmissionError(
    "something is marked internal where it cannot be left out.",
  );
}

/**
 * Every map holding `audience: internal`, read as the compiler reads it: keys and values by
 * value, through aliases. An `audience` that is neither `internal` nor `customer` (null reads as
 * absent) throws wherever it is written: the compiler drops it, but the author may believe the
 * element hidden.
 */
function internalMarks(doc: Document): Set<unknown> {
  const marked = new Set<unknown>();
  visit(doc, {
    Pair(_, pair, path) {
      const key = resolved(doc, pair.key);
      if (!isScalar(key) || String(key.value) !== "audience") return;
      const node = resolved(doc, pair.value);
      const value = isScalar(node) ? node.value : node;
      if (value === null || value === undefined) return;
      if (!AUDIENCES.has(value))
        throw new CustomerOmissionError(
          "an audience is neither internal nor customer.",
        );
      if (value === "internal") marked.add(path.at(-1));
    },
  });
  return marked;
}

function hasAlias(doc: Document): boolean {
  let found = false;
  visit(doc, {
    Alias() {
      found = true;
      return visit.BREAK;
    },
  });
  return found || isAlias(doc.contents);
}

const lineStart = (text: string, at: number) =>
  text.lastIndexOf("\n", at - 1) + 1;
/** The end of the line holding the character before `end`, after its line break. */
function lineEnd(text: string, end: number): number {
  const at = text.indexOf("\n", Math.max(0, end - 1));
  return at === -1 ? text.length : at + 1;
}
/** The end of that line, before its line break. */
function lineContentEnd(text: string, end: number): number {
  const at = text.indexOf("\n", Math.max(0, end - 1));
  if (at === -1) return text.length;
  return text[at - 1] === "\r" ? at - 1 : at;
}

const columnOf = (text: string, at: number) => at - lineStart(text, at);

/**
 * The end (before its line break) of the last line an entry ending at `end` owns: its own last
 * line, then every comment line below it indented deeper than its marker at `column` (blank
 * lines between included). A comment at the marker's indentation or less belongs to what
 * follows.
 */
function ownedEnd(text: string, end: number, column: number): number {
  let to = lineContentEnd(text, end);
  let at = lineEnd(text, end);
  while (at < text.length) {
    const stop = text.indexOf("\n", at);
    const line = text.slice(at, stop === -1 ? text.length : stop);
    const comment = /^([ \t]*)#/.exec(line);
    if (comment && comment[1]!.length > column)
      to = lineContentEnd(text, at + comment[0].length);
    else if (!/^\s*$/.test(line)) break;
    if (stop === -1) break;
    at = stop + 1;
  }
  return to;
}

/** The `-` marking a block list item whose content starts at `start`. */
function dashBefore(text: string, start: number): number {
  let at = start - 1;
  while (at >= 0 && /\s/.test(text[at]!)) at--;
  if (text[at] !== "-")
    throw new CustomerOmissionError(
      "a list entry is written in an unexpected shape.",
    );
  return at;
}

/**
 * Where a block entry (list item or key) starts once removed: its line with the comment lines
 * right above it, or, when it shares its line with an outer list's `-`, its own marker.
 */
function blockStart(
  text: string,
  start: number,
  item: boolean,
): { from: number; marker: number; inline: boolean } {
  const marker = item ? dashBefore(text, start) : start;
  if (!/^\s*$/.test(text.slice(lineStart(text, marker), marker)))
    return { from: marker, marker, inline: true };
  // Comment lines right above, at the marker's indentation or less; a deeper one belongs to
  // the entry before (`ownedEnd`).
  const column = columnOf(text, marker);
  let from = lineStart(text, marker);
  while (from > 0) {
    const previous = lineStart(text, from - 1);
    const comment = /^([ \t]*)#/.exec(text.slice(previous, from));
    if (!comment || comment[1]!.length > column) break;
    from = previous;
  }
  return { from, marker, inline: false };
}

/**
 * What removing the comment at `[at, end)` cuts: its whole line when it stands alone there,
 * else the comment with the blanks before it.
 */
function commentCut(
  text: string,
  at: number,
  end: number,
): { from: number; to: number } {
  const start = lineStart(text, at);
  if (/^\s*$/.test(text.slice(start, at)))
    return { from: start, to: lineEnd(text, end) };
  let from = at;
  while (from > start && /[ \t]/.test(text[from - 1]!)) from--;
  return { from, to: end };
}

/** Remove every comment naming one of `terms` (whole words, any case). */
function scrubComments(text: string, terms: readonly string[]): string {
  if (!terms.length) return text;
  const pattern = new RegExp(
    `(?<![\\w-])(?:${terms
      .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})(?![\\w-])`,
    "i",
  );
  const comments: { offset: number; source: string }[] = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      const token = value as {
        type?: string;
        offset?: number;
        source?: string;
      };
      if (
        token.type === "comment" &&
        typeof token.offset === "number" &&
        typeof token.source === "string"
      )
        comments.push({ offset: token.offset, source: token.source });
      else Object.values(value).forEach(walk);
    }
  };
  for (const token of new Parser().parse(text)) walk(token);
  const cuts = comments
    .filter((comment) => pattern.test(comment.source))
    .map((comment) =>
      commentCut(text, comment.offset, comment.offset + comment.source.length),
    )
    .sort((a, b) => b.from - a.from);
  let out = text;
  for (const cut of cuts) out = out.slice(0, cut.from) + out.slice(cut.to);
  return out;
}
