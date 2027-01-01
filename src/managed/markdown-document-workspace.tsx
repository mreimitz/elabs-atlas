/**
 * DG-136: the content area of a Markdown document (kind `doc`). The document page keeps its
 * top bar, File menu, save state, banners and dialogs (`document-view.tsx`); only this area
 * differs from a diagram's, and it follows the same modes: view mode is the preview alone,
 * Edit slides the Markdown source in on the left with the live preview on the right (phones:
 * a Source/Preview switch), and a reader is held in view mode as for a diagram.
 *
 * DG-158 (owner decision 2026-10-18): Edit follows three choices the top bar's centre offers
 * (`document-view-controls.tsx`, `editor-mode-store.ts`), as a diagram's bar does: the layout
 * (the editor alone, editor beside result, result alone), the editor (visual or Markdown
 * source) and the result's view (Web or pages, `preview-view-store.ts`). The visual
 * editor edits the body and writes it back around the front matter (`splitBody`/`joinBody`),
 * through the same Markdown store and autosave as the source pane. An Image asset's
 * descriptor has the source only. DG-260: a profile document (a project) shows its page instead
 * of a preview, and its Form as the visual editor (`profile/profile-area.ts`).
 *
 * The source editor is the diagram page's Monaco `CodeEditor` in Markdown mode. The preview
 * is Atlas's safe Markdown renderer (`DocumentationMarkdown`: no raw HTML, no media fetches). The text lives in the editing session's Markdown store
 * (`editing/use-managed-editing.ts`); no YAML parser, schema, completion, layout or canvas
 * code ever reads it.
 */
import { revealSection } from "./document-web/focus-heading";
import { useWebEndMatter } from "./document-web/web-end-data";
import { WebEndMatterContext } from "./document-web/web-end-matter-view";
import {
  SinceVisitContext,
  sinceVisitShown,
  useChangedSinceVisit,
} from "./document-web/since-visit";
import { managedClient } from "./store";
import { toHash } from "../routes/use-hash";
import { useKnownHead } from "./known-head";
import {
  Fragment,
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  CodeEditorProps,
  MonacoCodeEditor,
} from "@elabs-ai/components-editor";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Kbd,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  StatePanel,
  cn,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { useComments } from "../comments/use-comments";
import { useDetailsPanel } from "./details-store";
import {
  useDocumentRow,
  usePublishLibraryDemand,
} from "../shell/use-workspace-layout";

/**
 * DG-284: one quiet "Preview is hidden while …" explanation at a time. Each time the preview gives
 * way it is a fresh toast (one reusing an id still on screen only updates that toast, whose timer
 * keeps running), and it goes once the preview is back.
 */
let paneNoticeCount = 0;
import {
  DocumentationMarkdown,
  type MarkdownExtension,
} from "../documentation/documentation-markdown";
import type { DiagramIssue } from "../state/compile-text";
import { createStore } from "../state/create-store";
import { isManagedPath, managedPath } from "../state/managed-path";
import { publishEditProblems } from "../shell/edit-problems-store";
import {
  EDITOR_WIDTH_MAX,
  EDITOR_WIDTH_MIN,
  currentMode,
  modeActions,
  modeStore,
  useMode,
} from "../shell/mode-store";
import type { Diagnostic, DocumentKind, RefusedProblem } from "./guards";
import { heldAsPlainText } from "./editing/managed-editing";
import {
  STORY_FRONT_MATTER_CODE,
  storyFrontMatterIssues,
  useStoryKindRules,
  type StoryFrontMatterIssue,
  type StoryKindRules,
} from "./story-front-matter";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { DocumentPropertiesDialog } from "./document-properties-dialog";
import {
  computedByClient,
  frontMatterIssues,
  type FrontMatterIssue,
  savedDecorationDiagnostics,
} from "./document-front-matter";
import {
  contentDesignPieces,
  useDesignOverrides,
  type ContentArtwork,
} from "../catalog/design-overrides";
import {
  ContentArtworkContext,
  useContentArtwork,
} from "../catalog/content-artwork";
import {
  approvalSourceOf,
  designArtIssues,
  retiredSlugs,
  useDocumentDesignArt,
  withRetiredNames,
  type DocumentDesignArt,
} from "./retired-artwork";
import type { DocumentReferences, PublicationView } from "./document-embeds";
import { DiagramFrameDefaultContext } from "./figures/diagram-frame";
import { ApprovalSummary } from "./document-embeds-extension";
import {
  referencesScope,
  useBodyExtensions,
  useDocumentReferencesState,
  type ReferencesSource,
} from "./use-document-references";
import { stalePinsActions } from "./stale-pins";
import { useShownManagedDocument } from "./document-store";
import { useManagedSession } from "./session";
import {
  exportViewOf,
  publishExportView,
} from "./document-export/export-actions";
import { useConvertedCharts } from "./converted-charts";
import type { ApprovalSource } from "./document-export/designs/zones";
import {
  markdownTextActions,
  markdownTextStore,
  useManagedEditing,
} from "./editing/use-managed-editing";
import { attachEditor, type MakeSelection } from "./editing/editor-write-back";
import {
  SectionEditContext,
  endSectionEdit,
  openSectionEdit,
  useSectionEdit,
  useSectionRestriction,
} from "./section-editing";
import { sectionTrail, type SectionTarget } from "./section-edit";
import { LazyAuthoringAids } from "./authoring/lazy-authoring-aids";
import { LazyDirectiveInspector } from "./authoring/lazy-directive-inspector";
import {
  bundleEntries,
  chapterAt,
  mayHoldParts,
  parseBundleText,
  placeOfPick,
  resolvePlace,
  type BundleEntry,
  type BundlePick,
  type BundlePlace,
} from "./bundle-parts";
import { BundlePartsList } from "./bundle-parts-list";
import { DocumentContents } from "./document-contents-panel";
import { bodyWords } from "./document-web/reading-time";
import { useIncludedWords } from "./document-web/include-words";
import { CommentsReader } from "../comments/comments-reader";
import { popTopLayer } from "../shell/layer-stack";
import { FloatingComposer } from "../comments/floating-composer";
import { headingLineOfId } from "./section-heading-line";
import { OpenSectionContext } from "./blocks/faq-block";
import { includedWebLayoutExtension } from "./document-web/web-layout-extension";
import { readerWebLayoutExtension } from "./document-web/masthead-extension";
import { useMastheadFacts } from "./document-web/masthead-facts";
import {
  IncludeLayoutContext,
  WebIncludeRulesContext,
  type WebIncludeRules,
} from "./figures/document-include";
import { documentArchetype, type Archetype } from "./document-web/archetype";
import { hubBlocksExtension } from "./document-web/hub-blocks-extension";
import { useIncludedTexts } from "./document-web/include-words";
import { FigureLightboxProvider } from "./figures/figure-lightbox-dialog";
import { WebSectionMenu, useWebMenu } from "./document-web/web-section-menu";
import { useReadingAnchor } from "./reading-anchor";
import { useFigureReturnSource } from "./figure-return-source"; // DG-285 A18
import { deriveWebMenu, plainWords } from "./document-web/web-menu";
import { ImageAssetPicture } from "./image-asset-preview";
import type { PictureSource } from "./image-asset-page";
import {
  documentLinksExtension,
  headingLinesExtension,
  maskPartHeads,
  shownRangeExtension,
} from "./bundle-parts-extension";
import {
  editorModeActions,
  editorModeStore,
  phoneLayout,
  useEditorPreferences,
  type DocumentLayout,
} from "../document-editor/editor-mode-store";
import {
  usePreviewPreferences,
  previewViewActions,
} from "./preview-view-store";
import {
  ToolbarSlotContext,
  type ToolbarSlot,
} from "../document-editor/toolbar/toolbar-slot";
import { FixedToolbar } from "../document-editor/toolbar/fixed-toolbar";
import {
  BlockPanelDocked,
  BlockPanelDockProvider,
} from "../document-editor/block-panel-dock";
import {
  sourceToolContext,
  sourceToolGroups,
  type SourceInserts,
  type SourceToolContext,
} from "../document-editor/source-tools";
import { createPortal } from "react-dom";
import {
  bindSourceCursor,
  monacoSourceCursor,
  useStorySurface,
} from "../story-editor/store";
import {
  observeStorySource,
  resetStoryHistory,
  routeStoryUndoKeys,
  useStoryHistory,
} from "../story-editor/story-history";
import {
  ProfileWorkspaceContext,
  profileArea,
  profileSourceReadOnly,
  type ProfileArea,
  type ProfileWorkspace,
} from "./profile/profile-area";
import { ProfileEditorToggle } from "./profile/profile-editor-toggle";

/** The workspace's strings, in one place (`conventions/i18n-strings`). */
export const MARKDOWN_WORKSPACE_LABELS = {
  region: "Document",
  preview: "Preview",
  source: "Source",
  sourceLabel: "Markdown source",
  imageSourceLabel: "Image description (YAML)",
  picture: "Picture",
  views: "View",
  resize: "Resize source and preview",
  loadingEditor: "Opening the source editor…",
  loadingPages: "Opening the pages…",
  loadingTemplate: "Opening the template preview…",
  loadingStoryTemplate: "Opening the slides…",
  storyWithoutTemplate:
    "This story names no design and no default design is set. Add template: to its front matter to see its slides.",
  loadingPage: "Opening the page…",
  sourceToolbar: "Markdown source",
  empty: "This document is empty",
  emptyDetail: "Choose Edit to write it in Markdown.",
  tabHint: "switches Tab between indenting and moving focus out of the editor.",
  sectionTrail: "Section being edited",
  wholeDocument: "Edit whole document",
} as const;

/**
 * Which content area the document page shows for a kind: the text workspace ("markdown": the
 * source beside a preview) for a document and, DG-145, for an Image asset (its descriptor beside
 * the picture), the diagram workspace (canvas, YAML editor, lenses) for every diagram kind.
 */
export function workspaceFor(kind: DocumentKind): "markdown" | "diagram" {
  return heldAsPlainText(kind) ? "markdown" : "diagram";
}

/** Monaco's `editor.action.toggleTabFocusMode` chord (as over the YAML editor). */
const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad|od)/.test(navigator.platform);
const TAB_FOCUS_KEYS = IS_MAC ? ["Ctrl", "Shift", "M"] : ["Ctrl", "M"];

/** Keep Monaco on its <textarea> surface, as the YAML editor does (editor-pane.tsx). */
const EDITOR_OPTIONS = {
  editContext: false,
  wordWrap: "on",
  // Prose is not code: no word completions pop up while typing (the slash menu and the
  // reference picker are the aids; owner report 2026-10-18).
  quickSuggestions: false,
  wordBasedSuggestions: "off",
  suggestOnTriggerCharacters: false,
  // Markdown has no document-highlight provider.
  occurrencesHighlight: "off",
  fixedOverflowWidgets: true,
  // DG-284 (owner report 2026-10-31): the overview ruler drew the cursor's mark and its border
  // in the pane's top-right corner, beside an open panel. Its problem and find marks stay.
  hideCursorInOverviewRuler: true,
  overviewRulerBorder: false,
} as const satisfies CodeEditorProps["options"];

