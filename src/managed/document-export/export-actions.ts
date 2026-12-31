/**
 * DG-141 step 7: what the document page's Export items ("PDF", "Markdown (zip)") do, without
 * React, so every rule is tested in Node (`scripts/tests/document-export-actions.test.mjs`).
 *
 * `runDocumentExport(format, source, deps)` exports exactly what the reader is looking at
 * (`source`: the saved text, and the revision or publication with its parts view, which the
 * Markdown workspace publishes through `publishExportView`), in this order:
 *
 * 1. The audience is the front matter `audience`, read as the server reads it for the record
 *    (`exportFrontMatter` in `server/managed/export-records.mjs`: the fence, then the bounded read).
 *    Missing means internal. Anything but `internal` or `customer`, or front matter that cannot be
 *    read, refuses the export before anything is built or recorded (fail closed). The audience the
 *    print view and the Markdown export would read (`exportAudienceOf`) must agree, or it is
 *    refused too.
 * 2. The references are the page's answer for that view, read again when the page has none.
 *    `exportContent` is the one place the text and references the file is built from are chosen:
 *    a research bundle becomes one document in reading order (`exportSource`, ./bundle-export.ts),
 *    any other text stays as it is. A bundle that cannot be placed is refused like a customer
 *    filter refusal.
 * 3. The part set is `exportPartSet` of the references as the server resolves them (before the
 *    bundle's reading order renumbers them: the server compares the parts in document order),
 *    the `ws/` images included (DG-145). When it holds a part the
 *    person cannot read (`documentId` null: restricted, cycle, too deep, over budget), the person
 *    confirms first (`confirmRestricted`); Cancel exports nothing, and so does an Export when
 *    the page that asked is no longer shown (`stillShown`).
 * 4. The file is built (the zip, or the laid-out print), then the record is written
 *    (`createRecord`), and only then is the file handed over (the zip saved, the print dialog
 *    opened). A record that cannot be written hands over nothing.
 * 5. A 409 `export-parts-changed` (a part was republished meanwhile) re-reads the references
 *    once, builds again and records again. A second one, or any other failure, is an error.
 *
 * A customer export the filter refuses (`CustomerExportError`) writes no record and shows its
 * message; a print asked for while another runs (`PrintBusyError`) shows its message; an abort
 * hands over nothing and shows nothing.
 */
import {
  exportPartSet,
  type ExportPart,
} from "../../../server/managed/export-record-parts.mjs";
import { createStore } from "../../state/create-store";
import type { CreateExportRecordInput, ManagedClient } from "../client";
import { convertedChartMap, type ConvertedCharts } from "../converted-charts";
import { isManagedApiError, managedErrorMessage } from "../client";
import type {
  DocumentReferences,
  PublicationView,
  ResolvedEmbed,
  ResolvedImage,
  RevisionView,
} from "../document-embeds";
import { readFrontMatter } from "../document-front-matter";
import type { ConvertedChart } from "../guards";
import { linkedImage } from "../image-asset-page";
import type { ImageRequest } from "./attached-images";
import { exportSource } from "./bundle-export";
import { exportAudienceOf, type ExportAudience } from "./cover-fields";

/** The document export's strings, in one place (`conventions/i18n-strings`). */
export const DOCUMENT_EXPORT_LABELS = {
  pdf: "PDF",
  markdown: "Markdown (zip)",
  warningTitle: "Some parts cannot be shown",
  warningDescription:
    "Some parts of this document cannot be shown in the export. Each appears as a one-line note instead.",
  warningCancel: "Cancel",
  warningConfirm: "Export",
  failed: "Could not export the document",
  audience:
    "The front matter names an audience Atlas does not know. Set audience to internal or customer, then export again.",
  frontMatter:
    "The front matter cannot be read, so Atlas cannot tell who the export is for. Correct it, then export again.",
  partsChanged:
    "Parts of this document changed twice while it was exported. Try again.",
  failedDetail: "The export could not be prepared.",
} as const;

