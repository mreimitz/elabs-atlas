/**
 * DG-296: checking and saving a composed follow-up draft. React free.
 *
 * - Check: the draft is parsed by the document resolver's own parser
 *   (`server/managed/document-references.mjs`, what `document_validate` runs on a text). An entry
 *   whose directive the parser refuses is reduced to its deep link, and the parser's message is
 *   returned as the diagnostic; the caller shows it and saves only the reduced text.
 * - Save: one `POST /documents` (kind `doc`) in the person's Personal root, never a shared folder,
 *   under the person's own permissions. No new endpoint, nothing else written.
 * - A refused save (`saveFailure`): Retry only when a second try can pass; never for a
 *   permission refusal.
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { ManagedApiError, managedErrorMessage } from "./client";

export interface FollowUpCheck {
  /** The text to save: the draft, with every refused directive line removed. */
  readonly markdown: string;
  /** The parser's error messages for the refused lines (empty when the draft was accepted). */
  readonly diagnostics: readonly string[];
}

interface ParsedDiagnostic {
  readonly severity: string;
  readonly message: string;
  /** `[start, end]` offsets into the text. */
  readonly range?: readonly [number, number];
}

const errorsOf = (markdown: string): ParsedDiagnostic[] =>
  (
    parseDocumentBody(markdown, documentBodyStart(markdown)) as {
      diagnostics: ParsedDiagnostic[];
    }
  ).diagnostics.filter((d) => d.severity === "error");

/** Parses the draft; refused `::scene` lines are dropped (the entry keeps its deep link). */
export function checkFollowUp(markdown: string): FollowUpCheck {
  const errors = errorsOf(markdown);
  if (!errors.length) return { markdown, diagnostics: [] };
  const lines = markdown.split("\n");
  const offsets: number[] = [];
  let at = 0;
  for (const line of lines) {
    offsets.push(at);
    at += line.length + 1;
  }
  const lineAt = (offset: number) => {
    let n = 0;
    while (n + 1 < offsets.length && offsets[n + 1]! <= offset) n++;
    return n;
  };
  const drop = new Set<number>();
  for (const e of errors) {
    const n = lineAt(e.range?.[0] ?? -1);
    if (/^ {0,3}::scene\{/.test(lines[n] ?? "")) drop.add(n);
  }
  // Drop the line and the blank line after it, so the entry reads as heading then link.
  const kept = lines.filter(
    (_, n) => !drop.has(n) && !(drop.has(n - 1) && lines[n] === ""),
  );
  const reduced = kept.join("\n");
  const diagnostics = errors.map((e) => e.message);
  // Anything the reduction could not clear is still reported; the caller does not save it.
  return errorsOf(reduced).length
    ? { markdown, diagnostics }
    : { markdown: reduced, diagnostics };
}

/** True when `checkFollowUp` could reduce every refused line (the reduced text parses clean). */
export function followUpSavable(markdown: string): boolean {
  return errorsOf(markdown).length === 0;
}

/** A valid fallback keeps every covered-scene link, never substituting another story's text. */
export function linkOnlyFollowUp(
  markdown: string,
  attempted?: string,
): string | null {
  const reduced = markdown.replace(
    /^ {0,3}::scene\{[^\r\n]*\}\r?\n(?:\r?\n)?/gm,
    "",
  );
  return reduced !== markdown &&
    reduced !== attempted &&
    followUpSavable(reduced)
    ? reduced
    : null;
}

/** Raised before creating anything when a private story cannot be embedded in a new draft. */
export class FollowUpLinksRequired extends Error {
  constructor() {
    super(
      "Private stories cannot be embedded in a new document. You can create a draft with the covered-scene links instead; opening a link still requires permission to read that story.",
    );
    this.name = "FollowUpLinksRequired";
  }
}

export interface FollowUpSaveDeps {
  /** Optional preflight for the session's own story; uses the ordinary authorized read. */
  privateStory?(id: string): Promise<boolean>;
  /** The person's Personal root folder id (`GET /api/v1/personal`). */
  personalRootId(): Promise<string>;
  /** `POST /api/v1/documents`; rejects with the API error (403, quota, …). */
  createDocument(body: {
    folderId: string;
    title: string;
    kind: "doc";
    yaml: string;
    schemaVersion: string;
    dependencySelections: never[];
  }): Promise<{ id: string }>;
}

/** The draft's title as the document's name: the composition escapes Markdown in it. */
export const plainTitle = (title: string) => {
  const plain = title.replace(/\\(.)/g, "$1");
  if ([...plain].length <= 512) return plain;
  const suffix = plain.match(/ — \d{4}-\d{2}-\d{2}$/)?.[0] ?? "";
  return `${[...plain].slice(0, 511 - [...suffix].length).join("")}…${suffix}`;
};

/** Creates the follow-up in the Personal root; resolves with the new document's id. */
export async function saveFollowUp(
  draft: {
    readonly title: string;
    readonly markdown: string;
    readonly sourceStoryId?: string;
  },
  deps: FollowUpSaveDeps,
): Promise<{ folderId: string; id: string }> {
  if (
    draft.sourceStoryId &&
    linkOnlyFollowUp(draft.markdown) &&
    (await deps.privateStory?.(draft.sourceStoryId))
  )
    throw new FollowUpLinksRequired();
  const folderId = await deps.personalRootId();
  const created = await deps.createDocument({
    folderId,
    title: plainTitle(draft.title),
    kind: "doc",
    yaml: draft.markdown,
    schemaVersion: "1",
    dependencySelections: [],
  });
  return { folderId, id: created.id };
}

/**
 * Retry only transient failures. Repeating the same invalid or unauthorized request cannot
 * repair the draft; preserve its text and explain what the person can still do.
 */
export function saveFailure(error: unknown): {
  message: string;
  savable: boolean;
} {
  const refused = error instanceof ManagedApiError && error.status === 403;
  const invalid = error instanceof ManagedApiError && error.status === 422;
  const savable =
    !(error instanceof ManagedApiError) ||
    error.status === 0 ||
    error.status === 408 ||
    error.status === 429 ||
    error.status >= 500;
  return {
    // A refusal says what is left to do (rescore 2): the draft is there to copy.
    message: refused
      ? FOLLOW_UP_REFUSED
      : invalid
        ? "The follow-up could not be validated. Copy the draft into a new document to correct it; your story is unchanged."
        : managedErrorMessage(error),
    savable,
  };
}

/** What a permission refusal (403) says: why, and what the reader can still do. */
export const FOLLOW_UP_REFUSED =
  "Your account can't create documents. Copy the follow-up and share it yourself.";
