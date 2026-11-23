/**
 * DG-92 — the sequence vocabulary of a `diagram: "2"`, `kind: sequence` file → `SequenceSpec`.
 * Structural checks and sugar only; cross-references (participants, message ranges, ids) are
 * `validate-sequence.ts`'s. Called by `normalizeArch` with its own `check`, so issues and bad-key
 * handling are exactly the architecture vocabulary's. React-free.
 */
import {
  FRAGMENT_DEF,
  MESSAGE_DEF,
  PARTICIPANT_DEF,
  SEQ_NOTE_DEF,
} from "./definitions";
import { MESSAGE_ARROW_RE } from "./ids";
import { issue } from "./issues";
import {
  checkEdge,
  checkId,
  isRecord,
  pick,
  readRef,
  readProtocolRef,
  readSugarList,
  written,
  type KindContext,
  type Rec,
  readExpand,
} from "./kind-shared";
import { indexPath, joinPath } from "./source-map";
import {
  OPERAND_KEY,
  OPERAND_KEYS,
  DEFAULT_PARTICIPANT_TYPE,
  MESSAGE_ARROWS,
  type FragmentType,
  type MessageArrow,
  type MessageKind,
  type MessageRef,
  type NoteSide,
  type ParticipantType,
  type SeqBranchSpec,
  type SeqFragmentSpec,
  type SeqMessageSpec,
  type SeqNoteSpec,
  type SeqParticipantSpec,
  type SequenceSpec,
} from "./types";

/** `normalizeArch`'s checker context (kind-shared.ts). */
export type SequenceContext = KindContext;

const MESSAGE_SUGAR_HINT =
  'write "a -> b" (sync), "a ->> b" (async) or "a --> b" (return); ids use letters, digits, "_" and "-"';

/**
 * `raw` is the whole root mapping. Lists are read item by item even when one item is bad (the
 * root definition reported it), as `normalizeArch` reads zones and flows.
 */
