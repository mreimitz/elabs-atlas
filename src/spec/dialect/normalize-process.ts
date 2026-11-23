/**
 * DG-94 — the process vocabulary of a `diagram: "2"`, `kind: process` file → `ProcessSpec`.
 * Structural checks, the next-edge sugar and id derivation; cross-references (lanes, phases,
 * next ends, annotation targets, duplicate ids, story targets) are `validate-process.ts`'s.
 * Called by `normalizeArch` with its own `check`, so issues and bad-key handling are exactly the
 * architecture vocabulary's; the record readers, the edge sugar and the id loop are the ones the
 * other kinds use (kind-shared.ts). React-free.
 *
 * A key that belongs to one step type (`gateway` on a gateway, `expand` on a subprocess, `at` on
 * an annotation) is `bad-step` on another type, and so is a `ws/` ref outside a subprocess or
 * `expand: true` without one; the AST never keeps such a value, so the compiler can trust it. A
 * step whose `type` is unknown was reported once (`not-in-enum`) and reads as a task; its
 * type-owned keys and a `ws/` ref are then left out without a second report.
 */
import { LANE_DEF, NEXT_DEF, PHASE_DEF, STEP_DEF } from "./definitions";
import { NEXT_ARROW_RE, refForm } from "./ids";
import { issue } from "./issues";
import {
  checkEdge,
  checkId,
  deriveEdgeIds,
  deriveIds,
  isRecord,
  pick,
  readProtocol,
  readRef,
  readSugarList,
  refTail,
  slugBase,
  written,
  type KindContext,
  type Rec,
} from "./kind-shared";
import { nearestName } from "./nearest-name";
import { indexPath, joinPath } from "./source-map";
import {
  DEFAULT_GATEWAY_KIND,
  DEFAULT_STEP_TYPE,
  STEP_TYPE_KEYS,
  STEP_TYPES,
  type GatewayKind,
  type ProcessSpec,
  type ProcLaneSpec,
  type ProcNextSpec,
  type ProcPhaseSpec,
  type ProcStepPosition,
  type ProcStepSpec,
  type StepType,
} from "./types";

/** `normalizeArch`'s checker context (kind-shared.ts). */
export type ProcessContext = KindContext;

// The label form is shown unquoted: `- "a -> b: label"` is one YAML string (kind-shared.ts says so).
const NEXT_SUGAR_HINT =
  'write "a -> b" between step ids, with an optional label after a colon (a -> b: label, unquoted); ids use letters, digits, "_" and "-"';

