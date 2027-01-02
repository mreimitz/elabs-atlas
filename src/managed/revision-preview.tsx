/**
 * DG-77 steps 2 and 3: one revision drawn by the shared read-only picture. It renders that
 * revision's exact YAML with the dependencies pinned in its manifest (`getRevisionSnapshot`),
 * and says so. If the pinned dependencies cannot be fetched, the YAML is still drawn without
 * them and the label says the dependencies are not resolved, never that they are current.
 */
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { StatePanel, Text, cn } from "@elabs-ai/components-ui";
import { DocumentationMarkdown } from "../documentation/documentation-markdown";
import {
  approvalChartsKey,
  ApprovalChartsProvider,
  ApprovalChartsStatus,
  useApprovalCharts,
  withApprovalCharts,
  type ApprovalChartSource,
} from "./approval-charts-view";
import { isAbort, managedErrorMessage } from "./client";
import { assetImagesExtension } from "./document-asset-images-extension";
import { maskPartHeads } from "./bundle-parts-extension";
import { structureExtension } from "./document-embeds-extension";
import { DOCUMENT_BODY_EXTENSIONS } from "./document-guidance-extension";
import { footnotesExtension } from "./document-footnotes-extension";
import { snapshotCatalog, snapshotComponentFiles } from "./component-files";
import { convertedChartMap, ConvertedChartsProvider } from "./converted-charts";
import type { DocumentKind, ManagedRevision, RenderSnapshot } from "./guards";
import { ImageAssetPicture } from "./image-asset-preview";
import { markdownBody } from "./markdown-source";
import { RevisionBody, RevisionFrameDefault } from "./revision-body";
import { COMPARE_MARK_CLASS } from "../history/compare/compare-marks";
import { formatWhen } from "./session";
import { managedClient } from "./store";
import { usePlacedCharts } from "./use-pinned-references";

const BoardPicture = lazy(() => import("../whiteboard/compare/board-picture"));

export const PREVIEW_LABELS = {
  loading: "Loading the saved dependencies…",
  /**
   * DG-77 step 3, the reproduction wording: the architecture is this version's own; the drawing
   * is today's renderer, so how it looked then is not promised.
   */
  pinned: (version: number) =>
    `Rebuilt from this version's exact YAML and drawn with today's renderer, so its look can differ from how it looked then. Shared parts and catalog entries come from the dependency list saved with it (format ${version}), not from today's content.`,
  unresolved: (message: string) =>
    `The saved dependency list could not be loaded (${message}). The YAML is drawn without shared parts or catalog entries, so some of it may be missing; nothing here is taken from today's content.`,
  crashed: "This version could not be drawn.",
  markdown:
    "Shown as rendered Markdown from this version's exact text. A document has no shared parts or catalog entries.",
  markdownCharts:
    "Shown as rendered Markdown from this version's exact text. Placed charts show the chart versions saved with it.",
  /** True also beside places that only say why no chart is drawn there. */
  markdownApproval:
    "Shown as rendered Markdown from this version's exact text. The charts drawn here are shown as readers will see them after the approval.",
  markdownRegion: (name: string) => `${name}: rendered Markdown`,
  image:
    "Shown as this version's picture beside its exact description. An image has no shared parts or catalog entries.",
  imageRegion: (name: string) => `${name}: the picture`,
  imageText: (name: string) => `${name}: the description`,
  project:
    "Shown as this version's exact project file. A project file has no shared parts or catalog entries.",
  projectText: (name: string) => `${name}: the project file`,
  product:
    "Shown as this version's exact product file. A product file has no shared parts or catalog entries.",
  productText: (name: string) => `${name}: the product file`,
  design:
    "Shown as this version's exact design file. A design file reads as its text, never as a diagram.",
  designText: (name: string) => `${name}: the design file`,
  board:
    "Drawn from this version's exact text. Content placed on the board shows as it is today.",
  boardLoading: "Loading the whiteboard…",
  region: (name: string, when: string) => `${name}: the version of ${when}`,
  /** The marks as text, for a reader who cannot see the outlines. */
  marked: (summary: string) => `Marked changes: ${summary}.`,
  markWord: { added: "added", changed: "changed", removed: "removed" },
} as const;

/** One change mark on a drawn element (DG-214): the element's id as the document names it. */
export interface PreviewMark {
  elementId: string;
  change: "added" | "changed" | "removed";
}

