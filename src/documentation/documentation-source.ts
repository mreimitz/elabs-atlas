/** Read-only, deliberate documentation lookup. The offline viewer replaces this leaf. */
import type { DocumentationTarget } from "./documentation-reader";

export async function readDocumentation(
  target: DocumentationTarget,
): Promise<string> {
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
