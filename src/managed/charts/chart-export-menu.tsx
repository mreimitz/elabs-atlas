/**
 * DG-560: the Export menu of a chart being read, in the place every asset's has: how wide and in
 * which theme the chart is drawn, then the files. A file is always the saved revision, or the
 * publication, on screen; a chart in Edit offers none, as a story does (DG-411). The drawing
 * itself (`chart-export.tsx`) loads when an export starts.
 */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import {
  Copy,
  Download,
  FileCode,
  FileSpreadsheet,
  FileText,
  ImageDown,
} from "lucide-react";
import { useId, useMemo, useSyncExternalStore } from "react";
import { useChartReader } from "../../chart/chart-editor-bar";
import type { SheetWidth } from "../../chart/chart-sheet-model.mjs";
import { downloadNote } from "../../chart/chart-unloaded";
import { stampHtml, stampPngBlob, stampSvg } from "../../io/download-stamp";
import {
  pictureFileName,
  pngBlob,
  saveBlob,
  svgBlob,
  type PictureScale,
} from "../../io/element-picture";
import { EXPORTING, reported, reportFailure } from "../../io/export-report";
import { organizationName, organizationShortName } from "../../pack/wording";
import { readChart } from "../../spec/chart-source.mjs";
import { WithTooltip } from "../../shell/with-tooltip";
import { createStore } from "../../state/create-store";
import { themeName, type ColourScheme } from "../../themes/app-theme";
import {
  diagramDownload,
  recordDiagramDownload,
  type DiagramDownload,
  type DiagramDownloadFormat,
} from "../diagram-download";
import {
  managedDocumentStore,
  useShownManagedDocument,
  type ShownManagedDocument,
} from "../document-store";
import { managedClient } from "../store";
import type { ChartLook } from "./chart-export";

export const CHART_EXPORT_LABELS = {
  export: "Export",
  width: "Width",
  theme: "Theme",
  png: "PNG",
  svg: "SVG",
  pdf: "PDF",
  html: "Interactive HTML",
  copy: "Copy as PNG",
  data: "Data (CSV)",
  saved: (name: string) => `Saved ${name}`,
  copied: "Picture copied",
  pixels: (width: number, height: number) => `${width} × ${height} px`,
  svgDetail:
    "Opens in any browser; slide tools draw it blank, so use PNG for slides.",
  htmlDetail: "One offline file with the chart, its steps and its data.",
  failed: "Could not export the chart",
} as const;

const WIDTHS: readonly (readonly [SheetWidth, string])[] = [
  ["full", "Full page"],
  ["column", "Text column"],
  ["phone", "Phone"],
];
const THEMES: readonly (readonly [ColourScheme, string])[] = [
  ["light", "Light"],
  ["dark", "Dark"],
];

/** Sharp on a slide and in print, small enough to paste anywhere. */
const SCALE: PictureScale = 2;

/** The choices, kept until the page reloads. Without a chosen theme: the one on screen. */
const chartExportOptions = createStore<{
  width: SheetWidth;
  theme: ColourScheme | null;
}>({ width: "full", theme: null });

const lookOf = ({
  width,
  theme,
}: ReturnType<typeof chartExportOptions.get>): ChartLook => ({
  width,
  theme: theme ?? (resolveThemeIsDark() ? "dark" : "light"),
});

/** What an export takes at the click: a page change while it runs does not change it. */
interface ChartExport {
  readonly text: string;
  readonly title: string;
  readonly look: ChartLook;
  readonly download: DiagramDownload | null;
}

function currentExport(path: string): ChartExport | null {
  const shown = managedDocumentStore.get().shown;
  if (!shown || shown.path !== path || !shown.settled) return null;
  const download = diagramDownload(shown, window.location, new Date());
  return {
    text: shown.head.yaml,
    title: download?.stamp.title ?? shown.document.title,
    look: lookOf(chartExportOptions.get()),
    download,
  };
}

/** Records the export without waiting; the file is the person's, whatever the record does. */
function record(
  { download }: ChartExport,
  format: DiagramDownloadFormat,
): void {
  if (!download) return;
  try {
    recordDiagramDownload(managedClient(), download, format);
  } catch {
    // No client: nothing to record into.
  }
}

async function picture({ text, look }: ChartExport) {
  const { chartPicture, chartToExport } = await import("./chart-export");
  return chartPicture(chartToExport(text), look);
}

async function png(source: ChartExport) {
  const drawn = await pngBlob(await picture(source), SCALE);
  return source.download
    ? { ...drawn, blob: await stampPngBlob(drawn.blob, source.download.stamp) }
    : drawn;
}

