/** Native standalone illustration document, using the existing YAML writer. */
import { illustrationFile } from "../kit/file.mjs";
const descriptions = Object.freeze({
  processor:
    "Processor assembly with a carrier, seated heat sink, fins and contacts. A physical metaphor for computation.",
  cartridge:
    "Column cartridge with mounted blocks and edge contacts. A physical metaphor for grouped data.",
  "socket-bank":
    "Socket bank with modeled walls and contact beds. A physical metaphor for connections.",
  dashboard:
    "Dashboard surface with bar and trend marks. Sample values are illustrative, not live telemetry.",
  storage: "Four storage discs. A physical metaphor for persisted data.",
  carrier: "Carrier supporting the mounted components.",
});
export function illustrationDocument(result) {
  if (!result?.ok || !result.svg || !result.sidecar || !result.normalizedInput)
    throw new Error("A successful illustration build is required.");
  const parts = Object.create(null);
  const visit = (nodes) => {
    for (const node of nodes) {
      // Groups stay addressable in SVG/sidecar but only explanatory leaves get focus cards.
      if (node.children) {
        visit(node.children);
        continue;
      }
      parts[node.id] = {
        title: node.title ?? node.id.replace(/[-_]/g, " "),
        documentation: node.documentation ?? descriptions[node.recipe],
      };
    }
  };
  visit(result.normalizedInput.parts);
  return illustrationFile(
    { svg: result.svg, meta: result.sidecar },
    {
      title: result.normalizedInput.title,
      description: "A versioned native technical illustration.",
      documentation: `Source: ${result.normalizedInput.source}\n\nBuild provenance: ${result.sidecar.authoring.sourceHash}. The geometry is a technical metaphor; it does not assert physical product architecture.`,
      parts,
    },
  );
}
