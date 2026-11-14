/**
 * DG-94 — cross-reference checks of a process file, and the one resolver of its references.
 * `resolveProcess` decides which lanes, phases, steps, next edges and annotation links are drawn,
 * and the lane and phase every drawn step sits in; `validateArch` reports its issues and
 * `compileProcess` reads its result, so the validator and the compiler can never disagree.
 * Structural checks (a key on the wrong step type, the next-edge sugar, derived ids) are
 * `normalize-process.ts`'s. Pure and React-free.
 */
import { PROC_ASSOCIATION_PREFIX } from "../flow-spec/process";
import { issue, type ArchIssue } from "./issues";
import { uniqueId } from "./kind-shared";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import type {
  ArchDiagram,
  ProcessSpec,
  ProcLaneSpec,
  ProcNextSpec,
  ProcPhaseSpec,
  ProcStepSpec,
} from "./types";

/** A step that is drawn, with the lane and phase it sits in. */
export interface ResolvedStep {
  spec: ProcStepSpec;
  /** 0-based position among the drawn steps, in authored order (dense: no gaps). */
  order: number;
  /**
   * The lane it sits in. Whenever a lane is drawn it is always set: the step's own lane, else (an
   * annotation with `at`) its first target's, else, when the lane is missing or unknown (both
   * reported), the first drawn lane. Without a drawn lane it is absent.
   */
  lane?: string;
  /** The phase, by the same rule over `phases`. */
  phase?: string;
}

/** A next edge that is drawn: both ends are drawn steps, neither an annotation. */
export interface ResolvedNext {
  spec: ProcNextSpec;
  /** 0-based position among the drawn next edges, in authored order (dense: no gaps). */
  order: number;
  /** `default: true`, only on the first such edge of its source (a second one was reported). */
  default: boolean;
}

/** One drawn annotation link: from an annotation to a step it names in `at`. */
export interface ResolvedAssociation {
  /**
   * `assoc:<annotation>-><step>`, with `#2`, `#3` added should that be taken by another id (only
   * an authored id already reported bad-id can contain ":"), so no two scene ids are equal.
   */
  id: string;
  annotation: string;
  target: string;
  /** Where the target is written (`steps[4].at`, `steps[4].at[1]`). */
  path: string;
  /** 0-based position among the links: annotations in authored order, then their `at` order. */
  order: number;
}

export interface ResolvedProcess {
  /** The first lane of each authored id, in authored order. */
  lanes: ProcLaneSpec[];
  phases: ProcPhaseSpec[];
  steps: ResolvedStep[];
  next: ResolvedNext[];
  associations: ResolvedAssociation[];
  issues: ArchIssue[];
}

const duplicate = (path: string, id: string) =>
  issue(
    "duplicate-id",
    joinPath(path, "id"),
    `The id "${id}" is used twice; ids must be unique.`,
  );

