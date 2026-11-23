import {
  Lexer,
  parseDocument,
  isMap,
  isSeq,
  isAlias,
  isCollection,
  isPair,
} from "yaml";
import { exactSource, normalizeDiagramReference } from "./source-selection.mjs";
import { StoreError } from "./store-errors.mjs";
import { yamlWriteProblem } from "./safe-yaml.mjs";
/**
 * Append one reference node using source ranges; preserve all unrelated bytes. DG-443: the
 * stored diagram text is held to the YAML write bounds (safe-yaml.mjs `yamlWriteProblem`) before
 * it is parsed; a text stored before DG-64 past one is refused as unreadable text is,
 * `invalid-input`.
 */
export function editComponentLink(yaml, reference) {
  exactSource(yaml);
  reference = normalizeDiagramReference(reference);
  let lexicalWork = 0;
  for (const token of new Lexer().lex(yaml)) {
    void token;
    if (++lexicalWork > 50000) throw new StoreError("invalid-input");
  }
  if (yamlWriteProblem(yaml) !== null) throw new StoreError("invalid-input");
  const doc = parseDocument(yaml, { keepSourceTokens: true, uniqueKeys: true }),
    nodes = doc.get("nodes", true);
  let count = 0;
  const ids = new Set();
  function walk(n, depth = 0) {
    if (++count > 25000 || depth > 48 || isAlias(n))
      throw new StoreError("invalid-input");
    if (isPair(n)) {
      walk(n.key, depth + 1);
      walk(n.value, depth + 1);
    } else if (isCollection(n))
      for (const item of n.items) walk(item, depth + 1);
  }
  walk(doc.contents);
  if (doc.errors.length || !isMap(doc.contents) || !isSeq(nodes))
    throw new StoreError("invalid-input");
  for (const n of nodes.items)
    if (isMap(n) && typeof n.get("id") === "string") ids.add(n.get("id"));
  let id = "component",
    i = 1;
  while (ids.has(id)) id = `component_${i++}`;
  const newline = yaml.includes("\r\n") ? "\r\n" : "\n";
  if (nodes.flow) {
    const close = nodes.range?.[1] - 1;
    if (!Number.isInteger(close) || yaml[close] !== "]")
      throw new StoreError("invalid-input");
    const item = `{ id: ${id}, ref: ${JSON.stringify(reference)} }`;
    const out =
      yaml.slice(0, close) +
      `${nodes.items.length ? ", " : ""}${item}` +
      yaml.slice(close);
    exactSource(out);
    return out;
  }
  const last = nodes.items.at(-1),
    end = last?.range?.[2];
  if (!last || !Number.isInteger(end)) throw new StoreError("invalid-input");
  const lineStart = yaml.lastIndexOf("\n", last.range[0] - 1) + 1,
    indent = /^ */.exec(yaml.slice(lineStart))[0];
  const insertion = `${end > 0 && yaml[end - 1] !== "\n" ? newline : ""}${indent}- id: ${id}${newline}${indent}  ref: ${JSON.stringify(reference)}${newline}`;
  const out = yaml.slice(0, end) + insertion + yaml.slice(end);
  exactSource(out);
  return out;
}
