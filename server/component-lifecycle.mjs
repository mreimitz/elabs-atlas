/** Component releases are hidden siblings, so directory moves retain them naturally. */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseDocument } from "yaml";
export const digest = (text) => createHash("sha256").update(text).digest("hex");
export const releasePath = (abs) =>
  path.join(path.dirname(abs), `.${path.basename(abs)}.release.json`);
export async function releaseOf(abs) {
  let text;
  try {
    const stat = await fs.lstat(releasePath(abs));
    if (stat.isSymbolicLink() || stat.size > 8_000_000)
      throw new Error("Invalid component release file.");
    text = await fs.readFile(releasePath(abs), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const release = JSON.parse(text);
  if (
    release.version !== 1 ||
    typeof release.text !== "string" ||
    release.digest !== digest(release.text) ||
    !Number.isFinite(release.publishedAt)
  )
    throw new Error(
      "The component release is invalid. Restore its release file before continuing.",
    );
  return release;
}
export function componentMetadata(text, release) {
  const doc = parseDocument(text);
  const source = doc.errors.length
    ? undefined
    : doc.getIn(["component", "catalog"]);
  return {
    componentState: release?.digest === digest(text) ? "published" : "draft",
    hasPublished: Boolean(release),
    catalogRef: typeof source === "string" ? source : undefined,
  };
}
export function referenceText(text, state) {
  const doc = parseDocument(text);
  if (doc.errors.length) return text;
  doc.setIn(["component", "state"], state);
  return doc.toString({ lineWidth: 0 });
}
