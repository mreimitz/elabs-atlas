/**
 * DG-94 P4d — inline expansion of process subprocesses (docs/dialect-v2.md §9.11). A subprocess
 * step whose `ref: ws/…` names a process and that writes `expand: true` draws the referenced
 * process's steps in its own place, read-only, with the DG-26 prefixing rule: every imported id
 * becomes `<host step>.<child id>` (ids never contain a dot, so a prefixed id never equals an
 * authored or derived one). Pure, React-free; the input is never modified.
 *
 * Placement and wiring, chosen so the existing `swimlane-layered` family lays the result out
 * unchanged (no frame, no new layout input). "The child" is the referenced process at one level;
 * its own terminals are its own `start` and `end` steps, never those a nested expansion kept.
 * - The host step stays in the scene, as the entry of its expansion: its incoming edges, notes,
 *   annotations and story targets keep naming it, and it is marked `expanded`.
 * - The child's steps take the host's lane and phase and follow it in model order.
 * - The child's own terminals are not drawn (a terminal mid-flow reads as the end of the whole
 *   process), unless the child has no other step: then they are drawn, so it always draws.
 * - Entry: the host leads to the drawn steps the child's starts lead to. When that is none (no
 *   start, or no start leads to a drawn step), the host leads to the child's source steps (drawn
 *   steps no drawn edge enters, ends excepted), else to its first drawn step.
 * - Exit: each drawn step that leads to one of the child's ends leads where the host led. A
 *   start that leads straight to an end is a skip path: the host itself leads where it led. When
 *   no drawn step reaches an end (no end, or none reachable), the child's sink steps (drawn steps
 *   that lead nowhere) lead where the host led, else its last drawn step.
 * - A host next edge whose label names an end (its title or id, case and outer spaces ignored)
 *   leaves only from that end's steps, so `review -> pay: Approved` follows the "Approved" end;
 *   an unmatched host edge leaves from every end no other host edge named.
 * - Each drawn exit edge takes, field by field, the label, condition and default of the child
 *   edge that led to the end when it has one, else the host edge's; when the host label named
 *   the end, all three are the host edge's. Entry edges keep the child start edge's label,
 *   condition and default. Protocol metadata inherits the child exit unless explicitly supplied
 *   on the host edge; a host protocol reference replaces the child identity and display fallback
 *   together. Over the whole result, a source keeps one default edge: the first in
 *   order (the dense-order pass), whatever the wiring.
 *   The first edge drawn for a host next edge keeps its id and story number; the others get
 *   `#2`, `#3` (`uniqueId`) and no story number. The child's own story numbers are not drawn.
 *
 * Bounds as `expandInstances` (inline.ts): the reference resolver already reports cycles and
 * depth (`ref-cycle`, `ref-depth`) and such an entry is not "ok", so it never expands; this pass
 * also stops at `MAX_COMPONENT_DEPTH` levels, at a document already on its own chain and at the
 * `MAX_INLINE_ELEMENTS` budget, with a positioned `expand-limit` warning on the outermost host.
 */
import { protocolData } from "../dialect/protocol";
import { subprocessFileOf } from "../dialect/ids";
import { issue, type ArchIssue } from "../dialect/issues";
import { uniqueId } from "../dialect/kind-shared";
import { joinPath } from "../dialect/source-map";
import {
  resolveProcess,
  type ResolvedAssociation,
  type ResolvedNext,
  type ResolvedProcess,
  type ResolvedStep,
} from "../dialect/validate-process";
import type { ProcStepSpec } from "../dialect/types";
import { PROC_ASSOCIATION_PREFIX } from "../flow-spec/process";
import { MAX_INLINE_ELEMENTS } from "./inline";
import { MAX_COMPONENT_DEPTH, type ComponentTable } from "./resolver";
import type { FrameHooks } from "./frame-types";

/** How the expansion touched one scene step. */
export interface ProcessStepMark {
  /** On an imported step: the id of the subprocess step that drew it (the innermost one). */
  expandedFrom?: string;
  /** On a subprocess step whose expansion is drawn: it is the entry of its own steps. */
  expanded?: true;
}

export interface ExpandedProcess extends ResolvedProcess {
  /** Scene step id → its mark; absent for a step the expansion did not touch. */
  marks: ReadonlyMap<string, ProcessStepMark>;
  /** Next and association edge ids imported from a child (drawn, never written back). */
  innerEdges: ReadonlySet<string>;
  /** `expand-limit` warnings (the dialect's `ref-*` are validate.ts's). */
  expansionIssues: readonly ArchIssue[];
}

interface Level {
  steps: ResolvedStep[];
  next: ResolvedNext[];
  associations: ResolvedAssociation[];
}
/** A way out of an expansion: the drawn step it leaves from (the host, on a skip path). */
interface Exit {
  from: string;
  /** The child edge that led to an end. */
  via?: ResolvedNext;
  end?: ProcStepSpec;
}