function savePng(source: ChartExport): void {
  const name = pictureFileName(source.title, "png", undefined, "chart");
  void reported(
    png(source).then((file) => {
      saveBlob(file.blob, name);
      record(source, "png");
      return file;
    }),
    CHART_EXPORT_LABELS.failed,
    (file) => ({
      message: CHART_EXPORT_LABELS.saved(name),
      description: CHART_EXPORT_LABELS.pixels(file.width, file.height),
    }),
  );
}

function saveSvg(source: ChartExport): void {
  const name = pictureFileName(source.title, "svg", undefined, "chart");
  void reported(
    picture(source).then((drawn) => {
      const { download } = source;
      saveBlob(
        svgBlob(
          download
            ? { ...drawn, svg: stampSvg(drawn.svg, download.stamp) }
            : drawn,
        ),
        name,
      );
      record(source, "svg");
    }),
    CHART_EXPORT_LABELS.failed,
    () => ({
      message: CHART_EXPORT_LABELS.saved(name),
      description: CHART_EXPORT_LABELS.svgDetail,
    }),
  );
}

function copyPng(source: ChartExport): void {
  const file = png(source);
  // Built now, inside the click, with a promise for its data: Safari accepts a clipboard write
  // only while the gesture is still running.
  const item = new ClipboardItem({ "image/png": file.then((r) => r.blob) });
  void reported(
    navigator.clipboard.write([item]).then(() => {
      record(source, "png");
      return file;
    }),
    CHART_EXPORT_LABELS.failed,
    (r) => ({
      message: CHART_EXPORT_LABELS.copied,
      description: CHART_EXPORT_LABELS.pixels(r.width, r.height),
    }),
  );
}

/**
 * The browser's print dialog saves the PDF, and does not say whether it did: the toast goes when
 * the dialog opens, and nothing claims a saved file.
 */
async function printPdf(source: ChartExport): Promise<void> {
  const id = toast.loading(EXPORTING);
  try {
    const { chartToExport, printChart } = await import("./chart-export");
    await printChart(chartToExport(source.text), source.look, () => {
      record(source, "pdf");
      toast.dismiss(id);
    });
  } catch (error) {
    reportFailure(id, CHART_EXPORT_LABELS.failed, error);
  }
}

/** The page fits its window, so the chosen width says nothing here; the theme does. */
function saveHtml(source: ChartExport): void {
  const name = pictureFileName(source.title, "svg", undefined, "chart").replace(
    /\.svg$/,
    ".atlas.html",
  );
  void reported(
    (async () => {
      const [{ chartToExport }, { chartHtml, fetchChartTemplate }] =
        await Promise.all([
          import("./chart-export"),
          import("../../viewer/chart-html"),
        ]);
      const page = await chartHtml(
        chartToExport(source.text),
        themeName(source.look.theme),
        await fetchChartTemplate(),
        source.title,
        { name: organizationName, shortName: organizationShortName },
      );
      const { download } = source;
      saveBlob(
        new Blob([download ? stampHtml(page, download.stamp) : page], {
          type: "text/html;charset=utf-8",
        }),
        name,
      );
      record(source, "html");
    })(),
    CHART_EXPORT_LABELS.failed,
    () => ({
      message: CHART_EXPORT_LABELS.saved(name),
      description: CHART_EXPORT_LABELS.htmlDetail,
    }),
  );
}

function saveData(source: ChartExport): void {
  void reported(
    (async () => {
      const [{ chartToExport }, { chartDataCsv, chartDataFileName }] =
        await Promise.all([
          import("./chart-export"),
          import("../../chart/chart-frame.mjs"),
        ]);
      const chart = chartToExport(source.text);
      const name = chartDataFileName(chart);
      // The mark tells a spreadsheet the file is UTF-8, as the chart's own link does.
      saveBlob(
        new Blob(["﻿", chartDataCsv(chart)], {
          type: "text/csv;charset=utf-8",
        }),
        name,
      );
      return name;
    })(),
    CHART_EXPORT_LABELS.failed,
    (name) => ({ message: CHART_EXPORT_LABELS.saved(name) }),
  );
}

const ready = (shown: ShownManagedDocument | null) => shown?.settled === true;

/** An option, not an action: the menu stays open. */
const stay = (event: Event) => event.preventDefault();

