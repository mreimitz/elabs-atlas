import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { validateHierarchy } from "../catalog-hierarchy.mjs";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";

/**
 * The Illustration Primitives catalog folder (DG-171, schema 33): the one-time,
 * owner-authorized startup correction that gives an already seeded tenant the
 * folder a fresh seed gets from the release. It adds the release's vendor file
 * when the tenant has none and the folder's root and label to the tenant's
 * hierarchy when they are missing. Every other byte of the tenant's hierarchy
 * stays as it is: the root and the label are inserted as text, never by
 * re-serializing the YAML, and a hierarchy whose shape does not allow that
 * (flow style, no Vendors group root, unreadable) is left unchanged.
 *
 * DG-443: the tenant's hierarchy and the inserted result are held to a catalog
 * source's YAML write bounds (`YAML_CATALOG_WRITE_LIMITS`) before they are
 * parsed; one past them is left unchanged as an unreadable one is. The release's
 * hierarchy (`illustrationPrimitives`) is shipped.
 */
export const PRIMITIVES = "illustration-primitives";

/**
 * The release's folder, `{ vendor, label }` (the vendor file's text and the
 * root's label), or null when the release has no such vendor file or no such
 * root.
 */
export function illustrationPrimitives(release) {
  const vendor = release?.vendors?.[PRIMITIVES];
  if (typeof vendor !== "string" || typeof release.hierarchy !== "string")
    return null;
  const doc = parseDocument(release.hierarchy);
  if (doc.errors.length) return null;
  const roots = doc.toJS()?.roots;
  const root = Array.isArray(roots)
    ? roots.find((r) => r?.id === PRIMITIVES)
    : null;
  if (typeof root?.label !== "string" || !root.label.trim()) return null;
  return { vendor, label: root.label };
}

/** A label as a YAML scalar: plain when that is unambiguous, else double-quoted. */
const scalar = (label) =>
  /^[A-Za-z][A-Za-z0-9 ]*[A-Za-z0-9]$/.test(label)
    ? label
    : JSON.stringify(label);

const withinBounds = (text) =>
  yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS) === null;

/** Index of the first character of the line holding `at`. */
const lineStart = (text, at) => text.lastIndexOf("\n", at - 1) + 1;

/**
 * The tenant's hierarchy text with the folder's root (before the Vendors group
 * root) and its label added where missing, or `source` itself when nothing is
 * missing or the text cannot be changed by insertion alone.
 */
export function mergeIllustrationPrimitivesHierarchy(source, folder) {
  if (typeof source !== "string") return source;
  if (!withinBounds(source)) return source;
  const doc = parseDocument(source);
  if (doc.errors.length || !isMap(doc.contents) || doc.contents.flow)
    return source;
  let before;
  try {
    before = doc.toJS();
    validateHierarchy(before);
  } catch {
    return source;
  }
  const label = scalar(folder.label);
  const inserts = [];
  const expected = structuredClone(before);

  const roots = doc.get("roots", true);
  if (isSeq(roots) && !roots.flow) {
    const listed = roots.items.some(
      (item) => isMap(item) && item.get("id") === PRIMITIVES,
    );
    const at = roots.items.findIndex(
      (item) => isMap(item) && item.get("group") === true,
    );
    const group = roots.items[at];
    if (!listed && group?.range) {
      const start = lineStart(source, group.range[0]);
      const dash = /^( *)-( +)$/.exec(source.slice(start, group.range[0]));
      if (dash) {
        const [, indent, gap] = dash;
        inserts.push({
          at: start,
          text: group.flow
            ? `${indent}-${gap}{ id: ${PRIMITIVES}, label: ${label} }\n`
            : `${indent}-${gap}id: ${PRIMITIVES}\n${indent} ${gap}label: ${label}\n`,
        });
        expected.roots.splice(at, 0, { id: PRIMITIVES, label: folder.label });
      }
    }
  }

  const labels = doc.get("labels", true);
  if (isMap(labels) && !labels.flow && !labels.has(PRIMITIVES)) {
    const pairs = labels.items.filter((p) => isScalar(p.key) && p.key.range);
    // After the last key that sorts before it (so a hand-ordered map keeps its order around
    // it), or before the first key when none does.
    const previous = pairs.findLast((p) => String(p.key.value) < PRIMITIVES);
    const anchor = previous ?? pairs[0];
    if (anchor) {
      const start = lineStart(source, anchor.key.range[0]);
      const indent = source.slice(start, anchor.key.range[0]);
      let at = start;
      if (previous) {
        const end = source.indexOf(
          "\n",
          anchor.value?.range?.[1] ?? anchor.key.range[1],
        );
        at = end < 0 ? source.length : end + 1;
      }
      if (/^ +$/.test(indent)) {
        const line = `${indent}${PRIMITIVES}: ${label}\n`;
        inserts.push({
          at,
          text:
            at === source.length && !source.endsWith("\n") ? `\n${line}` : line,
        });
        expected.labels[PRIMITIVES] = folder.label;
      }
    }
  }

  if (!inserts.length) return source;
  let body = source;
  for (const { at, text } of inserts.sort((a, b) => b.at - a.at))
    body = body.slice(0, at) + text + body.slice(at);
  // Insertion only: the result must read as the tenant's hierarchy plus the
  // root and the label, and nothing else; otherwise keep the tenant's text.
  if (!withinBounds(body)) return source;
  const merged = parseDocument(body);
  if (merged.errors.length) return source;
  try {
    const value = merged.toJS();
    validateHierarchy(value);
    return isDeepStrictEqual(value, expected) ? body : source;
  } catch {
    return source;
  }
}