export type DocumentExportFormat = "pdf" | "markdown";

/** The two items the document page's Export menu offers, in order. */
export const DOCUMENT_EXPORT_ITEMS: readonly {
  format: DocumentExportFormat;
  label: string;
}[] = Object.freeze([
  { format: "pdf", label: DOCUMENT_EXPORT_LABELS.pdf },
  { format: "markdown", label: DOCUMENT_EXPORT_LABELS.markdown },
]);

/** The view the reader is looking at: a revision of the head, or a publication. */
export type ExportView =
  | { revisionId: string; partsView: RevisionView }
  | { publicationId: string; partsView: PublicationView };

/** What the Markdown workspace shows, for the bar's Export menu (`publishExportView`). */
export interface PublishedExportView {
  /** The page's managed path. */
  path: string;
  view: ExportView;
  /** The page's references answer for `view`; null while loading or after a failure. */
  references: DocumentReferences | null;
  /** The saved text the view shows (the head revision's, or the publication's). */
  text: string;
  /** DG-557: the converted charts of `text`; `liveExportDeps` draws them into the files. */
  convertedCharts?: ReadonlyMap<string, string>;
}

export interface DocumentExportSource extends Omit<
  PublishedExportView,
  "path"
> {
  documentId: string;
  /** The document's name: the cover's title when the front matter has none. */
  name: string;
  /** The document owner's display name, when known: the cover's author fallback. */
  ownerName?: string | null;
}

/** The text and references one export is built from. */
export interface ExportContent {
  text: string;
  references: DocumentReferences;
}

/**
 * The seam where the text and references of an export are chosen: a research bundle's export
 * (DG-141 step 10) is its parts in reading order as one document, for `audience`. Throws
 * `BundleExportError` (or the customer filter's `CustomerExportError`) when it cannot be built.
 */
export function exportContent(
  content: ExportContent,
  audience: ExportAudience,
): ExportContent {
  return exportSource(content, { audience });
}

export type AudienceRead =
  | { ok: true; audience: ExportAudience }
  | { ok: false; problem: "audience" | "front-matter" };

/**
 * The audience as the server reads it for the record; see the module comment (step 1). The
 * front matter is read with `readFrontMatter`, the browser's copy of the server's fence rules and
 * bounded YAML read (`document-front-matter.ts`).
 */
export function documentExportAudience(text: string): AudienceRead {
  const front = readFrontMatter(text);
  if (!front.ok) return { ok: false, problem: "front-matter" };
  const named = front.value?.audience;
  const audience: ExportAudience | null =
    named === undefined || named === null || named === "internal"
      ? "internal"
      : named === "customer"
        ? "customer"
        : null;
  if (audience === null) return { ok: false, problem: "audience" };
  // The print view and the Markdown export read the audience through `exportAudienceOf`.
  if (exportAudienceOf(front.value) !== audience)
    return { ok: false, problem: "front-matter" };
  return { ok: true, audience };
}

/** True when the part set holds a part the person cannot read (it prints as a one-line note). */
export function holdsUnreadablePart(parts: readonly ExportPart[]): boolean {
  return parts.some((part) => part.documentId === null);
}

/** The export record request for one rendered export (`createExportRecord`). */
export function exportRecordRequest(
  format: DocumentExportFormat,
  audience: ExportAudience,
  view: ExportView,
  parts: readonly ExportPart[],
): CreateExportRecordInput {
  return "publicationId" in view
    ? {
        format,
        audience,
        publicationId: view.publicationId,
        partsView: view.partsView,
        parts,
      }
    : {
        format,
        audience,
        revisionId: view.revisionId,
        partsView: view.partsView,
        parts,
      };
}

/** What one build is given: the chosen content and its audience. */
export interface ExportBuildInput extends ExportContent {
  audience: ExportAudience;
}

