/**
 * DG-166: the document designs. A document names one in its front matter (`design:`); without
 * it, its kind's export style chooses (`EXPORT_STYLE_DESIGNS`: `customer-brochure` prints as a
 * whitepaper, every other style plain), and a document without a kind is plain. The choice and
 * the diagnostic of an unknown name live with the kinds, in the shared registry
 * (`server/managed/document-kinds.mjs`), so the server and the editor check the same names;
 * this module holds each design's look. Its ids are exactly `DOCUMENT_DESIGN_IDS`.
 */
import type { DocumentDesignId } from "../../../../server/managed/document-kinds.mjs";
import { PLAIN_DESIGN } from "./plain";
import type { DocumentDesign } from "./types";
import { WHITEPAPER_DESIGN } from "./whitepaper";
import { designDiagramFrame } from "../../figures/diagram-frame";
import { BASIC_DESIGN } from "./basic";
import type { DocumentFrame } from "./types";
import { documentPrintVariables } from "../../../../server/managed/document-print-metrics.mjs";
import { basicRoleCss } from "./basic-roles";

export type { DocumentDesign } from "./types";

export const DOCUMENT_DESIGNS: Readonly<
  Record<DocumentDesignId, DocumentDesign>
> = Object.freeze({
  basic: BASIC_DESIGN,
  plain: PLAIN_DESIGN,
  whitepaper: WHITEPAPER_DESIGN,
});

/** The design named `id`; plain for anything that names none. */
export function documentDesign(id: unknown): DocumentDesign {
  return typeof id === "string" && Object.hasOwn(DOCUMENT_DESIGNS, id)
    ? DOCUMENT_DESIGNS[id as DocumentDesignId]
    : PLAIN_DESIGN;
}

export { PLAIN_DESIGN, WHITEPAPER_DESIGN };

/** The published identity selects a manifest; only its family selects code. */
export function resolvedDocumentDesign(
  name: string,
  manifest: Record<string, unknown> | null,
): DocumentDesign {
  const family = documentDesign(manifest?.family ?? name);
  // DG-571: the Basic family's print roles, only those the design sets ("" for none).
  const roles = family.id === "basic" ? basicRoleCss(manifest) : "";
  return {
    ...family,
    name,
    ...(roles ? { css: `${family.css}\n${roles}` } : {}),
    nativeContents: ["typography", "layout"].some((group) =>
      Object.keys((manifest?.[group] ?? {}) as Record<string, unknown>).some(
        (key) => key.startsWith("contents-"),
      ),
    ),
    nativeLists: Object.keys(
      (manifest?.typography ?? {}) as Record<string, unknown>,
    ).some((key) => /^list-(?:(?:small|large)-)?(?:size|leading)$/.test(key)),
    diagramFrame: designDiagramFrame(manifest) ?? undefined,
    variables: {
      ...family.variables,
      ...documentPrintVariables(manifest),
    },
    ...(typeof manifest?.contents === "boolean"
      ? { contents: manifest.contents }
      : {}),
    ...(manifest?.frame
      ? {
          frame: {
            ...family.frame,
            ...(manifest.frame as DocumentFrame),
            margin: {
              ...family.frame?.margin,
              ...(manifest.frame as DocumentFrame).margin,
            },
          },
        }
      : {}),
  };
}
