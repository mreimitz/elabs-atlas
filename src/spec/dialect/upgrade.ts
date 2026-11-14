/**
 * DG-26 — dialect 0 → 1 as a text edit (N3: an upgrader for every major step; DG-60 chains the
 * next). v1 is a superset of v0: the version key changes and, on line 1 only, a
 * yaml-language-server modeline that names the v0 schema. Never a yaml Document round trip
 * (write-back.ts). React-free.
 *
 * DG-91 — the default `upgradeText(text)` is unchanged for every input (the managed platform's
 * upgrade preview calls it): it reads `READ_VERSIONS`, so a `diagram: "2"` file is
 * `unsupported-version`. Local callers pass `{ authoring: true }` to read v2 too, where a v2 file
 * is left alone (never downgraded). `{ kind: true }` (implies `authoring`) is the explicit opt-in
 * to v2: `diagram: "2"` and, when the file writes no kind, `kind: architecture` on the line after
 * `diagram:`.
 */
import { isAlias, isMap, isScalar, isSeq } from "yaml";
import { parseArchYaml } from "./parse";
import { checkText } from "../check-text";
import { ICON_NAMES } from "../../icons/icon-names";
import { normalizeArch } from "./normalize"; // DG-26 (1b.8)
import { suppliedBy, type CatalogLookup, type Supplied } from "./catalog-refs"; // DG-26 (1b.8)
import { CATALOG_REF_ROOT } from "./ids"; // DG-26
import {
  effectiveZoneDirection,
  flowForDirection,
  type ZoneAxis,
  type ZoneFlowValue,
} from "../../layout/zone-direction"; // DG-122 A
import {
  pathSegments,
  renameEntryKey,
  setEntryKeys,
  valueAt,
  type WriteValue,
} from "./write-back";
import {
  AUTHORING_READ_VERSIONS,
  DEFAULT_DIAGRAM_KIND,
  DIALECT_VERSION,
  isSuppliedKeyWritten,
  KIND_DIALECT_VERSION,
  READ_VERSIONS,
  SUPPLIED_KEYS,
  type ArchDiagram,
  type AuthoringDialectVersion,
} from "./types";

export type UpgradeReason =
  | "yaml-error"
  | "not-a-diagram"
  | "unsupported-version"
  | "no-exact-edit"
  /** The full file, re-compiled, would draw at least one node differently (the per-node and
   * whole-file safety nets in `refFirstText` below never let this reach disk). */
  | "drawing-changed";

export interface UpgradeResult {
  text: string;
  /** What the file said; null when it is not a readable diagram. */
  from: AuthoringDialectVersion | null;
  changed: boolean;
  /** 1-based lines that changed. */
  lines: number[];
  reason?: UpgradeReason;
}

