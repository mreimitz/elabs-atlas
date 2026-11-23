/**
 * DG-92 — `compileSequence(ast)`: a `kind: sequence` AST → the sequence scene (FlowSpec v1 with
 * `seq/*` nodes and edges, contract in src/spec/flow-spec/sequence.ts). Total: never throws,
 * and skips what the dialect stage already reported (unknown participants, unresolved or
 * out-of-order fragment ranges, duplicate ids), so one mistake is reported once. React-free.
 *
 * The canvas uses it only once `IMPLEMENTED_KINDS` includes "sequence" (the switch is
 * `compilesAsSequence` in src/spec/check-text.ts); until then a sequence file compiles through
 * `compileArch` from its shared keys.
 */
import { planKindFrames } from "../compose/frames";
import type { FrameInputs } from "../compose/frame-types";
import type { ComponentTable } from "../compose/resolver";
import type { ArchIssue } from "../dialect/issues";
import {
  MESSAGE_KINDS,
  type ArchDiagram,
  type MessageKind,
  type SequenceSpec,
} from "../dialect/types";
import { resolveSequence } from "../dialect/validate-sequence";
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";
import {
  SEQ_FRAGMENT_TYPE,
  SEQ_MESSAGE_TYPE,
  SEQ_NOTE_TYPE,
  SEQ_PARTICIPANT_TYPE,
  SEQ_PORTS,
  type SeqActivationSpan,
  type SeqFragmentData,
  type SeqMessageData,
  type SeqNoteData,
  type SeqParticipantData,
  type SequenceCompileView,
} from "../flow-spec/sequence";

export interface SequenceCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: SequenceCompileView;
  /** FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path (`participants[1]`, `messages[2]`). */
  origin: Record<string, string>;
}

const EMPTY_SEQUENCE: SequenceSpec = {
  participants: [],
  authoredParticipants: false,
  messages: [],
  fragments: [],
  notes: [],
};

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value))
    if (value[key] === undefined) delete value[key];
  return value;
}

/**
 * Activation bars from the drawn messages, in order (rule documented on `SeqActivationSpan`).
 * `index` is each message's position in the file's `messages` (its row), so a message the
 * compiler skipped (an unknown participant) never shifts the rows of the bars around it.
 */
export function sequenceActivations(
  messages: readonly {
    from: string;
    to: string;
    kind: MessageKind;
    index: number;
  }[],
): SeqActivationSpan[] {
  type Open = { depth: number; from: number; opener: string };
  const stacks = new Map<string, Open[]>();
  const lastRow = new Map<string, number>();
  const spans: SeqActivationSpan[] = [];
  const stack = (id: string) => {
    let found = stacks.get(id);
    if (!found) stacks.set(id, (found = []));
    return found;
  };
  const close = (id: string, keep: number, row: number, closedBy?: number) => {
    const open = stack(id);
    while (open.length > keep) {
      const bar = open.pop()!;
      spans.push({
        participant: id,
        depth: bar.depth,
        from: bar.from,
        to: row,
        ...(closedBy !== undefined && open.length === keep && { closedBy }),
      });
    }
  };
  messages.forEach((m) => {
    const row = m.index;
    lastRow.set(m.from, row);
    lastRow.set(m.to, row);
    switch (m.kind) {
      case "sync":
      case "create": {
        const open = stack(m.to);
        open.push({ depth: open.length, from: row, opener: m.from });
        break;
      }
      case "return": {
        const open = stack(m.from);
        let at = open.length - 1;
        while (at >= 0 && open[at]!.opener !== m.to) at--;
        if (at >= 0) close(m.from, at, row, row);
        break;
      }
      case "self":
        spans.push({
          participant: m.from,
          depth: stack(m.from).length,
          from: row,
          to: row,
        });
        break;
      case "destroy":
        close(m.to, 0, row);
        break;
      case "async":
        break;
    }
  });
  for (const id of stacks.keys()) close(id, 0, lastRow.get(id) ?? 0);
  return spans.sort((a, b) => a.from - b.from || a.depth - b.depth);
}

