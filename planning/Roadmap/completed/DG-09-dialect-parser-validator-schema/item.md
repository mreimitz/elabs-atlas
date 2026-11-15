---
type: "Roadmap Item"
title: "Dialect v0 parser (yaml, positions kept), validator with line/col issues, JSON Schema"
description: "Dialect v0 parser (yaml, positions kept), validator with line/col issues, JSON Schema"
tags: ["roadmap","DG-09","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2–3 days)"
depends_on: ["DG-01","DG-04"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D1, D11, D12, §4; docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md §3.2, §4.4; apps/diagram/docs/verified-apis.md → yaml (DG-09), ui/definition (DG-09)"
---


# DG-09 Dialect parser, validator, schema

Read `docs/verified-apis.md` → **yaml (DG-09)**, **ui/definition (DG-09)** and **ui**, then plan §4 (L71–159) in full. Plan §4 is the dialect and is binding: this item implements it as written and changes nothing in it. Where §4 is silent, this item picks one reading and lists it under **Open questions for the orchestrator** — implement the reading given here, do not invent another.

Every code block below was typechecked with the app's compiler settings, linted with the app's ESLint config, formatted with the repo's Prettier config, audited with `brand-ui audit --strict` (0 findings) and run against all 34 fixtures in Node and in Chromium (Vite 6.4.3) on 2026-09-26. **Type the files in exactly as given.** Everything under `src/spec/` stays React-free: it is the P4 candidate for `flow/spec`.

## Finding

- **`yaml` 2.9.1** (already in the pnpm store at `node_modules/.pnpm/yaml@2.9.1`; no package depends on it yet). Paths below are under `node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/dist/`:
  - `public-api.d.ts:21` — `parseDocument(source, options?: ParseOptions & DocumentOptions & SchemaOptions)` returns `Document.Parsed`.
  - `options.d.ts:31` `lineCounter?: LineCounter` · `:37` `prettyErrors?: boolean` · `:63` `uniqueKeys?` (default true → duplicate keys become an error with code `DUPLICATE_KEY`).
  - `parse/line-counter.d.ts:6-22` — `LineCounter.linePos(offset) → { line, col }`, both **1-based**: the numbering Monaco markers use (DG-12).
  - `errors.d.ts:2` — the `ErrorCode` union (`DUPLICATE_KEY`, `MISSING_CHAR`, `TAG_RESOLVE_FAILED`, `TAB_AS_INDENT`, `MULTIPLE_DOCS`, …); `errors.d.ts:7-14` — `YAMLError { name, code, message, pos: [number, number], linePos? }`.
  - `doc/Document.d.ts:30` `errors: YAMLError[]` · `:42` `warnings: YAMLWarning[]` (an unknown tag such as `!shout` is a **warning**, `TAG_RESOLVE_FAILED`).
  - `nodes/Node.d.ts:19-20` — `Range = [start, value-end, node-end]`; this item uses `[start, value-end]` so a value's range never swallows a trailing comment.
  - `nodes/identity.d.ts:15-20` — `isAlias`, `isMap`, `isScalar`, `isSeq`; `nodes/Alias.d.ts:26` — `alias.resolve(doc)`.
- **ui definition base** — `@elabs-ai/components-ui/definition` (`packages/ui/package.json:27-30`, publish entry `:48-51`), React-free by test (`packages/ui/src/lib/definition/purity.test.ts:36`). **Decision: use it** for every entity's field map — one source for the field checks (`validateProps`) and the schema fragments (`toJsonSchema`). Hand-write only what it cannot express, each spot tagged `// P4: library gap — …`:
  - `field.ts:23-33` — `FieldKind` is a closed set with no recursive/`$ref` kind (zone `children:`), no map-of kind (`styles:`), and `field.ts:85-88` — `StringFieldOptions` has `min`/`max` but no `pattern` (ids, the `a -> b` shorthand).
  - `field.ts:50-52` — `appliesWhen` only names a sibling field, and `generate/json-schema.ts` never emits it (0 occurrences) → "`position` only under `layout: manual`" (plan L158) is written by hand as `if`/`then`/`else`.
  - `generate/json-schema.ts:133` — `toJsonSchema` puts `$schema` + `title` on every result; `:138` sets `additionalProperties: false` → `$defs` fragments strip `$schema`/`title` (no fragment mode).
  - `validate.ts:202` — `validateProps(def, input, { path })` never throws; codes `out-of-range` (L93), `wrong-type` (L99), `not-in-enum` (L130), `unknown-prop` (L142, L173, L261), `missing-prop` (L160, L271), `not-an-object` (L214), `deprecated-prop` (L234, L247). `options.path` prefixes every issue path.
  - `issues.ts:11` — `SpecIssueSeverity = "error" | "warning"` (no `"info"`); `issues.ts:14-22` — `SpecIssue { path, code, message, severity? }`.
  - `lib/status-tone.ts:12` — `STATUS_TONES` = the five tones; `statusGroup.fields.status.values` (`groups/status.ts:22-31`) is that tuple.
- **SpecPlayground compatibility** — `packages/ui/src/components/spec-playground/spec-playground.tsx:31-37`: `SpecPlaygroundError { path, code, message }`. `ArchIssue` is a structural superset (`+ severity`, `+ range`), so an `ArchIssue[]` can be passed as is.
- **Vite 6.4.3** (`apps/diagram/node_modules/vite`):
  - `types/importGlob.d.ts:69-75` — `import.meta.glob<M>(glob: string | string[], options: { eager: true, … }): Record<string, M>`; options `eager` (L16), `import` (L20), `query` (L24). `{ query: "?raw", import: "default", eager: true }` gives each file's text, synchronously.
  - Those types come from `vite/client` (`client.d.ts:1` → `types/importMeta.d.ts:30`). `apps/diagram/tsconfig.json:6` sets `types: ["react", "react-dom"]`, so a `/// <reference types="vite/client" />` file is needed.
  - `dist/node/index.d.ts:4118-4126` — `runnerImport<T>(moduleId, inlineConfig?) → Promise<{ module: T, dependencies }>` (`@experimental`, exported at L4226): runs a `.ts` module from a plain `.mjs` script with **no new dependency** (used by `scripts/build-schema.mjs` and the step 9 check).
  - `dist/node/chunks/dep-Dm0c1Wj2.js:37456` — importing a file under `public/` from JS logs "Assets in public directory cannot be imported from JavaScript" as a `logger.warn` and serves it anyway. DG-04 step 5 imports `public/icons/index.json` the same way; the warning is expected.
- **App state on main @ e3d2b7d3** — `src/app.tsx:25-41` (DG-02 shell) has no hash router. DG-04 (`#icons`), DG-05 (`#nodes`), DG-06 (`#zones`) and DG-07 (`#edges`) each add a hash route; whichever lands first defines the pattern (step 11).
- **Formatting gate** — `.github/workflows/ci.yml:49` runs `pnpm format:check` = `prettier --check .` (root `package.json:20`). Prettier cannot parse broken YAML, so the two fixtures that are not valid YAML end in **`.yaml.txt`**; the generated schema is written through Prettier (`schema:build`).
- **Lint** — `packages/eslint-config/base.js:32-35`: `@typescript-eslint/no-unused-vars` ignores names starting with `_` (the `_schema`/`_title` destructuring in `schema.ts`).

## Design (binding)

- Pipeline: `text → parseArchYaml (parse.ts) → normalizeArch (normalize.ts) → validateArch (validate.ts)`; `checkArchYaml(text, iconNames)` (index.ts) runs all three, attaches a range to every issue and sorts by position.
- AST (`types.ts`): `zones` and `nodes` are **flat lists in document pre-order**; nesting under `children:` becomes `parent`. Zones and nodes share **one id space**. Every entry keeps `path` (its address in the text, e.g. `zones[0].children[1]`); issues use the same paths.
- Top-level `zones:` entries are always zones, top-level `nodes:` entries are always nodes. Inside `children:` an entry is a **zone** if it has any zone-only key (`kind`, `owner`, `provider`, `collapsed`, `direction`, `children`), else a **node**; both kinds of key → `ambiguous-entry`.
- Flows have three written forms, recorded in `form`: `- a -> b` (string), `- a -> b: <label | { flow keys }>` (shorthand) and `- { from, to, … }` (object). `a <- b` = `from: a, to: b, direction: back`; `a <-> b` = `direction: both`.
- Ranges: 1-based `line`/`col` for start and end, plus `offset`. An issue points at the **value** at its path, except `unknown-prop` and `position-without-manual`, which point at the **key**. A path with no range of its own falls back to its nearest ancestor.
- `validate.ts` is pure and takes `iconNames: ReadonlySet<string>`; the caller builds the set (no JSON import under `src/spec/`). Icon packs for `provider:` are the prefixes of those names.

## Steps

### 1. Dependency and script

```sh
pnpm --filter @elabs-ai/diagram add yaml@^2.9.1
```

Then add to `apps/diagram/package.json` → `scripts` (after `lint:local`):

```json
"schema:build": "node scripts/build-schema.mjs && prettier --write schema/arch-diagram.v0.schema.json",
```

`prettier` is the root dev dependency; pnpm puts the root `node_modules/.bin` on the script's `PATH`. Turbo has no `schema:build` task, so it stays off CI.

**Check:** `git status --short` shows only `apps/diagram/package.json` and `pnpm-lock.yaml`; `grep '"yaml"' apps/diagram/package.json` prints `"yaml": "^2.9.1"`.

### 2. `src/vite-env.d.ts` (skip if the file already exists with this line)

```ts
/// <reference types="vite/client" />
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local` exit 0.

### 3. `src/spec/dialect/types.ts` and `src/spec/dialect/ids.ts`

`types.ts`:

```ts
/**
 * Dialect v0 vocabulary and the normalized AST. React-free, dependency-free.
 */

export const DIALECT_VERSION = "0";

export const DIRECTIONS = ["LR", "TB"] as const;
export const NODE_STYLES = ["icon", "card"] as const;
export const LAYOUT_MODES = ["auto", "manual"] as const;
export const LEGEND_MODES = ["auto", "none"] as const;
export const LEGEND_PARTS = ["owners", "providers", "edges"] as const;
export const NODE_TYPES = ["service", "actor", "datastore", "queue", "external", "note"] as const;
export const ZONE_KINDS = [
  "cloud-account",
  "region",
  "vnet",
  "subnet",
  "cluster",
  "on-prem",
  "datacenter",
  "trust-boundary",
  "generic",
] as const;
export const ZONE_OWNERS = ["customer", "saas", "hosted", "partner"] as const;
export const FLOW_KINDS = ["data", "request", "access", "control", "network"] as const;
export const FLOW_STYLES = ["solid", "dashed", "dotted"] as const;
export const FLOW_SECURE = ["tls", "vpn", "private-link", "sso", "none"] as const;
export const FLOW_DIRECTIONS = ["forward", "back", "both"] as const;

export type Direction = (typeof DIRECTIONS)[number];
export type NodeStyle = (typeof NODE_STYLES)[number];
export type LayoutMode = (typeof LAYOUT_MODES)[number];
export type LegendPart = (typeof LEGEND_PARTS)[number];
export type LegendSetting = (typeof LEGEND_MODES)[number] | readonly LegendPart[];
export type ArchNodeType = (typeof NODE_TYPES)[number];
export type ZoneKind = (typeof ZONE_KINDS)[number];
export type ZoneOwner = (typeof ZONE_OWNERS)[number];
export type FlowKind = (typeof FLOW_KINDS)[number];
export type FlowStyle = (typeof FLOW_STYLES)[number];
export type FlowSecure = (typeof FLOW_SECURE)[number];
export type FlowDirection = (typeof FLOW_DIRECTIONS)[number];
export type Tone = "neutral" | "info" | "success" | "warning" | "destructive";

export interface Point {
  x: number;
  y: number;
}

// ── Normalized AST ─────────────────────────────────────────────────────────
// `path` is the entry's address in the authoring text ("zones[0].children[1]");
// issues and the source map use the same paths.

export interface ArchZoneSpec {
  path: string;
  id: string;
  parent?: string;
  kind: ZoneKind;
  owner?: ZoneOwner;
  provider?: string;
  title: string;
  subtitle?: string;
  description?: string;
  icon?: string;
  class?: readonly string[];
  collapsed: boolean;
  direction?: Direction;
  position?: Point;
}

export interface ArchNodeSpec {
  path: string;
  id: string;
  parent?: string;
  type: ArchNodeType;
  variant?: NodeStyle;
  title: string;
  subtitle?: string;
  description?: string;
  icon?: string;
  badges?: readonly string[];
  class?: readonly string[];
  tone?: Tone;
  href?: string;
  text?: string;
  position?: Point;
}

export interface ArchFlowSpec {
  path: string;
  /** How it was written: `- a -> b`, `- a -> b: …`, or `- { from, to }`. DG-14 writes back in the same form. */
  form: "string" | "shorthand" | "object";
  from: string;
  to: string;
  direction: FlowDirection;
  kind: FlowKind;
  animated: boolean;
  label?: string;
  style?: FlowStyle;
  secure?: FlowSecure;
  protocol?: string;
  schedule?: string;
  step?: number;
  class?: readonly string[];
}

export interface ArchNoteSpec {
  path: string;
  at: string;
  text: string;
}

export interface ArchStyleSpec {
  tone?: Tone;
  badge?: string;
}

export interface ArchDiagram {
  version: typeof DIALECT_VERSION;
  title?: string;
  direction: Direction;
  nodeStyle: NodeStyle;
  theme?: string;
  legend: LegendSetting;
  layout: LayoutMode;
  /** Every zone, flattened, in document pre-order. */
  zones: ArchZoneSpec[];
  /** Every node, flattened, in document pre-order. */
  nodes: ArchNodeSpec[];
  flows: ArchFlowSpec[];
  styles: Record<string, ArchStyleSpec>;
  notes: ArchNoteSpec[];
}
```

`ids.ts`:

```ts
/** Id grammar and the flow arrow. React-free. */

/** An id: letter or _, then letters, digits, _ or -; never ends in -. */
export const ID_SOURCE = "A-Za-z_ (local, uncommitted evidence: `../?:[A-Za-z0-9_-]*[A-Za-z0-9_]`)?";
export const ID_RE = new RegExp(`^${ID_SOURCE}$`);

/** `a -> b`, `a <- b`, `a <-> b` (spaces optional). Groups: 1 from, 2 arrow, 3 to. */
export const ARROW_PATTERN = `^\\s*(${ID_SOURCE})\\s*(<->|->|<-)\\s*(${ID_SOURCE})\\s*$`;
/** With the `d` flag, so match.indices gives each id's offset inside the text (for line/col). */
export const ARROW_RE = new RegExp(ARROW_PATTERN, "d");

export const ARROW_DIRECTION = {
  "->": "forward",
  "<-": "back",
  "<->": "both",
} as const;
```

**Check:** `typecheck:local` exit 0.

### 4. `src/spec/dialect/definitions.ts`

Every entity's fields on the ui definition base. `ZONE_ONLY`/`NODE_ONLY` in step 7 are derived from these maps, so a key added here classifies itself.

```ts
/**
 * Field definitions of the dialect's entities, on the shared ui definition
 * base. One source for the validator (validateProps) and the JSON Schema
 * (toJsonSchema). React-free.
 */
import {
  defineComponent,
  field,
  headerGroup,
  statusGroup,
  type HeaderGroupProps,
} from "@elabs-ai/components-ui/definition";
import {
  DIRECTIONS,
  FLOW_DIRECTIONS,
  FLOW_KINDS,
  FLOW_SECURE,
  FLOW_STYLES,
  LAYOUT_MODES,
  LEGEND_MODES,
  LEGEND_PARTS,
  NODE_STYLES,
  NODE_TYPES,
  ZONE_KINDS,
  ZONE_OWNERS,
  type ArchNodeType,
  type Direction,
  type FlowDirection,
  type FlowKind,
  type FlowSecure,
  type FlowStyle,
  type LayoutMode,
  type LegendPart,
  type NodeStyle,
  type Point,
  type Tone,
  type ZoneKind,
  type ZoneOwner,
} from "./types";

const TONES = statusGroup.fields.status.values;

// P4: library gap — no recursive/$ref field kind; children are checked entry by entry.
const OPEN_ENTRY = field.object({ fields: {}, open: true });
const POSITION = field.object({
  fields: {
    x: field.number({ required: true }),
    y: field.number({ required: true }),
  },
  description: "Top-left position; only under layout: manual.",
});
const CLASS_LIST = field.array({
  of: field.string({ min: 1 }),
  description: "Style classes from styles:.",
});

export interface RootInput {
  diagram: "0" | 0;
  title?: string;
  direction?: Direction;
  nodeStyle?: NodeStyle;
  theme?: string;
  legend?: (typeof LEGEND_MODES)[number] | readonly LegendPart[];
  layout?: LayoutMode;
  zones?: readonly Record<string, unknown>[];
  nodes?: readonly Record<string, unknown>[];
  flows?: readonly (string | Record<string, unknown>)[];
  styles?: Record<string, unknown>;
  notes?: readonly { at: string; text: string }[];
}

export const ROOT_DEF = defineComponent<RootInput>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui architecture diagram, dialect v0.",
  groups: [],
  fields: {
    diagram: field.enum({
      values: ["0", 0],
      required: true,
      description: 'Dialect version: "0".',
    }),
    title: field.string(),
    direction: field.enum({ values: DIRECTIONS, default: "LR" }),
    nodeStyle: field.enum({ values: NODE_STYLES, default: "icon" }),
    theme: field.string({ description: "Brand theme family for the canvas." }),
    legend: field.union({
      of: [
        field.enum({ values: LEGEND_MODES }),
        field.array({ of: field.enum({ values: LEGEND_PARTS }) }),
      ],
      default: "auto",
    }),
    layout: field.enum({ values: LAYOUT_MODES, default: "auto" }),
    zones: field.array({ of: OPEN_ENTRY }),
    nodes: field.array({ of: OPEN_ENTRY }),
    flows: field.array({
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
    }),
    // P4: library gap — no map-of field kind; each style is checked with STYLE_DEF.
    styles: OPEN_ENTRY,
    notes: field.array({
      of: field.object({
        fields: {
          at: field.string({ required: true }),
          text: field.string({ required: true }),
        },
      }),
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface ZoneInput extends HeaderGroupProps {
  id: string;
  kind?: ZoneKind;
  owner?: ZoneOwner;
  provider?: string;
  icon?: string;
  class?: readonly string[];
  collapsed?: boolean;
  direction?: Direction;
  parent?: string;
  position?: Point;
  children?: readonly Record<string, unknown>[];
}

export const ZONE_DEF = defineComponent<ZoneInput>()({
  id: "arch-zone",
  version: 0,
  label: "Zone",
  groups: [headerGroup],
  fields: {
    id: field.string({ required: true, min: 1 }),
    kind: field.enum({ values: ZONE_KINDS, default: "generic" }),
    owner: field.enum({ values: ZONE_OWNERS }),
    provider: field.string({
      description: "Vendor key, e.g. aws, azure, org.",
    }),
    icon: field.string({ description: "Icon name vendor/name." }),
    class: CLASS_LIST,
    collapsed: field.boolean({ default: false }),
    direction: field.enum({ values: DIRECTIONS }),
    parent: field.string({
      description: "Parent zone id (alternative to nesting).",
    }),
    position: POSITION,
    children: field.array({ of: OPEN_ENTRY }),
  },
  codeOnly: [],
  targets: [],
});

export interface NodeInput extends HeaderGroupProps {
  id: string;
  type?: ArchNodeType;
  variant?: NodeStyle;
  icon?: string;
  badges?: readonly string[];
  class?: readonly string[];
  tone?: Tone;
  href?: string;
  text?: string;
  parent?: string;
  position?: Point;
}

export const NODE_DEF = defineComponent<NodeInput>()({
  id: "arch-node",
  version: 0,
  label: "Node",
  groups: [headerGroup],
  fields: {
    id: field.string({ required: true, min: 1 }),
    type: field.enum({ values: NODE_TYPES, default: "service" }),
    variant: field.enum({ values: NODE_STYLES }),
    icon: field.string({ description: "Icon name vendor/name." }),
    badges: field.array({ of: field.string() }),
    class: CLASS_LIST,
    tone: field.enum({ values: TONES }),
    href: field.string(),
    text: field.string({ description: "Body text of a note node." }),
    parent: field.string({
      description: "Parent zone id (alternative to nesting).",
    }),
    position: POSITION,
  },
  codeOnly: [],
  targets: [],
});

export interface FlowInput {
  from: string;
  to: string;
  direction?: FlowDirection;
  label?: string;
  kind?: FlowKind;
  style?: FlowStyle;
  animated?: boolean;
  secure?: FlowSecure;
  protocol?: string;
  schedule?: string;
  step?: number;
  class?: readonly string[];
}

export const FLOW_DEF = defineComponent<FlowInput>()({
  id: "arch-flow",
  version: 0,
  label: "Flow",
  groups: [],
  fields: {
    from: field.string({ required: true, min: 1 }),
    to: field.string({ required: true, min: 1 }),
    direction: field.enum({ values: FLOW_DIRECTIONS, default: "forward" }),
    label: field.string(),
    kind: field.enum({ values: FLOW_KINDS, default: "data" }),
    style: field.enum({ values: FLOW_STYLES }),
    animated: field.boolean({ default: false }),
    secure: field.enum({ values: FLOW_SECURE }),
    protocol: field.string({
      description: "Mono badge, e.g. HTTPS 443, JDBC, Kafka.",
    }),
    schedule: field.string({
      description: "e.g. real-time, hourly, nightly batch.",
    }),
    step: field.integer({ min: 1 }),
    class: CLASS_LIST,
  },
  codeOnly: [],
  targets: [],
});

export interface StyleInput {
  tone?: Tone;
  badge?: string;
}

export const STYLE_DEF = defineComponent<StyleInput>()({
  id: "arch-style",
  version: 0,
  label: "Style",
  groups: [],
  fields: {
    tone: field.enum({ values: TONES }),
    badge: field.string(),
  },
  codeOnly: [],
  targets: [],
});
```

**Check:** `typecheck:local` exit 0; `grep -c "P4: library gap" apps/diagram/src/spec/dialect/definitions.ts` prints `2`.

### 5. `src/spec/dialect/issues.ts` and `src/spec/dialect/source-map.ts`

`issues.ts` (27 codes — the full table is under **Issue codes** below):

```ts
/** Issue shape and codes. Compatible with ui SpecPlaygroundError { path, code, message }. React-free. */
import type { SourceRange } from "./source-map";

export type ArchIssueSeverity = "error" | "warning" | "info";

export const ISSUE_SEVERITY = {
  "yaml-syntax": "error",
  "yaml-duplicate-key": "error",
  "yaml-warning": "warning",
  "not-a-diagram": "error",
  "unsupported-version": "error",
  "unknown-prop": "warning",
  "wrong-type": "error",
  "not-in-enum": "error",
  "missing-prop": "error",
  "out-of-range": "error",
  "bad-id": "error",
  "ambiguous-entry": "error",
  "parent-conflict": "error",
  "bad-flow": "error",
  "duplicate-id": "error",
  "unknown-parent": "error",
  "parent-not-zone": "error",
  "parent-cycle": "error",
  "external-in-zone": "warning",
  "position-without-manual": "error",
  "unknown-endpoint": "error",
  "zone-endpoint": "info",
  "duplicate-step": "warning",
  "unknown-class": "warning",
  "unknown-icon": "warning",
  "unknown-provider": "warning",
  "unknown-note-target": "error",
} as const satisfies Record<string, ArchIssueSeverity>;

export type ArchIssueCode = keyof typeof ISSUE_SEVERITY;

/** Codes whose range is the mapping key, not the value. */
export const KEY_ANCHORED: ReadonlySet<ArchIssueCode> = new Set([
  "unknown-prop",
  "position-without-manual",
]);

export interface ArchIssue {
  path: string;
  code: ArchIssueCode;
  message: string;
  severity: ArchIssueSeverity;
  range?: SourceRange;
}

export function issue(code: ArchIssueCode, path: string, message: string): ArchIssue {
  return { path, code, message, severity: ISSUE_SEVERITY[code] };
}

export function isArchIssueCode(code: string): code is ArchIssueCode {
  return Object.hasOwn(ISSUE_SEVERITY, code);
}
```

`source-map.ts`:

```ts
/** Path → source offsets, and offsets → 1-based line/col (Monaco-ready). React-free. */
import type { LineCounter } from "yaml";

export interface SourcePos {
  line: number;
  col: number;
}

export interface SourceRange {
  start: SourcePos;
  end: SourcePos;
  offset: readonly [number, number];
}

export interface SourceMap {
  readonly text: string;
  readonly lineCounter: LineCounter;
  /** path → [start, valueEnd) of the value node. */
  readonly values: Map<string, readonly [number, number]>;
  /** path → [start, end) of the mapping key. */
  readonly keys: Map<string, readonly [number, number]>;
}

export function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}

export function indexPath(base: string, index: number): string {
  return `${base}[${index}]`;
}

/** Offsets → range; trailing whitespace/newlines are trimmed so a block ends on its last character. */
export function toSourceRange(
  map: SourceMap,
  [start, rawEnd]: readonly [number, number],
): SourceRange {
  let end = rawEnd;
  while (end > start && /\s/.test(map.text[end - 1] ?? "")) end--;
  const s = map.lineCounter.linePos(start);
  const e = map.lineCounter.linePos(end);
  return {
    start: { line: s.line, col: s.col },
    end: { line: e.line, col: e.col },
    offset: [start, end],
  };
}

const LAST_SEGMENT = /(\.[^.[\]]*|\[\d+\])$/;

/** The range for `path`: its key or value; falls back to the nearest recorded ancestor, then line 1. */
export function locate(map: SourceMap, path: string, anchor: "key" | "value"): SourceRange {
  const own =
    anchor === "key" ? (map.keys.get(path) ?? map.values.get(path)) : map.values.get(path);
  if (own) return toSourceRange(map, own);
  let p = path;
  while (p) {
    p = p.replace(LAST_SEGMENT, "");
    const hit = map.values.get(p);
    if (hit) return toSourceRange(map, hit);
    if (!LAST_SEGMENT.test(p)) break;
  }
  return toSourceRange(map, map.values.get("") ?? [0, 0]);
}

/** Copies every entry under `from` to the same suffix under `to` (flow shorthand → flat paths). */
export function aliasPaths(map: SourceMap, from: string, to: string): void {
  for (const table of [map.values, map.keys]) {
    for (const [path, range] of [...table]) {
      if (path.startsWith(`${from}.`) || path.startsWith(`${from}[`)) {
        table.set(to + path.slice(from.length), range);
      }
    }
  }
}
```

**Check:** `typecheck:local` exit 0.

### 6. `src/spec/dialect/parse.ts`

Keeps the `Document` (DG-14 writes back through it). YAML errors stop the walk (`raw` is `undefined`); YAML warnings do not.

```ts
/** YAML text → plain value + source map + YAML-level issues. Keeps the Document (DG-14). React-free. */
import { LineCounter, isAlias, isMap, isScalar, isSeq, parseDocument, type Document } from "yaml";
import { issue, type ArchIssue } from "./issues";
import { indexPath, joinPath, toSourceRange, type SourceMap } from "./source-map";

export interface ParsedArchYaml {
  doc: Document.Parsed;
  /** Plain JS value of the document (like doc.toJS()), or undefined when YAML errors stop the walk. */
  raw: unknown;
  sourceMap: SourceMap;
  issues: ArchIssue[];
}

/** "Map keys must be unique at line 4, column 5:\n…" → "Map keys must be unique". */
function yamlMessage(message: string): string {
  return (message.split("\n")[0] ?? message).replace(/ at line \d+, column \d+:?$/, "");
}

export function parseArchYaml(text: string): ParsedArchYaml {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, {
    lineCounter,
    prettyErrors: true,
    uniqueKeys: true,
  });
  const sourceMap: SourceMap = {
    text,
    lineCounter,
    values: new Map(),
    keys: new Map(),
  };
  const issues: ArchIssue[] = [];

  for (const e of doc.errors) {
    const code = e.code === "DUPLICATE_KEY" ? "yaml-duplicate-key" : "yaml-syntax";
    issues.push({
      ...issue(code, "", `${yamlMessage(e.message)}.`),
      range: toSourceRange(sourceMap, e.pos),
    });
  }
  for (const w of doc.warnings) {
    issues.push({
      ...issue("yaml-warning", "", `${yamlMessage(w.message)}.`),
      range: toSourceRange(sourceMap, w.pos),
    });
  }
  if (doc.errors.length > 0) return { doc, raw: undefined, sourceMap, issues };

  const walk = (node: unknown, path: string): unknown => {
    const resolved = isAlias(node) ? node.resolve(doc) : node;
    if (isScalar(resolved)) {
      if (resolved.range) sourceMap.values.set(path, [resolved.range[0], resolved.range[1]]);
      return resolved.value;
    }
    if (isSeq(resolved)) {
      if (resolved.range) sourceMap.values.set(path, [resolved.range[0], resolved.range[1]]);
      return resolved.items.map((item, i) => walk(item, indexPath(path, i)));
    }
    if (isMap(resolved)) {
      if (resolved.range) sourceMap.values.set(path, [resolved.range[0], resolved.range[1]]);
      const out: Record<string, unknown> = {};
      for (const pair of resolved.items) {
        const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
        const p = joinPath(path, key);
        if (isScalar(pair.key) && pair.key.range)
          sourceMap.keys.set(p, [pair.key.range[0], pair.key.range[1]]);
        out[key] = pair.value == null ? null : walk(pair.value, p);
      }
      return out;
    }
    return null;
  };

  return { doc, raw: walk(doc.contents, ""), sourceMap, issues };
}
```

**Check:** `typecheck:local` exit 0.

### 7. `src/spec/dialect/normalize.ts`

Root check → zones/nodes (classification, ids, `children:` → `parent`) → flows (three forms; the shorthand key's `from`/`to` get their own ranges from the regex match indices) → styles → notes. A value with an error is not copied into the AST, so one bad value never cascades into `unknown-endpoint` and friends.

```ts
/** Plain YAML value → normalized ArchDiagram + structural issues. Sugar is expanded here. React-free. */
import { validateProps, type SpecIssue } from "@elabs-ai/components-ui/definition";
import { FLOW_DEF, NODE_DEF, ROOT_DEF, STYLE_DEF, ZONE_DEF } from "./definitions";
import { ARROW_DIRECTION, ARROW_RE, ID_RE } from "./ids";
import { isArchIssueCode, issue, type ArchIssue } from "./issues";
import { aliasPaths, indexPath, joinPath, type SourceMap } from "./source-map";
import {
  DIALECT_VERSION,
  type ArchDiagram,
  type ArchFlowSpec,
  type ArchNodeSpec,
  type ArchStyleSpec,
  type ArchZoneSpec,
} from "./types";

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys only a zone has / only a node has — derived from the definitions so they never drift. */
const ZONE_ONLY = Object.keys(ZONE_DEF.fields).filter((k) => !(k in NODE_DEF.fields));
const NODE_ONLY = Object.keys(NODE_DEF.fields).filter((k) => !(k in ZONE_DEF.fields));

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
  return bad.has(key) || rec[key] === undefined || rec[key] === null ? undefined : (rec[key] as T);
}

export function normalizeArch(raw: unknown, map: SourceMap): NormalizeResult {
  if (!isRecord(raw) || !("diagram" in raw)) {
    return {
      ast: null,
      issues: [
        issue(
          "not-a-diagram",
          "",
          'This is not an architecture diagram: the file needs a top-level mapping that starts with diagram: "0".',
        ),
      ],
    };
  }
  if (String(raw.diagram) !== DIALECT_VERSION) {
    return {
      ast: null,
      issues: [
        issue(
          "unsupported-version",
          "diagram",
          `diagram: ${JSON.stringify(raw.diagram)} is not supported; this app reads dialect "0".`,
        ),
      ],
    };
  }

  const issues: ArchIssue[] = [];
  const check = (def: Parameters<typeof validateProps>[0], rec: unknown, path: string) => {
    const found = fromDefinition(validateProps(def, rec, { path }).issues);
    issues.push(...found);
    return badKeys(found, path);
  };

  const rootBad = check(ROOT_DEF, raw, "");
  // Lists are read item by item even when one item is bad, so one typo does not
  // turn every flow into unknown-endpoint. Bad items were reported by ROOT_DEF.
  const list = (key: string): readonly unknown[] => {
    const value = raw[key];
    return Array.isArray(value) ? value : [];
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
            `This entry mixes zone keys (${z.join(", ")}) and node keys (${n.join(", ")}); split it into a zone and a node.`,
          ),
        );
        return;
      }
      kind = z.length > 0 ? "zone" : "node";
    }
    const bad = check(kind === "zone" ? ZONE_DEF : NODE_DEF, entry, path);
    const id = pick<string>(entry, "id", bad);
    if (id === undefined) return;
    if (!ID_RE.test(id)) {
      issues.push(
        issue(
          "bad-id",
          joinPath(path, "id"),
          `"${id}" is not a valid id: use letters, digits, _ and -, starting with a letter or _.`,
        ),
      );
    }
    const declared = pick<string>(entry, "parent", bad);
    if (nestParent !== undefined && declared !== undefined && declared !== nestParent) {
      issues.push(
        issue(
          "parent-conflict",
          joinPath(path, "parent"),
          `"${id}" is nested in "${nestParent}" but says parent: ${declared}; remove one of the two.`,
        ),
      );
    }
    const parent = nestParent ?? declared;
    const common = {
      path,
      id,
      ...(parent !== undefined && { parent }),
      title: pick<string>(entry, "title", bad) ?? id,
      subtitle: pick<string>(entry, "subtitle", bad),
      description: pick<string>(entry, "description", bad),
      icon: pick<string>(entry, "icon", bad),
      class: pick<readonly string[]>(entry, "class", bad),
      position: pick<{ x: number; y: number }>(entry, "position", bad),
    };
    if (kind === "zone") {
      zones.push({
        ...common,
        kind: pick(entry, "kind", bad) ?? "generic",
        owner: pick(entry, "owner", bad),
        provider: pick(entry, "provider", bad),
        collapsed: pick<boolean>(entry, "collapsed", bad) ?? false,
        direction: pick(entry, "direction", bad),
      });
      const children = pick<readonly unknown[]>(entry, "children", bad) ?? [];
      children.forEach((child, j) =>
        readEntry(child, indexPath(joinPath(path, "children"), j), undefined, id),
      );
    } else {
      nodes.push({
        ...common,
        type: pick(entry, "type", bad) ?? "service",
        variant: pick(entry, "variant", bad),
        badges: pick(entry, "badges", bad),
        tone: pick(entry, "tone", bad),
        href: pick(entry, "href", bad),
        text: pick(entry, "text", bad),
      });
    }
  };

  list("zones").forEach((z, i) => readEntry(z, indexPath("zones", i), "zone"));
  list("nodes").forEach((n, i) => readEntry(n, indexPath("nodes", i), "node"));

  const flows: ArchFlowSpec[] = [];
  list("flows").forEach((item, i) => {
    const path = indexPath("flows", i);
    const badFlow = (message: string) => issues.push(issue("bad-flow", path, message));
    const endsFrom = (source: string, sourceKeyPath: string, fromKey: boolean) => {
      const m = ARROW_RE.exec(source);
      if (!m) return null;
      const range = (fromKey ? map.keys : map.values).get(sourceKeyPath);
      if (range && m.indices) {
        const quoted = map.text[range[0]] === '"' || map.text[range[0]] === "'";
        const base = range[0] + (quoted ? 1 : 0);
        const f = m.indices[1];
        const t = m.indices[3];
        if (f) map.values.set(joinPath(path, "from"), [base + f[0], base + f[1]]);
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
        return badFlow(`Flow "${item}" is not "a -> b"; ids use letters, digits, _ and -.`);
      rec = ends;
      form = "string";
    } else if (isRecord(item)) {
      const keys = Object.keys(item);
      const only = keys.length === 1 ? keys[0] : undefined;
      if (only !== undefined && !(only in FLOW_DEF.fields)) {
        const keyPath = joinPath(path, only);
        const ends = endsFrom(only, keyPath, true);
        if (!ends)
          return badFlow(`Flow "${only}" is not "a -> b"; ids use letters, digits, _ and -.`);
        const value = item[only];
        if (isRecord(value)) {
          if ("from" in value || "to" in value || "direction" in value) {
            return badFlow(
              `The shorthand "${only}" already names both ends; remove from, to and direction from its value.`,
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
          return badFlow(`The value of "${only}" must be a label or a mapping of flow keys.`);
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
    flows.push({
      path,
      form,
      from,
      to,
      direction: pick(rec, "direction", bad) ?? "forward",
      kind: pick(rec, "kind", bad) ?? "data",
      animated: pick<boolean>(rec, "animated", bad) ?? false,
      label: pick(rec, "label", bad),
      style: pick(rec, "style", bad),
      secure: pick(rec, "secure", bad),
      protocol: pick(rec, "protocol", bad),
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

  const notes = list("notes").flatMap((n, i) =>
    isRecord(n) && typeof n.at === "string" && typeof n.text === "string"
      ? [{ path: indexPath("notes", i), at: n.at, text: n.text }]
      : [],
  );

  return {
    ast: {
      version: DIALECT_VERSION,
      title: pick(raw, "title", rootBad),
      direction: pick(raw, "direction", rootBad) ?? "LR",
      nodeStyle: pick(raw, "nodeStyle", rootBad) ?? "icon",
      theme: pick(raw, "theme", rootBad),
      legend: pick(raw, "legend", rootBad) ?? "auto",
      layout: pick(raw, "layout", rootBad) ?? "auto",
      zones,
      nodes,
      flows,
      styles,
      notes,
    },
    issues,
  };
}
```

**Check:** `typecheck:local` exit 0.

### 8. `src/spec/dialect/validate.ts` and `src/spec/dialect/index.ts`

`validate.ts`:

```ts
/** Cross-reference checks on the normalized AST. Pure: no DOM, no fetch, no JSON imports. React-free. */
import { issue, type ArchIssue } from "./issues";
import { joinPath } from "./source-map";
import type { ArchDiagram } from "./types";

/** `iconNames`: every icon the app can draw ("aws/lambda", "lucide/user"); the caller builds it (no JSON import here). */
export function validateArch(ast: ArchDiagram, iconNames: ReadonlySet<string>): ArchIssue[] {
  const out: ArchIssue[] = [];
  const zones = new Map<string, (typeof ast.zones)[number]>();
  const nodes = new Map<string, (typeof ast.nodes)[number]>();

  // duplicate-id — zones and nodes share one id space.
  for (const e of [...ast.zones, ...ast.nodes]) {
    if (zones.has(e.id) || nodes.has(e.id)) {
      out.push(
        issue(
          "duplicate-id",
          joinPath(e.path, "id"),
          `The id "${e.id}" is used twice; ids must be unique.`,
        ),
      );
      continue;
    }
    if ("kind" in e) zones.set(e.id, e);
    else nodes.set(e.id, e);
  }

  // parent references.
  for (const e of [...ast.zones, ...ast.nodes]) {
    if (e.parent === undefined) continue;
    const at = joinPath(e.path, "parent");
    if (nodes.has(e.parent)) {
      out.push(issue("parent-not-zone", at, `"${e.parent}" is a node; parent must name a zone.`));
    } else if (!zones.has(e.parent)) {
      out.push(issue("unknown-parent", at, `No zone has the id "${e.parent}".`));
    }
  }

  // parent-cycle — only reachable through parent: (nesting cannot loop).
  for (const z of ast.zones) {
    const seen = new Set<string>([z.id]);
    let cur = z.parent;
    while (cur !== undefined) {
      if (seen.has(cur)) {
        if (cur === z.id) {
          out.push(
            issue(
              "parent-cycle",
              joinPath(z.path, "parent"),
              `Zone "${z.id}" ends up inside itself through parent:.`,
            ),
          );
        }
        break;
      }
      seen.add(cur);
      cur = zones.get(cur)?.parent;
    }
  }

  for (const n of ast.nodes) {
    if (n.type === "external" && n.parent !== undefined) {
      out.push(
        issue(
          "external-in-zone",
          n.path,
          `"${n.id}" is external but sits inside zone "${n.parent}"; external nodes usually live outside every zone.`,
        ),
      );
    }
  }

  if (ast.layout !== "manual") {
    for (const e of [...ast.zones, ...ast.nodes]) {
      if (e.position) {
        out.push(
          issue(
            "position-without-manual",
            joinPath(e.path, "position"),
            `position: is only read under layout: manual; remove it or set layout: manual.`,
          ),
        );
      }
    }
  }

  const steps = new Map<number, string>();
  for (const f of ast.flows) {
    for (const end of ["from", "to"] as const) {
      const id = f[end];
      if (zones.has(id)) {
        out.push(
          issue(
            "zone-endpoint",
            joinPath(f.path, end),
            `"${id}" is a zone; the edge attaches to the zone's border.`,
          ),
        );
      } else if (!nodes.has(id)) {
        out.push(
          issue("unknown-endpoint", joinPath(f.path, end), `No node or zone has the id "${id}".`),
        );
      }
    }
    if (f.step !== undefined) {
      const first = steps.get(f.step);
      if (first !== undefined) {
        out.push(
          issue(
            "duplicate-step",
            joinPath(f.path, "step"),
            `step: ${f.step} is also used by ${first}; steps number a walkthrough and should be unique.`,
          ),
        );
      } else {
        steps.set(f.step, `${f.from} -> ${f.to}`);
      }
    }
  }

  const classOwners = [...ast.zones, ...ast.nodes, ...ast.flows];
  for (const e of classOwners) {
    (e.class ?? []).forEach((name, i) => {
      if (!Object.hasOwn(ast.styles, name)) {
        out.push(
          issue(
            "unknown-class",
            `${joinPath(e.path, "class")}[${i}]`,
            `No style named "${name}" under styles:.`,
          ),
        );
      }
    });
  }

  for (const e of [...ast.zones, ...ast.nodes]) {
    if (e.icon !== undefined && !iconNames.has(e.icon)) {
      out.push(
        issue(
          "unknown-icon",
          joinPath(e.path, "icon"),
          `No icon named "${e.icon}"; the node falls back to its type icon.`,
        ),
      );
    }
  }

  const providers = new Set([...iconNames].map((name) => name.split("/")[0]));
  for (const z of ast.zones) {
    if (z.provider !== undefined && !providers.has(z.provider)) {
      out.push(
        issue(
          "unknown-provider",
          joinPath(z.path, "provider"),
          `No icon pack named "${z.provider}"; the zone shows no provider logo.`,
        ),
      );
    }
  }

  ast.notes.forEach((n) => {
    if (!zones.has(n.at) && !nodes.has(n.at)) {
      out.push(
        issue(
          "unknown-note-target",
          joinPath(n.path, "at"),
          `No node or zone has the id "${n.at}".`,
        ),
      );
    }
  });

  return out;
}
```

`index.ts`:

```ts
/** Public surface of the dialect: text in, AST + positioned issues out. React-free. */
import { KEY_ANCHORED, type ArchIssue } from "./issues";
import { normalizeArch } from "./normalize";
import { parseArchYaml } from "./parse";
import { locate } from "./source-map";
import type { ArchDiagram } from "./types";
import { validateArch } from "./validate";

