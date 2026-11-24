/**
 * DG-140 D4a: the Document step of the Create dialog: the document kind cards, and the "Start
 * from" list of the chosen kind (its outline first, then its readable templates). The cards are
 * the diagram kind cards' own component. The text a choice writes is built here, pure, so the
 * preview and Create send the same text.
 */
import type { ReactNode } from "react";
import { Label, RadioGroup, RadioGroupItem } from "@elabs-ai/components-ui";
import { ChoiceCards, type ChoiceCard } from "./choice-cards";
import { DOCUMENT_DESIGN_IDS } from "../../server/managed/document-kinds.mjs";
import { fillPlaceholder } from "../managed/document-placeholders";
import { DocumentKindIllustration } from "./document-kind-illustrations";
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
  kinds: "Document kind",
  startFrom: "Start from",
  /** `<Kind> outline` for a kind; the blank document has no outline to speak of. */
  outline: (choice: DocumentKindChoice) =>
    choice.kind === null ? choice.label : `${choice.label} outline`,
  outlineHint: "Headings with a short note on what goes under each.",
  blankHint: "A title and nothing else.",
  templateHint: "A copy of a shared template.",
  /** A template titled like a design or a kind: that word alone means the design or the kind. */
  sampleText: (title: string) => `${title} sample text`,
  readingTemplates: "Reading templates…",
  titleRefused:
    "This template's header could not take the name. Choose another start, or fix the template.",
  announce: (choice: DocumentKindChoice) =>
    `${choice.label} selected. ${choice.description}`,
} as const;

/** The cards of the step: the blank document first (selected by default), then the kinds. */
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
      hint: DOCUMENT_CREATE_LABELS.templateHint,
    })),
    ...file,
  ];
}

/**
 * The exact text Create sends: the choice's outline for `name`, or the chosen template's text
 * with `{{title}}` filled, or null when the template's header cannot take the name. A start id that is not among the choice's templates is its outline.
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
  // A name that cannot be placed in the template's header is refused, never left as `{{title}}`.
  return fillPlaceholder(template.text, "title", name);
}

/**
 * The Document step's preview: the text Create sends, or the reason there is none. A non-null
 * `error` means Create is not ready.
 */
export function documentPreview(
  choiceId: DocumentChoiceId,
  startId: string,
  templates: readonly DocumentTemplate[],
  name: string,
): { text: string | null; error: string | null } {
  const text = documentCreateText(choiceId, startId, templates, name);
  return text === null
    ? { text: null, error: DOCUMENT_CREATE_LABELS.titleRefused }
    : { text, error: null };
}

/** The kind cards of the Document step: a radio group, arrow keys move the selection. */
export function DocumentChoicePicker({
  choice,
  onChange,
  labelId,
  titleEnd,
}: {
  choice: DocumentChoiceId;
  onChange: (choice: DocumentKindChoice) => void;
  labelId: string;
  /** Beside the heading: the Create dialog's keyboard hint (DG-200). */
  titleEnd?: ReactNode;
}) {
  const cards: ChoiceCard<DocumentChoiceId>[] = DOCUMENT_STEP_CHOICES.map(
    (entry) => ({
      id: entry.id,
      label: entry.label,
      illustration: (
        <DocumentKindIllustration kind={entry.id} className="block size-full" />
      ),
    }),
  );
  return (
    <ChoiceCards
      wide
      title={DOCUMENT_CREATE_LABELS.kinds}
      labelId={labelId}
      cards={cards}
      value={choice}
      onChange={(id) => {
        const next = DOCUMENT_STEP_CHOICES.find((entry) => entry.id === id);
        if (next) onChange(next);
      }}
      dataAttribute="data-document-kind"
      titleEnd={titleEnd}
    />
  );
}

/** "Start from" for the Document step: a short radio list, arrow keys move the selection. */
export function DocumentStartFrom({
  id,
  options,
  value,
  loading,
  onChange,
}: {
  id: string;
  options: readonly DocumentStartOption[];
  value: string;
  loading: boolean;
  onChange: (id: string) => void;
}) {
  const selected = options.some((o) => o.id === value && !o.disabled)
    ? value
    : OUTLINE_OPTION;
  return (
    <div className="flex flex-col gap-2">
      <Label id={`${id}-label`}>{DOCUMENT_CREATE_LABELS.startFrom}</Label>
      <RadioGroup
        value={selected}
        onValueChange={onChange}
        aria-labelledby={`${id}-label`}
        aria-busy={loading}
        // The negative margin and padding leave the focus ring room inside the scroll box.
        className="-m-1 flex max-h-40 flex-col gap-1.5 overflow-y-auto p-1"
      >
        {options.map((option) => {
          const optionId = `${id}-option-${option.id}`;
          return (
            <div
              key={option.id}
              className="relative flex min-w-0 items-start gap-2"
            >
              <RadioGroupItem
                id={optionId}
                value={option.id}
                data-start-from={option.id}
                disabled={option.disabled}
                aria-describedby={`${optionId}-hint`}
                className="mt-0.5"
              />
              <Label
                htmlFor={optionId}
                className="flex min-w-0 flex-col items-start gap-0 font-normal"
              >
                <span
                  className={
                    option.disabled
                      ? "text-body font-medium text-muted-foreground"
                      : "text-body font-medium text-foreground"
                  }
                >
                  {option.label}
                </span>
                <span
                  id={`${optionId}-hint`}
                  data-slot="start-from-hint"
                  className="text-caption text-muted-foreground"
                >
                  {option.hint}
                </span>
              </Label>
            </div>
          );
        })}
      </RadioGroup>
      {loading ? (
        <p className="text-caption text-muted-foreground" role="status">
          {DOCUMENT_CREATE_LABELS.readingTemplates}
        </p>
      ) : null}
    </div>
  );
}