/** "a task", "an annotation": the step type with its article. */
const a = (word: string) => `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;

type Problem = { message: string; suggestion?: string };

/**
 * For a holder that takes catalog refs only (a step other than a subprocess): a rootless
 * ref gets this holder's own message, and a quick fix only when it is a catalog ref (badRef's
 * `ws/…` fix would be refused here). A ref with a root keeps badRef's message.
 */
const catalogOnly =
  (what: (ref: string, suggestion?: string) => string) =>
  (ref: string, problem: Problem): Problem => {
    if (refForm(ref) !== undefined) return problem;
    const suggestion =
      problem.suggestion !== undefined &&
      refForm(problem.suggestion) === "catalog"
        ? problem.suggestion
        : undefined;
    return {
      message: what(ref, suggestion),
      ...(suggestion !== undefined && { suggestion }),
    };
  };
const STEP_REF = catalogOnly(
  (ref, fix) =>
    `"${ref}" needs a root: write ${fix ? `"${fix}"` : "catalog/<vendor>/<folder>/…/<entry>"} for what this step is; only a subprocess opens a ws/… diagram.`,
);

type Entry =
  | { what: "lane"; spec: ProcLaneSpec }
  | { what: "phase"; spec: ProcPhaseSpec }
  | { what: "step"; spec: ProcStepSpec };

/** The numeric `x` and `y` of a written position (none for anything else). */
function coordinates(value: unknown): ProcStepPosition {
  if (!isRecord(value)) return {};
  return {
    ...(typeof value.x === "number" && { x: value.x }),
    ...(typeof value.y === "number" && { y: value.y }),
  };
}

/** What a derived id starts from (no ref and no title: the kind or the step type). */
function idBase({ what, spec }: Entry): string {
  const fallback = what === "step" ? (spec as ProcStepSpec).type : what;
  const ref = "ref" in spec ? spec.ref : undefined;
  return slugBase(ref ? refTail(ref) : (spec.title ?? ""), fallback, fallback);
}

/** `raw` is the whole root mapping; rejected root keys are never read here. */
export function normalizeProcess(raw: Rec, ctx: ProcessContext): ProcessSpec {
  const { check, issues } = ctx;
  const list = (key: string): readonly unknown[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
  const badId = (id: string, path: string) => checkId(issues, id, path);
  const readId = (rec: Rec, found: Set<string>, path: string) => {
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    return { path, id: id ?? "", idWritten: id !== undefined };
  };
  /** A ref is judged by its holder only when its grammar is right, so a mistake is reported once. */
  const isRefPath = (ref: string | undefined): ref is string =>
    ref !== undefined && ctx.badRef(ref) === null;
  const badStep = (path: string, key: string, message: string) =>
    issues.push(issue("bad-step", joinPath(path, key), message));

  // Lanes: who works where. A lane's ref names a persona or role in the catalog or, DG-115
  // (owner 2026-10-27), a workspace diagram the lane opens read-only.
  const lanes: ProcLaneSpec[] = [];
  list("lanes").forEach((entry, i) => {
    const path = indexPath("lanes", i);
    if (!isRecord(entry)) return; // already reported by the root definition
    // DG-116: a lane only opens its `ws/` diagram; `expand` there is reported, not drawn.
    const { expand: laneExpand, ...laneEntry } = entry;
    const found = check(LANE_DEF, laneEntry, path);
    if (laneExpand !== undefined)
      issues.push(
        issue(
          "expand-lane",
          joinPath(path, "expand"),
          'A lane only opens the diagram it names; "expand" does nothing here. To draw a diagram in place, give a subprocess step the ref and write "expand: true" there.',
        ),
      );
    const ref = readRef(ctx, laneEntry, found, path);
    const title = pick<string>(entry, "title", found);
    const icon = pick<string>(entry, "icon", found);
    lanes.push({
      ...readId(entry, found, path),
      ...(title !== undefined && { title }),
      ...(icon !== undefined && { icon }),
      ...(ref !== undefined && {
        ref,
        unwritten: (["title", "icon"] as const).filter(
          (key) => !written(entry, key),
        ),
      }),
    });
  });

  const phases: ProcPhaseSpec[] = [];
  list("phases").forEach((entry, i) => {
    const path = indexPath("phases", i);
    if (!isRecord(entry)) return;
    const found = check(PHASE_DEF, entry, path);
    const title = pick<string>(entry, "title", found);
    phases.push({
      ...readId(entry, found, path),
      ...(title !== undefined && { title }),
    });
  });

  const steps: ProcStepSpec[] = [];
  list("steps").forEach((entry, i) => {
    const path = indexPath("steps", i);
    if (!isRecord(entry)) return;
    const found = check(STEP_DEF, entry, path);
    // An unknown type is STEP_DEF's not-in-enum; give it the nearest type as a quick fix. The
    // step then reads as a task, and nothing that depends on its type is judged.
    const typeKnown = !found.has("type");
    if (!typeKnown && typeof entry.type === "string") {
      const near = nearestName(entry.type, STEP_TYPES);
      const at = issues.findIndex(
        (x) => x.path === joinPath(path, "type") && x.code === "not-in-enum",
      );
      const hit = issues[at];
      if (near && hit)
        issues[at] = {
          ...hit,
          message: `${hit.message} Did you mean "${near}"?`,
          suggestion: near,
        };
    }
    const type = pick<StepType>(entry, "type", found) ?? DEFAULT_STEP_TYPE;
    // Keys of one step type only (STEP_TYPE_KEYS); on another type the value is not read.
    if (typeKnown)
      for (const [key, owner] of Object.entries(STEP_TYPE_KEYS))
        if (written(entry, key) && type !== owner)
          badStep(
            path,
            key,
            `Only ${a(owner)} has "${key}"; this step is ${a(type)}. Write type: ${owner} or remove "${key}".`,
          );
    let ref = readRef(
      ctx,
      entry,
      found,
      path,
      type !== "subprocess" ? STEP_REF : undefined, // an unknown type reads as a task
    );
    if (
      ref !== undefined &&
      refForm(ref) === "diagram" &&
      type !== "subprocess"
    ) {
      if (typeKnown && isRefPath(ref))
        badStep(
          path,
          "ref",
          `Only a subprocess opens another diagram; this step is ${a(type)}. Write type: subprocess, or ref: catalog/… for what the step is.`,
        );
      ref = undefined;
    }
    let expand =
      type === "subprocess" ? pick<boolean>(entry, "expand", found) : undefined;
    if (expand === true && (ref === undefined || refForm(ref) !== "diagram")) {
      badStep(
        path,
        "expand",
        'expand: true draws a referenced process inline; write ref: ws/<folder>/<file name> beside it, or remove "expand".',
      );
      expand = undefined;
    }
    const gateway =
      type === "gateway"
        ? (pick<GatewayKind>(entry, "gateway", found) ?? DEFAULT_GATEWAY_KIND)
        : undefined;
    // Annotation targets keep their authored order and paths (repeats included), so an issue and
    // its quick fix land on the element written.
    const atPath = joinPath(path, "at");
    const rawAt =
      type === "annotation"
        ? pick<string | readonly string[]>(entry, "at", found)
        : undefined;
    const at =
      rawAt === undefined
        ? undefined
        : typeof rawAt === "string"
          ? [{ id: rawAt, path: atPath }]
          : rawAt.map((id, j) => ({ id, path: `${atPath}[${j}]` }));
    const title = pick<string>(entry, "title", found);
    const description = pick<string>(entry, "description", found);
    const icon = pick<string>(entry, "icon", found);
    const lane = pick<string>(entry, "lane", found);
    const phase = pick<string>(entry, "phase", found);
    // DG-94 P4c: a written `position` is kept with the coordinates it holds, even none, so going
    // back to auto finds and removes it (`writtenPositions`); a mapping without `x` or `y` places
    // nothing and is reported under layout: manual (under auto, position-without-manual is; no
    // value at all is already `wrong-type`).
    // `position:` with no value (YAML null) is written too (its `wrong-type` names it), so Auto
    // removes it.
    const rawPosition = entry.position;
    const position = "position" in entry ? coordinates(rawPosition) : undefined;
    if (
      raw.layout === "manual" &&
      isRecord(rawPosition) &&
      !("x" in rawPosition) &&
      !("y" in rawPosition)
    )
      issues.push(
        issue(
          "missing-prop",
          joinPath(path, "position"),
          '"position" needs x or y: where the step was dragged across its lane. Remove it to keep the automatic place.',
        ),
      );
    steps.push({
      ...(type === "annotation" && readProtocol(entry, found, path, issues)),
      ...readId(entry, found, path),
      type,
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(icon !== undefined && { icon }),
      ...(lane !== undefined && { lane }),
      ...(phase !== undefined && { phase }),
      ...(ref !== undefined && {
        ref,
        unwritten: (["title", "icon"] as const).filter(
          (key) => !written(entry, key),
        ),
      }),
      ...(expand === true && { expand: true as const }),
      ...(gateway !== undefined && { gateway }),
      ...(at !== undefined && { at }),
      ...(position !== undefined && { position }),
    });
  });

  // Next edges: `- a -> b`, `- a -> b: label | { …keys }`, or `- { from, to, … }`.
  const next: ProcNextSpec[] = [];
  for (const { path, form, rec } of readSugarList(list("next"), "next", ctx, {
    pattern: NEXT_ARROW_RE,
    fields: NEXT_DEF.fields,
    code: "bad-next",
    notSugar: (text) => `"${text}" is not a next edge; ${NEXT_SUGAR_HINT}.`,
    noun: "next-edge",
    labelOf: "edge",
  })) {
    const found = checkEdge(ctx, NEXT_DEF, rec, path);
    const from = pick<string>(rec, "from", found);
    const to = pick<string>(rec, "to", found);
    if (from === undefined || to === undefined) continue;
    if (form === "object") {
      badId(from, joinPath(path, "from"));
      badId(to, joinPath(path, "to"));
    }
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    const label = pick<string>(rec, "label", found);
    const condition = pick<string>(rec, "condition", found);
    const step = pick<number>(rec, "step", found);
    next.push({
      ...readProtocol(rec, found, path, issues),
      path,
      form,
      id: id ?? "",
      idWritten: id !== undefined,
      from,
      to,
      ...(label !== undefined && { label }),
      ...(condition !== undefined && { condition }),
      ...(pick<boolean>(rec, "default", found) === true && {
        default: true as const,
      }),
      ...(step !== undefined && { step }),
    });
  }

  // One id space: lanes, phases, steps and next edges. Derived entry ids go in the order lanes,
  // phases, steps and never take an authored id (an entry's or a next edge's); then the derived
  // edge ids step around every id.
  const entries: Entry[] = [
    ...lanes.map((spec): Entry => ({ what: "lane", spec })),
    ...phases.map((spec): Entry => ({ what: "phase", spec })),
    ...steps.map((spec): Entry => ({ what: "step", spec })),
  ];
  const taken = deriveIds(
    entries,
    (entry) => entry.spec,
    idBase,
    next.filter((edge) => edge.idWritten).map((edge) => edge.id),
  );
  deriveEdgeIds(next, taken);

  return { lanes, phases, steps, next };
}