export interface ArchCheckResult {
  /** null when the text is not a diagram at all (YAML error, wrong root, wrong version). */
  ast: ArchDiagram | null;
  /** Every issue, with a 1-based range, sorted by position. */
  issues: ArchIssue[];
  /** true when no issue has severity "error". */
  ok: boolean;
}

export function checkArchYaml(text: string, iconNames: ReadonlySet<string>): ArchCheckResult {
  const parsed = parseArchYaml(text);
  const found: ArchIssue[] = [...parsed.issues];
  let ast: ArchDiagram | null = null;
  if (parsed.raw !== undefined) {
    const normalized = normalizeArch(parsed.raw, parsed.sourceMap);
    ast = normalized.ast;
    found.push(...normalized.issues);
    if (ast) found.push(...validateArch(ast, iconNames));
  }
  const issues = found
    .map((i) =>
      i.range
        ? i
        : {
            ...i,
            range: locate(parsed.sourceMap, i.path, KEY_ANCHORED.has(i.code) ? "key" : "value"),
          },
    )
    .sort((a, b) => (a.range?.offset[0] ?? 0) - (b.range?.offset[0] ?? 0));
  return { ast, issues, ok: !issues.some((i) => i.severity === "error") };
}

export { parseArchYaml, type ParsedArchYaml } from "./parse";
export { normalizeArch } from "./normalize";
export { validateArch } from "./validate";
export {
  ISSUE_SEVERITY,
  type ArchIssue,
  type ArchIssueCode,
  type ArchIssueSeverity,
} from "./issues";
export type { SourcePos, SourceRange } from "./source-map";
export * from "./types";
```

**Check:** `typecheck:local` exit 0, and the purity check —

```sh
cd apps/diagram && grep -rhoE 'from "[^"]+"' src/spec | sort -u
```

prints exactly these 10 lines (anything else — `react`, a `.json` file, the ui root barrel — is a failure):

```text
from "./definitions"
from "./ids"
from "./issues"
from "./normalize"
from "./parse"
from "./source-map"
from "./types"
from "./validate"
from "@elabs-ai/components-ui/definition"
from "yaml"
```

### 9. Fixtures — `src/spec/dialect/__fixtures__/` (34 files)

Rules:

- Line 1 of every fixture is the modeline `# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json` (relative to the fixture folder).
- Expectations are `# expect: <code> @ <line>:<col>` lines (start position, 1-based) or `# expect: none`, always **at the end of the file**, so adding one never moves a position. The check compares the multiset of `code @ line:col` exactly.
- Files that are not valid YAML end in `.yaml.txt` (Prettier cannot parse them; see Finding).
- `valid-*` files with a `# same AST as …` comment on line 2 are compared by the view (pairs: sugar shorthand = sugar object, nesting children = nesting parent), ignoring `path` and `form`.

