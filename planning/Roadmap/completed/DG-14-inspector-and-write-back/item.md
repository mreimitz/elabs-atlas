---
type: "Roadmap Item"
title: "Inspector via SchemaForm from the node/edge/zone definitions; edits write back to YAML preserving comments and order"
description: "Inspector via SchemaForm from the node/edge/zone definitions; edits write back to YAML preserving comments and order"
tags: ["roadmap","DG-14","P1"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P1"
effort: "M (2–3 days)"
depends_on: ["DG-12","DG-13"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D2, §3 harvest map, §9 (write-back fidelity); flow review §4.5"
---


# DG-14 Inspector + write-back

Read `docs/verified-apis.md` → **Wave 3 (DG-14 … DG-18)**, **ui**, **flow**, **State (DG-12)** and **Browser checks**, then DG-12's item file and `docs/findings/DG-12-editor-integration.md`. DG-12 and DG-13 are merged (`diagram/integrate` 62aa5f55). This item also lays the seams DG-15 … DG-18 build on (top-bar slots, canvas prop slices, the store's edit section, the one `<Toaster />`): type them exactly, the later items' diffs assume these lines.

Every code block below is copied from branch `diagram/harden3-w3-dg14` (commit 8a3aef0c; its code is commit de5a482d on top of 62aa5f55). `git diff 62aa5f55 de5a482d -- apps/diagram` is exactly steps 1–7, and step 9's file is the one at 8a3aef0c. The code typechecked, linted (0 errors), passed Prettier and the audit, and was driven in Chromium. Step 8 marks which checks ran during hardening. **Type the files in exactly as given** (or cherry-pick de5a482d and 8a3aef0c onto `diagram/integrate` and then run every Check). Do not redesign.

## Finding

- **Starting point (62aa5f55).** The canvas has no delete: `panes/canvas-pane.tsx` passes `deleteKeyCode={null}` with the comment "No canvas delete: the YAML is the source of truth (plan D2), no undo yet (DG-16)". There is no inspector, and `main.tsx` mounts no `Toaster`. The top bar shows a disabled "Export" button and folds its controls into "Diagram options" below `COMPACT_BELOW = 1024`. `src/main.tsx` renders in `<StrictMode>` (L18).
- **Store (DG-12).** `diagramStore` / `diagramActions` / `useDiagram` in `state/diagram-store.ts`; `compileNow()` and the `pending` debounce timer are module-level. `loadText` bumps `loadCount`; `selectedId` plus `selectionOrigin` drive the editor ↔ canvas selection. DG-10's `origin` maps a FlowSpec path (`nodes[i]`, `edges[i]`) to the dialect path it came from (`zones[0].children[1]`, `flows[3]`); DG-09's AST gives every zone, node and flow its `path` and the source map its offsets.
- **Forms (ui).** `SchemaFormProvider` (`packages/ui/src/components/schema-form/schema-form.tsx:170`; props L141: `spec` L143, controlled `values?` L148, `onChange?` L150), `SchemaFormRoot` (L1273), `SchemaFormFields` (L849), all exported from `packages/ui/src/index.ts:241`. `FormSpec` (`schema-form-spec.ts:333`) has `fields` and `sections?` (L318; a section can start `collapsed`, L330). `FieldSpec` (L206) carries `readOnly` (L98), `visibleWhen: { field, equals }` (L86; evaluated at L483–484), string `multiline` (L112) and a `list` kind (L164). `FormValue` L340, `FormValues` L350.
- **Gap, controlled forms.** Controlled `SchemaFormProvider` drops every other keystroke under React 19 StrictMode (measured; findings §1): typing " (Kafka)" left "Amazon MSK(ak)". The inspector therefore runs the form uncontrolled and re-seeds it with a new `key`.
- **Gaps, field kinds.** The enum control cannot clear a value (§2); there is no tag input and no icon picker (§3); `visibleWhen` has no "one of" (§4); the merged field table (`planOf`) is not exported (§5).
- **Definitions (ui/definition).** `FieldTier = "essential" | "advanced"` (`packages/ui/src/lib/definition/field.ts:37`), `FieldOptions.tier?` (L78) and `appliesWhen?` (L79; `AppliesWhen` L50 has `equals` and `in`), `AnyField` (L197), `AnyComponentDefinition` (`component-definition.ts:69`, `fields` L75), exported from `lib/definition/index.ts` (L11, L59). DG-09's `definitions.ts` defines `ROOT_DEF` L72, `ZONE_DEF` L130, `NODE_DEF` L172, `FLOW_DEF` L215 and `STYLE_DEF` L249 — no note definition, so notes get no form.
- **Panel (flow).** `InspectorPanel` (`packages/flow/src/inspector-panel/inspector-panel.tsx:45`; props L9–36: `title` L10, `children` L11, `onClose` L12, `emptyMessage` L14, `hasSelection` L16, `selectionKey` L23, `open` L29, `defaultOpen` L30, `onOpenChange` L31, `side` L33, `width` L35, `className` L36), exported from `packages/flow/src/index.ts:26`. It reserves its width beside its host through a spacer; its empty message renders inside a `<p>` (§6); it has no small-screen form (§11).
- **Delete (React Flow).** `deleteKeyCode?: KeyCode | null` (`@xyflow/react` 12.11.1 `dist/esm/types/component-props.d.ts:275`) and `onBeforeDelete?` (L217). The key listener is `useKeyPress(deleteKeyCode, { actInsideInputWithModifier: false })` on the whole document (`dist/esm/index.mjs:1238`), so a Delete pressed on a top-bar button reaches it while a node is selected; nothing restores focus after a delete (§7). `CanvasShellProps` (`packages/flow/src/canvas-shell/canvas-shell.tsx:25`) is `ReactFlowProps` plus CanvasShell's own props.
- **Write-back.** A `yaml` Document round trip rewrote 29 of 78 lines of the plan sample (verified-apis.md → yaml, "Do not write text back through the Document"). DG-12's `state/edit-text.ts` already splices top-level scalars; this item splices inside entries.
- **Undo before DG-16.** Monaco merges programmatic edits into one undo step (§8): until DG-16 lands, a canvas delete is undone only in the editor, and coarsely.
- **Top bar (ui).** `IconButton` (`packages/ui/src/components/icon-button/icon-button.tsx:17`, `label` L30) is the icon-only button. `DropdownMenuContent` (`dropdown-menu.tsx:110`) is `overflow-hidden` with no maximum height (L120), so a tall menu is clipped (§9). `useIsMobile(breakpoint)` is a viewport query (§10). `Toaster` (`packages/ui/src/components/sonner/sonner.tsx:80`) and `toast` (L103), exported at `packages/ui/src/index.ts:255`.

## Design (binding)

- **Every edit made outside the editor is a text edit** through `editActions.applyEdit(edit)` (`// ── DG-14 edit actions` in `diagram-store.ts`). It flushes a pending compile first, so the edit's paths and offsets match the text; then it sets the new text and compiles at once. An edit that returns `null` (it cannot be exact) or changes nothing leaves the text alone. — Plan D2; one path that DG-15's positions and DG-16's undo reuse.
- **Splice, never re-serialize** (`spec/dialect/write-back.ts`). Each function parses the text, finds the entry at its DG-09 path and replaces characters at the source-map offsets. Existing keys change in place; new keys go after the entry's last key (before `children:`) at its indent, or inside `{ … }` for a flow map. — Carry-forward: lines the edit does not touch stay byte-identical.
- **Strings.** A string keeps the entry's quote style. It is written plain only when it reads back as the same string in its context, else double-quoted. — The `yaml` package decides what plain text means; the splice cannot guess.
- **Flows.** DG-09's three forms stay as small as they can: `- a -> b: Label` stays a label while only `label` changes. It becomes `- a -> b: { … }` when another key is set, and goes back to `- a -> b` when its last key is removed. `from`, `to` and `direction` are never edited. — The arrow is structure; the smallest diff wins.
- **Nesting.** A node written under `children:` stays there; a delete removes nested entries with their parent, and flows and notes that touch a deleted element. — The original item's rule ("never rewrite to `parent:`").
- **Inspector = flow `InspectorPanel` + ui `SchemaForm`**, generated from DG-09's definitions (`form-spec.ts`). Fields with `tier: "essential"` come first; the rest sit in one collapsed "Advanced" section; `appliesWhen` becomes `visibleWhen` (`equals` only). Read-only: `id`, and a flow's `from` and `to`. Hidden: `children`, `parent`, `position` and a flow's `direction`. Zone `description` is a multiline field. — One source with the validator and the JSON Schema; brief rule 2 (no parallel form system); the carry-forward asks for zone descriptions.
- **Uncontrolled form, re-seeded by key.** The seed follows the form's own writes, so any other text change (editor, delete, undo) re-mounts it. — Controlled mode drops keystrokes (findings §1).
- **Closest fields.** An enum without a default gets a first option "Not set" (`UNSET = "__unset"`) that removes the key; `badges` and `class` are `list`; `icon` is a plain `string`, and the editor's validator still flags an unknown icon. — Findings §2 and §3; the original item allows the closest field.
- **Notes are edited in the YAML.** The inspector says so. — A note has no definition and its id is a list index.
- **Placement.** `CanvasWithInspector` (`app.tsx`) puts the panel beside the canvas inside the canvas pane, closed by default. It opens from the top bar's Inspector toggle, and Esc in the form returns focus to the node. "Show in YAML" moves the editor's cursor to the entry and focuses the editor. — The editor ↔ canvas split stays two panels; `InspectorPanel` reserves its own width.
- **Phones.** `width="100%"` plus `absolute inset-0 z-10 data-[state=collapsed]:pointer-events-none`: open, it covers the canvas; closed, the canvas takes the pointer. Esc also closes it there. — Beside the canvas it left 102 px of canvas at 390 px (findings §11).
- **Keyboard delete comes back here.** `deleteKeyCode` is `["Backspace", "Delete"]`, given through DG-14's prop slice (the one place it changes, DG-12's rule). `onBeforeDelete` runs only while focus is on the canvas or `<body>`. It writes the delete to the text, answers `false` (the compile removes the elements), and focuses a neighbour: next sibling, previous sibling, parent zone, then any node, skipping notes. `focusCanvasElement` retries for 30 frames and falls back to the workspace (`WORKSPACE_ID`), never `<body>`. — Carry-forward; findings §7.
- **Undo of a delete is DG-16's** text history. Until DG-16 merges, Monaco's undo restores the text coarsely (findings §8). DG-16 must merge before wave 3 is reported done. — Carry-forward: "undoable (DG-16)".
- **Wave-3 seams** (binding for DG-15 … DG-18; the report's parallel-safety plan):
  - `top-bar.tsx`: four import slots (`// DG-15 import slot` … `// DG-18 import slot`) separated by blank lines. A `{/* DG-16 slot */}` sits after the heading. DG-15 replaces the Auto layout button, DG-17 the disabled Export button, and a `{/* DG-18 slot */}` sits before the Inspector toggle. The menu has the same slots. Each later item's top-bar component is always mounted (it owns dialogs and listeners), takes `compact`, and fills its menu slot with its own `XMenuItems` part.
  - `COMPACT_BELOW = 1440`: with every wave-3 control in, the row measured 1,195 px beside the 48 px rail. The header's children never shrink (`[&>*:not(h1)]:shrink-0`), so only the title truncates. The options menu scrolls within `--radix-dropdown-menu-content-available-height` (findings §9, §10). Open question 7 in the hardening report: below 1,440 px the controls sit in "Diagram options" (recommendation: keep every control one click away rather than shrink the title).
  - `canvas-pane.tsx`: import slots for DG-15 and DG-18, and three prop slices (`deleteProps` from DG-14, `layoutProps` as the DG-15 slot, `interactionProps` as the DG-18 slot). They merge through `mergeCanvasProps`, where same-named handlers run in order and the last result is returned, and the result is spread as `{...waveProps}`. A `{/* DG-18 slot */}` sits before `</CanvasShell>`.
  - `diagram-store.ts`: later items call `applyEdit`. DG-16 appends its own `// ── DG-16` block after this section.
  - `main.tsx`: `<Toaster />` before `<App />`, so a toast from App's first effects shows (DG-16 findings §2).
  - `WORKSPACE_ID` exported from `diagram-shell.tsx`; `focusCanvasElement` in `panes/focus-canvas.ts`.
- **DG-12's rules stay.** No new node writer here (the compile removes deleted elements through DG-12's path); no new fit.

## Steps

### 1. `src/spec/dialect/definitions.ts` — tiers and `appliesWhen`