// Imported lazily so this module (the preview, the page choice) loads outside a browser, where
// Monaco cannot; the app bundle already holds the editor for the YAML pane.
const CodeEditor = lazy(() => import("../editor/recoverable-code-editor"));

/**
 * DG-145: set while the page shows an Image asset. The source pane then edits the YAML
 * descriptor (no Markdown aids or fields) and the preview side draws the version's picture.
 */
export const ImagePictureContext = createContext<PictureSource | null>(null);

/**
 * DG-222: set while the page shows a brand template (kind `story-template`). Its preview
 * side draws the template preview (`template-preview.tsx`) instead of the Markdown preview.
 */
export const TemplatePreviewContext = createContext(false);

/**
 * DG-247: set while the preview draws the Web presentation (the result's view `web`, never a
 * research bundle): the live preview lays its blocks out on the Web grid.
 */
export const WebPresentationContext = createContext(false);

// Imported lazily: the template parser, compiler and renderer load only for a template's page.
const TemplatePreview = lazy(() => import("./template-preview"));

/** A brand template's preview side over the text the page holds. */
function TemplatePreviewPane() {
  const text = useMarkdownText();
  // DG-652: keyed, so another template is never drawn with the theme read for this one.
  const path = useSyncExternalStore(
    markdownTextStore.subscribe,
    () => markdownTextStore.get().path,
    () => markdownTextStore.get().path,
  );
  return (
    <Suspense
      fallback={
        <StatePanel
          kind="loading"
          title={MARKDOWN_WORKSPACE_LABELS.loadingTemplate}
        />
      }
    >
      <TemplatePreview key={path} text={text} />
    </Suspense>
  );
}

export function useMarkdownText(): string {
  return useSyncExternalStore(
    markdownTextStore.subscribe,
    () => markdownTextStore.get().text,
    () => markdownTextStore.get().text,
  );
}

export function useMarkdownLoadCount(): number {
  return useSyncExternalStore(
    markdownTextStore.subscribe,
    () => markdownTextStore.get().loadCount,
    () => markdownTextStore.get().loadCount,
  );
}

/** The 1-based line and column of string offset `offset` in `text`. */
function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let col = 1;
  const end = Math.max(0, Math.min(offset, text.length));
  for (let i = 0; i < end; i++) {
    if (text[i] === "\n") {
      line += 1;
      col = 1;
    } else col += 1;
  }
  return { line, col };
}

/**
 * The server's diagnostics of a revision (string offsets into `text`) as the YAML editor's
 * problem list shows a compile's issues.
 */
export function diagnosticIssues(
  diagnostics: readonly Diagnostic[],
  text: string,
): DiagramIssue[] {
  return diagnostics.map((diagnostic) => {
    const range = diagnostic.range;
    const start = range ? lineCol(text, range[0]) : null;
    const end = range ? lineCol(text, range[1]) : null;
    return {
      stage: "dialect",
      path: "",
      code: diagnostic.code ?? "document",
      message: diagnostic.message,
      severity: diagnostic.severity,
      ...(range && start && end
        ? { range: { start, end, offset: [range[0], range[1]] } }
        : {}),
    } as DiagramIssue;
  });
}

/**
 * The server's diagnostics of the saved text, without the ones the client computes itself
 * (`frontMatterIssues`: a document kind's messages and, DG-146, a research bundle part's): those
 * follow the text being edited, so the server's copies are left out of the problem list and each
 * message shows once. `computedByClient` decides from the saved text which ones those are; every
 * other server diagnostic (the body parser's, its part diagnostics among them) stays. DG-178: a
 * decoration's warning is the client's when it gives the same one for the saved text with the
 * tenant's current pieces (`designPieces()`), the pieces the server checked it against. DG-569:
 * the server checks them against the saved text's own design artwork first (`own`), so the client
 * does too (`contentDesignPieces`).
 */
export function serverIssues(
  diagnostics: readonly Diagnostic[],
  savedText: string,
  own?: ContentArtwork,
): DiagramIssue[] {
  const clientComputed = computedByClient(
    savedText,
    contentDesignPieces(own).map((piece) => piece.slug),
  );
  return diagnosticIssues(
    diagnostics.filter((diagnostic) => !clientComputed(diagnostic)),
    savedText,
  );
}

/**
 * The front matter's messages for `text`, from the client (`frontMatterIssues`), each on the line
 * of the field it is about: the field's own line, or the opening `---` when it is not written. A
 * research bundle part's message (DG-146) sits on the line its range starts on: the field's line,
 * the part's opening `---` or its `::part` marker.
 */
export function frontMatterLineIssues(text: string): DiagramIssue[] {
  return lineIssues(text, frontMatterIssues(text));
}

/** Front matter messages, each with the range of the whole line it is on. */
function lineIssues(
  text: string,
  issues: readonly (FrontMatterIssue | StoryFrontMatterIssue)[],
): DiagramIssue[] {
  if (!issues.length) return [];
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    starts.push(i + 1);
  return issues.map((issue) => {
    // Front matter opens on the first line.
    const line = issue.line ?? 1;
    // The line's text, without a byte order mark or the line ending (Monaco shows neither).
    const from = line === 1 && text.startsWith(BOM) ? 1 : starts[line - 1]!;
    const next = starts[line] ?? text.length + 1;
    const to = Math.max(from, next - (text[next - 2] === "\r" ? 2 : 1));
    return {
      stage: issue.stage,
      path: issue.path,
      code: issue.code,
      message: issue.message,
      severity: issue.severity,
      range: {
        start: { line, col: 1 },
        end: { line, col: to - from + 1 },
        offset: [from, to],
      },
    } as DiagramIssue;
  });
}

/** What a fill needs from the source editor: Monaco's `pushUndoStop`. */
export interface UndoStops {
  pushUndoStop(): unknown;
}

/**
 * The fields panel's wiring in the source pane: a fill stores the whole next text through the
 * same path as typing (`markdownTextActions.setText`), so it saves like an edit. The editor
 * applies a stored text as one edit with no undo stop of its own, so the fill first closes the
 * typing before it (one undo then takes back the fill alone) and marks itself `filled`, for the
 * pane to close the fill's own group once the editor has applied it.
 */
export function sourceFieldsProps(
  text: string,
  readOnly: boolean,
  editor: () => UndoStops | null | undefined = () => null,
  filled: () => void = () => {},
): { text: string; onChange: (next: string) => void; readOnly: boolean } {
  return {
    text,
    onChange: (next) => {
      editor()?.pushUndoStop();
      filled();
      markdownTextActions.setText(next);
    },
    readOnly,
  };
}

/**
 * The rendered Markdown, read-only and safe: what readers and the right-hand pane show.
 * `extensions` pass through to the renderer (`DocumentationMarkdown`). DG-247: with
 * `presentation="web"` the pane is the Web grid's container (`document-web/web-grid.css`) and
 * the text takes the pane's width; the grid keeps the body to its measure.
 */
export function MarkdownPreview({
  text,
  headingId,
  extensions,
  header,
  presentation,
  overlay,
  margin = false,
  menu,
  place = null,
  archetype = null,
}: {
  text: string;
  headingId?: string;
  extensions?: readonly MarkdownExtension[];
  /** Drawn above the rendered text inside the pane (the approval summary). */
  header?: ReactNode;
  presentation?: "web";
  /** DG-208: drawn over the rendered text, in the pane's scrolled content (comment marks). */
  overlay?: ReactNode;
  /**
   * DG-208 (owner decision 2026-10-27, 11): room on the right for the overlay's chips, beside
   * the text and never over it. Only the result beside the visual editor asks for it.
   */
  margin?: boolean;
  /**
   * DG-248: the Web presentation's section navigation, held at the top of the pane as it scrolls.
   * The reader docks its outline in the shared inspector; standalone previews keep a compact bar.
   */
  menu?: ReactNode;
  /** DG-284: whose reading place the pane keeps (`reading-anchor.ts`); absent: none is kept. */
  place?: ReadingPlace | null;
  /**
   * DG-377 (RS-33 contract 4 section 1): the Web presentation's archetype, the container's
   * `data-archetype`; ignored outside the Web presentation.
   */
  archetype?: Archetype | null;
}) {
  const fallbackId = useId();
  const id = headingId ?? fallbackId;
  const web = presentation === "web";
  const scroller = useRef<HTMLElement>(null);
  const announcement = useReadingAnchor(scroller, {
    documentId: place?.documentId ?? null,
    revisionId: place?.revisionId ?? null,
    ready: true,
    section: place?.section,
  });
  useFigureReturnSource(scroller, { active: Boolean(place), ready: true });
  return (
    <section
      ref={scroller}
      aria-labelledby={id}
      data-slot="markdown-preview"
      data-presentation={presentation}
      data-archetype={web && archetype ? archetype : undefined}
      className={cn(
        "h-full min-h-0 w-full overflow-auto overscroll-contain bg-background",
        overlay !== undefined && "relative",
        overlay !== undefined && margin && "pr-24",
      )}
    >
      {menu}
      {overlay}
      {place ? (
        <p role="status" className="sr-only">
          {announcement}
        </p>
      ) : null}
      <div
        className={
          web
            ? "flex w-full flex-col gap-4 py-6"
            : "mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-6"
        }
      >
        {/* The page's h1 is the top bar's location; the preview's headings start below. */}
        <h2 id={id} className="sr-only">
          {MARKDOWN_WORKSPACE_LABELS.preview}
        </h2>
        {/* The approval summary follows the centred prose measure. */}
        {web && header ? (
          <div data-slot="markdown-preview-header" className="px-6">
            {header}
          </div>
        ) : (
          header
        )}
        {text.trim() ? (
          <DocumentationMarkdown
            text={text}
            extensions={extensions}
            variant="document"
          />
        ) : (
          <StatePanel
            kind="empty"
            title={MARKDOWN_WORKSPACE_LABELS.empty}
            description={MARKDOWN_WORKSPACE_LABELS.emptyDetail}
          />
        )}
      </div>
    </section>
  );
}

const BOM = "\uFEFF";

/**
 * The text as Monaco holds it: without a leading byte order mark, and with every line ending
 * turned into the model's one (CRLF when more than half the breaks have a carriage return,
 * else LF; monaco-editor `pieceTreeTextBufferBuilder`). Giving the editor this text keeps its
 * controlled-value sync from "correcting" a document on open, which would save a new revision
 * nobody typed.
 */
export function editorText(stored: string): string {
  return withLineEnding(stored, majorityLineEnding(stored));
}

function majorityLineEnding(stored: string): string {
  const breaks = stored.match(/\r\n|\r|\n/g);
  if (breaks === null) return "\n";
  const withCr = breaks.filter((b) => b !== "\n").length;
  return withCr > breaks.length / 2 ? "\r\n" : "\n";
}

/** `stored` as a Monaco model with line ending `eol` holds it (no byte order mark). */
function withLineEnding(stored: string, eol: string): string {
  const text = stored.startsWith(BOM) ? stored.slice(1) : stored;
  return text.replace(/\r\n|\r|\n/g, eol);
}

