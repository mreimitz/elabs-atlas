/**
 * DG-92 — cross-reference checks of a sequence file, and the one resolver of its message
 * references. `resolveSequence` turns every `from`/`to`/`else.at`/`after` into a 0-based message
 * index; `validateArch` reports its issues and `compileSequence` reads its indices, so the
 * validator and the compiler can never disagree. Pure and React-free.
 */
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import type {
  ArchDiagram,
  FragmentType,
  MessageRef,
  SeqFragmentSpec,
  SequenceSpec,
} from "./types";

/** A fragment with its references resolved; flattened in document pre-order. */
export interface ResolvedFragment {
  /** Pre-order position in the flattened list (`compileSequence` names it `frag:<n>`). */
  index: number;
  spec: SeqFragmentSpec;
  type: FragmentType;
  /** 0 at the top level, +1 per enclosing fragment. */
  depth: number;
  /** `index` of the enclosing fragment; undefined at the top level. */
  parent?: number;
  /** 0-based message indices, inclusive; `from <= to`. */
  from: number;
  to: number;
  /** 0-based index of the first message of each operand after the first, ascending. */
  branches: { at: number; title?: string }[];
}

export interface ResolvedSequence {
  /** Only fragments whose own range resolved and is in order (children of a dropped one are dropped). */
  fragments: ResolvedFragment[];
  /** Note `path` → 0-based index of the message it follows; absent = above the first message. */
  noteAfter: ReadonlyMap<string, number>;
  issues: ArchIssue[];
}

/** "message 3" (1-based, as authors count) or `"ClientHello" (message 3)`. */
const shown = (ref: MessageRef, index: number) =>
  typeof ref === "number"
    ? `message ${index + 1}`
    : `"${ref}" (message ${index + 1})`;

export function resolveSequence(seq: SequenceSpec): ResolvedSequence {
  const issues: ArchIssue[] = [];
  const count = seq.messages.length;
  const byId = new Map<string, number>();
  seq.messages.forEach((m, i) => {
    if (m.id !== undefined && !byId.has(m.id)) byId.set(m.id, i);
  });
  /** A message reference → its 0-based index, or undefined after reporting why not. */
  const resolve = (ref: MessageRef, path: string): number | undefined => {
    if (typeof ref === "number") {
      if (ref >= 1 && ref <= count) return ref - 1;
      issues.push(
        issue(
          "unknown-message",
          path,
          `There is no message ${ref}; this diagram has ${count} message${count === 1 ? "" : "s"} (the first is 1).`,
        ),
      );
      return undefined;
    }
    const at = byId.get(ref);
    if (at !== undefined) return at;
    const near = nearestName(ref, [...byId.keys()]);
    issues.push({
      ...issue(
        "unknown-message",
        path,
        `No message has the id "${ref}".${near ? ` Did you mean "${near}"?` : ""}`,
      ),
      ...(near ? { suggestion: near } : {}),
    });
    return undefined;
  };

  const fragments: ResolvedFragment[] = [];
  const visit = (
    spec: SeqFragmentSpec,
    depth: number,
    parent: ResolvedFragment | undefined,
  ) => {
    const from = resolve(spec.from, joinPath(spec.path, "from"));
    // `to` defaults to `from`; report it once when it was not written separately.
    const to =
      spec.to === spec.from
        ? from
        : resolve(spec.to, joinPath(spec.path, "to"));
    if (from === undefined || to === undefined) return;
    if (to < from) {
      issues.push(
        issue(
          "fragment-range",
          joinPath(spec.path, "to"),
          `"to" is ${shown(spec.to, to)}, before "from" ${shown(spec.from, from)}; a fragment runs from its first message down to its last.`,
        ),
      );
      return;
    }
    if (parent && (from < parent.from || to > parent.to)) {
      issues.push(
        issue(
          "fragment-nesting",
          spec.path,
          `This ${spec.type} fragment spans messages ${from + 1}–${to + 1}, outside its enclosing ${parent.type} fragment (messages ${parent.from + 1}–${parent.to + 1}); a nested fragment must lie inside its parent.`,
        ),
      );
      return;
    }
    const branches: ResolvedFragment["branches"] = [];
    let last = from;
    for (const branch of spec.branches) {
      const atPath = joinPath(branch.path, "at");
      const at = resolve(branch.at, atPath);
      if (at === undefined) continue;
      if (at <= last || at > to) {
        issues.push(
          issue(
            "fragment-range",
            atPath,
            at <= from || at > to
              ? `An operand starts inside its fragment, after the first message: messages ${from + 2}–${to + 1} here; ${shown(branch.at, at)} is not.`
              : `Operands are listed top to bottom; ${shown(branch.at, at)} does not come after the previous operand's start.`,
          ),
        );
        continue;
      }
      last = at;
      branches.push({
        at,
        ...(branch.title !== undefined && { title: branch.title }),
      });
    }
    const resolved: ResolvedFragment = {
      index: fragments.length,
      spec,
      type: spec.type,
      depth,
      ...(parent && { parent: parent.index }),
      from,
      to,
      branches,
    };
    fragments.push(resolved);
    for (const child of spec.fragments) visit(child, depth + 1, resolved);
  };
  for (const fragment of seq.fragments) visit(fragment, 0, undefined);

  const noteAfter = new Map<string, number>();
  for (const note of seq.notes) {
    if (note.after === undefined) continue;
    const at = resolve(note.after, joinPath(note.path, "after"));
    if (at !== undefined) noteAfter.set(note.path, at);
  }
  return { fragments, noteAfter, issues };
}