**`valid-full.yaml`** is the plan §4 sample, body verbatim. Create it with a command, not by hand:

````sh
cd apps/diagram
sed -n '74p;150p' docs/2026-09-26-plan.md   # must print the ./schema modeline, then ``` — else stop
{ echo '# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json'; sed -n 75,149p docs/2026-09-26-plan.md; echo '# expect: unknown-icon @ 24:19'; } > src/spec/dialect/__fixtures__/valid-full.yaml
sed -n 2,76p src/spec/dialect/__fixtures__/valid-full.yaml | diff - <(sed -n 75,149p docs/2026-09-26-plan.md) && echo BODY_VERBATIM
````

`unknown-icon @ 24:19` is `microsoft/sql-server`: DG-04 ships no `microsoft` pack. The sample's other icon references depend on DG-04's file names. Positions in `valid-full.yaml`: `sap/s4hana` 19:19 · `microsoft/sql-server` 24:19 · `provider: azure` 29:19 · `org/data-gateway` 33:19 · `lucide/users` 38:15 · `provider: org` 42:15 · `org/cloud` 46:15 · `org/data-integration-cloud` 49:15 · `provider: snowflake` 53:15 · `snowflake/warehouse` 58:15. If the check below reports extra `unknown-icon`/`unknown-provider` issues at these positions, **do not edit lines 1–76**: add one `# expect:` line per extra issue at the end, and record each name in the findings doc (step 13).

