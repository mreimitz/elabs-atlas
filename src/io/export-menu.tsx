/**
 * DG-17 — the top bar's Export menu: PNG at 1×, 2× or 3×, SVG, and Copy as PNG, with an
 * option to leave the canvas colour out. One toast follows each export from "Exporting…"
 * to its result. The compact top bar shows the same items as a submenu of its options
 * menu (`ExportMenuItems`); on a phone, where a submenu fits on neither side of the menu,
 * as a labelled group inside it.
 *
 * DG-141 step 7: on a hosted Markdown document (`document`, its managed path) the same menu and
 * submenu offer the document's own exports instead, "PDF" and "Markdown (zip)", with the
 * restricted-parts warning before either; what they do is `runDocumentExport`
 * (`src/managed/document-export/export-actions.ts`), tested without React.
 *
 * DG-226 (owner decision 2026-11-20): on a hosted story (`story`, its id) the menu and submenu
 * offer "PDF…", which asks which route to print (`StoryPdfDialog`,
 * src/story-player/export/story-pdf-dialog.tsx).
 *
 * DG-560: on a hosted chart being read (`chart`, its managed path) they offer the chart's files
 * (`src/managed/charts/chart-export-menu.tsx`).
 *
 * DG-542: on a hosted whiteboard being read (`whiteboard`, its managed path) they open the
 * "Export whiteboard" dialog (`src/whiteboard/export/board-export-menu.tsx`).
 *
 * DG-58: a hosted diagram's PNG, SVG, sheets, interactive page and Copy as PNG carry their
 * source, revision, version and export time in the file's metadata, and each is recorded on the
 * server without waiting (`src/managed/diagram-download.ts`).
 */
import {
  TableDownloadButton,
  TableDownloadMenuItem,
  type TableDownloadTarget,
} from "../managed/table-download/download-button";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  Copy,
  FileArchive,
  FileCode,
  FileText,
  ImageDown,
  Download,
  Layers,
} from "lucide-react";
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import {
  openStoryPdfDialog,
  StoryPdfDialog,
  storyPdfTrigger,
} from "../story-player/export/story-pdf-dialog";
import { STORY_PDF_LABELS } from "../story-player/export/story-pdf";
import { useEditorVisibility } from "../shell/editor-visibility";
import { focusSoon } from "../shell/focus";
import { WithTooltip } from "../shell/with-tooltip";
import { createStore } from "../state/create-store";
import { diagramKind } from "../spec/dialect/types";
import { diagramStore, useDiagram } from "../state/diagram-store";
import {
  estimateMeasure,
  layoutSequenceScene,
} from "../layout/families/sequence"; // DG-92 S4a2
import {
  currentSequenceLens,
  useEffectiveSequenceLens,
} from "../shell/sequence-lens-store";
import {
  canvasDrawn,
  pictureFileName,
  pictureOfCanvas,
  pngBlob,
  saveBlob,
  svgBlob,
  type Picture,
  type PictureScale,
} from "./export";
import { stampPngBlob, stampSvg } from "./download-stamp";
import { EXPORTING, reported as reportedAs } from "./export-report";
import { catalogService } from "../catalog/catalog-service";
import {
  diagramDownload,
  recordDiagramDownload,
  type DiagramDownload,
  type DiagramDownloadFormat,
} from "../managed/diagram-download";
import {
  ChartExportMenu,
  ChartExportMenuItems,
} from "../managed/charts/chart-export-menu";
import {
  managedDocumentStore,
  useShownManagedDocument,
} from "../managed/document-store";
import { useManagedSession } from "../managed/session";
import {
  BoardExportButton,
  BoardExportMenuItem,
} from "../whiteboard/export/board-export-menu";
import { managedClient } from "../managed/store";
import {
  DOCUMENT_EXPORT_ITEMS,
  DOCUMENT_EXPORT_LABELS,
  answerRestrictedExport,
  askRestrictedExport,
  cancelRestrictedExport,
  exportViewStore,
  exportWarningStore,
  liveExportDeps,
  runDocumentExport,
  type DocumentExportFormat,
  type DocumentExportSource,
} from "../managed/document-export/export-actions";
import { wording } from "../pack/wording";
import { framesLeftOutText } from "../viewer/figure-frames";

