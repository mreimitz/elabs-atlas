/**
 * DG-596 (M5): `:value[1000]{name="Net"}` and `:calc[{Net} * (1 + {VAT})]{format=currency:CHF}`
 * in the safe Markdown renderer. One transform reads every value and calculation of the text
 * through `src/spec/document-formulas.mjs` (the one answer the server and the editor give too)
 * and swaps each directive for an `atlasFormula` node that draws its result, so the preview, the
 * reading page, the paged view, the PDF and a story's document excerpt show the same words. A
 * calculation that cannot show a result draws the error words. Evaluated when drawn: the text of
 * a published revision never changes, so a publication keeps the numbers it was published with.
 */
import { cn } from "@elabs-ai/components-ui";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";
import {
  analyzeDirectives,
  labelOfNodes,
  type DirectiveResult,
  type RawDirective,
} from "../spec/document-formulas.mjs";

interface FormulaNode extends MarkdownNode {
  name?: string;
  attributes?: Record<string, string | null>;
  result?: DirectiveResult;
}

const isFormula = (node: FormulaNode) =>
  node.type === "textDirective" &&
  (node.name === "value" || node.name === "calc");

function collect(node: FormulaNode, out: FormulaNode[]) {
  if (isFormula(node)) out.push(node);
  else for (const child of node.children ?? []) collect(child, out);
}

/** A copy of the tree with each directive of `byNode` replaced by its result node. */
function replace(
  node: FormulaNode,
  byNode: Map<FormulaNode, DirectiveResult>,
): FormulaNode {
  const result = byNode.get(node);
  if (result) return { type: "atlasFormula", result };
  if (!node.children) return node;
  let changed = false;
  const children = node.children.map((child) => {
    const next = replace(child, byNode);
    if (next !== child) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

export function formulaTransform(
  tree: MarkdownNode,
  today?: number,
): MarkdownNode {
  const found: FormulaNode[] = [];
  collect(tree, found);
  if (found.length === 0) return tree;
  const raw: RawDirective[] = found.map((node) => {
    const attrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(node.attributes ?? {}))
      if (typeof value === "string") attrs[key] = value;
    return {
      kind: node.name === "value" ? "value" : "calc",
      label: labelOfNodes(node.children ?? []),
      attrs,
      from: node.position?.start?.offset ?? 0,
      to:
        (node.position as { end?: { offset?: number } } | undefined)?.end
          ?.offset ?? 0,
    };
  });
  const { results } = analyzeDirectives(
    raw,
    today === undefined ? {} : { today },
  );
  const byNode = new Map<FormulaNode, DirectiveResult>();
  found.forEach((node, index) => byNode.set(node, results[index]!));
  return replace(tree, byNode);
}

/** One drawn value or result; the error words in the destructive colour. */
export function FormulaResult({ result }: { result: DirectiveResult }) {
  const failed = result.error !== null;
  return (
    <span
      data-slot="document-formula"
      data-kind={result.kind}
      data-state={failed ? "error" : "ready"}
      className={cn(
        "tabular-nums",
        failed
          ? "text-destructive"
          : result.kind === "calc"
            ? "rounded-sm bg-muted px-1 font-medium"
            : "text-primary underline decoration-dotted underline-offset-4",
      )}
    >
      {result.text}
    </span>
  );
}

const nodes: MarkdownExtension["nodes"] = {
  atlasFormula: (node, _children, key) => (
    <FormulaResult
      key={key}
      result={(node as FormulaNode).result as DirectiveResult}
    />
  ),
};

const byToday = new Map<number, MarkdownExtension>();

/**
 * The extension for a day: `today` is the day a publication was published (`TODAY()` in it);
 * none is the real day. One stable object per day, so the text is parsed once.
 */
export function formulaExtensionFor(today?: number): MarkdownExtension {
  if (today === undefined) return formulaExtension;
  let found = byToday.get(today);
  if (!found) {
    found = { transform: (tree) => formulaTransform(tree, today), nodes };
    byToday.set(today, found);
  }
  return found;
}

export const formulaExtension: MarkdownExtension = {
  transform: (tree) => formulaTransform(tree),
  nodes,
};