export function resolveProcess(process: ProcessSpec): ResolvedProcess {
  const issues: ArchIssue[] = [];
  // One id space: lanes, phases, steps, then next edges. A derived id never clashes (it is
  // de-duplicated against every authored one); two authored ids can, and the later entry is
  // not drawn.
  const kindOf = new Map<string, "lane" | "phase" | "step">();
  const keep = <T extends { path: string; id: string }>(
    items: readonly T[],
    what: "lane" | "phase" | "step",
  ): T[] =>
    items.filter((item) => {
      if (kindOf.has(item.id)) {
        issues.push(duplicate(item.path, item.id));
        return false;
      }
      kindOf.set(item.id, what);
      return true;
    });
  const lanes = keep(process.lanes, "lane");
  const phases = keep(process.phases, "phase");
  const steps = keep(process.steps, "step");
  const order = new Map(steps.map((s, i) => [s, i]));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const bands = {
    lane: {
      drawn: lanes.map((l) => l.id),
      declared: process.lanes.length > 0,
    },
    phase: {
      drawn: phases.map((p) => p.id),
      declared: process.phases.length > 0,
    },
  };

  /**
   * A step's lane (or phase): its own when that one is drawn, else the fallback after reporting
   * why. "Declared" means the file writes at least one lane (phase); "drawn" are those kept after
   * duplicate ids, which may be none.
   */
  const place = (
    step: ProcStepSpec,
    key: "lane" | "phase",
    inherited: string | undefined,
  ): string | undefined => {
    const { drawn, declared } = bands[key];
    const own = step[key];
    const plural = key === "lane" ? "lanes" : "phases";
    const code = key === "lane" ? "unknown-lane" : "unknown-phase";
    if (own !== undefined) {
      if (drawn.includes(own)) return own;
      const path = joinPath(step.path, key);
      if (!declared) {
        issues.push(
          issue(
            code,
            path,
            `This process declares no ${plural}; add "${plural}" or remove "${key}".`,
          ),
        );
        return undefined;
      }
      const other = kindOf.get(own);
      const near = other ? undefined : nearestName(own, drawn);
      const choices = drawn.length
        ? `; write one of the ${plural}: ${drawn.join(", ")}`
        : "";
      issues.push({
        ...issue(
          code,
          path,
          other && other !== key
            ? `"${own}" is a ${other}, not a ${key}${choices}.`
            : `No ${key} has the id "${own}".${near ? ` Did you mean "${near}"?` : ""}`,
        ),
        ...(near ? { suggestion: near } : {}),
      });
      return drawn[0];
    }
    if (drawn.length === 0) return undefined;
    if (inherited !== undefined) return inherited;
    issues.push(
      issue(
        "missing-prop",
        step.path,
        `With ${plural} declared, every step needs a "${key}"; write ${key}: ${drawn[0]}${drawn.length > 1 ? ` (or ${drawn.slice(1).join(", ")})` : ""}.`,
      ),
    );
    return drawn[0];
  };

  // Annotation targets: drawn steps other than annotations, at their authored paths. A target
  // named twice is linked once.
  const links: Omit<ResolvedAssociation, "id" | "order">[] = [];
  const targetsOf = new Map<ProcStepSpec, ProcStepSpec[]>();
  for (const step of steps) {
    if (step.at === undefined) continue;
    const found: ProcStepSpec[] = [];
    for (const { id, path } of step.at) {
      const target = byId.get(id);
      if (!target) {
        const near = nearestName(
          id,
          steps.filter((s) => s.type !== "annotation").map((s) => s.id),
        );
        issues.push({
          ...issue(
            "unknown-endpoint",
            path,
            `No step has the id "${id}".${near ? ` Did you mean "${near}"?` : ""}`,
          ),
          ...(near ? { suggestion: near } : {}),
        });
        continue;
      }
      if (target.type === "annotation") {
        issues.push(
          issue(
            "bad-annotation",
            path,
            `"${id}" is an annotation; an annotation explains a step, not another annotation.`,
          ),
        );
        continue;
      }
      if (found.includes(target)) continue;
      found.push(target);
      links.push({ annotation: step.id, target: id, path });
    }
    targetsOf.set(step, found);
  }

  // Lanes and phases: every other step first, so an annotation can follow its first target.
  const placed = new Map<ProcStepSpec, ResolvedStep>();
  const resolveStep = (step: ProcStepSpec) => {
    const target = targetsOf.get(step)?.[0];
    const anchor = target ? placed.get(target) : undefined;
    placed.set(step, {
      spec: step,
      order: order.get(step) ?? 0,
      ...withValue("lane", place(step, "lane", anchor?.lane)),
      ...withValue("phase", place(step, "phase", anchor?.phase)),
    });
  };
  steps.filter((s) => s.type !== "annotation").forEach(resolveStep);
  steps.filter((s) => s.type === "annotation").forEach(resolveStep);
  const resolvedSteps = steps.map((s) => placed.get(s)!);

  // Next edges join two drawn steps; an annotation takes part through `at`, never an edge.
  const next: ResolvedNext[] = [];
  const edgeIds = new Set<string>();
  const defaults = new Set<string>();
  const stepIds = steps.map((s) => s.id);
  process.next.forEach((edge) => {
    if (edge.idWritten && (kindOf.has(edge.id) || edgeIds.has(edge.id))) {
      issues.push(duplicate(edge.path, edge.id));
      return;
    }
    edgeIds.add(edge.id);
    let ok = true;
    for (const end of ["from", "to"] as const) {
      const id = edge[end];
      const path = joinPath(edge.path, end);
      const step = byId.get(id);
      if (step?.type === "annotation") {
        ok = false;
        issues.push(
          issue(
            "bad-next",
            path,
            `"${id}" is an annotation; it is not part of the flow. Name the step it explains in its "at" instead.`,
          ),
        );
      } else if (!step) {
        ok = false;
        const other = kindOf.get(id);
        const near = other ? undefined : nearestName(id, stepIds);
        issues.push(
          other
            ? issue(
                "bad-next",
                path,
                `"${id}" is a ${other}; next edges join steps.`,
              )
            : {
                ...issue(
                  "unknown-endpoint",
                  path,
                  `No step has the id "${id}".${near ? ` Did you mean "${near}"?` : ""}`,
                ),
                ...(near ? { suggestion: near } : {}),
              },
        );
      }
    }
    if (!ok) return;
    const from = byId.get(edge.from)!;
    const to = byId.get(edge.to)!;
    if (to.type === "start")
      issues.push(
        issue(
          "terminal-flow",
          joinPath(edge.path, "to"),
          `"${to.id}" is a start step: the flow begins there, so nothing leads into it. Point this edge at another step, or make "${to.id}" an event.`,
        ),
      );
    if (from.type === "end")
      issues.push(
        issue(
          "terminal-flow",
          joinPath(edge.path, "from"),
          `"${from.id}" is an end step: the flow finishes there, so nothing leaves it. Start this edge at another step, or make "${from.id}" an event.`,
        ),
      );
    let isDefault = edge.default === true;
    if (isDefault && defaults.has(edge.from)) {
      issues.push(
        issue(
          "bad-next",
          joinPath(edge.path, "default"),
          `"${edge.from}" already has a default branch; only one edge from a step can be the default.`,
        ),
      );
      isDefault = false;
    }
    if (isDefault) defaults.add(edge.from);
    next.push({ spec: edge, order: next.length, default: isDefault });
  });

  // A decision branches: fewer than two drawn edges out of it is a warning.
  const outgoing = new Map<string, number>();
  for (const { spec } of next)
    outgoing.set(spec.from, (outgoing.get(spec.from) ?? 0) + 1);
  for (const step of steps) {
    if (step.type !== "decision") continue;
    const count = outgoing.get(step.id) ?? 0;
    if (count < 2)
      issues.push(
        issue(
          "decision-branches",
          joinPath(step.path, "type"),
          `A decision branches, but "${step.id}" has ${count === 0 ? "no" : "one"} outgoing next edge; add at least two (Yes and No, say) or make it a task.`,
        ),
      );
  }

  // Association ids step around every drawn id, so no two scene ids are ever equal.
  const taken = new Set([...kindOf.keys(), ...next.map((n) => n.spec.id)]);
  const associations: ResolvedAssociation[] = links.map((link, order) => ({
    id: uniqueId(
      `${PROC_ASSOCIATION_PREFIX}${link.annotation}->${link.target}`,
      taken,
      "#",
    ),
    ...link,
    order,
  }));

  return {
    lanes,
    phases,
    steps: resolvedSteps,
    next,
    associations,
    issues,
  };
}

