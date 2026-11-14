/**
 * DG-131: writes the review's picks into an imported file's text. A replacement changes only
 * the characters of that reference value, keeping its quotes; a removal takes the key out of
 * its map with the inspector's write-back, so the element keeps every other key it wrote. Every
 * other line stays byte-identical and comments are kept. Pure.
 */
import { normalizeArch, parseArchYaml } from "../spec/dialect";
import {
  applyEdits,
  setEntryKeys,
  setFlowKeys,
  valueAt,
  yamlScalar,
} from "../spec/dialect/write-back";
import { IMPORT_FAILURE_LABELS, type ReferenceUse } from "./import-scan";

/** One reference to write: `to` is the new reference, or null to remove the key. */
export interface ReferenceEdit extends ReferenceUse {
  to: string | null;
}

const quoteAt = (text: string, at: number): '"' | "'" | "" => {
  const char = text[at];
  return char === '"' || char === "'" ? char : "";
};

/**
 * The raw map path holding each reference: the parser's path whose key sits where the
 * normalized path's key sits (a shorthand flow's `flows[0].protocolRef` is written under
 * `flows[0].<a -> b>`).
 */
function holders(text: string, edits: readonly ReferenceEdit[]) {
  const parsed = parseArchYaml(text);
  const raw = [...parsed.sourceMap.keys];
  normalizeArch(parsed.raw, parsed.sourceMap);
  const out = new Map<string, string>();
  for (const edit of edits) {
    const name = edit.key === "component.catalog" ? "catalog" : edit.key;
    const key = parsed.sourceMap.keys.get(edit.path);
    const found = key
      ? raw.find(
          ([path, range]) =>
            range[0] === key[0] &&
            range[1] === key[1] &&
            path.endsWith(`.${name}`),
        )
      : undefined;
    if (found) out.set(edit.path, found[0].slice(0, -name.length - 1));
  }
  return out;
}

function removeKey(
  text: string,
  edit: ReferenceEdit,
  holder: string | undefined,
): string | null {
  if (holder === undefined) return null;
  if (edit.key === "component.catalog") {
    const block = valueAt(parseArchYaml(text).raw, "component");
    const only =
      !!block && typeof block === "object" && Object.keys(block).length === 1;
    // `component:` left with no keys reads as null, which the checker refuses.
    return only
      ? setEntryKeys(text, "", { component: undefined })
      : setEntryKeys(text, "component", { catalog: undefined });
  }
  // An arrow shorthand (`- a -> b: { protocolRef: … }`) in flows, messages, arrows, next or
  // relations goes back to `- a -> b` when its last key goes.
  const entry = edit.path.slice(0, -edit.key.length - 1);
  if (holder !== entry)
    return setFlowKeys(
      text,
      { path: entry, form: "shorthand" },
      { [edit.key]: undefined },
    );
  return setEntryKeys(text, holder, { [edit.key]: undefined });
}

export function rewriteReferences(
  text: string,
  edits: readonly ReferenceEdit[],
): { text: string } | { error: string } {
  const replaced = applyEdits(
    text,
    edits.flatMap((edit) =>
      edit.to === null
        ? []
        : [
            {
              from: edit.offset[0],
              to: edit.offset[1],
              insert: yamlScalar(edit.to, true, quoteAt(text, edit.offset[0])),
            },
          ],
    ),
  );
  const removals = edits.filter((edit) => edit.to === null);
  // A replacement never moves a key, so the original text names every holder.
  const at = holders(text, removals);
  let out = replaced;
  for (const edit of removals) {
    out = out === null ? null : removeKey(out, edit, at.get(edit.path));
    if (out === null)
      return { error: IMPORT_FAILURE_LABELS.notRemoved(edit.value, edit.line) };
  }
  return out === null
    ? {
        error: IMPORT_FAILURE_LABELS.notRemoved(
          edits[0]!.value,
          edits[0]!.line,
        ),
      }
    : { text: out };
}
