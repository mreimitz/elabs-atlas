/**
 * DG-138: local overrides of a Markdown document (item D21) and their bases.
 *
 * The container form of an embed (`:::diagram`, `:::story`, `:::element` with a `ws/` reference)
 * replaces one source text of the part it names; `src/spec/override-source.ts`
 * (`overrideSourceText`) says which. A document revision records one row per override container
 * whose reference it pins, in `revision_override_bases` (migration 026, immutable, written only in
 * the revision's creation transaction):
 *
 * - key: `directive`, `reference` (`ws/<uuid>`), `fragment` (the step or node id, else "") and
 *   `occurrence` (the container's 0-based index among the revision's containers with the same
 *   directive, reference and fragment, in document order). Only the first
 *   `DOCUMENT_BUDGETS.embeds` embed directives count; later ones are over budget everywhere.
 * - `bodyHash`: `sha256:<hex>` of the body's exact UTF-8 bytes (the container's `bodyRange`).
 * - `sourceHash`: `sha256:<hex>` of the overridden source text the body was written against, and
 *   `basisRevisionId`, the part revision that text came from; both null when none was recorded
 *   (a qualified element, a step or element the part lacks, an unreadable part, or a kept pin
 *   without an earlier row).
 *
 * Save rule (`deriveOverrideBases`): a container whose key and body hash equal a parent row keeps
 * that row unchanged (on a restore the restored revision's rows count as parent rows for this
 * match, so a restored body keeps the basis it was written against); otherwise its basis is the
 * part revision this save pins (with that revision's source hash); when the save keeps the
 * parent's pin because the saver cannot read the part, the parent's row for the key (the head's,
 * else the restored revision's) is carried with the new body hash, else the hashes are null.
 * A container whose reference gets no pin gets no row.
 *
 * `overrideSourceHash(content, yamlText, { directive, fragment })` is the one source hash both the
 * save and the reader compare, and the one DG-143's inbox trigger calls on a new part revision:
 * the part is held to the write bounds (`yamlWriteProblem`, DG-440: a part revision stored before
 * DG-64 may be past them) and read under `safeYaml`'s bounds (the server's bound for every diagram
 * read), then
 * parsed by the content engine (`readOverrideSource`, the engine's `parseArchYaml` plus
 * normalization) and hashed as `sha256:` of the UTF-8 `overrideSourceText`. It resolves to null
 * when that text is null or the YAML is unreadable or over the bounds. `content` is the content
 * engine module itself or a content compatibility service (`createContentCompatibility()`, which
 * loads it through `overrideEngine()`); one without either resolves to null, as do test fakes.
 * `overrideSourceHashes(content)` memoizes the parse per part revision for one request or save.
 *
 * Pure apart from the content engine passed in: no store, no filesystem, no request state.
 */