export interface DocumentExportDeps {
  /** The references of `view`, read again (none on the page yet, or after a 409). */
  readReferences(
    documentId: string,
    view: ExportView,
    signal?: AbortSignal,
  ): Promise<DocumentReferences>;
  /** Writes the export record; rejects with the server's error. */
  createRecord(
    documentId: string,
    input: CreateExportRecordInput,
  ): Promise<unknown>;
  /** The restricted-parts warning: resolves true to export, false to cancel. */
  confirmRestricted(): Promise<boolean>;
  /**
   * After the warning: whether the page the run started on is still shown. False cancels: the
   * person went to another page while the warning was open, and this run's text is not theirs
   * to hand over any more.
   */
  stillShown(): boolean;
  /** Runs once the export goes ahead (after the warning): the menu's "Exporting…". */
  started?(): void;
  /** Builds the Markdown zip from exactly `input`. */
  buildMarkdown(
    input: ExportBuildInput,
    signal?: AbortSignal,
  ): Promise<{ blob: Blob; fileName: string }>;
  /** Hands the zip over (`saveBlob`). */
  saveBlob(blob: Blob, fileName: string): void;
  /**
   * Lays out the print of exactly `input`, runs `beforePrint`, then opens the print dialog; a
   * rejected `beforePrint` opens no dialog and rejects with its error (`printDocument`).
   */
  print(
    input: ExportBuildInput,
    options: { beforePrint: () => Promise<void>; signal?: AbortSignal },
  ): Promise<void>;
}

export type DocumentExportOutcome =
  | { kind: "saved"; fileName: string }
  | { kind: "printed" }
  | { kind: "cancelled" }
  | { kind: "refused"; message: string }
  | { kind: "failed"; message: string };

const PARTS_CHANGED = "export-parts-changed";

function partsChanged(error: unknown): boolean {
  return isManagedApiError(error) && error.code === PARTS_CHANGED;
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (
    Boolean(signal?.aborted) ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function aborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted)
    throw new DOMException("The export was cancelled.", "AbortError");
}

/** A failure as the outcome the menu shows. */
function outcomeOf(
  error: unknown,
  signal: AbortSignal | undefined,
): DocumentExportOutcome {
  if (isAbort(error, signal)) return { kind: "cancelled" };
  if (
    error instanceof Error &&
    (error.name === "CustomerExportError" || error.name === "BundleExportError")
  )
    return { kind: "refused", message: error.message };
  if (error instanceof Error && error.name === "PrintBusyError")
    return { kind: "failed", message: error.message };
  if (partsChanged(error))
    return { kind: "failed", message: DOCUMENT_EXPORT_LABELS.partsChanged };
  if (isManagedApiError(error))
    return { kind: "failed", message: managedErrorMessage(error) };
  return { kind: "failed", message: DOCUMENT_EXPORT_LABELS.failedDetail };
}

/** Exports `source` as `format`; see the module comment for the order and the outcomes. */
export async function runDocumentExport(
  format: DocumentExportFormat,
  source: DocumentExportSource,
  deps: DocumentExportDeps,
  signal?: AbortSignal,
): Promise<DocumentExportOutcome> {
  const read = documentExportAudience(source.text);
  if (!read.ok)
    return {
      kind: "refused",
      message:
        read.problem === "audience"
          ? DOCUMENT_EXPORT_LABELS.audience
          : DOCUMENT_EXPORT_LABELS.frontMatter,
    };
  const { audience } = read;
  let references = source.references;
  let warned = false;
  let started = false;
  try {
    for (let attempt = 0; ; attempt += 1) {
      aborted(signal);
      if (!references || attempt > 0)
        references = await deps.readReferences(
          source.documentId,
          source.view,
          signal,
        );
      aborted(signal);
      const content = exportContent(
        { text: source.text, references },
        audience,
      );
      // The parts as the server resolves the document, in document order: its embeds and, DG-145,
      // its `ws/` images.
      const parts = exportPartSet(references, { audience });
      if (!warned && holdsUnreadablePart(parts)) {
        warned = true;
        if (!(await deps.confirmRestricted())) return { kind: "cancelled" };
        if (!deps.stillShown()) return { kind: "cancelled" };
      }
      if (!started) {
        started = true;
        deps.started?.();
      }
      const record = async () => {
        aborted(signal);
        await deps.createRecord(
          source.documentId,
          exportRecordRequest(format, audience, source.view, parts),
        );
        aborted(signal);
      };
      const build = { ...content, audience };
      try {
        if (format === "markdown") {
          const { blob, fileName } = await deps.buildMarkdown(build, signal);
          await record();
          deps.saveBlob(blob, fileName);
          return { kind: "saved", fileName };
        }
        await deps.print(build, { beforePrint: record, signal });
        return { kind: "printed" };
      } catch (error) {
        // One fresh attempt: the references again, the file again, the record again.
        if (attempt === 0 && partsChanged(error)) continue;
        throw error;
      }
    }
  } catch (error) {
    return outcomeOf(error, signal);
  }
}

