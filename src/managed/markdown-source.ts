/**
 * Pure helpers for a document's (kind `doc`) Markdown source, shared by Create and History.
 * React free. The server owns validity; these only build the first revision and find the body
 * to draw, never judge the text.
 */

/** A new document's first revision: a level-1 heading with its name (DG-136 assumption). */
export function newDocumentSource(name: string): string {
  const title = name.replace(/\s+/g, " ").trim();
  return `# ${title}\n`;
}

/**
 * The body below optional YAML front matter. Front matter opens with a first line that is
 * exactly `---` (after one optional byte order mark) and closes at the next line that is exactly
 * `---` or `...` (docs/managed-platform-contract.md, Documents). Text that does not close its
 * front matter is returned whole: the preview never hides content the server did not accept.
 */
export function markdownBody(text: string): string {
  const source = text.startsWith("﻿") ? text.slice(1) : text;
  const lines = source.split("\n");
  if (lines[0]?.replace(/\r$/, "") !== "---") return source;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!.replace(/\r$/, "");
    if (line === "---" || line === "...")
      return lines.slice(index + 1).join("\n");
  }
  return source;
}

/** Whether an exact diff header names Markdown files (`before.md` / `after.md`). */
export function isMarkdownDiff(diff: string): boolean {
  return diff.startsWith("--- before.md");
}