/**
 * n9: a `graph` with zero nodes (the "Nothing to draw yet" empty document) is as undrawable
 * as no graph at all — both disable Export the same way `canvas-pane.tsx` disables Edit's
 * neighbour, Present (`interaction-controls.tsx`).
 */
function useHasGraph(): boolean {
  return useDiagram((s) => (s.drawn.graph?.nodes.length ?? 0) > 0);
}

const ERD_PRIVACY = wording(
  "erd.exportPrivacy",
  "Notes, metrics and table source paths are excluded.",
);

/** The menu's strings, in one place (`conventions/i18n-strings`). */
const EXPORT_LABELS = {
  export: "Export",
  // DG-164 S1 (owner decision 2026-12-19): the items in two groups, a picture and a page.
  picture: "Picture",
  page: "Page",
  png: (scale: PictureScale) => `PNG ${scale}×`,
  svg: "SVG",
  copyPng: "Copy as PNG",
  publish: "Interactive HTML",
  offline: "One offline, read-only file. Notes and metrics are excluded.",
  privacy: "Notes and metrics are excluded.",
  // DG-92 (owner decision 2026-10-04): a sequence diagram publishes its notes, part of its picture.
  sequenceOffline:
    "One offline, read-only file. Its notes are part of the picture and stay; private metadata is excluded.",
  sequencePrivacy:
    "Notes stay in a sequence diagram; private metadata is excluded.",
  // DG-92 S4a2: a long sequence is cut into sheets between rows; each exports as its own file.
  sheetPng: (count: number) => `PNG, one file per sheet (${count})`,
  sheetSvg: (count: number) => `SVG, one file per sheet (${count})`,
  sheetsSaved: (count: number) => `Saved ${count} sheets`,
  sheetsDetail:
    "Each sheet repeats the title block and the participant headers; text keeps its size on screen.",
  // DG-95 E5: a data model also leaves out each table's source (a file path or connection); the
  // organization pack may name the source paths its way (wording `erd.exportPrivacy`).
  erdOffline: `One offline, read-only file. ${ERD_PRIVACY}`,
  erdPrivacy: ERD_PRIVACY,
  transparent: "Transparent background",
  exporting: EXPORTING,
  saved: (name: string) => `Saved ${name}`,
  copied: "Picture copied",
  pixels: (width: number, height: number) => `${width} × ${height} px`,
  svgDetail:
    "Opens in any browser; slide tools draw it blank, so use PNG for slides.",
  failed: "Could not export the diagram",
} as const;

const SCALES: readonly PictureScale[] = [1, 2, 3];

/** A group's name in the diagram's Export menu (DG-164 S1): small and quiet, not an item. */
const GROUP_LABEL = "text-caption font-normal text-muted-foreground";

/** Copy as PNG draws at this scale: sharp on a slide, small enough to paste anywhere. */
const COPY_SCALE: PictureScale = 2;

/** One toast per export, as a chart's (`export-report.ts`). */
function reported<T>(
  work: Promise<T>,
  success: (result: T) => { message: string; description?: string },
) {
  return reportedAs(work, EXPORT_LABELS.failed, success);
}

/** "Transparent background": one choice for both bars, kept until the page reloads. */
const exportOptions = createStore({ transparent: false });

function useTransparent(): boolean {
  return useSyncExternalStore(
    exportOptions.subscribe,
    () => exportOptions.get().transparent,
  );
}

function title() {
  return diagramStore.get().compiled.ast?.title;
}

function kind() {
  return diagramKind(diagramStore.get().compiled.ast); // DG-91 D3
}

function picture() {
  return canvasDrawn().then(() =>
    pictureOfCanvas(title(), {
      transparent: exportOptions.get().transparent,
      kind: kind(),
    }),
  );
}

/**
 * DG-58: the hosted diagram a download comes from, taken at the click (a page change while it
 * runs does not change it); `null` off a hosted diagram.
 */
function currentDownload(): DiagramDownload | null {
  return diagramDownload(
    managedDocumentStore.get().shown,
    window.location,
    new Date(),
  );
}

/** Records a saved download; the file is already the person's, whatever the record does. */
function recordDownload(
  download: DiagramDownload | null,
  format: DiagramDownloadFormat,
) {
  if (!download) return;
  try {
    recordDiagramDownload(managedClient(), download, format);
  } catch {
    // No client: nothing to record into.
  }
}