// ── The page's view, for the bar ────────────────────────────────────────────────────────────

/** The view the Markdown workspace shows; the bar's Export menu reads it. */
export const exportViewStore = createStore<{
  shown: PublishedExportView | null;
}>({ shown: null });

/**
 * The workspace publishes what it shows; returns the function that withdraws it (only its own
 * entry: another page may already show its own).
 */
export function publishExportView(shown: PublishedExportView): () => void {
  exportViewStore.set({ shown });
  return () => {
    if (exportViewStore.get().shown === shown)
      exportViewStore.set({ shown: null });
  };
}

/** The export view of a references source (`ReferencesSource`) and the page's parts view. */
export function exportViewOf(
  source: { revisionId: string } | { publicationId: string } | undefined,
  view: PublicationView,
): ExportView | null {
  if (!source) return null;
  // A revision's references are always read live (`loadReferences`).
  return "publicationId" in source
    ? { publicationId: source.publicationId, partsView: view }
    : { revisionId: source.revisionId, partsView: "live" };
}

// ── The restricted-parts warning ────────────────────────────────────────────────────────────

let pending: { path: string; resolve: (go: boolean) => void } | null = null;

/**
 * Whether the warning is open, and for which page's export (`DocumentExportWarning` draws it
 * only on that page).
 */
export const exportWarningStore = createStore<{
  open: boolean;
  path: string | null;
}>({ open: false, path: null });

/**
 * Opens the warning for the export of the page at `path`; resolves with the person's choice. A
 * second ask cancels the first. The warning opens one task later, once the menu that asked has
 * closed, so the menu's own focus handling is done before the dialog takes focus.
 */
export function askRestrictedExport(path: string): Promise<boolean> {
  cancelRestrictedExport();
  return new Promise((resolve) => {
    const ask = { path, resolve };
    pending = ask;
    setTimeout(() => {
      if (pending === ask) exportWarningStore.set({ open: true, path });
    }, 0);
  });
}

/** The person chose Export (`true`) or Cancel, Escape or another dismissal (`false`). */
export function answerRestrictedExport(go: boolean): void {
  const ask = pending;
  pending = null;
  exportWarningStore.set({ open: false, path: null });
  ask?.resolve(go);
}

/**
 * Cancels the warning pending for the page at `path` (any page when omitted): that page has
 * closed or changed, so its export must not resume on another one.
 */
export function cancelRestrictedExport(path?: string): void {
  if (!pending || (path !== undefined && pending.path !== path)) return;
  answerRestrictedExport(false);
}

// ── The live dependencies ───────────────────────────────────────────────────────────────────

type ExportClient = Pick<
  ManagedClient,
  | "documentReferences"
  | "publicationReferences"
  | "createExportRecord"
  | "getRevision"
  | "getPublicationSnapshot"
  | "getDocument"
  | "revisionImages"
  | "publicationImages"
>;

