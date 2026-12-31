/**
 * DG-140 D4a: what a new document starts from: the document kinds, and "Start from" of the chosen
 * kind (its outline first, then its readable templates). The text a choice writes is built here, pure, so the
 * preview and Create send the same text.
 */
import { DOCUMENT_DESIGN_IDS } from "../../server/managed/document-kinds.mjs";
import { fillPlaceholder } from "../managed/document-placeholders";
import {
  BLANK_CHOICE,
  DOCUMENT_KIND_CHOICES,
  outlineFor,
  templatesForKind,
  type DocumentChoiceId,
  type DocumentKindChoice,
  type DocumentTemplate,
} from "../managed/document-kinds";
import { FILE_IMPORT_LABELS } from "../managed/file-import";

export const DOCUMENT_CREATE_LABELS = {
  /** `<Kind> outline` for a kind; the blank document has no outline to speak of. */
  outline: (choice: DocumentKindChoice) =>
    choice.kind === null ? choice.label : `${choice.label} outline`,
  outlineHint: "Headings with a short note on what goes under each.",
  blankHint: "A title and nothing else.",
  templateHint: "A copy of a shared template.",
  /** A template titled like a design or a kind: that word alone means the design or the kind. */
  sampleText: (title: string) => `${title} sample text`,
  titleRefused:
    "This template's header could not take the name. Choose another start, or fix the template.",
} as const;

/** The document kinds as the window lists them: the blank document first, then the kinds. */
export const DOCUMENT_STEP_CHOICES: readonly DocumentKindChoice[] = [
  BLANK_CHOICE,
  ...DOCUMENT_KIND_CHOICES.filter((entry) => entry.id !== BLANK_CHOICE.id),
];

/** The outline option's id; a template option's id is the template document's. */
export const OUTLINE_OPTION = "outline";
/** DG-388: the option that imports a PDF or Office file instead of writing a text. */
export const FILE_OPTION = "file";

/**
 * Whether this Atlas converts files: `checking` while the server is asked, `unavailable` without
 * a convert service (the option still takes YAML), `null` where the target imports no files (no
 * option at all).
 */
export type FileImportState = "checking" | "available" | "unavailable" | null;

export interface DocumentStartOption {
  id: string;
  label: string;
  hint: string;
  /** Offered but not choosable; the hint says why in one sentence. */
  disabled?: boolean;
  /** DG-557: why this start is listed and cannot be chosen. */
  refusal?: string;
}

/** The words a start must not wear alone: the kinds', and every design's. */
function takenWords(designs: readonly string[]): Set<string> {
  return new Set(
    [
      ...DOCUMENT_DESIGN_IDS,
      ...designs,
      ...DOCUMENT_KIND_CHOICES.map((entry) => entry.label),
    ].map((word) => word.toLowerCase()),
  );
}

/**
 * "Start from" for a choice: its outline first, then its templates by title. A template titled like
 * a design or a kind says here what it holds; its stored title is not touched. `designs`: the
 * labels of the designs listed, when they have been read.
 */
export function documentStartOptions(
  choice: DocumentKindChoice,
  templates: readonly DocumentTemplate[],
  designs: readonly string[] = [],
  /** DG-388: the blank document's last start is a file, when the target imports files. */
  files: FileImportState = null,
): DocumentStartOption[] {
  const taken = takenWords(designs);
  const file: DocumentStartOption[] =
    files === null || choice.kind !== null
      ? []
      : [
          {
            id: FILE_OPTION,
            label: FILE_IMPORT_LABELS.startFrom,
            hint:
              files === "available"
                ? FILE_IMPORT_LABELS.hint
                : files === "checking"
                  ? FILE_IMPORT_LABELS.checking
                  : FILE_IMPORT_LABELS.yamlOnly,
            // Only while the server is asked: without a convert service it still takes YAML.
            disabled: files === "checking",
          },
        ];
  return [
    {
      id: OUTLINE_OPTION,
      label: DOCUMENT_CREATE_LABELS.outline(choice),
      hint:
        choice.kind === null
          ? DOCUMENT_CREATE_LABELS.blankHint
          : DOCUMENT_CREATE_LABELS.outlineHint,
    },
    ...templatesForKind(templates, choice.id).map((template) => ({
      id: template.id,
      label: taken.has(template.title.trim().toLowerCase())
        ? DOCUMENT_CREATE_LABELS.sampleText(template.title.trim())
        : template.title,
      hint: template.blocked ?? DOCUMENT_CREATE_LABELS.templateHint,
      ...(template.blocked
        ? { disabled: true, refusal: template.blocked }
        : {}),
    })),
    ...file,
  ];
}

/**
 * The exact text Create sends: the choice's outline for `name`, or the chosen template's text
 * with `{{title}}` filled, or null when the template is blocked or its header cannot take the
 * name. A start id that is not among the choice's templates is its outline.
 */
export function documentCreateText(
  choiceId: DocumentChoiceId,
  startId: string,
  templates: readonly DocumentTemplate[],
  name: string,
): string | null {
  const template =
    startId === OUTLINE_OPTION
      ? undefined
      : templatesForKind(templates, choiceId).find((t) => t.id === startId);
  if (!template) return outlineFor(choiceId, name);
  if (template.blocked) return null;
  // A name that cannot be placed in the template's header is refused, never left as `{{title}}`.
  return fillPlaceholder(template.text, "title", name);
}

/**
 * A new document's preview: the text Create sends, or the reason there is none. A non-null
 * `error` means Create is not ready.
 */
export function documentPreview(
  choiceId: DocumentChoiceId,
  startId: string,
  templates: readonly DocumentTemplate[],
  name: string,
): { text: string | null; error: string | null } {
  const text = documentCreateText(choiceId, startId, templates, name);
  if (text !== null) return { text, error: null };
  const blocked = templates.find((t) => t.id === startId)?.blocked;
  return { text: null, error: blocked ?? DOCUMENT_CREATE_LABELS.titleRefused };
}