function stampedPng(blob: Blob, download: DiagramDownload | null) {
  return download ? stampPngBlob(blob, download.stamp) : Promise.resolve(blob);
}

function stampedSvg(picture: Picture, download: DiagramDownload | null) {
  return svgBlob(
    download
      ? { ...picture, svg: stampSvg(picture.svg, download.stamp) }
      : picture,
  );
}

function savePng(scale: PictureScale) {
  const name = pictureFileName(title(), "png");
  const download = currentDownload();
  const png = picture().then((p) => pngBlob(p, scale));
  void reported(
    png.then(async (r) => {
      saveBlob(await stampedPng(r.blob, download), name);
      recordDownload(download, "png");
      return r;
    }),
    (r) => ({
      message: EXPORT_LABELS.saved(name),
      description: EXPORT_LABELS.pixels(r.width, r.height),
    }),
  );
}

function saveSvg() {
  const name = pictureFileName(title(), "svg");
  const download = currentDownload();
  void reported(
    picture().then((p) => {
      saveBlob(stampedSvg(p, download), name);
      recordDownload(download, "svg");
    }),
    () => ({
      message: EXPORT_LABELS.saved(name),
      description: EXPORT_LABELS.svgDetail,
    }),
  );
}

/**
 * DG-92 S4a2: the sheets of the sequence on the canvas, from the same layout the canvas ran
 * (same lens, same text measure), so the files match what is drawn. `null` off a sequence.
 */
function sequenceSheets() {
  const drawn = diagramStore.get().drawn;
  if (diagramKind(drawn.ast) !== "sequence" || !drawn.graph) return null;
  return layoutSequenceScene(drawn.graph, currentSequenceLens());
}

/** One file per sheet; a sequence that fits one sheet saves the one whole picture, as always. */
function saveSheets(format: "png" | "svg") {
  const download = currentDownload();
  const run = async () => {
    await canvasDrawn();
    const layout = sequenceSheets();
    const count = layout?.sheets.length ?? 1;
    let last = "";
    for (let index = 0; index < count; index++) {
      const picture = await pictureOfCanvas(title(), {
        transparent: exportOptions.get().transparent,
        kind: kind(),
        ...(layout && count > 1 ? { sheet: { index, layout } } : {}),
      });
      const name = pictureFileName(
        title(),
        format,
        count > 1 ? { index, count } : undefined,
      );
      last = name;
      saveBlob(
        format === "svg"
          ? stampedSvg(picture, download)
          : await stampedPng(
              (await pngBlob(picture, COPY_SCALE)).blob,
              download,
            ),
        name,
      );
    }
    recordDownload(download, format);
    return { count, last };
  };
  void reported(run(), ({ count, last }) => ({
    message:
      count > 1 ? EXPORT_LABELS.sheetsSaved(count) : EXPORT_LABELS.saved(last),
    description: count > 1 ? EXPORT_LABELS.sheetsDetail : undefined,
  }));
}

function publishHtml() {
  const download = currentDownload();
  void reported(
    import("./publish")
      .then(({ publishDiagram }) => publishDiagram({ stamp: download?.stamp }))
      .then((result) => {
        recordDownload(download, "html");
        return result;
      }),
    (result) => {
      const offline =
        kind() === "sequence"
          ? EXPORT_LABELS.sequenceOffline
          : kind() === "erd"
            ? EXPORT_LABELS.erdOffline
            : EXPORT_LABELS.offline;
      // DG-476 slice 3: the figure frames left out of the page, counted with their reasons.
      const leftOut = framesLeftOutText(result.framesLeftOut);
      return {
        message: EXPORT_LABELS.saved(result.name),
        description: leftOut ? `${offline} ${leftOut}` : offline,
      };
    },
  );
}

function copyPng() {
  const download = currentDownload();
  const png = picture().then((p) => pngBlob(p, COPY_SCALE));
  // The item is built now, inside the click, with a promise for its data: Safari
  // accepts a clipboard write only while the gesture is still running.
  const item = new ClipboardItem({
    "image/png": png.then((r) => stampedPng(r.blob, download)),
  });
  void reported(
    navigator.clipboard.write([item]).then(() => {
      recordDownload(download, "png");
      return png;
    }),
    (r) => ({
      message: EXPORT_LABELS.copied,
      description: EXPORT_LABELS.pixels(r.width, r.height),
    }),
  );
}