const TERMINALS = new Set(["start", "end"]);
const same = (a: string | undefined, b: string | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a step asks for an inline expansion: a subprocess with a `ws/` ref and `expand: true`. */
export const asksExpansion = (spec: {
  type: string;
  ref?: string;
  expand?: true;
}): boolean => spec.expand === true && subprocessFileOf(spec) !== undefined;

/** `resolved` with every resolvable `expand: true` subprocess drawn inline (see the header). */
export function expandProcess(
  resolved: ResolvedProcess,
  table: ComponentTable | undefined,
  /**
   * DG-116: a subprocess naming another kind is handed to `hooks.frame` (drawn in a frame), and
   * the element budget and reference chain are the compile's, shared with every frame.
   */
  hooks?: FrameHooks,
): ExpandedProcess {
  const marks = new Map<string, ProcessStepMark>();
  const innerEdges = new Set<string>();
  const issues: ArchIssue[] = [];
  const untouched: ExpandedProcess = {
    ...resolved,
    marks,
    innerEdges,
    expansionIssues: issues,
  };
  const framed = (spec: ProcStepSpec, atRoot: boolean) =>
    hooks !== undefined &&
    subprocessFileOf(spec) !== undefined &&
    hooks.wants(spec.id, spec.expand === true, atRoot);
  if (
    !table?.size ||
    !resolved.steps.some(
      ({ spec }) => asksExpansion(spec) || framed(spec, true),
    )
  )
    return untouched;
  const budget = hooks?.budget ?? { remaining: MAX_INLINE_ELEMENTS };
  // Every scene id; an imported level adds its own on entry (`splice`), before any `#2` is made.
  const taken = new Set<string>([
    ...resolved.lanes.map((l) => l.id),
    ...resolved.phases.map((p) => p.id),
    ...resolved.steps.map((s) => s.spec.id),
    ...resolved.next.map((n) => n.spec.id),
    ...resolved.associations.map((a) => a.id),
  ]);

  /**
   * One level's steps and edges with every expanding subprocess drawn inline. `prefix` is put in
   * front of the level's own ids (empty at the root); `place` gives an imported level the host's
   * lane and phase; `anchor` is the outermost host's path, where a limit is reported.
   */
  const splice = (
    level: Level,
    chain: readonly string[],
    prefix: string,
    place: { lane?: string; phase?: string } | undefined,
    anchor: string | undefined,
  ): Level => {
    const id = (raw: string) => prefix + raw;
    const linkIds = new Map<ResolvedAssociation, string>();
    if (prefix) {
      for (const step of level.steps) taken.add(id(step.spec.id));
      for (const edge of level.next) taken.add(id(edge.spec.id));
      for (const link of level.associations)
        linkIds.set(
          link,
          uniqueId(
            `${PROC_ASSOCIATION_PREFIX}${id(link.annotation)}->${id(link.target)}`,
            taken,
            "#",
          ),
        );
    }
    const steps: ResolvedStep[] = [];
    const next: ResolvedNext[] = [];
    const associations: ResolvedAssociation[] = [];
    // Per expanded host (scene id): the edges it starts and the exits of its steps.
    const hosts = new Map<
      string,
      { lead: ResolvedNext[]; exits: Exit[]; emitted: boolean }
    >();
    for (const step of level.steps) {
      const own: ResolvedStep = prefix
        ? {
            ...step,
            spec: { ...step.spec, id: id(step.spec.id) },
            lane: place?.lane,
            phase: place?.phase,
          }
        : step;
      steps.push(own);
      const spec = step.spec;
      const file = subprocessFileOf(spec);
      const entry = file !== undefined ? table.get(file) : undefined;
      // DG-116: another kind is drawn in a frame inside the step (the overrides apply at the root).
      if (
        entry?.status === "ok" &&
        entry.kind !== "process" &&
        framed(spec, prefix === "")
      ) {
        hooks!.frame(
          own.spec.id,
          entry,
          chain,
          anchor ?? spec.path,
          spec.expand === true,
        );
        continue;
      }
      if (!asksExpansion(spec)) continue;
      if (
        entry?.status !== "ok" ||
        entry.kind !== "process" ||
        !entry.ast.process
      )
        continue;
      const childResolved = resolveProcess(entry.ast.process);
      const cost =
        childResolved.steps.length +
        childResolved.next.length +
        childResolved.associations.length;
      const where = anchor ?? spec.path;
      if (
        chain.length >= MAX_COMPONENT_DEPTH ||
        chain.includes(entry.path) ||
        cost > budget.remaining
      ) {
        issues.push(
          issue(
            "expand-limit",
            joinPath(where, "expand"),
            `“${own.spec.id}” is drawn collapsed: inline expansion is limited to ${MAX_COMPONENT_DEPTH} reference levels and ${MAX_INLINE_ELEMENTS} imported steps and edges.`,
          ),
        );
        continue;
      }
      budget.remaining -= cost;
      const host = own.spec.id;
      const inner = `${host}.`;
      const child = splice(
        childResolved,
        [...chain, entry.path],
        inner,
        { lane: own.lane, phase: own.phase },
        where,
      );
      marks.set(host, { ...marks.get(host), expanded: true });
      // Only the child's own terminals count, never those a nested expansion kept.
      const ownIds = new Set(childResolved.steps.map((s) => inner + s.spec.id));
      const specOf = new Map(child.steps.map((s) => [s.spec.id, s.spec]));
      const isOwn = (sid: string, type: "start" | "end") =>
        ownIds.has(sid) && specOf.get(sid)?.type === type;
      const ownFlow = child.steps.filter(
        (s) => ownIds.has(s.spec.id) && s.spec.type !== "annotation",
      );
      const dropTerminals = ownFlow.some((s) => !TERMINALS.has(s.spec.type));
      const dropped = new Set(
        dropTerminals
          ? ownFlow
              .filter((s) => TERMINALS.has(s.spec.type))
              .map((s) => s.spec.id)
          : [],
      );
      const kept = child.steps.filter((s) => !dropped.has(s.spec.id));
      for (const s of kept) {
        const mark = marks.get(s.spec.id);
        marks.set(s.spec.id, {
          ...mark,
          expandedFrom: mark?.expandedFrom ?? host,
        });
        steps.push(s);
      }
      const keptFlow = kept.filter((s) => s.spec.type !== "annotation");
      const drawn = child.next.filter(
        (e) => !dropped.has(e.spec.from) && !dropped.has(e.spec.to),
      );
      // Entry: what the child's starts lead to, else its source steps, else its first step.
      const lead: ResolvedNext[] = [];
      for (const edge of child.next)
        if (
          dropped.has(edge.spec.from) &&
          isOwn(edge.spec.from, "start") &&
          !dropped.has(edge.spec.to)
        )
          lead.push({ ...edge, spec: { ...edge.spec, from: host } });
      if (!lead.length) {
        const entered = new Set(drawn.map((e) => e.spec.to));
        const sources = keptFlow.filter(
          (s) => s.spec.type !== "end" && !entered.has(s.spec.id),
        );
        for (const target of sources.length ? sources : keptFlow.slice(0, 1))
          lead.push({
            spec: {
              path: own.spec.path,
              form: "object",
              idWritten: false,
              id: uniqueId(`${host}->${target.spec.id}`, taken, "#"),
              from: host,
              to: target.spec.id,
            },
            order: 0,
            default: false,
          });
      }
      lead.push(...drawn);
      for (const link of child.associations)
        if (!dropped.has(link.target) && !dropped.has(link.annotation)) {
          innerEdges.add(link.id);
          associations.push(link);
        }
      // Exit: the drawn steps that lead to the child's ends (the host, on a skip path), else
      // its sink steps, else its last step.
      const exits: Exit[] = [];
      for (const edge of child.next) {
        if (!isOwn(edge.spec.to, "end") || !dropped.has(edge.spec.to)) continue;
        const end = specOf.get(edge.spec.to);
        if (!dropped.has(edge.spec.from))
          exits.push({ from: edge.spec.from, via: edge, end });
        else if (isOwn(edge.spec.from, "start"))
          exits.push({ from: host, via: edge, end });
      }
      if (!exits.some((exit) => exit.from !== host)) {
        const left = new Set(drawn.map((e) => e.spec.from));
        const sinks = keptFlow.filter((s) => !left.has(s.spec.id));
        for (const s of sinks.length ? sinks : keptFlow.slice(-1))
          exits.push({ from: s.spec.id });
      }
      for (const edge of lead) innerEdges.add(edge.spec.id);
      hosts.set(host, { lead, exits, emitted: false });
    }
    const emitLead = (host: string) => {
      const found = hosts.get(host);
      if (!found || found.emitted) return;
      found.emitted = true;
      next.push(...found.lead);
    };
    const endNamed = (label: string | undefined, host: string, exit: Exit) =>
      exit.end !== undefined &&
      (same(label, exit.end.title) ||
        same(label, exit.end.id.slice(host.length + 1)));
    for (const edge of level.next) {
      const from = id(edge.spec.from);
      const own: ResolvedNext = prefix
        ? {
            ...edge,
            spec: {
              ...edge.spec,
              id: id(edge.spec.id),
              from,
              to: id(edge.spec.to),
              // A child's story numbers are not the host's walk-through.
              step: undefined,
            },
          }
        : edge;
      const host = hosts.get(from);
      if (!host || !host.exits.length) {
        next.push(own);
        continue;
      }
      emitLead(from);
      // Ends this host edge's label names; without one, every exit no other host edge claims.
      const named = host.exits.filter((exit) =>
        endNamed(own.spec.label, from, exit),
      );
      const claimed = new Set(
        level.next
          .filter((other) => id(other.spec.from) === from)
          .flatMap((other) =>
            host.exits.filter((exit) => endNamed(other.spec.label, from, exit)),
          ),
      );
      const unclaimed = host.exits.filter((exit) => !claimed.has(exit));
      const sources = named.length
        ? named
        : unclaimed.length
          ? unclaimed
          : host.exits;
      const seen = new Set<string>();
      let first = true;
      for (const exit of sources) {
        // Field by field: the child edge's, else the host edge's (all the host's when named).
        const via = named.length ? undefined : exit.via;
        const label = via?.spec.label ?? own.spec.label;
        const condition = via?.spec.condition ?? own.spec.condition;
        const protocolIdentity =
          own.spec.protocolRef !== undefined
            ? own.spec
            : (exit.via?.spec ?? own.spec);
        const protocol = protocolData({
          protocol:
            own.spec.protocolRef !== undefined
              ? own.spec.protocol
              : (own.spec.protocol ?? exit.via?.spec.protocol),
          protocolRef: protocolIdentity.protocolRef,
          protocolCatalog: protocolIdentity.protocolCatalog,
          protocolComponent: protocolIdentity.protocolComponent,
          secure: own.spec.secure ?? exit.via?.spec.secure,
        });
        const key = JSON.stringify([
          exit.from,
          label ?? "",
          condition ?? "",
          protocol,
        ]);
        if (seen.has(key)) continue;
        seen.add(key);
        const wantsDefault = via?.default === true || own.default;
        next.push({
          ...own,
          spec: {
            ...own.spec,
            ...protocol,
            id: first ? own.spec.id : uniqueId(own.spec.id, taken, "#"),
            from: exit.from,
            label,
            condition,
            step: first ? own.spec.step : undefined,
          },
          default: wantsDefault,
        });
        first = false;
      }
    }
    for (const host of hosts.keys()) emitLead(host);
    for (const link of level.associations)
      associations.push(
        prefix
          ? {
              ...link,
              id: linkIds.get(link)!,
              annotation: id(link.annotation),
              target: id(link.target),
            }
          : link,
      );
    return { steps, next, associations };
  };

  const out = splice(resolved, hooks?.chain ?? [], "", undefined, undefined);
  if (!marks.size) return untouched;
  // Dense orders again: imported entries sit right after their host. One default per source:
  // the first in order keeps it, so no wiring can give a step two default branches.
  const defaulted = new Set<string>();
  return {
    ...resolved,
    steps: out.steps.map((step, order) => ({ ...step, order })),
    next: out.next.map((edge, order) => {
      const first = edge.default && !defaulted.has(edge.spec.from);
      if (first) defaulted.add(edge.spec.from);
      return { ...edge, order, default: first };
    }),
    associations: out.associations.map((link, order) => ({ ...link, order })),
    marks,
    innerEdges,
    expansionIssues: issues,
  };
}

/**
 * The compiled scene marked from `expanded` (compile-process.ts calls it once, after building
 * the nodes and edges): an expanded subprocess gets `data.expanded`; an imported step
 * `data.expandedFrom` and `data.inner` (the read-only flag an architecture node imported from a
 * referenced diagram carries); an imported edge `data.inner`. Imported entries lose their
 * `origin`, as an architecture inner node has none: they are never selected in or written back
 * to the editor text. Mutates the arrays it is given (they are the compiler's own).
 */
export function markExpansion(
  nodes: { id: string; data?: Record<string, unknown> }[],
  edges: { id: string; data?: Record<string, unknown> }[],
  origin: Record<string, string>,
  expanded: Pick<ExpandedProcess, "marks" | "innerEdges">,
): void {
  if (!expanded.marks.size) return;
  nodes.forEach((node, index) => {
    const mark = expanded.marks.get(node.id);
    if (!mark) return;
    node.data = {
      ...node.data,
      ...(mark.expanded ? { expanded: true } : {}),
      ...(mark.expandedFrom !== undefined
        ? { expandedFrom: mark.expandedFrom, inner: true }
        : {}),
    };
    if (mark.expandedFrom !== undefined) delete origin[`nodes[${index}]`];
  });
  edges.forEach((edge, index) => {
    if (!expanded.innerEdges.has(edge.id)) return;
    edge.data = { ...edge.data, inner: true };
    delete origin[`edges[${index}]`];
  });
}