The other 33 files, verbatim:

`valid-manual.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
layout: manual
zones:
  - id: vpc
    position: { x: 0, y: 0 }
    children:
      - id: api
        position: { x: 40, y: 60 }
# expect: none
```

`valid-min.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: api
# expect: none
```

`valid-nesting-children.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
# same AST as valid-nesting-parent.yaml (paths aside)
diagram: "0"
zones:
  - id: vpc
    kind: vnet
    children:
      - id: subnet
        kind: subnet
        children:
          - id: api
            title: API
# expect: none
```

`valid-nesting-parent.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
# same AST as valid-nesting-children.yaml (paths aside)
diagram: "0"
zones:
  - id: vpc
    kind: vnet
  - id: subnet
    kind: subnet
    parent: vpc
nodes:
  - id: api
    title: API
    parent: subnet
# expect: none
```

`valid-sugar-object.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
# same AST as valid-sugar-shorthand.yaml (paths and form aside)
diagram: "0"
nodes:
  - id: a
  - id: b
flows:
  - { from: a, to: b, label: Nightly export }
  - { from: a, to: b, direction: back, kind: access, secure: sso }
# expect: none
```

`valid-sugar-shorthand.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
# same AST as valid-sugar-object.yaml (paths and form aside)
diagram: "0"
nodes:
  - id: a
  - id: b
flows:
  - a -> b: Nightly export
  - a <- b: { kind: access, secure: sso }
# expect: none
```