/** Nothing to do before an export: the canvas is on screen. */
const NOTHING = () => {};

/**
 * The export items, in the wide bar's menu, the compact bar's submenu or the phone's group.
 * `disabled`: nothing is drawn (the group has no trigger that could carry it).
 * `showCanvas`: runs first, inside the click — the phone's Editor tab opens the Canvas tab,
 * and the export waits for it to draw (`canvasDrawn`).
 */
function ExportItems({
  disabled = false,
  showCanvas = NOTHING,
}: {
  disabled?: boolean;
  showCanvas?: () => void;
}) {
  const transparent = useTransparent();
  const sequence = useDiagram((s) => diagramKind(s.drawn.ast) === "sequence"); // DG-92
  const erd = useDiagram((s) => diagramKind(s.drawn.ast) === "erd"); // DG-95 E5
  const graph = useDiagram((s) => s.drawn.graph);
  const lens = useEffectiveSequenceLens();
  // The count the menu names comes from the estimate; the export recounts with the browser's
  // own text widths, so a sequence on the edge of a break may save one sheet fewer.
  const sheets = useMemo(
    () =>
      sequence && graph
        ? layoutSequenceScene(graph, lens, estimateMeasure).sheets.length
        : 1,
    [sequence, graph, lens],
  );
  const canCopy =
    typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
  const withCanvas = (run: () => void) => () => {
    showCanvas();
    run();
  };
  return (
    <>
      {/* DG-164 S1: a picture first (its files, the clipboard and its background), then the
          interactive page with its privacy note. */}
      <DropdownMenuLabel className={GROUP_LABEL}>
        {EXPORT_LABELS.picture}
      </DropdownMenuLabel>
      {SCALES.map((scale) => (
        <DropdownMenuItem
          key={scale}
          disabled={disabled}
          onSelect={withCanvas(() => savePng(scale))}
        >
          <ImageDown aria-hidden="true" />
          {EXPORT_LABELS.png(scale)}
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem disabled={disabled} onSelect={withCanvas(saveSvg)}>
        <FileCode aria-hidden="true" />
        {EXPORT_LABELS.svg}
      </DropdownMenuItem>
      {sheets > 1 ? (
        <>
          <DropdownMenuItem
            disabled={disabled}
            onSelect={withCanvas(() => saveSheets("png"))}
          >
            <Layers aria-hidden="true" />
            {EXPORT_LABELS.sheetPng(sheets)}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled}
            onSelect={withCanvas(() => saveSheets("svg"))}
          >
            <Layers aria-hidden="true" />
            {EXPORT_LABELS.sheetSvg(sheets)}
          </DropdownMenuItem>
        </>
      ) : null}
      <DropdownMenuItem
        disabled={disabled || !canCopy}
        onSelect={withCanvas(copyPng)}
      >
        <Copy aria-hidden="true" />
        {EXPORT_LABELS.copyPng}
      </DropdownMenuItem>
      <DropdownMenuCheckboxItem
        checked={transparent}
        onCheckedChange={(checked) =>
          exportOptions.set({ transparent: checked === true })
        }
        // An option, not an action: the menu stays open.
        onSelect={(event) => event.preventDefault()}
      >
        {EXPORT_LABELS.transparent}
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className={GROUP_LABEL}>
        {EXPORT_LABELS.page}
      </DropdownMenuLabel>
      <DropdownMenuItem disabled={disabled} onSelect={publishHtml}>
        <FileCode aria-hidden="true" />
        {EXPORT_LABELS.publish}
      </DropdownMenuItem>
      <DropdownMenuLabel className="max-w-64 whitespace-normal text-muted-foreground">
        {sequence
          ? EXPORT_LABELS.sequencePrivacy
          : erd
            ? EXPORT_LABELS.erdPrivacy
            : EXPORT_LABELS.privacy}
      </DropdownMenuLabel>
    </>
  );
}

/** DG-141 step 7: one document export, from its first toast to its result. */
async function exportDocument(
  format: DocumentExportFormat,
  source: DocumentExportSource,
  path: string,
): Promise<void> {
  let id: string | number | undefined;
  const deps = liveExportDeps({
    client: managedClient(),
    saveBlob,
    catalogEntries: () => [...catalogService.state().entries.values()],
    confirmRestricted: () => askRestrictedExport(path),
    path,
    started: () => {
      id = toast.loading(EXPORT_LABELS.exporting);
    },
    documentId: source.documentId,
    name: source.name,
    ownerName: source.ownerName,
    view: source.view,
  });
  const outcome = await runDocumentExport(format, source, deps);
  if (outcome.kind === "saved")
    toast.success(EXPORT_LABELS.saved(outcome.fileName), { id });
  else if (outcome.kind === "refused" || outcome.kind === "failed")
    toast.error(DOCUMENT_EXPORT_LABELS.failed, {
      id,
      description: outcome.message,
    });
  // The print dialog was the result; a cancel shows nothing.
  else if (id !== undefined) toast.dismiss(id);
}

function shownExportView() {
  return exportViewStore.get().shown;
}

/**
 * What the document page shows, as an export source: null until its Markdown workspace has
 * published the view (`publishExportView`) for this path.
 */
function useDocumentExportSource(path: string): DocumentExportSource | null {
  const shown = useSyncExternalStore(
    exportViewStore.subscribe,
    shownExportView,
    shownExportView,
  );
  const document = useShownManagedDocument(path)?.document;
  const subject = useManagedSession()?.subject;
  if (!shown || shown.path !== path || !document) return null;
  return {
    documentId: document.id,
    name: document.title,
    ownerName:
      subject && subject.id === document.ownerId ? subject.displayName : null,
    view: shown.view,
    references: shown.references,
    text: shown.text,
  };
}

/** The document's export items: "PDF" and "Markdown (zip)". */
function DocumentExportItems({
  path,
  source,
}: {
  path: string;
  source: DocumentExportSource | null;
}) {
  return (
    <>
      {DOCUMENT_EXPORT_ITEMS.map(({ format, label }) => (
        <DropdownMenuItem
          key={format}
          disabled={source === null}
          onSelect={() => {
            if (source) void exportDocument(format, source, path);
          }}
        >
          {format === "pdf" ? (
            <FileText aria-hidden="true" />
          ) : (
            <FileArchive aria-hidden="true" />
          )}
          {label}
        </DropdownMenuItem>
      ))}
    </>
  );
}

/**
 * The control that opens the document's exports: the wide bar's Export button, or the compact
 * bar's options menu (top-bar.tsx). Set by its ref.
 */
let exportTrigger: HTMLElement | null = null;

/** The ref of the control that opens the document's exports; the warning returns focus there. */
export function documentExportTrigger(node: HTMLElement | null): void {
  exportTrigger = node;
}

/**
 * Closes the warning with the person's choice and returns focus to the control that opened the
 * export. P4: library gap — ui's ConfirmDialog has no trigger, so it closes onto `<body>`
 * (harvest inventory H-24, docs/findings/DG-22-shell-v2.md §10).
 */
export function closeDocumentExportWarning(go: boolean): void {
  if (!exportWarningStore.get().open) return;
  answerRestrictedExport(go);
  focusSoon(() => exportTrigger);
}

function exportWarningFor() {
  const { open, path } = exportWarningStore.get();
  return open ? path : null;
}

/**
 * The restricted-parts warning (`askRestrictedExport`) of this page's export; outside the menu,
 * which closes first. Another page's warning never shows here.
 */
function DocumentExportWarning({ path }: { path: string }) {
  const open =
    useSyncExternalStore(
      exportWarningStore.subscribe,
      exportWarningFor,
      exportWarningFor,
    ) === path;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeDocumentExportWarning(false);
      }}
      title={DOCUMENT_EXPORT_LABELS.warningTitle}
      description={DOCUMENT_EXPORT_LABELS.warningDescription}
      cancelLabel={DOCUMENT_EXPORT_LABELS.warningCancel}
      confirmLabel={DOCUMENT_EXPORT_LABELS.warningConfirm}
      onCancel={() => closeDocumentExportWarning(false)}
      onConfirm={() => closeDocumentExportWarning(true)}
    />
  );
}

