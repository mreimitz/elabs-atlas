/** Atomic waiting-screen source splices, for a design YAML or story front matter. */
import { parseDocument, isMap, isScalar, isAlias } from "yaml";
import { readAt, setScalar, removeEntry } from "./design-splice.mjs";
import { validateWaitingScreen } from "../../server/managed/story-waiting.mjs";
const fail = (reason, detail) => ({ ok: false, reason, detail });
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function envelope(text) {
  const open = /^\uFEFF?---\r?\n/.exec(text);
  if (!open) return { source: text, start: 0 };
  const rest = text.slice(open[0].length);
  const close = /^---[ \t]*\r?$/m.exec(rest);
  return close
    ? { source: rest.slice(0, close.index), start: open[0].length }
    : null;
}
function write(text, op, remove) {
  if (!Object.hasOwn(op, "read"))
    return fail("invalid", "A source snapshot is required.");
  const outer = envelope(text);
  if (!outer) return fail("invalid", "The front matter is not closed.");
  const { source, start } = outer;
  const current = readAt(source, ["waitingScreen"]);
  if (!current.ok) return current;
  if (!same(current.value, op.read))
    return fail("changed", "The waiting screen changed in Source.");
  let result;
  if (remove)
    result = removeEntry(source, {
      path: ["waitingScreen"],
      read: current.value,
    });
  else {
    const problem = validateWaitingScreen({ source: op.source });
    if (problem) return fail("invalid", problem);
    if (current.value?.source === op.source)
      return { ok: true, text, span: { from: 0, to: 0 } };
    const doc = parseDocument(source, { uniqueKeys: true });
    const parent = doc.get("waitingScreen", true);
    const node = isMap(parent) ? parent.get("source", true) : undefined;
    if (isAlias(parent) || parent?.anchor || isAlias(node) || node?.anchor)
      return fail(
        "source-only",
        "Anchored or aliased waiting screens must be edited in Source.",
      );
    if (isScalar(node) && node.range && /BLOCK/.test(node.type ?? "")) {
      const [from, to] = node.range;
      const old = source.slice(from, to);
      // The scalar range includes the block header comment; retain its exact bytes.
      const header = old.split(/\r?\n/, 1)[0];
      const comment = /[ \t]+#[^\r\n]*$/.exec(header)?.[0] ?? "";
      const insert =
        JSON.stringify(op.source) +
        comment +
        (old.endsWith("\n") ? (old.endsWith("\r\n") ? "\r\n" : "\n") : "");
      const next = source.slice(0, from) + insert + source.slice(to);
      const parsed = parseDocument(next, { uniqueKeys: true });
      const expected = doc.toJS();
      expected.waitingScreen.source = op.source;
      if (parsed.errors.length || !same(parsed.toJS(), expected))
        return fail("source-only", "The source cannot be changed safely here.");
      result = {
        ok: true,
        text: next,
        span: { from, to: from + insert.length },
      };
    } else
      result = setScalar(source, {
        path: ["waitingScreen", "source"],
        value: op.source,
        read: current.value?.source,
      });
  }
  return result.ok
    ? {
        ...result,
        text:
          text.slice(0, start) +
          result.text +
          text.slice(start + source.length),
        span: { from: start + result.span.from, to: start + result.span.to },
      }
    : result;
}
export function setWaitingScreen(text, op) {
  return write(text, op, false);
}
export function removeWaitingScreen(text, op) {
  return write(text, op, true);
}