export interface LiveExportEnv {
  client: ExportClient;
  saveBlob(blob: Blob, fileName: string): void;
  /** The catalog entries the person sees (`catalogService`), for catalog cards. */
  catalogEntries(): readonly unknown[];
  confirmRestricted(): Promise<boolean>;
  started?(): void;
  /** The page's managed path: after the warning the run goes ahead only while it is shown. */
  path: string;
  /** For the cover: the document's id, name and owner's display name. */
  documentId: string;
  name: string;
  ownerName?: string | null;
  view: ExportView;
  now?: () => Date;
}

const REFUSED = new Set(["not-found", "forbidden"]);

/**
 * A part's text, read as the person with exactly the table's ids (as the MCP flatten tool reads
 * it): undefined when the person may not read it; any other failure rejects. DG-557: `listed`
 * receives the converted charts that came with that text.
 */
function partReader(client: ExportClient, signal?: AbortSignal) {
  return async (
    target: {
      documentId: string;
      revisionId: string;
      publicationId?: string | null;
    },
    listed?: (charts: ConvertedCharts) => void,
  ): Promise<string | undefined> => {
    const answer = (text: {
      yaml: string;
      convertedCharts?: ConvertedChart[];
    }) => {
      if (text.convertedCharts)
        listed?.(convertedChartMap(text.convertedCharts));
      return text.yaml;
    };
    try {
      if (target.publicationId) {
        const read = await client.getPublicationSnapshot(
          target.publicationId,
          signal,
        );
        if (read.publication.documentId !== target.documentId) return undefined;
        return answer(read.snapshot.root);
      }
      const revision = await client.getRevision(
        target.documentId,
        target.revisionId,
        signal,
      );
      return answer(revision);
    } catch (error) {
      if (isManagedApiError(error) && REFUSED.has(error.code)) return undefined;
      throw error;
    }
  };
}

/**
 * DG-261: where the export fetches an Image asset document's picture (a project's logo) as the
 * person reads it: its publication when it has one, else its head revision, the version a reader
 * sees (as `pictureSourceOf` in profile-picture.tsx), and that version's one linked image. Null
 * when the document is not an Image asset, links no single image or cannot be read.
 */