/** The wide bar's Export menu on a hosted Markdown document, and its warning. */
function DocumentExportMenu({
  path,
  compact,
}: {
  path: string;
  compact: boolean;
}) {
  const source = useDocumentExportSource(path);
  // Leaving the page, or going to another document, cancels its pending warning: the export
  // never resumes with this page's text (`stillShown` refuses it too).
  useEffect(() => () => cancelRestrictedExport(path), [path]);
  // The compact bar's items are in its options menu; the warning stays mounted here.
  if (compact) return <DocumentExportWarning path={path} />;
  return (
    <>
      <DropdownMenu>
        <WithTooltip label={EXPORT_LABELS.export}>
          <DropdownMenuTrigger asChild>
            {/* Owner walk-through 2026-10-19: the download glyph (the share arrow read as
                "share"). DG-454: a bare icon, as the story's and the diagram's Export; its
                name is in the tooltip. */}
            <Button
              ref={documentExportTrigger}
              variant="ghost"
              size="icon-sm"
              disabled={!source}
              aria-label={EXPORT_LABELS.export}
            >
              <Download aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </WithTooltip>
        <DropdownMenuContent align="end">
          <DocumentExportItems path={path} source={source} />
        </DropdownMenuContent>
      </DropdownMenu>
      <DocumentExportWarning path={path} />
    </>
  );
}

