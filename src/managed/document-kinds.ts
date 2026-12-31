/**
 * DG-140 D3: the client's view of the shared document-kind registry (`server/managed/document-kinds.mjs`),
 * the choices of the Document step, and the text of a new document. Pure: no request, no browser.
 */
import {
  DOCUMENT_KINDS,
  DOCUMENT_KIND_IDS,
  documentKind,
  frontMatterDiagnostics,
  type DocumentKind,
  type DocumentKindId,
  type OfferedDocumentKindId,
} from "../../server/managed/document-kinds.mjs";
import { documentKindOf } from "./document-front-matter";
import { doubleQuoted } from "./document-placeholders";
import type { ConvertedChart } from "./guards";

export {
  DOCUMENT_KINDS,
  DOCUMENT_KIND_IDS,
  documentKind,
  frontMatterDiagnostics,
  type DocumentKind,
  type DocumentKindId,
};

export type DocumentChoiceId = OfferedDocumentKindId | "blank";

export interface DocumentKindChoice {
  id: DocumentChoiceId;
  label: string;
  description: string;
  /** The registry entry; null for the blank document. */
  kind: DocumentKind | null;
}

export const BLANK_CHOICE: DocumentKindChoice = {
  id: "blank",
  label: "Blank document",
  description: "An empty document with a title and nothing else.",
  kind: null,
};

/**
 * The offered kinds in registry order, then the blank document. DG-260: a
 * kind with `offered: false` (a project's release notes) is created by its
 * own flow, never from the Document step.
 */
export const DOCUMENT_KIND_CHOICES: readonly DocumentKindChoice[] = [
  ...DOCUMENT_KINDS.filter((kind) => kind.offered !== false).map((kind) => ({
    id: kind.id as OfferedDocumentKindId,
    label: kind.label,
    description: kind.description,
    kind,
  })),
  BLANK_CHOICE,
];

const oneLine = (name: string) => name.replace(/\s+/g, " ").trim();

/** The text of a new document of `kindId` named `name`; anything but a known kind is blank. */
export function outlineFor(kindId: string, name: string): string {
  const kind = documentKind(kindId);
  if (!kind) return `# ${oneLine(name)}\n`;
  const front = kind.fields.map((field) => {
    if (field.name === "title") return `title: ${doubleQuoted(name)}`;
    if (field.type === "one-of") return `${field.name}: ${field.values[0]}`;
    if (field.type === "text-list")
      return `${field.name}: ["{{${field.name}}}"]`;
    return `${field.name}: "{{${field.name}}}"`;
  });
  const sections = kind.sections.map(
    (s) => `# ${s.title}\n\n:::guidance\n${s.guidance}\n:::\n\n`,
  );
  return `---\nkind: ${kind.id}\n${front.join("\n")}\n---\n\n${sections.join("")}`;
}

export interface DocumentTemplate {
  id: string;
  title: string;
  text: string;
  /**
   * DG-557: the publication `text` is of. A document made from it is copied by the server from
   * exactly this one; absent for a template that is no published document.
   */
  publicationId?: string;
  /** DG-557: the charts of a text shown converted: what its preview draws. */
  charts?: readonly ConvertedChart[];
}

/** The templates listed under a choice: by front-matter kind; kindless or unknown kinds are blank. */
export function templatesForKind<T extends DocumentTemplate>(
  templates: readonly T[],
  choiceId: string,
): T[] {
  return templates
    .filter((t) => (documentKindOf(t.text) ?? "blank") === choiceId)
    .sort((a, b) => a.title.localeCompare(b.title));
}