import { createHash } from "node:crypto";
import {
  DOCUMENT_BUDGETS,
  EMBED_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { StoreError } from "./store-errors.mjs";

export const OVERRIDE_DIRECTIVES = Object.freeze([
  "diagram",
  "story",
  "element",
]);
const OVERRIDES = new Set(OVERRIDE_DIRECTIVES);
const EMBEDS = new Set(EMBED_DIRECTIVES);

/** `sha256:` and the lower-case hex SHA-256 of `text`'s UTF-8 bytes. */
export const overrideHash = (text) =>
  `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;

/** The row key of a container or row: directive, reference, fragment and occurrence. */
export const overrideKey = ({ directive, reference, fragment, occurrence }) =>
  JSON.stringify([directive, reference, fragment, occurrence]);

/**
 * The override containers of a document's text in document order: `{ directive, reference,
 * fragment, occurrence, body, bodyHash, index }`, `index` being the directive's index in
 * `parseDocumentBody`'s directives. Leaf directives, catalog and include, and containers without
 * a `ws/` reference are not overrides; neither is any embed past the embed budget.
 */
export function overrideContainers(
  text,
  parsed = parseDocumentBody(text, documentBodyStart(text)),
) {
  const containers = [],
    seen = new Map();
  let embeds = 0;
  parsed.directives.forEach((d, index) => {
    if (!EMBEDS.has(d.name) || ++embeds > DOCUMENT_BUDGETS.embeds) return;
    if (!d.container || !OVERRIDES.has(d.name) || d.ref?.form !== "ws") return;
    if (!Array.isArray(d.bodyRange)) return;
    const reference = `ws/${d.ref.documentId}`,
      fragment = d.fragment?.step ?? d.fragment?.node ?? "",
      group = JSON.stringify([d.name, reference, fragment]),
      occurrence = seen.get(group) ?? 0;
    seen.set(group, occurrence + 1);
    const body = text.slice(d.bodyRange[0], d.bodyRange[1]);
    containers.push({
      directive: d.name,
      reference,
      fragment,
      occurrence,
      body,
      bodyHash: overrideHash(body),
      index,
    });
  });
  return containers;
}

/**
 * The content engine `content` offers for override sources (the module itself, or a content
 * compatibility service's `overrideEngine()`), else null: then no source hash is ever computed,
 * and a reader must not count a missing hash as a changed source.
 */
export async function overrideEngineOf(content) {
  if (!content) return null;
  if (typeof content.readOverrideSource === "function") return content;
  if (typeof content.overrideEngine === "function")
    return content.overrideEngine();
  return null;
}
const engineOf = overrideEngineOf;

/**
 * DG-440: whether a part's stored YAML is past the write bounds (stored before DG-64). Such a
 * part is never parsed: its source hash is null, and a reader cannot compare it.
 */
export function overridePartPastBounds(yamlText) {
  return typeof yamlText === "string" && yamlWriteProblem(yamlText) !== null;
}

/**
 * The engine's reading of a part's YAML, or null when unreadable or over the write or read
 * bounds. DG-440: the write bounds hold first, so neither `safeYaml` nor the engine parses a
 * stored text past one (its pairwise key check, a token past the bound); the part then counts
 * as unreadable, its stored bytes unchanged.
 */
function readPart(engine, yamlText) {
  if (typeof yamlText !== "string") return null;
  if (overridePartPastBounds(yamlText)) return null;
  try {
    if (!safeYaml(yamlText).ok) return null;
  } catch (e) {
    if (e instanceof StoreError) return null;
    throw e;
  }
  try {
    return engine.readOverrideSource(yamlText) ?? null;
  } catch {
    return null;
  }
}

function hashOf(engine, diagram, { directive, fragment }) {
  if (!diagram || !OVERRIDES.has(directive)) return null;
  const text = engine.overrideSourceText(
    diagram,
    directive,
    fragment || undefined,
  );
  return typeof text === "string" ? overrideHash(text) : null;
}

/** See the module header. */
export async function overrideSourceHash(
  content,
  yamlText,
  { directive, fragment = "" },
) {
  const engine = await engineOf(content);
  if (!engine) return null;
  return hashOf(engine, readPart(engine, yamlText), { directive, fragment });
}

/**
 * `(revisionId, yamlText, { directive, fragment }) => Promise<hash | null>`, reading each part
 * revision once: the memo of one request or one save.
 */
export function overrideSourceHashes(content) {
  let engine;
  const parts = new Map();
  return async (revisionId, yamlText, key) => {
    engine ??= engineOf(content);
    const loaded = await engine;
    if (!loaded) return null;
    if (!parts.has(revisionId))
      parts.set(revisionId, readPart(loaded, yamlText));
    return hashOf(loaded, parts.get(revisionId), key);
  };
}

/**
 * The rows a save writes (see the module header). `containers` are `overrideContainers` of the
 * saved text; `pins` maps a directive index to how this save pins its reference: `{ revisionId,
 * yamlText }` for a part it reads, `{ kept: true }` for the parent's pin kept unchanged; a
 * directive absent from it gets no row. `parentRows` are the rows a kept pin carries by key (the
 * head's, else the restored revision's); `matchRows` (a restore: every row of the restored
 * revision) count with them only for the key and body hash match, `parentRows` first; `hashes`
 * is an `overrideSourceHashes` memo.
 */
export async function deriveOverrideBases({
  containers,
  pins,
  parentRows,
  matchRows = [],
  hashes,
}) {
  const parents = new Map(parentRows.map((row) => [overrideKey(row), row]));
  const exact = new Map();
  for (const row of [...parentRows, ...matchRows]) {
    const key = JSON.stringify([overrideKey(row), row.bodyHash]);
    if (!exact.has(key)) exact.set(key, row);
  }
  const rows = [];
  for (const c of containers) {
    const pin = pins.get(c.index);
    if (!pin) continue;
    const key = {
      directive: c.directive,
      reference: c.reference,
      fragment: c.fragment,
      occurrence: c.occurrence,
    };
    const same = exact.get(JSON.stringify([overrideKey(key), c.bodyHash]));
    if (same) {
      rows.push({ ...key, ...pick(same), bodyHash: c.bodyHash });
      continue;
    }
    const parent = parents.get(overrideKey(key));
    if (pin.kept) {
      rows.push({
        ...key,
        bodyHash: c.bodyHash,
        ...(parent
          ? pick(parent)
          : { sourceHash: null, basisRevisionId: null }),
      });
      continue;
    }
    const sourceHash = await hashes(pin.revisionId, pin.yamlText, key);
    rows.push({
      ...key,
      bodyHash: c.bodyHash,
      sourceHash,
      basisRevisionId: sourceHash ? pin.revisionId : null,
    });
  }
  return rows;
}

const pick = (row) => ({
  sourceHash: row.sourceHash ?? null,
  basisRevisionId: row.basisRevisionId ?? null,
});
