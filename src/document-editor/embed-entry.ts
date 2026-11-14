/**
 * Owner report 2026-10-18: a reference in the visual editor is drawn as the page draws it. The
 * entry for one directive comes from the page's own body model (`documentBodyModel`), run on the
 * directive's line with the saved revision's answer for the same reference, so the editor and
 * the preview read a directive's attributes, state and part the same way.
 */
import {
  documentBodyModel,
  type DocumentReferences,
  type EmbedEntry,
} from "../managed/document-embeds";
import { directiveLine } from "../managed/reference-picker/model";
import type { DirectiveAttributes } from "./engine/schema";

/**
 * The entry the page would draw for the directive `name` with `attributes`, or null when the
 * page has nothing to draw for it yet: an embed the saved revision does not resolve (just
 * inserted, not saved) or a directive that is not an embed.
 */
export function editorEmbedEntry(
  name: string,
  attributes: DirectiveAttributes,
  references: DocumentReferences | null,
): EmbedEntry | null {
  const reference = attributes.ref;
  if (!reference) return null;
  const match = references?.embeds.find(
    (embed) => embed.name === name && embed.reference === reference,
  );
  const line = directiveLine({ name, attributes });
  const [entry] = documentBodyModel(
    line,
    references
      ? { ...references, embeds: match ? [{ ...match, directive: 0 }] : [] }
      : null,
  ).embeds;
  if (!entry) return null;
  return entry.state === "catalog" || entry.target ? entry : null;
}