```diff
diff --git a/apps/diagram/src/spec/dialect/definitions.ts b/apps/diagram/src/spec/dialect/definitions.ts
--- a/apps/diagram/src/spec/dialect/definitions.ts
+++ b/apps/diagram/src/spec/dialect/definitions.ts
@@ -134,12 +134,14 @@ export const ZONE_DEF = defineComponent<ZoneInput>()({
   groups: [headerGroup],
   fields: {
     id: field.string({ required: true, min: 1 }),
-    kind: field.enum({ values: ZONE_KINDS, default: "generic" }),
-    owner: field.enum({ values: ZONE_OWNERS }),
+    // DG-14: `tier: "essential"` puts a field before the inspector's "Advanced" disclosure.
+    kind: field.enum({ values: ZONE_KINDS, default: "generic", tier: "essential" }),
+    owner: field.enum({ values: ZONE_OWNERS, tier: "essential" }),
     provider: field.string({
       description: "Vendor key, e.g. aws, azure, org.",
+      tier: "essential",
     }),
-    icon: field.string({ description: "Icon name vendor/name." }),
+    icon: field.string({ description: "Icon name vendor/name.", tier: "essential" }),
     class: CLASS_LIST,
     collapsed: field.boolean({ default: false }),
     direction: field.enum({ values: DIRECTIONS }),
@@ -174,14 +176,18 @@ export const NODE_DEF = defineComponent<NodeInput>()({
   groups: [headerGroup],
   fields: {
     id: field.string({ required: true, min: 1 }),
-    type: field.enum({ values: NODE_TYPES, default: "service" }),
+    type: field.enum({ values: NODE_TYPES, default: "service", tier: "essential" }),
     variant: field.enum({ values: NODE_STYLES }),
-    icon: field.string({ description: "Icon name vendor/name." }),
+    icon: field.string({ description: "Icon name vendor/name.", tier: "essential" }),
     badges: field.array({ of: field.string() }),
     class: CLASS_LIST,
-    tone: field.enum({ values: TONES }),
+    tone: field.enum({ values: TONES, tier: "essential" }),
     href: field.string(),
-    text: field.string({ description: "Body text of a note node." }),
+    text: field.string({
+      description: "Body text of a note node.",
+      tier: "essential",
+      appliesWhen: { field: "type", equals: "note" },
+    }),
     parent: field.string({
       description: "Parent zone id (alternative to nesting).",
     }),
@@ -215,16 +221,18 @@ export const FLOW_DEF = defineComponent<FlowInput>()({
     from: field.string({ required: true, min: 1 }),
     to: field.string({ required: true, min: 1 }),
     direction: field.enum({ values: FLOW_DIRECTIONS, default: "forward" }),
-    label: field.string(),
-    kind: field.enum({ values: FLOW_KINDS, default: "data" }),
+    label: field.string({ tier: "essential" }),
+    kind: field.enum({ values: FLOW_KINDS, default: "data", tier: "essential" }),
     style: field.enum({ values: FLOW_STYLES }),
     animated: field.boolean({ default: false }),
-    secure: field.enum({ values: FLOW_SECURE }),
+    secure: field.enum({ values: FLOW_SECURE, tier: "essential" }),
     protocol: field.string({
       description: "Mono badge, e.g. HTTPS 443, JDBC, Kafka.",
+      tier: "essential",
     }),
     schedule: field.string({
       description: "e.g. real-time, hourly, nightly batch.",
+      appliesWhen: { field: "kind", equals: "data" },
     }),
     step: field.integer({ min: 1 }),
     class: CLASS_LIST,
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`. The dialect JSON Schema is unaffected: `toJsonSchema` never emits `tier` or `appliesWhen` (verified-apis.md → ui/definition).

### 2. `src/spec/dialect/write-back.ts` and `src/state/entries.ts` (new)

`src/spec/dialect/write-back.ts`:

```ts
/**
 * DG-14 — write-back. An edit made on the canvas or in the inspector is a TEXT edit (plan
 * D2): every function here parses the text, finds the entry at its DG-09 path and splices
 * new characters in at the source-map offsets, so every line the edit does not touch stays
 * byte-identical. Never a `yaml` Document round trip: `String(doc)` rewrote 29 of 78 lines
 * of the plan sample in hardening (docs/verified-apis.md → yaml). React-free.
 *
 * Every function returns the new text, or `null` when it cannot edit exactly (YAML errors,
 * a path that is not there, a shape it does not write) — the caller then leaves the text
 * alone.
 */
import { parse } from "yaml";
import { parseArchYaml } from "./parse";
import { joinPath, type SourceMap } from "./source-map";
import type { ArchFlowSpec } from "./types";

/** Replace `[from, to)` with `insert`. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/** What the inspector and the canvas write: a scalar, a list of words, or a position. */
export type WriteValue =
  | string
  | number
  | boolean
  | readonly string[]
  | { readonly x: number; readonly y: number };

/** Key → new value; `undefined` removes the key. */
export type EntryPatch = Readonly<Record<string, WriteValue | undefined>>;

/** Applies non-overlapping edits back to front. `null` when two edits overlap. */
export function applyEdits(text: string, edits: readonly TextEdit[]): string | null {
  const sorted = [...edits].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  let floor = Number.POSITIVE_INFINITY;
  for (const edit of sorted) {
    if (edit.to > floor) return null;
    out = out.slice(0, edit.from) + edit.insert + out.slice(edit.to);
    floor = edit.from;
  }
  return out;
}

// ── Values ──────────────────────────────────────────────────────────────────

type Quote = '"' | "'" | "";

function roundTrips(candidate: string, value: string, flow: boolean): boolean {
  try {
    const parsed: unknown = flow ? (parse(`[${candidate}]`) as unknown[])[0] : parse(candidate);
    return parsed === value;
  } catch {
    return false;
  }
}

/**
 * A scalar as YAML. Strings keep the entry's quote style; a plain string is written plain
 * only when it reads back as the same string in its context (`flow`: inside `{…}` or
 * `[…]`), else double-quoted (JSON's string syntax is valid YAML).
 */
export function yamlScalar(
  value: string | number | boolean,
  flow = false,
  quote: Quote = "",
): string {
  if (typeof value !== "string") return String(value);
  if (quote === "'" && !value.includes("\n")) return `'${value.replaceAll("'", "''")}'`;
  if (quote === "" && value !== "" && !value.includes("\n") && roundTrips(value, value, flow)) {
    return value;
  }
  return JSON.stringify(value);
}

const isList = (value: WriteValue): value is readonly string[] => Array.isArray(value);

function yamlValue(value: WriteValue, flow: boolean, quote: Quote = ""): string {
  if (isList(value)) return `[${value.map((item) => yamlScalar(item, true)).join(", ")}]`;
  if (typeof value === "object") {
    return `{ x: ${Math.round(value.x)}, y: ${Math.round(value.y)} }`;
  }
  return yamlScalar(value, flow, quote);
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** `zones[0].children[1]` → `["zones", 0, "children", 1]`. */
function segments(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const part of path.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    out.push(part.startsWith("[") ? Number(part.slice(1, -1)) : part);
  }
  return out;
}

/** The plain value at `path` in a parsed document's `raw`. */
export function valueAt(raw: unknown, path: string): unknown {
  let node = raw;
  for (const segment of segments(path)) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string | number, unknown>)[segment];
  }
  return node;
}

interface KeyInfo {
  key: string;
  keyStart: number;
  keyEnd: number;
  /** `[start, end)` of the value; absent for `key:` with no value. */
  value?: readonly [number, number];
}

interface MapInfo {
  path: string;
  start: number;
  end: number;
  /** `{ … }` rather than one key per line. */
  flow: boolean;
  /** The map's own keys, in text order. */
  keys: KeyInfo[];
}

