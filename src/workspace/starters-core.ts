/**
 * DG-91 D4 — starters, React-free. A starter is `workspace/starters/<kind>/<id>.yaml`: a diagram
 * file whose leading comment lines carry the list metadata (`# starter-label:`,
 * `# starter-summary:`). `starterBody` turns a starter file into the document body: the one
 * transform shared by the Create dialog and MCP `diagram_create({ starter })`, so a starter gives
 * the same result through either (the dialog then only sets the entered title and description).
 *
 * Architecture is written as today's dialect: `diagram: "1"`, no `kind:`, the v1 schema modeline.
 * `starterBody` normalises a `diagram: "2"` / `kind: architecture` file (for example after a
 * `dialect:upgrade --kind` run over `templates/`) back to that, so the owner's rule holds on
 * output whatever the file says. `starters/` is data, not library content: `withoutStarters`
 * keeps it out of the tree (a user folder named `starters/` is hidden too).
 */
import type { WorkspaceTree } from "./workspace-file";

export const STARTERS_FOLDER = "starters";

export const isStarterPath = (path: string): boolean =>
  path === STARTERS_FOLDER || path.startsWith(`${STARTERS_FOLDER}/`);

/** The tree the library shows: no `starters/` folder and none of its files. */
export function withoutStarters(tree: WorkspaceTree): WorkspaceTree {
  if (
    !tree.folders.some(isStarterPath) &&
    !tree.files.some((file) => isStarterPath(file.path))
  )
    return tree;
  return {
    ...tree,
    folders: tree.folders.filter((path) => !isStarterPath(path)),
    files: tree.files.filter((file) => !isStarterPath(file.path)),
  };
}

const META_LINE = /^#\s*starter-(label|summary):[ \t]*(.*?)[ \t]*$/;

/** Label and summary from the leading comment lines; either may be absent. */
export function starterMeta(text: string): { label?: string; summary?: string } {
  const meta: { label?: string; summary?: string } = {};
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (!line.startsWith("#") && line.trim() !== "") break;
    const found = META_LINE.exec(line);
    if (found?.[1] === "label") meta.label = found[2];
    else if (found?.[1] === "summary") meta.summary = found[2];
  }
  return meta;
}

const V2_SCHEMA = /(arch-diagram)\.v2(\.schema\.json)/;

/** A line split into its text and its own line ending, so nothing about the file's bytes moves. */
const splitLines = (text: string): { body: string; eol: string }[] =>
  (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((line) => {
    const eol = line.endsWith("\r\n") ? "\r\n" : line.endsWith("\n") ? "\n" : "";
    return { body: line.slice(0, line.length - eol.length), eol };
  });

const KIND_LINE = /^kind[ \t]*:[ \t]*(?:"([^"]*)"|'([^']*)'|([^\s#]*))[ \t]*(?:#.*)?$/;

/**
 * The document a starter file stands for. Two changes, and only these:
 * 1. The leading comment block loses its `# starter-label:` / `# starter-summary:` lines (the same
 *    lines `starterMeta` reads). A later comment that looks like metadata is kept.
 * 2. For `kind` architecture, v2-only markers go back to the dialect the V1 platform imports:
 *    `diagram: "2"` becomes `diagram: "1"`, a `kind: architecture` line is removed and the v2
 *    schema modeline becomes the v1 one. This applies only when the file declares no kind or says
 *    architecture; a file that declares another kind is left as written, so a misfiled starter
 *    still shows its real kind (and MCP refuses it as a kind mismatch).
 * Line endings and trailing newlines are kept as written. `kind` is required: the starter folder
 * it was read from.
 */
export function starterBody(text: string, kind: string): string {
  const lines = splitLines(text);
  // 1. leading metadata, with the loop `starterMeta` uses
  const keep: { body: string; eol: string }[] = [];
  let leading = true;
  for (const line of lines) {
    if (leading && !line.body.startsWith("#") && line.body.trim() !== "")
      leading = false;
    if (leading && META_LINE.test(line.body)) continue;
    keep.push(line);
  }
  if (kind !== "architecture") return keep.map((l) => l.body + l.eol).join("");
  // 2. architecture normalisation
  const declared = keep
    .map((l) => KIND_LINE.exec(l.body))
    .find((m) => m !== null);
  const value = declared
    ? (declared[1] ?? declared[2] ?? declared[3] ?? "")
    : "architecture";
  if (value !== "architecture")
    return keep.map((l) => l.body + l.eol).join("");
  return keep
    .filter((l) => !KIND_LINE.test(l.body))
    .map((l) =>
      /^diagram[ \t]*:[ \t]*["']?2["']?[ \t]*(#.*)?$/.test(l.body)
        ? `diagram: "1"${l.eol}`
        : /^#\s*yaml-language-server:/.test(l.body)
          ? l.body.replace(V2_SCHEMA, "$1.v1$2") + l.eol
          : l.body + l.eol,
    )
    .join("");
}