function withValue<K extends string>(
  key: K,
  value: string | undefined,
): Partial<Record<K, string>> {
  return value === undefined
    ? {}
    : ({ [key]: value } as Partial<Record<K, string>>);
}

/** Ids, icons, steps, notes and story targets of a process AST, plus `resolveProcess`. */
export function validateProcess(
  ast: ArchDiagram,
  process: ProcessSpec,
  iconNames: ReadonlySet<string>,
): ArchIssue[] {
  const resolved = resolveProcess(process);
  const out: ArchIssue[] = [...resolved.issues];

  // Authored icons (a catalog ref's icon is the catalog's own and is not checked here).
  const items: {
    path: string;
    icon?: string;
    unwritten?: readonly string[];
    what: string;
  }[] = [
    ...resolved.lanes.map((l) => ({ ...l, what: "lane" })),
    ...resolved.steps.map(({ spec }) => ({ ...spec, what: "step" })),
  ];
  for (const item of items) {
    if (item.icon === undefined || iconNames.has(item.icon)) continue;
    if (item.unwritten?.includes("icon")) continue;
    const suggestion = nearestName(item.icon, iconNames);
    out.push({
      ...issue(
        "unknown-icon",
        joinPath(item.path, "icon"),
        `No icon named "${item.icon}"; the ${item.what} is drawn without it.` +
          (suggestion ? ` Did you mean "${suggestion}"?` : ""),
      ),
      ...(suggestion ? { suggestion } : {}),
    });
  }

  // DG-94 P4c: a step position is read only under layout: manual, as a node's (validate.ts).
  if (ast.layout !== "manual")
    for (const step of process.steps)
      if (step.position)
        out.push(
          issue(
            "position-without-manual",
            joinPath(step.path, "position"),
            `"position:" is only read under "layout: manual"; remove it or set "layout: manual".`,
          ),
        );

  // Story order: `step:` numbers a walkthrough over next edges, as over flows and messages.
  const numbered = new Map<number, string>();
  for (const { spec } of resolved.next) {
    if (spec.step === undefined) continue;
    const first = numbered.get(spec.step);
    if (first !== undefined)
      out.push(
        issue(
          "duplicate-step",
          joinPath(spec.path, "step"),
          `"step: ${spec.step}" is also used by "${first}"; steps number a walkthrough and should be unique.`,
        ),
      );
    else numbered.set(spec.step, `${spec.from} -> ${spec.to}`);
  }

  // Notes attach to a step or a lane; a story names lanes, phases, steps and next edges.
  const attachable = new Set([
    ...resolved.lanes.map((l) => l.id),
    ...resolved.steps.map((s) => s.spec.id),
  ]);
  const targets = new Set([
    ...attachable,
    ...resolved.phases.map((p) => p.id),
    ...resolved.next.map((n) => n.spec.id),
  ]);
  ast.notes.forEach((note) => {
    if (!attachable.has(note.at))
      out.push(
        issue(
          "unknown-note-target",
          joinPath(note.path, "at"),
          `No step or lane has the id "${note.at}".`,
        ),
      );
  });
  for (const step of ast.story?.steps ?? []) {
    step.targets.forEach((target, j) => {
      if (!targets.has(target))
        out.push(
          issue(
            "unknown-story-target",
            `${joinPath(step.path, "targets")}[${j}]`,
            `No lane, phase, step or next edge has the id "${target}"; a process story targets their ids.`,
          ),
        );
    });
    for (const callout of step.callouts)
      if (!attachable.has(callout.at))
        out.push(
          issue(
            "unknown-story-target",
            joinPath(callout.path, "at"),
            `No step or lane has the id "${callout.at}".`,
          ),
        );
  }
  return out;
}
