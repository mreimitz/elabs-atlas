/**
 * DG-183: wraps a kit build (`render(...)` → `{ svg, meta }`) into an Atlas illustration file, the
 * free drawing of docs/dialect-v2.md §14.9: `svg: |` holds the drawing, `parts` the title and
 * documentation of its parts, and `story` and `notes` name those parts. Dependency-free: the
 * structured keys are written as JSON, which is YAML, so the text needs no YAML library.
 */

/** A YAML flow value: JSON, which every YAML 1.2 reader reads. */
const flow = (value) => JSON.stringify(value);

/**
 * The illustration file for a kit build. Options: `title` (default: the build's accessible name),
 * `description`, `documentation`, `parts` ({ <part id>: { title, documentation } }), `story`
 * ({ steps: [{ title, targets, callouts }] }) and `notes` ([{ at, text }]). Every id in `parts`,
 * story targets, callouts and notes must be a part of the build; anything else throws, so a
 * builder fails here rather than in the editor.
 */
export function illustrationFile(
  { svg, meta },
  { title, description, documentation, parts = {}, story, notes } = {},
) {
  if (typeof svg !== "string" || !svg.startsWith("<svg"))
    throw new Error("illustrationFile needs a kit build: { svg, meta }");
  const known = new Set((meta?.parts ?? []).map((p) => p.id));
  const need = (id, where) => {
    if (!known.has(id))
      throw new Error(`${where}: "${id}" is not a part of the drawing`);
  };
  for (const id of Object.keys(parts)) need(id, "parts");
  for (const [i, step] of (story?.steps ?? []).entries()) {
    for (const id of step.targets ?? []) need(id, `story step ${i + 1}`);
    for (const c of step.callouts ?? []) need(c.at, `story step ${i + 1}`);
  }
  for (const note of notes ?? []) need(note.at, "notes");

  const name =
    title ?? /aria-label="([^"]*)"/.exec(svg)?.[1] ?? meta?.title ?? "";
  if (!name) throw new Error("illustrationFile needs a title");
  const lines = ['diagram: "2"', "kind: illustration", `title: ${flow(name)}`];
  if (description) lines.push(`description: ${flow(description)}`);
  if (documentation) lines.push(`documentation: ${flow(documentation)}`);
  lines.push("svg: |");
  for (const line of svg.replace(/\s+$/, "").split("\n"))
    lines.push(line ? `  ${line}` : "");
  const docs = Object.entries(parts);
  if (docs.length) {
    lines.push("parts:");
    for (const [id, doc] of docs) lines.push(`  ${id}: ${flow(doc)}`);
  }
  if (notes?.length) {
    lines.push("notes:");
    for (const note of notes) lines.push(`  - ${flow(note)}`);
  }
  if (story?.steps?.length) {
    lines.push("story:", "  steps:");
    for (const step of story.steps) lines.push(`    - ${flow(step)}`);
  }
  return `${lines.join("\n")}\n`;
}
