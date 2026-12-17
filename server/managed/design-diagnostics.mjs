import { parsePackage } from "./design-packages.mjs";
import { parseDocumentDesign } from "./document-design.mjs";
import { parseTemplate } from "./story-template.mjs";
import { parseTheme } from "./theme.mjs";

/**
 * The text's own diagnostics, as the save's content check finds them (content-compatibility.mjs:
 * the theme or story template schema and its cross-references, stage `template`). A shared
 * document's refused save carries only its dependency diagnostics (the artwork check among
 * them), so a refusal adds these, as document_write's does. DG-551: the bundle import names a
 * design's errors from it too.
 */
export function ownDiagnostics(kind, text) {
  const { diagnostics } =
    kind === "theme"
      ? parseTheme(text)
      : kind === "document-design"
        ? parseDocumentDesign(text)
        : kind === "design-package"
          ? parsePackage(text)
          : parseTemplate(text);
  return diagnostics.map((d) => ({
    stage: "template",
    code: d.code,
    severity: "error",
    path: d.path ?? "",
    message: d.message,
  }));
}