/**
 * Sets `data-compare-mark` (and `data-compare-current`) on the drawn nodes and flows named by
 * `marks`. The canvas draws asynchronously and redraws, so the marks follow its DOM.
 */
function useCompareMarks(
  root: RefObject<HTMLElement | null>,
  marks: readonly PreviewMark[] | undefined,
  current: string | null | undefined,
) {
  useEffect(() => {
    const element = root.current;
    if (!element || !marks || marks.length === 0) return;
    const apply = () => {
      for (const stale of element.querySelectorAll("[data-compare-mark]")) {
        stale.removeAttribute("data-compare-mark");
        stale.removeAttribute("data-compare-current");
      }
      for (const mark of marks) {
        const id = CSS.escape(mark.elementId);
        const target = element.querySelector(
          `.react-flow__node[data-id="${id}"], .react-flow__edge[data-id="${id}"]`,
        );
        if (!target) continue;
        target.setAttribute("data-compare-mark", mark.change);
        if (mark.elementId === current)
          target.setAttribute("data-compare-current", "");
      }
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [root, marks, current]);
}

class PreviewBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <div role="status" className="grid h-full place-items-center p-6">
        <Text tone="muted">{PREVIEW_LABELS.crashed}</Text>
      </div>
    ) : (
      this.props.children
    );
  }
}

type Resolved =
  | { kind: "loading" }
  | { kind: "pinned"; snapshot: RenderSnapshot }
  | { kind: "unresolved"; message: string };

export function RevisionPreview({
  documentId,
  revision,
  name,
  kind = "diagram",
  marks,
  currentMark,
  tall = false,
  bare = false,
  placedCharts = true,
  approvalCharts,
}: {
  documentId: string;
  revision: ManagedRevision;
  /** "Before" or "After". */
  name: string;
  /** DG-214: change marks drawn on this diagram's nodes and flows. */
  marks?: readonly PreviewMark[];
  /** The element J and K stopped on; drawn thicker. */
  currentMark?: string | null;
  /** The compare review's larger picture. */
  tall?: boolean;
  /** A document (`doc`) is shown as rendered Markdown, never as a diagram canvas. */
  kind?: DocumentKind;
  /**
   * DG-283: only the asset, as the reading view shows it, filling its container (the link
   * Preview modal's pane): no heading, no date, no provenance line, no frame or fixed height.
   * `name` is then the region's whole accessible name. History and the reviews keep the default.
   */
  bare?: boolean;
  /** DG-557: false where the text is drawn as Markdown but is no Markdown document's. */
  placedCharts?: boolean;
  /** DG-557: a document under review: its placed charts come from here, not from its own pins. */
  approvalCharts?: ApprovalChartSource;
}) {
  if (kind === "image")
    return (
      <ImageRevisionPreview
        documentId={documentId}
        revision={revision}
        name={name}
        bare={bare}
      />
    );
  if (kind === "whiteboard")
    return (
      <BoardRevisionPreview
        documentId={documentId}
        revision={revision}
        name={name}
        tall={tall}
        bare={bare}
      />
    );
  if (
    kind === "project" ||
    kind === "product" ||
    kind === "theme" ||
    kind === "story-template" ||
    kind === "document-design" ||
    kind === "design-package"
  )
    return (
      <ProjectRevisionPreview
        revision={revision}
        name={name}
        kind={kind}
        bare={bare}
      />
    );
  return kind === "doc" ? (
    <MarkdownRevisionPreview
      key={approvalChartsKey(approvalCharts)}
      documentId={documentId}
      revision={revision}
      name={name}
      bare={bare}
      placedCharts={placedCharts}
      approvalCharts={approvalCharts}
    />
  ) : (
    <DiagramRevisionPreview
      // DG-593: a chart is no diagram, also as an old version or in a link's preview.
      kind={kind === "chart" ? kind : undefined}
      documentId={documentId}
      revision={revision}
      name={name}
      marks={marks}
      currentMark={currentMark}
      tall={tall}
      bare={bare}
    />
  );
}

/**
 * A document revision: its exact text through Atlas's safe Markdown renderer (no HTML, no media
 * fetches). DG-557: of its parts only the placed charts are resolved, at this revision's own
 * pins; until then and after a failure each keeps the embed placeholder. With `approvalCharts`
 * they are drawn as the approval would publish them instead, and no pin is read.
 */