function Choice<V extends string>({
  label,
  value,
  options,
  onChoose,
}: {
  readonly label: string;
  readonly value: V;
  readonly options: readonly (readonly [V, string])[];
  readonly onChoose: (value: V) => void;
}) {
  return (
    <>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={label}
        value={value}
        onValueChange={(next) => onChoose(next as V)}
      >
        {options.map(([id, name]) => (
          <DropdownMenuRadioItem key={id} value={id} onSelect={stay}>
            {name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}

/**
 * DG-593: no file of a chart whose rows are not loaded; the menu says why. `describedBy` ties
 * that sentence to the entries and to what holds them: focus does not reach a disabled entry.
 */
function useUnavailable(path: string) {
  const yaml = useShownManagedDocument(path)?.head.yaml;
  const id = useId();
  const waiting = useMemo(
    () => (yaml ? downloadNote(readChart(yaml).diagnostics) : null),
    [yaml],
  );
  return { id, waiting, describedBy: waiting === null ? undefined : id };
}

function ChartExportItems({
  path,
  unavailable: { id, waiting, describedBy },
}: {
  readonly path: string;
  readonly unavailable: ReturnType<typeof useUnavailable>;
}) {
  const shown = useShownManagedDocument(path);
  const disabled = !ready(shown) || waiting !== null;
  const reader = useChartReader();
  const options = useSyncExternalStore(
    chartExportOptions.subscribe,
    chartExportOptions.get,
    chartExportOptions.get,
  );
  const look = lookOf(options);
  const canCopy =
    typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
  const run = (work: (source: ChartExport) => void) => () => {
    const source = currentExport(path);
    if (source) work(source);
  };
  return (
    <>
      {waiting ? (
        <DropdownMenuLabel
          id={id}
          data-slot="chart-export-unavailable"
          className="max-w-64 font-normal whitespace-normal"
        >
          {waiting}
        </DropdownMenuLabel>
      ) : (
        <>
          <Choice
            label={CHART_EXPORT_LABELS.width}
            value={look.width}
            options={WIDTHS}
            onChoose={(width) => chartExportOptions.set({ width })}
          />
          <Choice
            label={CHART_EXPORT_LABELS.theme}
            value={look.theme}
            options={THEMES}
            onChoose={(theme) => chartExportOptions.set({ theme })}
          />
        </>
      )}
      <DropdownMenuItem
        disabled={disabled}
        aria-describedby={describedBy}
        onSelect={run(savePng)}
      >
        <ImageDown aria-hidden="true" />
        {CHART_EXPORT_LABELS.png}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        aria-describedby={describedBy}
        onSelect={run(saveSvg)}
      >
        <FileCode aria-hidden="true" />
        {CHART_EXPORT_LABELS.svg}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        aria-describedby={describedBy}
        onSelect={run((source) => void printPdf(source))}
      >
        <FileText aria-hidden="true" />
        {CHART_EXPORT_LABELS.pdf}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        aria-describedby={describedBy}
        onSelect={run(saveHtml)}
      >
        <FileCode aria-hidden="true" />
        {CHART_EXPORT_LABELS.html}
      </DropdownMenuItem>
      {/* One way to the data on a screen: the drawing's own link, when the author shows it. */}
      {reader.view === "data" || !reader.dataLink ? (
        <DropdownMenuItem
          disabled={disabled}
          aria-describedby={describedBy}
          onSelect={run(saveData)}
        >
          <FileSpreadsheet aria-hidden="true" />
          {CHART_EXPORT_LABELS.data}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        disabled={disabled || !canCopy}
        aria-describedby={describedBy}
        onSelect={run(copyPng)}
      >
        <Copy aria-hidden="true" />
        {CHART_EXPORT_LABELS.copy}
      </DropdownMenuItem>
    </>
  );
}

/** The wide bar's Export: the bare download icon of every asset bar. */
export function ChartExportMenu({ path }: { readonly path: string }) {
  const unavailable = useUnavailable(path);
  return (
    <DropdownMenu>
      <WithTooltip label={CHART_EXPORT_LABELS.export}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            data-slot="chart-export"
            aria-label={CHART_EXPORT_LABELS.export}
          >
            <Download aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent
        align="end"
        aria-describedby={unavailable.describedBy}
      >
        <ChartExportItems path={path} unavailable={unavailable} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The compact bar's: a submenu of its options menu, or the phone's labelled group. */
export function ChartExportMenuItems({ path }: { readonly path: string }) {
  const phone = useIsMobile();
  const unavailable = useUnavailable(path);
  if (phone)
    return (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{CHART_EXPORT_LABELS.export}</DropdownMenuLabel>
        <DropdownMenuGroup
          aria-label={CHART_EXPORT_LABELS.export}
          aria-describedby={unavailable.describedBy}
        >
          <ChartExportItems path={path} unavailable={unavailable} />
        </DropdownMenuGroup>
      </>
    );
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger inset>
          {CHART_EXPORT_LABELS.export}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent
          collisionPadding={8}
          aria-describedby={unavailable.describedBy}
        >
          <ChartExportItems path={path} unavailable={unavailable} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
