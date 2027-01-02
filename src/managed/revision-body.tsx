/**
 * A revision or pinned snapshot drawn through the shared read-only picture (`LiveCanvas`) and
 * shown as its exact text: the review page's submitted and published snapshots (DG-76).
 */
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { ContentArtworkContext } from "../catalog/content-artwork";
import { ReactFlowProvider } from "../compat/flow";
import { LiveCanvas } from "../panes/live-view";
import { compileText } from "../state/compile-text";
import type { ComponentFiles } from "../spec/compose/resolver";
import type { CatalogLookup } from "../spec/dialect/catalog-refs";
import type { AssetSource } from "./document-assets";
import type { ChartVersion } from "./charts/chart-rows";
import { assetImagesExtension } from "./document-asset-images-extension";
import { maskPartHeads } from "./bundle-parts-extension";
import { structureExtension } from "./document-embeds-extension";
import {
  CONVERTED_SOURCE_NOTE,
  convertedChartMap,
  ConvertedChartsProvider,
  ConvertedSourceNote,
} from "./converted-charts";
import {
  approvalChartsKey,
  ApprovalChartsProvider,
  ApprovalChartsStatus,
  useApprovalCharts,
  useOwnChartReview,
  withApprovalCharts,
  type ApprovalChartSource,
} from "./approval-charts-view";
import { DOCUMENT_BODY_EXTENSIONS } from "./document-guidance-extension";
import { footnotesExtension } from "./document-footnotes-extension";
import { DiagramFrameDefaultContext } from "./figures/diagram-frame";
import type { DocumentKind, ManagedRevision } from "./guards";
import { MarkdownPreview } from "./markdown-document-workspace";
import { markdownBody } from "./markdown-source";
import { useDocumentDesignArt } from "./retired-artwork";
import {
  usePlacedCharts,
  type PublicationSource,
} from "./use-pinned-references";

const ChartFigureSheet = lazy(() => import("./figures/chart-figure-sheet"));
const BoardPicture = lazy(() => import("../whiteboard/compare/board-picture"));

export const REVISION_LABELS = {
  views: "Show",
  picture: "Diagram",
  chart: "Chart",
  chartLoading: "Loading the chart…",
  chartNotDrawn: "This chart cannot be shown.",
  board: "Whiteboard",
  boardLoading: "Loading the whiteboard…",
  source: "YAML",
  sourceLabel: (title: string) => `YAML source of ${title}`,
  markdownSourceLabel: (title: string) => `Markdown source of ${title}`,
  document: "Document",
  markdownSource: "Markdown",
  convertedSource: CONVERTED_SOURCE_NOTE,
  notDrawn: "This revision cannot be drawn.",
  problems: "Problems the server found in this revision",
} as const;

/**
 * A revision or pinned snapshot as a picture and as its exact text. Also used by the review
 * page for the submitted and published snapshots.
 */
export function RevisionBody({
  title,
  revision,
  components,
  catalog,
  kind,
  images,
  placedFrom,
  approvalCharts,
  chartVersion,
}: {
  title: string;
  revision: Pick<ManagedRevision, "yaml" | "diagnostics" | "convertedCharts">;
  /** Where a document's attached images come from; absent: they stay alt text. */
  images?: AssetSource | null;
  /** Pinned component texts from the render snapshot; absent ones show as diagnostics. */
  components?: ComponentFiles;
  catalog?: CatalogLookup;
  /** A document (`doc`) is rendered Markdown and exact text; it never reaches the compiler. */
  kind?: DocumentKind;
  /**
   * DG-557: the publication this text is, so a document's placed charts are drawn at the versions
   * it sealed. Absent: only converted charts are drawn and nothing is asked.
   */
  placedFrom?: PublicationSource;
  /** DG-557: this text waits for approval: its placed charts as the approval would show them. */
  approvalCharts?: ApprovalChartSource;
  /** DG-593: the publication a chart's text is, by which the rows of its table are read. */
  chartVersion?: ChartVersion;
}) {
  // DG-326: a design's file never reaches the diagram compiler either; it reads as its text.
  if (
    kind === "theme" ||
    kind === "story-template" ||
    kind === "document-design" ||
    kind === "design-package"
  )
    return (
      <div className="flex h-full min-h-0 flex-col gap-2">
        <ProblemList diagnostics={revision.diagnostics} />
        <div className="min-h-0 flex-1 p-2">
          <SourceText
            label={REVISION_LABELS.sourceLabel(title)}
            text={revision.yaml}
          />
        </div>
      </div>
    );
  if (kind === "whiteboard")
    return <BoardBody title={title} revision={revision} />;
  // DG-593: nor does a chart; without its rows it is a sentence and its exact text.
  if (kind === "chart")
    return (
      <ChartBody
        key={approvalChartsKey(approvalCharts)}
        title={title}
        revision={revision}
        approvalCharts={approvalCharts}
        chartVersion={chartVersion}
      />
    );
  return kind === "doc" ? (
    <MarkdownBody
      key={approvalChartsKey(approvalCharts)}
      title={title}
      revision={revision}
      images={images}
      placedFrom={placedFrom}
      approvalCharts={approvalCharts}
    />
  ) : (
    <DiagramBody
      title={title}
      revision={revision}
      components={components}
      catalog={catalog}
    />
  );
}

