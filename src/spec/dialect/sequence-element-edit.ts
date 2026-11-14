/**
 * DG-286 M3 — the element edit modal's writes for a sequence diagram: a message's keys in any of
 * its three forms (the arrow carries the kind in the short forms), and a delete of a participant,
 * message, fragment or note with what goes with it. Text edits like every write-back
 * (`write-back.ts`): comments, quotes and key order outside the touched keys stay; `null` when a
 * write cannot be exact, and then nothing is written. React-free.
 *
 * Fragments and notes may name a message by its 1-based position. A delete of messages keeps
 * every such reference on the message it named: a later message's number goes down by the number
 * of deleted messages before it. A reference to a deleted message moves to the nearest message
 * that stays (a fragment's start to the next one inside it, its end and a note's `after` to the
 * previous one); a fragment with no message left inside it goes, and so does an operand split
 * (`else`, `and`) with none.
 */
import { parseArchYaml } from "./parse";
import { joinPath } from "./source-map";
import type {
  MessageArrow,
  MessageKind,
  MessageRef,
  SeqFragmentSpec,
  SeqMessageSpec,
  SequenceSpec,
} from "./types";
import { MESSAGE_ARROWS } from "./types";
import {
  applyEdits,
  removeEntries,
  setEntryKeys,
  setFlowKeys,
  valueAt,
  type EntryPatch,
} from "./write-back";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The arrow in a short form's text (`a ->> b`); ids never hold `>` or end in `-`. */
const ARROW = /-->|->>|->/;

/** The arrow a message in a short form is written with; `null` for the map form. */
export function messageArrow(
  raw: unknown,
  message: Pick<SeqMessageSpec, "path" | "form">,
): MessageArrow | null {
  if (message.form === "object") return null;
  const item = valueAt(raw, message.path);
  const sugar =
    typeof item === "string"
      ? item
      : isRecord(item)
        ? (Object.keys(item)[0] ?? "")
        : "";
  const found = ARROW.exec(sugar)?.[0];
  return found ? (found as MessageArrow) : null;
}

/** The kind a short form's arrow writes (`->` writes none: sync, or self on equal ends). */
export function arrowKind(arrow: MessageArrow | null): MessageKind | undefined {
  return arrow === null || arrow === "->" ? undefined : MESSAGE_ARROWS[arrow];
}

const ARROW_OF: Partial<Record<MessageKind, MessageArrow>> = {
  async: "->>",
  return: "-->",
};

/**
 * Set or remove a message's keys. In a short form (`- a -> b`, `- a ->> b: …`) the kind is the
 * arrow's where it can be (`->>` async, `-->` return), and `kind:` follows `->` only (§7.2):
 * a new kind rewrites the arrow, and nothing else of the sugar text.
 */
export function setMessageKeys(
  text: string,
  message: Pick<SeqMessageSpec, "path" | "form">,
  patch: EntryPatch,
): string | null {
  if (message.form === "object" || !("kind" in patch))
    return setFlowKeys(text, message, patch);
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const arrow = messageArrow(raw, message);
  if (arrow === null) return null;
  const kind = patch.kind;
  if (kind !== undefined && typeof kind !== "string") return null;
  const wanted = (kind && ARROW_OF[kind as MessageKind]) ?? "->";
  const rest: Record<string, EntryPatch[string]> = { ...patch };
  // `->` carries no kind but sync (or self on equal ends): any other is written as `kind:`.
  rest.kind =
    wanted === "->" && kind !== undefined && kind !== "sync" ? kind : undefined;
  let next = text;
  if (wanted !== arrow) {
    const item = valueAt(raw, message.path);
    const range =
      typeof item === "string"
        ? sourceMap.values.get(message.path)
        : isRecord(item)
          ? sourceMap.keys.get(
              joinPath(message.path, Object.keys(item)[0] ?? ""),
            )
          : undefined;
    const start = range?.[0];
    if (start === undefined || range === undefined) return null;
    const found = ARROW.exec(text.slice(start, range[1]));
    if (!found || found[0] !== arrow) return null;
    const at = start + found.index;
    const edited = applyEdits(text, [
      { from: at, to: at + arrow.length, insert: wanted },
    ]);
    if (edited === null) return null;
    next = edited;
  }
  // The rewritten arrow may now read `kind:` it did not before; write only what differs.
  const { raw: after } = parseArchYaml(next);
  const inner = (() => {
    const item = valueAt(after, message.path);
    if (!isRecord(item)) return {};
    const value = Object.values(item)[0];
    return isRecord(value) ? value : {};
  })();
  if (rest.kind === undefined && inner.kind === undefined) delete rest.kind;
  if (Object.keys(rest).length === 0) return next;
  return setFlowKeys(next, message, rest);
}