/**
 * The stored text for what the editor reports: unchanged when the editor only shows `stored`
 * (nothing was typed), else the typed text with the document's byte order mark kept.
 * `modelEol` is the open model's line ending: a model keeps the one it was created with, so a
 * text that arrives later (the server's newer head) is shown converted to it, and that
 * conversion is not an edit either.
 */
export function storedText(
  editor: string,
  stored: string,
  modelEol?: string,
): string {
  if (
    editor === editorText(stored) ||
    (modelEol !== undefined && editor === withLineEnding(stored, modelEol))
  )
    return stored;
  return stored.startsWith(BOM) && !editor.startsWith(BOM)
    ? `${BOM}${editor}`
    : editor;
}

/**
 * What the source editor is given and how it reports back (`SourcePane`): the text as Monaco
 * holds it, and a change handler that stores the typed text, or nothing when the editor only
 * echoes the stored one.
 */
export function sourceProps(
  stored: string,
  current: () => string,
  setText: (text: string) => void,
  modelEol: () => string | undefined,
): { value: string; onChange: (typed: string) => void } {
  return {
    value: editorText(stored),
    onChange: (typed) => setText(storedText(typed, current(), modelEol())),
  };
}

/**
 * DG-145: how the source pane edits the shown text: a document's Markdown with its authoring aids
 * and front-matter checks, or an Image asset's YAML descriptor with neither (the pane then also
 * shows no fields panel or directive inspector).
 */
export function sourceEditing(image: boolean) {
  return image
    ? ({
        language: "yaml",
        extension: "yaml",
        label: MARKDOWN_WORKSPACE_LABELS.imageSourceLabel,
        aids: false,
      } as const)
    : ({
        language: "markdown",
        extension: "md",
        label: MARKDOWN_WORKSPACE_LABELS.sourceLabel,
        aids: true,
      } as const);
}

/**
 * A problem chosen in the top bar's Done list (owner report 2026-10-18): where the source editor
 * puts its cursor once it shows. The visual editor has no lines, so a problem opens the source.
 */
const sourceReveal = createStore<{
  at: { line: number; col: number } | null;
  /** The document the place is in; null for whichever source shows (Done's list). */
  path: string | null;
  request: number;
  /** DG-225: false leaves the focus where it is (a story panel's Validation entry). */
  focus?: boolean;
}>({ at: null, path: null, request: 0 });

function showSource(image: boolean) {
  modeActions.setPhonePane("editor");
  // An Image asset's descriptor is always edited in the source.
  const { editor, layout } = editorModeStore.get();
  if (!image && editor !== "source") editorModeActions.setEditor("source");
  // The result alone has no editor: the source comes back beside it.
  if (layout === "result") editorModeActions.setLayout("split");
}

function revealInSource(issue: DiagramIssue, image: boolean) {
  showSource(image);
  sourceReveal.set((state) => ({
    at: issue.range?.start ?? { line: 1, col: 1 },
    path: null,
    request: state.request + 1,
  }));
}

/**
 * DG-262: the source editor of the document at `path` puts its cursor at `line`:`col` once it
 * shows (a project's *Add release* opens the releases document at its new heading). Another
 * document's source, mounted meanwhile, leaves the place for this one.
 */
export function revealDocumentSource(
  path: string,
  at: { line: number; col: number },
) {
  showSource(false);
  sourceReveal.set((state) => ({ at, path, request: state.request + 1 }));
}

/**
 * DG-225: a story's Validation entry chosen beside its source (Source or Split): the source
 * editor puts its cursor on `line` and scrolls to it; the focus stays in the story panel, so its
 * fix button is the next Tab. The view does not change.
 */
function revealStoryLine(path: string, line: number) {
  sourceReveal.set((state) => ({
    at: { line, col: 1 },
    path,
    request: state.request + 1,
    focus: false,
  }));
}

/**
 * DG-178: the text's `::decoration` lines that name no current design piece (DG-569: of the
 * document's own design artwork `own` first, then the tenant's pieces, `contentDesignPieces`;
 * the release's pieces with the tenant's added ones, without its retired ones), as the server
 * words them and against the same pieces the server checks (`currentDesignSlugs`); they follow
 * the text being edited, so `computedByClient` leaves out the server's copies of them. DG-328
 * E1: one naming a piece the published default theme retired says so and names the piece.
 */
export function decorationIssues(
  text: string,
  own?: ContentArtwork,
): DiagramIssue[] {
  return diagnosticIssues(
    withRetiredNames(
      text,
      savedDecorationDiagnostics(
        text,
        contentDesignPieces(own).map((piece) => piece.slug),
      ),
      retiredSlugs(own),
    ),
    text,
  );
}

/**
 * A story's problems while it is edited: its front matter against its template's kinds, never the
 * document kinds (`storyFrontMatterIssues`), and the saved text's server diagnostics. Decorations
 * are a document's. The client's L-001 stands in for the saved text's copy, as a document's own
 * front matter messages do: the list shows each once and follows the typing.
 */
function storyProblems(
  text: string,
  savedIssues: DiagramIssue[],
  rules: StoryKindRules | null,
): DiagramIssue[] {
  const own = lineIssues(text, storyFrontMatterIssues(text, rules));
  return [
    ...own,
    ...(own.length
      ? savedIssues.filter((i) => i.code !== STORY_FRONT_MATTER_CODE)
      : savedIssues),
  ];
}

/**
 * The document's problems while it is edited: the front matter's and its decorations' (DG-178),
 * following the text being edited, and the saved text's server diagnostics (`savedIssues`). An
 * Image asset's descriptor has no front matter or body: only the server's diagnostics apply. A
 * story (`story` holds its template's contract, or null while that is not known) has rules of its
 * own: `storyProblems`. DG-328 E1: `designArt`, the art the document's design draws with
 * (`useDocumentDesignArt`), flags each retired piece it places (`designArtIssues`).
 */
export function documentProblems(
  text: string,
  savedIssues: DiagramIssue[],
  image: boolean,
  story: { rules: StoryKindRules | null } | null = null,
  designArt: DocumentDesignArt | null = null,
): DiagramIssue[] {
  if (story) return storyProblems(text, savedIssues, story.rules);
  return image
    ? savedIssues
    : [
        ...frontMatterLineIssues(text),
        ...decorationIssues(text, designArt?.artwork),
        ...diagnosticIssues(designArtIssues(text, designArt), text),
        ...savedIssues,
      ];
}

/**
 * A refused save as problems of the list on Done, so the reason shows from every view and on a
 * phone. The first entry says the whole reason at the first named place; every further place the
 * server names has an entry of its own, with its own sentence. An entry reveals its line, or the
 * first line of its slide.
 */
function refusedSaveIssues(
  message: string,
  text: string,
  problems: readonly RefusedProblem[],
): DiagramIssue[] {
  const placed = problems.filter((p) => p.sceneId !== null || p.line !== null);
  // The slide by its id where it has one: typing since the refusal may have moved it.
  const slides = placed.some((p) => p.sceneId)
    ? parsePresentation(text).slides
    : undefined;
  const lineOf = (p: RefusedProblem | undefined) =>
    (p?.sceneId
      ? slides?.find((slide) => slide.attributes?.id === p.sceneId)?.line
      : undefined) ??
    p?.line ??
    undefined;
  const issue = (said: string, line: number | undefined) =>
    ({
      stage: "dialect",
      path: "",
      code: "save-refused",
      severity: "error",
      message: said,
      ...(line
        ? {
            range: {
              start: { line, col: 1 },
              end: { line, col: 1 },
              offset: [0, 0],
            },
          }
        : {}),
    }) as DiagramIssue;
  return [
    issue(message, lineOf(placed[0])),
    ...placed.slice(1).map((p) => issue(p.message, lineOf(p))),
  ];
}