export function imageAssetReader(client: ExportClient) {
  return async (
    documentId: string,
    signal?: AbortSignal,
  ): Promise<ImageRequest | null> => {
    try {
      const { value: document } = await client.getDocument(documentId, signal);
      if (document.kind !== "image") return null;
      const assets =
        document.publicationId !== null
          ? await client.publicationImages(document.publicationId, signal)
          : await client.revisionImages(
              document.id,
              document.headRevisionId,
              signal,
            );
      const image = linkedImage(assets);
      if (!image) return null;
      return {
        assetId: image.id,
        source:
          document.publicationId !== null
            ? { kind: "publication", publicationId: document.publicationId }
            : { kind: "document", revisionId: document.headRevisionId },
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
  };
}

type ImageReader = (
  documentId: string,
  signal?: AbortSignal,
) => Promise<ImageRequest | null>;

/**
 * DG-155: where the export fetches an Image asset's picture when the references resolved it
 * (`images`, the document's own and every include's, the first entry of a reference winning):
 * the version the page and the PDF draw and the export record lists. A published image comes from
 * its publication, a draft from its revision; a restricted, withdrawn or over-budget one has no
 * picture (null: the person may not read it, or the page draws none). A document the references
 * do not name (a project's logo) is read by `fallback`.
 */
export function referencedImageReader(
  references: Pick<DocumentReferences, "images" | "embeds"> | null,
  fallback: ImageReader,
): ImageReader {
  const entries = new Map<string, ResolvedImage>();
  const visit = (
    images: readonly ResolvedImage[] | undefined,
    embeds: readonly ResolvedEmbed[] | undefined,
  ) => {
    for (const entry of images ?? [])
      if (!entries.has(entry.reference)) entries.set(entry.reference, entry);
    for (const embed of embeds ?? [])
      if (embed.embeds) visit(embed.images, embed.embeds);
  };
  visit(references?.images, references?.embeds);
  return async (documentId, signal) => {
    const entry = entries.get(`ws/${documentId}`);
    if (!entry) return fallback(documentId, signal);
    if (!("image" in entry)) return null;
    if (entry.status === "published" && entry.target.publicationId)
      return {
        assetId: entry.image.assetId,
        source: {
          kind: "publication",
          publicationId: entry.target.publicationId,
        },
      };
    if (entry.status === "draft")
      return {
        assetId: entry.image.assetId,
        source: { kind: "document", revisionId: entry.target.revisionId },
      };
    return null;
  };
}

/** The dependencies `runDocumentExport` uses in the app (the menu's wiring). */
export function liveExportDeps(env: LiveExportEnv): DocumentExportDeps {
  const { client } = env;
  const exportDate = (env.now ?? (() => new Date()))();
  // DG-557: from the page's own published view, taken when the run is asked for.
  const shown = exportViewStore.get().shown;
  const convertedCharts =
    shown?.path === env.path ? shown.convertedCharts : undefined;
  // The publication's number: the cover's version when the front matter has none.
  const publicationNumber = async (signal?: AbortSignal) =>
    "publicationId" in env.view
      ? (await client.getPublicationSnapshot(env.view.publicationId, signal))
          .publication.number
      : null;
  return {
    readReferences: (documentId, view, signal) =>
      "publicationId" in view
        ? client.publicationReferences(
            view.publicationId,
            view.partsView,
            signal,
          )
        : client.documentReferences(
            documentId,
            view.revisionId,
            view.partsView,
            signal,
          ),
    createRecord: (documentId, input) =>
      client.createExportRecord(documentId, input),
    confirmRestricted: env.confirmRestricted,
    stillShown: () => exportViewStore.get().shown?.path === env.path,
    started: env.started,
    saveBlob: env.saveBlob,
    buildMarkdown: async (input, signal) => {
      const [
        { planFlatten, catalogLookup },
        { planConverted },
        markdown,
        cover,
        images,
        front,
      ] = await Promise.all([
        import("../../../server/managed/document-flatten.mjs"),
        import("./converted-export"),
        import("./markdown-export"),
        import("./cover-fields"),
        import("../document-asset-images-extension"),
        import("../document-front-matter"),
      ]);
      const { plan, read } = await planConverted({
        charts: convertedCharts,
        read: partReader(client, signal),
        plan: (lists) =>
          planFlatten(input.text, input.references, {
            ...lists,
            documentId: env.documentId,
          }),
      });
      const fields = cover.coverFields({
        frontMatter: front.readFrontMatter(input.text).value,
        name: env.name,
        ownerName: env.ownerName,
        publicationNumber: await publicationNumber(signal),
        exportDate,
      });
      return markdown.buildMarkdownExport({
        plan,
        audience: input.audience,
        read,
        readCatalog: async () => catalogLookup(env.catalogEntries()),
        imageSource: images.assetSourceOf(input.references),
        resolveImage: referencedImageReader(
          input.references,
          imageAssetReader(client),
        ),
        cover: {
          title: fields.title,
          customer: fields.customer,
          author: fields.author,
          version: fields.version,
          date: exportDate,
        },
        exportedAt: exportDate,
        signal,
      });
    },
    print: async (input, { beforePrint, signal }) => {
      const [{ printDocument }, images] = await Promise.all([
        import("./print-document"),
        import("../document-asset-images-extension"),
      ]);
      await printDocument({
        text: input.text,
        name: env.name,
        references: input.references,
        images: images.assetSourceOf(input.references),
        convertedCharts,
        ownerName: env.ownerName,
        publicationNumber: await publicationNumber(signal),
        exportDate,
        signal,
        beforePrint,
        // DG-326: the exported publication's approval record, else the document's current one.
        approval:
          "publicationId" in env.view
            ? { publicationId: env.view.publicationId }
            : { documentId: env.documentId },
      });
    },
  };
}
