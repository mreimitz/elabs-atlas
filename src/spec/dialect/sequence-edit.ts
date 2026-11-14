/**
 * DG-92 S4c — the one text edit a sequence diagram's canvas makes: put the participants in a
 * new order. A text edit like every write-back (`write-back.ts`): each entry keeps its exact
 * characters, comments, quote and flow/block style, and the file's line endings; nothing else in
 * the file changes. Positions are never written (`layout: manual` on a sequence means reorder
 * participants only, docs/dialect-v2.md §7.1).
 *
 * - `participants:` authored: the list items swap places (block: whole entries with the comments
 *   that lead into them; flow: the item texts between their separators).
 * - Participants inferred (no `participants:`): a `participants:` list of `- id: x` entries is
 *   inserted before `messages:`. That is the only way to record an order.
 *
 * Every result is re-parsed and compared with the original: the data must differ only in the
 * participants' order (or the new `participants` key). Anything else is refused, as is an unknown
 * id, an incomplete order or text that does not parse; the input is never modified. React-free.
 */
import { normalizeArch } from "./normalize";
import { parseArchYaml } from "./parse";
import { setEntriesKeys } from "./write-back";

export type ReorderResult = { text: string } | { error: string };

const lineStart = (text: string, at: number) =>
  text.lastIndexOf("\n", at - 1) + 1;

function nextLine(text: string, at: number): number {
  const newline = text.indexOf("\n", at);
  return newline === -1 ? text.length : newline + 1;
}