function MarkdownRevisionPreview({
  documentId,
  revision,
  name,
  bare,
  placedCharts,
  approvalCharts,
}: {
  documentId: string;
  revision: ManagedRevision;
  name: string;
  bare: boolean;
  placedCharts: boolean;
  approvalCharts?: ApprovalChartSource;
}) {
  const when = formatWhen(revision.createdAt);
  // DG-146: a part's marker and front matter draw nothing (`maskPartHeads`).
  const body = useMemo(
    () => markdownBody(maskPartHeads(revision.yaml)),
    [revision.yaml],
  );
  // DG-557: this revision's own converted charts; a compare draws each side with its own.
  const charts = useMemo(
    () => convertedChartMap(revision.convertedCharts),
    [revision.convertedCharts],
  );
  // A converted chart is drawn from the revision's list; any other saved chart needs its pin.
  const pinned = usePlacedCharts(
    placedCharts && !approvalCharts ? { documentId, revision } : undefined,
    revision.yaml,
    charts,
  );
  const approval = useApprovalCharts(
    approvalCharts,
    revision.yaml,
    charts,
    true,
  );
  const waits = approval !== undefined;
  const drawsApproval = [...(approval?.places?.values() ?? [])].some(
    (place) => "yaml" in place,
  );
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
      assetImagesExtension({ kind: "document", revisionId: revision.id }),
      footnotesExtension,
    ],
    [structure, revision.id],
  );
  if (bare)
    return (
      <section
        data-slot="managed-revision-preview"
        data-preview="markdown"
        data-bare=""
        aria-label={name}
        className="min-w-0"
      >
        <PreviewBoundary>
          {/* DG-569: the pictures (and diagram frame) of this revision's own design. */}
          <RevisionFrameDefault
            text={revision.yaml}
            documentId={revision.documentId}
          >
            <ConvertedChartsProvider charts={charts}>
              <DocumentationMarkdown
                text={body}
                extensions={extensions}
                variant="document"
              />
            </ConvertedChartsProvider>
          </RevisionFrameDefault>
        </PreviewBoundary>
      </section>
    );
  return (
    <section
      data-slot="managed-revision-preview"
      data-preview="markdown"
      aria-label={PREVIEW_LABELS.region(name, when)}
      className="flex min-w-0 flex-col gap-2"
    >
      <h4 className="font-medium">
        {name}
        <span className="ms-2 font-normal text-muted-foreground">{when}</span>
      </h4>
      <Text variant="meta" tone="muted" data-slot="preview-provenance">
        {drawsApproval
          ? PREVIEW_LABELS.markdownApproval
          : pinned
            ? PREVIEW_LABELS.markdownCharts
            : PREVIEW_LABELS.markdown}
      </Text>
      {approval ? <ApprovalChartsStatus view={approval} /> : null}
      <div
        tabIndex={0}
        role="region"
        aria-label={PREVIEW_LABELS.markdownRegion(name)}
        className="h-80 min-w-0 overflow-auto rounded-md border border-border p-4 focus-ring"
      >
        <PreviewBoundary>
          {/* DG-569: the pictures (and diagram frame) of this revision's own design. */}
          <RevisionFrameDefault
            text={revision.yaml}
            documentId={revision.documentId}
          >
            <ConvertedChartsProvider charts={charts}>
              <ApprovalChartsProvider value={approval}>
                <DocumentationMarkdown
                  text={body}
                  extensions={extensions}
                  variant="document"
                />
              </ApprovalChartsProvider>
            </ConvertedChartsProvider>
          </RevisionFrameDefault>
        </PreviewBoundary>
      </div>
    </section>
  );
}

/**
 * DG-145: an Image asset's revision: the picture its snapshot links (drawn through the revision's
 * own address) and the descriptor's exact text. A descriptor that does not parse still shows the
 * picture.
 */
