/**
 * GitHub #21: a document's header in the visual editor. A body that writes no main hero gets one
 * from the front matter in the reader (DG-249, `heroText` in `document-web/web-layout-extension.tsx`;
 * the export cover reads the same fields): the eyebrow (`category`, else the kind's label), the
 * title (`title`, else the document's name) and the subtitle (`subtitle`). The visual editor edits
 * the body alone, so those lines were seen in the reader and never in Edit, most plainly where the
 * body opens with a band. Here they stand above the body, typed in place in the hero's type, as
 * the product page's name and summary are (`product-edit.tsx`); each change rewrites only its key
 * of the front matter (`withHeaderField`), every other byte stays.
 *
 * The title is left out where the reader draws the body's first heading as the title (a top-level
 * `#` heading repeating it): the editor shows that heading in the body already.
 */
import { Textarea, cn } from "@elabs-ai/components-ui";
import { useMemo } from "react";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { documentKind } from "../../server/managed/document-kinds.mjs";
import { setEntryKeys, yamlScalar } from "../spec/dialect/write-back";
import {
  frontMatterRange,
  readFrontMatter,
  readYamlText,
} from "./document-front-matter";
import { PROFILE_INLINE_FIELD } from "./profile/profile-page";

export const DOCUMENT_HEADER_LABELS = {
  region: "Document header",
  category: "Eyebrow (category)",
  categoryPlaceholder: "Add a category",
  title: "Title",
  subtitle: "Subtitle",
  subtitlePlaceholder: "Add a subtitle",
} as const;

export type HeaderKey = "category" | "title" | "subtitle";

export interface DocumentHeader {
  /** False where the body writes its own main hero: its block holds these lines. */
  shown: boolean;
  /** False where the front matter cannot be rewritten in place (unclosed, unreadable). */
  writable: boolean;
  category: { value: string; placeholder: string };
  /** Null where the body's first heading is the title (the reader draws that heading once). */
  title: { value: string; placeholder: string } | null;
  subtitle: { value: string };
}

const fieldText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";

const flat = (value: string) => value.replace(/\s+/g, " ").trim();

/** The header lines of `text` as the visual editor shows them; `name` is the document's name. */
export function documentHeaderOf(text: string, name: string): DocumentHeader {
  const { value, ok } = readFrontMatter(text);
  const fm = value ?? {};
  const model = parseDocumentBody(text, documentBodyStart(text));
  const title = fieldText(fm.title);
  const first = model.headings.find((h) => h.parent === undefined);
  const shownTitle = flat(title) || flat(name);
  const repeated =
    first?.level === 1 && shownTitle !== "" && flat(first.text) === shownTitle;
  return {
    shown: model.heroSynthesised,
    writable: ok,
    category: {
      value: fieldText(fm.category),
      placeholder:
        documentKind(fm.kind)?.label ??
        DOCUMENT_HEADER_LABELS.categoryPlaceholder,
    },
    title: repeated
      ? null
      : {
          value: title,
          placeholder: name.trim() || DOCUMENT_HEADER_LABELS.title,
        },
    subtitle: { value: fieldText(fm.subtitle) },
  };
}

/**
 * `text` with the front matter's `key` set to `value` (one line: breaks become spaces), or
 * removed when `value` is blank; a text without front matter gets one. Only that key's bytes
 * change. Null where the front matter cannot be rewritten in place.
 */
export function withHeaderField(
  text: string,
  key: HeaderKey,
  value: string,
): string | null {
  const line = value.replace(/[\r\n]+/g, " ");
  const set = line.trim() === "" ? undefined : line;
  const range = frontMatterRange(text);
  if (!range) {
    if (set === undefined) return text;
    const head = text.slice(0, documentBodyStart(text));
    return `${head}---\n${key}: ${yamlScalar(set)}\n---\n${text.slice(head.length)}`;
  }
  if (!range.closed || range.yaml === null) return null;
  const yaml = range.yaml;
  const read = readYamlText(yaml);
  if (!read.ok) return null;
  let next: string | null;
  if (read.value === null) {
    // Empty, or comments only: the key is the mapping's first.
    if (set === undefined) return text;
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const gap = yaml === "" || /\n$/.test(yaml) ? "" : newline;
    next = `${yaml}${gap}${key}: ${yamlScalar(set)}${newline}`;
  } else {
    if (set === undefined && !Object.hasOwn(read.value, key)) return text;
    next = setEntryKeys(yaml, "", { [key]: set });
  }
  if (next === null) return null;
  return (
    text.slice(0, range.yamlStart) +
    next +
    text.slice(range.yamlStart + yaml.length)
  );
}

const keepOneLine = (event: { key: string; preventDefault: () => void }) => {
  if (event.key === "Enter") event.preventDefault();
};

/**
 * The header above the visual editor's body; nothing where the body writes its own main hero.
 * `onChange` gets the whole new text. Read-only fields where the person cannot write.
 */
export function DocumentHeaderFields({
  text,
  name,
  readOnly,
  onChange,
}: {
  text: string;
  name: string;
  readOnly: boolean;
  onChange: (next: string) => void;
}) {
  const header = useMemo(() => documentHeaderOf(text, name), [text, name]);
  if (!header.shown) return null;
  const locked = readOnly || !header.writable;
  const write = (key: HeaderKey) => (event: { target: { value: string } }) => {
    const next = withHeaderField(text, key, event.target.value);
    if (next !== null && next !== text) onChange(next);
  };
  return (
    <div
      role="group"
      aria-label={DOCUMENT_HEADER_LABELS.region}
      data-slot="document-header-fields"
      className="flex min-w-0 flex-col gap-3"
    >
      <Textarea
        aria-label={DOCUMENT_HEADER_LABELS.category}
        data-slot="document-header-category"
        data-part="eyebrow"
        rows={1}
        readOnly={locked}
        value={header.category.value}
        placeholder={header.category.placeholder}
        className={cn(
          PROFILE_INLINE_FIELD,
          "min-w-0 resize-none overflow-hidden text-eyebrow uppercase tracking-wide text-primary-text field-sizing-content",
        )}
        onKeyDown={keepOneLine}
        onChange={write("category")}
      />
      {header.title ? (
        <Textarea
          aria-label={DOCUMENT_HEADER_LABELS.title}
          data-slot="document-header-title"
          data-part="title"
          rows={1}
          readOnly={locked}
          value={header.title.value}
          placeholder={header.title.placeholder}
          className={cn(
            PROFILE_INLINE_FIELD,
            "min-w-0 resize-none overflow-hidden text-display text-balance field-sizing-content",
          )}
          onKeyDown={keepOneLine}
          onChange={write("title")}
        />
      ) : null}
      <Textarea
        aria-label={DOCUMENT_HEADER_LABELS.subtitle}
        data-slot="document-header-subtitle"
        data-part="subtitle"
        rows={1}
        readOnly={locked}
        value={header.subtitle.value}
        placeholder={DOCUMENT_HEADER_LABELS.subtitlePlaceholder}
        className={cn(
          PROFILE_INLINE_FIELD,
          "min-w-0 resize-none overflow-hidden text-title text-muted-foreground field-sizing-content",
        )}
        onKeyDown={keepOneLine}
        onChange={write("subtitle")}
      />
    </div>
  );
}
