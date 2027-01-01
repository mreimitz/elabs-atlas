import { selectionIssues } from "../../style/resolve-style";
import type { StyleSelection } from "../../style/types";
/** Plain YAML value → normalized ArchDiagram + structural issues. Sugar is expanded here. React-free. */
import { validateProps, type SpecIssue } from "../../compat/definition";
import {
  FLOW_DEF,
  NODE_DEF,
  REGION_DEF, // DG-610
  ROOT_DEF,
  TILE_DEF, // DG-610
  ROOT_DEF_MARKETECTURE,
  ROOT_DEF_PROCESS,
  ROOT_DEF_SEQUENCE,
  ROOT_DEF_TREE,
  ROOT_DEF_ERD,
  ROOT_DEF_V2,
  STYLE_DEF,
  ZONE_DEF,
} from "./definitions";
import { readProtocolRef } from "./kind-shared";
import { readLinks } from "./element-links"; // DG-286
import { normalizeSequence } from "./normalize-sequence";
import { normalizeMarketecture } from "./normalize-marketecture";
import { normalizeProcess } from "./normalize-process";
import { normalizeTree } from "./normalize-tree";
import { normalizeErd } from "./normalize-erd";
import { normalizeIllustration } from "./normalize-illustration"; // DG-174
import { ROOT_DEF_ILLUSTRATION } from "./illustration-definitions"; // DG-174
import {
  ARROW_DIRECTION,
  ARROW_RE,
  CATALOG_REF_ROOT,
  ID_RE,
  REF_RE,
  SEGMENT_RE,
  WORKSPACE_REF_ROOT,
  refForm,
} from "./ids";
import {
  ACTIVE_DIALECT_ALIASES,
  readAliasedKeys,
  readStyleSelection,
  type DialectAliases,
} from "./aliases"; // DG-354
import { isArchIssueCode, issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { readBrand } from "../brand-rules.mjs"; // DG-610
import { FILL_KEYS, readFill, refineFillIssue } from "./fill-names"; // DG-415
import { aliasPaths, indexPath, joinPath, type SourceMap } from "./source-map";
import {
  AUTHORING_READ_VERSIONS,
  DEFAULT_PROCESS_DIRECTION,
  DEFAULT_TREE_DIRECTION,
  DIAGRAM_KINDS,
  DIALECT_VERSION,
  IMPLEMENTED_KINDS,
  isSuppliedKeyWritten,
  KIND_DIALECT_VERSION,
  NOT_FOR_KIND,
  OWN_KEYS,
  SUPPLIED_KEYS,
  STORY_STEP_ID_RE, // DG-137
  type ArchDiagram,
  type ArchFlowSpec,
  type ArchNodeSpec,
  type ArchStyleSpec,
  type ArchStorySpec,
  type ArchZoneSpec,
  type AuthoringDialectVersion,
  type DiagramKind,
  type NodeStatus,
  type NodeAudience,
  type NodeArtifact,
  type ZoneNotes,
  type LabelMode,
  type Emphasis,
  type LabelPlacement,
  type NodeStage,
  type ZonePeers,
  type ZoneStages,
  type OverviewHint, // DG-234
  type ZoneFlow,
  MAX_STAGES,
  type FlowAnimation, // DG-243
  type FlowFrequency, // DG-243
} from "./types";

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys named in a message are syntax: straight-quoted, so the Problems list sets them as code. */
const quoteAll = (keys: readonly string[]) =>
  keys.map((k) => `"${k}"`).join(", ");

/** Keys only a zone has / only a node has — derived from the definitions so they never drift. */
const ZONE_ONLY = Object.keys(ZONE_DEF.fields).filter(
  (k) => !(k in NODE_DEF.fields),
);
const NODE_ONLY = Object.keys(NODE_DEF.fields).filter(
  (k) => !(k in ZONE_DEF.fields),
);

export interface NormalizeResult {
  ast: ArchDiagram | null;
  issues: ArchIssue[];
}

/**
 * ui SpecIssue → ArchIssue. Our severity table wins (unknown-prop becomes a warning).
 * validateProps also emits "not-an-object" (validate.ts L214) → wrong-type here;
 * "deprecated-prop" cannot occur (no field is deprecated).
 */
function fromDefinition(found: readonly SpecIssue[]): ArchIssue[] {
  return found.map((i) =>
    issue(isArchIssueCode(i.code) ? i.code : "wrong-type", i.path, i.message),
  );
}

/** Top-level keys under `base` that carry an error (their values are not copied into the AST). */
function badKeys(found: readonly ArchIssue[], base: string): Set<string> {
  const out = new Set<string>();
  const prefix = base ? `${base}.` : "";
  for (const i of found) {
    if (i.severity !== "error" || !i.path.startsWith(prefix)) continue;
    const key = i.path.slice(prefix.length).split(/[.[]/)[0];
    if (key) out.add(key);
  }
  return out;
}

function pick<T>(rec: Rec, key: string, bad: Set<string>): T | undefined {
  return bad.has(key) || rec[key] === undefined || rec[key] === null
    ? undefined
    : (rec[key] as T);
}

/** DG-119 B: `{ labelMode }` when written and valid, else nothing (the AST keeps no undefined key). */
function labelModeOf(rec: Rec, bad: Set<string>): { labelMode?: LabelMode } {
  const labelMode = pick<LabelMode>(rec, "labelMode", bad);
  return labelMode !== undefined ? { labelMode } : {};
}

/**
 * DG-122 C: `{ acts }` when written: the lists as written, or `[]` (acts off, no inference) when
 * the schema rejected the value — the author wrote acts, so the story never stands in for them.
 */
function actsOf(
  rec: Rec,
  bad: Set<string>,
): { acts?: readonly (readonly string[])[] } {
  if (rec.acts === undefined || rec.acts === null) return {};
  const acts = pick<readonly (readonly string[])[]>(rec, "acts", bad);
  return { acts: acts ?? [] };
}

/** DG-233: root `{ stages }` when written and valid, else nothing. */
function rootStagesOf(rec: Rec, bad: Set<string>): { stages?: ZoneStages } {
  const stages = pick<ZoneStages>(rec, "stages", bad);
  return stages !== undefined ? { stages } : {};
}

/** DG-234: root `{ overview }` when written and valid (only its written keys), else nothing. */
function rootOverviewOf(
  rec: Rec,
  bad: Set<string>,
): { overview?: OverviewHint } {
  const raw = pick<OverviewHint>(rec, "overview", bad);
  if (raw === undefined || raw === null || typeof raw !== "object") return {};
  return {
    overview: {
      ...(Array.isArray(raw.fold) && { fold: [...raw.fold] }),
      ...(typeof raw.focal === "string" && { focal: raw.focal }),
    },
  };
}

/** DG-231: `{ emphasis }` when written and valid, else nothing. */
function emphasisOf(rec: Rec, bad: Set<string>): { emphasis?: Emphasis } {
  const emphasis = pick<Emphasis>(rec, "emphasis", bad);
  return emphasis !== undefined ? { emphasis } : {};
}

/** DG-610: the boxes whose fills take a custom colour off brand, as in the v2 schema. */
const CUSTOM_FILL_DEFS: ReadonlySet<unknown> = new Set([
  ZONE_DEF,
  NODE_DEF,
  REGION_DEF,
  TILE_DEF,
]);

/** DG-415: `{ fill, outline }` when written and valid, else nothing. */
function fillOf(
  rec: Rec,
  bad: Set<string>,
): { fill?: string; outline?: "solid" | "dashed" } {
  const fill = readFill(pick<string>(rec, "fill", bad)); // DG-610
  const outline = pick<"solid" | "dashed">(rec, "outline", bad);
  return {
    ...(fill !== undefined && { fill }),
    ...(outline !== undefined && { outline }),
  };
}

/** DG-243: every kind but architecture reports a flow's motion keys as `not-for-kind`. */
const NOT_ARCHITECTURE_KINDS = DIAGRAM_KINDS.filter(
  (kind) => kind !== "architecture",
);

/**
 * DG-243: `{ animation, frequency }` when written and valid, else nothing. The older
 * `animated` stands in for `animation` when only it is written: true is continuous, false none.
 */
function flowMotionOf(
  rec: Rec,
  bad: Set<string>,
): Pick<ArchFlowSpec, "animation" | "frequency"> {
  const written = pick<FlowAnimation>(rec, "animation", bad);
  const animated = pick<boolean>(rec, "animated", bad);
  const animation =
    written ??
    (animated === undefined ? undefined : animated ? "continuous" : "none");
  const frequency = pick<FlowFrequency>(rec, "frequency", bad);
  return {
    ...(animation !== undefined && { animation }),
    ...(frequency !== undefined && { frequency }),
  };
}

/** DG-316: `{ shareLabel }` when written and valid, else nothing. */
function shareLabelOf(rec: Rec, bad: Set<string>): { shareLabel?: boolean } {
  const shareLabel = pick<boolean>(rec, "shareLabel", bad);
  return shareLabel !== undefined ? { shareLabel } : {};
}

/** DG-119 D: `{ labelPlacement }` when written and valid, else nothing. */
function labelPlacementOf(
  rec: Rec,
  bad: Set<string>,
): { labelPlacement?: LabelPlacement } {
  const labelPlacement = pick<LabelPlacement>(rec, "labelPlacement", bad);
  return labelPlacement !== undefined ? { labelPlacement } : {};
}

/** DG-236: `{ artifacts, replicas }` when written and valid, else nothing (the AST keeps no undefined key). */
function deploymentOf(
  rec: Rec,
  bad: Set<string>,
): { artifacts?: readonly NodeArtifact[]; replicas?: number } {
  const artifacts = pick<readonly NodeArtifact[]>(rec, "artifacts", bad);
  const replicas = pick<number>(rec, "replicas", bad);
  return {
    ...(artifacts !== undefined && { artifacts }),
    ...(replicas !== undefined && { replicas }),
  };
}

/** DG-120 C: `{ stage }` when written and valid, else nothing (the AST keeps no undefined key). */
function stageOf(rec: Rec, bad: Set<string>): { stage?: NodeStage } {
  const stage = pick<NodeStage>(rec, "stage", bad);
  return stage !== undefined ? { stage } : {};
}

/**
 * DG-120 C: the union check says only "must be a list, or a whole number"; name what is wrong
 * with a written `stages` (zone) or `stage` (node) instead.
 */
function stageShape(rec: unknown, path: string, found: ArchIssue): ArchIssue {
  if (found.code !== "wrong-type" || !isRecord(rec)) return found;
  const key =
    found.path === joinPath(path, "stages")
      ? "stages"
      : found.path === joinPath(path, "stage")
        ? "stage"
        : undefined;
  if (!key) return found;
  const value = rec[key];
  const range = `a whole number from 1 to ${MAX_STAGES}`;
  const message =
    key === "stages"
      ? Array.isArray(value)
        ? value.length === 0
          ? `"stages" lists no stage; write at least one stage name, or a count (${range}).`
          : value.length > MAX_STAGES
            ? `"stages" lists ${value.length} stages; at most ${MAX_STAGES} are allowed.`
            : '"stages" is a list of stage names: every entry must be non-empty text (quote a number, e.g. "2").'
        : typeof value === "number"
          ? `"stages: ${value}" is not a stage count; write ${range}, or a list of stage names.`
          : `"stages" is a list of stage names or a count (${range}).`
      : typeof value === "number"
        ? `"stage: ${value}" is not a stage column; write ${range}, or a stage name.`
        : typeof value === "string"
          ? '"stage" is empty; write a column number from 1, or a stage name.'
          : `"stage" is a column number (${range}) or a stage name.`;
  return { ...found, message };
}

/** The old shelf-only root (`workspace/README.md` rule 1, before the amendment). */
const COMPONENTS_ROOT = "components";
/** `<vendor>/<name>`, lowercase-kebab both sides — the shape of a catalog ref missing its root. */
const VENDOR_NAME_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

// DG-26 — why a `ref:` is not a reference path; null when it is one (ids.ts REF_RE). Each wrong
// shape gets its own reason, and a suggestion where the fix is unambiguous (maintainer ruling
// 2026-09-27).
function badRef(ref: string): { message: string; suggestion?: string } | null {
  if (REF_RE.test(ref)) return null;

  const form = refForm(ref);
  if (form === "diagram") {
    // The root is right ("ws"); a segment, or the lack of one, is not. One message per cause
    // (review round 0 F4), the first bad segment wins.
    const rest =
      ref === WORKSPACE_REF_ROOT
        ? ""
        : ref.slice(WORKSPACE_REF_ROOT.length + 1);
    if (rest === "") {
      return {
        message: `"${ref}" needs at least one folder or file after "ws": ws/<folder>/…/<file name>.`,
      };
    }
    const segments = rest.split("/");
    const badIndex = segments.findIndex((segment) => !SEGMENT_RE.test(segment));
    const bad = badIndex === -1 ? undefined : segments[badIndex];
    // review round 1 F2/F3 (verify-r1) — only the first segment after "ws" is the trash
    // folder; the same name deeper in the path is an ordinary (reserved-prefix) segment.
    if (bad === "_trash" && badIndex === 0) {
      return {
        message: `"${ref}" is in the trash; restore the diagram before referencing it.`,
      };
    }
    if (bad === undefined || bad === "" || bad.trim() === "") {
      return {
        message: `"${ref}" has an empty or blank folder/file name; a reference cannot skip a segment.`,
      };
    }
    if (bad === "." || bad === "..") {
      return {
        message: `"${ref}" has a "${bad}" segment; a reference names an exact path, never "." or "..".`,
      };
    }
    // review round 1 F3 (verify-r1) / F2 (review-r1) — a leading/trailing space is the real
    // cause; name it instead of falling through to the generic "bad character" message.
    if (bad !== bad.trim()) {
      return {
        message: `"${ref}" names "${bad}", which starts or ends with a space; the workspace trims names.`,
      };
    }
    if (bad.startsWith("_")) {
      return {
        message: `"${ref}" names "${bad}", which starts with "_" (reserved, like _trash); a reference cannot use it.`,
      };
    }
    if (bad.startsWith(".")) {
      return {
        message: `"${ref}" names "${bad}", which starts with "." (hidden); a reference cannot use it.`,
      };
    }
    // Escape control characters in the full path as well as naming the rejected character.
    const shown = Array.from(ref, (char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127
        ? `\\u${code.toString(16).padStart(4, "0")}`
        : char;
    }).join("");
    const character = bad.includes("\\")
      ? "a backslash"
      : "a control character";
    return {
      message: `"${shown}" contains ${character}; the workspace does not accept it in a name.`,
    };
  }
  if (form === "catalog") {
    const lower = ref.toLowerCase();
    return {
      message: `"${ref}" is not a valid catalog reference: write catalog/<vendor>/<folder>/…/<entry>, lowercase (catalog/aws/databases/rds).`,
      ...(lower !== ref && REF_RE.test(lower) && { suggestion: lower }),
    };
  }

  // No recognized root. The common old and mistaken forms get their own hint.
  if (ref === "workspace" || ref.startsWith("workspace/")) {
    const suggestion = `${WORKSPACE_REF_ROOT}${ref.slice("workspace".length)}`;
    return {
      message: `"workspace" is not a reference root; the diagram form starts with "ws": write "${suggestion}".`,
      suggestion,
    };
  }
  if (ref === COMPONENTS_ROOT || ref.startsWith(`${COMPONENTS_ROOT}/`)) {
    const suggestion = `${WORKSPACE_REF_ROOT}/${ref}`;
    return {
      message: `"${ref}" needs a root: write "${suggestion}" for a diagram, or "${CATALOG_REF_ROOT}/<pack>/<entry>" for a catalog item.`,
      suggestion,
    };
  }
  if (VENDOR_NAME_RE.test(ref)) {
    const suggestion = `${CATALOG_REF_ROOT}/${ref}`;
    return {
      message: `"${ref}" needs a root: write "${suggestion}" for a catalog item, or "${WORKSPACE_REF_ROOT}/${ref}" for a diagram.`,
      suggestion,
    };
  }
  return {
    message: `"${ref}" needs a root: catalog/<vendor>/<folder>/…/<entry> for a catalog item, or ws/<folder>/…/<file name> for another diagram.`,
  };
}
// end DG-26

/** The keys a definition has (its own fields and its groups'). */
function definitionKeys(def: {
  fields: Record<string, unknown>;
  groups: readonly { fields: Record<string, unknown> }[];
}): Set<string> {
  const keys = new Set(Object.keys(def.fields));
  for (const group of def.groups)
    for (const key of Object.keys(group.fields)) keys.add(key);
  return keys;
}

/** `path` with its first key under `base` renamed back to the key as written. */
function writtenPath(
  path: string,
  base: string,
  renamed: ReadonlyMap<string, string>,
): string {
  const prefix = base ? `${base}.` : "";
  if (!path.startsWith(prefix)) return path;
  const rest = path.slice(prefix.length);
  const key = rest.split(/[.[]/)[0] ?? "";
  const written = renamed.get(key);
  return written === undefined
    ? path
    : `${prefix}${written}${rest.slice(key.length)}`;
}

/** An issue found on the canonical key, located and worded with the key as written. */
function writtenIssue<I extends { path: string; message: string }>(
  issue: I,
  base: string,
  renamed: ReadonlyMap<string, string>,
): I {
  const path = writtenPath(issue.path, base, renamed);
  if (path === issue.path) return issue;
  return {
    ...issue,
    path,
    // Only the quoted path (`"entities[0].hints"`); other words of the message stay.
    message: issue.message.split(`"${issue.path}"`).join(`"${path}"`),
  };
}

/** DG-416: the kinds that draw `style.canvas`. */
const CANVAS_KINDS: readonly DiagramKind[] = ["architecture", "marketecture"];
/** A style selection without its `canvas` entry; nothing left is no selection. */
function withoutCanvas(
  style: StyleSelection | undefined,
): StyleSelection | undefined {
  if (!style) return style;
  const { canvas: _canvas, ...rest } = style;
  return Object.keys(rest).length ? rest : undefined;
}

/**
 * `options.aliases`: the dialect alias tables to read with (aliases.ts); the active pack's by
 * default. A key the pack spells otherwise is checked as its canonical key and reported, read
 * and located as written; the source text is never rewritten.
 */
export function normalizeArch(
  written: unknown,
  map: SourceMap,
  options: { aliases?: DialectAliases } = {},
): NormalizeResult {
  const aliases = options.aliases ?? ACTIVE_DIALECT_ALIASES;
  // DG-354: a style profile written by its canonical id or another spelling of it reads as the
  // pack's spelling (`readStyleSelection`), so both check and compile alike; the text stays.
  const style =
    isRecord(written) && isRecord(written.style)
      ? readStyleSelection(written.style, aliases)
      : undefined;
  const raw =
    isRecord(written) && style !== undefined && style !== written.style
      ? { ...written, style }
      : written;
  if (!isRecord(raw) || !("diagram" in raw)) {
    return {
      ast: null,
      issues: [
        issue(
          "not-a-diagram",
          "",
          'This is not an architecture diagram: the file needs a top-level "diagram" key set to "1".',
        ),
      ],
    };
  }
  const version = String(raw.diagram); // DG-26
  // DG-91: local authoring reads v2 as well (types.ts AUTHORING_READ_VERSIONS). The message
  // below stays the pre-D1 text byte for byte: the managed engine shares it.
  if (!(AUTHORING_READ_VERSIONS as readonly string[]).includes(version)) {
    return {
      ast: null,
      issues: [
        issue(
          "unsupported-version",
          "diagram",
          `Dialect ${JSON.stringify(version)} is not supported; this app reads dialects "0" and "1".`,
        ),
      ],
    };
  }

  const issues: ArchIssue[] = [];
  const brand = readBrand(raw); // DG-610
  // DG-26 — a leftover `use:` key (the pre-amendment draft's key) is not just "not a prop":
  // point straight at `ref:` and, when the old value looks like a workspace path, suggest it.
  const useHint = (rec: unknown, path: string, i: ArchIssue): ArchIssue => {
    if (
      i.code !== "unknown-prop" ||
      !isRecord(rec) ||
      i.path !== joinPath(path, "use")
    )
      return i;
    const old = rec.use;
    // review round 0 F6 — `suggestion` replaces the VALUE at the issue's own path (the "use"
    // key); fixing this means writing a different KEY ("ref"), which a value-only suggestion
    // cannot express, so the concrete fix is folded into the message instead.
    const hint =
      typeof old === "string" ? ` Try: ref: ${WORKSPACE_REF_ROOT}/${old}` : "";
    return {
      ...i,
      message:
        '"use" is now "ref": write ref: ws/<folder>/…/<file name> for another diagram, or ' +
        `ref: catalog/<vendor>/<folder>/…/<entry> for a catalog item.${hint}`,
    };
  };
  const check = (
    def: Parameters<typeof validateProps>[0],
    rec: unknown,
    path: string,
  ) => {
    // DG-354: a pack spelling of one of the definition's keys is checked as that key.
    const { rec: read, renamed } = isRecord(rec)
      ? readAliasedKeys(rec, definitionKeys(def), aliases)
      : { rec, renamed: new Map<string, string>() };
    const found = notForKindEmphasis(
      fromDefinition(validateProps(def, read, { path }).issues).map((i) =>
        stageShape(
          rec,
          path,
          useHint(
            rec,
            path,
            renamed.size === 0 ? i : writtenIssue(i, path, renamed),
          ),
        ),
      ),
      rec,
      path,
    ).flatMap((i) => fillIssue(def, i, read, path) ?? []);
    issues.push(...found);
    return badKeys(found, path);
  };
  // DG-415: a wrong `fill`/`titleFill` names the nearest fill, or says a colour is not a fill.
  // DG-610: off brand, null for an accepted custom colour, which is no issue; only on the boxes
  // that take one.
  const fillIssue = (
    def: Parameters<typeof validateProps>[0],
    i: ArchIssue,
    rec: unknown,
    path: string,
  ): ArchIssue | null => {
    if (i.code !== "not-in-enum" || !isRecord(rec)) return i;
    const key = [...FILL_KEYS].find((k) => i.path === joinPath(path, k));
    if (key === undefined) return i;
    return refineFillIssue(
      i,
      rec[key],
      CUSTOM_FILL_DEFS.has(def) ? brand.state : undefined,
    );
  };
  // DG-231: `emphasis: focal` is an architecture key; DG-236: so are `artifacts` and `replicas`.
  // The kinds without their own copy of them report them on their elements (a process step, a
  // participant, an entity, a tree node) as `not-for-kind`, not as unknown props. marketecture
  // and illustration read their own `emphasis`.
  const notForKindEmphasis = (
    found: ArchIssue[],
    rec: unknown,
    path: string,
  ): ArchIssue[] => {
    if (!isRecord(rec)) return found;
    const elementKind = String(raw.kind);
    // DG-243: a flow's `animation` and `frequency` are architecture keys; every other kind
    // (marketecture and illustration included) reports them on its elements.
    const keys = [
      ...(["process", "sequence", "erd", "tree"].includes(elementKind)
        ? ["emphasis", "artifacts", "replicas", "fill", "outline"] // DG-415: fill, outline
        : []),
      ...((NOT_ARCHITECTURE_KINDS as readonly string[]).includes(elementKind)
        ? ["animation", "frequency"]
        : []),
    ];
    let out = found;
    for (const key of keys) {
      if (!Object.hasOwn(rec, key)) continue;
      const at = joinPath(path, key);
      out = [
        ...out.filter((i) => !(i.code === "unknown-prop" && i.path === at)),
        issue(
          "not-for-kind",
          at,
          `"${key}" does not apply to ${/^[aeiou]/.test(String(raw.kind)) ? "an" : "a"} ${String(raw.kind)} diagram; remove it.`,
        ),
      ];
    }
    return out;
  };

  // DG-91 — only a `diagram: "2"` file reads `kind` (ROOT_DEF_V2). A v0/v1 file is checked with
  // the v1 ROOT_DEF exactly as before, so a root `kind` there stays an unknown-prop warning.
  const v2 = version === KIND_DIALECT_VERSION;
  // DG-92: a sequence file adds its vocabulary to the v2 root (ROOT_DEF_SEQUENCE).
  const sequenceFile = v2 && raw.kind === "sequence";
  // DG-93: a marketecture file adds its vocabulary to the v2 root (ROOT_DEF_MARKETECTURE).
  const marketectureFile = v2 && raw.kind === "marketecture";
  // DG-94: a process file adds its vocabulary to the v2 root (ROOT_DEF_PROCESS).
  const processFile = v2 && raw.kind === "process";
  // DG-96: a tree file reads `nodes` in the tree shape and adds its vocabulary (ROOT_DEF_TREE).
  const treeFile = v2 && raw.kind === "tree";
  // DG-95: an erd file adds its vocabulary to the v2 root (ROOT_DEF_ERD).
  const erdFile = v2 && raw.kind === "erd";
  // DG-174: an illustration file adds its vocabulary to the v2 root (ROOT_DEF_ILLUSTRATION).
  const illustrationFile = v2 && raw.kind === "illustration";
  const rootBad = check(
    sequenceFile
      ? ROOT_DEF_SEQUENCE
      : marketectureFile
        ? ROOT_DEF_MARKETECTURE
        : processFile
          ? ROOT_DEF_PROCESS
          : treeFile
            ? ROOT_DEF_TREE
            : erdFile
              ? ROOT_DEF_ERD
              : illustrationFile
                ? ROOT_DEF_ILLUSTRATION
                : v2
                  ? ROOT_DEF_V2
                  : ROOT_DEF,
    raw,
    "",
  );
  // DG-610: `brand` is a key of every dialect version (the v1 definition, and so its schema, does
  // not list it), and a wrong line gets one error that names the accepted spelling.
  const brandKeys = [
    "brand",
    ...(brand.state === "invalid" ? [brand.key] : []),
  ];
  const other = issues.filter(
    (i) =>
      !brandKeys.some((key) => i.path === key || i.path.startsWith(`${key}.`)),
  );
  issues.splice(0, issues.length, ...other);
  if (brand.state === "invalid")
    issues.push({
      ...issue("not-in-enum", brand.key, brand.message),
      ...(brand.suggestion && { suggestion: brand.suggestion }),
    });
  // An unknown value is ROOT_DEF_V2's not-in-enum; give it the nearest kind as a quick fix. A
  // valid kind rejects the root keys NOT_FOR_KIND lists (their values are not read) and, until
  // its own item ships, says that it is drawn from the shared keys only.
  const kind = v2 ? pick<DiagramKind>(raw, "kind", rootBad) : undefined;
  if (v2 && rootBad.has("kind") && typeof raw.kind === "string") {
    const near = nearestName(raw.kind, DIAGRAM_KINDS);
    const at = issues.findIndex(
      (i) => i.path === "kind" && i.code === "not-in-enum",
    );
    const found = issues[at];
    if (near && found)
      issues[at] = {
        ...found,
        message: `${found.message} Did you mean "${near}"?`,
        suggestion: near,
      };
  }
  // DG-92: a rejected key is not read at all (lists included, which are otherwise read item by
  // item past an error). Only a v2 file with a kind can reject a key.
  const rejected = new Set<string>();
  if (kind !== undefined) {
    for (const key of NOT_FOR_KIND[kind]) {
      if (!Object.hasOwn(raw, key)) continue;
      rootBad.add(key);
      rejected.add(key);
      issues.push(
        issue(
          "not-for-kind",
          key,
          `"${key}" does not apply to ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} diagram; remove it.`,
        ),
      );
    }
    if (!IMPLEMENTED_KINDS.includes(kind))
      issues.push(
        issue(
          "kind-not-implemented",
          "kind",
          `The ${kind} kind is not implemented yet; this diagram is drawn from its shared keys as an architecture diagram.`,
        ),
      );
  }
  // end DG-91
  if (
    !rootBad.has("documentation") &&
    typeof raw.documentation === "string" &&
    new TextEncoder().encode(raw.documentation).length > 100_000
  ) {
    rootBad.add("documentation");
    issues.push(
      issue(
        "out-of-range",
        "documentation",
        "Documentation must be at most 100000 UTF-8 bytes.",
      ),
    );
  }
  if ("style" in raw) {
    for (const problem of selectionIssues(raw.style, ["style"])) {
      issues.push(
        issue("invalid-style", problem.path.join("."), problem.message),
      );
    }
  }
  // DG-416: `style.canvas` is drawn by architecture and marketecture only; another kind reports
  // it (as a root key NOT_FOR_KIND lists) and does not read it.
  const canvasForeign =
    kind !== undefined &&
    !CANVAS_KINDS.includes(kind) &&
    isRecord(raw.style) &&
    Object.hasOwn(raw.style, "canvas");
  if (canvasForeign)
    issues.push(
      issue(
        "not-for-kind",
        "style.canvas",
        `"style.canvas" does not apply to ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} diagram; remove it.`,
      ),
    );
  // Lists are read item by item even when one item is bad, so one typo does not
  // turn every flow into unknown-endpoint. Bad items were reported by ROOT_DEF.
  // DG-96: a key a kind reads in its own shape (OWN_KEYS: a tree's `nodes`) is its normalizer's.
  const own: readonly string[] = kind !== undefined ? OWN_KEYS[kind] : [];
  const list = (key: string): readonly unknown[] => {
    const value = raw[key];
    return Array.isArray(value) && !rejected.has(key) && !own.includes(key)
      ? value
      : [];
  };
  const zones: ArchZoneSpec[] = [];
  const nodes: ArchNodeSpec[] = [];

  const readEntry = (
    entry: unknown,
    path: string,
    forced: "zone" | "node" | undefined,
    nestParent?: string,
  ) => {
    if (!isRecord(entry)) return; // already reported by the enclosing array's field
    let kind = forced;
    if (!kind) {
      const z = ZONE_ONLY.filter((k) => k in entry);
      const n = NODE_ONLY.filter((k) => k in entry);
      if (z.length > 0 && n.length > 0) {
        issues.push(
          issue(
            "ambiguous-entry",
            path,
            `This entry mixes zone keys (${quoteAll(z)}) and node keys (${quoteAll(n)}); split it into a zone and a node.`,
          ),
        );
        return;
      }
      kind = z.length > 0 ? "zone" : "node";
    }
    // DG-26 — `ref` is a node key; a forced zone (top-level `zones:`) cannot carry one.
    if (kind === "zone" && "ref" in entry) {
      issues.push(
        issue(
          "ambiguous-entry",
          path,
          '"ref" makes this entry a node; move it to "nodes:" or into a zone\'s "children".',
        ),
      );
      return;
    }
    // end DG-26
    const bad = check(kind === "zone" ? ZONE_DEF : NODE_DEF, entry, path);
    const id = pick<string>(entry, "id", bad);
    if (id === undefined) return;
    if (!ID_RE.test(id)) {
      issues.push(
        issue(
          "bad-id",
          joinPath(path, "id"),
          `"${id}" is not a valid id: use letters, digits, "_" and "-", starting with a letter or "_".`,
        ),
      );
    }
    const declared = pick<string>(entry, "parent", bad);
    if (
      nestParent !== undefined &&
      declared !== undefined &&
      declared !== nestParent
    ) {
      issues.push(
        issue(
          "parent-conflict",
          joinPath(path, "parent"),
          `"${id}" is nested in "${nestParent}" but says "parent: ${declared}"; remove one of the two.`,
        ),
      );
    }
    const parent = nestParent ?? declared;
    const audience = pick<NodeAudience>(entry, "audience", bad);
    const links = readLinks(pick<readonly unknown[]>(entry, "links", bad)); // DG-286
    const common = {
      path,
      id,
      layoutRole: pick<import("./types").LayoutRole>(entry, "layoutRole", bad),
      supports: pick<readonly string[]>(entry, "supports", bad),
      ...(parent !== undefined && { parent }),
      title: pick<string>(entry, "title", bad) ?? id,
      subtitle: pick<string>(entry, "subtitle", bad),
      description: pick<string>(entry, "description", bad),
      icon: pick<string>(entry, "icon", bad),
      ...(pick<string>(entry, "art", bad) !== undefined && {
        art: pick<string>(entry, "art", bad),
      }),
      class: pick<readonly string[]>(entry, "class", bad),
      position: pick<{ x: number; y: number }>(entry, "position", bad),
      docs: pick<string>(entry, "docs", bad), // DG-26
      // DG-286: only when written (the kind baselines snapshot the AST's keys).
      ...(links !== undefined && { links }),
      status: pick<NodeStatus>(entry, "status", bad), // DG-26
      // DG-138: only when written (the kind baselines snapshot the AST's keys).
      ...(audience !== undefined && { audience }),
    };
    if (kind === "zone") {
      if (
        pick(entry, "align", bad) !== undefined &&
        pick(entry, "arrangement", bad) === undefined
      )
        issues.push(
          issue(
            "missing-prop",
            joinPath(path, "arrangement"),
            '"align" requires an explicit "arrangement": sequence or parallel.',
          ),
        );
      const size = pick<{ width: number; height: number }>(entry, "size", bad);
      const notes = pick<ZoneNotes>(entry, "notes", bad); // DG-118 C
      const peers = pick<ZonePeers>(entry, "peers", bad); // DG-120 C
      const stages = pick<ZoneStages>(entry, "stages", bad); // DG-120 C
      const flow = pick<ZoneFlow>(entry, "flow", bad); // DG-122
      const crosscut = pick<import("./types").CrosscutPlacement>(
        entry,
        "crosscut",
        bad,
      ); // DG-232
      const badge = pick<string>(entry, "badge", bad);
      zones.push({
        ...common,
        kind: pick(entry, "kind", bad) ?? "generic",
        owner: pick(entry, "owner", bad),
        provider: pick(entry, "provider", bad),
        role: pick(entry, "role", bad),
        arrangement: pick(entry, "arrangement", bad),
        align: pick(entry, "align", bad),
        collapsed: pick<boolean>(entry, "collapsed", bad) ?? false,
        direction: pick(entry, "direction", bad),
        ...(size !== undefined && { size }), // only when written: the kind baselines snapshot the AST's keys
        ...(notes !== undefined && { notes }),
        ...(peers !== undefined && { peers }),
        ...(stages !== undefined && { stages }),
        ...stageOf(entry, bad), // DG-233: a top-level zone's root stage column
        ...emphasisOf(entry, bad), // DG-231
        ...fillOf(entry, bad), // DG-415
        ...(flow !== undefined && { flow }),
        ...(badge !== undefined && { badge }),
        ...(crosscut !== undefined && { crosscut }),
      });
      const children = pick<readonly unknown[]>(entry, "children", bad) ?? [];
      children.forEach((child, j) =>
        readEntry(
          child,
          indexPath(joinPath(path, "children"), j),
          undefined,
          id,
        ),
      );
    } else {
      // DG-26
      const ref = pick<string>(entry, "ref", bad);
      const refProblem = ref !== undefined ? badRef(ref) : null;
      if (refProblem) {
        const found = issue(
          "bad-ref",
          joinPath(path, "ref"),
          refProblem.message,
        );
        issues.push(
          refProblem.suggestion
            ? { ...found, suggestion: refProblem.suggestion }
            : found,
        );
      }
      // end DG-26
      nodes.push({
        ...common,
        type: pick(entry, "type", bad) ?? "service",
        variant: pick(entry, "variant", bad),
        badges: pick(entry, "badges", bad),
        ...deploymentOf(entry, bad), // DG-236
        tone: pick(entry, "tone", bad),
        href: pick(entry, "href", bad),
        text: pick(entry, "text", bad),
        // DG-26
        ...(ref !== undefined && {
          ref,
          // `isSuppliedKeyWritten` (types.ts) decides what "unwritten" means here: YAML null
          // (`title:` with no value) is unwritten, same as the key's absence; an explicit
          // `""` is a written override that draws nothing, the same as `badges: []` (§2.2,
          // dialect-v1.md).
          unwritten: SUPPLIED_KEYS.filter(
            (k) => !isSuppliedKeyWritten(entry, k),
          ),
        }),
        expand: pick<boolean>(entry, "expand", bad),
        // end DG-26
        ...stageOf(entry, bad), // DG-120 C
        ...emphasisOf(entry, bad), // DG-231
        ...fillOf(entry, bad), // DG-415
      });
    }
  };

  list("zones").forEach((z, i) => readEntry(z, indexPath("zones", i), "zone"));
  list("nodes").forEach((n, i) => readEntry(n, indexPath("nodes", i), "node"));

  const flows: ArchFlowSpec[] = [];
  list("flows").forEach((item, i) => {
    const path = indexPath("flows", i);
    const badFlow = (message: string) =>
      issues.push(issue("bad-flow", path, message));
    const endsFrom = (
      source: string,
      sourceKeyPath: string,
      fromKey: boolean,
    ) => {
      const m = ARROW_RE.exec(source);
      if (!m) return null;
      const range = (fromKey ? map.keys : map.values).get(sourceKeyPath);
      if (range && m.indices) {
        const quoted = map.text[range[0]] === '"' || map.text[range[0]] === "'";
        const base = range[0] + (quoted ? 1 : 0);
        const f = m.indices[1];
        const t = m.indices[3];
        if (f)
          map.values.set(joinPath(path, "from"), [base + f[0], base + f[1]]);
        if (t) map.values.set(joinPath(path, "to"), [base + t[0], base + t[1]]);
      }
      return {
        from: m[1] as string,
        to: m[3] as string,
        direction: ARROW_DIRECTION[m[2] as keyof typeof ARROW_DIRECTION],
      };
    };

    let rec: Rec;
    let form: ArchFlowSpec["form"];
    if (typeof item === "string") {
      const ends = endsFrom(item, path, false);
      if (!ends)
        return badFlow(
          `Flow "${item}" is not "a -> b"; ids use letters, digits, "_" and "-", and "." only after the id of a node whose ref is a diagram.`,
        );
      rec = ends;
      form = "string";
    } else if (isRecord(item)) {
      const keys = Object.keys(item);
      const only = keys.length === 1 ? keys[0] : undefined;
      if (only !== undefined && !(only in FLOW_DEF.fields)) {
        const keyPath = joinPath(path, only);
        const ends = endsFrom(only, keyPath, true);
        if (!ends)
          return badFlow(
            `Flow "${only}" is not "a -> b"; ids use letters, digits, "_" and "-", and "." only after the id of a node whose ref is a diagram.`,
          );
        const value = item[only];
        if (isRecord(value)) {
          if ("from" in value || "to" in value || "direction" in value) {
            return badFlow(
              `The shorthand "${only}" already names both ends; remove "from", "to" and "direction" from its value.`,
            );
          }
          aliasPaths(map, keyPath, path);
          rec = { ...value, ...ends };
        } else if (value === null) {
          rec = ends;
        } else if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          const r = map.values.get(keyPath);
          if (r) map.values.set(joinPath(path, "label"), r);
          rec = { ...ends, label: String(value) };
        } else {
          return badFlow(
            `The value of "${only}" must be a label or a mapping of flow keys.`,
          );
        }
        form = "shorthand";
      } else {
        rec = item;
        form = "object";
      }
    } else {
      return; // not a string or mapping: ROOT_DEF already reported wrong-type here
    }

    const bad = check(FLOW_DEF, rec, path);
    const from = pick<string>(rec, "from", bad);
    const to = pick<string>(rec, "to", bad);
    if (from === undefined || to === undefined) return;
    const protocolRef = readProtocolRef(rec, bad, path, issues);
    flows.push({
      path,
      form,
      from,
      to,
      direction: pick(rec, "direction", bad) ?? "forward",
      kind: pick(rec, "kind", bad) ?? "data",
      animated: pick<boolean>(rec, "animated", bad) ?? false,
      ...flowMotionOf(rec, bad), // DG-243
      label: pick(rec, "label", bad),
      style: pick(rec, "style", bad),
      secure: pick(rec, "secure", bad),
      layoutRole: pick(rec, "layoutRole", bad),
      ...labelModeOf(rec, bad), // DG-119 B
      ...labelPlacementOf(rec, bad), // DG-119 D
      ...shareLabelOf(rec, bad), // DG-316
      ...emphasisOf(rec, bad), // DG-231
      protocol: pick(rec, "protocol", bad),
      ...(protocolRef !== undefined && { protocolRef }),
      schedule: pick(rec, "schedule", bad),
      step: pick(rec, "step", bad),
      class: pick(rec, "class", bad),
    });
  });

  const styles: Record<string, ArchStyleSpec> = {};
  const rawStyles = isRecord(raw.styles) ? raw.styles : {};
  for (const [name, value] of Object.entries(rawStyles)) {
    const bad = check(STYLE_DEF, value, joinPath("styles", name));
    if (!isRecord(value)) continue;
    styles[name] = {
      tone: pick(value, "tone", bad),
      badge: pick(value, "badge", bad),
    };
  }

  // DG-92: a sequence file's notes are the sequence shape (participants, side, after).
  const sequence =
    kind === "sequence"
      ? normalizeSequence(raw, { check, issues, map, badRef })
      : undefined;
  // DG-93: a marketecture file's regions and arrows.
  const marketecture =
    kind === "marketecture"
      ? normalizeMarketecture(raw, { check, issues, map, badRef })
      : undefined;
  // DG-94: a process file's lanes, phases, steps and next edges.
  const process =
    kind === "process"
      ? normalizeProcess(raw, { check, issues, map, badRef })
      : undefined;
  // DG-96: a tree file's nested nodes and cross links.
  const tree =
    kind === "tree"
      ? normalizeTree(raw, { check, issues, map, badRef })
      : undefined;
  // DG-95: an erd file's schemas, entities, views and relations.
  const erd =
    kind === "erd"
      ? normalizeErd(raw, { check, issues, map, badRef, aliases })
      : undefined;
  // DG-174: an illustration file's placed elements and arrows.
  const illustration =
    kind === "illustration"
      ? normalizeIllustration(raw, { check, issues, map, badRef })
      : undefined;
  const notes = sequence
    ? []
    : list("notes").flatMap((n, i) =>
        isRecord(n) && typeof n.at === "string" && typeof n.text === "string"
          ? [{ path: indexPath("notes", i), at: n.at, text: n.text }]
          : [],
      );

  // Reject the whole malformed story rather than silently playing a partial sequence.
  // Keep explicit presence so an invalid or deliberately empty story cannot fall back to flow steps.
  let story: ArchStorySpec | undefined;
  if (Object.hasOwn(raw, "story")) {
    story = { steps: [] };
    if (
      !rootBad.has("story") &&
      isRecord(raw.story) &&
      Array.isArray(raw.story.steps)
    ) {
      const before = issues.length;
      const nonblank = (value: string, path: string) => {
        if (!value.trim())
          issues.push(issue("out-of-range", path, "Use a nonblank string."));
      };
      // DG-137: a step id follows its grammar and is unique in the story.
      const stepIds = new Set<string>();
      const steps = raw.story.steps.map((value, index) => {
        const item = value as Rec;
        const path = `story.steps[${index}]`;
        nonblank(item.title as string, `${path}.title`);
        const id = item.id as string | undefined;
        if (id !== undefined && !STORY_STEP_ID_RE.test(id))
          issues.push(
            issue(
              "bad-id",
              `${path}.id`,
              `"${id}" is not a valid step id: use "st-" and 3 to 8 lowercase letters or digits, as in "st-2m1".`,
            ),
          );
        else if (id !== undefined && stepIds.has(id))
          issues.push(
            issue(
              "duplicate-id",
              `${path}.id`,
              `The step id "${id}" is used twice; step ids must be unique in the story.`,
            ),
          );
        else if (id !== undefined) stepIds.add(id);
        (item.targets as string[]).forEach((target, at) =>
          nonblank(target, `${path}.targets[${at}]`),
        );
        const duration = (item.duration as number | undefined) ?? 8;
        if (!Number.isFinite(duration))
          issues.push(
            issue(
              "out-of-range",
              `${path}.duration`,
              "Duration must be finite, from 1 to 300 seconds.",
            ),
          );
        return {
          path,
          ...(id !== undefined && { id }), // DG-137: absent unless written
          title: item.title as string,
          targets: item.targets as string[],
          text: item.text as string | undefined,
          duration,
          callouts: ((item.callouts as Rec[] | undefined) ?? []).map(
            (callout, at) => {
              const childPath = `${path}.callouts[${at}]`;
              nonblank(callout.at as string, `${childPath}.at`);
              nonblank(callout.text as string, `${childPath}.text`);
              return {
                path: childPath,
                at: callout.at as string,
                text: callout.text as string,
              };
            },
          ),
        };
      });
      story = {
        autoplay: raw.story.autoplay as boolean | undefined,
        steps: issues.length === before ? steps : [],
      };
    }
  }

  return {
    ast: {
      version: DIALECT_VERSION,
      sourceVersion: version as AuthoringDialectVersion, // DG-26
      ...(kind !== undefined && { kind }), // DG-91: absent unless written
      title: pick(raw, "title", rootBad),
      description: pick(raw, "description", rootBad), // DG-68
      documentation: pick(raw, "documentation", rootBad),
      // DG-94: a process flows top to bottom unless it says otherwise; DG-96: so does a tree.
      direction:
        pick(raw, "direction", rootBad) ??
        (process
          ? DEFAULT_PROCESS_DIRECTION
          : tree
            ? DEFAULT_TREE_DIRECTION
            : "LR"),
      nodeStyle: pick(raw, "nodeStyle", rootBad) ?? "icon",
      theme: pick(raw, "theme", rootBad),
      ...(brand.state === "off" && { brand: "off" as const }), // DG-610: absent on brand
      style: canvasForeign
        ? withoutCanvas(pick(raw, "style", rootBad))
        : pick(raw, "style", rootBad),
      // DG-417: a marketecture's map of fills to labels is its sheet key (`marketecture.legend`);
      // the canvas legend reads it as auto, as an absent legend.
      legend:
        (isRecord(raw.legend) && kind === "marketecture"
          ? undefined
          : pick(raw, "legend", rootBad)) ?? "auto",
      layout: pick(raw, "layout", rootBad) ?? "auto",
      ...labelModeOf(raw, rootBad), // DG-119 B
      ...labelPlacementOf(raw, rootBad), // DG-119 D
      // DG-122 C: a kind that rejects `acts` (NOT_FOR_KIND) never reads it.
      ...(rejected.has("acts") ? {} : actsOf(raw, rootBad)),
      // DG-233: likewise `stages` (architecture only).
      ...(rejected.has("stages") ? {} : rootStagesOf(raw, rootBad)),
      // DG-234: likewise `overview` (architecture only).
      ...(rejected.has("overview") ? {} : rootOverviewOf(raw, rootBad)),
      zones,
      nodes,
      flows,
      styles,
      notes,
      // DG-26
      component: pick(raw, "component", rootBad),
      story,
      visual: pick(raw, "visual", rootBad),
      // end DG-26
      ...(sequence && { sequence }), // DG-92: absent unless kind: sequence
      ...(marketecture && { marketecture }), // DG-93: absent unless kind: marketecture
      ...(process && { process }), // DG-94: absent unless kind: process
      ...(tree && { tree }), // DG-96: absent unless kind: tree
      ...(erd && { erd }), // DG-95: absent unless kind: erd
      ...(illustration && { illustration }), // DG-174: absent unless kind: illustration
    },
    issues,
  };
}