/** The document's problems, published for the top bar's Done button while it is edited. */
export function PublishedProblems({
  path,
  savedIssues,
  descriptor,
  sourceOnly,
  story,
}: {
  path: string;
  savedIssues: DiagramIssue[];
  /** The text is a YAML descriptor (an Image asset's, a profile's): no front matter. */
  descriptor: boolean;
  /** The text has no visual editor (an Image asset): a problem never switches editors. */
  sourceOnly: boolean;
  /** The text is a story: its template's rules, not a document's. */
  story: boolean;
}) {
  const text = useMarkdownText();
  // DG-178: an administrator's added or retired piece changes the decorations' problems.
  const designVersion = useDesignOverrides().version;
  // DG-328 E1: the design's art, to flag a retired piece it places (DG-326: as its approval holds it).
  const approval = approvalSourceOf(useShownManagedDocument(path));
  const designArt = useDocumentDesignArt(text, !descriptor && !story, approval);
  const rules = useStoryKindRules(text, story);
  // A story's refused save, and a document's when the server names what it refused.
  const refusal = useManagedEditing((s) =>
    s.status.kind === "invalid" &&
    (story || s.status.problems) &&
    s.documentId !== null &&
    managedPath(s.documentId) === path
      ? s.status
      : null,
  );
  const issues = useMemo(
    () => [
      ...(refusal
        ? refusedSaveIssues(refusal.message, text, refusal.problems ?? [])
        : []),
      ...documentProblems(
        text,
        savedIssues,
        descriptor,
        story ? { rules } : null,
        designArt,
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [
      text,
      savedIssues,
      descriptor,
      story,
      rules,
      refusal,
      designVersion,
      designArt,
    ],
  );
  useEffect(
    () =>
      publishEditProblems({
        path,
        issues,
        reveal: (issue) => revealInSource(issue, sourceOnly),
      }),
    [path, issues, descriptor, sourceOnly],
  );
  return null;
}

/** The Markdown source in Monaco, with the Tab hint the YAML editor has. */
function SourcePane({
  path,
  readOnly,
  savedIssues,
  bindCursor,
}: {
  path: string;
  readOnly: boolean;
  /** The saved text's server diagnostics, without the client's front-matter ones. */
  savedIssues: DiagramIssue[];
  /**
   * DG-225: a story's slides follow the cursor and the cursor the slides' selection, while the
   * editor is mounted (`story-editor/store.ts`); returns the unbind. Keep it stable.
   */
  bindCursor?: (editor: MonacoCodeEditor) => () => void;
}) {
  const text = useMarkdownText();
  // DG-145, DG-260: an Image asset's or a profile's YAML descriptor, without Markdown aids.
  const profile = useContext(ProfileWorkspaceContext);
  const image = useContext(ImagePictureContext) !== null || profile !== null;
  const editing = sourceEditing(image);
  const aids = editing.aids;
  // The editor is marked invalid while the document has errors (Done lists them).
  const designVersion = useDesignOverrides().version;
  const shown = useShownManagedDocument(path);
  const story = shown?.document.kind === "story";
  const storyRules = useStoryKindRules(text, story);
  const designArt = useDocumentDesignArt(
    text,
    !image && !story,
    approvalSourceOf(shown),
  );
  const issues = useMemo(
    () =>
      documentProblems(
        text,
        savedIssues,
        image,
        story ? { rules: storyRules } : null,
        designArt,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [text, savedIssues, image, story, storyRules, designVersion, designArt],
  );
  const loadCount = useMarkdownLoadCount();
  const hintId = useId();
  const editorRef = useRef<MonacoCodeEditor | null>(null);
  // DG-139: the mounted editor, for the authoring aids.
  const [authoringEditor, setAuthoringEditor] =
    useState<MonacoCodeEditor | null>(null);
  useEffect(
    () =>
      authoringEditor && bindCursor ? bindCursor(authoringEditor) : undefined,
    [authoringEditor, bindCursor],
  );
  // DG-365 (RS-32 D6): a story's source has no undo of its own: its keys step the story's one
  // history, which Story and Slides step too, so one press is one step in every view.
  useEffect(() => {
    const node = story && !readOnly ? authoringEditor?.getDomNode() : null;
    return node
      ? routeStoryUndoKeys(
          node,
          path,
          () => markdownTextStore.get().text,
          markdownTextActions.setText,
        )
      : undefined;
  }, [story, readOnly, authoringEditor, path]);
  const [makeSelection, setMakeSelection] = useState<MakeSelection | null>(
    null,
  );
  // DG-254: while a section of the document is edited, the editor shows that section alone.
  useSectionRestriction(
    image || readOnly ? null : authoringEditor,
    path,
    makeSelection,
  );
  // DG-158: the toolbar over the source, in the page's header slot; its context follows the
  // caret (the active block style, the lists) and the aids' inserts.
  const slot = useContext(ToolbarSlotContext);
  const [inserts, setInserts] = useState<SourceInserts | null>(null);
  const [toolContext, setToolContext] = useState<SourceToolContext | null>(
    null,
  );
  const sourceGroups = useMemo(() => sourceToolGroups(), []);
  useEffect(() => {
    const editor = authoringEditor;
    if (!editor || !slot) {
      setToolContext(null);
      return;
    }
    const none = () => {};
    const refresh = () =>
      setToolContext(
        sourceToolContext(editor, readOnly, {
          insertPicture: inserts?.insertPicture ?? none,
          insertReference: inserts?.insertReference ?? none,
          ...(inserts?.insertBlock ? { insertBlock: inserts.insertBlock } : {}),
          ...(inserts?.insertChart ? { insertChart: inserts.insertChart } : {}),
        }),
      );
    refresh();
    const subscriptions = [
      editor.onDidChangeCursorPosition(refresh),
      editor.onDidChangeModelContent(refresh),
    ];
    return () => subscriptions.forEach((s) => s.dispose());
  }, [authoringEditor, readOnly, inserts, slot]);
  // A field fill waiting for the editor to apply it (`sourceFieldsProps`).
  const fillPending = useRef(false);
  useEffect(() => {
    if (!fillPending.current) return;
    fillPending.current = false;
    // The editor's controlled-value sync (a child effect, so it ran first) has applied the
    // fill; closing its group keeps the next typing or paste out of the fill's undo.
    editorRef.current?.pushUndoStop();
  }, [text]);
  // A problem chosen in Done's list: the cursor goes to it, also when this pane just opened.
  const revealRequest = useSyncExternalStore(
    sourceReveal.subscribe,
    () => sourceReveal.get().request,
    () => sourceReveal.get().request,
  );
  useEffect(() => {
    const { at, path: wanted, focus } = sourceReveal.get();
    if (!authoringEditor || !at || (wanted !== null && wanted !== path)) return;
    sourceReveal.set({ at: null, path: null, focus: undefined });
    authoringEditor.setPosition({ lineNumber: at.line, column: at.col });
    authoringEditor.revealLineInCenter(at.line);
    if (focus !== false) authoringEditor.focus();
  }, [revealRequest, authoringEditor, path]);
  return (
    <div
      data-slot="markdown-source"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <div className="relative min-h-0 flex-1 after:pointer-events-none after:absolute after:inset-0 has-[textarea:focus-visible]:after:focus-ring-static-inset">
        <Suspense
          fallback={
            <StatePanel
              kind="loading"
              title={MARKDOWN_WORKSPACE_LABELS.loadingEditor}
            />
          }
        >
          <CodeEditor
            data-slot="markdown-source-editor"
            // A newly loaded document gets a new editor, so undo starts at the load (as the
            // YAML editor's `key={loadCount}`).
            key={loadCount}
            path={`document/${encodeURIComponent(path)}/${loadCount}.${editing.extension}`}
            {...sourceProps(
              text,
              () => markdownTextStore.get().text,
              markdownTextActions.setText,
              () => editorRef.current?.getModel()?.getEOL(),
            )}
            onMount={(editor, monacoApi) => {
              editorRef.current = editor;
              // DG-137: a save's ids join the undo step of the change that caused it.
              const selection: MakeSelection = (a, b, c, d) =>
                new monacoApi.Selection(a, b, c, d);
              attachEditor("markdown", editor, selection);
              setMakeSelection(() => selection);
              setAuthoringEditor(editor);
            }}
            language={editing.language}
            height="100%"
            readOnly={readOnly}
            ariaLabel={profile?.sourceLabel ?? editing.label}
            ariaInvalid={issues.some((issue) => issue.severity === "error")}
            ariaDescribedBy={hintId}
            contextMenu="brand"
            options={EDITOR_OPTIONS}
          />
        </Suspense>
        {aids ? (
          <LazyAuthoringAids
            editor={authoringEditor}
            readOnly={readOnly}
            path={path}
            onInserts={setInserts}
          />
        ) : null}
      </div>
      {slot?.element && toolContext
        ? createPortal(
            <FixedToolbar
              groups={sourceGroups}
              context={toolContext}
              label={MARKDOWN_WORKSPACE_LABELS.sourceToolbar}
              className="h-full w-full border-b-0 bg-transparent px-0"
            />,
            slot.element,
          )
        : null}
      {/* DG-140: the document's unfilled placeholders, in the File menu's Properties window. */}
      {image ? null : (
        <DocumentPropertiesDialog
          {...sourceFieldsProps(
            text,
            readOnly,
            () => editorRef.current,
            () => {
              fillPending.current = true;
            },
          )}
        />
      )}
      {image ? null : (
        <div className="max-h-[40%] shrink-0 overflow-y-auto border-t px-3 py-2 empty:hidden">
          <LazyDirectiveInspector
            editor={authoringEditor}
            readOnly={readOnly}
            documentId={shown?.document.id ?? null}
            // DG-145: the server refuses a promote from a private copy or draft; no button there.
            promotable={
              shown?.document.visibility === "shared" &&
              shown.document.lineage === null
            }
          />
        </div>
      )}
      {/* Owner report 2026-10-18: no hint line under the editor; screen readers still hear it. */}
      <p id={hintId} className="sr-only">
        {TAB_FOCUS_KEYS.map((key, index) => (
          <span key={key}>
            {index > 0 && "+"}
            <Kbd>{key}</Kbd>
          </span>
        ))}{" "}
        {MARKDOWN_WORKSPACE_LABELS.tabHint}
      </p>
    </div>
  );
}

// DG-163: the paged view loads Paged.js with it, as the PDF export does.
const PagedView = lazy(() =>
  import("./paged-view").then((module) => ({ default: module.PagedView })),
);

// DG-158: the visual editor is loaded with its pane, like Monaco: the engine is not part of
// the page's first load.
const VisualPane = lazy(() =>
  import("./markdown-visual-pane").then((module) => ({
    default: module.VisualPane,
  })),
);

/** DG-379: the hosted read of what changed since the reader's previous view. */
const readChangedSinceVisit = (
  documentId: string,
  shown: { publicationId: string } | { revisionId: string },
  signal: AbortSignal,
) => managedClient().getDocumentChangedSinceVisit(documentId, shown, signal);

/** What the page's references add to the live preview: the saved revision's parts and a header. */
export const PreviewReferencesContext = createContext<{
  references: DocumentReferences | null;
  header: ReactNode;
  /** What the references are about (`referencesScope`). */
  scope: string | null;
  /** DG-208: what the reading view draws over its text (`ReadingOverlayContext`). */
  reading?: ((text: string, paged?: boolean) => ReactNode) | null;
  /**
   * Whether the references read has answered (`useDocumentReferencesState`): a `null` answer
   * then is a failure, not a read still on its way. Absent: not known, as while loading.
   */
  settled?: boolean;
}>({ references: null, header: null, scope: null });

/**
 * The live preview of the edited text. DG-146: a document link with a part or a section opens
 * that page there (`documentLinksExtension`); `before` and `after` are extensions run before and
 * after the body's own (a research bundle's range filter, its heading lines), and `drawn` is the
 * text the renderer is given when it is not the edited text itself (the same length: a research
 * bundle's text with its part heads blanked, `maskPartHeads`).
 */
export function LivePreview({
  before,
  after,
  drawn,
}: {
  before?: readonly MarkdownExtension[];
  after?: readonly MarkdownExtension[];
  drawn?: string;
} = {}) {
  const text = useMarkdownText();
  const { references, header, scope, settled } = useContext(
    PreviewReferencesContext,
  );
  const web = useContext(WebPresentationContext);
  const reading = useContext(ReadingOverlayContext);
  const margin = useContext(CommentMarginContext);
  const name = useContext(PagedInputContext)?.name ?? "";
  const body = useBodyExtensions(text, references, scope);
  const shown = drawn ?? text;
  const paged = useContext(PagedInputContext);
  const place = useReadingPlace();
  // DG-467: the document design's default frame for diagram embeds without their own, as the
  // Pages view and the PDF read it (`print-document.tsx`); null until read, or none chosen.
  const diagramFrame =
    useDocumentDesignArt(shown, paged !== null, paged?.approval ?? null)
      ?.diagramFrame ?? null;
  // DG-373: what the masthead's trust strip says, from the page's document and references.
  const masthead = useMastheadFacts(
    web ? paged?.path : null,
    references,
    shown,
  );
  // DG-247: the Web layout runs last, over the nodes the other extensions drew. DG-249: a main
  // hero drawn from the front matter reads the page's document. DG-373: one drawn by default is
  // the masthead.
  const ownArtwork = useContentArtwork();
  const layout = useMemo(
    () =>
      web
        ? readerWebLayoutExtension(
            shown,
            {
              name: paged?.name ?? "",
              ownerName: paged?.ownerName,
              ownerId: paged?.ownerId,
              publicationNumber: paged?.shownPublication,
              updatedAt: paged?.updatedAt,
            },
            masthead,
            paged?.path,
            ownArtwork,
          )
        : null,
    [web, shown, paged, masthead, ownArtwork],
  );
  // DG-377 (RS-33 contract 4): the Web view's archetype, from the kind, the `reader` key and the
  // directory blocks of the text and of the texts its includes draw; and its hub blocks (directory
  // rows, route cards, shared tables, M2), run just before the layout.
  // DG-378 (RS-33 contract 4 §5): the end matter's facts and the section links, from the page's
  // document, its references and its folder's listing.
  const endMatter = useWebEndMatter(
    web ? paged?.path : null,
    references,
    settled === true,
  );
  const included = useIncludedTexts(web ? shown : null, references);
  const archetype = useMemo(
    () => (web ? documentArchetype(shown, included).archetype : null),
    [web, shown, included],
  );
  const hub = useMemo(
    () => (archetype ? hubBlocksExtension(shown, archetype) : null),
    [shown, archetype],
  );
  const rules = useMemo<WebIncludeRules | null>(
    () => (archetype ? { text: shown, archetype } : null),
    [shown, archetype],
  );
  const extensions = useMemo(
    () => [
      ...(before ?? []),
      ...body,
      documentLinksExtension,
      ...(after ?? []),
      ...(hub ? [hub] : []),
      ...(layout ? [layout] : []),
    ],
    [before, after, body, hub, layout],
  );
  const preview = (
    <MarkdownPreview
      text={shown}
      extensions={extensions}
      header={header}
      presentation={web ? "web" : undefined}
      overlay={reading ? reading(shown) : undefined}
      margin={margin}
      menu={
        web ? (
          <WebSectionMenu
            text={shown}
            references={references}
            name={name}
            archetype={archetype}
          />
        ) : undefined
      }
      place={web ? place : null}
      archetype={archetype}
    />
  );
  // DG-251: in the Web presentation every figure expands into the lightbox. DG-247: an included
  // text is laid out on the page's tracks too. Owner report 2026-11-03: elsewhere (a research
  // bundle's preview) a picture opens in it too.
  return (
    <DiagramFrameDefaultContext.Provider value={diagramFrame}>
      {web ? (
        <IncludeLayoutContext.Provider value={includedWebLayoutExtension}>
          <WebIncludeRulesContext.Provider value={rules}>
            <WebEndMatterContext.Provider value={endMatter}>
              <FigureLightboxProvider>{preview}</FigureLightboxProvider>
            </WebEndMatterContext.Provider>
          </WebIncludeRulesContext.Provider>
        </IncludeLayoutContext.Provider>
      ) : (
        <FigureLightboxProvider figures="pictures">
          {preview}
        </FigureLightboxProvider>
      )}
    </DiagramFrameDefaultContext.Provider>
  );
}

/**
 * DG-208 (owner decision 2026-10-27, 1): what the reading view (View mode) draws over its
 * rendered text, given that text: the page's document comments (`PreviewCommentOverlay`). The
 * page provides it; the reading view's preview draws it (`DocumentPreview` `contents`), and
 * (decision 11) so does the result beside the visual editor (`DocumentPreview` `comments`).
 * DG-271: and every other view of the text: the result beside the source editor, the result
 * alone, a presentation (read-only, the page's choice) and the paged view (`paged`).
 */
export const ReadingOverlayContext = createContext<
  ((text: string, paged?: boolean) => ReactNode) | null
>(null);

/**
 * DG-208 (owner decision 2026-10-27, 11): whether the preview keeps room on its right for the
 * comment chips (`MarkdownPreview` `margin`): the result beside an editor only (DG-271: the
 * source editor's too), so the reading view and every other layout keep their width.
 */
const CommentMarginContext = createContext(false);

/**
 * DG-146: which entry of a research bundle the page shows (`place`, from the page address) and how
 * a pick in the parts list changes it (`onPlace`, which writes the address).
 */
export const BundlePlaceContext = createContext<{
  place: BundlePlace;
  onPlace: (place: BundlePlace) => void;
}>({ place: {}, onPlace: () => {} });

const HEADING_LINES = [headingLinesExtension] as const;

/**
 * A research bundle's preview (DG-146 step 6): the shown entry alone (the topic, or one part's
 * body: never a marker or front matter) and, with `list`, the parts list on its right (phones:
 * below it). Picking a chapter shows its part and scrolls to its heading.
 */
function BundlePreview({
  drawn,
  entries,
  list,
}: {
  /** The text drawn: the edited text with its part heads blanked (`maskPartHeads`). */
  drawn: string;
  entries: BundleEntry[];
  list: boolean;
}) {
  const phone = useIsMobile();
  const { place, onPlace } = useContext(BundlePlaceContext);
  // A picked chapter without an id has no address: the page keeps it by its place in the
  // heading tree (typing above it moves its offset and line, not that) and where to scroll.
  const [picked, setPicked] = useState<{
    part: string | null;
    key: string;
    count: number;
  } | null>(null);
  const { entry, chapter } = resolvePlace(entries, place);
  const target = chapter
    ? chapter
    : picked && picked.part === entry.path && place.section === undefined
      ? chapterAt(entry, picked.key)
      : null;
  const { start, end } = entry;
  const before = useMemo(
    () => [shownRangeExtension(drawn, { start, end })],
    [drawn, start, end],
  );
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<number | null>(null);
  line.current = target?.line ?? null;
  const at = `${entry.path ?? ""}\n${chapter?.id ?? ""}\n${picked?.count ?? 0}`;
  useEffect(() => {
    const preview = box.current?.querySelector<HTMLElement>(
      '[data-slot="markdown-preview"]',
    );
    if (!preview) return;
    const heading =
      line.current === null
        ? null
        : preview.querySelector(`[data-heading-line="${line.current}"]`);
    if (heading) heading.scrollIntoView({ block: "start" });
    else preview.scrollTop = 0;
  }, [at]);
  const pick = (next: BundlePick) => {
    const chosen = next.chapter;
    setPicked((last) =>
      chosen
        ? {
            part: next.part,
            key: chosen.key,
            count: (last?.count ?? 0) + 1,
          }
        : null,
    );
    onPlace(placeOfPick(next));
  };
  return (
    <div
      ref={box}
      data-slot="bundle-preview"
      className={cn(
        "flex h-full min-h-0 w-full min-w-0",
        phone ? "flex-col" : "flex-row",
      )}
    >
      <div className="flex min-h-0 min-w-0 flex-1">
        <LivePreview drawn={drawn} before={before} after={HEADING_LINES} />
      </div>
      {list ? (
        <div
          data-slot="bundle-parts"
          className={cn(
            "shrink-0 overflow-auto bg-background p-2",
            phone ? "max-h-[40%] border-t" : "w-64 border-s",
          )}
        >
          <BundlePartsList
            entries={entries}
            selected={{ part: entry.path, chapter: target?.offset ?? null }}
            onPick={pick}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The page's preview: the live preview as before for a text without parts; a research bundle's
 * preview (`BundlePreview`) for one with parts. A text whose part lines name no valid part keeps
 * the whole preview, its part lines and front matter drawn as nothing (`maskPartHeads`).
 * DG-184: with `contents` (the reading view), the contents panel on the page's left, in the
 * pages view; never for a picture or a research bundle, which keeps its own parts list. DG-247:
 * the web view (the default) draws the live preview on the Web grid. DG-252: the Continuous view
 * is retired; with Pages chosen, until the document's name is known the text stands in its one
 * column beside the contents panel, as the pages will.
 * DG-248 (RS-20 contract §4): the web view has no contents panel; its section menu, at the top
 * of the page, replaces it (and the page's own Comments panel docks in its place).
 */
export function DocumentPreview({
  list = true,
  contents = false,
  comments = false,
  margin = false,
}: {
  list?: boolean;
  contents?: boolean;
  /**
   * DG-208 (owner decision 2026-10-27, 11): a result draws the page's comments too (the
   * reading view, `contents`, always does).
   */
  comments?: boolean;
  /** Beside an editor: the comments in a right margin of their own (`CommentMarginContext`). */
  margin?: boolean;
}) {
  const picture = useContext(ImagePictureContext);
  const template = useContext(TemplatePreviewContext);
  const { view, zoom } = usePreviewPreferences();
  const paged = useContext(PagedInputContext);
  const { reading = null } = useContext(PreviewReferencesContext);
  const bundle = useHoldsParts();
  if (picture !== null) return <ImagePreview source={picture} />;
  if (template) return <TemplatePreviewPane />;
  const withContents = contents && !bundle;
  // DG-163: the paged view, when chosen and when the page knows the document's name.
  if (view === "paged" && paged) {
    const pages = (
      <div className="relative flex h-full min-h-0 w-full flex-col">
        <Suspense
          fallback={
            <StatePanel
              kind="loading"
              title={MARKDOWN_WORKSPACE_LABELS.loadingPages}
            />
          }
        >
          <PagedInputBridge
            zoom={zoom}
            overlay={contents || comments ? reading : null}
          />
        </Suspense>
      </div>
    );
    return withContents ? (
      <IndexedDocumentContents>{pages}</IndexedDocumentContents>
    ) : (
      pages
    );
  }
  const text = (
    <ReadingOverlayContext.Provider
      value={contents || comments ? reading : null}
    >
      <CommentMarginContext.Provider value={margin && comments && !contents}>
        <WebPresentationContext.Provider value={view === "web" && !bundle}>
          <TextPreview list={list} />
        </WebPresentationContext.Provider>
      </CommentMarginContext.Provider>
    </ReadingOverlayContext.Provider>
  );
  return withContents ? (
    <IndexedDocumentContents presentation={view === "web" ? "web" : undefined}>
      {text}
    </IndexedDocumentContents>
  ) : (
    text
  );
}

/** Whether the edited text is a research bundle with parts (its preview is `BundlePreview`). */
function useHoldsParts(): boolean {
  const text = useMarkdownText();
  return useMemo(
    () => mayHoldParts(text) && parseBundleText(text).parts.length > 0,
    [text],
  );
}

/**
 * DG-284 (RS-24 §4, "Reader anchors"): whose reading place the Web and Pages views keep, from
 * the page's references, and the section an address names (a deep link wins over a kept place).
 */
interface ReadingPlace {
  documentId: string;
  revisionId: string | null;
  section?: string;
}

function useReadingPlace(): ReadingPlace | null {
  const { references } = useContext(PreviewReferencesContext);
  const { place } = useContext(BundlePlaceContext);
  const documentId = references?.documentId ?? null;
  const revisionId = references?.revisionId ?? null;
  const section = place.section;
  return useMemo(
    () =>
      documentId
        ? {
            documentId,
            revisionId,
            ...(section !== undefined ? { section } : {}),
          }
        : null,
    [documentId, revisionId, section],
  );
}

/**
 * DG-284 (RS-24 §4, "Canonical heading index"): the pages' contents panel over the document's
 * own heading index, the one the Web section menu reads.
 */
function IndexedDocumentContents({
  children,
  presentation,
}: {
  children: ReactNode;
  presentation?: "web";
}) {
  const text = useMarkdownText();
  const { references } = useContext(PreviewReferencesContext);
  const name = useContext(PagedInputContext)?.name ?? "";
  const menu = useWebMenu(text, references, name);
  const ownWords = useMemo(() => bodyWords(text), [text]);
  const words = ownWords + useIncludedWords(text, references);
  return (
    <DocumentContents menu={menu} presentation={presentation} words={words}>
      {children}
    </DocumentContents>
  );
}

/** DG-163: what the paged view needs beyond the text, from the page. */
export const PagedInputContext = createContext<{
  name: string;
  ownerName?: string | null;
  /** DG-249: the owner's subject id, for the Web hero byline's avatar. */
  ownerId?: string | null;
  publicationNumber?: number | null;
  /** DG-178: whether the reader may edit the text (the page view's decoration edits). */
  editable?: boolean;
  /** DG-249: when the shown text was made (ISO) and the shown publication's number, for the
   * Web view's main hero byline. */
  updatedAt?: string | null;
  shownPublication?: number | null;
  /** The page's document path: a hosted tab's pages are kept across a tab switch. */
  path?: string;
  /**
   * DG-326: where the shown document's approval record is read, so its design is drawn on the
   * major it was approved on (`loadDocumentDesign`).
   */
  approval?: ApprovalSource | null;
} | null>(null);

/** The paged view over the edited text and the page's references. */
function PagedInputBridge({
  zoom,
  overlay,
}: {
  zoom: "fit-width" | "fit-page" | number;
  /** The reading view's comment entry points, given the text the pages lay out. */
  overlay: ((text: string, paged?: boolean) => ReactNode) | null;
}) {
  const text = useMarkdownText();
  const { references } = useContext(PreviewReferencesContext);
  const paged = useContext(PagedInputContext);
  const reading = useReadingPlace();
  // DG-557: the pages are drawn in their own React root, so the charts go with the input.
  const convertedCharts = useConvertedCharts();
  const input = useMemo(
    () => ({
      text,
      name: paged?.name ?? "",
      references,
      // Where the pictures come from: the publication shown, else the document's own route.
      images: references
        ? references.publicationId
          ? {
              kind: "publication" as const,
              publicationId: references.publicationId,
            }
          : { kind: "document" as const }
        : null,
      ownerName: paged?.ownerName,
      publicationNumber: paged?.publicationNumber,
      approval: paged?.approval ?? null,
      convertedCharts,
      // DG-178: the page view moves and removes the document's own decorations through the
      // same path as typing, so the edit saves and the editor follows.
      edit: paged?.editable
        ? {
            text: () => markdownTextStore.get().text,
            setText: markdownTextActions.setText,
          }
        : null,
      reading,
    }),
    [text, references, paged, reading, convertedCharts],
  );
  // Owner report 2026-11-03: a picture on the pages opens in the lightbox.
  return (
    <FigureLightboxProvider figures="pictures">
      <PagedView
        input={input}
        zoom={zoom}
        onZoom={previewViewActions.setZoom}
        overlay={overlay ? overlay(text, true) : undefined}
        remember={paged?.path && isManagedPath(paged.path) ? paged.path : null}
      />
    </FigureLightboxProvider>
  );
}

/**
 * DG-145: an Image asset's preview side: the shown version's picture with the edited
 * descriptor's title, caption and credit (a descriptor that does not parse still shows it).
 */
function ImagePreview({ source }: { source: PictureSource }) {
  const text = useMarkdownText();
  return (
    <section
      aria-label={MARKDOWN_WORKSPACE_LABELS.picture}
      data-slot="image-asset-preview"
      className="h-full min-h-0 w-full overflow-auto overscroll-contain bg-background"
    >
      <ImageAssetPicture text={text} source={source} />
    </section>
  );
}

function TextPreview({ list }: { list: boolean }) {
  const text = useMarkdownText();
  const parsed = useMemo(
    () => (mayHoldParts(text) ? parseBundleText(text) : null),
    [text],
  );
  const entries = useMemo(
    () => (parsed?.parts.length ? bundleEntries(text, parsed) : null),
    [text, parsed],
  );
  const drawn = useMemo(
    () => (parsed?.parts.length ? maskPartHeads(text, parsed) : text),
    [text, parsed],
  );
  const { place } = useContext(BundlePlaceContext);
  const line = useMemo(
    () =>
      entries || place.section === undefined
        ? null
        : headingLineOfId(text, place.section),
    [entries, text, place.section],
  );
  if (entries)
    return <BundlePreview drawn={drawn} entries={entries} list={list} />;
  if (place.section !== undefined)
    return <SectionPreview drawn={drawn} line={line} section={place.section} />;
  return drawn === text ? <LivePreview /> : <LivePreview drawn={drawn} />;
}

/**
 * DG-147: a plain document opened at a section (the address names a heading id the text holds):
 * the whole preview, scrolled once so that heading starts the view, again only when the address
 * names another section (typing moves the line, not the scroll). DG-250: a question of a faq is
 * such a heading, and its answer opens.
 */
function SectionPreview({
  drawn,
  line,
  section,
}: {
  drawn: string;
  line: number | null;
  section: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (line === null || scrolledFor.current === section) return;
    const heading = box.current?.querySelector<HTMLElement>(
      `[data-heading-line="${line}"]`,
    );
    if (!heading) return;
    revealSection(heading);
    scrolledFor.current = section;
  }, [section, line]);
  // `contents`: the layout is the plain preview's in every parent. DG-250: a faq opens the
  // question the address names.
  return (
    <div ref={box} className="contents">
      <OpenSectionContext.Provider value={section}>
        <LivePreview drawn={drawn} after={HEADING_LINES} />
      </OpenSectionContext.Provider>
    </div>
  );
}

/**
 * DG-158 (owner decision 2026-10-18): the visual editor's toolbar row, above the editor and
 * the result, full width: the toolbar's slot (the editor portals its fixed toolbar in). The
 * view controls themselves are the top bar's; DG-194: the toolbar's presentation is chosen in
 * Settings › Personal, not here.
 */
function EditorHeader({
  lead,
  children,
}: {
  /** DG-254: what stands before the toolbar (a section edit's breadcrumb). */
  lead?: ReactNode;
  children: ReactNode;
}) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const slot = useMemo<ToolbarSlot>(() => ({ element }), [element]);
  return (
    <ToolbarSlotContext.Provider value={slot}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* DG-284 (owner report 2026-10-31): the top bar's height, so this row and an open
            right panel's header (index.css) are one band with one line under both. */}
        <div
          data-slot="editor-header"
          className="flex h-header shrink-0 items-center gap-2 border-b border-border bg-surface px-2"
        >
          {lead}
          <div
            ref={setElement}
            data-slot="editor-toolbar-slot"
            className="flex h-full min-w-0 flex-1 items-center overflow-hidden"
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
      </div>
    </ToolbarSlotContext.Provider>
  );
}

/** The toolbar row while an editor is shown; otherwise the children as they are. */
function EditorHeaderWhenVisual({
  visual,
  lead,
  children,
}: {
  visual: boolean;
  lead?: ReactNode;
  children: ReactNode;
}) {
  if (!visual) return <>{children}</>;
  return <EditorHeader lead={lead}>{children}</EditorHeader>;
}

/**
 * DG-254 (owner answer 2026-10-29, 2): while a section of the document at `path` is edited, the
 * source editor's header row shows where it sits: *Document › Chapter › Section*. The document's
 * name is the *Edit whole document* action, the caret then on the section's heading.
 */
function SectionBreadcrumb({ path, name }: { path: string; name: string }) {
  const anchor = useSectionEdit(path);
  const text = useMarkdownText();
  const trail = useMemo(() => {
    if (!anchor) return [];
    // A document's lone title heading is the document itself, as in its section menu.
    const { chapterLevel } = deriveWebMenu(text, () => null, name);
    return sectionTrail(text, anchor, name, chapterLevel ?? 1, (heading) =>
      plainWords(heading.text),
    );
  }, [anchor, text, name]);
  if (trail.length === 0) return null;
  const [documentCrumb, ...headings] = trail;
  return (
    <Breadcrumb
      aria-label={MARKDOWN_WORKSPACE_LABELS.sectionTrail}
      data-slot="section-edit-breadcrumb"
      className="min-w-0 shrink overflow-hidden"
    >
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="min-w-0">
          <BreadcrumbLink asChild>
            <button
              type="button"
              data-slot="section-edit-whole-document"
              className="focus-ring max-w-40 truncate rounded-sm"
              onClick={() => endSectionEdit(path, true)}
              title={MARKDOWN_WORKSPACE_LABELS.wholeDocument}
            >
              {documentCrumb!.title}
            </button>
          </BreadcrumbLink>
        </BreadcrumbItem>
        {headings.map((crumb, index) => (
          <Fragment key={crumb.id ?? index}>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              {index === headings.length - 1 ? (
                <BreadcrumbPage
                  className="max-w-48 truncate"
                  title={crumb.title}
                >
                  {crumb.title}
                </BreadcrumbPage>
              ) : (
                <span className="max-w-32 truncate" title={crumb.title}>
                  {crumb.title}
                </span>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/**
 * Tablet and desktop: Edit shows the editor on the left and the result on the right, or
 * (DG-158) the editor or the result alone, as the layout says. Exported for its test.
 */
export function SplitArea({
  editing,
  source,
  layout,
  result,
}: {
  editing: boolean;
  source: ReactNode;
  /** Edit's layout (`document-view-controls.tsx`). */
  layout: DocumentLayout;
  /** DG-260: what stands beside the editor instead of the preview (a profile's live page). */
  result?: ReactNode;
}) {
  // DG-184: the contents panel while reading, never beside or instead of the editor. DG-271:
  // every layout's result draws the page's comments.
  if (!editing) return <DocumentPreview contents />;
  if (layout === "result") return <DocumentPreview comments />;
  // The editor alone takes the whole row (beside the result the panel sizes it). DG-193: the
  // Block panel docks at the row's right edge, right of the result when it is shown.
  if (layout === "editor")
    return (
      <BlockPanelDockProvider>
        <BlockPanelDocked>{source}</BlockPanelDocked>
      </BlockPanelDockProvider>
    );
  return (
    <BlockPanelDockProvider>
      <ResizablePanelGroup direction="horizontal">
        <ResizablePanel
          id="markdown-source"
          order={1}
          defaultSize={modeStore.get().editorWidth}
          minSize={EDITOR_WIDTH_MIN}
          maxSize={EDITOR_WIDTH_MAX}
          onResize={(size) => {
            if (size > 0) modeActions.setEditorWidth(size);
          }}
        >
          {source}
        </ResizablePanel>
        <ResizableHandle
          withHandle
          aria-label={MARKDOWN_WORKSPACE_LABELS.resize}
          onKeyDownCapture={(event) => {
            // Enter on the handle is Done, as on the diagram page.
            if (event.key !== "Enter") return;
            event.preventDefault();
            modeActions.toggleMode();
          }}
        />
        <ResizablePanel
          id="markdown-preview"
          order={2}
          minSize={100 - EDITOR_WIDTH_MAX}
        >
          <BlockPanelDocked>
            {result ?? <DocumentPreview comments margin />}
          </BlockPanelDocked>
        </ResizablePanel>
      </ResizablePanelGroup>
    </BlockPanelDockProvider>
  );
}

/**
 * DG-225: a story's area. Edit shows its source, the source beside its slides, or its slides
 * (`SplitArea`'s layouts, the slides as the result); the slides carry the editing layers and
 * the story panel. Reading shows the slides alone, without either.
 */
function StoryArea({
  path,
  editing,
  editable,
  phone,
  source,
  layout,
  saved,
}: {
  path: string;
  editing: boolean;
  editable: boolean;
  phone: boolean;
  source: ReactNode;
  layout: DocumentLayout;
  /** The head revision's diagnostics and the text they point into (the Validation tab's save). */
  saved: StorySaved;
}) {
  // The Validation tab reveals a problem's line where the source shows beside the slides; Show in
  // Source (Validation and Slide tabs) asks for the line, then the view becomes Source.
  const onRevealLine = useCallback(
    (line: number) => revealStoryLine(path, line),
    [path],
  );
  // DG-293: the result layout shows the story map (the studio) when that surface is chosen.
  const surface = useStorySurface();
  // DG-365 (RS-32 D6): one undo history for every view of the story while it is edited.
  const history = editing && editable ? <StoryHistoryHost path={path} /> : null;
  const slides = (
    <StorySlides
      path={path}
      studio={editing && layout === "result" && surface === "map"}
      page={editing && layout === "result" && surface === "page"}
      editable={editing && editable}
      phone={phone}
      saved={saved}
      onRevealLine={editing ? onRevealLine : undefined}
    />
  );
  if (!editing) return slides;
  // The history stays mounted (first, in one fragment) while the views change around it.
  return (
    <>
      {history}
      {layout === "result" ? (
        <BlockPanelDockProvider>
          <BlockPanelDocked>{slides}</BlockPanelDocked>
        </BlockPanelDockProvider>
      ) : (
        <SplitArea
          editing={editing}
          source={source}
          layout={layout}
          result={slides}
        />
      )}
    </>
  );
}

/** The load of each story whose history was started, so a remount keeps the history. */
const storyHistoryLoads = new Map<string, number>();

/**
 * DG-365 (RS-32 D6): the story's one undo and redo history, whatever view shows it: it observes
 * the text the page holds (so a change made in Story, Slides or Source is a step of it), binds
 * Cmd+Z / Shift+Cmd+Z (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y) on the page, and starts again when the story
 * is loaded again. Draws nothing; the text it writes back autosaves as a typed edit does.
 */
function StoryHistoryHost({ path }: { path: string }) {
  const text = useMarkdownText();
  const loadCount = useMarkdownLoadCount();
  useLayoutEffect(() => {
    if (storyHistoryLoads.get(path) === loadCount) return;
    storyHistoryLoads.set(path, loadCount);
    resetStoryHistory(path);
    observeStorySource(path, markdownTextStore.get().text);
  }, [path, loadCount]);
  useStoryHistory(path, text, markdownTextActions.setText, true);
  return null;
}

// Imported lazily: the slide renderer and its brand token stylesheet load only for a story's page.
const LazyStorySlides = lazy(() => import("./story-slides"));

/** What a story's Validation tab takes from the last save. */
type StorySaved = { diagnostics: readonly Diagnostic[]; text: string };

/** A story's slides over the text the page holds, drawn with the template it names. */
function StorySlides({
  path,
  editable,
  phone,
  saved,
  onRevealLine,
  studio,
  page,
}: {
  path: string;
  editable: boolean;
  phone: boolean;
  saved: StorySaved;
  onRevealLine?: (line: number) => void;
  studio: boolean;
  /** DG-360: the editable story page. */
  page: boolean;
}) {
  const text = useMarkdownText();
  // DG-226: the map's cards draw the head revision's scene pictures.
  const { references } = useContext(PreviewReferencesContext);
  const thumbnails = useKnownHead(references);
  return (
    <Suspense
      fallback={
        <StatePanel
          kind="loading"
          title={MARKDOWN_WORKSPACE_LABELS.loadingStoryTemplate}
        />
      }
    >
      <LazyStorySlides
        path={path}
        text={text}
        onSourceEdit={markdownTextActions.setText}
        editable={editable}
        phone={phone}
        saved={saved}
        onRevealLine={onRevealLine}
        studio={studio}
        page={page}
        thumbnails={thumbnails}
        references={references}
        labels={{
          loading: MARKDOWN_WORKSPACE_LABELS.loadingStoryTemplate,
          withoutTemplate: MARKDOWN_WORKSPACE_LABELS.storyWithoutTemplate,
        }}
      />
    </Suspense>
  );
}

/**
 * DG-260: a profile document's area (`profile/profile-area.ts`): its page to read, the page as
 * its Form, the file beside the live page, or a phone's file alone under the switch.
 */
function ProfileContent({
  profile,
  area,
  path,
  editable,
  source,
}: {
  profile: ProfileWorkspace;
  area: ProfileArea;
  path: string;
  editable: boolean;
  source: ReactNode;
}) {
  const { Page } = profile;
  // DG-256: a kind without a page shows its file alone.
  if (Page === null)
    return <div className="min-h-0 min-w-0 flex-1">{source}</div>;
  const page = (form: boolean, toggle: boolean) => {
    const shown = (
      <Suspense
        fallback={
          <StatePanel
            kind="loading"
            title={MARKDOWN_WORKSPACE_LABELS.loadingPage}
          />
        }
      >
        <Page
          path={path}
          form={form}
          toggle={toggle}
          // Outside the Form the page still acts for an editor: a project's owner moves its
          // stage and adds a release there (DG-261, DG-262).
          readOnly={!editable}
        />
      </Suspense>
    );
    // Owner report 2026-11-03: a picture on the page to read opens in the lightbox (a product
    // page holds its own, which this one then leaves alone); the Form organizes them instead.
    return form ? (
      shown
    ) : (
      <FigureLightboxProvider figures="pictures">
        {shown}
      </FigureLightboxProvider>
    );
  };
  if (area === "read" || area === "form")
    return (
      <div className="flex min-h-0 min-w-0 flex-1">
        {page(area === "form", area === "form")}
      </div>
    );
  // A page without a form view (profile.form === false) has nothing to switch to.
  if (area === "source" && profile.form === false)
    return <div className="min-h-0 min-w-0 flex-1">{source}</div>;
  if (area === "source")
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          data-slot="profile-source-bar"
          className="flex h-header shrink-0 items-center justify-end border-b border-border bg-surface px-2"
        >
          <ProfileEditorToggle />
        </div>
        <div className="min-h-0 min-w-0 flex-1">{source}</div>
      </div>
    );
  return (
    <SplitArea
      editing
      source={source}
      layout="split"
      result={page(false, true)}
    />
  );
}

/** The Properties window outside an editor pane: a fill stores the text as typing would. */
function WorkspaceProperties({
  readOnly,
  editing,
}: {
  readOnly: boolean;
  editing: boolean;
}) {
  const text = useMarkdownText();
  return (
    <DocumentPropertiesDialog
      {...sourceFieldsProps(text, readOnly)}
      editing={editing}
    />
  );
}

/**
 * DG-569: the artwork of the design the edited text draws with (`useDocumentDesignArt`), for the
 * views inside that draw `design/<slug>` pictures (`ContentArtworkContext`). Its own component, so
 * typing renders only it, and its children only when the artwork changes.
 */
function DocumentArtworkProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const text = useMarkdownText();
  const approval = useContext(PagedInputContext)?.approval ?? null;
  const artwork = useDocumentDesignArt(text, active, approval)?.artwork ?? null;
  return (
    <ContentArtworkContext.Provider value={active ? artwork : null}>
      {children}
    </ContentArtworkContext.Provider>
  );
}

/**
 * One Markdown document's content area. `path` is its managed path; `editable` whether the
 * person may write it here; `diagnostics` and `savedText` the head revision's problems and
 * the text they point into. `loading` hides it (the `overlay` says why), as the diagram
 * workspace does; presenting shows the preview alone, full viewport.
 */
export function MarkdownDocumentWorkspace({
  path,
  editable,
  diagnostics,
  savedText,
  presentation = false,
  canvasOnly = false,
  loading = false,
  busy = loading,
  overlay,
  references: referencesSource,
  place: placeProp,
  onPlace: onPlaceProp,
  picture = null,
  template = false,
  profile = null,
  readingOverlay,
}: {
  path: string;
  editable: boolean;
  diagnostics: readonly Diagnostic[];
  savedText: string;
  presentation?: boolean;
  canvasOnly?: boolean;
  loading?: boolean;
  busy?: boolean;
  overlay?: ReactNode;
  /** Where the preview's embed placeholders get their statuses; none leaves them unresolved. */
  references?: ReferencesSource;
  /**
   * DG-146: a research bundle's shown part and chapter (the page address) and how a pick in its
   * parts list changes them; without them the workspace keeps the choice itself.
   */
  place?: BundlePlace;
  onPlace?: (place: BundlePlace) => void;
  /** DG-145: the version of an Image asset shown; its picture replaces the Markdown preview. */
  picture?: PictureSource | null;
  /** DG-222: the page shows a brand template; its preview replaces the Markdown preview. */
  template?: boolean;
  /** DG-260: the page shows a profile document (a project): its page replaces the preview. */
  profile?: ProfileWorkspace | null;
  /** DG-208: drawn over the reading view's text (`ReadingOverlayContext`). */
  readingOverlay?: (text: string, paged?: boolean) => ReactNode;
}) {
  const phone = useIsMobile();
  const [view, setView] = useState<PublicationView>("live");
  const { references, settled: referencesSettled } = useDocumentReferencesState(
    referencesSource,
    view,
  );
  // DG-141 step 7: the bar's Export menu exports exactly what this shows.
  const publicationId =
    referencesSource && "publicationId" in referencesSource
      ? referencesSource.publicationId
      : null;
  const revisionId =
    referencesSource && "revisionId" in referencesSource
      ? referencesSource.revisionId
      : null;
  // DG-557: the converted charts of the publication's text, for its export.
  const convertedCharts = useConvertedCharts();
  // DG-469: the shown revision's stale pins reach the document bar (`stale-pins.ts`).
  const referencesDocumentId =
    referencesSource && "documentId" in referencesSource
      ? referencesSource.documentId
      : null;
  const stalePins = references?.stalePins;
  useEffect(() => {
    if (referencesDocumentId === null || revisionId === null) return;
    stalePinsActions.show(referencesDocumentId, revisionId, stalePins);
    return () => stalePinsActions.clear(referencesDocumentId, revisionId);
  }, [referencesDocumentId, revisionId, stalePins]);
  useEffect(() => {
    const shown = exportViewOf(
      publicationId !== null
        ? { publicationId }
        : revisionId !== null
          ? { revisionId }
          : undefined,
      view,
    );
    if (!shown) return;
    return publishExportView({
      path,
      view: shown,
      references,
      text: savedText,
      ...(convertedCharts.size > 0 ? { convertedCharts } : {}),
    });
  }, [
    path,
    publicationId,
    revisionId,
    view,
    references,
    savedText,
    convertedCharts,
  ]);
  const preview = useMemo(
    () => ({
      references,
      scope: referencesScope(referencesSource),
      header:
        referencesSource && "publicationId" in referencesSource ? (
          <ApprovalSummary
            view={view}
            changed={references?.changedSinceApproval ?? 0}
            onViewChange={setView}
          />
        ) : null,
      reading: readingOverlay ?? null,
      // DG-378 review: a failed references read lets the parts that wait for it stop waiting.
      settled: referencesSettled,
    }),
    [references, referencesSource, view, readingOverlay, referencesSettled],
  );
  // DG-163: the paged view draws the document as the export names it.
  const shownDocument = useShownManagedDocument(path);
  // DG-225: a story is edited as its source and its slides; it has no visual editor.
  const story = shownDocument?.document.kind === "story";
  const subject = useManagedSession()?.subject;
  const mode = useMode((s) => s.modes[path] ?? "view");
  const editing = mode === "edit" && !presentation && !canvasOnly;
  // DG-379 (RS-33 contract 3 §4): what changed since this reader's previous view of the version
  // shown, asked as the page loaded it (the publication a reader reads, or the head revision),
  // and only where the Web reader of a document draws it (`sinceVisitShown`).
  const previewView = usePreviewPreferences().view;
  const holdsParts = useHoldsParts();
  const sinceKind = shownDocument?.document.kind;
  const sinceShown = useMemo(
    () =>
      sinceVisitShown({
        view: previewView,
        kind: sinceKind,
        parts: holdsParts,
        editing: editing || canvasOnly,
        publicationId,
        revisionId,
      }),
    [
      previewView,
      sinceKind,
      holdsParts,
      editing,
      canvasOnly,
      publicationId,
      revisionId,
    ],
  );
  const sinceVisit = useChangedSinceVisit(
    shownDocument?.document.id,
    sinceShown,
    readChangedSinceVisit,
    (section) => toHash({ kind: "doc", path, section }),
  );
  // DG-271: presenting runs outside the shell and its keymap; Escape still closes an open
  // layer (the comments reader) and nothing else.
  useEffect(() => {
    if (!presentation) return;
    const onKeyDown = (event: KeyboardEvent) => void popTopLayer(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [presentation]);
  const pagedInput = useMemo(() => {
    if (!shownDocument) return null;
    const { document, head, publication } = shownDocument;
    return {
      name: document.title,
      updatedAt: publication?.createdAt ?? head.createdAt,
      shownPublication: publication?.number ?? null,
      ownerName:
        subject && subject.id === document.ownerId ? subject.displayName : null,
      ownerId: document.ownerId,
      // Owner decision 2026-10-19: the page view edits pictures only while the document is in
      // Edit mode; a reader never sees the control.
      editable: editable && editing,
      path,
      approval: approvalSourceOf(shownDocument),
    };
  }, [shownDocument, subject, editable, editing, path]);
  const [ownPlace, setOwnPlace] = useState<BundlePlace>({});
  const bundle = useMemo(
    () => ({
      place: placeProp ?? ownPlace,
      onPlace: onPlaceProp ?? setOwnPlace,
    }),
    [placeProp, ownPlace, onPlaceProp],
  );
  // DG-178: which saved decoration warnings are the client's follows the tenant's pieces.
  const designVersion = useDesignOverrides().version;
  // DG-569: the saved text's own design artwork, which the server checked its decorations against.
  const savedArtwork = useDocumentDesignArt(
    savedText,
    picture === null && profile === null,
    approvalSourceOf(shownDocument),
  )?.artwork;
  const saved = useMemo(
    () => serverIssues(diagnostics, savedText, savedArtwork),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [diagnostics, savedText, designVersion, savedArtwork],
  );
  // DG-158: which editor Edit shows; an Image asset's descriptor has the source only.
  const { editor, layout } = useEditorPreferences();
  const previousEdit = useRef({ path, editing: false });
  useEffect(() => {
    const entered =
      editing &&
      (!previousEdit.current.editing || previousEdit.current.path !== path);
    previousEdit.current = { path, editing };
    // A story's Slides/Map view shares this preference. Entering Edit on a text document
    // must bring back a writing surface; choosing Result only during this edit still works.
    if (
      entered &&
      !story &&
      !template &&
      picture === null &&
      profile === null &&
      layout === "result"
    )
      editorModeActions.setLayout("split");
  }, [editing, path, layout, story, template, picture, profile]);
  // DG-284 (RS-24 §"Pane policy"): the row as measured decides whether Compare's two panes fit
  // (540 px each); when they do not, the editor shows alone, Write and Preview are alternates and
  // the top bar's controls say so. The stored layout is kept, so Compare returns with the room.
  const rowRef = useRef<HTMLDivElement>(null);
  const commentsOpen = useComments((state) => state.panelOpen);
  const detailsOpen = useDetailsPanel((state) => state.documentId !== null);
  const compareAsked =
    editing &&
    layout === "split" &&
    !phone &&
    profile === null &&
    !presentation &&
    !canvasOnly;
  const support = commentsOpen ? "comments" : detailsOpen ? "details" : null;
  const row = useDocumentRow(rowRef, compareAsked, support);
  // The same request, for the shell's library: it collapses to the rail when these panes do not
  // fit beside it (owner decision 2026-10-31). A presentation hides the library itself.
  usePublishLibraryDemand(
    presentation
      ? null
      : {
          surface: "document",
          mode: compareAsked ? "compare" : editing ? "write" : "preview",
          support,
        },
  );
  useEffect(() => {
    if (!row.notice) return;
    paneNoticeCount += 1;
    const id = `workspace-pane-notice-${paneNoticeCount}`;
    toast.info(row.notice, { id });
    return () => {
      toast.dismiss(id);
    };
  }, [row.notice]);
  // A phone has no room for the editor beside the result: it shows one or the other
  // (`phoneLayout`, the same rule the top bar's controls follow); nor has a narrow row.
  const shownLayout = phoneLayout(layout, phone || !row.docked);
  const visualMode =
    picture === null && profile === null && !story && editor === "visual";
  const shownProfile = profile
    ? profileArea({
        editing,
        editor,
        phone,
        page: profile.Page !== null && profile.form !== false,
      })
    : null;
  // DG-254 (owner answers 2026-10-29, 4): "Edit this section" on a wide screen, for a person who
  // may edit the document, in View or Edit; the text of a document only (not an Image asset's
  // descriptor, a profile, a template or a story).
  const sectionEditing =
    editable &&
    !phone &&
    picture === null &&
    profile === null &&
    !template &&
    !story &&
    !presentation &&
    !canvasOnly;
  const editSection = useCallback(
    (target: SectionTarget, from: string) => {
      // From View the document goes into Edit first; a lock that refuses it leaves it as it is.
      if (currentMode() !== "edit") {
        modeActions.setMode("edit");
        if (currentMode() !== "edit") return;
      }
      if (openSectionEdit(path, target, from)) showSource(false);
    },
    [path],
  );
  // The section edit is the source editor's: it ends when the source editor is no longer shown.
  const sourceShown =
    sectionEditing && editing && !visualMode && shownLayout !== "result";
  useEffect(() => {
    if (!sourceShown) endSectionEdit(path);
  }, [sourceShown, path]);
  useEffect(() => () => endSectionEdit(path), [path]);
  // DG-225: the head revision's problems for a story's Validation tab, one object per save.
  const storySaved = useMemo<StorySaved>(
    () => ({ diagnostics, text: savedText }),
    [diagnostics, savedText],
  );
  const bindStoryCursor = useCallback(
    (editor: MonacoCodeEditor) =>
      bindSourceCursor(path, monacoSourceCursor(editor)),
    [path],
  );
  const source = visualMode ? (
    <Suspense
      fallback={
        <StatePanel
          kind="loading"
          title={MARKDOWN_WORKSPACE_LABELS.loadingEditor}
        />
      }
    >
      <VisualPane path={path} readOnly={!editable} />
    </Suspense>
  ) : (
    <SourcePane
      path={path}
      readOnly={
        shownProfile ? profileSourceReadOnly(shownProfile, editable) : !editable
      }
      savedIssues={saved}
      bindCursor={story ? bindStoryCursor : undefined}
    />
  );
  return (
    <SectionEditContext.Provider value={sectionEditing ? editSection : null}>
      <ImagePictureContext.Provider value={picture}>
        <ProfileWorkspaceContext.Provider value={profile}>
          <TemplatePreviewContext.Provider value={template}>
            <PagedInputContext.Provider value={pagedInput}>
              <PreviewReferencesContext.Provider value={preview}>
                <SinceVisitContext.Provider value={sinceVisit}>
                  <BundlePlaceContext.Provider value={bundle}>
                    <DocumentArtworkProvider
                      active={picture === null && profile === null && !story}
                    >
                      <div
                        ref={rowRef}
                        role="region"
                        aria-label={MARKDOWN_WORKSPACE_LABELS.region}
                        data-slot="markdown-document-workspace"
                        data-compare={
                          layout === "split" && editing && !phone
                            ? row.docked
                              ? "docked"
                              : "alternate"
                            : undefined
                        }
                        data-mode={editing ? "edit" : "view"}
                        className={cn(
                          "relative flex min-h-0 min-w-0 flex-1",
                          (presentation || canvasOnly) && "h-svh",
                        )}
                        aria-busy={busy}
                        data-document-loading={loading || undefined}
                      >
                        <div
                          className={cn(
                            // DG-665: on a phone the body's sticky rows stay under a panel laid over it.
                            "flex min-h-0 min-w-0 flex-1 transition-none max-md:isolate",
                            loading && "opacity-0",
                          )}
                          inert={loading || undefined}
                          aria-hidden={loading || undefined}
                        >
                          {profile && shownProfile ? (
                            <ProfileContent
                              profile={profile}
                              area={shownProfile}
                              path={path}
                              editable={editable}
                              source={source}
                            />
                          ) : presentation || canvasOnly ? (
                            <main
                              aria-label={MARKDOWN_WORKSPACE_LABELS.preview}
                              className="relative h-full w-full"
                            >
                              <DocumentPreview
                                list={false}
                                comments={presentation}
                              />
                              {/* DG-271: a presented document's threads open read-only, as a
                              presented diagram's (DG-218); the canvas-only preview draws none. */}
                              {presentation && readingOverlay ? (
                                <CommentsReader />
                              ) : null}
                            </main>
                          ) : (
                            <EditorHeaderWhenVisual
                              visual={editing && shownLayout !== "result"}
                              lead={
                                sourceShown ? (
                                  <SectionBreadcrumb
                                    path={path}
                                    name={
                                      shownDocument?.document.title ||
                                      MARKDOWN_WORKSPACE_LABELS.region
                                    }
                                  />
                                ) : null
                              }
                            >
                              {story ? (
                                <StoryArea
                                  path={path}
                                  editing={editing}
                                  editable={editable}
                                  phone={phone}
                                  source={source}
                                  layout={shownLayout}
                                  saved={storySaved}
                                />
                              ) : (
                                <SplitArea
                                  editing={editing}
                                  source={source}
                                  layout={shownLayout}
                                />
                              )}
                            </EditorHeaderWhenVisual>
                          )}
                        </div>
                        {/* The Properties window when no editor pane is open to own it (see the panes). */}
                        {picture === null &&
                        profile === null &&
                        !presentation &&
                        !canvasOnly &&
                        !(editing && shownLayout !== "result") ? (
                          <WorkspaceProperties
                            readOnly={!editable}
                            editing={editing}
                          />
                        ) : null}
                        {editing ? (
                          <PublishedProblems
                            path={path}
                            savedIssues={saved}
                            descriptor={picture !== null || profile !== null}
                            sourceOnly={picture !== null}
                            story={story}
                          />
                        ) : null}
                        {overlay}
                        <FloatingComposer />
                      </div>
                    </DocumentArtworkProvider>
                  </BundlePlaceContext.Provider>
                </SinceVisitContext.Provider>
              </PreviewReferencesContext.Provider>
            </PagedInputContext.Provider>
          </TemplatePreviewContext.Provider>
        </ProfileWorkspaceContext.Provider>
      </ImagePictureContext.Provider>
    </SectionEditContext.Provider>
  );
}