function ProblemList({
  diagnostics,
}: {
  diagnostics: ManagedRevision["diagnostics"];
}) {
  if (diagnostics.length === 0) return null;
  return (
    <section
      aria-label={REVISION_LABELS.problems}
      className="mx-4 mt-2 max-h-28 overflow-auto rounded-md border border-border bg-muted px-3 py-2"
    >
      <ul className="flex flex-col gap-1 text-meta">
        {diagnostics.map((diagnostic, index) => (
          <li key={index}>
            <span className="font-medium">{diagnostic.severity}</span>
            {": "}
            {diagnostic.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SourceText({ label, text }: { label: string; text: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      className="h-full overflow-auto rounded-md border border-border bg-muted p-3 font-mono text-meta whitespace-pre focus-ring"
    >
      {text}
    </pre>
  );
}

/**
 * DG-467: the document design's default frame for the diagram embeds a revision draws without their
 * own, read as the live preview reads it (`LivePreview`): null until read, or none chosen. The
 * revision's own design decides, never a frame default of the view around it. DG-569: the same
 * for its `design/<slug>` pictures: the artwork of the revision's own design
 * (`ContentArtworkContext`), never the artwork of the view around it.
 */
export function RevisionFrameDefault({
  text,
  documentId = null,
  children,
}: {
  text: string;
  /** DG-326: the revision's document, whose current approval record holds its design's major. */
  documentId?: string | null;
  children: ReactNode;
}) {
  const art = useDocumentDesignArt(
    text,
    true,
    documentId ? { documentId } : null,
  );
  const diagramFrame = art?.diagramFrame ?? null;
  return (
    <DiagramFrameDefaultContext.Provider value={diagramFrame}>
      <ContentArtworkContext.Provider value={art?.artwork ?? null}>
        {children}
      </ContentArtworkContext.Provider>
    </DiagramFrameDefaultContext.Provider>
  );
}

/** A document revision: rendered through the safe Markdown preview, and as its exact text. */
function MarkdownBody({
  title,
  revision,
  images,
  placedFrom,
  approvalCharts,
}: {
  images?: AssetSource | null;
  placedFrom?: PublicationSource;
  approvalCharts?: ApprovalChartSource;
  title: string;
  revision: Pick<ManagedRevision, "yaml" | "diagnostics" | "convertedCharts">;
}) {
  const [tab, setTab] = useState("document");
  // DG-146: a part's marker and front matter draw nothing (`maskPartHeads`).
  const body = useMemo(
    () => markdownBody(maskPartHeads(revision.yaml)),
    [revision.yaml],
  );
  const charts = useMemo(
    () => convertedChartMap(revision.convertedCharts),
    [revision.convertedCharts],
  );
  const pinned = usePlacedCharts(placedFrom, revision.yaml, charts);
  const approval = useApprovalCharts(
    approvalCharts,
    revision.yaml,
    charts,
    tab === "document",
  );
  const waits = approval !== undefined;
  const structure = useMemo(
    () =>
      waits
        ? withApprovalCharts(
            structureExtension(body, charts, {
              stored: revision.yaml,
              references: null,
            }),
            charts,
          )
        : structureExtension(body, charts, pinned),
    [waits, body, charts, pinned, revision.yaml],
  );
  const extensions = useMemo(
    () => [
      ...DOCUMENT_BODY_EXTENSIONS,
      structure,
      ...(images ? [assetImagesExtension(images)] : []),
      footnotesExtension,
    ],
    [structure, images],
  );
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      data-slot="revision-body"
      data-preview="markdown"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex items-center gap-2 px-4 pt-2">
        <TabsList aria-label={REVISION_LABELS.views}>
          <TabsTrigger value="document">{REVISION_LABELS.document}</TabsTrigger>
          <TabsTrigger value="source">
            {REVISION_LABELS.markdownSource}
          </TabsTrigger>
        </TabsList>
      </div>
      <ProblemList diagnostics={revision.diagnostics} />
      {approval ? (
        <ApprovalChartsStatus view={approval} className="mx-4 mt-2" />
      ) : null}
      <TabsContent value="document" className="mt-2 min-h-0 flex-1">
        <RevisionFrameDefault text={revision.yaml}>
          <ConvertedChartsProvider charts={charts}>
            <ApprovalChartsProvider value={approval}>
              <MarkdownPreview text={body} extensions={extensions} />
            </ApprovalChartsProvider>
          </ConvertedChartsProvider>
        </RevisionFrameDefault>
      </TabsContent>
      <TabsContent
        value="source"
        className="mt-2 flex min-h-0 flex-1 flex-col gap-2 px-4 pb-4 data-[state=inactive]:hidden"
      >
        {revision.convertedCharts ? <ConvertedSourceNote /> : null}
        <div className="min-h-0 flex-1">
          <SourceText
            label={REVISION_LABELS.markdownSourceLabel(title)}
            text={revision.yaml}
          />
        </div>
      </TabsContent>
    </Tabs>
  );
}

/** DG-541: a whiteboard revision: the board its text draws, and that text. */
function BoardBody({
  title,
  revision,
}: {
  title: string;
  revision: Pick<ManagedRevision, "yaml" | "diagnostics">;
}) {
  const [tab, setTab] = useState("picture");
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      data-slot="revision-body"
      data-preview="whiteboard"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex items-center gap-2 px-4 pt-2">
        <TabsList aria-label={REVISION_LABELS.views}>
          <TabsTrigger value="picture">{REVISION_LABELS.board}</TabsTrigger>
          <TabsTrigger value="source">{REVISION_LABELS.source}</TabsTrigger>
        </TabsList>
      </div>
      <ProblemList diagnostics={revision.diagnostics} />
      <TabsContent value="picture" className="mt-2 min-h-0 flex-1">
        <Suspense
          fallback={
            <StatePanel kind="loading" title={REVISION_LABELS.boardLoading} />
          }
        >
          <BoardPicture text={revision.yaml} label={title} />
        </Suspense>
      </TabsContent>
      <TabsContent value="source" className="mt-2 min-h-0 flex-1 px-4 pb-4">
        <SourceText
          label={REVISION_LABELS.sourceLabel(title)}
          text={revision.yaml}
        />
      </TabsContent>
    </Tabs>
  );
}

/** Inside a `Suspense`: reports true once all beside it is mounted, false when it goes. */
function OnScreen({ report }: { report: (mounted: boolean) => void }) {
  useEffect(() => {
    report(true);
    return () => report(false);
  }, [report]);
  return null;
}

/**
 * DG-593: a chart revision: the chart its own rows draw, and its text. In a chart's own request a
 * chart that reads a table is drawn from the rows of that request, and with `chartVersion` from
 * those of the publication.
 */
function ChartBody({
  title,
  revision,
  approvalCharts,
  chartVersion,
}: {
  title: string;
  revision: Pick<ManagedRevision, "yaml" | "diagnostics">;
  approvalCharts?: ApprovalChartSource;
  chartVersion?: ChartVersion;
}) {
  const [tab, setTab] = useState("picture");
  const label = REVISION_LABELS.sourceLabel(title);
  // Above the tabs, so that turning to the source neither reads again nor takes the report back.
  const [onScreen, setOnScreen] = useState(false);
  const review = useOwnChartReview(
    approvalCharts,
    revision.yaml,
    tab === "picture",
    onScreen,
  );
  const sheet = (
    <Suspense
      fallback={
        <StatePanel kind="loading" title={REVISION_LABELS.chartLoading} />
      }
    >
      <ChartFigureSheet
        text={revision.yaml}
        paper={false}
        walkthrough
        target={chartVersion}
        invalid={(note) => (
          <div className="flex min-w-0 flex-col gap-2">
            <Text tone="muted" data-slot="revision-chart-not-drawn">
              {note ?? REVISION_LABELS.chartNotDrawn}
            </Text>
            <div className="flex max-h-96 flex-col">
              <SourceText label={label} text={revision.yaml} />
            </div>
          </div>
        )}
      />
      <OnScreen report={setOnScreen} />
    </Suspense>
  );
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-slot="revision-body"
      data-preview="chart"
    >
      <div className="flex items-center gap-2 px-4 pt-2">
        <TabsList aria-label={REVISION_LABELS.views}>
          <TabsTrigger value="picture">{REVISION_LABELS.chart}</TabsTrigger>
          <TabsTrigger value="source">{REVISION_LABELS.source}</TabsTrigger>
        </TabsList>
      </div>
      <ProblemList diagnostics={revision.diagnostics} />
      <TabsContent
        value="picture"
        className="mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4 data-[state=inactive]:hidden"
      >
        {review ? review(sheet) : sheet}
      </TabsContent>
      <TabsContent
        value="source"
        className="mt-2 min-h-0 flex-1 px-4 pb-4 data-[state=inactive]:hidden"
      >
        <SourceText label={label} text={revision.yaml} />
      </TabsContent>
    </Tabs>
  );
}

function DiagramBody({
  title,
  revision,
  components,
  catalog,
}: {
  title: string;
  revision: Pick<ManagedRevision, "yaml" | "diagnostics" | "convertedCharts">;
  components?: ComponentFiles;
  catalog?: CatalogLookup;
}) {
  const [tab, setTab] = useState("picture");
  const compiled = useMemo(
    () =>
      compileText(revision.yaml, {
        files: components ?? new Map(),
        catalog: catalog ?? new Map(),
      }),
    [revision.yaml, components, catalog],
  );
  const drawable = Boolean(
    compiled.ok && compiled.graph && compiled.spec && compiled.view,
  );
  const firstError = compiled.issues.find(
    (issue) => issue.severity === "error",
  );
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex items-center gap-2 px-4 pt-2">
        <TabsList aria-label={REVISION_LABELS.views}>
          <TabsTrigger value="picture">{REVISION_LABELS.picture}</TabsTrigger>
          <TabsTrigger value="source">{REVISION_LABELS.source}</TabsTrigger>
        </TabsList>
      </div>
      <ProblemList diagnostics={revision.diagnostics} />
      <TabsContent
        value="picture"
        className="relative mt-2 min-h-0 flex-1 bg-canvas"
      >
        {drawable ? (
          <ReactFlowProvider>
            <LiveCanvas compiled={compiled} headingLevel={2} />
          </ReactFlowProvider>
        ) : (
          <div role="status" className="grid h-full place-items-center p-6">
            <Text tone="muted">
              {REVISION_LABELS.notDrawn}
              {firstError ? ` ${firstError.message}` : ""}
            </Text>
          </div>
        )}
      </TabsContent>
      <TabsContent
        value="source"
        className="mt-2 flex min-h-0 flex-1 flex-col gap-2 px-4 pb-4 data-[state=inactive]:hidden"
      >
        {revision.convertedCharts ? <ConvertedSourceNote /> : null}
        <div className="min-h-0 flex-1">
          <SourceText
            label={REVISION_LABELS.sourceLabel(title)}
            text={revision.yaml}
          />
        </div>
      </TabsContent>
    </Tabs>
  );
}
