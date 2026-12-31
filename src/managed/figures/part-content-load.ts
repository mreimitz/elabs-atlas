/**
 * DG-138 step 7: reads a part's content for the document's cards (`part-content.ts` loads this
 * module lazily). The snapshot comes through the figures' loader (`loadFigureSource`); the
 * diagram, the documentation and the compiled elements are each worked out on first use, so an
 * override's basis is never compiled. DG-142: `text` is the snapshot's root text as stored (an
 * included document's Markdown), read through the same authorized snapshot read.
 */
import type { Node } from "../../compat/flow";
import { documentationFromText } from "../../documentation/document-text";
import type { ArchDiagram } from "../../spec/dialect/types";
import { readOverrideSource } from "../../spec/override-source";
import { compileText } from "../../state/compile-text";
import { customerSource } from "../../viewer/customer-omission";
import type { FigurePart, FigureSource } from "./figure-renderer";
import { loadFigureSource } from "./offscreen-figure";
import type { PartContent } from "./part-content";

/** The content of a loaded part (exported for tests). */
export function partContentOf(source: FigureSource): PartContent {
  let diagram: ArchDiagram | null | undefined;
  let documentation: string | null | undefined;
  let nodes: readonly Node[] | undefined;
  let customerNodes: readonly Node[] | undefined;
  return {
    get text() {
      return typeof source.yaml === "string" ? source.yaml : null;
    },
    get convertedCharts() {
      return source.convertedCharts;
    },
    get diagram() {
      if (diagram === undefined) diagram = readOverrideSource(source.yaml);
      return diagram;
    },
    get documentation() {
      if (documentation === undefined) {
        try {
          documentation = documentationFromText(source.yaml);
        } catch {
          documentation = null;
        }
      }
      return documentation;
    },
    element(id) {
      nodes ??=
        compileText(source.yaml, {
          files: source.files,
          catalog: source.catalog,
        }).graph?.nodes ?? [];
      return nodes.find((node) => node.id === id);
    },
    customerElement(id) {
      if (customerNodes === undefined) {
        // A part the customer's version cannot be made of (it has errors) shows a customer
        // no element: nothing internal can leak, and the rest of the document still draws.
        try {
          const shown = customerSource(source);
          customerNodes =
            compileText(shown.yaml, {
              files: shown.files,
              catalog: shown.catalog,
            }).graph?.nodes ?? [];
        } catch {
          customerNodes = [];
        }
      }
      return customerNodes.find((node) => node.id === id);
    },
  };
}

export async function readPartContent(
  part: FigurePart,
  signal: AbortSignal,
): Promise<PartContent> {
  return partContentOf(await loadFigureSource(part, signal));
}