/** End of `[start, end)` without trailing whitespace (a block value ends on its last character). */
function trimEnd(text: string, start: number, end: number): number {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** Offset just past the newline that ends the line holding `at` (or the text's end). */
function nextLine(text: string, at: number): number {
  const newline = text.indexOf("\n", at);
  return newline === -1 ? text.length : newline + 1;
}

function mapAt(map: SourceMap, path: string): MapInfo | null {
  const range = map.values.get(path);
  if (!range) return null;
  const prefix = path ? `${path}.` : "";
  const keys: KeyInfo[] = [];
  for (const [keyPath, keyRange] of map.keys) {
    if (!keyPath.startsWith(prefix)) continue;
    const key = keyPath.slice(prefix.length);
    if (key === "" || /[.[]/.test(key)) continue;
    keys.push({ key, keyStart: keyRange[0], keyEnd: keyRange[1], value: map.values.get(keyPath) });
  }
  keys.sort((a, b) => a.keyStart - b.keyStart);
  return { path, start: range[0], end: range[1], flow: map.text[range[0]] === "{", keys };
}

function quoteAt(text: string, at: number): Quote {
  const char = text[at];
  return char === '"' || char === "'" ? char : "";
}

/**
 * The quote style to keep for the scalar at `[start, end)`: the author's, but not double
 * quotes the old value needed anyway (a trailing space typed a keystroke earlier would
 * otherwise quote the value for good).
 */
function styleAt(text: string, start: number, end: number, flow: boolean): Quote {
  const quote = quoteAt(text, start);
  if (quote !== '"') return quote;
  try {
    const old: unknown = parse(text.slice(start, end));
    return typeof old === "string" && yamlScalar(old, flow) !== old ? "" : '"';
  } catch {
    return '"';
  }
}

// ── Map edits ───────────────────────────────────────────────────────────────

/** Remove `key: value` from its map. */
function removeKey(text: string, info: MapInfo, own: KeyInfo): TextEdit | null {
  const valueEnd = own.value ? trimEnd(text, own.value[0], own.value[1]) : own.keyEnd + 1;
  if (info.flow) {
    // `{ a: 1, b: 2 }`: take the comma after, else the one before.
    const after = /^\s*,\s*/.exec(text.slice(valueEnd));
    if (after) return { from: own.keyStart, to: valueEnd + after[0].length, insert: "" };
    const before = /,\s*$/.exec(text.slice(info.start, own.keyStart));
    const from = before ? info.start + before.index : own.keyStart;
    return { from, to: valueEnd, insert: "" };
  }
  const start = lineStart(text, own.keyStart);
  if (text.slice(start, own.keyStart).trim() === "") {
    return { from: start, to: nextLine(text, valueEnd), insert: "" };
  }
  // The first key of a `- key: value` item: the next key moves up behind the dash.
  const next = info.keys.find((k) => k.keyStart > own.keyStart);
  return next ? { from: own.keyStart, to: next.keyStart, insert: "" } : null;
}

/** Replace the value of an existing key. */
function replaceValue(text: string, info: MapInfo, own: KeyInfo, value: WriteValue): TextEdit {
  if (!own.value) {
    const colon = text.indexOf(":", own.keyEnd);
    return { from: own.keyEnd, to: colon + 1, insert: `: ${yamlValue(value, info.flow)}` };
  }
  const [start, rawEnd] = own.value;
  const end = trimEnd(text, start, rawEnd);
  const first = text[start];
  const scalar = !isList(value) && typeof value !== "object";
  if (scalar || first === "[" || first === "{") {
    return {
      from: start,
      to: end,
      insert: yamlValue(value, info.flow, styleAt(text, start, end, info.flow)),
    };
  }
  // A block list or map becomes a flow one on the key's line.
  return { from: own.keyEnd, to: end, insert: `: ${yamlValue(value, info.flow)}` };
}

export interface SetKeysOptions {
  /** Insert new keys after this key's line (default: after the last key but `children`). */
  after?: string;
}

/** The edits that apply `patch` to the map at `info`. `null` when one cannot be exact. */
function setKeysEdits(
  text: string,
  info: MapInfo,
  patch: EntryPatch,
  options: SetKeysOptions = {},
): TextEdit[] | null {
  const edits: TextEdit[] = [];
  const inserts: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const own = info.keys.find((k) => k.key === key);
    if (value === undefined) {
      if (!own) continue;
      const edit = removeKey(text, info, own);
      if (!edit) return null;
      edits.push(edit);
    } else if (own) {
      edits.push(replaceValue(text, info, own, value));
    } else {
      inserts.push(`${key}: ${yamlValue(value, info.flow)}`);
    }
  }
  if (inserts.length === 0) return edits;
  const kept = info.keys.filter((k) => patch[k.key] !== undefined || !(k.key in patch));
  if (info.flow) {
    const last = kept.at(-1);
    if (!last) {
      return [...edits, { from: info.start, to: info.end, insert: `{ ${inserts.join(", ")} }` }];
    }
    const at = last.value ? trimEnd(text, last.value[0], last.value[1]) : last.keyEnd + 1;
    return [...edits, { from: at, to: at, insert: `, ${inserts.join(", ")}` }];
  }
  const first = info.keys[0];
  if (!first) return null;
  const anchor =
    kept.find((k) => k.key === options.after) ?? kept.filter((k) => k.key !== "children").at(-1);
  if (!anchor) return null;
  const indent = " ".repeat(first.keyStart - lineStart(text, first.keyStart));
  const anchorEnd = anchor.value
    ? trimEnd(text, anchor.value[0], anchor.value[1])
    : anchor.keyEnd + 1;
  const newline = text.indexOf("\n", anchorEnd);
  const at = newline === -1 ? text.length : newline;
  const lines = inserts.map((line) => `\n${indent}${line}`).join("");
  return [...edits, { from: at, to: at, insert: lines }];
}

/**
 * Set or remove keys of the mapping at `path` (a zone, a node, an object-form flow, or `""`
 * for the top level). Existing keys change in place; new keys go on new lines after the
 * last key (before `children:`) at the entry's indent, or inside `{ … }` for a flow map.
 */
export function setEntryKeys(
  text: string,
  path: string,
  patch: EntryPatch,
  options?: SetKeysOptions,
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const info = mapAt(sourceMap, path);
  if (!info) return null;
  const edits = setKeysEdits(text, info, patch, options);
  return edits && applyEdits(text, edits);
}

/** `{ label: …, kind: … }` for a flow written as `a -> b: …`, label first. */
function flowMap(record: Readonly<Record<string, WriteValue>>): string {
  const keys = Object.keys(record).sort((a, b) => Number(b === "label") - Number(a === "label"));
  return `{ ${keys.map((key) => `${key}: ${yamlValue(record[key] as WriteValue, true)}`).join(", ")} }`;
}

function withPatch(
  base: Readonly<Record<string, WriteValue>>,
  patch: EntryPatch,
): Record<string, WriteValue> {
  const out: Record<string, WriteValue> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

/**
 * Set or remove keys of a flow in any of DG-09's three forms. A flow written as a string
 * (`- a -> b`) or with a label (`- a -> b: Label`) becomes `- a -> b: { … }` only when a key
 * other than `label` is set; a label alone stays `a -> b: Label`; a shorthand whose last key
 * is removed goes back to `- a -> b`. `from`, `to` and `direction` are the arrow's: never here.
 */
export function setFlowKeys(
  text: string,
  flow: Pick<ArchFlowSpec, "path" | "form">,
  patch: EntryPatch,
): string | null {
  if (flow.form === "object") return setEntryKeys(text, flow.path, patch);
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const item = valueAt(raw, flow.path);
  const outer = sourceMap.values.get(flow.path);
  if (!outer) return null;
  const outerEnd = trimEnd(text, outer[0], outer[1]);
  const rewrite = (arrow: string, record: Readonly<Record<string, WriteValue>>) => {
    const keys = Object.keys(record);
    const label = record.label;
    const body =
      keys.length === 0
        ? arrow
        : keys.length === 1 && typeof label === "string"
          ? `${arrow}: ${yamlScalar(label)}`
          : `${arrow}: ${flowMap(record)}`;
    return applyEdits(text, [{ from: outer[0], to: outerEnd, insert: body }]);
  };
  if (typeof item === "string") return rewrite(item, withPatch({}, patch));
  if (item === null || typeof item !== "object") return null;
  const arrow = Object.keys(item)[0];
  if (arrow === undefined) return null;
  const value = (item as Record<string, unknown>)[arrow];
  if (value !== null && typeof value === "object") {
    const inner = mapAt(sourceMap, joinPath(flow.path, arrow));
    if (!inner) return null;
    const left = inner.keys.filter((k) => !(k.key in patch) || patch[k.key] !== undefined);
    const added = Object.entries(patch).some(
      ([key, v]) => v !== undefined && !inner.keys.some((k) => k.key === key),
    );
    if (left.length === 0 && !added) return rewrite(arrow, {});
    const edits = setKeysEdits(text, inner, patch);
    return edits && applyEdits(text, edits);
  }
  const base: Record<string, WriteValue> =
    value === null || value === undefined ? {} : { label: String(value) };
  const next = withPatch(base, patch);
  const labelRange = sourceMap.values.get(joinPath(flow.path, arrow));
  if (labelRange && Object.keys(next).length === 1 && typeof next.label === "string") {
    const end = trimEnd(text, labelRange[0], labelRange[1]);
    const quote = styleAt(text, labelRange[0], end, false);
    return applyEdits(text, [
      { from: labelRange[0], to: end, insert: yamlScalar(next.label, false, quote) },
    ]);
  }
  return rewrite(arrow, next);
}

// ── Entries ─────────────────────────────────────────────────────────────────

const PARENT_SEQ = /^(.*)\[(\d+)\]$/;

/**
 * Remove whole list entries (zones, nodes, flows, notes) by path. An entry nested in another
 * removed one goes with it; a list left empty loses its key too (`children:` with no items
 * is not a list). Each entry must start on its own `- ` line.
 */
export function removeEntries(text: string, paths: readonly string[]): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const unique = [...new Set(paths)].filter(
    (path) => !paths.some((other) => other !== path && path.startsWith(`${other}.`)),
  );
  const bySeq = new Map<string, string[]>();
  for (const path of unique) {
    const match = PARENT_SEQ.exec(path);
    if (!match) return null;
    const seq = match[1] ?? "";
    bySeq.set(seq, [...(bySeq.get(seq) ?? []), path]);
  }
  const edits: TextEdit[] = [];
  for (const [seq, items] of bySeq) {
    const list = valueAt(raw, seq);
    if (!Array.isArray(list)) return null;
    if (items.length === list.length) {
      // Every item goes: remove `seq:` itself from the map that holds it.
      const holder = seq.replace(/\.[^.[\]]+$/, "");
      const info = mapAt(sourceMap, holder === seq ? "" : holder);
      const own = info?.keys.find((k) => joinPath(info.path, k.key) === seq);
      const edit = info && own ? removeKey(text, info, own) : null;
      if (!edit) return null;
      edits.push(edit);
      continue;
    }
    for (const path of items) {
      const range = sourceMap.values.get(path);
      if (!range) return null;
      const start = lineStart(text, range[0]);
      if (!/^\s*-\s+$/.test(text.slice(start, range[0]))) return null;
      edits.push({
        from: start,
        to: nextLine(text, trimEnd(text, range[0], range[1])),
        insert: "",
      });
    }
  }
  return applyEdits(text, edits);
}
```

`src/state/entries.ts`:

```ts
/**
 * DG-14 — canvas id → the dialect entry it came from, and the text paths a delete removes.
 * Reads DG-10's `origin` (FlowSpec path → dialect path) and DG-09's AST. React-free.
 */
import type { ArchFlowSpec, ArchNodeSpec, ArchZoneSpec } from "../spec/dialect";
import type { CompiledDiagram } from "./compile-text";

export type DiagramEntry =
  | { kind: "zone"; id: string; path: string; zone: ArchZoneSpec }
  | { kind: "node"; id: string; path: string; node: ArchNodeSpec }
  | { kind: "note"; id: string; path: string }
  | { kind: "flow"; id: string; path: string; flow: ArchFlowSpec };

/** The entry a canvas node or edge id was compiled from; `null` for a collapse proxy edge. */
export function entryOf(compiled: CompiledDiagram, id: string): DiagramEntry | null {
  const { ast, spec, origin } = compiled;
  if (!ast || !spec) return null;
  const nodeIndex = spec.nodes.findIndex((node) => node.id === id);
  if (nodeIndex !== -1) {
    const path = origin[`nodes[${nodeIndex}]`];
    if (path === undefined) return null;
    const zone = ast.zones.find((z) => z.path === path);
    if (zone) return { kind: "zone", id, path, zone };
    const node = ast.nodes.find((n) => n.path === path);
    if (node) return { kind: "node", id, path, node };
    return path.startsWith("notes[") ? { kind: "note", id, path } : null;
  }
  const edgeIndex = spec.edges.findIndex((edge) => edge.id === id);
  const path = edgeIndex === -1 ? undefined : origin[`edges[${edgeIndex}]`];
  const flow = path === undefined ? undefined : ast.flows.find((f) => f.path === path);
  return flow ? { kind: "flow", id, path: flow.path, flow } : null;
}

/**
 * Every text path a canvas delete removes: the deleted zones, nodes and notes with
 * everything inside a deleted zone (nested or `parent:`), each flow that touches one of them,
 * each note anchored to one of them, and the deleted flows.
 */
export function pathsToDelete(
  compiled: CompiledDiagram,
  nodeIds: readonly string[],
  edgeIds: readonly string[],
): string[] {
  const { ast } = compiled;
  if (!ast) return [];
  const gone = new Set<string>();
  const paths = new Set<string>();
  for (const id of nodeIds) {
    const entry = entryOf(compiled, id);
    if (!entry) continue;
    if (entry.kind === "zone" || entry.kind === "node") gone.add(entry.id);
    paths.add(entry.path);
  }
  // Inside a deleted zone, at any depth.
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of [...ast.zones, ...ast.nodes]) {
      if (item.parent !== undefined && gone.has(item.parent) && !gone.has(item.id)) {
        gone.add(item.id);
        paths.add(item.path);
        grew = true;
      }
    }
  }
  for (const flow of ast.flows) {
    if (gone.has(flow.from) || gone.has(flow.to)) paths.add(flow.path);
  }
  for (const note of ast.notes) if (gone.has(note.at)) paths.add(note.path);
  for (const id of edgeIds) {
    const entry = entryOf(compiled, id);
    if (entry?.kind === "flow") paths.add(entry.path);
  }
  return [...paths];
}
```

**Check:** typecheck as in step 1 → `0`. Then with the dev server running (`pnpm --filter @elabs-ai/diagram dev`, http://localhost:5180), paste this into the page (agent-browser `eval`). It edits the seed text directly and lists the changed lines by an LCS line diff (`-N` removed, `+N: …` added):

```js
(async () => {
  const wb = await import("/src/spec/dialect/write-back.ts");
  const src = (await import("/src/examples/lakehouse-aws.yaml?raw")).default;
  const diff = (b) => {
    const A = src.split("\n"),
      B = b.split("\n"),
      n = A.length,
      m = B.length;
    const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        L[i][j] =
          A[i] === B[j]
            ? L[i + 1][j + 1] + 1
            : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0,
      j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) (i++, j++);
      else if (L[i + 1][j] >= L[i][j + 1]) out.push(`-${++i}`);
      else out.push(`+${++j}: ${B[j - 1].trim()}`);
    }
    while (i < n) out.push(`-${++i}`);
    while (j < m) out.push(`+${++j}: ${B[j - 1].trim()}`);
    return out;
  };
  const msk = "zones[0].children[0].children[0].children[1]";
  return {
    title: diff(wb.setEntryKeys(src, msk, { title: "Amazon MSK (Kafka)" })),
    tone: diff(wb.setEntryKeys(src, msk, { tone: "warning" })),
    owner: diff(wb.setEntryKeys(src, "zones[1]", { owner: "partner" })),
    secure: diff(
      wb.setFlowKeys(
        src,
        { path: "flows[0]", form: "shorthand" },
        { secure: "tls" },
      ),
    ),
    remove: diff(wb.removeEntries(src, [msk])),
  };
})();
```

Expected (run during hardening):

```json
{
  "title": ["-31", "+31: title: Amazon MSK (Kafka)"],
  "tone": ["+33: tone: warning"],
  "owner": ["-61", "+61: owner: partner"],
  "secure": [
    "-103",
    "+103: - salesforce -> s3-landing: { label: AppFlow export, secure: tls }"
  ],
  "remove": ["-28", "-29", "-30", "-31", "-32"]
}
```

One line per edit; the shorthand flow becomes an object only on that line; the removed entry is its five lines and nothing else.

### 3. `src/spec/dialect/form-spec.ts` (new)

```ts
/**
 * DG-14 — the inspector's forms, generated from the dialect definitions (one source with the
 * validator and the JSON Schema). A definition field becomes a ui `FieldSpec`; `tier:
 * "essential"` fields come first, the rest sit in a collapsed "Advanced" section, and
 * `appliesWhen` becomes `visibleWhen`. React-free: it only imports types from ui.
 */
import type { AnyComponentDefinition, AnyField } from "@elabs-ai/components-ui/definition";
import type { FieldSpec, FormSpec, FormValue, FormValues } from "@elabs-ai/components-ui";
import type { EntryPatch, WriteValue } from "./write-back";

/** The "Not set" option of an enum without a default. */
// P4: library gap — ui EnumControl has no clear option; a sentinel option stands in.
export const UNSET = "__unset";

export interface EntryFormOptions {
  /** Keys never shown (structure the canvas owns, e.g. `children`, `position`). */
  omit: readonly string[];
  /** Keys shown as read-only text (identity, e.g. `id`, `from`, `to`). */
  readOnly: readonly string[];
  /** Keys whose string field is a textarea. */
  multiline?: readonly string[];
  /** Advanced-section label. */
  advancedLabel: string;
  /** Label of the "Not set" enum option. */
  unsetLabel: string;
}