`issue-ambiguous-entry.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: vpc
    children:
      - id: thing
        kind: subnet
        type: service
# expect: ambiguous-entry @ 6:9
```

`issue-bad-flow.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
  - id: b
flows:
  - a => b
# expect: bad-flow @ 7:5
```

`issue-bad-id.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: my api
# expect: bad-id @ 4:9
```

`issue-duplicate-id.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: api
nodes:
  - id: api
# expect: duplicate-id @ 6:9
```

`issue-duplicate-step.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
  - id: b
flows:
  - a -> b: { step: 1 }
  - b -> a: { step: 1 }
# expect: duplicate-step @ 8:21
```

`issue-external-in-zone.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: vpc
    children:
      - id: partner
        type: external
# expect: external-in-zone @ 6:9
```

`issue-missing-prop.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - title: No id
# expect: missing-prop @ 4:5
```

`issue-not-a-diagram.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
title: A title but no diagram key
# expect: not-a-diagram @ 2:1
```

`issue-not-in-enum.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
direction: RL
# expect: not-in-enum @ 3:12
```

`issue-out-of-range.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
  - id: b
flows:
  - { from: a, to: b, step: 0 }
# expect: out-of-range @ 7:29
```

`issue-parent-conflict.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: a
    children:
      - id: api
        parent: b
  - id: b
# expect: parent-conflict @ 7:17
```

`issue-parent-cycle.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: a
    parent: b
  - id: b
    parent: a
# expect: parent-cycle @ 5:13
# expect: parent-cycle @ 7:13
```

`issue-parent-not-zone.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: db
  - id: api
    parent: db
# expect: parent-not-zone @ 6:13
```

`issue-position-without-manual.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: api
    position: { x: 0, y: 0 }
# expect: position-without-manual @ 5:5
```

`issue-unknown-class.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
    class: [pii]
# expect: unknown-class @ 5:13
```

`issue-unknown-endpoint.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
flows:
  - a -> ghost
# expect: unknown-endpoint @ 6:10
```

`issue-unknown-icon.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
    icon: nope/missing
# expect: unknown-icon @ 5:11
```

`issue-unknown-note-target.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: a
notes:
  - at: ghost
    text: Hello
# expect: unknown-note-target @ 6:9
```

`issue-unknown-parent.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: api
    parent: nowhere
# expect: unknown-parent @ 5:13
```

`issue-unknown-prop.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
colour: blue
# expect: unknown-prop @ 3:1
```

`issue-unknown-provider.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: acct
    provider: nope
# expect: unknown-provider @ 5:15
```

`issue-unsupported-version.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "1"
# expect: unsupported-version @ 2:10
```

`issue-wrong-type.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
nodes:
  - id: api
    title: [not, a, string]
# expect: wrong-type @ 5:12
```

`issue-yaml-duplicate-key.yaml.txt`:

```text
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
title: One
title: Two
# expect: yaml-duplicate-key @ 4:1
```

`issue-yaml-syntax.yaml.txt`:

```text
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
title: "unclosed
# expect: yaml-syntax @ 5:1
```

`issue-yaml-warning.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
title: !shout Hello
# expect: yaml-warning @ 3:8
```

`issue-zone-endpoint.yaml`:

```yaml
# yaml-language-server: $schema=../../../../schema/arch-diagram.v0.schema.json
diagram: "0"
zones:
  - id: vpc
    children:
      - id: api
nodes:
  - id: users
    type: actor
flows:
  - users -> vpc
# expect: zone-endpoint @ 11:14
```

