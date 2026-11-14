/**
 * DG-138: the source text a document's local override replaces (item D21). One pure function,
 * shared by the hosted server (which hashes it into `revision_override_bases`, see
 * `server/managed/document-overrides.mjs`) and the browser (which shows the text "then and now").
 *
 * - `:::diagram` and a whole-story `:::story` (no step) replace the caption, whose source is the
 *   diagram's `title` ("" when the diagram has none).
 * - `:::story{step=…}` replaces that step's `text` ("" when the step has none; null when no step
 *   of the story has that id).
 * - `:::element{node=…}` replaces that node's or zone's `description` ("" when it has none; null
 *   when no node or zone has that id). A qualified id (`tenant.qca`, an element inside a
 *   component) gives null: its source is the component's, which this pin does not name.
 *
 * Null means "no source text to record": the server stores no source hash and never flags it.
 * React free and store free.
 */
import { normalizeArch } from "./dialect/normalize";
import { parseArchYaml } from "./dialect/parse";
import type { ArchDiagram } from "./dialect/types";

export type OverrideDirective = "diagram" | "story" | "element";

export function overrideSourceText(
  diagram: ArchDiagram,
  directive: OverrideDirective,
  fragment?: string,
): string | null {
  if (directive === "diagram" || (directive === "story" && !fragment))
    return diagram.title ?? "";
  if (!fragment) return null;
  if (directive === "story") {
    const step = diagram.story?.steps.find((s) => s.id === fragment);
    return step ? (step.text ?? "") : null;
  }
  if (directive !== "element" || fragment.includes(".")) return null;
  const element =
    diagram.nodes.find((n) => n.id === fragment) ??
    diagram.zones.find((z) => z.id === fragment);
  return element ? (element.description ?? "") : null;
}

/**
 * The diagram a part's stored YAML describes, for `overrideSourceText`; null when the text does
 * not read as a diagram. The parse is tolerant so its work stays linear in the text: an alias
 * reads as null instead of being expanded (stored sources carry none). A text with YAML errors
 * reads as null rather than as the parser's recovery.
 */
export function readOverrideSource(yamlText: string): ArchDiagram | null {
  const { doc, raw, sourceMap } = parseArchYaml(yamlText, { tolerant: true });
  if (doc.errors.length > 0 || raw === undefined) return null;
  return normalizeArch(raw, sourceMap).ast ?? null;
}