function ImageRevisionPreview({
  documentId,
  revision,
  name,
  bare,
}: {
  documentId: string;
  revision: ManagedRevision;
  name: string;
  bare: boolean;
}) {
  const when = formatWhen(revision.createdAt);
  const source = useMemo(
    () => ({
      kind: "revision" as const,
      documentId,
      revisionId: revision.id,
    }),
    [documentId, revision.id],
  );
  if (bare)
    return (
      <section
        data-slot="managed-revision-preview"
        data-preview="image"
        data-bare=""
        aria-label={name}
        className="min-w-0"
      >
        <PreviewBoundary>
          <ImageAssetPicture text={revision.yaml} source={source} />
        </PreviewBoundary>
      </section>
    );
  return (
    <section
      data-slot="managed-revision-preview"
      data-preview="image"
      aria-label={PREVIEW_LABELS.region(name, when)}
      className="flex min-w-0 flex-col gap-2"
    >
      <h4 className="font-medium">
        {name}
        <span className="ms-2 font-normal text-muted-foreground">{when}</span>
      </h4>
      <Text variant="meta" tone="muted" data-slot="preview-provenance">
        {PREVIEW_LABELS.image}
      </Text>
      <div
        tabIndex={0}
        role="region"
        aria-label={PREVIEW_LABELS.imageRegion(name)}
        className="max-h-96 min-w-0 overflow-auto rounded-md border border-border focus-ring"
      >
        <PreviewBoundary>
          <ImageAssetPicture text={revision.yaml} source={source} />
        </PreviewBoundary>
      </div>
      <pre
        tabIndex={0}
        aria-label={PREVIEW_LABELS.imageText(name)}
        className="max-h-40 min-w-0 overflow-auto rounded-md border border-border p-3 font-mono text-meta whitespace-pre-wrap focus-ring"
      >
        {revision.yaml}
      </pre>
    </section>
  );
}

/**
 * DG-260: a Project's revision: its project file's exact text (the YAML is the truth). DG-256:
 * a Product's revision the same way.
 */
function ProjectRevisionPreview({
  revision,
  name,
  kind,
  bare,
}: {
  revision: ManagedRevision;
  name: string;
  kind:
    | "project"
    | "product"
    | "theme"
    | "story-template"
    | "document-design"
    | "design-package";
  bare: boolean;
}) {
  const when = formatWhen(revision.createdAt);
  const [provenance, textLabel] =
    kind === "product"
      ? [PREVIEW_LABELS.product, PREVIEW_LABELS.productText(name)]
      : kind === "project"
        ? [PREVIEW_LABELS.project, PREVIEW_LABELS.projectText(name)]
        : [PREVIEW_LABELS.design, PREVIEW_LABELS.designText(name)];
  if (bare)
    return (
      <pre
        data-slot="managed-revision-preview"
        data-preview={kind}
        data-bare=""
        aria-label={name}
        className="min-w-0 font-mono text-meta whitespace-pre-wrap"
      >
        {revision.yaml}
      </pre>
    );
  return (
    <section
      data-slot="managed-revision-preview"
      data-preview={kind}
      aria-label={PREVIEW_LABELS.region(name, when)}
      className="flex min-w-0 flex-col gap-2"
    >
      <h4 className="font-medium">
        {name}
        <span className="ms-2 font-normal text-muted-foreground">{when}</span>
      </h4>
      <Text variant="meta" tone="muted" data-slot="preview-provenance">
        {provenance}
      </Text>
      <pre
        tabIndex={0}
        aria-label={textLabel}
        className="h-80 min-w-0 overflow-auto rounded-md border border-border p-3 font-mono text-meta whitespace-pre-wrap focus-ring"
      >
        {revision.yaml}
      </pre>
    </section>
  );
}

/** DG-541: a whiteboard's revision: the board its exact text draws. */
function BoardRevisionPreview({
  documentId,
  revision,
  name,
  tall,
  bare,
}: {
  documentId: string;
  revision: ManagedRevision;
  name: string;
  tall: boolean;
  bare: boolean;
}) {
  const when = formatWhen(revision.createdAt);
  const board = (
    <PreviewBoundary>
      <Suspense
        fallback={
          <StatePanel kind="loading" title={PREVIEW_LABELS.boardLoading} />
        }
      >
        <BoardPicture boardId={documentId} text={revision.yaml} label={name} />
      </Suspense>
    </PreviewBoundary>
  );
  if (bare)
    return (
      <div
        role="region"
        data-slot="managed-revision-preview"
        data-preview="whiteboard"
        data-bare=""
        aria-label={name}
        className="h-full min-h-0 min-w-0"
      >
        {board}
      </div>
    );
  return (
    <section
      data-slot="managed-revision-preview"
      data-preview="whiteboard"
      aria-label={PREVIEW_LABELS.region(name, when)}
      className="flex min-w-0 flex-col gap-2"
    >
      <h4 className="font-medium">
        {name}
        <span className="ms-2 font-normal text-muted-foreground">{when}</span>
      </h4>
      <Text variant="meta" tone="muted" data-slot="preview-provenance">
        {PREVIEW_LABELS.board}
      </Text>
      <div
        data-slot="preview-frame"
        className={cn(
          "min-w-0 overflow-hidden rounded-md border border-border",
          tall ? "h-[min(28rem,60dvh)]" : "h-80",
        )}
      >
        {board}
      </div>
    </section>
  );
}