**Check** (the command-line twin of `#spec-check`; needs DG-04's `public/icons/index.json` and `src/icons/lucide-map.ts`):

```sh
cd apps/diagram && node --input-type=module -e '
import { readFileSync, readdirSync } from "node:fs";
import { runnerImport } from "vite";
const load = async (id) => (await runnerImport(id, { configFile: false, logLevel: "error" })).module;
const { checkArchYaml } = await load("./src/spec/dialect/index.ts");
const { LUCIDE_ICONS } = await load("./src/icons/lucide-map.ts");
const index = JSON.parse(readFileSync("public/icons/index.json", "utf8"));
const icons = new Set([...Object.keys(index), ...Object.keys(LUCIDE_ICONS).map((k) => `lucide/${k}`)]);
const dir = "src/spec/dialect/__fixtures__/";
let failing = 0;
for (const name of readdirSync(dir).sort()) {
  const text = readFileSync(dir + name, "utf8");
  const want = [...text.matchAll(/^# expect: (.+)$/gm)].map((x) => x[1].trim()).filter((x) => x !== "none").sort();
  const got = checkArchYaml(text, icons).issues.map((i) => `${i.code} @ ${i.range.start.line}:${i.range.start.col}`).sort();
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failing++;
  console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify({ want, got }));
}
console.log(`${failing} failing`);
process.exitCode = failing ? 1 : 0;
'
```

34 `PASS` lines, then `0 failing`, exit 0. Also `pnpm exec prettier --check apps/diagram/src/spec` (from the repo root) is clean.

### 10. `src/spec/dialect/schema.ts`, `scripts/build-schema.mjs`, the generated schema

The schema is for the **authoring** form (what the editor sees). Entity fragments come from `toJsonSchema`; recursion, the flow shorthand, the `styles` map, the id pattern and the position rule are added by hand.

`src/spec/dialect/schema.ts`:

```ts
/**
 * JSON Schema (draft 2020-12) for the dialect's authoring form. Entity
 * fragments come from the ui definition base (toJsonSchema); recursion, the
 * flow shorthand, style maps and the position rule are added here by hand.
 * React-free.
 */
import { toJsonSchema, type JsonSchema } from "@elabs-ai/components-ui/definition";
import { FLOW_DEF, NODE_DEF, ROOT_DEF, STYLE_DEF, ZONE_DEF } from "./definitions";
import { ARROW_PATTERN, ID_SOURCE } from "./ids";

type Def = Parameters<typeof toJsonSchema>[0];

/** A definition's schema as a $defs entry: no $schema/title (only valid at the root). */
function fragment(def: Def): JsonSchema {
  const { $schema: _schema, title: _title, ...rest } = toJsonSchema(def);
  return rest;
}

function props(schema: JsonSchema): Record<string, JsonSchema> {
  return schema.properties as Record<string, JsonSchema>;
}

// P4: library gap — field.string has no pattern; the id grammar is added here.
function withIdPattern(schema: JsonSchema): JsonSchema {
  const all = props(schema);
  return { ...schema, properties: { ...all, id: { ...all.id, pattern: `^${ID_SOURCE}$` } } };
}

function withoutPosition(schema: JsonSchema): JsonSchema {
  const { position: _p, ...rest } = props(schema);
  return { ...schema, properties: rest };
}

export function buildArchSchema(): JsonSchema {
  const node = withIdPattern(fragment(NODE_DEF));
  const zone = withIdPattern(fragment(ZONE_DEF));
  const flowObject = fragment(FLOW_DEF);

  // P4: library gap — no recursive field kind; children point back at $defs by hand.
  const zoneWith = (zoneRef: string, nodeRef: string, base: JsonSchema): JsonSchema => ({
    ...base,
    properties: {
      ...props(base),
      children: {
        type: "array",
        description: "Nested zones and nodes.",
        items: { anyOf: [{ $ref: zoneRef }, { $ref: nodeRef }] },
      },
    },
  });

  // P4: library gap — no string pattern / patternProperties; the a -> b shorthand is written here.
  const { from: _f, to: _t, direction: _d, ...shorthandProps } = props(flowObject);
  const flowShorthandValue: JsonSchema = {
    type: "object",
    properties: shorthandProps,
    additionalProperties: false,
  };
  const flowItem: JsonSchema = {
    anyOf: [
      {
        type: "string",
        pattern: ARROW_PATTERN,
        description: "a -> b, a <- b, a <-> b",
      },
      {
        type: "object",
        minProperties: 1,
        maxProperties: 1,
        patternProperties: {
          [ARROW_PATTERN]: {
            anyOf: [{ type: "null" }, { type: "string" }, { $ref: "#/$defs/flowShorthandValue" }],
          },
        },
        additionalProperties: false,
      },
      { $ref: "#/$defs/flowObject" },
    ],
  };

  const root = toJsonSchema(ROOT_DEF);
  const rootProps = props(root);
  const { items: _zi, ...zonesBase } = rootProps.zones as JsonSchema;
  const { items: _ni, ...nodesBase } = rootProps.nodes as JsonSchema;

  return {
    ...root,
    title: "brand-ui architecture diagram (dialect v0)",
    properties: {
      ...rootProps,
      zones: zonesBase,
      nodes: nodesBase,
      flows: { type: "array", items: { $ref: "#/$defs/flowItem" } },
      // P4: library gap — no map-of field kind.
      styles: {
        type: "object",
        additionalProperties: { $ref: "#/$defs/style" },
      },
    },
    // P4: library gap — appliesWhen is not emitted as if/then; the position rule is written here.
    if: { required: ["layout"], properties: { layout: { const: "manual" } } },
    then: {
      properties: {
        zones: { type: "array", items: { $ref: "#/$defs/zone" } },
        nodes: { type: "array", items: { $ref: "#/$defs/node" } },
      },
    },
    else: {
      properties: {
        zones: { type: "array", items: { $ref: "#/$defs/zoneAuto" } },
        nodes: { type: "array", items: { $ref: "#/$defs/nodeAuto" } },
      },
    },
    $defs: {
      zone: zoneWith("#/$defs/zone", "#/$defs/node", zone),
      zoneAuto: zoneWith("#/$defs/zoneAuto", "#/$defs/nodeAuto", withoutPosition(zone)),
      node,
      nodeAuto: withoutPosition(node),
      flowItem,
      flowObject,
      flowShorthandValue,
      style: fragment(STYLE_DEF),
    },
  };
}
```

`scripts/build-schema.mjs`:

```js
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const { module } = await runnerImport(
  fileURLToPath(new URL("../src/spec/dialect/schema.ts", import.meta.url)),
  {
    root,
    configFile: false,
    logLevel: "error",
  },
);
const schema = module.buildArchSchema();
mkdirSync(new URL("../schema/", import.meta.url), { recursive: true });
writeFileSync(
  new URL("../schema/arch-diagram.v0.schema.json", import.meta.url),
  `${JSON.stringify(schema, null, 2)}\n`,
);
console.log(`arch-diagram.v0.schema.json: ${Object.keys(schema.$defs).length} $defs`);
```

**Check:** `pnpm --filter @elabs-ai/diagram schema:build` prints `arch-diagram.v0.schema.json: 8 $defs` and writes `apps/diagram/schema/arch-diagram.v0.schema.json`. Then validate once with an external validator (no app dependency is added; `pnpm dlx` fetches ajv-cli 5.0.0 into the pnpm cache). From `apps/diagram`:

```sh
pnpm dlx ajv-cli@5 validate --spec=draft2020 --strict=true -s schema/arch-diagram.v0.schema.json -d "src/spec/dialect/__fixtures__/valid-*.yaml"
```

prints `… valid` for all 7 `valid-*.yaml` files, exit 0. Then each of these must print `… invalid`, exit 1:

```sh
for f in position-without-manual bad-flow unknown-prop; do pnpm dlx ajv-cli@5 validate --spec=draft2020 --strict=true -s schema/arch-diagram.v0.schema.json -d "src/spec/dialect/__fixtures__/issue-$f.yaml" >/dev/null 2>&1; echo "$f exit $?"; done
```

Expected output: `position-without-manual exit 1`, `bad-flow exit 1`, `unknown-prop exit 1`. Quote both outputs in the report. (The schema checks structure only: all 12 structural `issue-*` fixtures are schema-invalid; the cross-reference fixtures such as `issue-unknown-endpoint.yaml` are schema-valid by design.)

### 11. The `#spec-check` route — `src/dev/spec-check-view.tsx` and `src/app.tsx`

`src/dev/spec-check-view.tsx` (ui names from the root barrel: `Badge` `packages/ui/src/index.ts:163`, `StatusBadge` `:255`, `Table*` `:258`, `Heading`/`Text` `:275`; props in verified-apis.md → ui/definition (DG-09)):

```tsx
import {
  Badge,
  Heading,
  StatusBadge,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@elabs-ai/components-ui";
import iconIndex from "../../public/icons/index.json";
import { LUCIDE_ICONS } from "../icons/lucide-map";
import { checkArchYaml, type ArchCheckResult, type ArchIssue } from "../spec/dialect";

/** Every fixture as raw text, keyed by its path ("../spec/dialect/__fixtures__/valid-min.yaml"). */
const FIXTURES = import.meta.glob<string>(
  // *.yaml.txt: the two fixtures that are not valid YAML (Prettier cannot parse them).
  ["../spec/dialect/__fixtures__/*.yaml", "../spec/dialect/__fixtures__/*.yaml.txt"],
  {
    query: "?raw",
    import: "default",
    eager: true,
  },
);

/** DG-04's vendor index + the reserved lucide/ names. */
const ICON_NAMES: ReadonlySet<string> = new Set([
  ...Object.keys(iconIndex),
  ...Object.keys(LUCIDE_ICONS).map((name) => `lucide/${name}`),
]);

/** Fixture pairs whose ASTs must be identical once `path` and `form` are dropped. */
const SAME_AST = [
  ["valid-sugar-shorthand.yaml", "valid-sugar-object.yaml"],
  ["valid-nesting-children.yaml", "valid-nesting-parent.yaml"],
] as const;

const EXPECT = /^# expect: (.+)$/gm;

const SEVERITY_BADGE = {
  error: "destructive",
  warning: "warning",
  info: "info",
} as const;

interface FixtureRow {
  name: string;
  expected: string[];
  actual: string[];
  pass: boolean;
  result: ArchCheckResult;
}

const label = (i: ArchIssue) =>
  `${i.code} @ ${i.range?.start.line ?? 0}:${i.range?.start.col ?? 0}`;

function runFixtures(): FixtureRow[] {
  return Object.entries(FIXTURES)
    .map(([path, text]) => {
      const name = path.split("/").pop() ?? path;
      const expected = [...text.matchAll(EXPECT)]
        .map((m) => (m[1] ?? "").trim())
        .filter((e) => e !== "none");
      const result = checkArchYaml(text, ICON_NAMES);
      const actual = result.issues.map(label);
      const pass = JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
      return { name, expected, actual, pass, result };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** JSON with sorted keys, without `path` and `form` — two ASTs from different sugar compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (key, v: unknown) => {
    if (key === "path" || key === "form") return undefined;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
    }
    return v;
  });
}

const ROWS = runFixtures();
const PAIRS = SAME_AST.map(([a, b]) => {
  const left = ROWS.find((r) => r.name === a)?.result.ast;
  const right = ROWS.find((r) => r.name === b)?.result.ast;
  return {
    a,
    b,
    pass: left != null && right != null && canonical(left) === canonical(right),
  };
});

export function SpecCheckView() {
  const passed = ROWS.filter((r) => r.pass).length + PAIRS.filter((p) => p.pass).length;
  const total = ROWS.length + PAIRS.length;
  return (
    <main className="min-h-dvh bg-background p-8 text-foreground">
      <Heading level={1}>Spec check</Heading>
      <Text className="mt-2" tone="muted">
        {passed} of {total} checks pass. Each fixture&rsquo;s “# expect:” lines must match its
        issues exactly.
      </Text>

      <Table className="mt-6">
        <TableCaption>Dialect v0 fixtures</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Fixture</TableHead>
            <TableHead>Result</TableHead>
            <TableHead>Expected</TableHead>
            <TableHead>Issues found</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {ROWS.map((row) => (
            <TableRow key={row.name} data-pass={row.pass}>
              <TableCell>
                <Text as="span" variant="code">
                  {row.name}
                </Text>
              </TableCell>
              <TableCell>
                <StatusBadge status={row.pass ? "complete" : "failed"}>
                  {row.pass ? "Pass" : "Fail"}
                </StatusBadge>
              </TableCell>
              <TableCell>
                <Text as="span" variant="code">
                  {row.expected.length ? row.expected.join(", ") : "none"}
                </Text>
              </TableCell>
              <TableCell>
                <ul className="flex flex-col gap-1">
                  {row.result.issues.map((i) => (
                    <li key={`${label(i)}-${i.path}`} className="flex min-w-0 items-center gap-2">
                      <Badge variant={SEVERITY_BADGE[i.severity]}>{i.severity}</Badge>
                      <Text as="span" variant="code">
                        {label(i)}
                      </Text>
                      <Text
                        as="span"
                        variant="caption"
                        tone="muted"
                        className="min-w-0 break-words"
                      >
                        {i.message}
                      </Text>
                    </li>
                  ))}
                </ul>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Table className="mt-6">
        <TableCaption>Sugar and nesting give the same AST</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Pair</TableHead>
            <TableHead>Result</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {PAIRS.map((p) => (
            <TableRow key={p.a} data-pass={p.pass}>
              <TableCell>
                <Text as="span" variant="code">
                  {p.a} = {p.b}
                </Text>
              </TableCell>
              <TableCell>
                <StatusBadge status={p.pass ? "complete" : "failed"}>
                  {p.pass ? "Pass" : "Fail"}
                </StatusBadge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </main>
  );
}
```

Wire the route in `src/app.tsx`. `app.tsx` edits are **append-only**: add lines, change none, and end every added line with `// DG-09`.

- **If `app.tsx` already switches on `location.hash`** (DG-04 `#icons`, DG-05 `#nodes`, DG-06 `#zones` or DG-07 `#edges` added one): add one `"#spec-check"` branch that returns `<SpecCheckView />` in the same style, plus the `SpecCheckView` import. Do **not** create `use-hash.ts`.
- **Else** create `src/dev/use-hash.ts`:

```ts
import { useSyncExternalStore } from "react";

/** The current `location.hash` ("#spec-check"), re-read on every `hashchange`. */
function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function useHash(): string {
  return useSyncExternalStore(subscribeHash, () => window.location.hash);
}
```

Then (else-branch only) add exactly these four lines to `app.tsx` (shown against main @ e3d2b7d3 — the two imports after the last import, the two body lines directly after the `useState` line, so no hook runs after the early return):

```diff
 import { CanvasPane } from "./panes/canvas-pane";
+import { SpecCheckView } from "./dev/spec-check-view"; // DG-09
+import { useHash } from "./dev/use-hash"; // DG-09
@@
   const [text, setText] = useState(SAMPLE_YAML);
+  const hash = useHash(); // DG-09
+  if (hash === "#spec-check") return <SpecCheckView />; // DG-09
```

**Check:** `typecheck:local` exit 0; `lint:local` exit 0 with warnings only from `conventions/i18n-strings` (the view adds 11); `git diff apps/diagram/src/app.tsx | grep '^[-+][^-+]'` shows only `+` lines, each ending in `// DG-09`.

### 12. `docs/dialect-v0.md`

The reference for authors and later items. Sections, in order:

1. **Overview** — the two layers (plan D1), the modeline, `diagram: "0"`.
2. **Top level** — every root key with type, allowed values, default and a one-line example (`title`, `direction`, `nodeStyle`, `theme`, `legend`, `layout`, `zones`, `nodes`, `flows`, `styles`, `notes`).
3. **Zones**, 4. **Nodes**, 5. **Flows**, 6. **Styles and classes**, 7. **Notes** — same columns; for flows, all three written forms side by side with the object they expand to; for nesting, `children:` and `parent:` side by side (plan D11).
4. **Ids** — the grammar (`ids.ts`) and the one shared id space.
5. **Positions** — only under `layout: manual` (plan L158).
6. **Issue codes** — the table under **Issue codes** below (code, severity, message, fixture).
7. **Schema** — how to regenerate (`schema:build`) and the ajv command from step 10.

**Check:**

```sh
cd apps/diagram
for k in diagram title direction nodeStyle theme legend layout zones nodes flows styles notes id kind owner provider icon class collapsed parent position children subtitle description type variant badges tone href text from to label style animated secure protocol schedule step at badge; do grep -q "\`$k\`" docs/dialect-v0.md || echo "missing key $k"; done
for c in $(grep -oE '^  "[a-z-]+":' src/spec/dialect/issues.ts | tr -d ' ":'); do grep -q "\`$c\`" docs/dialect-v0.md || echo "missing code $c"; done
```

prints nothing.

### 13. `docs/findings/DG-09-definition-gaps.md`

Format of `docs/findings/README.md` (what, where it bit, proposed API). One section per gap, each with the `// P4: library gap` location in this app and the ui source line from **Finding**:

1. No recursive/`$ref` field kind (zone `children:`) — `definitions.ts` `OPEN_ENTRY`, `schema.ts` `zoneWith`. Proposed: `field.ref(() => DEF)` emitted as `$ref`.
2. No map-of field kind (`styles:`) — `definitions.ts`, `schema.ts`. Proposed: `field.record({ of })` → `additionalProperties: <schema>`.
3. No string `pattern` (ids) and no `patternProperties` (flow shorthand keys) — `schema.ts` `withIdPattern`, `flowItem`. Proposed: `field.string({ pattern })`, validated by `validateProps` as well.
4. `appliesWhen` is sibling-only and not emitted to JSON Schema; the cross-entity rule "`position` only when root `layout: manual`" is hand-written — `schema.ts` `if`/`then`/`else`, `validate.ts`. Proposed: emit `appliesWhen` as `if`/`then`.
5. `toJsonSchema` has no fragment mode (always `$schema` + `title`) — `schema.ts` `fragment()`. Proposed: `toJsonSchema(def, { fragment: true })`.
6. `SpecIssueSeverity` has no `"info"` — `issues.ts` (`zone-endpoint` is info). Proposed: add `"info"`.
7. Plus every DG-04 icon name the plan sample uses that the index lacks (step 9), if any.

**Check:** the file exists and has 6 or 7 `##` sections: `grep -c '^## ' apps/diagram/docs/findings/DG-09-definition-gaps.md`.

### 14. Gates

From the repo root:

```sh
pnpm --filter @elabs-ai/diagram typecheck:local
pnpm --filter @elabs-ai/diagram lint:local
pnpm brand-ui audit --strict apps/diagram/src
pnpm exec prettier --check apps/diagram/src apps/diagram/scripts apps/diagram/schema apps/diagram/package.json apps/diagram/docs/dialect-v0.md apps/diagram/docs/findings/DG-09-definition-gaps.md
pnpm check
git status --short
```

**Check:** exit 0 each; lint warnings only `conventions/i18n-strings`; audit 0 findings; Prettier clean; `git status` lists only paths from `touches`.

## Issue codes

Severity decides `ok` (`false` if any `error`). Range = what the issue's `range` covers; start position of the example fixture in the last column.

| Code                      | Severity | Raised by                                                    | Message (template)                                                                                                                                                                                                                      | Range                        | Example fixture @ line:col                                        |
| ------------------------- | -------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------- |
| `yaml-syntax`             | error    | `parse.ts` (every `doc.errors` entry except `DUPLICATE_KEY`) | yaml's first message line without "at line …", plus "." — e.g. `Missing closing "quote.`                                                                                                                                                | yaml's `pos`                 | `issue-yaml-syntax.yaml.txt` @ 5:1                                |
| `yaml-duplicate-key`      | error    | `parse.ts` (`DUPLICATE_KEY`)                                 | `Map keys must be unique.`                                                                                                                                                                                                              | yaml's `pos`                 | `issue-yaml-duplicate-key.yaml.txt` @ 4:1                         |
| `yaml-warning`            | warning  | `parse.ts` (`doc.warnings`)                                  | yaml's message — e.g. `Unresolved tag: !shout.`                                                                                                                                                                                         | yaml's `pos`                 | `issue-yaml-warning.yaml` @ 3:8                                   |
| `not-a-diagram`           | error    | `normalize.ts`                                               | `This is not an architecture diagram: the file needs a top-level mapping that starts with diagram: "0".`                                                                                                                                | the document                 | `issue-not-a-diagram.yaml` @ 2:1                                  |
| `unsupported-version`     | error    | `normalize.ts`                                               | `diagram: <value as JSON> is not supported; this app reads dialect "0".`                                                                                                                                                                | value of `diagram`           | `issue-unsupported-version.yaml` @ 2:10                           |
| `unknown-prop`            | warning  | ui `validateProps`                                           | `"<key>" is not a prop of <Diagram \| Zone \| Node \| Flow \| Style>.`                                                                                                                                                                  | the key                      | `issue-unknown-prop.yaml` @ 3:1                                   |
| `wrong-type`              | error    | ui `validateProps` (its `not-an-object` is mapped here too)  | `"<path>" must be <a string \| a number \| true or false \| …>.`                                                                                                                                                                        | the value                    | `issue-wrong-type.yaml` @ 5:12                                    |
| `not-in-enum`             | error    | ui `validateProps`                                           | `"<path>" must be one of "LR", "TB".` (the field's values)                                                                                                                                                                              | the value                    | `issue-not-in-enum.yaml` @ 3:12                                   |
| `missing-prop`            | error    | ui `validateProps`                                           | `"<path>" is required.`                                                                                                                                                                                                                 | the enclosing entry          | `issue-missing-prop.yaml` @ 4:5                                   |
| `out-of-range`            | error    | ui `validateProps`                                           | `"<path>" must have a value at least 1.`                                                                                                                                                                                                | the value                    | `issue-out-of-range.yaml` @ 7:29                                  |
| `bad-id`                  | error    | `normalize.ts`                                               | `"<id>" is not a valid id: use letters, digits, _ and -, starting with a letter or _.`                                                                                                                                                  | value of `id`                | `issue-bad-id.yaml` @ 4:9                                         |
| `ambiguous-entry`         | error    | `normalize.ts`                                               | `This entry mixes zone keys (<keys>) and node keys (<keys>); split it into a zone and a node.`                                                                                                                                          | the entry                    | `issue-ambiguous-entry.yaml` @ 6:9                                |
| `parent-conflict`         | error    | `normalize.ts`                                               | `"<id>" is nested in "<zone>" but says parent: <other>; remove one of the two.`                                                                                                                                                         | value of `parent`            | `issue-parent-conflict.yaml` @ 7:17                               |
| `bad-flow`                | error    | `normalize.ts`                                               | `Flow "<text>" is not "a -> b"; ids use letters, digits, _ and -.` · `The shorthand "<key>" already names both ends; remove from, to and direction from its value.` · `The value of "<key>" must be a label or a mapping of flow keys.` | the flow item                | `issue-bad-flow.yaml` @ 7:5                                       |
| `duplicate-id`            | error    | `validate.ts`                                                | `The id "<id>" is used twice; ids must be unique.`                                                                                                                                                                                      | value of the second `id`     | `issue-duplicate-id.yaml` @ 6:9                                   |
| `unknown-parent`          | error    | `validate.ts`                                                | `No zone has the id "<id>".`                                                                                                                                                                                                            | value of `parent`            | `issue-unknown-parent.yaml` @ 5:13                                |
| `parent-not-zone`         | error    | `validate.ts`                                                | `"<id>" is a node; parent must name a zone.`                                                                                                                                                                                            | value of `parent`            | `issue-parent-not-zone.yaml` @ 6:13                               |
| `parent-cycle`            | error    | `validate.ts` (one per zone on the cycle)                    | `Zone "<id>" ends up inside itself through parent:.`                                                                                                                                                                                    | value of `parent`            | `issue-parent-cycle.yaml` @ 5:13 and 7:13                         |
| `external-in-zone`        | warning  | `validate.ts`                                                | `"<id>" is external but sits inside zone "<zone>"; external nodes usually live outside every zone.`                                                                                                                                     | the entry                    | `issue-external-in-zone.yaml` @ 6:9                               |
| `position-without-manual` | error    | `validate.ts`                                                | `position: is only read under layout: manual; remove it or set layout: manual.`                                                                                                                                                         | the key                      | `issue-position-without-manual.yaml` @ 5:5                        |
| `unknown-endpoint`        | error    | `validate.ts`                                                | `No node or zone has the id "<id>".`                                                                                                                                                                                                    | the id (inside `a -> b` too) | `issue-unknown-endpoint.yaml` @ 6:10                              |
| `zone-endpoint`           | info     | `validate.ts`                                                | `"<id>" is a zone; the edge attaches to the zone's border.`                                                                                                                                                                             | the id                       | `issue-zone-endpoint.yaml` @ 11:14                                |
| `duplicate-step`          | warning  | `validate.ts`                                                | `step: <n> is also used by <from> -> <to>; steps number a walkthrough and should be unique.`                                                                                                                                            | value of the second `step`   | `issue-duplicate-step.yaml` @ 8:21                                |
| `unknown-class`           | warning  | `validate.ts`                                                | `No style named "<name>" under styles:.`                                                                                                                                                                                                | the list item                | `issue-unknown-class.yaml` @ 5:13                                 |
| `unknown-icon`            | warning  | `validate.ts`                                                | `No icon named "<name>"; the node falls back to its type icon.`                                                                                                                                                                         | value of `icon`              | `issue-unknown-icon.yaml` @ 5:11 (also `valid-full.yaml` @ 24:19) |
| `unknown-provider`        | warning  | `validate.ts`                                                | `No icon pack named "<name>"; the zone shows no provider logo.`                                                                                                                                                                         | value of `provider`          | `issue-unknown-provider.yaml` @ 5:15                              |
| `unknown-note-target`     | error    | `validate.ts`                                                | `No node or zone has the id "<id>".`                                                                                                                                                                                                    | value of `at`                | `issue-unknown-note-target.yaml` @ 6:9                            |

## Fixtures

| File                                 | Expect                                       | What it covers                                               |
| ------------------------------------ | -------------------------------------------- | ------------------------------------------------------------ |
| `valid-min.yaml`                     | none                                         | smallest diagram: one node                                   |
| `valid-full.yaml`                    | `unknown-icon @ 24:19` (+ step 9 rule)       | the plan §4 sample, body verbatim                            |
| `valid-manual.yaml`                  | none                                         | `layout: manual` with `position` on a zone and a nested node |
| `valid-nesting-children.yaml`        | none                                         | `children:` nesting, three levels                            |
| `valid-nesting-parent.yaml`          | none                                         | the same tree via `parent:` (same AST)                       |
| `valid-sugar-shorthand.yaml`         | none                                         | `a -> b: label`, `a <- b: { … }`                             |
| `valid-sugar-object.yaml`            | none                                         | the same two flows as objects (same AST)                     |
| `issue-ambiguous-entry.yaml`         | `ambiguous-entry @ 6:9`                      | child with `kind` and `type`                                 |
| `issue-bad-flow.yaml`                | `bad-flow @ 7:5`                             | `a => b`                                                     |
| `issue-bad-id.yaml`                  | `bad-id @ 4:9`                               | `id: my api`                                                 |
| `issue-duplicate-id.yaml`            | `duplicate-id @ 6:9`                         | zone and node both `api`                                     |
| `issue-duplicate-step.yaml`          | `duplicate-step @ 8:21`                      | two flows with `step: 1`                                     |
| `issue-external-in-zone.yaml`        | `external-in-zone @ 6:9`                     | `type: external` under a zone                                |
| `issue-missing-prop.yaml`            | `missing-prop @ 4:5`                         | node without `id`                                            |
| `issue-not-a-diagram.yaml`           | `not-a-diagram @ 2:1`                        | no `diagram:` key                                            |
| `issue-not-in-enum.yaml`             | `not-in-enum @ 3:12`                         | `direction: RL`                                              |
| `issue-out-of-range.yaml`            | `out-of-range @ 7:29`                        | `step: 0`                                                    |
| `issue-parent-conflict.yaml`         | `parent-conflict @ 7:17`                     | nested in `a`, says `parent: b`                              |
| `issue-parent-cycle.yaml`            | `parent-cycle @ 5:13`, `parent-cycle @ 7:13` | `a` → `b` → `a`                                              |
| `issue-parent-not-zone.yaml`         | `parent-not-zone @ 6:13`                     | `parent:` names a node                                       |
| `issue-position-without-manual.yaml` | `position-without-manual @ 5:5`              | `position` under `layout: auto`                              |
| `issue-unknown-class.yaml`           | `unknown-class @ 5:13`                       | `class: [pii]`, no `styles`                                  |
| `issue-unknown-endpoint.yaml`        | `unknown-endpoint @ 6:10`                    | `a -> ghost`                                                 |
| `issue-unknown-icon.yaml`            | `unknown-icon @ 5:11`                        | `nope/missing`                                               |
| `issue-unknown-note-target.yaml`     | `unknown-note-target @ 6:9`                  | note `at: ghost`                                             |
| `issue-unknown-parent.yaml`          | `unknown-parent @ 5:13`                      | `parent: nowhere`                                            |
| `issue-unknown-prop.yaml`            | `unknown-prop @ 3:1`                         | `colour: blue`                                               |
| `issue-unknown-provider.yaml`        | `unknown-provider @ 5:15`                    | `provider: nope`                                             |
| `issue-unsupported-version.yaml`     | `unsupported-version @ 2:10`                 | `diagram: "1"`                                               |
| `issue-wrong-type.yaml`              | `wrong-type @ 5:12`                          | `title` is a list                                            |
| `issue-yaml-duplicate-key.yaml.txt`  | `yaml-duplicate-key @ 4:1`                   | `title:` twice                                               |
| `issue-yaml-syntax.yaml.txt`         | `yaml-syntax @ 5:1`                          | unclosed quote (error at end of file)                        |
| `issue-yaml-warning.yaml`            | `yaml-warning @ 3:8`                         | unknown tag `!shout`                                         |
| `issue-zone-endpoint.yaml`           | `zone-endpoint @ 11:14`                      | `users -> vpc`                                               |

## Acceptance

- Step 9 check: 34 `PASS`, `0 failing` (quoted).
- Step 10: `8 $defs`; ajv output for the valid run and the three invalid runs (quoted).
- Step 8 purity output (quoted).
- Browser: `pnpm --filter @elabs-ai/diagram dev`, open http://localhost:5180/#spec-check. The page shows the heading "Spec check" and **"36 of 36 checks pass"**; all 34 fixture rows and both pair rows show **Pass**; `document.querySelectorAll('tr[data-pass="false"]').length` is `0` in the console. Clearing the hash returns to the DG-02 shell without a reload. Screenshots in `light` and `dark`.

## Test / gate

`pnpm --filter @elabs-ai/diagram typecheck:local` · `pnpm --filter @elabs-ai/diagram lint:local` · `pnpm brand-ui audit --strict apps/diagram/src` · the step 9 command · the browser check above. No vitest (the app is off-CI; the route is the test).

## Stop conditions

- A `yaml` or `@elabs-ai/components-ui/definition` name or signature differs from **Finding** / verified-apis.md → open the file named there, adapt, quote the new line in the report.
- `runnerImport` is not exported by the installed `vite` → stop and report (do not add `tsx`, `jiti` or any other runner).
- `valid-full.yaml` fails the step 9 check with anything other than extra `unknown-icon`/`unknown-provider` at the positions listed in step 9 → stop and report the issue list. Never edit lines 1–76 of that file.
- Plan lines 74/150 are not the modeline and the closing fence (step 9) → the plan moved; stop.
- `pnpm check` fails on a DG-09 file → quote the rule and stop; do not add an exemption.
- A needed change outside `touches` (e.g. a shared icon-name module) → stop and report.

## Notes for later items

- **DG-10:** `zones`/`nodes` are in document pre-order, but `parent:` may point forward (`valid-nesting-parent.yaml`), so sort parents before children when building React Flow nodes (verified-apis.md → flow: parents must precede children).
- **DG-12:** issue `range.start`/`range.end` are 1-based `line`/`col` = Monaco `startLineNumber`/`startColumn`/`endLineNumber`/`endColumn`; severity `error` → `MarkerSeverity.Error`, `warning` → `Warning`, `info` → `Info`. Build the icon set as the view does.
- **DG-14:** `parseArchYaml(text).doc` is the `Document.Parsed` to write back through; `ArchFlowSpec.form` says how a flow was written.

## Resolved questions (orchestrator, 2026-09-26)

Maintainer answers (recorded in plan §11) and orchestrator rulings from the plan's principles (§10: flat, defaults, forgiving). Build to these; they supersede anything above that reads differently.

1. **Top-level `nodes:`** — yes (maintainer). A root `nodes:` list for items outside every zone.
2. **Zone or node inside `children:`** — classify by keys as designed: an entry is a zone iff it has `children`, `kind` or `owner`; otherwise a node. Mixing zone-only and node-only keys is `ambiguous-entry` (error).
3. **`a <- b`** — keep the order, flip the arrowhead (maintainer): `from: a, to: b, direction: back`.
4. **Defaults** — as designed (zone `kind: generic`, node `type: service`, flow `kind: data`, `direction: forward`, `title` = id). **Owner:** a nested zone without `owner:` inherits the enclosing zone's owner (maintainer); the parser leaves it absent in the AST and DG-10 resolves it. The validator warns (`missing-owner`, warning) only for a **top-level** zone without `owner`.
5. **`badges` + `styles`** — as designed (a style carries `tone` and `badge`).
6. **Extra keys** — accepted as designed (node `text`; zone `subtitle`/`icon`/`description`).
7. **Id grammar** — as designed; one id space for zones and nodes.
8. **Manual layout** — as designed: `position` on zones and nodes; zone size derives from children (DG-06 auto-fit), not part of v0.
9. **`diagram: 0`** — accepted as `"0"` (forgiving).
10. **Sample icon names** — DG-04 was told to provide `microsoft/sql-server`, `sap/s4hana`, `org/{cloud,data-integration-cloud,data-gateway,sense-enterprise}`, `snowflake/warehouse`. Re-check against the merged `public/icons/index.json` in step 9; an expected warning is fine only for a name DG-04 reports as missing.
11. **Modeline path** — as designed.
12. **`info` severity** — as designed; keep the finding.
13. **Normalized-form schema** — not built (plan asks only for the authoring schema).
14. **README row** — the README now lists DG-01, DG-04.

## Orchestrator additions (wave 1 merged, 2026-09-26 — against `diagram/integrate` fef46ebf)

These supersede the step text where they differ.

15. **Route (step 11):** `app.tsx` already switches on the hash through `useHash` from `src/routes/use-hash.ts` (DG-04…07). Take step 11's first branch only: one `#spec-check` branch plus the `SpecCheckView` import, both marked `// DG-09`. Do not create `src/dev/use-hash.ts` (removed from `touches`).
16. **Icon names in the view (step 11):** import `ICON_INDEX` from `../icons/register-packs` (DG-04, the same `index.json` already imported once) instead of `import iconIndex from "../../public/icons/index.json"`, and build the set from `Object.keys(ICON_INDEX)` plus the `lucide/*` names — one import of the public JSON in the app, so Vite logs its public-directory warning once, not twice.
17. **Sample icon names (question 10):** all present in the merged index — `microsoft/sql-server`, `sap/s4hana`, `org/cloud`, `org/data-integration-cloud`, `org/data-gateway`, `org/sense-enterprise`, `snowflake/warehouse`, `azure/virtual-machine`, `databricks/databricks` (checked with `node -e` against `public/icons/index.json`). `aws/s3` does not exist (AWS names are service slugs such as `aws/simple-storage-service`); `clickhouse/cloud` does not exist (the pack has `clickhouse/clickhouse`, `clickhouse/clickpipes`). A fixture using either expects `unknown-icon`.
18. **Vocabulary parity:** `ZONE_KINDS`, `ZONE_OWNERS`, `FLOW_KINDS`, `FLOW_STYLES`, `FLOW_SECURE`, `FLOW_DIRECTIONS` and `NODE_TYPES` match the merged component types value for value (`src/nodes/zone-data.ts`, `src/edges/data-flow-edge-data.ts`, `src/nodes/arch-node-data.ts`). Keep `src/spec/**` independent of those files (purity check); DG-10 asserts the parity at compile time.
19. **`class-variance-authority`** is now an app dependency (plan §11); `pnpm add yaml` must leave the lockfile diff to the `yaml` entries only — revert any unrelated churn (`git diff pnpm-lock.yaml`) before committing.

## Orchestrator additions (wave-2 hardening, 2026-09-26 — against `diagram/integrate` ee5c91dc)

These supersede the step text where they differ.

20. **`missing-owner` (Resolved question 4 was not in the code).** `validate.ts` emits `missing-owner` (severity `warning`) for every **top-level** zone without `owner:`; nested zones never get it (they inherit, resolved by DG-10). Message: `Zone "<id>" has no owner; it is drawn as customer.` Anchor it like the other zone-level codes (the zone's `id` value). Add a row to the Issue codes table, a fixture `issue-missing-owner.yaml` (`# expect: missing-owner @ l:c`), a row to the Fixtures table, and a line in `docs/dialect-v0.md`. Any existing fixture whose top-level zone has no owner gains its `# expect:` line at the end (never move lines). The plan §4 sample gives every top-level zone an owner, so `valid-full.yaml` is unaffected.
21. **`valid-full.yaml` expects no issues.** `microsoft/sql-server` is in the merged index (addition 17), so step 9's create command ends with `echo '# expect: none'` instead of `unknown-icon @ 24:19`; drop "(also `valid-full.yaml` @ 24:19)" from the `unknown-icon` row and fix the Fixtures row. Step 9's rule for extra `unknown-icon`/`unknown-provider` lines still applies.
22. **`schema:build` is allowed.** It generates a file; it is not a `test`/`build`/`typecheck`/`lint` gate and Turbo never runs it. Do not add any other script.
23. **`ArchCheckResult` stays as written** (no `sourceMap` on it). DG-10 re-parses only when flow-spec issues exist, which is rare; not worth widening DG-09's surface.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-09-dialect-parser-validator-schema.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-09
title: "Dialect v0 parser (yaml, positions kept), validator with line/col issues, JSON Schema"
status: done
priority: P0
effort: M (2–3 days)
wave: 2
depends_on: [DG-01, DG-04]
blocks: [DG-10]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/package.json (dependency `yaml`; script `schema:build`)
  - pnpm-lock.yaml (the `yaml` entry for the app, written by `pnpm add`)
  - apps/diagram/src/vite-env.d.ts (new if absent — `vite/client` types for `import.meta.glob`)
  - apps/diagram/src/spec/dialect/types.ts (new — vocabulary + normalized AST)
  - apps/diagram/src/spec/dialect/ids.ts (new — id grammar + flow arrow)
  - apps/diagram/src/spec/dialect/definitions.ts (new — entity definitions on the ui definition base)
  - apps/diagram/src/spec/dialect/issues.ts (new — issue codes, severities, `ArchIssue`)
  - apps/diagram/src/spec/dialect/source-map.ts (new — path → offsets → 1-based line/col)
  - apps/diagram/src/spec/dialect/parse.ts (new — `yaml` → plain value + source map)
  - apps/diagram/src/spec/dialect/normalize.ts (new — sugar expansion + field checks)
  - apps/diagram/src/spec/dialect/validate.ts (new — cross-reference checks)
  - apps/diagram/src/spec/dialect/schema.ts (new — JSON Schema builder)
  - apps/diagram/src/spec/dialect/index.ts (new — `checkArchYaml` + public surface)
  - apps/diagram/src/spec/dialect/__fixtures__/*.yaml (32 new) and *.yaml.txt (2 new)
  - apps/diagram/schema/arch-diagram.v0.schema.json (new, generated)
  - apps/diagram/scripts/build-schema.mjs (new)
  - apps/diagram/src/dev/spec-check-view.tsx (new — the `#spec-check` view)
  - apps/diagram/src/app.tsx (hash route `#spec-check`, append-only `// DG-09`)
  - apps/diagram/docs/dialect-v0.md (new — the reference)
  - apps/diagram/docs/findings/DG-09-definition-gaps.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D1, D11, D12, §4; docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md §3.2, §4.4; apps/diagram/docs/verified-apis.md → yaml (DG-09), ui/definition (DG-09)
```