export function normalizeSequence(
  raw: Rec,
  ctx: SequenceContext,
): SequenceSpec {
  const { check, issues } = ctx;
  const list = (key: string): readonly unknown[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
  const badId = (id: string, path: string) => checkId(issues, id, path);

  // Participants, as authored.
  const participants: SeqParticipantSpec[] = [];
  list("participants").forEach((entry, i) => {
    const path = indexPath("participants", i);
    if (!isRecord(entry)) return; // already reported by the root definition
    const found = check(PARTICIPANT_DEF, entry, path);
    const id = pick<string>(entry, "id", found);
    if (id === undefined) return;
    badId(id, joinPath(path, "id"));
    const ref = readRef(ctx, entry, found, path);
    participants.push({
      path,
      id,
      title: pick<string>(entry, "title", found) ?? id,
      type:
        pick<ParticipantType>(entry, "type", found) ?? DEFAULT_PARTICIPANT_TYPE,
      ...(pick<string>(entry, "icon", found) !== undefined && {
        icon: pick<string>(entry, "icon", found),
      }),
      ...readExpand(entry, found), // DG-116
      ...(ref !== undefined && {
        ref,
        unwritten: (["title", "icon", "type"] as const).filter(
          (key) => !written(entry, key),
        ),
      }),
    });
  });

  // Messages: `- a -> b`, `- a -> b: label | { …keys }`, or `- { from, to, … }`.
  const messages: SeqMessageSpec[] = [];
  for (const { path, form, rec, arrow: sugarArrow } of readSugarList(
    list("messages"),
    "messages",
    ctx,
    {
      pattern: MESSAGE_ARROW_RE,
      fields: MESSAGE_DEF.fields,
      code: "bad-message",
      notSugar: (text) =>
        `Message "${text}" is not a message; ${MESSAGE_SUGAR_HINT}.`,
      noun: "message",
      labelOf: "message",
      checkValue: (value, used) =>
        "kind" in value && used !== "->"
          ? `The arrow "${used}" already makes this a ${MESSAGE_ARROWS[used as MessageArrow]} message; write "->" to set "kind" in the value.`
          : undefined,
    },
  )) {
    const arrow = sugarArrow as MessageArrow | undefined;
    const found = checkEdge(ctx, MESSAGE_DEF, rec, path);
    const from = pick<string>(rec, "from", found);
    const to = pick<string>(rec, "to", found);
    if (from === undefined || to === undefined) continue;
    if (form === "object") {
      badId(from, joinPath(path, "from"));
      badId(to, joinPath(path, "to"));
    }
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    const kindWritten = pick<MessageKind>(rec, "kind", found);
    const arrowKind =
      arrow !== undefined && arrow !== "->" ? MESSAGE_ARROWS[arrow] : undefined;
    const explicit = kindWritten ?? arrowKind;
    const kind: MessageKind = explicit ?? (from === to ? "self" : "sync");
    // A message from a participant to itself is a self message, and only that is.
    if (kind === "self" && from !== to)
      issues.push(
        issue(
          "self-message",
          kindWritten !== undefined ? joinPath(path, "kind") : path,
          `A self message goes from a participant to itself; "${from}" and "${to}" differ. Use another kind or make both ends "${from}".`,
        ),
      );
    else if (kind !== "self" && from === to)
      issues.push(
        issue(
          "self-message",
          kindWritten !== undefined ? joinPath(path, "kind") : path,
          `"${from}" sends this message to itself, which makes it a self message, not ${kind}. Remove the kind (or use "->"), or write kind: self.`,
        ),
      );
    const protocolRef = readProtocolRef(rec, found, path, issues);
    messages.push({
      path,
      form,
      ...(id !== undefined && { id }),
      from,
      to,
      kind,
      label: pick(rec, "label", found),
      protocol: pick(rec, "protocol", found),
      ...(protocolRef !== undefined && { protocolRef }),
      security: pick(rec, "security", found),
      step: pick(rec, "step", found),
    });
  }

  // Participants omitted: every one a message names, in order of first appearance.
  const authoredParticipants = Object.hasOwn(raw, "participants");
  if (!authoredParticipants) {
    const seen = new Set<string>();
    for (const message of messages)
      for (const end of ["from", "to"] as const) {
        const id = message[end];
        if (seen.has(id)) continue;
        seen.add(id);
        participants.push({
          path: joinPath(message.path, end),
          id,
          title: id,
          type: DEFAULT_PARTICIPANT_TYPE,
          inferred: true,
        });
      }
  }

  const readFragment = (
    entry: unknown,
    path: string,
  ): SeqFragmentSpec | undefined => {
    if (!isRecord(entry)) return undefined;
    const found = check(FRAGMENT_DEF, entry, path);
    const type = pick<FragmentType>(entry, "type", found);
    const from = pick<MessageRef>(entry, "from", found);
    if (type === undefined || from === undefined) return undefined;
    // Further operands: `else` on an alt, `and` on a par (owner decision 2026-10-04). The other
    // key, or either key on another type, is `bad-fragment` on the key; its suggestion is the
    // key to write instead.
    let branches: SeqBranchSpec[] = [];
    for (const key of OPERAND_KEYS) {
      if (!Object.hasOwn(entry, key)) continue;
      const keyPath = joinPath(path, key);
      const right = OPERAND_KEY[type];
      if (right !== key) {
        issues.push(
          right
            ? {
                ...issue(
                  "bad-fragment",
                  keyPath,
                  key === "else"
                    ? `A par fragment lists its parallel branches under "and"; "else" is for an alt's alternatives. Rename "else" to "and".`
                    : `An alt fragment lists its alternatives under "else"; "and" is for a par's parallel branches. Rename "and" to "else".`,
                ),
                suggestion: right,
              }
            : issue(
                "bad-fragment",
                keyPath,
                `A ${type} fragment has one operand; "${key}" splits only an alt ("else") or a par ("and"). Remove "${key}".`,
              ),
        );
        continue;
      }
      branches = (pick<readonly Rec[]>(entry, key, found) ?? []).map(
        (branch, j) => ({
          path: indexPath(keyPath, j),
          at: branch.at as MessageRef,
          ...(typeof branch.title === "string" && { title: branch.title }),
        }),
      );
    }
    const childPath = joinPath(path, "fragments");
    return {
      path,
      type,
      title: pick(entry, "title", found),
      from,
      to: pick<MessageRef>(entry, "to", found) ?? from,
      branches,
      fragments: (pick<readonly unknown[]>(entry, "fragments", found) ?? [])
        .map((child, j) => readFragment(child, indexPath(childPath, j)))
        .filter((child): child is SeqFragmentSpec => child !== undefined),
    };
  };
  const fragments = list("fragments")
    .map((entry, i) => readFragment(entry, indexPath("fragments", i)))
    .filter((f): f is SeqFragmentSpec => f !== undefined);

  const notes: SeqNoteSpec[] = [];
  list("notes").forEach((entry, i) => {
    const path = indexPath("notes", i);
    if (!isRecord(entry)) return;
    const found = check(SEQ_NOTE_DEF, entry, path);
    const at = pick<string | readonly string[]>(entry, "at", found);
    const text = pick<string>(entry, "text", found);
    if (at === undefined || text === undefined) return;
    const ids = typeof at === "string" ? [at] : [...at];
    const side =
      pick<NoteSide>(entry, "side", found) ??
      (ids.length === 2 ? "over" : "right");
    if (ids.length === 2 && side !== "over")
      issues.push(
        issue(
          "bad-note",
          joinPath(path, "side"),
          `A note on two participants is drawn over both; write side: over, or name one participant for side: ${side}.`,
        ),
      );
    const after = pick<MessageRef>(entry, "after", found);
    notes.push({
      path,
      at: ids,
      side,
      text,
      ...(after !== undefined && { after }),
    });
  });

  return {
    participants,
    authoredParticipants,
    messages,
    fragments,
    notes,
  };
}
