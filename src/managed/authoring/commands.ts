/**
 * DG-139 step 1: Atlas's slash commands for a Markdown document, as pure data. Each command
 * inserts one directive of DG-137's grammar (`server/managed/document-references.mjs`) with the
 * caret where the person fills it in: a reference command stops inside the empty `ref` value
 * and then opens the reference completion; the internal block stops on its blank line.
 * Nothing here reads Monaco or React; `authoring-aids.tsx` hosts the library's menu with
 * `AUTHORING_COMMANDS` and runs `planInsert` against the editor.
 */

/** What a command's `ref` value must name, which decides what the completion offers. */
export type ReferenceWant =
  "diagram" | "story" | "element" | "include" | "catalog";

export interface AuthoringCommand {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  /** The directive name the snippet writes. */
  directive: string;
  /** Text up to the caret, and the text after it. */
  before: string;
  after: string;
  /** Set when the caret sits in an empty `ref` value: the completion opens there. */
  want?: ReferenceWant;
  /**
   * Set on the Image command (DG-139 step 6): it inserts no snippet. It opens the file chooser
   * and, once the upload succeeds, inserts `![alt](asset:<id>)` where the command was run.
   */
  upload?: boolean;
  /**
   * Set on the Reference command (DG-160): it inserts no snippet. It opens the reference picker
   * dialog and, on Insert, writes the chosen directive on its own line where the command was run.
   */
  picker?: boolean;
}

/** The slash menu's group heading. */
export const AUTHORING_GROUP = "Atlas";

export const AUTHORING_COMMANDS: readonly AuthoringCommand[] = [
  {
    id: "atlas.reference",
    label: "Insert reference…",
    description: "Browse and preview diagrams, documents and the catalog",
    keywords: ["reference", "browse", "pick", "embed", "search"],
    directive: "",
    before: "",
    after: "",
    picker: true,
  },
  {
    id: "atlas.diagram",
    label: "Insert diagram",
    description: "Show a diagram or component here",
    keywords: ["diagram", "component", "embed", "figure"],
    directive: "diagram",
    before: '::diagram{ref="',
    after: '"}',
    want: "diagram",
  },
  {
    id: "atlas.story-step",
    label: "Story step",
    description: "Show one step of a diagram's story",
    keywords: ["story", "step", "walkthrough"],
    directive: "story",
    before: '::story{ref="',
    after: '" step=""}',
    want: "story",
  },
  {
    id: "atlas.story",
    label: "Whole story",
    description: "Show a diagram's whole story",
    keywords: ["story", "whole", "walkthrough"],
    directive: "story",
    before: '::story{ref="',
    after: '"}',
    want: "story",
  },
  {
    id: "atlas.element",
    label: "Element",
    description: "Show one element of a diagram",
    keywords: ["element", "node", "component", "part"],
    directive: "element",
    before: '::element{ref="',
    after: '" node=""}',
    want: "element",
  },
  {
    id: "atlas.catalog",
    label: "Catalog entry",
    description: "Show an entry of the catalog",
    keywords: ["catalog", "entry", "product", "icon"],
    directive: "catalog",
    before: '::catalog{ref="',
    after: '"}',
    want: "catalog",
  },
  {
    id: "atlas.section",
    label: "Section of a document",
    description: "Include one section of another document",
    keywords: ["include", "section", "document", "heading"],
    directive: "include",
    before: '::include{ref="',
    after: '" section=""}',
    want: "include",
  },
  {
    id: "atlas.documentation",
    label: "Diagram documentation",
    description: "Include a diagram's own documentation",
    keywords: ["include", "documentation", "docs", "diagram"],
    directive: "include",
    before: '::include{ref="',
    after: '" part="documentation"}',
    want: "diagram",
  },
  {
    id: "atlas.internal",
    label: "Internal block",
    description: "Text and figures only authors see",
    keywords: ["internal", "private", "authors", "hidden"],
    directive: "internal",
    before: ":::internal\n",
    after: "\n:::",
  },
  {
    id: "atlas.image",
    label: "Image",
    description: "Upload an image and show it here",
    keywords: ["image", "picture", "photo", "upload", "screenshot"],
    directive: "image",
    before: "",
    after: "",
    upload: true,
  },
];

/** The snippet a command inserts, with `ref` and the fragment filled in for tests and previews. */
export function snippetOf(
  command: AuthoringCommand,
  fill: { ref?: string; fragment?: string } = {},
): string {
  let text = command.before + (fill.ref ?? "") + command.after;
  if (fill.fragment !== undefined)
    text = text.replace(/(step|node|section)=""/, `$1="${fill.fragment}"`);
  return text;
}

export interface InsertPlan {
  text: string;
  /** Lines below the first line of `text` where the caret goes (0: the first line). */
  caretLine: number;
  /** 1-based column of the caret: relative to `startColumn` on the first line, else absolute. */
  caretColumn: number;
  /** The reference completion opens at the caret. */
  opensCompletion: boolean;
}

/** Where a command's text goes when its first character lands at `startColumn`. */
export function planInsert(
  command: AuthoringCommand,
  startColumn: number,
): InsertPlan {
  const lines = command.before.split("\n");
  const caretLine = lines.length - 1;
  const last = lines[caretLine] ?? "";
  return {
    text: command.before + command.after,
    caretLine,
    caretColumn: caretLine === 0 ? startColumn + last.length : last.length + 1,
    opensCompletion: command.want !== undefined,
  };
}