// ── Delete ──────────────────────────────────────────────────────────────────────────────────

/** What a sequence delete removes. */
export interface SequenceDelete {
  participant?: string;
  /** Message paths (`messages[3]`). */
  messages?: readonly string[];
  /** A fragment's path (`fragments[0].fragments[1]`). */
  fragment?: string;
  /** A note's path. */
  note?: string;
}

/** What goes with a sequence delete, counted (the target itself not included). */
export interface SequenceDeletePlan {
  /** Text paths removed, the target's own included. */
  removed: string[];
  /** Keys rewritten so references keep naming the same message. */
  rewrites: { path: string; patch: EntryPatch }[];
  messages: number;
  fragments: number;
  notes: number;
}

const positionOf = (path: string): number | null => {
  const match = /^messages\[(\d+)\]$/.exec(path);
  return match ? Number(match[1]) + 1 : null;
};

function walkFragments(
  list: readonly SeqFragmentSpec[],
  visit: (fragment: SeqFragmentSpec) => void,
): void {
  for (const fragment of list) {
    visit(fragment);
    walkFragments(fragment.fragments, visit);
  }
}

/** The removals and reference rewrites of a delete; `null` when the target is not there. */
export function planSequenceDelete(
  text: string,
  sequence: SequenceSpec,
  target: SequenceDelete,
): SequenceDeletePlan | null {
  const { raw } = parseArchYaml(text);
  if (raw === undefined) return null;
  const removed = new Set<string>();
  const doomedMessages = new Set<number>();
  const position = new Map<string, number>();
  const idAt = new Map<number, string>();
  for (const message of sequence.messages) {
    const at = positionOf(message.path);
    if (at === null) continue;
    if (message.id !== undefined) {
      position.set(message.id, at);
      idAt.set(at, message.id);
    }
  }
  const count = sequence.messages.length;
  const resolve = (ref: MessageRef | undefined): number | null => {
    if (ref === undefined) return null;
    if (typeof ref === "number") return ref >= 1 && ref <= count ? ref : null;
    return position.get(ref) ?? null;
  };

  let notes = 0;
  if (target.participant !== undefined) {
    const id = target.participant;
    const own = sequence.participants.find(
      (p) => p.id === id && p.inferred !== true,
    );
    if (!own) return null;
    removed.add(own.path);
    for (const message of sequence.messages) {
      if (message.from !== id && message.to !== id) continue;
      const at = positionOf(message.path);
      if (at !== null) doomedMessages.add(at);
    }
    for (const note of sequence.notes)
      if (note.at.includes(id)) {
        removed.add(note.path);
        notes += 1;
      }
  }
  for (const path of target.messages ?? []) {
    const at = positionOf(path);
    if (at === null || !sequence.messages.some((m) => m.path === path))
      return null;
    doomedMessages.add(at);
  }
  let fragments = 0;
  if (target.fragment !== undefined) {
    let found = false;
    walkFragments(sequence.fragments, (fragment) => {
      if (fragment.path === target.fragment) found = true;
      else if (fragment.path.startsWith(`${target.fragment}.`)) fragments += 1;
    });
    if (!found) return null;
    removed.add(target.fragment);
  }
  if (target.note !== undefined) {
    if (!sequence.notes.some((note) => note.path === target.note)) return null;
    removed.add(target.note);
  }
  for (const at of doomedMessages) removed.add(`messages[${at - 1}]`);

  const rewrites: { path: string; patch: EntryPatch }[] = [];
  const gone = (path: string) =>
    [...removed].some((r) => path === r || path.startsWith(`${r}.`));
  if (doomedMessages.size > 0) {
    const before = (at: number) =>
      [...doomedMessages].filter((d) => d < at).length;
    const stays = (at: number) => !doomedMessages.has(at);
    /** The text a reference to the staying message `at` is written as. */
    const write = (written: unknown, at: number): MessageRef =>
      typeof written === "string" && position.get(written) === at
        ? written
        : (idAt.get(at) ?? at - before(at));
    const same = (written: unknown, ref: MessageRef) => written === ref;
    walkFragments(sequence.fragments, (fragment) => {
      if (gone(fragment.path)) return;
      const record = valueAt(raw, fragment.path);
      if (!isRecord(record)) return;
      const from = resolve(fragment.from);
      const to = resolve(fragment.to);
      if (from === null || to === null) return;
      const inside: number[] = [];
      for (let at = from; at <= to; at++) if (stays(at)) inside.push(at);
      if (inside.length === 0) {
        removed.add(fragment.path);
        if (fragment.path !== target.fragment) fragments += 1;
        return;
      }
      const patch: Record<string, MessageRef> = {};
      const first = inside[0]!;
      const last = inside.at(-1)!;
      const newFrom = write(record.from, first);
      if (!same(record.from, newFrom)) patch.from = newFrom;
      // Without `to` the fragment is one message, the one `from` names (kept, or gone above).
      if (record.to !== undefined) {
        const newTo = write(record.to, last);
        if (!same(record.to, newTo)) patch.to = newTo;
      }
      if (Object.keys(patch).length > 0)
        rewrites.push({ path: fragment.path, patch });
      for (const branch of fragment.branches) {
        const at = resolve(branch.at);
        if (at === null) continue;
        let moved: number | null = at;
        while (moved !== null && !stays(moved))
          moved = moved + 1 <= last ? moved + 1 : null;
        const written = valueAt(raw, `${branch.path}.at`);
        if (moved === null || moved <= first) {
          removed.add(branch.path);
          continue;
        }
        const ref = write(written, moved);
        if (!same(written, ref))
          rewrites.push({ path: branch.path, patch: { at: ref } });
      }
    });
    for (const note of sequence.notes) {
      if (gone(note.path) || note.after === undefined) continue;
      const at = resolve(note.after);
      if (at === null) continue;
      let moved = at;
      while (moved >= 1 && !stays(moved)) moved -= 1;
      const written = valueAt(raw, `${note.path}.after`);
      if (moved < 1) {
        rewrites.push({ path: note.path, patch: { after: undefined } });
        continue;
      }
      const ref = write(written, moved);
      if (!same(written, ref))
        rewrites.push({ path: note.path, patch: { after: ref } });
    }
  }
  const targetMessages = new Set(target.messages ?? []);
  return {
    removed: [...removed],
    rewrites: rewrites.filter((r) => !gone(r.path)),
    messages: [...doomedMessages].filter(
      (at) => !targetMessages.has(`messages[${at - 1}]`),
    ).length,
    fragments,
    notes,
  };
}

/** Apply a delete plan: the rewrites first (their paths are the old text's), then the removals. */
export function applySequenceDelete(
  text: string,
  plan: SequenceDeletePlan,
): string | null {
  let next: string | null = text;
  for (const { path, patch } of plan.rewrites) {
    next = setEntryKeys(next, path, patch);
    if (next === null) return null;
  }
  return removeEntries(next, plan.removed);
}