function DiagramRevisionPreview({
  documentId,
  revision,
  name,
  marks,
  currentMark,
  tall,
  bare,
  kind,
}: {
  kind?: DocumentKind;
  documentId: string;
  revision: ManagedRevision;
  name: string;
  marks?: readonly PreviewMark[];
  currentMark?: string | null;
  tall?: boolean;
  bare: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  useCompareMarks(frame, marks, currentMark);
  const [resolved, setResolved] = useState<Resolved>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    setResolved({ kind: "loading" });
    managedClient()
      .getRevisionSnapshot(documentId, revision.id, controller.signal)
      .then(
        (snapshot) => {
          if (!controller.signal.aborted)
            setResolved({ kind: "pinned", snapshot });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setResolved({
            kind: "unresolved",
            message: managedErrorMessage(error),
          });
        },
      );
    return () => controller.abort();
  }, [documentId, revision.id]);
  const snapshot = resolved.kind === "pinned" ? resolved.snapshot : null;
  const components = useMemo(
    () => snapshotComponentFiles(snapshot),
    [snapshot],
  );
  const catalog = useMemo(() => snapshotCatalog(snapshot), [snapshot]);
  const when = formatWhen(revision.createdAt);
  if (bare)
    return (
      <div
        ref={frame}
        role="region"
        data-slot="managed-revision-preview"
        data-resolution={resolved.kind}
        data-bare=""
        aria-label={name}
        className="flex h-full min-h-0 min-w-0 flex-col"
      >
        {resolved.kind === "loading" ? (
          <StatePanel kind="loading" title={PREVIEW_LABELS.loading} />
        ) : (
          <PreviewBoundary>
            <RevisionBody
              title={name}
              revision={revision}
              kind={kind}
              components={components}
              catalog={catalog}
            />
          </PreviewBoundary>
        )}
      </div>
    );
  return (
    <section
      data-slot="managed-revision-preview"
      data-resolution={resolved.kind}
      aria-label={PREVIEW_LABELS.region(name, when)}
      className="flex min-w-0 flex-col gap-2"
    >
      <h4 className="font-medium">
        {name}
        <span className="ms-2 font-normal text-muted-foreground">{when}</span>
      </h4>
      <Text variant="meta" tone="muted" data-slot="preview-provenance">
        {resolved.kind === "pinned"
          ? PREVIEW_LABELS.pinned(resolved.snapshot.manifestVersion)
          : resolved.kind === "unresolved"
            ? PREVIEW_LABELS.unresolved(resolved.message)
            : PREVIEW_LABELS.loading}
      </Text>
      {marks && marks.length > 0 ? (
        <p className="sr-only">
          {PREVIEW_LABELS.marked(
            marks
              .map(
                (mark) =>
                  `${mark.elementId} ${PREVIEW_LABELS.markWord[mark.change]}`,
              )
              .join(", "),
          )}
        </p>
      ) : null}
      <div
        ref={frame}
        data-slot="preview-frame"
        className={cn(
          "flex min-w-0 flex-col overflow-hidden rounded-md border border-border",
          tall ? "h-[min(28rem,60dvh)]" : "h-80",
          COMPARE_MARK_CLASS,
        )}
      >
        {resolved.kind === "loading" ? (
          <StatePanel kind="loading" title={PREVIEW_LABELS.loading} />
        ) : (
          <PreviewBoundary>
            <RevisionBody
              title={`${name} ${when}`}
              revision={revision}
              kind={kind}
              components={components}
              catalog={catalog}
            />
          </PreviewBoundary>
        )}
      </div>
    </section>
  );
}
