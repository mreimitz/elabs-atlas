/**
 * DG-373 (RS-33 contract 3 §2): the masthead's Copy Markdown. It copies the flattened Markdown the
 * Markdown export builds (`buildMarkdownExport`): the same audience, part reading, redaction of
 * restricted parts and restricted-part warning as Export, Markdown (zip). It writes no export
 * record: a copy is not an export, so it is not in the document's export history (owner
 * decision 2026-11-21). `buildMarkdownCopy` runs the export's steps (`runDocumentExport`) with
 * its record step doing nothing and the built text kept; the warning comes before the record
 * and does not depend on it, so it stays. The export view is the one the page published for its
 * Export menu (`exportViewStore`), so the copy is what the page shows.
 *
 * The clipboard is asked for at once, inside the click, with the text still to come (a
 * `ClipboardItem` over a promise), since a browser may refuse a write that comes after the
 * export's reads. Where that form is missing the text is written when it is ready.
 */
import { toast } from "@elabs-ai/components-ui";
import { catalogService } from "../../catalog/catalog-service";
import {
  DOCUMENT_EXPORT_LABELS,
  askRestrictedExport,
  exportViewStore,
  liveExportDeps,
  runDocumentExport,
  type DocumentExportDeps,
  type DocumentExportOutcome,
  type DocumentExportSource,
} from "../document-export/export-actions";
import { managedClient } from "../store";

export const COPY_MARKDOWN_LABELS = {
  copying: "Copying Markdown…",
  copied: "Markdown copied",
  notReady: "The document is still loading. Try again in a moment.",
} as const;

export interface CopyMarkdownSource {
  /** The page's managed path (the export view it published). */
  path: string;
  documentId: string;
  name: string;
  ownerName?: string | null;
}

class NoMarkdown extends Error {}

/**
 * The flattened Markdown of `source` as the Markdown export builds it with `deps`, without an
 * export record and without saving a file: `markdown` is null unless the outcome is `saved`.
 */
export async function buildMarkdownCopy(
  source: DocumentExportSource,
  deps: DocumentExportDeps,
  signal?: AbortSignal,
): Promise<{ outcome: DocumentExportOutcome; markdown: string | null }> {
  let markdown: string | null = null;
  const outcome = await runDocumentExport(
    "markdown",
    source,
    {
      ...deps,
      // A copy is not an export: nothing goes into the export history.
      createRecord: async () => undefined,
      saveBlob: () => {},
      buildMarkdown: async (input, buildSignal) => {
        // The live build is `buildMarkdownExport`'s whole answer; its `markdown` is the zip's `.md`.
        const built = await deps.buildMarkdown(input, buildSignal);
        const flat = (built as { markdown?: unknown }).markdown;
        markdown = typeof flat === "string" ? flat : null;
        return built;
      },
    },
    signal,
  );
  return { outcome, markdown: outcome.kind === "saved" ? markdown : null };
}

export function copyDocumentMarkdown(source: CopyMarkdownSource): void {
  const shown = exportViewStore.get().shown;
  if (!shown || shown.path !== source.path) {
    toast.error(DOCUMENT_EXPORT_LABELS.failed, {
      description: COPY_MARKDOWN_LABELS.notReady,
    });
    return;
  }
  const id = toast.loading(COPY_MARKDOWN_LABELS.copying);
  const deps = liveExportDeps({
    client: managedClient(),
    saveBlob: () => {},
    catalogEntries: () => [...catalogService.state().entries.values()],
    confirmRestricted: () => askRestrictedExport(source.path),
    path: source.path,
    documentId: source.documentId,
    name: source.name,
    ownerName: source.ownerName,
    view: shown.view,
  });
  const text = buildMarkdownCopy(
    {
      documentId: source.documentId,
      name: source.name,
      ownerName: source.ownerName,
      view: shown.view,
      references: shown.references,
      text: shown.text,
    },
    deps,
  ).then(({ outcome, markdown }) => {
    if (markdown !== null) return markdown;
    throw Object.assign(new NoMarkdown(), { outcome });
  });
  const written =
    typeof ClipboardItem !== "undefined" && navigator.clipboard.write
      ? navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": text.then(
              (value) => new Blob([value], { type: "text/plain" }),
            ),
          }),
        ])
      : text.then((value) => navigator.clipboard.writeText(value));
  void Promise.all([text, written]).then(
    () => toast.success(COPY_MARKDOWN_LABELS.copied, { id }),
    (error: unknown) => {
      const outcome =
        error instanceof NoMarkdown
          ? (
              error as NoMarkdown & {
                outcome: Awaited<ReturnType<typeof runDocumentExport>>;
              }
            ).outcome
          : null;
      if (outcome?.kind === "cancelled") {
        toast.dismiss(id);
        return;
      }
      toast.error(DOCUMENT_EXPORT_LABELS.failed, {
        id,
        ...(outcome && "message" in outcome
          ? { description: outcome.message }
          : {}),
      });
    },
  );
}