/** DG-226: a story's one export, "PDF…", which opens the route dialog. */
function StoryExportItem({ story }: { story: string }) {
  return (
    <DropdownMenuItem
      data-slot="story-pdf-item"
      onSelect={() => openStoryPdfDialog(story)}
    >
      <FileText aria-hidden="true" />
      {STORY_PDF_LABELS.menuItem}
    </DropdownMenuItem>
  );
}

/** The wide bar's Export menu on a hosted story (read only: Edit has none), and its route dialog. */
function StoryExportMenu({
  story,
  compact,
}: {
  story: string;
  compact: boolean;
}) {
  // The compact bar's item is in its options menu; the dialog stays mounted here.
  if (compact) return <StoryPdfDialog />;
  return (
    <>
      <DropdownMenu>
        <WithTooltip label={EXPORT_LABELS.export}>
          <DropdownMenuTrigger asChild>
            {/* DG-411 target-01: a bare download icon; its name is in the tooltip. */}
            <Button
              ref={storyPdfTrigger}
              variant="ghost"
              size="icon-sm"
              data-slot="story-export"
              aria-label={EXPORT_LABELS.export}
            >
              <Download aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </WithTooltip>
        <DropdownMenuContent align="end">
          <StoryExportItem story={story} />
        </DropdownMenuContent>
      </DropdownMenu>
      <StoryPdfDialog />
    </>
  );
}

export interface ExportMenuProps {
  /** The compact top bar: nothing here; the items are in its options menu. */
  compact: boolean;
  /** DG-141 step 7: a hosted Markdown document's path: the document's exports instead. */
  document?: string;
  /** DG-226: a hosted story's id: its PDF export instead. */
  story?: string;
  /** DG-560: a hosted chart's path, while it is read: its files instead. */
  chart?: string;
  /** DG-542: a hosted whiteboard's path, while it is read: its export dialog instead. */
  whiteboard?: string;
  /** DG-591: a hosted table or workbook: its download window instead. */
  table?: TableDownloadTarget;
}

export function ExportMenu({
  compact,
  document,
  story,
  chart,
  whiteboard,
  table,
}: ExportMenuProps) {
  if (table !== undefined)
    return <TableDownloadButton target={table} compact={compact} />;
  if (whiteboard !== undefined)
    return compact ? null : <BoardExportButton path={whiteboard} />;
  if (chart !== undefined)
    return compact ? null : <ChartExportMenu path={chart} />;
  if (document !== undefined)
    return <DocumentExportMenu path={document} compact={compact} />;
  if (story !== undefined)
    return <StoryExportMenu story={story} compact={compact} />;
  return <DiagramExportMenu compact={compact} />;
}