function trimEnd(text: string, start: number, end: number): number {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

const eolOf = (text: string) => (/\r\n/.test(text) ? "\r\n" : "\n");

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return (
    ak.length === bk.length &&
    ak.every(
      (key) =>
        key in b &&
        deepEqual(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}

/** An id as a YAML scalar: plain unless YAML would read it as another type. */
function idScalar(id: string): string {
  return /^[A-Za-z_][\w-]*$/.test(id) &&
    !/^(true|false|null|yes|no|on|off|y|n)$/i.test(id)
    ? id
    : JSON.stringify(id);
}

const fail = (error: string): ReorderResult => ({ error });

/** `text` with the participants in `order` (every id once), or why it cannot be written. */
export function reorderParticipants(
  text: string,
  order: readonly string[],
): ReorderResult {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return fail("The text is not valid YAML.");
  const sequence = normalizeArch(raw, sourceMap).ast?.sequence;
  if (!sequence) return fail("This file is not a sequence diagram.");
  const ids = sequence.participants.map((p) => p.id);
  if (new Set(ids).size !== ids.length || new Set(order).size !== order.length)
    return fail("A participant id appears twice.");
  const unknown = order.find((id) => !ids.includes(id));
  if (unknown !== undefined) return fail(`"${unknown}" is not a participant.`);
  if (order.length !== ids.length)
    return fail("The new order must list every participant once.");
  if (order.every((id, i) => id === ids[i])) return { text };
  const record = raw as Record<string, unknown>;
  // An entry the dialect skips (no id, not a map) would put the list and the AST out of step.
  if (
    sequence.authoredParticipants &&
    (!Array.isArray(record.participants) ||
      record.participants.length !== ids.length)
  )
    return fail(
      "Every participant entry needs an id before they can be reordered.",
    );

  const eol = eolOf(text);
  let next: string;
  let expected: unknown;

  if (sequence.authoredParticipants) {
    const list = sourceMap.values.get("participants");
    const keyRange = sourceMap.keys.get("participants");
    const items = ids.map((_, i) => sourceMap.values.get(`participants[${i}]`));
    if (!list || !keyRange || items.some((range) => !range))
      return fail("The participants list cannot be edited in place.");
    const ranges = items as [number, number][];
    // An alias item resolves to its anchor's range elsewhere: do not guess.
    const inOrder = ranges.every(
      ([from, to], i) =>
        from >= list[0] &&
        to <= list[1] &&
        from < to &&
        (i === 0 || from >= ranges[i - 1]![1]),
    );
    if (!inOrder) return fail("The participants list uses an alias.");
    const byId = new Map(ids.map((id, i) => [id, i]));
    const pick = order.map((id) => byId.get(id)!);

    if (text[list[0]] === "[") {
      // Flow list: the item texts trade slots; separators and comments stay where they are.
      const bodies = ranges.map(([from, to]) => text.slice(from, to));
      let out = "";
      let at = 0;
      ranges.forEach(([from, to], slot) => {
        out += text.slice(at, from) + bodies[pick[slot]!];
        at = to;
      });
      next = out + text.slice(at);
    } else {
      // Block list: a chunk is the lines from the end of the previous item (or the key's line)
      // through its own last line, so a comment above an entry travels with it.
      const blocks = ranges.map(([from, to]) => {
        const start = lineStart(text, from);
        const dash = text.slice(start, from);
        if (!/^\s*-\s+$/.test(dash)) return null;
        let end = nextLine(text, trimEnd(text, from, to));
        // Comment lines indented deeper than the dash belong to this entry, not the next.
        for (;;) {
          const line = text.slice(end, nextLine(text, end));
          const indent = /^( *)#/.exec(line)?.[1]?.length;
          if (indent === undefined || indent <= dash.indexOf("-")) break;
          end = nextLine(text, end);
        }
        return { start, end };
      });
      if (blocks.some((block) => !block))
        return fail("The participants list is not a plain list.");
      const spans = blocks.map((block, i) => ({
        start: i === 0 ? nextLine(text, keyRange[1]) : blocks[i - 1]!.end,
        end: block!.end,
      }));
      if (spans[0]!.start > blocks[0]!.start)
        return fail("The participants list cannot be edited in place.");
      const tail = /(\r?\n)?$/.exec(
        text.slice(spans.at(-1)!.start, spans.at(-1)!.end),
      )![0];
      const bodies = spans.map(({ start, end }) =>
        text.slice(start, end).replace(/\r?\n$/, ""),
      );
      const from = spans[0]!.start;
      const to = spans.at(-1)!.end;
      next =
        text.slice(0, from) +
        pick.map((i) => bodies[i]).join(eol) +
        tail +
        text.slice(to);
    }
    const authored = record.participants as unknown[];
    expected = { ...record, participants: pick.map((i) => authored[i]) };
  } else {
    // Inferred: write the list. It goes before `messages:` (and the comments right above it).
    const key = sourceMap.keys.get("messages");
    const first = sourceMap.values.get("messages[0]");
    if (!key) return fail("There is no messages list to put the order before.");
    let at = lineStart(text, key[0]);
    if (text.slice(at, key[0]) !== "")
      return fail("The messages key is not at the start of a line.");
    for (;;) {
      if (at === 0) break;
      const above = lineStart(text, at - 1);
      if (!/^\s*#/.test(text.slice(above, at))) break;
      at = above;
    }
    let indent = 2;
    if (first) {
      const start = lineStart(text, first[0]);
      const dash = text.slice(start, first[0]);
      if (/^\s*-\s+$/.test(dash)) indent = dash.indexOf("-");
    }
    const pad = " ".repeat(indent);
    const lines = order.map((id) => `${pad}- id: ${idScalar(id)}`);
    const lead = at > 0 && !text.slice(0, at).endsWith("\n") ? eol : "";
    next =
      text.slice(0, at) +
      lead +
      `participants:${eol}${lines.join(eol)}${eol}` +
      text.slice(at);
    expected = { ...record, participants: order.map((id) => ({ id })) };
  }

  const check = parseArchYaml(next);
  if (check.raw === undefined || !deepEqual(check.raw, expected))
    return fail("Reordering would change more than the participants' order.");
  return { text: next };
}

/**
 * The `TextEditFn` for the canvas: `reorderParticipants`, optionally after `layout: manual` is
 * written (the first-drag question answered "switch"), in one text edit — one undo step.
 */
export function reorderEdit(
  order: readonly string[],
  switchToManual: boolean,
): (text: string) => string | null {
  return (text) => {
    let base = text;
    if (switchToManual) {
      const { raw } = parseArchYaml(text);
      const keys =
        raw !== null && typeof raw === "object" ? Object.keys(raw) : [];
      const after = [
        "legend",
        "nodeStyle",
        "direction",
        "description",
        "title",
        "kind",
        "diagram",
      ].find((key) => keys.includes(key));
      const written = setEntriesKeys(text, [
        { path: "", patch: { layout: "manual" }, options: { after } },
      ]);
      if (written === null) return null;
      base = written;
    }
    const result = reorderParticipants(base, order);
    return "text" in result ? result.text : null;
  };
}