/** Every field of a definition, groups first, own fields overriding (as effective-fields does). */
// P4: library gap — ui's effective-fields (planOf) is not exported from the definition subpath.
function fieldsOf(def: AnyComponentDefinition): [string, AnyField][] {
  const merged = new Map<string, AnyField>();
  for (const group of def.groups) {
    for (const [key, f] of Object.entries(group.fields)) merged.set(key, f);
  }
  for (const [key, f] of Object.entries(def.fields)) {
    if (f) merged.set(key, f);
  }
  return [...merged];
}

function toFieldSpec(name: string, f: AnyField, options: EntryFormOptions): FieldSpec | null {
  const base = {
    name,
    description: f.description,
    readOnly: options.readOnly.includes(name) || undefined,
    // P4: library gap — FieldSpec.visibleWhen has `equals` only; `appliesWhen.in` is dropped.
    visibleWhen:
      f.appliesWhen && "equals" in f.appliesWhen
        ? { field: f.appliesWhen.field, equals: f.appliesWhen.equals }
        : undefined,
  };
  switch (f.kind) {
    case "string":
      return {
        ...base,
        type: "string",
        multiline: options.multiline?.includes(name) || undefined,
      };
    case "integer":
      return { ...base, type: "integer", min: f.min, max: f.max };
    case "number":
      return { ...base, type: "number", min: f.min, max: f.max };
    case "boolean":
      return { ...base, type: "boolean" };
    case "enum": {
      const values = f.values.map(String);
      const options_ =
        f.default === undefined ? [{ const: UNSET, title: options.unsetLabel }, ...values] : values;
      return { ...base, type: "enum", options: options_ };
    }
    case "array":
      // P4: library gap — no tag/chip input field kind; `list` (ListEditor) is the closest.
      return f.of.kind === "string" ? { ...base, type: "list" } : null;
    default:
      return null;
  }
}

/** The inspector form of one dialect entity. */
export function entryFormSpec(def: AnyComponentDefinition, options: EntryFormOptions): FormSpec {
  const identity: FieldSpec[] = [];
  const essential: FieldSpec[] = [];
  const advanced: FieldSpec[] = [];
  for (const [name, f] of fieldsOf(def)) {
    if (options.omit.includes(name)) continue;
    const spec = toFieldSpec(name, f, options);
    if (!spec) continue;
    if (options.readOnly.includes(name)) identity.push(spec);
    else (f.tier === "essential" ? essential : advanced).push(spec);
  }
  return {
    formName: def.id,
    fields: [...identity, ...essential, ...advanced],
    sections:
      advanced.length > 0
        ? [
            {
              id: "advanced",
              label: options.advancedLabel,
              fields: advanced.map((f) => f.name),
              collapsed: true,
            },
          ]
        : undefined,
  };
}

/** Default of each field that has a value default, so the form shows the effective value. */
function defaultsOf(def: AnyComponentDefinition): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, f] of fieldsOf(def)) {
    if (f.default !== undefined && typeof f.default !== "function") out[name] = f.default;
  }
  return out;
}

function toFormValue(value: unknown): FormValue | undefined {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return value.map(String);
  return undefined;
}

/** The form values of an entry: its written keys over the definition defaults. */
export function entryFormValues(
  spec: FormSpec,
  def: AnyComponentDefinition,
  written: Readonly<Record<string, unknown>>,
): FormValues {
  const defaults = defaultsOf(def);
  const values: FormValues = {};
  for (const field of spec.fields) {
    const value = toFormValue(written[field.name] ?? defaults[field.name]);
    if (value !== undefined) values[field.name] = value;
    else if (field.type === "enum") values[field.name] = UNSET;
  }
  return values;
}

/**
 * The spec with each field's `default` set to the entry's value: the form runs uncontrolled
 * and seeds from it (see the inspector for why not controlled).
 */
export function seedFormSpec(spec: FormSpec, values: FormValues): FormSpec {
  return {
    ...spec,
    fields: spec.fields.map((field) => ({ ...field, default: values[field.name] }) as FieldSpec),
  };
}

const isEmpty = (value: FormValue | undefined) =>
  value === undefined ||
  value === "" ||
  value === UNSET ||
  (Array.isArray(value) && value.length === 0);

function sameValue(a: FormValue | undefined, b: FormValue | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => item === b[i]);
  }
  return a === b || (isEmpty(a) && isEmpty(b));
}

/**
 * The keys that changed between two form value sets, as a write-back patch. An emptied
 * field, "Not set", and a boolean switched back to its default remove the key.
 */
export function entryFormPatch(
  def: AnyComponentDefinition,
  before: FormValues,
  after: FormValues,
): EntryPatch {
  const defaults = defaultsOf(def);
  const patch: Record<string, WriteValue | undefined> = {};
  for (const [name, value] of Object.entries(after)) {
    if (sameValue(before[name], value)) continue;
    if (isEmpty(value) || (typeof value === "boolean" && value === defaults[name])) {
      patch[name] = undefined;
    } else if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      patch[name] = value;
    } else if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      patch[name] = value as string[];
    }
  }
  return patch;
}
```

**Check:** typecheck → `0`; `grep -c "@elabs-ai/components-ui\"" apps/diagram/src/spec/dialect/form-spec.ts` → `1` (a type-only import; the file stays React-free).

### 4. `src/state/diagram-store.ts` — the edit actions

```diff
diff --git a/apps/diagram/src/state/diagram-store.ts b/apps/diagram/src/state/diagram-store.ts
--- a/apps/diagram/src/state/diagram-store.ts
+++ b/apps/diagram/src/state/diagram-store.ts
@@ -6,8 +6,15 @@
 import { useSyncExternalStore } from "react";
 import lakehouseYaml from "../examples/lakehouse-aws.yaml?raw";
 import { compileText, type CompiledDiagram } from "./compile-text";
+import {
+  removeEntries,
+  setEntryKeys,
+  setFlowKeys,
+  type EntryPatch,
+} from "../spec/dialect/write-back";
 import { createStore } from "./create-store";
 import { setTopLevelScalar, type TopLevelScalarKey } from "./edit-text";
+import { entryOf, pathsToDelete } from "./entries";
 import { structureKey } from "./pipeline";
 
 /** Plan D2 / research §3: parse → diff → patch, debounced. */
@@ -35,6 +42,10 @@ export interface DiagramState {
   layoutRequest: number;
   /** Bumped by `loadText`: a new document gets a new canvas (fresh viewport, collapse, fit). */
   loadCount: number;
+  /** DG-14: the inspector beside the canvas is open. */
+  inspectorOpen: boolean;
+  /** DG-14: bumped by "Show in YAML": the editor reveals and focuses the selection. */
+  revealRequest: number;
 }
 
 function initialState(text: string): DiagramState {
@@ -50,6 +61,8 @@ function initialState(text: string): DiagramState {
     selectionOrigin: "editor",
     layoutRequest: 0,
     loadCount: 0,
+    inspectorOpen: false,
+    revealRequest: 0,
   };
 }
 
