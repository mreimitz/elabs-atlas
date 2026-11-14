import { parseDocument, type Document } from "yaml";
import { diagramKind, KIND_DIALECT_VALUES } from "../spec/dialect/types";

/**
 * The kind of the file being edited: `kind:` is read only under `diagram: "2"` (every other file is
 * architecture). Catalog `ref:` completions use it to hide entries the kind cannot place (DG-93).
 */
export function editorKind(text: string) {
  return documentKind(parseDocument(text));
}

/** `editorKind` of a document already parsed (DG-96: so a caller parses its buffer once). */
export function documentKind(doc: Document) {
  const version = doc.get("diagram");
  const kind = doc.get("kind");
  return diagramKind(
    (KIND_DIALECT_VALUES as readonly unknown[]).includes(version) &&
      typeof kind === "string"
      ? { kind }
      : undefined,
  );
}