function DiagramExportMenu({ compact }: { compact: boolean }) {
  const drawn = useHasGraph();
  if (compact) return null;
  return (
    <DropdownMenu>
      <WithTooltip
        label={
          drawn
            ? EXPORT_LABELS.export
            : "Export becomes available when a diagram is shown. Stories can be presented from Atlas."
        }
      >
        <span
          tabIndex={drawn ? undefined : 0}
          className="inline-flex focus-ring"
          aria-label={
            drawn
              ? undefined
              : "Export unavailable. Export becomes available when a diagram is shown. Stories can be presented from Atlas."
          }
        >
          <DropdownMenuTrigger asChild>
            {/* DG-454: the one Export of every asset bar, a bare download icon (owner
                walk-through 2026-10-19: the share arrow read as "share"). */}
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={!drawn}
              aria-label={EXPORT_LABELS.export}
            >
              <Download aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </span>
      </WithTooltip>
      <DropdownMenuContent align="end">
        <ExportItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The compact top bar's Export entries, inside its options menu (top-bar.tsx): a submenu,
 * or on a phone a labelled group, since a submenu there fits on neither side of the menu
 * and was cut at the screen edge (wave-3 review F10).
 * P4: library gap — ui's sub-menu cannot open inline (docs/findings/DG-17-export.md §11).
 * DG-141 step 7: `document`, a hosted Markdown document's path, offers its exports instead.
 */
export function ExportMenuItems({
  document,
  story,
  chart,
  whiteboard,
  table,
}: {
  document?: string;
  story?: string;
  chart?: string;
  whiteboard?: string;
  table?: TableDownloadTarget;
} = {}) {
  if (table !== undefined) return <TableDownloadMenuItem target={table} />;
  if (whiteboard !== undefined)
    return <BoardExportMenuItem path={whiteboard} />;
  if (chart !== undefined) return <ChartExportMenuItems path={chart} />;
  if (document !== undefined)
    return <DocumentExportMenuItems path={document} />;
  if (story !== undefined) return <StoryExportMenuItems story={story} />;
  return <DiagramExportMenuItems />;
}

/** The compact bar's story export: the same submenu, or the phone's labelled group. */
function StoryExportMenuItems({ story }: { story: string }) {
  const phone = useIsMobile();
  if (phone) {
    return (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{EXPORT_LABELS.export}</DropdownMenuLabel>
        <DropdownMenuGroup aria-label={EXPORT_LABELS.export}>
          <StoryExportItem story={story} />
        </DropdownMenuGroup>
      </>
    );
  }
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger inset>
          {EXPORT_LABELS.export}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent collisionPadding={8}>
          <StoryExportItem story={story} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

/** The compact bar's document exports: the same submenu, or the phone's labelled group. */
function DocumentExportMenuItems({ path }: { path: string }) {
  const source = useDocumentExportSource(path);
  const phone = useIsMobile();
  if (phone) {
    return (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{EXPORT_LABELS.export}</DropdownMenuLabel>
        <DropdownMenuGroup aria-label={EXPORT_LABELS.export}>
          <DocumentExportItems path={path} source={source} />
        </DropdownMenuGroup>
      </>
    );
  }
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger inset disabled={!source}>
          {EXPORT_LABELS.export}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent collisionPadding={8}>
          <DocumentExportItems path={path} source={source} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

function DiagramExportMenuItems() {
  const drawn = useHasGraph();
  const phone = useIsMobile();
  const visibility = useEditorVisibility();
  if (phone) {
    return (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{EXPORT_LABELS.export}</DropdownMenuLabel>
        <DropdownMenuGroup aria-label={EXPORT_LABELS.export}>
          <ExportItems
            disabled={!drawn}
            // The Editor tab does not mount the canvas (app.tsx `PhoneWorkspace`).
            showCanvas={() => visibility?.setCanvasOnly(true)}
          />
        </DropdownMenuGroup>
      </>
    );
  }
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        {/* P4: library gap — no icon: ui's sub-trigger does not size one
            (docs/findings/DG-17-export.md §9). `inset` lines its text up with the
            icon, radio and checkbox items' (wave-3 review m3). */}
        <DropdownMenuSubTrigger inset disabled={!drawn}>
          {EXPORT_LABELS.export}
        </DropdownMenuSubTrigger>
        {/* The same 8 px margin from the window's edges as the options menu. */}
        <DropdownMenuSubContent collisionPadding={8}>
          <ExportItems />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