const MODELINE_V0 =
  /^(# yaml-language-server: \$schema=\S*)arch-diagram\.v0\.schema\.json(\s*)$/;
// DG-91 — the v0 or v1 modeline, rewritten to name the v2 schema by `{ kind: true }`.
const MODELINE_V0_V1 =
  /^(# yaml-language-server: \$schema=\S*)arch-diagram\.v[01]\.schema\.json(\s*)$/;

export interface UpgradeOptions {
  /**
   * DG-91: read what local authoring reads (`AUTHORING_READ_VERSIONS`), so a v2 file reports
   * `from: "2"` unchanged instead of `unsupported-version`. Off by default: the default is the
   * pre-D1 behaviour the managed engine relies on.
   */
  authoring?: boolean;
  /**
   * DG-91: opt in to dialect v2 — write `diagram: "2"` and, when no kind is written,
   * `kind: architecture`. Implies `authoring`. Off by default: the default upgrade still
   * targets `DIALECT_VERSION`.
   */
  kind?: boolean;
}

/**
 * 1-based lines of `after` that differ from `before`, in one linear pass. The `{ kind: true }`
 * edit replaces lines in place (the modeline, `diagram:`, an empty `kind:`) and inserts at most
 * one line (`kind: architecture`), so `after` has as many lines as `before`, or one more.
 */
function changedLines(before: string[], after: string[]): number[] {
  let inserts = after.length - before.length;
  const out: number[] = [];
  let i = 0;
  for (let j = 0; j < after.length; j += 1) {
    if (before[i] === after[j]) {
      i += 1;
      continue;
    }
    out.push(j + 1);
    // An inserted line: the current `before` line reappears one line further down.
    if (inserts > 0 && before[i] === after[j + 1]) inserts -= 1;
    else i += 1;
  }
  return out;
}

/**
 * The compiled drawing without the authored version and kind: what `{ kind: true }` keeps. A
 * v0/v1 file's root `kind` is only an unknown-prop warning (it never reads it); v2 reads it, so
 * that one warning is left out — any other effect of the written value (an invalid kind, a
 * not-implemented kind, a rejected key) still counts as a change.
 */
function kindlessDrawing(text: string): string {
  const { ast, spec, view, issues } = checkText(text, ICON_NAMES);
  const { kind: _astKind, sourceVersion: _source, ...astRest } = ast ?? {};
  const { kind: _specKind, ...specRest } = spec ?? {};
  return JSON.stringify({
    ast: astRest,
    spec: specRest,
    view,
    issues: issues
      .filter((i) => !(i.code === "unknown-prop" && i.path === "kind"))
      .map((i) => `${i.code}@${i.path}`),
  });
}

export function upgradeText(
  text: string,
  options: UpgradeOptions = {},
): UpgradeResult {
  const same = (
    from: AuthoringDialectVersion | null,
    reason?: UpgradeReason,
  ): UpgradeResult => ({
    text,
    from,
    changed: false,
    lines: [],
    ...(reason !== undefined && { reason }),
  });
  const { raw } = parseArchYaml(text);
  if (raw === undefined) return same(null, "yaml-error");
  if (
    raw === null ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    !("diagram" in raw)
  ) {
    return same(null, "not-a-diagram");
  }
  const version = String((raw as Record<string, unknown>).diagram);
  const readable: readonly string[] =
    options.authoring || options.kind ? AUTHORING_READ_VERSIONS : READ_VERSIONS;
  if (!readable.includes(version)) return same(null, "unsupported-version");
  const from = version as AuthoringDialectVersion;
  if (options.kind) {
    // DG-91 — keep a written kind (even one with an error); only an absent or empty one is set.
    const written = (raw as Record<string, unknown>).kind;
    const hasKind = written !== undefined && written !== null;
    if (from === KIND_DIALECT_VERSION && hasKind) return same(from);
    const patch = {
      ...(from !== KIND_DIALECT_VERSION && { diagram: KIND_DIALECT_VERSION }),
      ...(!hasKind && { kind: DEFAULT_DIAGRAM_KIND }),
    };
    const edited = setEntryKeys(text, "", patch, { after: "diagram" });
    if (edited === null) return same(from, "no-exact-edit");
    const after = edited.split("\n");
    const modeline = MODELINE_V0_V1.exec(after[0] ?? "");
    if (modeline)
      after[0] = `${modeline[1]}arch-diagram.v2.schema.json${modeline[2] ?? ""}`;
    const next = after.join("\n");
    // The drawing must not move: same AST, FlowSpec, view and issues apart from version/kind.
    if (kindlessDrawing(next) !== kindlessDrawing(text))
      return same(from, "drawing-changed");
    return {
      text: next,
      from,
      changed: true,
      lines: changedLines(text.split("\n"), after),
    };
  }
  // Only `authoring` reads a v2 file here; it is newer than the default target, never downgraded.
  if (from === DIALECT_VERSION || from === KIND_DIALECT_VERSION)
    return same(from);
  const edited = setEntryKeys(text, "", { diagram: DIALECT_VERSION });
  if (edited === null) return same(from, "no-exact-edit");
  const after = edited.split("\n");
  const modeline = MODELINE_V0.exec(after[0] ?? "");
  if (modeline)
    after[0] = `${modeline[1]}arch-diagram.v1.schema.json${modeline[2] ?? ""}`;
  const before = text.split("\n");
  const lines = after.flatMap((line, i) => (line === before[i] ? [] : [i + 1]));
  return { text: after.join("\n"), from, changed: true, lines };
}

// ── DG-26 (1b.8) — the reference-first migration ────────────────────────────────────────
// A one-time, per-file rewrite (scripts/upgrade-workspace.mjs --ref-first --choices), never
// run on open (Ruling 1). Per node, in document order: skip a node that already has `ref`;
// `name = choices[id] ?? <the written icon>` (a leading "catalog/" on a choice is stripped, so
// either form of the entry's name works), skip when undefined, "custom", or
// not a known catalog name (a glyph is never one, Ruling 7); when the written icon equals the
// entry's own icon, rename `icon:` to `ref:` in place (keeps the line, position and any comment)
// — the entry's own NAME is never enough on its own, because a part's name can differ from its
// drawn icon (`generic/users` names a part whose icon is `lucide/users`; renaming on the name
// alone would silently redraw it); otherwise add `ref:` after `id:`
// and keep `icon:` as a deliberate override; then drop title/subtitle/type/badges whose written
// value equals what the entry now supplies, unless the key's own line or the line above carries a
// comment, or the key is set through a YAML anchor or alias (rewriting or removing it as text
// could duplicate or corrupt the document, or strand another node's `*alias` — both keep the key
// as written and are named in `RefFirstChange.kept`). `description` and `docs` are never dropped
// even when they match: nothing reads a reference's `description`/`docs` yet (DG-25 will), so
// dropping one today would blank a hover card with nothing to put it back. Comments, blank lines,
// every other node and the file's layout stay byte-identical. As a last check, the whole
// rewritten file is re-compiled and compared node by node against the original; any drawing
// difference at all fails the file (`"drawing-changed"`) instead of writing it.

/** node id → the catalog name to use (`"aws/glue"`), or `"custom"` to leave the node as it is. */
export type RefChoices = Readonly<Record<string, string>>;

export interface RefFirstOptions {
  /**
   * The file already has at least one `ref:` node (`hasCatalogRef`), so it was migrated before:
   * only the ids `choices` names are candidates, never a node's own written `icon:`. Leaves a
   * custom stand-in a copy of an already-migrated file carries — `nat`, `replicate`, a
   * hand-written comment — alone unless the caller names it.
   */
  onlyNamed?: boolean;
}

export interface RefFirstChange {
  id: string;
  ref: string;
  /** title/subtitle/type/badges removed because the reference now supplies the same value. */
  dropped: readonly string[];
  /**
   * title/type written, matching what the node already drew (its id, or "service"), because
   * without them the reference would have started supplying a different value for a key the
   * node never wrote.
   */
  pinned?: readonly string[];
  /** title/subtitle/type/badges that equal what the reference now supplies but stayed written
   * because a YAML anchor or alias sets them, so rewriting the key as text is not safe. */
  kept?: readonly string[];
  /** A drop that could not be spliced exactly: the keys stayed, unremarked otherwise. */
  reason?: "no-exact-edit";
}

/** A node left custom on purpose, and why. Never a failure. */
export interface RefFirstSkip {
  id: string;
  reason: string;
}

export interface RefFirstResult {
  text: string;
  changed: boolean;
  changes: readonly RefFirstChange[];
  /**
   * Nodes the migration chose not to convert even though a catalog name resolved, because
   * doing so would have changed the drawing and nothing could be pinned to prevent that
   * (subtitle, icon or badges: unlike title/type, there is no written value that means "no
   * value"). Informational; never makes the script fail.
   */
  skipped: readonly RefFirstSkip[];
  /**
   * `choices` entries this call could not use: a node id not in this file, or a name (or ref)
   * that names no catalog entry. A node simply not mentioned in `choices` at all is normal
   * (it falls back to its own written icon) and is never reported here.
   */
  badChoices: readonly string[];
  /**
   * Set when nothing was written: the same three unreadable-file reasons `upgradeText` reports
   * (a parse/AST failure is a failure, never a quiet "unchanged"), `"no-exact-edit"` when a
   * write-back splice could not be made exactly, or `"drawing-changed"` when the whole rewritten
   * file, re-compiled, would draw at least one node differently — `text` is the ORIGINAL text in
   * every case, and `changes`/`changed` are empty/false.
   */
  reason?: UpgradeReason;
}

/**
 * True once any node in the text already carries `ref:` (a catalog or a diagram reference) —
 * this file has already been through the reference-first migration, at least in part. The
 * script reads this to decide whether a bare `--ref-first` may still auto-detect a node's own
 * written `icon:`, or must only touch the ids `choices` names, so a copy of an already-migrated
 * file keeps its custom stand-ins. `false` for text that does not even parse as a diagram; the
 * caller's own read of it already says why.
 */
export function hasCatalogRef(text: string): boolean {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return false;
  const { ast } = normalizeArch(raw, sourceMap);
  return ast !== null && ast.nodes.some((n) => n.ref !== undefined);
}

const sameList = (
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
) =>
  a !== undefined &&
  b !== undefined &&
  a.length === b.length &&
  a.every((v, i) => v === b[i]);

const SUPPLIED_DROP_KEYS = ["title", "subtitle", "type", "badges"] as const;

function rawEntryOf(
  raw: unknown,
  path: string,
): Record<string, unknown> | undefined {
  const value = valueAt(raw, path);
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A trailing `#` on the key's own line, or a comment-only line directly above it. */
function commentGuards(
  text: string,
  keyStart: number,
  valueEnd: number,
): boolean {
  const lineEnd = text.indexOf("\n", valueEnd);
  if (
    text.slice(valueEnd, lineEnd === -1 ? text.length : lineEnd).includes("#")
  )
    return true;
  const thisLineStart = text.lastIndexOf("\n", keyStart - 1) + 1;
  if (thisLineStart === 0) return false;
  const aboveEnd = thisLineStart - 1;
  const aboveStart = text.lastIndexOf("\n", aboveEnd - 1) + 1;
  return /^\s*#/.test(text.slice(aboveStart, aboveEnd));
}

/**
 * The YAML node at `path` (`pathSegments`'s dotted/indexed form) in `doc.contents`, WITHOUT
 * resolving an alias to its anchor — the opposite of `parse.ts`'s own walk, which resolves every
 * alias so `raw`/`sourceMap` read as plain values. `isAnchorOrAlias` below needs the unresolved
 * node to tell "this key's value is `*name`" (an alias) from "this key's value is `&name …`" (an
 * anchor) apart from an ordinary scalar.
 */
function cstAt(doc: { contents: unknown }, path: string): unknown {
  let node: unknown = doc.contents;
  for (const segment of pathSegments(path)) {
    if (isMap(node)) {
      node = node.items.find(
        (pair) =>
          (isScalar(pair.key) ? String(pair.key.value) : String(pair.key)) ===
          segment,
      )?.value;
    } else if (isSeq(node) && typeof segment === "number") {
      node = node.items[segment];
    } else {
      return undefined;
    }
  }
  return node;
}

/** `*name` (an alias) or a node an anchor names (`&name`) elsewhere. Either makes a text-only
 * rename or removal of the key unsafe: the source map a resolved alias leaves behind points at
 * the ANCHOR's own location, not the alias's, so an edit built from it lands in the wrong place;
 * removing an anchor's own key can also strand another node's `*name`. */
function isAnchorOrAlias(node: unknown): boolean {
  if (isAlias(node)) return true;
  if (isScalar(node) || isMap(node) || isSeq(node)) {
    return typeof (node as { anchor?: unknown }).anchor === "string";
  }
  return false;
}

/** Whether `key` on the entry at `path` is set through a YAML anchor or alias. */
function keyIsAnchored(
  doc: { contents: unknown },
  path: string,
  key: string,
): boolean {
  return isAnchorOrAlias(cstAt(doc, path ? `${path}.${key}` : key));
}

/** Compile the entire drawing, excluding only catalog provenance newly added by migration. */
function drawing(text: string, catalog: CatalogLookup): string | null {
  const checked = checkText(text, ICON_NAMES, { catalog });
  if (!checked.ok || !checked.spec) return null;
  return JSON.stringify({
    ...checked.spec,
    nodes: checked.spec.nodes.map((node) => {
      const { catalogEntry: _catalogEntry, ...data } = node.data;
      return { ...node, data };
    }),
  });
}

/**
 * Rewrite `icon:` as `ref:` for each node the rules above resolve to a catalog reference (a
 * diagram reference is written by hand; this never touches `ws/…`), then drop the keys the
 * reference now supplies identically. Pure; never run on open (Ruling 1).
 */
export function refFirstText(
  text: string,
  catalog: CatalogLookup,
  choices: RefChoices = {},
  options: RefFirstOptions = {},
): RefFirstResult {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined)
    return {
      text,
      changed: false,
      changes: [],
      skipped: [],
      badChoices: [],
      reason: "yaml-error",
    };
  const { ast, issues } = normalizeArch(raw, sourceMap);
  if (!ast) {
    const reason =
      issues[0]?.code === "unsupported-version"
        ? "unsupported-version"
        : "not-a-diagram";
    return {
      text,
      changed: false,
      changes: [],
      skipped: [],
      badChoices: [],
      reason,
    };
  }
  const beforeDrawing = drawing(text, catalog);
  if (beforeDrawing === null) {
    return {
      text,
      changed: false,
      changes: [],
      skipped: [],
      badChoices: [],
      reason: "drawing-changed",
    };
  }
  const changes: RefFirstChange[] = [];
  const skipped: RefFirstSkip[] = [];
  // a `choices` id this file has no node for
  // is a typo worth reporting, same as a name below that names no catalog entry; a node simply
  // absent from `choices` (the common case) is never in this list.
  const nodeIds = new Set(ast.nodes.map((n) => n.id));
  const badChoices: string[] = Object.keys(choices)
    .filter((id) => !nodeIds.has(id))
    .map((id) => `"${id}" is not a node in this file`);
  for (const [id, choice] of Object.entries(choices)) {
    if (!nodeIds.has(id) || choice === "custom") continue;
    const name = choice.startsWith("catalog/")
      ? choice.slice("catalog/".length)
      : choice;
    if (!catalog.has(name))
      badChoices.push(`"${id}": "${choice}" is not a catalog item`);
  }
  let out = text;
  // Node ids/paths only (to enumerate what to touch); every read of a value below re-parses
  // `out`, since each edit shifts every later offset.
  for (const node of ast.nodes) {
    if (node.ref !== undefined) continue;
    const { raw: rawNow, doc: docNow } = parseArchYaml(out);
    if (rawNow === undefined)
      return {
        text,
        changed: false,
        changes: [],
        skipped,
        badChoices,
        reason: "no-exact-edit",
      };
    if (isAnchorOrAlias(cstAt(docNow, node.path))) {
      skipped.push({
        id: node.id,
        reason: "the node uses a YAML anchor or alias",
      });
      continue;
    }
    const entryRaw = rawEntryOf(rawNow, node.path);
    if (!entryRaw) continue;
    const choice = choices[node.id];
    if (choice === "custom") continue;
    const writtenIcon =
      typeof entryRaw.icon === "string" ? entryRaw.icon : undefined;
    // a choice written in the documented ref form ("catalog/aws/rds")
    // names the same catalog entry as the bare name ("aws/rds"); accept either.
    const catalogPrefix = `${CATALOG_REF_ROOT}/`;
    const chosenName = choice?.startsWith(catalogPrefix)
      ? choice.slice(catalogPrefix.length)
      : choice;
    const onlyNamed =
      options.onlyNamed ?? ast.nodes.some((n) => n.ref !== undefined);
    const name = onlyNamed ? chosenName : (chosenName ?? writtenIcon);
    if (name === undefined) continue;
    const entry = catalog.get(name);
    if (!entry) {
      // an EXPLICIT choice that names no
      // catalog entry is reported; a node with no `choices` entry that simply has no catalog
      // icon (the ordinary case) stays silently custom, as always.
      continue;
    }
    const supplied: Supplied = suppliedBy(entry, catalog);

    // An unwritten key (`isSuppliedKeyWritten`, types.ts: missing, or YAML null; never an
    // explicit "", which is a written override) would start drawing the reference's value once
    // `ref:` lands (`resolveCatalogRefs` fills every SUPPLIED_KEY the node's `unwritten` names),
    // so every drawing stays identical. `title` and `type` always have a value to pin (the id /
    // "service" fallback, `normalize.ts`), unless that fallback value is itself "" (impossible
    // today, since an id and "service" are never blank, but a pinned "" would become a written
    // override of its own instead of preserving "no value"); `subtitle`, `icon` and `badges`
    // never have a written value that means "no value" at all. Either way, a node needing one
    // of those is left custom.
    const pin: Record<string, WriteValue> = {};
    let unsafe: string | undefined;
    for (const key of SUPPLIED_KEYS) {
      if (isSuppliedKeyWritten(entryRaw, key)) continue; // the drop loop below decides whether it stays
      const after = supplied[key];
      if (after === undefined) continue; // nothing would change
      const before = node[key];
      const same = Array.isArray(after)
        ? sameList(
            before as readonly string[] | undefined,
            after as readonly string[],
          )
        : before === after;
      if (same) continue;
      if ((key === "title" || key === "type") && before !== "")
        pin[key] = before as WriteValue;
      else if (key === "layoutRole")
        pin[key] = (before as string | undefined) ?? "auto";
      else unsafe = key;
    }
    if (unsafe !== undefined) {
      skipped.push({
        id: node.id,
        reason: `"${unsafe}" has no value of its own; the reference would newly draw one, so the node stayed custom`,
      });
      continue;
    }

    const ref = `catalog/${entry.name}`;
    // The entry's own NAME is never enough to rename on: a part's name can differ from its drawn
    // icon (`generic/users` → `lucide/users`), so only a written icon that already equals what
    // the reference draws is safe to fold away. Even then, an icon set through an anchor or
    // alias keeps `icon:` written: the source map an alias leaves behind points at the anchor,
    // not the alias, so a rename there would land in the wrong place.
    const renamed =
      writtenIcon === entry.icon && !keyIsAnchored(docNow, node.path, "icon")
        ? renameEntryKey(out, node.path, "icon", "ref", ref)
        : setEntryKeys(out, node.path, { ref }, { after: "id" });
    if (renamed === null)
      return {
        text,
        changed: false,
        changes: [],
        skipped,
        badChoices,
        reason: "no-exact-edit",
      };
    out = renamed;
    const pinned = Object.keys(pin);
    if (pinned.length > 0) {
      // Anchor on "ref" (just inserted above), not "id": the default written order is "id"
      // then "ref", so a pin belongs after "ref", not between it and "id".
      const withPins = setEntryKeys(out, node.path, pin, { after: "ref" });
      if (withPins === null)
        return {
          text,
          changed: false,
          changes: [],
          skipped,
          badChoices,
          reason: "no-exact-edit",
        };
      out = withPins;
    }
    const {
      raw: rawAfterRef,
      sourceMap: mapAfterRef,
      doc: docAfterRef,
    } = parseArchYaml(out);
    if (rawAfterRef === undefined) {
      return {
        text,
        changed: false,
        changes: [],
        skipped,
        badChoices,
        reason: "no-exact-edit",
      };
    }
    const entryAfterRef = rawEntryOf(rawAfterRef, node.path);
    const patch: Record<string, WriteValue | undefined> = {};
    const dropped: string[] = [];
    const kept: string[] = [];
    for (const key of SUPPLIED_DROP_KEYS) {
      if (!entryAfterRef || !(key in entryAfterRef)) continue;
      const writtenValue = entryAfterRef[key];
      const suppliedValue = supplied[key as keyof Supplied];
      const equal = Array.isArray(writtenValue)
        ? sameList(
            writtenValue as string[],
            suppliedValue as readonly string[] | undefined,
          )
        : writtenValue === suppliedValue;
      if (!equal) continue;
      const keyRange = mapAfterRef.keys.get(
        node.path ? `${node.path}.${key}` : key,
      );
      const valueRange = mapAfterRef.values.get(
        node.path ? `${node.path}.${key}` : key,
      );
      if (
        keyRange &&
        valueRange &&
        commentGuards(out, keyRange[0], valueRange[1])
      )
        continue;
      // A key a YAML anchor or alias sets stays written: removing an anchor's own key can strand
      // another node's `*name`, and the source map cannot place an edit on an alias.
      if (keyIsAnchored(docAfterRef, node.path, key)) {
        kept.push(key);
        continue;
      }
      patch[key] = undefined;
      dropped.push(key);
    }
    // a drop that could not be spliced exactly is reported,
    // never silently left in place unremarked.
    let dropFailed = false;
    if (dropped.length > 0) {
      const patched = setEntryKeys(out, node.path, patch);
      if (patched !== null) out = patched;
      else {
        dropped.length = 0;
        dropFailed = true;
      }
    }
    changes.push({
      id: node.id,
      ref,
      dropped,
      ...(pinned.length > 0 && { pinned }),
      ...(kept.length > 0 && { kept }),
      ...(dropFailed && { reason: "no-exact-edit" as const }),
    });
  }
  if (changes.length === 0) {
    return { text: out, changed: false, changes, skipped, badChoices };
  }
  // A last, whole-file check: every node must still draw exactly what it drew before this pass,
  // whether or not it is in `changes`. Catches anything the per-key guards above missed, rather
  // than trusting them to be exhaustive.
  const after = drawing(out, catalog);
  if (after === null || beforeDrawing !== after) {
    return {
      text,
      changed: false,
      changes: [],
      skipped,
      badChoices,
      reason: "drawing-changed",
    };
  }
  return { text: out, changed: true, changes, skipped, badChoices };
}

// ── DG-122 A — nested `direction` → relative `flow` ─────────────────────────────────────
// A text edit, like every upgrade here: each architecture zone that writes the legacy absolute
// `direction: LR | TB` (and no `flow`) has that key renamed in place to `flow: along | across`,
// computed against its parent's effective direction under the file's AUTHORED root direction
// (`flowForDirection`, zone-direction.ts), so the file draws exactly as before as written and
// its zones turn with a view rotation from then on. The rename is one splice from the key to
// the value: the line, its indent, its position among the keys and a trailing comment stay.
// Never touched: the root `direction`, a flow's `direction` (arrowheads), a zone with no
// `direction`, a file of another kind. A zone that writes BOTH keys already follows `flow` (the
// `direction` is ignored and reported as `direction-with-flow`); it is left exactly as written
// and named in `kept`: the upgrade never deletes authored text. A `direction` set through a
// YAML anchor or alias is kept too (a text rename could strand an alias). As a last check the
// whole rewritten file is re-read: every zone must keep its effective direction under the
// authored root and the issues must be the same, else nothing is written (`drawing-changed`).

export interface FlowUpgradeChange {
  /** The zone id. */
  id: string;
  /** Its AST path (`zones[0].children[1]`). */
  path: string;
  direction: ZoneAxis;
  flow: ZoneFlowValue;
}

export interface FlowUpgradeKept {
  id: string;
  path: string;
  reason: "flow-written" | "anchored";
}

export interface FlowUpgradeResult {
  /** The upgraded text; the input, byte-identical, when nothing changed. */
  text: string;
  changed: boolean;
  changes: readonly FlowUpgradeChange[];
  /** Zones with a nested `direction` left as written, and why. */
  kept: readonly FlowUpgradeKept[];
  /** Set when nothing was written although a change was due (or the text is not a diagram). */
  reason?: UpgradeReason;
}

/** Each zone's effective direction under `root`, keyed by id (the shared rule). */
function zoneAxes(
  zones: readonly ArchDiagram["zones"][number][],
  root: ZoneAxis,
): Map<string, ZoneAxis> {
  const byId = new Map(
    zones.map((z) => [z.id, { parentId: z.parent, data: z }] as const),
  );
  return new Map(
    zones.map((z) => [z.id, effectiveZoneDirection(byId, z.id, root)]),
  );
}

const issueKeys = (text: string) =>
  checkText(text, ICON_NAMES)
    .issues.map((i) => `${i.code}@${i.path}`)
    .sort()
    .join("\n");

/**
 * DG-122 A: rewrite every nested zone `direction` into the relative `flow` that draws the same
 * under the file's authored root direction. Pure, idempotent (a second run changes nothing).
 * Not wired into any save path here (DG-122 B calls it on the next save).
 */
export function flowFromDirectionText(text: string): FlowUpgradeResult {
  const same = (
    reason?: UpgradeReason,
    kept: readonly FlowUpgradeKept[] = [],
  ): FlowUpgradeResult => ({
    text,
    changed: false,
    changes: [],
    kept,
    ...(reason !== undefined && { reason }),
  });
  const { raw, sourceMap, doc } = parseArchYaml(text);
  if (raw === undefined) return same("yaml-error");
  const { ast, issues } = normalizeArch(raw, sourceMap);
  if (!ast)
    return same(
      issues[0]?.code === "unsupported-version"
        ? "unsupported-version"
        : "not-a-diagram",
    );
  if (ast.kind !== undefined && ast.kind !== "architecture") return same();
  const zones = ast.zones ?? [];
  const root: ZoneAxis = ast.direction === "TB" ? "TB" : "LR";
  const before = zoneAxes(zones, root);
  const changes: FlowUpgradeChange[] = [];
  const kept: FlowUpgradeKept[] = [];
  for (const zone of zones) {
    const direction = zone.direction;
    if (direction !== "LR" && direction !== "TB") continue;
    if (zone.flow !== undefined) {
      kept.push({ id: zone.id, path: zone.path, reason: "flow-written" });
      continue;
    }
    if (keyIsAnchored(doc, zone.path, "direction")) {
      kept.push({ id: zone.id, path: zone.path, reason: "anchored" });
      continue;
    }
    const parent =
      zone.parent !== undefined ? (before.get(zone.parent) ?? root) : root;
    changes.push({
      id: zone.id,
      path: zone.path,
      direction,
      flow: flowForDirection(direction, parent),
    });
  }
  if (changes.length === 0) return same(undefined, kept);
  let out = text;
  for (const change of changes) {
    const next = renameEntryKey(
      out,
      change.path,
      "direction",
      "flow",
      change.flow,
    );
    if (next === null) return same("no-exact-edit", kept);
    out = next;
  }
  // The last check: same effective direction for every zone, same issues.
  const reread = parseArchYaml(out);
  const after =
    reread.raw === undefined
      ? null
      : normalizeArch(reread.raw, reread.sourceMap).ast;
  const afterAxes = after ? zoneAxes(after.zones ?? [], root) : null;
  const drifted =
    afterAxes === null ||
    afterAxes.size !== before.size ||
    [...before].some(([id, axis]) => afterAxes.get(id) !== axis) ||
    issueKeys(out) !== issueKeys(text);
  if (drifted) return same("drawing-changed", kept);
  return { text: out, changed: true, changes, kept };
}