export function compileSequence(
  ast: ArchDiagram,
  components?: ComponentTable,
  inputs?: FrameInputs, // DG-116
): SequenceCompileResult {
  const plan = planKindFrames(ast, components, inputs);
  const seq = ast.sequence ?? EMPTY_SEQUENCE;
  const resolved = resolveSequence(seq);
  const origin: Record<string, string> = {};
  const nodes: FlowSpecNode[] = [];
  const edges: FlowSpecEdge[] = [];
  const taken = new Set<string>();

  // Participants: first by id wins (a duplicate is the dialect's duplicate-id).
  const participants = seq.participants.filter((p) => {
    if (taken.has(p.id)) return false;
    taken.add(p.id);
    return true;
  });
  const column = new Map(participants.map((p, order) => [p.id, order]));
  // Messages whose ends are both participants (the rest were reported unknown-participant).
  const messages = seq.messages
    .map((message, index) => ({ message, index }))
    .filter(
      ({ message }) => column.has(message.from) && column.has(message.to),
    );
  const firstTo = (kind: MessageKind, id: string) =>
    messages.find(({ message }) => message.kind === kind && message.to === id)
      ?.index;

  participants.forEach((p, order) => {
    const data: SeqParticipantData = compact({
      title: p.title,
      type: p.type,
      icon: p.icon,
      ref: p.ref,
      catalogEntry: p.catalogEntry,
      frame: plan.frames.get(p.id),
      order,
      inferred: p.inferred,
      createdAt: firstTo("create", p.id),
      destroyedAt: firstTo("destroy", p.id),
    });
    origin[`nodes[${nodes.length}]`] = p.path;
    nodes.push({ id: p.id, type: SEQ_PARTICIPANT_TYPE, data });
  });

  for (const fragment of resolved.fragments) {
    const data: SeqFragmentData = compact({
      type: fragment.type,
      title: fragment.spec.title,
      from: fragment.from,
      to: fragment.to,
      depth: fragment.depth,
      parent:
        fragment.parent !== undefined ? `frag:${fragment.parent}` : undefined,
      branches: fragment.branches.map((b) => compact({ ...b })),
    });
    origin[`nodes[${nodes.length}]`] = fragment.spec.path;
    nodes.push({ id: `frag:${fragment.index}`, type: SEQ_FRAGMENT_TYPE, data });
  }

  seq.notes.forEach((note, index) => {
    if (!note.at.every((id) => column.has(id))) return;
    const data: SeqNoteData = compact({
      text: note.text,
      side: note.side,
      participants: [...note.at],
      after: resolved.noteAfter.get(note.path),
    });
    origin[`nodes[${nodes.length}]`] = note.path;
    nodes.push({ id: `note:${index}`, type: SEQ_NOTE_TYPE, data });
  });

  for (const { message, index } of messages) {
    const authored = message.id !== undefined && !taken.has(message.id);
    const id = authored ? message.id! : `msg:${index}`;
    taken.add(id);
    const self = message.from === message.to;
    const rightward = column.get(message.to)! > column.get(message.from)!;
    const data: SeqMessageData = compact({
      kind: message.kind,
      label: message.label,
      index,
      protocol: message.protocol,
      protocolRef: message.protocolRef,
      protocolCatalog: message.protocolCatalog,
      protocolComponent: message.protocolComponent,
      security: message.security,
      step: message.step,
    });
    origin[`edges[${edges.length}]`] = message.path;
    edges.push({
      id,
      source: message.from,
      target: message.to,
      sourcePort: self || rightward ? "out-right" : "out-left",
      targetPort: self ? "in-right" : rightward ? "in-left" : "in-right",
      type: SEQ_MESSAGE_TYPE,
      data,
    });
  }

  const present = new Set(messages.map(({ message }) => message.kind));
  const view: SequenceCompileView = compact({
    activations: sequenceActivations(
      messages.map(({ message, index }) => ({ ...message, index })),
    ),
    layout: ast.layout,
    messageKinds: MESSAGE_KINDS.filter((kind) => present.has(kind)),
    theme: ast.theme,
  });
  const spec: FlowSpec = compact({
    flow: FLOW_SPEC_VERSION as typeof FLOW_SPEC_VERSION,
    kind: ast.kind,
    title: ast.title,
    description: ast.description,
    documentation: ast.documentation,
    // Time runs down the lifelines; the family reads the scene, not the direction. `elk` here
    // means "laid out by the app": a sequence node never carries a position.
    layout: { engine: "elk" as const, direction: "TB" as const },
    nodes,
    edges,
  });
  return { issues: plan.issues, spec, view, origin };
}

// ── FlowSpec definitions (the pure half of a future sequence registry) ─────────────────

const fields = (
  entries: Record<string, FlowFieldDefinition>,
): Readonly<Record<string, FlowFieldDefinition>> => entries;

const DEFINITIONS: FlowSpecDefinition[] = [
  {
    id: SEQ_PARTICIPANT_TYPE,
    kind: "node",
    label: "Participant",
    fields: fields({
      title: { kind: "string", required: true },
      type: { kind: "string", required: true },
      icon: { kind: "string" },
      ref: { kind: "string" },
      catalogEntry: { kind: "string" },
      frame: { kind: "object" }, // DG-116
      order: { kind: "number", required: true },
      inferred: { kind: "boolean" },
      createdAt: { kind: "number" },
      destroyedAt: { kind: "number" },
    }),
    targets: SEQ_PORTS,
  },
  {
    id: SEQ_FRAGMENT_TYPE,
    kind: "node",
    label: "Fragment",
    fields: fields({
      type: { kind: "string", required: true },
      title: { kind: "string" },
      from: { kind: "number", required: true },
      to: { kind: "number", required: true },
      depth: { kind: "number", required: true },
      parent: { kind: "string" },
    }),
  },
  {
    id: SEQ_NOTE_TYPE,
    kind: "node",
    label: "Note",
    fields: fields({
      text: { kind: "string", required: true },
      side: { kind: "string", required: true },
      participants: { kind: "string[]", required: true },
      after: { kind: "number" },
    }),
  },
  {
    id: SEQ_MESSAGE_TYPE,
    kind: "edge",
    label: "Message",
    fields: fields({
      kind: { kind: "string", required: true },
      label: { kind: "string" },
      index: { kind: "number", required: true },
      protocol: { kind: "string" },
      protocolRef: { kind: "string" },
      protocolCatalog: { kind: "object" },
      protocolComponent: { kind: "object" },
      security: { kind: "string" },
      step: { kind: "number" },
    }),
  },
];

/** For `validateFlowSpec` / `toReactFlow` on a sequence scene. */
export const SEQUENCE_DEFINITIONS: FlowSpecDefinitions = new Map(
  DEFINITIONS.map((d) => [d.id, d]),
);