/** Participants, ids, icons, steps and story targets of a sequence AST, plus `resolveSequence`. */
export function validateSequence(
  ast: ArchDiagram,
  seq: SequenceSpec,
  iconNames: ReadonlySet<string>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  // Participants and messages share one id space: stories and fragments name either.
  const ids = new Set<string>();
  const participantIds = new Set<string>();
  for (const p of seq.participants) {
    if (participantIds.has(p.id)) {
      out.push(
        issue(
          "duplicate-id",
          joinPath(p.path, "id"),
          `The id "${p.id}" is used twice; ids must be unique.`,
        ),
      );
      continue;
    }
    participantIds.add(p.id);
    ids.add(p.id);
  }
  const unknownParticipant = (id: string, path: string) => {
    const near = nearestName(id, participantIds);
    out.push({
      ...issue(
        "unknown-participant",
        path,
        `No participant has the id "${id}"; add it to "participants" or fix the name.${near ? ` Did you mean "${near}"?` : ""}`,
      ),
      ...(near ? { suggestion: near } : {}),
    });
  };
  const steps = new Map<number, string>();
  for (const m of seq.messages) {
    if (m.id !== undefined) {
      if (ids.has(m.id))
        out.push(
          issue(
            "duplicate-id",
            joinPath(m.path, "id"),
            `The id "${m.id}" is used twice; ids must be unique.`,
          ),
        );
      ids.add(m.id);
    }
    // Only an authored participant list can leave a message end unlisted.
    if (seq.authoredParticipants)
      for (const end of ["from", "to"] as const)
        if (!participantIds.has(m[end]))
          unknownParticipant(m[end], joinPath(m.path, end));
    if (m.step !== undefined) {
      const first = steps.get(m.step);
      if (first !== undefined)
        out.push(
          issue(
            "duplicate-step",
            joinPath(m.path, "step"),
            `"step: ${m.step}" is also used by "${first}"; steps number a walkthrough and should be unique.`,
          ),
        );
      else steps.set(m.step, `${m.from} -> ${m.to}`);
    }
  }
  for (const note of seq.notes)
    note.at.forEach((id, j) => {
      if (!participantIds.has(id))
        unknownParticipant(
          id,
          note.at.length === 1
            ? joinPath(note.path, "at")
            : `${joinPath(note.path, "at")}[${j}]`,
        );
    });
  for (const p of seq.participants) {
    if (p.icon === undefined || iconNames.has(p.icon)) continue;
    const suggestion = nearestName(p.icon, iconNames);
    out.push({
      ...issue(
        "unknown-icon",
        joinPath(p.path, "icon"),
        `No icon named "${p.icon}"; the participant falls back to its type icon.` +
          (suggestion ? ` Did you mean "${suggestion}"?` : ""),
      ),
      ...(suggestion ? { suggestion } : {}),
    });
  }
  // A sequence story steps through participants and messages (by id).
  for (const step of ast.story?.steps ?? []) {
    step.targets.forEach((target, j) => {
      if (!ids.has(target))
        out.push(
          issue(
            "unknown-story-target",
            `${joinPath(step.path, "targets")}[${j}]`,
            `No participant or message has the id "${target}"; a sequence story targets participant and message ids.`,
          ),
        );
    });
    for (const callout of step.callouts)
      if (!participantIds.has(callout.at))
        out.push(
          issue(
            "unknown-story-target",
            joinPath(callout.path, "at"),
            `No participant has the id "${callout.at}".`,
          ),
        );
  }
  out.push(...resolveSequence(seq).issues);
  return out;
}