@@ -119,3 +132,57 @@ export const diagramActions = {
 export function useDiagram<T>(select: (state: DiagramState) => T): T {
   return useSyncExternalStore(diagramStore.subscribe, () => select(diagramStore.get()));
 }
+
+// ── DG-14 edit actions ──────────────────────────────────────────────────────────────────
+// Every edit made outside the editor is a text edit (plan D2), applied through `applyEdit`.
+// Later items (DG-15 positions and moves, DG-16 restore) call `applyEdit`; they add no
+// state and no action here.
+
+/** A text edit computed from the current text and ITS compile (paths and offsets agree). */
+export type TextEditFn = (text: string, compiled: CompiledDiagram) => string | null;
+
+export const editActions = {
+  /**
+   * Apply one edit now: flush a pending compile first (so `compiled` matches `text`), set the
+   * new text and compile it at once. `false` when the edit could not be exact (it returned
+   * `null`) or changed nothing: the text is left alone.
+   */
+  applyEdit(edit: TextEditFn): boolean {
+    if (pending !== undefined || diagramStore.get().compiledText !== diagramStore.get().text) {
+      clearTimeout(pending);
+      compileNow();
+    }
+    const { text, compiled } = diagramStore.get();
+    const next = edit(text, compiled);
+    if (next === null || next === text) return false;
+    diagramStore.set({ text: next });
+    compileNow();
+    return true;
+  },
+  /** Inspector: set or remove keys of the entry a canvas id came from. Notes are text-only. */
+  editEntry(id: string, patch: EntryPatch): boolean {
+    return editActions.applyEdit((text, compiled) => {
+      const entry = entryOf(compiled, id);
+      if (!entry || entry.kind === "note") return null;
+      return entry.kind === "flow"
+        ? setFlowKeys(text, entry.flow, patch)
+        : setEntryKeys(text, entry.path, patch);
+    });
+  },
+  /** Canvas delete: remove the entries (and what hangs off them) from the text. */
+  deleteElements(nodeIds: readonly string[], edgeIds: readonly string[]): boolean {
+    const done = editActions.applyEdit((text, compiled) => {
+      const paths = pathsToDelete(compiled, nodeIds, edgeIds);
+      return paths.length === 0 ? null : removeEntries(text, paths);
+    });
+    if (done) diagramActions.select(null, "canvas");
+    return done;
+  },
+  setInspectorOpen(open: boolean) {
+    if (diagramStore.get().inspectorOpen !== open) diagramStore.set({ inspectorOpen: open });
+  },
+  /** "Show in YAML": the editor reveals the selection's range and takes focus. */
+  revealInEditor() {
+    diagramStore.set((state) => ({ revealRequest: state.revealRequest + 1 }));
+  },
+};
```

**Check:** typecheck → `0`; `grep -c "── DG-14 edit actions" apps/diagram/src/state/diagram-store.ts` → `1`.

### 5. Canvas delete: `src/panes/canvas-props.ts`, `src/panes/focus-canvas.ts`, `src/panes/use-canvas-delete.ts` (new), `src/shell/diagram-shell.tsx` and `src/panes/canvas-pane.tsx` (edits)

`src/panes/canvas-props.ts`:

```ts
/**
 * DG-14 — the seam wave-3 items use to add canvas behaviour without editing each other's
 * lines: each item's hook returns a slice of CanvasShell props, and `mergeCanvasProps`
 * combines the slices. Same-named handlers run in order; the last one's result is returned.
 * An `undefined` slice is a slot no item has filled yet (canvas-pane.tsx).
 */
import type { CanvasShellProps } from "@elabs-ai/components-flow";

export type CanvasProps = Partial<CanvasShellProps>;

export function mergeCanvasProps(...slices: readonly (CanvasProps | undefined)[]): CanvasProps {
  const merged: Record<string, unknown> = {};
  for (const slice of slices) {
    if (!slice) continue;
    for (const [key, value] of Object.entries(slice)) {
      const previous = merged[key];
      merged[key] =
        typeof previous === "function" && typeof value === "function"
          ? (...args: unknown[]) => {
              (previous as (...a: unknown[]) => unknown)(...args);
              return (value as (...a: unknown[]) => unknown)(...args);
            }
          : value;
    }
  }
  return merged as CanvasProps;
}
```

`src/panes/focus-canvas.ts`:

```ts
/**
 * DG-14 — put keyboard focus on a canvas node or edge by id. After an edit the element may
 * render a few frames later (a compile, a staged re-layout), so this retries once per frame;
 * when the element never appears, focus goes to the workspace, never to `<body>`.
 * P4: library gap — flow has no focus restore after a delete or a text-driven change.
 * docs/findings/DG-14-inspector-write-back.md.
 */
import { WORKSPACE_ID } from "../shell/diagram-shell";

/** Up to about half a second at 60 fps: a re-layout lands well inside it. */
const MAX_FRAMES = 30;

function canvasElement(id: string): HTMLElement | null {
  const key = CSS.escape(id);
  return document.querySelector<HTMLElement>(
    `.react-flow__node[data-id="${key}"], .react-flow__edge[data-id="${key}"]`,
  );
}

export function focusCanvasElement(id: string | null): void {
  let frames = MAX_FRAMES;
  const attempt = () => {
    const element = id === null ? null : canvasElement(id);
    if (element) {
      element.focus();
    } else if (id !== null && --frames > 0) {
      requestAnimationFrame(attempt);
    } else {
      document.getElementById(WORKSPACE_ID)?.focus();
    }
  };
  attempt();
}
```

`src/panes/use-canvas-delete.ts`:

```ts
/**
 * DG-14 — keyboard delete on the canvas, as a TEXT edit (plan D2). React Flow asks
 * `onBeforeDelete` first; the hook removes the entries from the YAML and answers `false`, so
 * React Flow deletes nothing itself — the compile removes the elements. Focus moves to a
 * neighbour (next sibling, previous sibling, the parent zone, any node), never `<body>`.
 * Undo is DG-16's text history.
 */
import { useCallback, useMemo } from "react";
import { useReactFlow, type Edge, type Node } from "@elabs-ai/components-flow";
import { editActions } from "../state/diagram-store";
import type { CanvasProps } from "./canvas-props";
import { focusCanvasElement } from "./focus-canvas";

/** React Flow's default delete key is Backspace only; Delete is the key most people try. */
const DELETE_KEYS = ["Backspace", "Delete"];

/** Note ids are list indices (`note:<i>`) that shift when a note goes: never a focus target. */
const isNote = (node: Node) => node.id.startsWith("note:");

/** The element to focus once `nodes` and `edges` are gone. */
function neighbourOf(
  all: readonly Node[],
  nodes: readonly Node[],
  edges: readonly Edge[],
): string | null {
  const gone = new Set(nodes.map((n) => n.id));
  const alive = (n: Node) => !gone.has(n.id) && !n.hidden && !isNote(n);
  const first = nodes[0];
  if (!first) return edges[0]?.source ?? null;
  const siblings = all.filter((n) => n.parentId === first.parentId);
  const at = siblings.findIndex((n) => n.id === first.id);
  const after = siblings.slice(at + 1).find(alive);
  const before = siblings.slice(0, Math.max(at, 0)).reverse().find(alive);
  const parent = first.parentId && !gone.has(first.parentId) ? first.parentId : undefined;
  return after?.id ?? before?.id ?? parent ?? all.find(alive)?.id ?? null;
}

/**
 * React Flow listens for the delete key on the whole document (not only the canvas), except
 * inside inputs. Delete only while focus is on the canvas, or nowhere in particular.
 */
function focusOnCanvas(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.closest(".react-flow") !== null;
}

export function useCanvasDelete(): CanvasProps {
  const { getNodes } = useReactFlow();
  const onBeforeDelete = useCallback<NonNullable<CanvasProps["onBeforeDelete"]>>(
    async ({ nodes, edges }) => {
      if (!focusOnCanvas()) return false;
      const next = neighbourOf(getNodes(), nodes, edges);
      const done = editActions.deleteElements(
        nodes.map((n) => n.id),
        edges.map((e) => e.id),
      );
      if (done) focusCanvasElement(next);
      return false;
    },
    [getNodes],
  );
  return useMemo(() => ({ deleteKeyCode: DELETE_KEYS, onBeforeDelete }), [onBeforeDelete]);
}
```

`src/shell/diagram-shell.tsx`:

```diff
diff --git a/apps/diagram/src/shell/diagram-shell.tsx b/apps/diagram/src/shell/diagram-shell.tsx
--- a/apps/diagram/src/shell/diagram-shell.tsx
+++ b/apps/diagram/src/shell/diagram-shell.tsx
@@ -24,7 +24,7 @@ export interface DiagramShellProps {
  * (the canonical dashboard template).
  */
 /** Target of the skip link: the editor/canvas split (or whichever dev route replaces it). */
-const WORKSPACE_ID = "diagram-workspace";
+export const WORKSPACE_ID = "diagram-workspace";
 
 /** The shell's strings, in one place (`conventions/i18n-strings`). */
 const SHELL_LABELS = {
```

`src/panes/canvas-pane.tsx` (the `deleteKeyCode={null}` line and its comment go; the slots are the seams DG-15 and DG-18 fill):

```diff
diff --git a/apps/diagram/src/panes/canvas-pane.tsx b/apps/diagram/src/panes/canvas-pane.tsx
--- a/apps/diagram/src/panes/canvas-pane.tsx
+++ b/apps/diagram/src/panes/canvas-pane.tsx
@@ -1,4 +1,4 @@
-import { useCallback, useEffect, useRef, useState } from "react";
+import { useCallback, useEffect, useMemo, useRef, useState } from "react";
 import {
   CanvasShell,
   FlowMiniMap,
@@ -23,6 +23,13 @@ import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
 import { archRegistry } from "../state/compile-text";
 import { diagramActions, diagramStore, useDiagram } from "../state/diagram-store";
 import { keepSelection, patchGraph, stageGraph } from "../state/pipeline";
+// Wave 3: one import line per item under its marker; blank lines keep parallel merges clean.
+import { mergeCanvasProps } from "./canvas-props"; // DG-14
+import { useCanvasDelete } from "./use-canvas-delete"; // DG-14
+
+// DG-15 import slot
+
+// DG-18 import slot
 
 /** The pane's strings, in one place (`conventions/i18n-strings`). */
 const CANVAS_LABELS = {
@@ -150,6 +157,19 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
   });
   useZoneAutofit(nodes, setNodes);
 
+  // Wave 3: each item's hook returns a slice of CanvasShell props (canvas-props.ts). One
+  // line per item, blank lines between, so DG-15 and DG-18 each replace only their own slot.
+  const deleteProps = useCanvasDelete(); // DG-14
+
+  const layoutProps = undefined; // DG-15 slot
+
+  const interactionProps = undefined; // DG-18 slot
+
+  const waveProps = useMemo(
+    () => mergeCanvasProps(deleteProps, layoutProps, interactionProps),
+    [deleteProps, layoutProps, interactionProps],
+  );
+
   // Hide the canvas and show the loading state only until the FIRST layout lands; later
   // layouts keep the old picture up (new nodes are staged invisible, `stageGraph`).
   const [shown, setShown] = useState(false);
@@ -226,12 +246,12 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
           nodeTypes={archRegistry.nodeTypes}
           edgeTypes={archRegistry.edgeTypes}
           minZoom={FIT_MIN_ZOOM}
-          // No canvas delete: the YAML is the source of truth (plan D2), no undo yet (DG-16).
-          deleteKeyCode={null}
           // Wave-2 review M3: React Flow lifts a selected node (and its children and edges) by
           // 1000, over the edge labels' fixed z 1000 — selecting a zone hid the labels on it.
           elevateNodesOnSelect={false}
           proOptions={{ hideAttribution: true }}
+          // DG-14: delete (a text edit) and every later wave-3 handler, merged above.
+          {...waveProps}
         >
           {/* DG-08: title block top-left, legend bottom-left (both in the exported picture). */}
           <TitleBlock title={spec.title}>
@@ -269,6 +289,8 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
               through which the app would run its chrome-aware fit (use-diagram-layout.ts).
               docs/findings/DG-12-editor-integration.md. */}
           <ZoomControls />
+
+          {/* DG-18 slot: canvas overlays (hover card, step player) */}
         </CanvasShell>
       </div>
       {/* P4: library gap — CanvasShell has no `loading` prop; the state overlays the canvas.
```

**Check:** typecheck → `0`; `grep -c "deleteKeyCode" apps/diagram/src/panes/canvas-pane.tsx` → `0` (it lives in `use-canvas-delete.ts` only); `grep -cE "^  const (deleteProps|layoutProps|interactionProps) = " apps/diagram/src/panes/canvas-pane.tsx` → `3`. The delete itself is step 8's check 14d.

### 6. Inspector: `src/panes/inspector-pane.tsx` (new), `src/app.tsx` and `src/panes/editor-pane.tsx` (edits)

`src/panes/inspector-pane.tsx`:

```tsx
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { InspectorPanel } from "@elabs-ai/components-flow";
import {
  Button,
  SchemaFormFields,
  SchemaFormProvider,
  SchemaFormRoot,
  Text,
  type FormValues,
} from "@elabs-ai/components-ui";
import { FileCode } from "lucide-react";
import { FLOW_DEF, NODE_DEF, ZONE_DEF } from "../spec/dialect/definitions";
import {
  entryFormPatch,
  entryFormSpec,
  entryFormValues,
  seedFormSpec,
  type EntryFormOptions,
} from "../spec/dialect/form-spec";
import { parseArchYaml } from "../spec/dialect/parse";
import { valueAt } from "../spec/dialect/write-back";
import { diagramStore, editActions, useDiagram } from "../state/diagram-store";
import { entryOf, type DiagramEntry } from "../state/entries";
import { focusCanvasElement } from "./focus-canvas";

/** The inspector's strings, in one place (`conventions/i18n-strings`). */
const INSPECTOR_LABELS = {
  title: "Inspector",
  empty: "Select a zone, node or flow on the canvas or in the YAML.",
  note: "Notes are edited in the YAML.",
  showInYaml: "Show in YAML",
  advanced: "Advanced",
  unset: "Not set",
  kind: { zone: "Zone", node: "Node", flow: "Flow", note: "Note" },
} as const;

const COMMON: Pick<EntryFormOptions, "advancedLabel" | "unsetLabel"> = {
  advancedLabel: INSPECTOR_LABELS.advanced,
  unsetLabel: INSPECTOR_LABELS.unset,
};

/**
 * One form per entity, from the dialect definitions (the validator's and the JSON Schema's
 * source). Structure the canvas owns — `children`, `parent`, `position` (DG-15) and a flow's
 * `direction` (its arrow) — is not a form field.
 */
const FORMS = {
  zone: {
    def: ZONE_DEF,
    spec: entryFormSpec(ZONE_DEF, {
      ...COMMON,
      omit: ["children", "parent", "position"],
      readOnly: ["id"],
      multiline: ["description"],
    }),
  },
  node: {
    def: NODE_DEF,
    spec: entryFormSpec(NODE_DEF, {
      ...COMMON,
      omit: ["parent", "position"],
      readOnly: ["id"],
      multiline: ["description", "text"],
    }),
  },
  flow: {
    def: FLOW_DEF,
    spec: entryFormSpec(FLOW_DEF, { ...COMMON, omit: ["direction"], readOnly: ["from", "to"] }),
  },
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The keys written in the text for an entry (a flow's shorthand forms included). */
function writtenKeys(entry: DiagramEntry, raw: unknown): Record<string, unknown> {
  const value = valueAt(raw, entry.path);
  if (entry.kind !== "flow") return isRecord(value) ? value : {};
  const ends = { from: entry.flow.from, to: entry.flow.to };
  if (entry.flow.form === "object") return { ...(isRecord(value) ? value : {}), ...ends };
  const inner = isRecord(value) ? Object.values(value)[0] : undefined;
  if (isRecord(inner)) return { ...inner, ...ends };
  return typeof inner === "string" ? { label: inner, ...ends } : ends;
}

interface EntryFormProps {
  entry: DiagramEntry & { kind: "zone" | "node" | "flow" };
  written: Record<string, unknown>;
  /** The inspector wrote this compiled text (so it is not a change to re-seed from). */
  onWrote: (text: string) => void;
  /** The edit could not be written exactly: re-seed from the text. */
  onRejected: () => void;
}

/**
 * One entry's form, seeded from the text when it mounts. Uncontrolled on purpose.
 * P4: library gap — SchemaFormProvider in controlled mode drops every other keystroke under
 * React 19 StrictMode (measured): it detects new `values` by comparing props inside render,
 * the second StrictMode render sees no change, and the memoized field keeps the old value.
 * docs/findings/DG-14-inspector-write-back.md. The inspector re-mounts this form (a new
 * `key`) whenever the text changes from anywhere else.
 */
function EntryForm({ entry, written, onWrote, onRejected }: EntryFormProps) {
  const { def, spec } = FORMS[entry.kind];
  const [seeded] = useState(() => {
    const values = entryFormValues(spec, def, written);
    return { values, spec: seedFormSpec(spec, values) };
  });
  const last = useRef<FormValues>(seeded.values);

  const onChange = (next: FormValues) => {
    const patch = entryFormPatch(def, last.current, next);
    last.current = next;
    if (Object.keys(patch).length === 0) return;
    if (editActions.editEntry(entry.id, patch)) onWrote(diagramStore.get().compiledText);
    else onRejected();
  };

  return (
    <SchemaFormProvider spec={seeded.spec} onChange={onChange}>
      <SchemaFormRoot aria-label={INSPECTOR_LABELS.kind[entry.kind]}>
        <SchemaFormFields />
      </SchemaFormRoot>
    </SchemaFormProvider>
  );
}

export interface InspectorPaneProps {
  /**
   * Phones: the open inspector covers the canvas (at 390 px, 18rem beside it left the canvas
   * 102 px wide), and Esc in the form closes it as it hands focus back.
   */
  overlay: boolean;
}

/** Over the canvas while open; closed, the canvas under it takes the pointer again. */
const OVERLAY_CLASS = "absolute inset-0 z-10 data-[state=collapsed]:pointer-events-none";

/**
 * DG-14 — the inspector beside the canvas: the selection's fields as a ui SchemaForm.
 * Every change is a text edit (write-back.ts), so the YAML stays the source of truth and
 * the editor shows the change at once. Esc inside the form returns focus to the canvas.
 */
export function InspectorPane({ overlay }: InspectorPaneProps) {
  const open = useDiagram((s) => s.inspectorOpen);
  const selectedId = useDiagram((s) => s.selectedId);
  const compiled = useDiagram((s) => s.compiled);
  const compiledText = useDiagram((s) => s.compiledText);
  const raw = useMemo(() => parseArchYaml(compiledText).raw, [compiledText]);
  const entry = selectedId === null ? null : entryOf(compiled, selectedId);

  // The form re-seeds when the text changes from anywhere but the form itself (the editor,
  // a canvas delete, undo): `seed.text` follows the form's own writes, so any other text
  // bumps `seed.n` and re-mounts the form. Derived state, set during render (React docs).
  const [seed, setSeed] = useState({ n: 0, text: compiledText });
  if (compiledText !== seed.text) setSeed({ n: seed.n + 1, text: compiledText });

  // Esc from a field → the canvas element. Radix Select/Popover content is portaled outside
  // this subtree and closes itself on Esc; only an Esc that starts in the form counts.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.preventDefault();
    if (overlay) editActions.setInspectorOpen(false);
    focusCanvasElement(selectedId);
  };

  return (
    <InspectorPanel
      open={open}
      onOpenChange={editActions.setInspectorOpen}
      onClose={() => editActions.setInspectorOpen(false)}
      title={entry ? `${INSPECTOR_LABELS.kind[entry.kind]} · ${entry.id}` : INSPECTOR_LABELS.title}
      hasSelection={entry !== null}
      selectionKey={selectedId ?? undefined}
      // P4: library gap — the empty message renders inside a <p>, so it takes text, not a
      // StatePanel. docs/findings/DG-14-inspector-write-back.md.
      emptyMessage={INSPECTOR_LABELS.empty}
      width={overlay ? "100%" : undefined}
      className={overlay ? OVERLAY_CLASS : undefined}
    >
      <div className="flex flex-col gap-4" onKeyDown={onKeyDown}>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={editActions.revealInEditor}
        >
          <FileCode aria-hidden="true" />
          {INSPECTOR_LABELS.showInYaml}
        </Button>
        {entry && entry.kind !== "note" ? (
          <EntryForm
            key={`${entry.id}:${seed.n}`}
            entry={entry}
            written={writtenKeys(entry, raw)}
            onWrote={(text) => setSeed((s) => ({ n: s.n, text }))}
            onRejected={() => setSeed((s) => ({ n: s.n + 1, text: s.text }))}
          />
        ) : (
          <Text tone="muted">{INSPECTOR_LABELS.note}</Text>
        )}
      </div>
    </InspectorPanel>
  );
}
```

`src/app.tsx`:

```diff
diff --git a/apps/diagram/src/app.tsx b/apps/diagram/src/app.tsx
--- a/apps/diagram/src/app.tsx
+++ b/apps/diagram/src/app.tsx
@@ -12,6 +12,7 @@ import { DiagramShell } from "./shell/diagram-shell";
 import { EditorVisibilityProvider, useEditorVisibility } from "./shell/editor-visibility";
 import { EditorPane } from "./panes/editor-pane";
 import { CanvasPane } from "./panes/canvas-pane";
+import { InspectorPane } from "./panes/inspector-pane"; // DG-14
 import { useHash } from "./routes/use-hash";
 // Dev routes — one gallery per work package, each in its own file so parallel items
 // merge without touching each other's code.
@@ -37,6 +38,21 @@ const WORKSPACE_LABELS = {
  */
 const SPLIT_SAVE_ID = "diagram-split";
 
+/**
+ * DG-14: the inspector sits beside the canvas and collapses to zero width; on a phone it
+ * covers the canvas while open.
+ */
+function CanvasWithInspector({ phone }: { phone: boolean }) {
+  return (
+    <div className="relative flex h-full min-w-0">
+      <div className="min-w-0 flex-1">
+        <CanvasPane />
+      </div>
+      <InspectorPane overlay={phone} />
+    </div>
+  );
+}
+
 /**
  * Tablet and desktop: editor and canvas side by side. The editor starts at 30 % (wave-2
  * review M1: at 40 % the examples fit at 4–6 px titles) and collapses to 0 through the top
@@ -76,7 +92,7 @@ function SplitWorkspace() {
         }}
       />
       <ResizablePanel id="canvas" order={2} minSize={25}>
-        <CanvasPane />
+        <CanvasWithInspector phone={false} />
       </ResizablePanel>
     </ResizablePanelGroup>
   );
@@ -110,7 +126,7 @@ function PhoneWorkspace() {
         <EditorPane />
       </TabsContent>
       <TabsContent value="canvas" className="mt-0 min-h-0 flex-1">
-        <CanvasPane />
+        <CanvasWithInspector phone />
       </TabsContent>
     </Tabs>
   );
```

`src/panes/editor-pane.tsx` (after the selection-decoration effect):

```diff
diff --git a/apps/diagram/src/panes/editor-pane.tsx b/apps/diagram/src/panes/editor-pane.tsx
--- a/apps/diagram/src/panes/editor-pane.tsx
+++ b/apps/diagram/src/panes/editor-pane.tsx
@@ -122,6 +122,20 @@ export function EditorPane() {
     if (!editor.hasTextFocus()) editor.revealRangeInCenterIfOutsideViewport(range);
   }, [selectedId, compiled, mounted]);
 
+  // DG-14: "Show in YAML" (inspector) — put the cursor on the selected entry and focus it.
+  const revealRequest = useDiagram((s) => s.revealRequest);
+  useEffect(() => {
+    const editor = editorRef.current;
+    if (!mounted || !editor || revealRequest === 0) return;
+    const { compiled: latest, compiledText, selectedId: id } = diagramStore.get();
+    const entry = id === null ? undefined : rangesOf(latest, compiledText).find((r) => r.id === id);
+    if (!entry) return;
+    const { start } = entry.range;
+    editor.setPosition({ lineNumber: start.line, column: start.col });
+    editor.revealLineInCenter(start.line);
+    editor.focus();
+  }, [revealRequest, mounted]);
+
   const reveal = (issue: DiagramIssue) => {
     const editor = editorRef.current;
     if (!editor) return;
```

**Check:** typecheck → `0`. In the browser the canvas pane holds `[data-slot="inspector-panel"]`; closed, the canvas keeps its full width: `document.querySelector('.react-flow').getBoundingClientRect().width` equals the canvas pane's width to the pixel.

### 7. Top bar and the toast host: `src/main.tsx` and `src/shell/top-bar.tsx`

`src/main.tsx`:

```diff
diff --git a/apps/diagram/src/main.tsx b/apps/diagram/src/main.tsx
--- a/apps/diagram/src/main.tsx
+++ b/apps/diagram/src/main.tsx
@@ -11,6 +11,9 @@ import "./index.css";
 import { App } from "./app";
 // DG-04: registers every vendored icon (public/icons/index.json) as a ServiceLogo mark.
 import { registerIconPacks } from "./icons/register-packs";
+// DG-14: one toast host for wave 3 (DG-16 and DG-17 both toast), mounted here so they
+// build in parallel.
+import { Toaster } from "@elabs-ai/components-ui";
 
 registerIconPacks();
 
@@ -26,6 +29,8 @@ createRoot(document.getElementById("root")!).render(
       ]}
       defaultTheme="light"
     >
+      {/* Before <App />: its effects run first, so a toast from App's first effects shows. */}
+      <Toaster />
       <App />
     </ThemeProvider>
   </StrictMode>,
```

`src/shell/top-bar.tsx`:

```diff
diff --git a/apps/diagram/src/shell/top-bar.tsx b/apps/diagram/src/shell/top-bar.tsx
--- a/apps/diagram/src/shell/top-bar.tsx
+++ b/apps/diagram/src/shell/top-bar.tsx
@@ -1,4 +1,4 @@
-import { EllipsisVertical, PanelLeftClose, PanelLeftOpen } from "lucide-react";
+import { EllipsisVertical, PanelLeftClose, PanelLeftOpen, PanelRight } from "lucide-react";
 import {
   Badge,
   Button,
@@ -12,6 +12,7 @@ import {
   DropdownMenuSeparator,
   DropdownMenuTrigger,
   Heading,
+  IconButton,
   SidebarTrigger,
   StatusBadge,
   ThemeSwitcher,
@@ -21,8 +22,17 @@ import {
   useIsMobile,
 } from "@elabs-ai/components-ui";
 import { SEVERITY_STATUS } from "../panes/issues-panel";
-import { diagramActions, useDiagram } from "../state/diagram-store";
+import { diagramActions, editActions, useDiagram } from "../state/diagram-store";
 import { useEditorVisibility, type EditorVisibility } from "./editor-visibility";
+// Wave 3: one import line per item under its marker; blank lines keep parallel merges clean.
+
+// DG-15 import slot
+
+// DG-16 import slot
+
+// DG-17 import slot
+
+// DG-18 import slot
 
 /** The top bar's strings, in one place (`conventions/i18n-strings`). */
 const TOP_BAR_LABELS = {
@@ -36,6 +46,7 @@ const TOP_BAR_LABELS = {
   icons: "Icons",
   cards: "Cards",
   autoLayout: "Auto layout",
+  inspector: "Inspector",
   export: "Export",
   canvasOnly: "Canvas only",
   options: "Diagram options",
@@ -46,15 +57,20 @@ const TOP_BAR_LABELS = {
 
 /**
  * Below this width the diagram controls fold into one "Diagram options" menu (wave-2 review
- * m7). Wider than `md` on purpose: the full row needs about 900 px beside the icon rail.
+ * m7). With every wave-3 control in (DG-14…DG-18) the row's controls, gaps and padding
+ * measured 1,195 px beside the 48 px icon rail (light theme, lakehouse example), so from
+ * 1,440 px the heading keeps at least 12rem. The controls never shrink (the header's
+ * `shrink-0` children): only the heading truncates.
  */
-const COMPACT_BELOW = 1024;
+const COMPACT_BELOW = 1440;
 
 /**
  * The dashboard shell's top bar (plan §6). DG-12 wires direction, node style and "Auto
- * layout" to the store; the toggles rewrite the text (plan D2). "Export" stays disabled
- * until DG-17. "Canvas only" hides the editor (wave-2 review M1). Below `COMPACT_BELOW` the
- * controls move into a menu; the heading, the issue counts and the theme stay in the bar.
+ * layout" to the store; the toggles rewrite the text (plan D2). "Canvas only" hides the
+ * editor (wave-2 review M1). Wave 3 adds its controls in the slots below: DG-14 the
+ * inspector, DG-15 the layout mode, DG-16 undo and the File menu, DG-17 Export, DG-18 the
+ * zone folds and Present. Below `COMPACT_BELOW` the controls move into a menu; the heading,
+ * Undo and Redo, the issue counts and the theme stay in the bar.
  */
 export function TopBar() {
   // The drawn diagram's title: while the text does not compile, the canvas keeps the last
@@ -74,6 +90,7 @@ export function TopBar() {
   const compact = useIsMobile(COMPACT_BELOW);
   // Phones show one pane behind the workspace's Editor/Canvas tabs: no separate switch.
   const phone = useIsMobile();
+  const inspectorOpen = useDiagram((s) => s.inspectorOpen); // DG-14
 
   const counts = (
     <>
@@ -89,7 +106,7 @@ export function TopBar() {
   );
 
   return (
-    <header className="flex h-header items-center gap-2 border-b px-4">
+    <header className="flex h-header items-center gap-2 border-b px-4 [&>*:not(h1)]:shrink-0">
       <SidebarTrigger />
       {/* `size="subtitle"`: level 1 would default to the display face. `text-nowrap`: the
           Heading's `text-balance` otherwise beats `truncate` and wraps the title to two lines
@@ -101,6 +118,8 @@ export function TopBar() {
       >
         {title ?? TOP_BAR_LABELS.untitled}
       </Heading>
+      {/* DG-16 slot: undo, redo and the File menu */}
+
       <div className="flex-1" />
       {compact ? (
         <>
@@ -145,17 +164,45 @@ export function TopBar() {
             <ToggleGroupItem value="icon">{TOP_BAR_LABELS.icons}</ToggleGroupItem>
             <ToggleGroupItem value="card">{TOP_BAR_LABELS.cards}</ToggleGroupItem>
           </ToggleGroup>
-          <Button
-            variant="outline"
-            size="sm"
-            disabled={disabled || manual}
-            onClick={diagramActions.requestLayout}
-          >
-            {TOP_BAR_LABELS.autoLayout}
-          </Button>
-          <Button variant="outline" size="sm" disabled>
-            {TOP_BAR_LABELS.export}
-          </Button>
+        </>
+      )}
+      {/* Wave 3: every item's top-bar component is always mounted (it may own dialogs and
+          listeners) and takes `compact`: it shows its controls only in the wide bar, and its
+          entries in the compact bar come from its own menu-items part in DiagramOptionsMenu. */}
+
+      {/* DG-15 replaces the Auto layout button below with its layout controls. */}
+      {compact ? null : (
+        <Button
+          variant="outline"
+          size="sm"
+          disabled={disabled || manual}
+          onClick={diagramActions.requestLayout}
+        >
+          {TOP_BAR_LABELS.autoLayout}
+        </Button>
+      )}
+
+      {/* DG-17 replaces the disabled Export button below with its export menu. */}
+      {compact ? null : (
+        <Button variant="outline" size="sm" disabled>
+          {TOP_BAR_LABELS.export}
+        </Button>
+      )}
+
+      {/* DG-18 slot: collapse all, expand all, present */}
+
+      {compact ? null : (
+        <IconButton
+          label={TOP_BAR_LABELS.inspector}
+          icon={<PanelRight />}
+          variant="ghost"
+          size="icon-sm"
+          aria-pressed={inspectorOpen}
+          onClick={() => editActions.setInspectorOpen(!inspectorOpen)}
+        />
+      )}
+      {compact ? null : (
+        <>
           {counts}
           {/* A character count carries no status meaning: an outline Badge, not StatusBadge (DG-02 ruling). */}
           <Badge variant="outline" className="tabular-nums">
@@ -194,9 +241,9 @@ interface DiagramOptionsMenuProps {
 }
 
 /**
- * The compact top bar's controls, behind one icon button (wave-2 review m7). The same
- * actions as the wide bar: radio groups for direction and node style, the Canvas-only
- * checkbox, Auto layout, Export (disabled until DG-17), and the character count as a label.
+ * The compact top bar's controls, behind one icon button (wave-2 review m7): the same
+ * actions as the wide bar (each wave-3 item adds its own entries in its slot) and the
+ * character count as a label.
  * P4: library gap — ui has no responsive toolbar that folds its overflow into a menu.
  */
 function DiagramOptionsMenu({
@@ -207,6 +254,7 @@ function DiagramOptionsMenu({
   length,
   visibility,
 }: DiagramOptionsMenuProps) {
+  const inspectorOpen = useDiagram((s) => s.inspectorOpen); // DG-14
   return (
     <DropdownMenu>
       <DropdownMenuTrigger asChild>
@@ -214,7 +262,15 @@ function DiagramOptionsMenu({
           <EllipsisVertical aria-hidden="true" />
         </Button>
       </DropdownMenuTrigger>
-      <DropdownMenuContent align="end">
+      {/* Wave 3 makes the menu taller than a short window: it scrolls within the room Radix
+          measures. P4: library gap — ui's DropdownMenuContent clips (`overflow-hidden`, no
+          max height); docs/findings/DG-14-inspector-write-back.md. */}
+      <DropdownMenuContent
+        align="end"
+        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
+      >
+        {/* DG-16 menu slot: open, save, share */}
+
         <DropdownMenuLabel>{TOP_BAR_LABELS.direction}</DropdownMenuLabel>
         <DropdownMenuRadioGroup
           aria-label={TOP_BAR_LABELS.direction}
@@ -251,10 +307,24 @@ function DiagramOptionsMenu({
             {TOP_BAR_LABELS.canvasOnly}
           </DropdownMenuCheckboxItem>
         ) : null}
+        {/* DG-14 */}
+        <DropdownMenuCheckboxItem
+          checked={inspectorOpen}
+          onCheckedChange={editActions.setInspectorOpen}
+        >
+          {TOP_BAR_LABELS.inspector}
+        </DropdownMenuCheckboxItem>
+
+        {/* DG-15 replaces the Auto layout item below with its layout items. */}
         <DropdownMenuItem disabled={disabled || manual} onSelect={diagramActions.requestLayout}>
           {TOP_BAR_LABELS.autoLayout}
         </DropdownMenuItem>
+
+        {/* DG-17 replaces the disabled Export item below with its export submenu. */}
         <DropdownMenuItem disabled>{TOP_BAR_LABELS.export}</DropdownMenuItem>
+
+        {/* DG-18 menu slot: collapse all, expand all, present */}
+
         <DropdownMenuSeparator />
         <DropdownMenuLabel className="font-normal tabular-nums">
           {TOP_BAR_LABELS.chars(length)}
```

**Check:** typecheck → `0`; `grep -cE "// DG-1[5-8] import slot" apps/diagram/src/shell/top-bar.tsx` → `4`; `grep -c "<Toaster />" apps/diagram/src/main.tsx` → `1`. At 1440×900 the top bar shows the Inspector toggle (`button[aria-label="Inspector"][aria-pressed="false"]`) and no "Diagram options" button; at 1280×720 it shows "Diagram options" and the Inspector entry is a checkbox item in that menu.

### 8. Browser checks — the recorded session

Dev server as in step 2, **restarted after the last file change** (a file changed while it ran makes the app import `/src/…?t=<n>`, and a plain `import("/src/…")` then gets a second, empty store — seen during hardening). agent-browser at 1440×900 unless stated; a fresh `open` of http://localhost:5180/ (with a throwaway query) before each check; `document.visibilityState === "visible"` first (verified-apis.md → Browser checks). Two helpers are used here and by DG-15 … DG-18. `__changed()` lists the lines that differ from the text at the moment it was installed:

```js
(async () => {
  const { diagramStore } = await import("/src/state/diagram-store.ts");
  const before = diagramStore.get().text.split("\n");
  window.__changed = () => {
    const after = diagramStore.get().text.split("\n");
    const out = [];
    for (let i = 0; i < Math.max(before.length, after.length); i++)
      if (before[i] !== after[i])
        out.push(`${i + 1}: ${(after[i] ?? "").trim()}`);
    return out;
  };
  return before.length;
})();
```

`window.__logs` records console output from load on (the DG-11 layout logs one `[DG-11] engine=… ms=… nodes=…` line per layout):

```js
(() => {
  window.__logs = [];
  for (const k of ["log", "info", "debug"]) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      window.__logs.push(a.map(String).join(" "));
      orig(...a);
    };
  }
  return "logging";
})();
```

- **14a — write-back on the seed** (run during hardening): step 2's snippet, same result.
- **14b — an inspector edit is one line, no re-layout** (run during hardening). Open the inspector (top-bar "Inspector" button) first: it narrows the canvas. Then install `__logs`, and run `(async () => { const { diagramStore, diagramActions } = await import("/src/state/diagram-store.ts"); diagramActions.select("msk"); window.__before = { text: diagramStore.get().text, viewport: document.querySelector(".react-flow__viewport").style.transform }; })()`. The panel heading reads "Node · msk"; it shows "Show in YAML", Id (read-only text), Title, Type, Icon, Tone and an "Advanced" disclosure. Click at the end of the Title field and type ` (Kafka)`. Then:

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const before = window.__before.text.split("\n");
    const after = diagramStore.get().text.split("\n");
    const msk = document.querySelector('.react-flow__node[data-id="msk"]');
    return {
      changed: after
        .map((l, i) => (l === before[i] ? null : `${i + 1}: ${l.trim()}`))
        .filter(Boolean),
      sameLineCount: before.length === after.length,
      drawn: msk.textContent.includes("Amazon MSK (Kafka)"),
      selected: msk.classList.contains("selected"),
      sameViewport:
        document.querySelector(".react-flow__viewport").style.transform ===
        window.__before.viewport,
      layouts: window.__logs.filter((l) => l.startsWith("[DG-11]")).length,
    };
  })();
  ```

  Expected: `changed: ["31: title: Amazon MSK (Kafka)"]`, `sameLineCount: true`, `drawn: true`, `selected: true`, `sameViewport: true`, `layouts: 0`. Every keystroke reached the text: no letters are lost (the controlled-form gap).

- **14c — Esc in the form** (run during hardening): with focus in the Title field, press Escape → `document.activeElement.dataset.id === "msk"` and it matches `:focus-visible`; the panel stays `data-state="expanded"` on desktop.
- **14d — keyboard delete** (run during hardening). Install `__before = { text }`; click the `msk` node, press Enter (a focused node is not yet selected), then Delete. Compare:

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const before = window.__before.text.split("\n");
    const after = new Set(diagramStore.get().text.split("\n"));
    return {
      removed: before.filter((l) => !after.has(l)).map((l) => l.trim()),
      nodes: document.querySelectorAll(".react-flow__node").length,
      focus:
        document.activeElement.dataset.id ?? document.activeElement.tagName,
    };
  })();
  ```

  Expected: `removed` = `- id: msk`, `type: queue`, `icon: aws/managed-streaming-for-apache-kafka`, `title: Amazon MSK`, `subtitle: Kafka`, `- postgres-rds -> msk: CDC`, `- msk -> s3-landing: Stream` (the node and both flows that touch it); `nodes: 18` (from 19); `focus: "dbx-jobs"` (the next sibling in the private subnet). On a fresh load: the edge `okta->analytics-cloud` selected and deleted → focus `okta`, 13 edges (from 14); the zone `vpc` → focus `s3-landing`, 13 nodes, 7 edges. With `vpc` selected, focus the top-bar Inspector button and press Delete → the text is unchanged.

- **14e — Show in YAML** (run during hardening): select `msk`, open the inspector, activate "Show in YAML" → the editor has focus (`document.activeElement.closest(".monaco-editor") !== null`) and the active line number is 28.
- **14f — phone** (run during hardening, 390×844): the Canvas tab, Inspector from "Diagram options" → the open panel covers the canvas (its box equals the canvas pane's); Esc in a field closes it and focuses the node; closed, a click on a node selects it (the collapsed panel takes no pointer).
- **14g — compact bar** (run during hardening on the merged DG-14…18 tree, 1280×720): "Diagram options" opens a menu no taller than the room Radix measures (`--radix-dropdown-menu-content-available-height`); it scrolls, and the arrow keys scroll the focused item into view. With DG-14 alone the menu is short enough not to scroll.
- **14h — themes, greyscale, keyboard** (run during hardening): the inspector and top bar in light, dark and org-light, and with `filter: grayscale(1)` on `<html>` (screenshots). Tab reaches every top-bar control and the canvas; inside the open panel Tab walks "Show in YAML", the fields in order and the Advanced disclosure. No console errors (`window.__errs`, verified-apis.md → Browser checks).

**Check:** each expected value above; screenshots of 14b (YAML and canvas side by side), 14d (after the delete), 14f and 14h in the PR.

### 9. `docs/findings/DG-14-inspector-write-back.md` (new)

```markdown
# DG-14 — inspector and write-back: library gaps

Measured while hardening DG-14 (2026-09-26) against `diagram/integrate` at `de58eeb6`, in the
app's dev server (React 19 StrictMode) and in `agent-browser`.

## 1. `SchemaFormProvider` in controlled mode drops every other keystroke under StrictMode

- **Where:** `packages/ui/src/components/schema-form/schema-form.tsx:205-208`
  (`const changed = store.syncProps(storeProps)` in render, `if (changed) store.notify()` in
  a layout effect) and `schema-form-store.ts:308` (`syncProps` compares with the props of the
  previous call).
- **Evidence:** a controlled form whose `onChange` writes the value back through the parent.
  Typing ` (Kafka)` into a title field left `Amazon MSK(ak)`; typed one key at a time, every
  second key was lost and the input showed the value one keystroke behind the text. With
  `<StrictMode>` removed from `main.tsx`, the same typing gave `Amazon MSK (Kafka)`.
- **Cause:** StrictMode renders the provider twice with the same props. The first call to
  `syncProps` sees the new `values` and returns `true`; the second compares against the
  first and returns `false`. The committed render keeps `false`, so the layout effect does
  not notify, and the `memo`-wrapped field (its props unchanged) keeps the old value.
  React then restores the controlled input to that old value.
- **App workaround:** `panes/inspector-pane.tsx` runs the form uncontrolled. Each field's
  `default` is seeded from the text (`seedFormSpec`), and the form is re-mounted (a new
  `key`) whenever the text changes from anywhere but the form itself.
- **Proposed fix:** remember the props that were last _notified_ in the store and compare
  in the layout effect (`if (store.propsChangedSinceNotify()) store.notify()`), so the
  decision does not depend on how many times render ran.

## 2. `EnumControl` has no way to clear a value

- **Where:** `packages/ui/src/components/schema-form/schema-form.tsx:371` (`EnumControl`).
- **Evidence:** an optional dialect enum without a default (`owner`, `tone`, `variant`,
  `secure`, `style`, `direction`) cannot go back to "not set" once chosen.
- **App workaround:** `spec/dialect/form-spec.ts` adds a first option
  `{ const: "__unset", title: "Not set" }`; choosing it removes the key from the YAML.
- **Proposed API:** `EnumFieldSpec.clearable?: boolean` (a "None" item that emits
  `undefined`).

## 3. No tag input and no icon picker field

- **Where:** `packages/ui/src/components/schema-form/schema-form-spec.ts:102-195` (the field
  kinds).
- **Evidence:** `badges` and `class` are lists of short words; `icon` is one of the ~700
  names in `public/icons/index.json`. There is no chip/tag field and no combobox with
  previews.
- **App workaround:** `list` (ListEditor) for `badges`/`class`, a plain `string` for `icon`.
  The validator still flags an unknown icon name in the editor.
- **Proposed API:** a `tags` field kind; an `enum` with `searchable: true` and an
  `optionIcon` slot (or a `combobox` kind).

## 4. `visibleWhen` has no "one of"

- **Where:** `schema-form-spec.ts:84-91` (`visibleWhen: { field, equals }`) against
  `packages/ui/src/lib/definition/field.ts:50` (`AppliesWhen` has `equals` and `in`).
- **App workaround:** `form-spec.ts` maps `equals` and drops `in` (no dialect field uses it
  yet).
- **Proposed API:** `visibleWhen: { field, in: [...] }`, mirroring `AppliesWhen`.

## 5. The definition base does not export its merged field table

- **Where:** `packages/ui/src/lib/definition/effective-fields.ts:1-8` ("Not exported from
  the subpath").
- **App workaround:** `form-spec.ts` merges `def.groups[].fields` and `def.fields` itself
  (own field wins, as `planOf` does).
- **Proposed API:** export `planOf` (or an `effectiveFields(def)`) from
  `@elabs-ai/components-ui/definition`; the review's `FlowNodeInspector` needs the same.

## 6. `InspectorPanel`'s empty state takes text only

- **Where:** `packages/flow/src/inspector-panel/inspector-panel.tsx:138` (the empty message
  renders inside a `<p>`).
- **Evidence:** a `StatePanel` there would put a `<div>` inside a `<p>` (invalid HTML).
- **App workaround:** a plain string.
- **Proposed API:** render `emptyMessage` in a `<div>` (or a `StatePanel kind="empty"` by
  default).

## 7. Canvas delete: React Flow listens on the whole document, and nothing restores focus

- **Where:** `@xyflow/react` 12.11.1 `dist/esm/index.mjs:1238`
  (`useKeyPress(deleteKeyCode, …)`, default target `document`); flow has no focus handling
  after a delete.
- **Evidence:** the listener's target is `document` (source above), so a Delete pressed on a
  top-bar button reaches it while a node is still selected. The deleted node was the focused
  element and nothing in flow moves focus when it unmounts. Measured with the workaround
  (re-checked at `62aa5f55`, lakehouse example): Delete on the top-bar Inspector button with
  `vpc` selected left the text unchanged; Delete on `msk` moved focus to `dbx-jobs` (its next
  sibling in the private subnet), on the edge `okta->analytics-cloud` to `okta`, on the zone `vpc`
  to `s3-landing`.
- **App workaround:** `panes/use-canvas-delete.ts` answers `onBeforeDelete` only while focus
  is on the canvas (or on `<body>`), writes the delete to the text, returns `false`, and
  focuses a neighbour (`panes/focus-canvas.ts`, retrying per frame until the element exists).
- **Proposed API:** `CanvasShell` restores focus to a neighbour after a delete (the
  sibling/parent rule above) and scopes the delete key to the canvas.

## 8. Monaco merges programmatic edits into one undo step

- **Where:** `packages/editor/src/code-editor/code-editor.tsx:306-322` (controlled sync via
  `executeEdits`, no undo stop).
- **Evidence:** three canvas deletes followed by ⌘Z in the editor restored all three at
  once.
- **Consequence:** until DG-16, a canvas delete can be undone only in the editor, and
  coarsely. DG-16's text history owns undo; this is recorded, not worked around.

## 9. `DropdownMenuContent` clips a tall menu

- **Where:** `packages/ui/src/components/dropdown-menu/dropdown-menu.tsx:120`
  (`overflow-hidden`, no maximum height).
- **Evidence:** with every wave-3 entry in the compact top bar's "Diagram options" menu
  (re-checked at `90aaa41f`), the menu is 704 px tall. In a 1280 × 720 window its lower
  entries (Present, the chars count) were cut off and could not be reached by pointer.
- **App workaround:** `shell/top-bar.tsx` gives the content
  `max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto`, the room Radix
  measures (676.5 px there); the menu then scrolls, and arrow keys scroll the focused item
  into view.
- **Proposed API:** `DropdownMenuContent` caps itself at the available height and scrolls,
  as `SelectContent` does.

## 10. The compact top bar follows the window, not the room beside the sidebar

- **Where:** ui `useIsMobile(breakpoint)` (`packages/ui/src/lib/use-mobile.ts:32`) is a
  viewport media query.
- **Evidence:** the wide row's controls, gaps and padding measure 1,195 px (light theme,
  lakehouse), so the fold point is 1,440 px with the icon rail. With the sidebar expanded
  (256 px) at 1,440 px, the row still shows and the title truncates to 73 px ("Lakehous…"),
  with no overflow.
- **App choice:** `COMPACT_BELOW = 1440`; the header's children never shrink
  (`[&>*:not(h1)]:shrink-0`), so only the title truncates.
- **Proposed API:** a container-width hook (or a `TopBar` overflow menu in ui) that folds
  controls by the header's own width.

## 11. `InspectorPanel` has no small-screen form

- **Where:** `packages/flow/src/inspector-panel/inspector-panel.tsx:56-88` — a fixed
  `width` (default 18rem) reserved beside its host by a spacer.
- **Evidence:** on a 390 px phone (the Canvas tab, re-checked at `90aaa41f`) the open
  inspector left the canvas 102 px wide.
- **App workaround:** on phones `panes/inspector-pane.tsx` passes `width="100%"` and
  `absolute inset-0 z-10 data-[state=collapsed]:pointer-events-none`, so the open inspector
  covers the canvas and the closed one lets the canvas take the pointer; Esc in the form
  closes it and focuses the node (`app.tsx` `CanvasWithInspector` is `relative`).
- **Proposed API:** `InspectorPanel` `overlay` (or a sheet below a breakpoint).
```

**Check:** `ls apps/diagram/docs/findings/DG-14-inspector-write-back.md` → the path; `git diff 62aa5f55 -- apps/diagram/src | grep -c '^+.*P4: library gap'` → `8` (inspector 2, form spec 4, focus 1, top bar 1), each gap in a section above.

### 10. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # "✖ 12 problems (0 errors, 12 warnings)", all conventions/i18n-strings
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

12 warnings is the baseline at 62aa5f55; this item adds none. Then step 8's browser checks.

## Acceptance

- Editing the title, icon and tone of a node and a zone's owner in the inspector changes exactly those lines of the YAML, with comments and key order intact, and the canvas updates without a re-layout (14a, 14b).
- Setting `secure: tls` on a shorthand flow converts only that entry to object form (14a).
- Keyboard: the inspector's fields are reachable in order; Esc returns focus to the canvas node (14c, 14h).
- Backspace or Delete on a focused, selected canvas element removes it — and everything that hangs off it — from the YAML and moves focus to a neighbour, never `<body>`; Delete elsewhere does nothing (14d).
- "Show in YAML" puts the editor's cursor on the entry (14e). The phone and compact layouts work (14f, 14g).
- The wave-3 seams exist exactly as in steps 5 and 7.

## Test / gate

Step 10's four commands and step 8's recorded session (screenshots and the returned values in the PR).

## Stop conditions

- A step's Check fails, or `git diff 62aa5f55 -- apps/diagram` touches a path not in `touches`: stop and report.
- 14a or 14b changes more lines than listed: the splice is wrong. Stop; never fall back to a `yaml` Document round trip.
- Typing in the inspector loses characters: the form was made controlled. Stop and restore step 6's file.
- A delete moves focus to `<body>`, or Delete on a top-bar button deletes: stop.
- Anything here would need a new dependency, a `packages/` change or an app-local form, panel or button: stop and report (brief rules 1–3).

## Notes for later items

- **DG-15** writes positions, `layout:` and moves through `applyEdit`. It appends `setEntriesKeys` and `moveEntry` to `write-back.ts`, fills the `layoutProps` slot and the `// DG-15 import slot`s, and replaces the Auto layout button and menu item.
- **DG-16** restores text through `applyEdit(() => text)`, adds its store block after this section, uses `focusCanvasElement` (and extends it to wait until the element can take focus), and fills the `// DG-16 slot`s.
- **DG-17** replaces the disabled Export button and menu item and fills its import slot.
- **DG-18** fills the `interactionProps` slot, the overlay slot and its top-bar slots, and adds its route to `app.tsx` below DG-09's.
- **Merge rule:** whichever of DG-15 and DG-17 merges second removes the then-unused `DropdownMenuItem,` import from `top-bar.tsx` (tsc TS6133 at 8:3), as merge-test commit ab38d3fb does.
- **DG-19** harvests findings §1–§11.

## Orchestrator notes and carry-forward (folded in)

- Opus. `SchemaForm`/`FormSpec` cannot express tags or an icon picker with previews: recorded (findings §3), closest fields used, no parallel form system (Design).
- **Keyboard delete** returns here, as a text edit that is undoable once DG-16 lands, with focus moving to a neighbour (Design; step 5; 14d). flow has no focus restore (findings §7).
- **Write-back splices text** at DG-09 source-map offsets; unrelated lines stay byte-identical (Design; 14a).
- **"Auto → manual with copied positions is pixel-identical"** moved on to DG-15, where "Switch to manual" writes the positions. DG-14 writes no positions.
- **Zone `description:`** is shown and edited in the inspector (a multiline field).

## Maintainer rulings (2026-09-27)

- Open question 7: the wide top bar needs 1,440 px; below that every control sits in "Diagram options". **Accepted as written** (`COMPACT_BELOW = 1440`).

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-14-inspector-and-write-back.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-14
title: "Inspector via SchemaForm from the node/edge/zone definitions; edits write back to YAML preserving comments and order"
status: done
priority: P1
effort: M (2–3 days)
wave: 3
depends_on: [DG-12, DG-13]
blocks: [DG-15, DG-16, DG-17, DG-18]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/spec/dialect/definitions.ts (existing, DG-09 — `tier: "essential"` on the inspector's first fields, two `appliesWhen`)
  - apps/diagram/src/spec/dialect/write-back.ts (new — text splices at DG-09 source-map offsets)
  - apps/diagram/src/state/entries.ts (new — canvas id → dialect entry; what a delete removes)
  - apps/diagram/src/spec/dialect/form-spec.ts (new — definition → ui `FormSpec`)
  - apps/diagram/src/state/diagram-store.ts (existing, DG-12 — `inspectorOpen`, `revealRequest`, the `// ── DG-14 edit actions` section)
  - apps/diagram/src/panes/canvas-props.ts (new — the wave-3 CanvasShell prop slices)
  - apps/diagram/src/panes/focus-canvas.ts (new — focus a canvas element once it exists)
  - apps/diagram/src/panes/use-canvas-delete.ts (new — keyboard delete as a text edit)
  - apps/diagram/src/shell/diagram-shell.tsx (existing — export `WORKSPACE_ID`)
  - apps/diagram/src/panes/canvas-pane.tsx (existing, DG-12 — delete and the wave-3 slots)
  - apps/diagram/src/panes/inspector-pane.tsx (new)
  - apps/diagram/src/app.tsx (existing — `CanvasWithInspector` in both workspaces)
  - apps/diagram/src/panes/editor-pane.tsx (existing, DG-12 — "Show in YAML")
  - apps/diagram/src/main.tsx (existing — the one `<Toaster />`)
  - apps/diagram/src/shell/top-bar.tsx (existing, DG-12 — Inspector toggle, the wave-3 slots, `COMPACT_BELOW = 1440`, scrolling options menu)
  - apps/diagram/docs/findings/DG-14-inspector-write-back.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D2, §3 harvest map, §9 (write-back fidelity); flow review §4.5
hardened: 2026-09-26 against diagram/integrate 62aa5f55 (apps/diagram identical to 90aaa41f; the code below is branch diagram/harden3-w3-dg14 — typechecked, linted with 12 warnings, all conventions/i18n-strings and unchanged from the baseline, audited, Prettier-clean; the merged DG-14…18 tree driven in Chromium at 1440×900, 1280×720 and 390×844; library lines read at 62aa5f55)
```
