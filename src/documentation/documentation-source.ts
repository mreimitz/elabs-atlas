/** Read-only, deliberate documentation lookup. The offline viewer replaces this leaf. */
import { isMap, parseDocument } from "yaml";
import { readFile } from "../workspace/client";
import type { DocumentationTarget } from "./documentation-reader";

export async function readDocumentation(
  target: DocumentationTarget,
): Promise<string> {
  if (target.kind === "workspace") {
    const { text } = await readFile(target.id);
    const document = parseDocument(text);
    if (document.errors.length || !isMap(document.contents))
      throw Error(
        "Documentation could not be read because this file contains YAML errors.",
      );
    const value = document.get("documentation");
    if (value != null && typeof value !== "string")
      throw Error("Documentation must be Markdown text.");
    return typeof value === "string" ? value : "";
  }
  const response = await fetch(
    `/api/catalog/documentation?ref=${encodeURIComponent(target.id)}`,
    {
      cache: "no-store",
    },
  );
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : "The documentation could not be loaded.";
    throw Error(message);
  }
  if (
    !body ||
    typeof body !== "object" ||
    !("documentation" in body) ||
    typeof body.documentation !== "string"
  )
    throw Error("The documentation service returned an invalid response.");
  return body.documentation;
}
