import { ShellToolbarLocation, ShellToolbarActions } from "./shell-toolbar";
import type { TableDownloadTarget } from "../managed/table-download/download-button";
import { isSavePending } from "./save-pending";
import { AssetBar } from "./asset-bar";
import { AssetBarSlot } from "./asset-bar-slot";
import { TreeBranchControls } from "../interaction/tree-branch-controls";
import { HostedComponentPublication } from "../managed/component-publication";
import { openAction } from "../managed/action-host";
import {
  managedDocumentStore,
  useShownManagedDocument,
} from "../managed/document-store";
import { allDocuments } from "../managed/library-collections";
import { useDesignDraftPage } from "../managed/profile/design-draft-place";
import { useManagedNav } from "../managed/store";
import { heldTableKind } from "../managed/tables/table-family"; // DG-587
import { useEditKeyOff } from "./keymap";
import { barComments, barControls, documentExports } from "./bar-controls";
import {
  FlowAnimationControl,
  FlowAnimationMenuItem,
} from "../particles/animation-control";
import { DrillBreadcrumb } from "../interaction/drill-breadcrumb";
import { BrowserBreadcrumb } from "../home/browser-navigation";
import { BrowserToolbarControls } from "../home/browser-toolbar-controls";
import { useBrowserState } from "../home/browser-state";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Code2,
  EllipsisVertical,
  Eye,
  LayoutDashboard,
  LayoutGrid,
  LoaderCircle,
  ListCollapse,
  Maximize2,
  MonitorPlay,
  Redo2,
  Undo2,
  Network,
  PanelRightClose,
  Pencil,
  PanelRightOpen,
  Rows3,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverAnchor,
  PopoverContent,
  useIsMobile,
  useSidebar,
  ThemeSwitcher,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { PhoneMenuButton } from "./doc-tabs"; // DG-422: a phone's one bar
import { useStory } from "../story/story-store";
import { toHash, useRoute, type Route } from "../routes/use-hash"; // catalog crumbs (maintainer 2026-09-27)
import {
  diagramActions,
  editActions,
  useDiagram,
} from "../state/diagram-store";
import { docKey, overrideDocKey } from "../state/override-key";
import { folderOf } from "../workspace/workspace-file";
import { setThemeChoice, useThemeChoice } from "./theme-preference";
import { lensActions, useLens, type Lens } from "./lens-store"; // maintainer 2026-09-27 (lens switch)
import {
  sequenceLensActions,
  useEffectiveSequenceLens,
  type SequenceLens,
} from "./sequence-lens-store"; // DG-92 S4a2
import {
  marketectureLensActions,
  useMarketectureLens,
  type MarketectureLens,
} from "./marketecture-lens-store"; // DG-93 D2b1
import {
  ErdDetailAnnouncer,
  ErdDetailMenuItems,
  ErdDetailToggle,
} from "./erd-detail-control"; // DG-95 E5
import {
  DetailLevelAnnouncer,
  DetailLevelMenuItems,
} from "./detail-level-control"; // DG-234
import {
  TreeShapeMenuItems,
  TreeShapeToggles,
  treeShapeEdit,
} from "./tree-shape-control"; // DG-96 T3
import {
  modeActions,
  useDocMode,
  useMode,
  useModeLock,
  useShownDocumentKey,
} from "./mode-store";
import {
  isManagedPath,
  managedDocumentId,
  managedPath as storyManagedPath,
} from "../state/managed-path";
import { PathCard } from "./path-card";
import { useExternalDocuments } from "../state/external-documents";
import { useStudioHref } from "../story-player/page/story-studio-link";
import { StoryReadinessItem } from "../story-player/page/story-page-readiness"; // DG-295 S2
import {
  ReaderBarActions,
  ReaderBarBack,
  ReaderBarPlace,
  ReaderFollowUpItem,
  useReaderBarHost,
  type ReaderBarModel,
} from "../story-player/explore/reader-bar";
// Owner decision of 2026-10-06: a managed document has this same bar; its server actions sit
// in the File menu on its name.
import {
  DesignDraftProposeButton,
  ManagedDocumentBadges,
  ManagedDocumentMenuItems,
  ManagedFileItems,
  ManagedInvalidNote,
  ManagedSaveState,
  useManagedFolderTrail,
} from "../managed/document-chrome";
import {
  PROBLEMS_LABELS,
  ProblemsList,
  problemsSummary,
  useEditProblems,
} from "./edit-problems";
import { SEVERITY_STATUS } from "../panes/issues-panel";
import { InboxButton } from "../managed/inbox-button"; // DG-143: the owner inbox bell
import { FeedbackButton } from "../feedback/feedback-button"; // DG-308: the feedback lightbulb
import { WithTooltip } from "./with-tooltip";
import {
  markdownTextActions,
  markdownTextStore,
} from "../managed/editing/use-managed-editing";
import { useStoryHistory } from "../story-editor/story-history";
import {
  ChartEditorMenuItems,
  ChartHistoryButtons,
  ChartReaderMenuItems,
  ChartReaderViewControls,
  ChartViewControls,
  useChartEditorOpen,
  useChartReaderOpen,
} from "../chart/chart-bar-controls"; // DG-555
import { ChartChecksControl } from "../chart/chart-checks-button"; // DG-561
import { shortcutLabel } from "../document-editor/toolbar/tools";
import { usePageDrawsTitle } from "./page-title-store"; // DG-375: the Web masthead's h1
import {
  DocumentViewControls,
  DocumentViewMenuItems,
} from "../document-editor/document-view-controls";
import {
  StoryViewControls,
  StoryViewMenuItems,
  useStoryBarView,
} from "../story-editor/view-controls";
import {
  ProfileEditorMenuItems,
  ProfileEditorToggle,
} from "../managed/profile/profile-editor-toggle"; // DG-311
// view mode overrides (maintainer 2026-09-27)
import {
  effectiveViewValue,
  useViewOverrides,
  viewOverrideActions,
  type ViewOverrides,
} from "./view-overrides-store";
import type { DiagramDirection } from "../layout/run-elk";
import type { NodeStyle } from "../spec/dialect";
// DG-91 D3: which controls a diagram kind shows.
import { diagramKind, type DiagramKind } from "../spec/dialect/types";
import {
  toolbarControls,
  type ToolbarControlState,
  kindHasTreeShape, // DG-96 T3
  kindHasLensSwitch,
  kindHasSequenceLens,
  kindHasMarketectureLens,
  kindHasErdDetail, // DG-95 E5
  kindLenses,
} from "../chrome/kind-chrome";
// Wave 3: one import line per item under its marker; blank lines keep parallel merges clean.

import {
  VisualLayoutControls,
  VisualLayoutMenuItem,
} from "../visual/visual-layout-controls";
import { PromoteLensMenuItem } from "../visual/promote-lens-control"; // DG-93 D4b
import { LayoutControls, LayoutMenuItems } from "../layout/layout-controls"; // DG-15
import { kindOffersManualLayout } from "../layout/families"; // DG-92 S4a2: which kinds can be laid out by hand

import {
  DiagramHistoryButtons,
  DocumentControls,
  DocumentMenuItems,
  FileMenu,
  registerFileMenuTrigger,
} from "../io/document-controls"; // DG-16

import {
  documentExportTrigger,
  ExportMenu,
  ExportMenuItems,
} from "../io/export-menu"; // DG-17

import {
  FoldMenuItems,
  InteractionControls,
  InteractionMenuItems,
  StoryAutoplayItem,
  StoryRehearseItem,
  useFoldsAvailable,
} from "../interaction/interaction-controls"; // DG-18
import { CommentsMenuItem, CommentsToggle } from "../comments/comments-toggle"; // DG-218
import { SceneCommentsButton } from "../comments/story-read-comments"; // DG-229
import { DIAGRAM_TOOLS, toolAriaKeys } from "./diagram-tools"; // DG-164 S4

/** The top bar's strings, in one place (`conventions/i18n-strings`). */
const TOP_BAR_LABELS = {
  // DG-56: managed pages (the document's own title shows in its page header).
  diagram: "Diagram",
  trash: "Trash",
  "how-to-build": "How to build",
  reviews: "Reviews", // DG-76
  "reviews-and-trash": "Reviews & Trash",
  projects: "Projects", // DG-261
  design: "Design", // DG-325
  review: "Review",
  "folder-review": "Review", // DG-181
  publication: "Published version", // DG-58
  block: "Block", // DG-165
  story: "Story", // DG-289
  // DG-68 (review F1, fix-r1): the breadcrumb's location labels for a path-less doc — it
  // never shows the diagram's own title (that reads once, in the title block).
  sharedLink: "Shared link",
  notInWorkspace: "Not in the workspace",
  home: "Home",
  catalog: "Catalog",
  settings: "Settings",
  location: "Location",
  direction: "Direction",
  leftToRight: "LR, left to right",
  leftToRightTip: "Left to right (LR)",
  topToBottom: "TB, top to bottom",
  topToBottomTip: "Top to bottom (TB)",
  // view mode overrides (maintainer 2026-09-27): each control's own copy says its scope, since
  // changing it here never touches the file. Never "view" (the word) in any of this — it reads
  // as the app's View/Edit mode name, not "your own copy of this setting", which is what these
  // controls actually mean. The scope note is one shared string, never in an item's own
  // accessible name; it is tied instead via `aria-describedby` on the group (`ViewToggleGroup`
  // below), and short enough to wrap instead of overflowing the compact menu at 390 px.
  directionViewLabel: "Direction (only for you)",
  nodeStyleViewLabel: "Node style (only for you)",
  viewScopeHint:
    "Direction and node style are only for you, not saved, and forgotten on reload.",
  // A viewer's own direction/node-style choice is marked by a dot on the View options icon
  // (DG-164 S1, `viewOptionsOverride` says it in words); the reset is a menu item named for
  // what it does (`viewOverrideReset`), so it reads as an action, not a state.
  viewOverrideReset: "Reset to the diagram’s own setting",
  viewOverrideResetHint: "Not saved, forgotten on reload.",
  // Neither control draws anything different while the visual lens shows (`VisualCanvasPane`
  // never reads either) — disabled there, with why, rather than doing nothing when touched.
  lensDisabledReason:
    "Direction and node style apply to the technical diagram.",
  nodeStyle: "Node style",
  icons: "Icons",
  iconsTip: "Icon nodes",
  cards: "Cards",
  cardsTip: "Card nodes",
  // lens switch (maintainer 2026-09-27): technical (today's diagram) vs. the derived,
  // coarser-grained visual lens (`src/visual/`) — the shortcut is `L` either way, since it
  // toggles between the two.
  lens: "Lens",
  technical: "Technical",
  technicalTip: "Technical view (L)",
  visual: "Visual",
  visualTip: "Visual view (L)",
  // DG-92 S4a2: a sequence diagram's own lens pair; the group keeps the label "Lens" and the key `L`.
  full: "Full",
  fullTip: "Full sequence (L)",
  compact: "Compact",
  compactTip: "Compact sequence: no return messages or activation bars (L)",
  compactStoryNote: "A story step always shows the full sequence.",
  // DG-93 D2b1: a marketecture's Slide | Canvas lens.
  slide: "Slide",
  slideTip: "Slide: fitted to a 16:9 sheet (L)",
  canvas: "Canvas",
  canvasTip: "Canvas: the drawing at its natural size (L)",
  lensViewOnly: "Changes the view only; the file is not edited.",
  /** DG-164 S4: the diagram's tool names come from its tool table, as the menus' do. */
  inspector: DIAGRAM_TOOLS.inspector.label,
  /** DG-284 (owner decision 2026-11-01, Q6): direction and node style behind one menu. */
  viewOptions: "View options",
  /** DG-164 S1: what the dot on the View options icon means, said to a screen reader. */
  viewOptionsOverride: "Your own view is set; the diagram is not changed.",
  viewOptionsView: "For your view",
  viewOptionsEdit: "Changes this diagram",
  /**
   * DG-284 (owner decision 2026-11-01, Q6): edit mode's Source. DG-164 S2 (owner decision
   * 2026-12-19): the lens switch's third choice; a kind without a lens switch keeps the toggle.
   */
  source: DIAGRAM_TOOLS.source.label,
  sourceTip: "Source beside the technical view",
  /** DG-164 S2 (owner decision 2026-12-19): edit mode's Layout menu. */
  layoutMenu: "Layout",
  options: "Diagram options",
  documentOptions: "Document options",
  preview: "Preview", // DG-552: a design draft on real work
  theme: "Theme",
  edit: DIAGRAM_TOOLS.edit.label,
  done: "Done",
  /** DG-411: a story's Edit, a pencil whose name and key are in its tooltip. */
  editStory: "Edit story",
  /** DG-164 S4: Edit's and Done's one key, from the diagram's tool table. */
  editKey: DIAGRAM_TOOLS.edit.shortcut,
  /** DG-411: the version a `#story/…&view=` page reads, shown once, in the bar. */
  publishedVersion: "Published version",
  savedVersion: "Current saved version",
  viewOnly: "View only",
  saving: "Saving…",
  saved: "Saved",
  savedAt: (time: string) => `Saved · ${time}`,
} as const;

/**
 * 2026-10-06: the breadcrumb keeps at least this much room. Owner 2026-10-10: the centre
 * controls always win over the breadcrumb, so there is no fixed fold width any more (it was
 * 1,052 px of header, wave-2 review m7). A crowded bar first drops the folder path (it shows on
 * hover), then cuts the name down to this width, then lets the centre controls slide off the
 * canvas centre, and only then folds them into the "Diagram options" menu; each step undoes
 * itself once the header is as wide as the bar needed before it.
 */
const MIN_CRUMB = 96;

interface CompactState {
  compact: boolean;
  /** The breadcrumb shows the folder path (a managed document's drops first, 2026-10-06). */
  trail: boolean;
  /** The header width the full bar needed when it last did not fit. */
  needed: number;
  /** The header width the folder path needed when it was last dropped. */
  trailNeeded: number;
  /** The centre controls sit exactly over the canvas centre (equal side tracks). */
  centred: boolean;
  /** The header width the centred bar needed when it was last given up. */
  centreNeeded: number;
  /** What the bar shows (route, document, mode, kind): a change measures the full bar again. */
  layout: string;
}

const fresh = (layout: string): CompactState => ({
  compact: false,
  trail: true,
  needed: 0,
  trailNeeded: 0,
  centred: true,
  centreNeeded: 0,
  layout,
});

/**
 * Whether the bar folds its controls, and whether the breadcrumb keeps its folder path
 * (measured after every render, before the paint). A bar whose folder path can go
 * (`dropTrail`) drops it as soon as the breadcrumb is cut off or the controls do not fit. A
 * side that still does not fit gives up the centring (`centred`), and the bar folds only if
 * the name alone, cut down to `MIN_CRUMB`, still leaves too little room.
 */
function useCompact(
  ref: RefObject<HTMLElement | null>,
  layout: string,
  dropTrail: boolean,
): { compact: boolean; trail: boolean; centred: boolean } {
  const [state, setState] = useState<CompactState>(() => fresh(layout));
  if (state.layout !== layout) setState(fresh(layout));
  const current = useRef(state);
  current.current = state;
  const measure = useCallback(() => {
    const header = ref.current;
    if (!header) return;
    const { compact, trail, needed, trailNeeded, centred, centreNeeded } =
      current.current;
    const width = header.getBoundingClientRect().width;
    if (compact) {
      if (width >= needed) setState((s) => ({ ...s, compact: false }));
      return;
    }
    // The breadcrumb is short of room only when its text is cut off; a short name in a narrow
    // breadcrumb is not. The dropped folder path stays for screen readers, visually hidden.
    const location = header.querySelector<HTMLElement>(
      '[data-slot="diagram-toolbar-location"]',
    );
    const nav = location?.querySelector<HTMLElement>("nav") ?? null;
    const crumb = nav?.getBoundingClientRect().width ?? MIN_CRUMB;
    const cutBy =
      nav === null
        ? 0
        : Math.max(
            0,
            ...[nav, ...nav.querySelectorAll<HTMLElement>("*")]
              .filter((element) => !element.closest("[data-crumb-hidden]"))
              .map((element) => element.scrollWidth - element.clientWidth),
          );
    const cut = cutBy > 1;
    const actions = header.querySelector<HTMLElement>(
      '[data-slot="diagram-toolbar-actions"]',
    );
    const center = header.querySelector<HTMLElement>(
      '[data-slot="diagram-view-controls"]',
    );
    const style = getComputedStyle(header);
    // A centered bar reserves equal space on both sides. Overflow inside either side
    // must fold the controls even when the complete header still fits its container.
    const sideWidth =
      (header.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        2 * parseFloat(style.columnGap) -
        (center?.getBoundingClientRect().width ?? 0)) /
      2;
    const sideMissing =
      style.display === "grid"
        ? 2 *
          Math.max(
            0,
            (actions?.getBoundingClientRect().width ?? 0) - sideWidth,
            (location ? location.scrollWidth - location.clientWidth : 0) +
              (cut ? Math.max(0, MIN_CRUMB - crumb) : 0),
          )
        : cut
          ? Math.max(0, MIN_CRUMB - crumb)
          : 0;
    const missing = Math.max(
      0,
      header.scrollWidth - header.clientWidth,
      sideMissing,
    );
    if (trail && dropTrail && (cut || missing > 1)) {
      // A centred bar gives its left side half of any extra header width.
      const short = style.display === "grid" ? 2 * cutBy : cutBy;
      setState((s) => ({
        ...s,
        trail: false,
        trailNeeded: width + Math.max(missing, short),
      }));
    } else if (missing > 1 && style.display === "grid")
      setState((s) => ({
        ...s,
        centred: false,
        centreNeeded: width + missing,
      }));
    else if (missing > 1)
      setState((s) => ({ ...s, compact: true, needed: width + missing }));
    else if (!centred && width >= centreNeeded)
      setState((s) => ({ ...s, centred: true }));
    else if (!trail && width >= trailNeeded)
      setState((s) => ({ ...s, trail: true }));
  }, [ref, dropTrail]);
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header) return;
    // The header alone is not enough: a header held at its width by a flex ancestor (or a
    // breadcrumb that gets cut while the header keeps its size) fires no observer, so the
    // breadcrumb, the header's parent and the window are watched too (2026-10-07, QA).
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    if (header.parentElement) observer.observe(header.parentElement);
    const nav = header.querySelector(
      '[data-slot="diagram-toolbar-location"] nav',
    );
    if (nav) observer.observe(nav);
    for (const element of header.querySelectorAll(
      '[data-slot="diagram-toolbar-location"], [data-slot="diagram-toolbar-actions"], [data-slot="diagram-view-controls"]',
    ))
      observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref, measure]);
  return {
    compact: state.compact,
    trail: state.trail,
    centred: state.centred,
  };
}

/**
 * Shared by `TopBar`'s two view-mode change handlers (direction, node style): a no-op while
 * the field has no file value yet (no AST), otherwise `viewOverrideActions.setOverride`.
 */
function setViewOverride<K extends "direction" | "nodeStyle">(
  key: string,
  field: K,
  value: NonNullable<ViewOverrides[K]>,
  fileValue: ViewOverrides[K],
) {
  if (fileValue !== undefined)
    viewOverrideActions.setOverride(key, field, value, fileValue);
}

/**
 * The document toolbar sits below the tabs. Left: the breadcrumb (folder ›
 * file name, the page's `h1` — a location, never the diagram's title; DG-68). Centre: in view
 * mode the story bar's slot (DG-31), in edit mode direction, node style and layout. Right: the
 * save state, Edit/Done, the zone folds and Present, Export. Undo/Redo and the
 * inspector switch show in edit mode only; Done carries the problems' sign and list. When even a cut-down name
 * leaves too little room (`useCompact`), the controls move into one menu. Off a document (Home, Catalog, Settings) the bar is the
 * breadcrumb. When there are no open tabs, this row also hosts the sidebar and theme controls.
 */
export function TopBar() {
  const hasTabs = useMode((s) => s.openPaths.length > 0);
  const { isMobile } = useSidebar();
  const themeChoice = useThemeChoice();
  const route = useRoute();
  const onDoc = route.kind === "doc" || route.kind === "story";
  // A managed (server) document: same bar, its own File menu, save state and badges.
  const managedPath =
    route.kind === "story"
      ? storyManagedPath(route.id)
      : route.kind === "doc" && isManagedPath(route.path)
        ? route.path
        : null;
  const drilling = route.kind === "doc" && Boolean(route.into?.length);
  // DG-136 step 6b: the open document's own kind, not the empty compile of a Markdown page.
  const shownDocument = useShownManagedDocument(managedPath);
  const publishedStoryEditHref = useStudioHref(
    route.kind === "story" ? route.id : "",
    route.kind === "story" && Boolean(shownDocument?.publication),
  );
  // The external-documents entry is set before the path flips; the shown document only after
  // the ready render, so it alone would leave diagram controls up for a frame.
  const externalKind = useExternalDocuments()[managedPath ?? ""]?.kind;
  // DG-534, DG-585: a whiteboard or a table still loading is known from the library listing, as
  // its page knows it (`document-view.tsx`): without it the bar showed a diagram's controls until
  // the board or the table came.
  const listedKind = useManagedNav((s) =>
    managedPath === null
      ? undefined
      : (allDocuments(s.documents).find(
          (d) => d.id === managedDocumentId(managedPath),
        )?.kind ?? heldTableKind(managedDocumentId(managedPath) ?? "")),
  );
  const documentKind =
    externalKind ??
    shownDocument?.document.kind ??
    (listedKind === "whiteboard" ||
    listedKind === "table" ||
    listedKind === "workbook"
      ? listedKind
      : undefined);
  // DG-585: a table is changed in place by whoever may change it, so its bar offers no Edit: a
  // mode that changes nothing. Its page puts its views and its tools in the bar's slots.
  // DG-587: a workbook's page too.
  const tableBar = documentKind === "table" || documentKind === "workbook";
  // DG-591: a table's and a workbook's Download, where every asset has it.
  const tableTarget =
    onDoc && tableBar && managedPath !== null
      ? {
          kind:
            documentKind === "workbook"
              ? ("workbook" as const)
              : ("table" as const),
          path: managedPath,
        }
      : undefined;
  // DG-327: a theme or story design draft's page draws the Design area's editor as its Form.
  const designDraft = useDesignDraftPage(managedPath);
  // DG-327 (critic round 1): a phone reads a design draft only (its editors draw no control and
  // its Source is read only), so the bar offers no Edit there: a mode that changes nothing.
  const phone = useIsMobile();
  const draftOnPhone = designDraft && phone;
  useEditKeyOff(Boolean(draftOnPhone) || tableBar);
  const bar = barControls(documentKind, designDraft);
  // DG-260, DG-311: the document layout, editor and result-view choices do not apply to a profile
  // page (a Project's or a Product's, DG-327 a design draft's); its Form/Source switch takes
  // their place.
  const profileKind =
    documentKind === "project" || documentKind === "product" || designDraft;
  // DG-533: a whiteboard has no Web or Pages presentation, so it offers no view choice either.
  const viewChoices =
    !profileKind &&
    documentKind !== "image" &&
    documentKind !== "whiteboard" &&
    // DG-585: nor has a table: its own views are the choice.
    !tableBar &&
    // DG-554: nor has a chart.
    documentKind !== "chart";
  // DG-141 step 7: a hosted Markdown document's own exports, in the same Export menu.
  const documentExport =
    managedPath !== null &&
    documentExports(externalKind ?? shownDocument?.document.kind);
  const shownPath = useDiagram((state) => state.path);
  // A story read on its story page holds its text in the Markdown store, while a diagram scene
  // on screen draws its own diagram in the diagram store (DG-432, `document-view.tsx`'s
  // `shownHere`). That scene is not the page loading: the bar, which hosts the reader's back,
  // pencil and More since DG-412, stays usable over it.
  const heldTextPath = useSyncExternalStore(
    markdownTextStore.subscribe,
    () => markdownTextStore.get().path,
  );
  const routePath = route.kind === "doc" ? route.path : managedPath;
  const loading =
    onDoc &&
    routePath !== null &&
    routePath !== shownPath &&
    !(route.kind === "story" && routePath === heldTextPath);
  const edit = useDocMode() === "edit" && onDoc;
  const viewing = onDoc && !edit; // view-mode direction (maintainer 2026-09-27)
  const direction = useDiagram((s) => s.compiled.ast?.direction);
  const nodeStyle = useDiagram((s) => s.compiled.ast?.nodeStyle);
  // DG-91 D3: architecture keeps every control; a kind lists its own lenses (none until it
  // ships), so a kind without lenses shows no lens switch and no direction/layout controls.
  const kind = useDiagram((s) => diagramKind(s.compiled.ast));
  // Owner 2026-11-12: a story draws no diagram, so none of the drawing's view controls shows on
  // it (`bar.canvasView`); its Present opens the story's presenter (`presentStory`).
  const lensSwitch = bar.canvasView && kindHasLensSwitch(kind);
  const sequenceLens = bar.canvasView && kindHasSequenceLens(kind);
  const marketectureLens = bar.canvasView && kindHasMarketectureLens(kind); // DG-93 D2b1
  const erdDetail = bar.canvasView && kindHasErdDetail(kind); // DG-95 E5
  const lensList: ReturnType<typeof kindLenses> = bar.canvasView
    ? kindLenses(kind)
    : [];
  // DG-92 S4a2: the Auto | Manual control works for every kind whose family can be arranged by
  // hand (a sequence reorders its participants).
  const layoutControl = bar.canvasView && kindOffersManualLayout(kind);
  const presentStoryId =
    documentKind === "story" && managedPath !== null
      ? managedDocumentId(managedPath)
      : null;
  // DG-411 (owner ruling 2026-11-22, targets 01, 06 and 08): a story's own bar. Reading: the
  // location and Private draft, then Edit (a pencil), Export (a download) and More. Edit: the
  // save state beside the badges, Story / Slides / Source, then Undo, Redo, Done (the screen's
  // one accent) and More. No Present (Play, then the player's Presenter view), no Map switch,
  // no Export in Edit. Every other kind keeps its bar as it was.
  const storyBar = presentStoryId !== null;
  // DG-555 (RS-42, Atlas-fit round): a chart's bar, as a story's: the save state beside the
  // badges; in Edit, Chart / Data / Source, then Undo, Redo, the checks (DG-561), Done and
  // More. The editor's controls show while its editor is open (it registers in
  // `chart-editor-bar.ts`).
  const chartBar = documentKind === "chart" && managedPath !== null;
  const chartEditorOpen = useChartEditorOpen(managedPath) && chartBar;
  // DG-554: reading, the same place switches between the drawing and its numbers.
  const chartReaderOpen = useChartReaderOpen(managedPath) && chartBar && !edit;
  // DG-542: a whiteboard's Export, while it is read (its editor's quick menu has its own).
  const boardReader =
    documentKind === "whiteboard" && managedPath !== null && !edit;
  // DG-534 (Whiteboards product call 2026-12-06): a whiteboard shows its save state the whole
  // Edit through as well, beside its badges ("Saving…", "All changes saved", "Not saved").
  // DG-608 (C3): a theme draft's page is the design system editor: its save state shows the
  // whole Edit through, and while it is edited Propose is the screen's one accent (Done a plate).
  const themeDraft = designDraft && documentKind === "theme";
  const saveStateAlways =
    storyBar || chartBar || documentKind === "whiteboard" || themeDraft;
  // DG-412 (RS-32 v2 README "Reading" 1, target-20): while the story's reader shows a scene, this
  // bar is the reader's one bar: back to the story, the title, the route and the position, the
  // badge; then Presenter view, Edit this scene and More (no Edit story, no Export).
  const hostedReader = useReaderBarHost(presentStoryId);
  const readerBar = hostedReader && !edit ? hostedReader : null;
  const storyView = useStoryBarView(isMobile);
  const hasAst = useDiagram((s) => s.compiled.ast !== undefined);
  // Show only controls that the current diagram can use. A radial tree ignores direction.
  const radialTree = useDiagram(
    (s) => s.compiled.ast?.tree?.variant === "radial",
  );
  const controls = toolbarControls(kind, {
    manualLayout: layoutControl,
    radialTree,
  });
  // `L`, a `lens=visual` hash and the switch all stop at technical for a kind without a switch.
  useEffect(() => {
    lensActions.setSwitchable(lensSwitch);
  }, [lensSwitch]);
  // Direction, node style and layout all rewrite the TEXT — while the visual lens is showing
  // (or on its way in/out, `target`, so the controls grey out the instant the user clicks
  // Visual, not once the tween settles) that text is off screen, so these stay disabled exactly
  // like "no AST to rewrite" already does below.
  const lensTarget = useLens((s) => s.target);
  const lensMoving = useLens((s) => s.position !== 0);
  // DG-243: flow animation runs on the technical lens of an architecture diagram; DG-164 S1
  // put its switch in View options.
  const flowSwitch =
    bar.canvasView && kind === "architecture" && lensTarget === "technical";
  // No AST (the text is not a diagram), or the visual lens is showing: the toggles have
  // nothing visible to rewrite.
  const disabled = !hasAst || lensTarget !== "technical" || lensMoving;
  const layoutDisabled = !hasAst || lensTarget !== "technical" || lensMoving;
  const headerRef = useRef<HTMLElement>(null);
  // A document's folder path gives way first, then its name; the centre controls fold last.
  const { compact, trail, centred } = useCompact(
    headerRef,
    `${route.kind}:${shownPath ?? ""}:${edit}:${kind}:${drilling}`,
    onDoc,
  );
  const proposeInBar =
    themeDraft &&
    edit &&
    onDoc &&
    !compact &&
    !isMobile &&
    managedPath !== null;
  // DG-422 (RS-32 v2 target-10): on a phone the bar holds Edit and More; a story's and a Markdown
  // document's Export items move into More (the compact bar's options menu holds them already).
  const exportInMore = isMobile && onDoc && !compact;
  const inspectorOpen = useDiagram((s) => s.inspectorOpen); // DG-14

  // view mode overrides (maintainer 2026-09-27): this viewer's own choices for the shown
  // document, kept only for this tab — `viewOverrideActions.setOverride` never touches the
  // file. `effectiveViewValue` is the one place both this bar and the canvas
  // (`canvas-pane.tsx`) derive what view mode shows, so the two can never disagree.
  const docPath = useDiagram((s) => s.path);
  const overrideKey = overrideDocKey(
    docPath,
    route.kind === "doc" ? route.share : undefined,
  );
  const overrides = useViewOverrides(overrideKey);
  const viewDirection = effectiveViewValue(
    viewing,
    overrides.direction,
    direction,
  );
  const viewNodeStyle = effectiveViewValue(
    viewing,
    overrides.nodeStyle,
    nodeStyle,
  );
  const hasOverride =
    overrides.direction !== undefined || overrides.nodeStyle !== undefined;
  const resetOverride = () => viewOverrideActions.clear(overrideKey);
  // Shared by the wide bar's `ViewControls` and the compact `DiagramOptionsMenu` below — both
  // set the same override, on the same key, for the same reason (a matching choice reads as
  // "no override" rather than a redundant one).
  const onViewDirectionChange = (value: DiagramDirection) =>
    setViewOverride(overrideKey, "direction", value, direction);
  const onViewNodeStyleChange = (value: NodeStyle) =>
    setViewOverride(overrideKey, "nodeStyle", value, nodeStyle);
  // The visual lens draws neither the direction nor the card/icon choice (`VisualCanvasPane`
  // never reads either) — both controls are disabled while it shows, technical or not.
  const lensDisabled = useLens((s) => s.target) === "visual";
  // Issue #17: View options also holds Collapse all / Expand all (zones or tree branches).
  const foldsAvailable = useFoldsAvailable();
  // DG-93 D4b: writes a new marketecture file; the source is never touched. DG-111 step 4: a
  // hosted document's becomes a new hosted document. DG-284 (owner decision 2026-11-01, Q6): an
  // item in the More menu, no longer an icon among the canvas controls.
  const promoteAction = lensList.includes("visual") ? (
    <PromoteLensMenuItem />
  ) : null;
  // Owner ruling 2026-11-22: a story's Rehearse is in this More menu (not on the story page).
  // DG-413 milestone 8: no "Story map" line any more; the map is the story page's Flow tab.
  const moreActions =
    promoteAction || presentStoryId ? (
      <>
        {promoteAction}
        {presentStoryId ? <StoryRehearseItem storyId={presentStoryId} /> : null}
        {presentStoryId ? <StoryAutoplayItem storyId={presentStoryId} /> : null}
        {/* DG-295 S2 (owner decision 2026-12-19): the story page's Check readiness, for an
          editor only (the item asks); in Edit the studio's Readiness tab is the one entry. */}
        {presentStoryId && route.kind === "story" && !edit && !readerBar ? (
          <StoryReadinessItem storyId={presentStoryId} />
        ) : null}
        {readerBar ? <ReaderFollowUpItem model={readerBar} /> : null}
      </>
    ) : null;

  return (
    // One provider for every tooltip in the bar (`WithTooltip`); `IconButton` brings its own.
    <TooltipProvider>
      {/* DG-454: the one asset bar; this view fills its slots and draws no bar of its own. */}
      <AssetBar
        ref={headerRef}
        loading={loading}
        className={cn(
          // DG-422 (target-10/11): a phone's Menu and More sit near the edges; the name gets
          // the room between them.
          isMobile && "px-1",
          // Owner 2026-11-24: over a dark scene the toolbar's fade below the bar (`::after`,
          // index.css) reads as a white blur; the reader's Play view drops it and keeps the rule.
          readerBar && "after:hidden!",
          (route.kind === "home" || route.kind === "catalog") &&
            "h-auto min-h-header flex-wrap py-2 sm:h-header sm:flex-nowrap sm:py-0",
          // DG-422: a phone's bar is Menu, the name and the actions; the name takes the room.
          onDoc && !compact && !drilling && centred && !isMobile
            ? "grid grid-cols-[minmax(0,1fr)_max-content_minmax(0,1fr)]"
            : // Off centre, the free room sits either side of the centre controls.
              cn("flex", onDoc && !compact && !drilling && "justify-between"),
        )}
        locationClassName={cn(
          (route.kind === "home" || route.kind === "catalog") &&
            "w-full sm:w-auto",
          ((onDoc && (compact || drilling || isMobile)) ||
            (route.kind === "managed" && route.view === "design")) &&
            "flex-1",
        )}
        viewsClassName={onDoc ? "min-w-max" : "min-w-0 flex-1"}
        folded={drilling}
        location={
          <>
            {/* DG-422 (RS-32 v2 target-10/11): a phone has one bar, opened by Menu; the reader
            keeps its back arrow there instead (target-28). */}
            {isMobile && !readerBar ? <PhoneMenuButton /> : null}
            {readerBar ? <ReaderBarBack model={readerBar} /> : null}
            {route.kind === "managed" && route.view === "design" ? (
              <ShellToolbarLocation />
            ) : drilling && route.kind === "doc" ? (
              <DrillBreadcrumb route={route} />
            ) : (
              <TitleCrumbs
                route={route}
                trail={trail && !compact && !readerBar && !isMobile}
                titleOnTab={hasTabs && !readerBar && !isMobile}
                prominent={isMobile}
              />
            )}
            {readerBar ? <ReaderBarPlace model={readerBar} /> : null}
          </>
        }
        state={
          <>
            {managedPath !== null && !drilling ? (
              // DG-164 S2: a diagram in Edit shows its problems on Done, so not here too.
              <ManagedDocumentBadges
                path={managedPath}
                problems={!(edit && bar.diagram)}
              />
            ) : null}
            {/* DG-411: a story's save state sits beside its badges, shown the whole Edit through;
            DG-555, DG-534: a chart's and a whiteboard's too. */}
            {saveStateAlways && managedPath !== null && !drilling ? (
              <ManagedSaveState path={managedPath} always={edit} />
            ) : null}
            {/* DG-411 (fix round 1): a story page opened at a named version (`&view=`) says which
            one it reads, here and only here; the story page itself draws no version line.
            Visual review 2026-11-22: the page always records its view in the address, so the
            badge shows only when that view is not the one the page opens by default (the
            publication of a published story, else the saved head); the target draws none.
            Whether the story is published is the document's own fact: a page reading the saved
            head of a published story shows no publication. */}
            {route.kind === "story" &&
            route.view &&
            shownDocument &&
            route.view !==
              (shownDocument.document.publicationId
                ? "publication-live"
                : "revision-live") ? (
              <Badge variant="secondary" data-slot="story-version">
                {route.view.startsWith("revision")
                  ? TOP_BAR_LABELS.savedVersion
                  : TOP_BAR_LABELS.publishedVersion}
              </Badge>
            ) : null}
          </>
        }
        tools={
          /* Keep the file input and listeners mounted while drilling. */
          <div
            className={drilling ? "hidden" : "contents"}
            inert={drilling || undefined}
          >
            <DocumentControls />
          </div>
        }
        views={
          /* Compact mode preserves the view controls' access in a menu. */
          <>
            {route.kind === "home" || route.kind === "catalog" ? (
              <BrowserToolbarControls />
            ) : null}
            {/* DG-158 (owner decision 2026-10-18): a hosted document's layout, editor and
              result view sit here, as a diagram's lens and direction do. */}
            {onDoc &&
            !compact &&
            !bar.diagram &&
            viewChoices &&
            managedPath !== null ? (
              <DocumentViewControls
                edit={edit}
                visualAvailable
                phone={isMobile}
              />
            ) : null}
            {/* DG-225: a story in Edit shows its source, its slides or both. */}
            {onDoc &&
            !compact &&
            edit &&
            documentKind === "story" &&
            managedPath !== null ? (
              <StoryViewControls phone={isMobile} />
            ) : null}
            {/* DG-555: a chart in Edit shows its sheet, its data or its source. */}
            {onDoc && !compact && edit && chartEditorOpen ? (
              <ChartViewControls />
            ) : null}
            {onDoc && !compact && chartReaderOpen ? (
              <ChartReaderViewControls />
            ) : null}
            {/* DG-311 (owner review 2026-11-02): a Product's Form/Source switch sits where a
              document's editor switch does. A Project's too: its page lost its own tab row,
              which held the switch, when it became a document with a margin (2026-11-03). */}
            {onDoc &&
            !compact &&
            edit &&
            profileKind &&
            managedPath !== null ? (
              <ProfileEditorToggle />
            ) : null}
            {/* View mode: the view-only direction and node-style controls (maintainer
              2026-09-27) sit here; DG-31's story bar will share this slot once it exists.
              Lens switch (maintainer 2026-09-27): works in both view and edit mode, so it
              sits outside the `edit`/`viewing` gates below. */}
            {/* DG-164 S2 (owner decision 2026-12-19): in Edit, Source is the switch's third
              choice (a phone keeps its Editor/Canvas switch). */}
            {onDoc && !compact && lensSwitch ? (
              <LensToggle source={edit && bar.sidePanels && !isMobile} />
            ) : null}
            {/* DG-234: the technical lens's detail level lives in View options (DG-164 S1);
              its announcer stays mounted beside the lens control. */}
            {onDoc && lensSwitch ? <DetailLevelAnnouncer /> : null}
            {onDoc && !compact && sequenceLens ? <SequenceLensToggle /> : null}
            {onDoc && !compact && marketectureLens ? (
              <MarketectureLensToggle />
            ) : null}
            {onDoc && !compact && erdDetail ? <ErdDetailToggle /> : null}
            {onDoc && erdDetail ? <ErdDetailAnnouncer /> : null}
            {/* DG-96 T3: a tree's Tidy | Radial (text edit); it takes the lens slot in Edit.
              Kinds with one view omit the lens control. */}
            {onDoc &&
            bar.canvasView &&
            edit &&
            !compact &&
            kindHasTreeShape(kind) ? (
              <TreeShapeToggles disabled={layoutDisabled} />
            ) : onDoc &&
              bar.canvasView &&
              !compact &&
              !controls.lens.enabled ? (
              <Gated state={controls.lens}>
                <LensToggle disabled />
              </Gated>
            ) : null}
            {/* Owner 2026-10-07: direction, icons/cards and layout sit in the same place for
              every kind; Layout is an Edit control. DG-284 (owner decision 2026-11-01, Q6):
              direction and icons/cards sit behind one named View options menu. Issue #17
              (owner): Collapse all / Expand all too. */}
            {onDoc &&
            bar.canvasView &&
            !compact &&
            (edit ? !lensDisabled : viewing) &&
            ((!edit &&
              (controls.direction.enabled || controls.nodeStyle.enabled)) ||
              foldsAvailable ||
              lensSwitch ||
              flowSwitch) ? (
              <ViewOptions
                edit={edit}
                directionState={controls.direction}
                nodeStyleState={controls.nodeStyle}
                direction={edit ? direction : viewDirection}
                nodeStyle={edit ? nodeStyle : viewNodeStyle}
                disabled={disabled}
                lensDisabled={lensDisabled}
                hasOverride={hasOverride}
                onDirectionChange={onViewDirectionChange}
                onNodeStyleChange={onViewNodeStyleChange}
                onReset={resetOverride}
                folds={foldsAvailable}
                detail={lensSwitch}
                flow={flowSwitch}
              />
            ) : null}
            {/* DG-534 (D2c-2): a whiteboard's editor puts its tool row here (`AssetBarSlot`). */}
            {/* DG-585: a table's page puts its view tabs here. */}
            {onDoc && (documentKind === "whiteboard" || tableBar) ? (
              <AssetBarSlot name="views" />
            ) : null}
            {/* DG-164 S2 (owner decision 2026-12-19): Auto | Manual, Lay out again, direction,
              node style and the visual layout preview, behind one Layout menu in Edit. */}
            {onDoc &&
            bar.canvasView &&
            !compact &&
            edit &&
            !lensDisabled &&
            (controls.direction.enabled ||
              controls.nodeStyle.enabled ||
              controls.layout.enabled ||
              lensList.includes("visual")) ? (
              <LayoutMenu
                kind={kind}
                directionState={controls.direction}
                nodeStyleState={controls.nodeStyle}
                layoutState={controls.layout}
                visual={lensList.includes("visual")}
                direction={direction}
                nodeStyle={nodeStyle}
                disabled={disabled}
              />
            ) : null}
          </>
        }
        actions={
          <>
            {route.kind === "managed" && route.view === "design" ? (
              <ShellToolbarActions />
            ) : null}
            {/* Wave 3, DG-164 S2: LayoutControls owns the layout dialogs and nothing else, so it
            stays mounted for every kind: its dialogs answer the canvas's first-drag prompt. The
            visual layout preview's dialog likewise; their entries are menu items. */}
            {bar.diagram ? <LayoutControls /> : null}
            {lensList.includes("visual") ? <VisualLayoutControls /> : null}
            {/* DG-284 (owner decision 2026-11-01, Q6): Source shows or hides beside the canvas
              in edit mode; a phone switches Editor/Canvas instead. DG-164 S2: a kind with a
              lens switch has it as the switch's third choice instead. */}
            {edit && bar.sidePanels && !compact && !isMobile && !lensSwitch ? (
              <SourceToggle />
            ) : null}
            {edit && bar.sidePanels && !compact ? (
              <InspectorToggle open={inspectorOpen} />
            ) : null}
            {/* DG-534 (D2c-2): a whiteboard's Outline toggle, where a diagram's panel toggle sits. */}
            {/* DG-585: a table's Find, Filter and View options. */}
            {onDoc && (documentKind === "whiteboard" || tableBar) ? (
              <AssetBarSlot name="actions" />
            ) : null}
            {/* DG-110 step 3: one control; a hosted document reads the managed server. */}
            {managedPath !== null ? (
              <HostedComponentPublication path={managedPath} />
            ) : null}
            {saveStateAlways || managedPath === null ? null : (
              <ManagedSaveState path={managedPath} />
            )}
            {/* DG-552: a design draft on real work; a phone's and a compact bar's menu hold it. */}
            {onDoc && designDraft && !compact && !isMobile ? (
              <DraftPreviewButton />
            ) : null}
            {readerBar ? (
              <>
                {/* DG-229: the scene's open comments, counted; a press lists them read-only. */}
                <SceneCommentsButton sceneId={readerBar.sceneId ?? null} />
                <ReaderBarActions model={readerBar} />
              </>
            ) : publishedStoryEditHref && !edit ? (
              <WithTooltip
                label={TOP_BAR_LABELS.editStory}
                shortcut={TOP_BAR_LABELS.editKey}
              >
                <Button
                  asChild
                  variant="ghost"
                  size="icon-sm"
                  data-slot="managed-document-edit"
                >
                  <a href={publishedStoryEditHref}>
                    <Pencil aria-hidden="true" />
                  </a>
                </Button>
              </WithTooltip>
            ) : onDoc && !draftOnPhone && !tableBar ? (
              <>
                {/* DG-411 (reviewer finding 6): the story page's Undo and Redo, on the Story view
                  only. The Slides view draws its own pair (`slides-pane.tsx`), the map its own
                  (`story-studio.tsx`), Source its editor's keys: one entry per action. */}
                {edit &&
                storyBar &&
                managedPath !== null &&
                !compact &&
                storyView === "page" ? (
                  <StoryHistoryButtons path={managedPath} />
                ) : null}
                {/* DG-555: the chart editor's Undo and Redo, in every view of it; DG-561: its
                  checks. */}
                {edit && chartEditorOpen && !compact ? (
                  <>
                    <ChartHistoryButtons />
                    <ChartChecksControl />
                  </>
                ) : null}
                {/* DG-164 S2 (owner decision 2026-12-19): a diagram's Undo and Redo sit directly
                  before Done, as a story's do. */}
                {edit && bar.history ? (
                  <DiagramHistoryButtons
                    disabled={lensTarget !== "technical" || lensMoving}
                  />
                ) : null}
                <EditToggle
                  edit={edit}
                  diagram={bar.diagram}
                  managedPath={managedPath}
                  slot={
                    managedPath !== null ? "managed-document-edit" : undefined
                  }
                  plate={proposeInBar}
                />
                {proposeInBar && managedPath !== null ? (
                  <DesignDraftProposeButton path={managedPath} />
                ) : null}
              </>
            ) : null}
            {/* DG-411: a story's bar draws no Present (Play, then the player's Presenter view);
              mounted still, it keeps the `P` key's story and the focus return. */}
            {onDoc && bar.diagram ? (
              <InteractionControls
                compact={compact || storyBar}
                storyId={presentStoryId}
              />
            ) : null}
            {/* DG-218: an Image asset's comments toggle, where a diagram's sits; DG-272 (owner
              2026-10-27): a Markdown document's too, right of Edit; DG-541: a whiteboard's. */}
            {onDoc && !bar.diagram && !compact && barComments(documentKind) ? (
              <CommentsToggle />
            ) : null}
            {/* DG-229: a story's comments toggle, while its editor's slides and map draw them
              (the reader has none: its bar counts the scene's comments instead). Like a
              diagram's, the compact bar has no comments entry: its menu is the diagram one,
              which carries none. */}
            {onDoc &&
            storyBar &&
            route.kind !== "story" &&
            !readerBar &&
            !compact ? (
              <CommentsToggle />
            ) : null}
            {/* DG-411: no Export while a story is edited (the compact bar's menu keeps its item,
              whose dialog this mounts). DG-412 (owner ruling 2026-11-22): none in the reader,
              wide or compact; a PDF is the story page's. */}
            {onDoc &&
            bar.export &&
            !(storyBar && edit && !compact) &&
            !readerBar ? (
              <ExportMenu
                compact={compact || (exportInMore && presentStoryId !== null)}
                {...(presentStoryId ? { story: presentStoryId } : {})}
              />
            ) : null}
            {documentExport ? (
              <ExportMenu
                compact={compact || exportInMore}
                document={managedPath}
              />
            ) : null}
            {/* DG-560: a chart's, while it is read: a file is always what is saved. */}
            {chartReaderOpen && managedPath !== null ? (
              <ExportMenu
                compact={compact || exportInMore}
                chart={managedPath}
              />
            ) : null}
            {tableTarget ? (
              <ExportMenu
                compact={compact || exportInMore}
                table={tableTarget}
              />
            ) : null}
            {boardReader && managedPath !== null ? (
              <ExportMenu
                compact={compact || exportInMore}
                whiteboard={managedPath}
              />
            ) : null}
            {/* DG-284 (owner decision M1, 2026-10-31): the File items are the bar's More menu,
              last; the compact bar's options menu below holds them instead. */}
            {onDoc && !compact ? (
              managedPath !== null ? (
                <FileMenu
                  items={
                    <>
                      <ManagedFileItems
                        path={managedPath}
                        omit={proposeInBar ? PROPOSE_ENTRY : undefined}
                      />
                      {/* DG-422: a phone's bar holds Edit and More only (target-10). */}
                      {exportInMore && designDraft ? (
                        <DraftPreviewMenuItem />
                      ) : exportInMore && presentStoryId !== null ? (
                        <ExportMenuItems story={presentStoryId} />
                      ) : exportInMore && documentExport ? (
                        <ExportMenuItems document={managedPath} />
                      ) : exportInMore && chartReaderOpen ? (
                        <ExportMenuItems chart={managedPath} />
                      ) : exportInMore && tableTarget ? (
                        <ExportMenuItems table={tableTarget} />
                      ) : exportInMore && boardReader ? (
                        <ExportMenuItems whiteboard={managedPath} />
                      ) : null}
                    </>
                  }
                  actions={moreActions}
                />
              ) : (
                <FileMenu actions={moreActions} />
              )
            ) : null}
            {compact && onDoc ? (
              <>
                {bar.diagram ? (
                  <DiagramOptionsMenu
                    managedPath={managedPath}
                    kind={kind}
                    direction={direction}
                    nodeStyle={nodeStyle}
                    disabled={disabled}
                    edit={edit}
                    lensDisabled={lensDisabled}
                    hasOverride={hasOverride}
                    viewDirection={viewDirection}
                    viewNodeStyle={viewNodeStyle}
                    onViewDirectionChange={onViewDirectionChange}
                    onViewNodeStyleChange={onViewNodeStyleChange}
                    onReset={resetOverride}
                    phone={isMobile}
                    storyViews={
                      edit && documentKind === "story" && managedPath !== null
                    }
                    canvasView={bar.canvasView}
                    presentStoryId={presentStoryId}
                    reader={readerBar}
                  />
                ) : managedPath !== null ? (
                  <DocumentOptionsMenu
                    path={managedPath}
                    edit={edit}
                    visualAvailable={documentKind !== "image" && !tableBar}
                    viewChoices={viewChoices}
                    profileEditor={edit && profileKind}
                    phone={isMobile}
                    comments={barComments(documentKind)}
                    draftPreview={designDraft}
                    chart={chartBar}
                    chartEditor={edit && chartEditorOpen}
                    chartReader={chartReaderOpen}
                    whiteboard={documentKind === "whiteboard"}
                    table={tableTarget}
                  />
                ) : null}
              </>
            ) : null}
            {/* DG-422: a phone's sidebar sheet holds these three (`PhoneShellTools`). */}
            {hasTabs || isMobile ? null : <FeedbackButton />}
            {hasTabs || isMobile ? null : <InboxButton />}
            {/* The library's family layout, as the website shows it: pick the brand, then light,
          dark or system (maintainer ruling 2026-09-27). */}
            {hasTabs || isMobile ? null : (
              <ThemeSwitcher
                variant="ghost"
                size="sm"
                mode="dropdown"
                preference={themeChoice}
                onPreferenceChange={(next) =>
                  setThemeChoice(next as Parameters<typeof setThemeChoice>[0])
                }
              />
            )}
          </>
        }
        after={
          drilling ? (
            <>
              <TreeBranchControls />
              <FlowAnimationControl />
            </>
          ) : null
        }
      />
    </TooltipProvider>
  );
}

// DG-68
/**
 * Folder › file name (a document) or Catalog › pack › entry id (the catalog, maintainer
 * feedback 2026-09-27) — the page's LOCATION, and the last crumb is the page's `h1`. It
 * answers "where is this", never "what is it called": a document's own title reads once in
 * the title block (chrome/title-block.tsx), a catalog entry's display name once in its own
 * heading (catalog/entry-view.tsx). Off a document/catalog entry it is the page name alone.
 */
function TitleCrumbs({
  route,
  trail,
  titleOnTab,
  prominent = false,
}: {
  route: Route;
  /** False when room is short: a document shows its name, its folder path on hover. */
  trail: boolean;
  /**
   * DG-284 (owner decision M1, 2026-10-31): a tab names the open document, so the bar does not
   * show its name again; the name stays the page's heading for screen readers.
   */
  titleOnTab: boolean;
  /** DG-422 (RS-32 v2 target-10): a phone's one bar names the document in bold, as its title. */
  prominent?: boolean;
}) {
  const shownPath = useDiagram((s) => s.path);
  const browserState = useBrowserState();
  // DG-375 (RS-33 contract 3 §1): the Web presentation's masthead draws the document's title as
  // the page's one `h1`; the crumb then names the document without a heading of its own.
  const pageTitled = usePageDrawsTitle();
  const managedPath =
    route.kind === "story"
      ? storyManagedPath(route.id)
      : route.kind === "doc" && isManagedPath(route.path)
        ? route.path
        : null;
  // 2026-10-06: a managed document's folders, from the top of its tree down.
  const managedTrail = useManagedFolderTrail(managedPath ?? "");
  // Its server title (a managed document has no file name), else the text's own title.
  const serverTitle = useExternalDocuments()[managedPath ?? ""]?.title?.trim();
  const shownTitle = useDiagram((s) =>
    managedPath !== null && s.path === managedPath
      ? s.drawn.ast?.title?.trim()
      : undefined,
  );
  if (
    route.kind === "home" ||
    (route.kind === "catalog" && (!route.entry || route.browser))
  ) {
    return <BrowserBreadcrumb state={route.browser ?? browserState} />;
  }
  let folders: string[] = [];
  // catalog crumbs (maintainer 2026-09-27): the catalog's real, keyboard-reachable links
  // (Catalog, then the pack) — unlike `folders`, which stay plain text for a document.
  const links: LinkCrumbInfo[] = [];
  let heading: ReactNode;
  // A document's plain name, for the folder path shown on hover when the bar is short.
  let name = "";
  // A document's name is plain text marked as the current page, as the File menu's trigger was
  // (BreadcrumbPage is a disabled link, `role="link" aria-disabled`).
  let documentName = false;
  // DG-284 (owner decision M1): the name its tab shows already, kept for screen readers only.
  let nameOnTab = false;
  if (managedPath !== null) {
    folders = managedTrail;
    documentName = true;
    nameOnTab = titleOnTab;
    name = serverTitle || shownTitle || TOP_BAR_LABELS.diagram;
    heading = name;
  } else if (route.kind === "doc") {
    const path = route.path ?? shownPath;
    folders = path ? folderOf(path).split("/").filter(Boolean) : [];
    // DG-68 (review F1, fix-r1): a path-less doc (share link, or a file that is no longer a
    // workspace file) has no folder path to show, but the breadcrumb still names a LOCATION,
    // never the diagram's title — that reads once, in the title block on the canvas.
    // DG-284 (owner decision M1, 2026-10-31, superseding the maintainer's 2026-10-03 "the name
    // opens the File menu"): the File items are the bar's More menu (`FileMenu`), and a file's
    // name shows on its tab only; "Shared link" and "Not in workspace" still show here.
    documentName = true;
    nameOnTab = titleOnTab && Boolean(path);
    name = path
      ? (path.split("/").pop() ?? path)
      : route.share !== undefined
        ? TOP_BAR_LABELS.sharedLink
        : TOP_BAR_LABELS.notInWorkspace;
    heading = path ? (
      <FileNameCrumb name={path.split("/").pop() ?? path} />
    ) : (
      name
    );
  } else if (route.kind === "catalog") {
    // catalog crumbs (maintainer 2026-09-27): `#catalog` → "Catalog"; `#catalog/<pack>` →
    // "Catalog › <pack>" (pack the `h1`); `#catalog/<pack>/<entry>` → "Catalog › <pack> ›
    // <entry id>" (entry id the `h1`) — the pack/entry id is the route segment as typed, the
    // catalog's equivalent of a file name (no separate display label exists for a pack; the
    // in-page crumb this replaces showed the same raw id, e.g. "azure"). A route built from an
    // unknown pack or entry still names that location; the page body (not this bar) says it
    // was not found.
    if (route.vendor)
      links.push({
        label: TOP_BAR_LABELS.catalog,
        href: toHash({ kind: "catalog" }),
      });
    if (route.vendor && route.entry) {
      // catalog crumbs (maintainer 2026-09-27, review F2): unlike "Catalog", the pack link can
      // grow long (an unknown, hand-typed pack) — it shrinks and truncates so it never overflows
      // the bar at a narrow width.
      links.push({
        label: route.vendor,
        href: toHash({ kind: "catalog", vendor: route.vendor }),
        truncate: true,
      });
    }
    // catalog crumbs (maintainer 2026-09-27, review F1): the heading follows the same rule
    // `app.tsx` uses to choose the page — an entry only exists with a pack (`route.vendor &&
    // route.entry`); a pack-less entry segment (`#catalog//foo`) is not a real route and must
    // still read "Catalog", matching the grid the page shows for it.
    heading = route.vendor
      ? (route.entry ?? route.vendor)
      : TOP_BAR_LABELS.catalog;
  } else if (route.kind === "settings") heading = TOP_BAR_LABELS.settings;
  else if (route.kind === "empty") heading = "Workspace";
  else if (route.kind === "story") heading = TOP_BAR_LABELS.story;
  else if (route.kind === "managed")
    heading =
      route.view === "document"
        ? TOP_BAR_LABELS.diagram
        : TOP_BAR_LABELS[route.view];
  // A chart's picture page (DG-560) has no bar.
  else heading = route.kind === "dev" ? route.name : null;
  // Owner 2026-10-10: folder names can be long, so a short bar shows the name alone (and its
  // badge) and the whole path on hover; screen readers still hear the folders.
  // DG-284: with the name on its tab, a short bar keeps the folder the document is in.
  const collapsed = !trail && folders.length > 0;
  const list = (
    <BreadcrumbList className="min-w-0 flex-nowrap">
      {folders.map((folder, index) => {
        const last = index === folders.length - 1;
        return (
          <FolderCrumb
            key={`${index}-${folder}`}
            folder={folder}
            hidden={collapsed && !(nameOnTab && last)}
            separator={!(nameOnTab && last)}
          />
        );
      })}
      {links.map((link) => (
        <LinkCrumb key={link.href} {...link} />
      ))}
      {/* Kept for screen readers only, it is skipped by `useCompact`'s cut-off measure: its
          1 px box always "cuts" the name, which would fold the whole bar. */}
      <BreadcrumbItem
        {...(nameOnTab
          ? { className: "sr-only", "data-crumb-hidden": "" }
          : { className: "min-w-0" })}
      >
        {documentName && pageTitled ? (
          <span
            data-crumb-name=""
            className={cn(
              "block min-w-0 truncate text-body font-medium",
              prominent && "font-semibold text-foreground",
            )}
          >
            <span aria-current="page">{heading}</span>
          </span>
        ) : (
          <h1
            className={cn(
              "min-w-0 truncate text-body font-medium",
              prominent && documentName && "font-semibold text-foreground",
            )}
          >
            {documentName ? (
              <span aria-current="page">{heading}</span>
            ) : (
              <BreadcrumbPage>{heading}</BreadcrumbPage>
            )}
          </h1>
        )}
      </BreadcrumbItem>
    </BreadcrumbList>
  );
  return (
    <Breadcrumb aria-label={TOP_BAR_LABELS.location} className="min-w-0">
      <PathCard path={[...folders, name]} shown={collapsed}>
        {list}
      </PathCard>
    </Breadcrumb>
  );
}

/**
 * `hidden`: dropped from view for room (`useCompact` skips it), still read out. `separator`:
 * false for the last folder when the name after it shows on its tab only (DG-284).
 */
function FolderCrumb({
  folder,
  hidden,
  separator,
}: {
  folder: string;
  hidden: boolean;
  separator: boolean;
}) {
  const dropped = hidden
    ? { className: "sr-only", "data-crumb-hidden": "" }
    : // The folder beside a name that stands on the tab is all the breadcrumb shows: it gives way
      // as the name would, so it never runs into the marks after it.
      { className: separator ? "shrink-0" : "min-w-0" };
  return (
    <>
      <BreadcrumbItem {...dropped}>
        {hidden || separator ? (
          folder
        ) : (
          <span data-crumb-folder="" className="block min-w-0 truncate">
            {folder}
          </span>
        )}
      </BreadcrumbItem>
      {separator ? <BreadcrumbSeparator {...(hidden ? dropped : {})} /> : null}
    </>
  );
}

interface LinkCrumbInfo {
  label: string;
  href: string;
  /**
   * catalog crumbs (maintainer 2026-09-27, review F2): this crumb shrinks and truncates instead
   * of holding its full width — for a pack name, which (unlike "Catalog") has no fixed length.
   */
  truncate?: boolean;
}

/**
 * catalog crumbs (maintainer 2026-09-27): a real, keyboard-reachable crumb (`BreadcrumbLink`
 * carries its own `focus-ring`) — unlike `FolderCrumb`'s plain text, since a document's
 * folders are not their own pages but a catalog pack and "Catalog" itself are. "Catalog" never
 * shrinks; a pack link does (`truncate`), so a long pack name cuts off with an ellipsis instead
 * of overflowing the bar (review F2) — matching how the heading crumb already truncates.
 *
 * catalog crumbs (maintainer 2026-09-27, review F1): a plain `min-w-0` still carries the
 * default `flex-shrink: 1`, so the pack crumb shrinks in proportion to the `h1`'s own (already
 * shrinking) width — a short, real pack name (e.g. "azure") loses a third of its 37px (down to
 * ~25px) even though the longer `h1` is already truncating; the spec is the `h1` shrinks first.
 * `shrink-0` stops the pack crumb from giving up space at all; `max-w-24` still caps it at 96px
 * so a long, unknown pack (review F2) truncates instead of overflowing the bar — the two
 * together mean a normal pack keeps its natural (sub-96px) width and only an oversized one
 * truncates, while the `h1` (kept plain `min-w-0`, no cap) absorbs the rest of the squeeze.
 */
function LinkCrumb({ label, href, truncate }: LinkCrumbInfo) {
  return (
    <>
      <BreadcrumbItem
        className={truncate ? "min-w-0 max-w-24 shrink-0" : "shrink-0"}
      >
        <BreadcrumbLink
          href={href}
          className={truncate ? "block truncate" : undefined}
        >
          {label}
        </BreadcrumbLink>
      </BreadcrumbItem>
      <BreadcrumbSeparator className="shrink-0" />
    </>
  );
}

/** The extension after the last "." (empty for a file with none), e.g. ".yaml". */
const FILE_EXTENSION = /\.[^./]+$/;

/** DG-68: the breadcrumb's last crumb — the file name, its extension in the meta tone. */
function FileNameCrumb({ name }: { name: string }) {
  const match = name.match(FILE_EXTENSION);
  if (!match) return <>{name}</>;
  return (
    <>
      {name.slice(0, -match[0].length)}
      <span className="text-meta text-muted-foreground">{match[0]}</span>
    </>
  );
}

/** DG-608 (C3): the File entry the theme draft's bar draws as its accent. */
const PROPOSE_ENTRY = ["submit"] as const;

/**
 * Edit / Done (plan §3.4): slides the editor in or out. DG-454 (owner request 2026-11-24): the
 * same on every asset. Reading, Edit is a bare pencil, its name and the `E` key in its tooltip
 * (DG-411 target-01). Editing, Done is the screen's one accent (`ui-controls.md`), its word
 * alone: the key is named by `aria-keyshortcuts`, never a key chip. While the document has
 * errors or warnings, Done shows their sign beside its word, and hovering it (or Down Arrow on
 * it) lists them; choosing one reveals it in the editor (owner report 2026-10-18).
 */
function EditToggle({
  edit,
  diagram,
  managedPath,
  slot,
  plate = false,
}: {
  edit: boolean;
  /** The open document is a diagram: its compile's issues are its problems. */
  diagram: boolean;
  /** A managed document's path: a refused save says why under the problem list. */
  managedPath: string | null;
  /** A test hook for a managed document's toggle. */
  slot?: string;
  /** DG-608 (C3): Done is a gray plate where another control is the screen's accent. */
  plate?: boolean;
}) {
  const path = useDiagram((s) => s.path);
  const text = useDiagram((s) => s.text);
  const loadedText = useDiagram((s) => s.loadedText);
  const documents = useExternalDocuments();
  const saving =
    edit &&
    isSavePending({
      path,
      text,
      loadedText,
      external: path ? documents[path] : undefined,
    });
  // Done keeps its name, width and use while a save is on its way: clicking it saves now and
  // leaves once that save is acknowledged (`finishEditing`). The spinner shows only then.
  const finishing = useMode(
    (s) => s.finishing !== null && s.finishing === docKey(path),
  );
  // The shown document: on a story route the story, not a diagram scene drawn over its page.
  const shownKey = useShownDocumentKey();
  const label = edit
    ? TOP_BAR_LABELS.done
    : documents[shownKey]?.kind === "story"
      ? TOP_BAR_LABELS.editStory
      : TOP_BAR_LABELS.edit;
  // 2026-10-06: a managed document may be held in one mode (`ModeLock`); its reason shows.
  const lock = useModeLock();
  const reasonId = useId();
  const problemsId = useId();
  const problems = useEditProblems(path, edit, diagram);
  const issues = problems?.issues ?? [];
  // Info alone puts nothing on Done: only errors and warnings put a sign on it.
  const sign = issues.some((i) => i.severity === "error")
    ? SEVERITY_STATUS.error
    : issues.some((i) => i.severity === "warning")
      ? SEVERITY_STATUS.warning
      : null;
  const [open, setOpen] = useState(false);
  // Opened by the keyboard, the list takes the focus; opened by hover, the focus stays put.
  const byKeyboard = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const revealed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (next: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), next ? 150 : 250);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // The last problem fixed closes the list.
  const shown = open && sign !== null;
  // DG-315: a Public reader keeps Edit; it makes their copy in Personal (`lock.editsCopy`).
  const editsCopy = lock?.mode === "view" && lock.editsCopy === true;
  if (lock?.mode === "view" && !editsCopy)
    return (
      <>
        <Tooltip>
          <TooltipTrigger asChild>
            {/* DG-454: a labelled control that is not the accent is a gray plate. */}
            <Button
              variant="secondary"
              size="sm"
              data-slot="view-only"
              aria-disabled="true"
              aria-describedby={reasonId}
              className="aria-disabled:opacity-70"
            >
              <Eye aria-hidden="true" />
              {TOP_BAR_LABELS.viewOnly}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-72">
            {lock.reason}
          </TooltipContent>
        </Tooltip>
        <span id={reasonId} className="sr-only">
          {lock.reason}
        </span>
      </>
    );
  const held = lock?.mode === "edit" && edit;
  const SignIcon = sign?.icon;
  const describedBy =
    [held || editsCopy ? reasonId : null, sign ? problemsId : null]
      .filter(Boolean)
      .join(" ") || undefined;
  if (!edit)
    return (
      <>
        <WithTooltip label={label} shortcut={TOP_BAR_LABELS.editKey}>
          <Button
            variant="ghost"
            size="icon-sm"
            data-slot={slot}
            aria-keyshortcuts={toolAriaKeys("edit")}
            aria-describedby={describedBy}
            title={editsCopy ? lock?.reason : undefined}
            onClick={modeActions.toggleMode}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </WithTooltip>
        {editsCopy ? (
          <span id={reasonId} className="sr-only">
            {lock?.reason}
          </span>
        ) : null}
      </>
    );
  // The accent Done draws its word alone: no key chip (DG-411); a problem's sign still shows.
  const chipless = !SignIcon;
  return (
    <>
      <Popover
        open={shown}
        onOpenChange={(next) => {
          clearTimeout(timer.current);
          setOpen(next);
        }}
      >
        <PopoverAnchor asChild>
          <Button
            variant={plate ? "secondary" : "default"}
            size="sm"
            ref={button}
            data-slot={slot}
            data-problems={sign ? sign.label.toLowerCase() : undefined}
            aria-label={label}
            aria-keyshortcuts={toolAriaKeys("edit")}
            aria-busy={saving || finishing || undefined}
            aria-disabled={held || undefined}
            aria-describedby={describedBy}
            aria-haspopup={sign ? "dialog" : undefined}
            aria-expanded={sign ? shown : undefined}
            title={held || editsCopy ? lock?.reason : undefined}
            className={cn("aria-disabled:opacity-50", chipless && "relative")}
            onClick={held ? undefined : modeActions.toggleMode}
            onPointerEnter={(event) => {
              if (sign && event.pointerType === "mouse") {
                byKeyboard.current = false;
                later(true);
              }
            }}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") later(false);
            }}
            onKeyDown={(event) => {
              if (sign && event.key === "ArrowDown") {
                event.preventDefault();
                clearTimeout(timer.current);
                byKeyboard.current = true;
                setOpen(true);
              }
            }}
          >
            <span
              aria-hidden="true"
              className={chipless && finishing ? "invisible" : undefined}
            >
              {label}
            </span>
            {chipless ? (
              finishing ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="absolute inset-0 m-auto size-4 animate-spin motion-reduce:animate-none"
                />
              ) : null
            ) : (
              <span aria-hidden="true" className="relative inline-flex">
                {SignIcon ? (
                  <SignIcon
                    data-slot="edit-problems-sign"
                    className={cn(
                      "size-4",
                      // On the accent fill the sign takes the button's ink (amber on the
                      // accent reads at 1.39:1 in dark); its shape still names the severity.
                      "text-current",
                      finishing && "invisible",
                    )}
                  />
                ) : null}
                {finishing ? (
                  <LoaderCircle className="absolute inset-0 m-auto size-4 animate-spin motion-reduce:animate-none" />
                ) : null}
              </span>
            )}
          </Button>
        </PopoverAnchor>
        {problems && sign ? (
          <PopoverContent
            align="end"
            className="w-96 max-w-[calc(100vw-2rem)] p-0"
            onOpenAutoFocus={(event) => {
              if (!byKeyboard.current) event.preventDefault();
            }}
            // Done is the list's anchor, not its trigger: closing by keyboard gives it the focus
            // back; a row's reveal keeps the focus in the editor.
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (byKeyboard.current && !revealed.current)
                button.current?.focus();
              revealed.current = false;
            }}
            onPointerEnter={() => clearTimeout(timer.current)}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") later(false);
            }}
          >
            <ProblemsList
              issues={issues}
              fixOf={problems.fixOf}
              onReveal={(issue) => {
                revealed.current = true;
                clearTimeout(timer.current);
                setOpen(false);
                problems.reveal(issue);
              }}
              footer={
                managedPath !== null ? (
                  <ManagedInvalidNote path={managedPath} />
                ) : null
              }
            />
          </PopoverContent>
        ) : null}
      </Popover>
      {held || editsCopy ? (
        <span id={reasonId} className="sr-only">
          {lock?.reason}
        </span>
      ) : null}
      {sign ? (
        <span id={problemsId} className="sr-only">
          {`${problemsSummary(issues)}. ${PROBLEMS_LABELS.showList}`}
        </span>
      ) : null}
    </>
  );
}

/** Only show controls that apply to the current diagram and lens. */
function Gated({
  state,
  children,
}: {
  state: ToolbarControlState;
  children: ReactNode;
}) {
  return state.enabled ? <>{children}</> : null;
}

/**
 * The YAML `direction` (an architecture's flow axis, a process's, a data model's layer axis, a
 * tree's depth axis) as one text edit. A tree writes it the way its shape control does.
 */
function writeDirection(kind: DiagramKind, value: string) {
  if (kind === "tree")
    editActions.applyEdit(treeShapeEdit({ direction: value as "TB" | "LR" }));
  else diagramActions.setTopLevel("direction", value);
}

interface ViewOptionsProps {
  /** View mode: direction and node style are this viewer's own choice ("For your view"), with
   * the override marker and reset. Edit mode: they are in the Layout menu (DG-164 S2), and this
   * menu holds the view-only entries alone. */
  edit: boolean;
  /** Whether the kind can use each control, and why not (`toolbarControls`). */
  directionState: ToolbarControlState;
  nodeStyleState: ToolbarControlState;
  direction: DiagramDirection | undefined;
  nodeStyle: NodeStyle | undefined;
  disabled: boolean;
  /** The visual lens shows: both groups are disabled, with why (`lensDisabledReason`). */
  lensDisabled: boolean;
  /** This document has an override on record for direction, node style, or both. */
  hasOverride: boolean;
  onDirectionChange: (direction: DiagramDirection) => void;
  onNodeStyleChange: (nodeStyle: NodeStyle) => void;
  /** Back to the diagram's own setting for both fields at once. */
  onReset: () => void;
  /** Issue #17: Collapse all / Expand all (zones or tree branches) are available. */
  folds: boolean;
  /** DG-164 S1: the technical lens's detail level (DG-234), once a segmented group of its own. */
  detail: boolean;
  /** DG-164 S1: the flow animation switch (DG-243), once an icon of its own. */
  flow: boolean;
}

/**
 * DG-284 (RS-24 §"Diagram toolbar", owner decision 2026-11-01, Q6): direction and node style
 * behind one "View options" menu, in view mode and edit mode alike. In view mode it says
 * "For your view" and sets this viewer's own choice (maintainer 2026-09-27); in edit mode it
 * says "Changes this diagram" and rewrites the top-level `direction`/`nodeStyle` keys (DG-12,
 * plan D2). The compact bar's options menu holds the same groups (`DiagramOptionsMenu`).
 *
 * DG-164 S1 (owner decision 2026-12-19): a bare sliders icon, its name in the tooltip, that
 * also holds the detail level (DG-234) and the flow animation switch (DG-243), each once its
 * own control in the bar. While this viewer's own choice is set, a small filled dot on the icon
 * shows it, with the same said in words to a screen reader; the reset is a menu item, so the
 * "Your view" text and the reset icon left the bar.
 *
 * DG-164 S2 (owner decision 2026-12-19): in Edit, direction and node style write the file from
 * the Layout menu (`LayoutMenu`); this menu keeps the same view-only entries as in view mode.
 */
function ViewOptions({
  edit,
  directionState,
  nodeStyleState,
  direction,
  nodeStyle,
  disabled,
  lensDisabled,
  hasOverride,
  onDirectionChange,
  onNodeStyleChange,
  onReset,
  folds,
  detail,
  flow,
}: ViewOptionsProps) {
  const scopeHintId = useId();
  const overrideNoteId = useId();
  const overridden = !edit && hasOverride;
  const [open, setOpen] = useState(false);
  const itemsDisabled = disabled || lensDisabled;
  // Issue #17: a kind with folds but no direction or node style (a radial tree, a marketecture
  // with zones) shows the folds alone, without the scope label and hint that describe the two.
  const viewSettings =
    !edit && (directionState.enabled || nodeStyleState.enabled);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <WithTooltip label={TOP_BAR_LABELS.viewOptions} menuOpen={open}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            data-slot="view-options"
            data-override={overridden ? "true" : undefined}
            aria-describedby={overridden ? overrideNoteId : undefined}
            className="relative"
            disabled={disabled}
          >
            <SlidersHorizontal aria-hidden="true" />
            {overridden ? (
              <span
                aria-hidden="true"
                data-slot="view-override-dot"
                className="absolute top-1 right-1 size-1.5 rounded-full bg-foreground"
              />
            ) : null}
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      {overridden ? (
        <span id={overrideNoteId} className="sr-only">
          {TOP_BAR_LABELS.viewOptionsOverride}
        </span>
      ) : null}
      <DropdownMenuContent
        align="center"
        collisionPadding={8}
        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
      >
        {detail ? (
          <>
            <DetailLevelMenuItems />
            <DropdownMenuSeparator />
          </>
        ) : null}
        {viewSettings ? (
          <>
            <DropdownMenuLabel className="text-caption font-normal text-muted-foreground">
              {TOP_BAR_LABELS.viewOptionsView}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {edit ? null : (
          <>
            <OptionsRadioSection
              label={TOP_BAR_LABELS.direction}
              value={directionState.enabled ? direction : undefined}
              disabled={itemsDisabled || !directionState.enabled}
              onValueChange={(value: string) =>
                onDirectionChange(value as DiagramDirection)
              }
              options={DIRECTION_LABEL_OPTIONS}
              hintId={scopeHintId}
              reason={directionState.reason}
            />
            <OptionsRadioSection
              label={TOP_BAR_LABELS.nodeStyle}
              value={nodeStyleState.enabled ? nodeStyle : undefined}
              disabled={itemsDisabled || !nodeStyleState.enabled}
              onValueChange={(value: string) =>
                onNodeStyleChange(value as NodeStyle)
              }
              options={NODE_STYLE_LABEL_OPTIONS}
              hintId={scopeHintId}
              reason={nodeStyleState.reason}
            />
          </>
        )}
        {!viewSettings ? null : (
          // `max-w-56`: wraps instead of widening the menu.
          <DropdownMenuLabel
            id={scopeHintId}
            className="max-w-56 pt-0 text-caption font-normal"
          >
            {lensDisabled
              ? TOP_BAR_LABELS.lensDisabledReason
              : TOP_BAR_LABELS.viewScopeHint}
          </DropdownMenuLabel>
        )}
        {/* DG-243 / DG-164 S1: the flow animation switch, technical lens only. */}
        {flow ? (
          <>
            {viewSettings || detail ? <DropdownMenuSeparator /> : null}
            <FlowAnimationMenuItem />
          </>
        ) : null}
        {/* Issue #17 (owner): the folds, view-only in both modes, below the view settings. */}
        {folds ? (
          <>
            {viewSettings || detail || flow ? <DropdownMenuSeparator /> : null}
            <FoldMenuItems />
          </>
        ) : null}
        {/* Never disabled by the lens: resetting is always harmless. */}
        {overridden ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onReset}>
              <RotateCcw aria-hidden="true" />
              {TOP_BAR_LABELS.viewOverrideReset}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface LayoutMenuProps {
  kind: DiagramKind;
  /** Whether the kind can use each control, and why not (`toolbarControls`). */
  directionState: ToolbarControlState;
  nodeStyleState: ToolbarControlState;
  layoutState: ToolbarControlState;
  /** The kind has a visual lens: the visual layout preview applies. */
  visual: boolean;
  direction: DiagramDirection | undefined;
  nodeStyle: NodeStyle | undefined;
  /** No diagram to rewrite, or the visual lens is showing or on its way. */
  disabled: boolean;
}

/**
 * DG-164 S2 (RS-12 proposal §4.2, owner decision 2026-12-19): Edit's one Layout menu, a bare
 * icon whose name is in its tooltip. It replaces the bar's Auto | Manual group, its Re-layout
 * icon, its Visual layout icon and the edit-mode View options' direction and node style. Every
 * entry writes the file, so the menu says "Changes this diagram" once, at its top. The compact
 * bar's options menu holds the same entries (`DiagramOptionsMenu`).
 */
function LayoutMenu({
  kind,
  directionState,
  nodeStyleState,
  layoutState,
  visual,
  direction,
  nodeStyle,
  disabled,
}: LayoutMenuProps) {
  const [open, setOpen] = useState(false);
  const settings = directionState.enabled || nodeStyleState.enabled;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <WithTooltip label={TOP_BAR_LABELS.layoutMenu} menuOpen={open}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            data-slot="layout-menu"
            aria-label={TOP_BAR_LABELS.layoutMenu}
          >
            <LayoutDashboard aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent
        align="center"
        collisionPadding={8}
        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
      >
        <DropdownMenuLabel className="text-caption font-normal text-muted-foreground">
          {TOP_BAR_LABELS.viewOptionsEdit}
        </DropdownMenuLabel>
        {layoutState.enabled ? <LayoutMenuItems disabled={disabled} /> : null}
        {settings ? <DropdownMenuSeparator /> : null}
        <OptionsRadioSection
          label={TOP_BAR_LABELS.direction}
          value={directionState.enabled ? direction : undefined}
          disabled={disabled || !directionState.enabled}
          onValueChange={(value: string) => writeDirection(kind, value)}
          options={DIRECTION_LABEL_OPTIONS}
          reason={directionState.reason}
        />
        <OptionsRadioSection
          label={TOP_BAR_LABELS.nodeStyle}
          value={nodeStyleState.enabled ? nodeStyle : undefined}
          disabled={disabled || !nodeStyleState.enabled}
          onValueChange={(value: string) =>
            diagramActions.setTopLevel("nodeStyle", value)
          }
          options={NODE_STYLE_LABEL_OPTIONS}
          reason={nodeStyleState.reason}
        />
        {visual ? (
          <>
            <DropdownMenuSeparator />
            <VisualLayoutMenuItem disabled={disabled} />
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * DG-284 (RS-24 §"Diagram toolbar", owner decision 2026-11-01, Q6): edit mode's one visible
 * Source toggle, showing or hiding the diagram's source beside the canvas without leaving edit
 * mode. A phone keeps its Editor/Canvas switch instead. DG-454: a bare icon beside the
 * Inspector's, its name in the tooltip; pressed, the toggle's own fill shows it is open.
 */
function SourceToggle() {
  const open = useMode((s) => s.sourceOpen);
  return (
    <WithTooltip label={TOP_BAR_LABELS.source}>
      <Toggle
        size="sm"
        pressed={open}
        onPressedChange={modeActions.setSourceOpen}
        data-slot="diagram-source-toggle"
      >
        <Code2 aria-hidden="true" />
      </Toggle>
    </WithTooltip>
  );
}

/**
 * Technical | Visual (maintainer 2026-09-27, "the switch from technical to visual"): a
 * segmented control, the direction/node-style toggles' own pattern, wired to `lens-store.ts`
 * instead of the text (view-only — nothing here reaches `diagram-store`/`workspace-store`).
 * `L` toggles it either way; the tooltip on each item says so (WCAG: the shortcut is not the
 * only route to it — the control is always reachable by click/tap).
 */
function LensToggle({
  disabled = false,
  source = false,
}: {
  disabled?: boolean;
  /**
   * DG-164 S2 (owner decision 2026-12-19): Edit's third choice, Source: the source beside the
   * technical view, as a story's Source is a view of its switch. Technical and Visual hide the
   * source. A phone keeps its Editor/Canvas switch instead.
   */
  source?: boolean;
}) {
  const lens = useLens((s) => s.target);
  const sourceOpen = useMode((s) => s.sourceOpen);
  const value = source && sourceOpen ? "source" : lens;
  const choose = (next: string) => {
    if (!next) return;
    if (source) modeActions.setSourceOpen(next === "source");
    lensActions.setLens(next === "source" ? "technical" : (next as Lens));
  };
  return (
    // Icon-only, with one sliding indicator (the items themselves stay transparent). The
    // `L` key is announced through `aria-keyshortcuts` and each item's tooltip, not a badge.
    <div data-slot="lens-control" className="flex items-center gap-1.5">
      <div className="relative">
        <span
          aria-hidden="true"
          data-slot="lens-indicator"
          data-lens={lens}
          className={cn(
            "pointer-events-none absolute inset-y-1 start-1 rounded-md bg-surface-elevated shadow-sm transition-transform duration-base ease-standard motion-reduce:transition-none",
            source ? "w-[calc((100%-0.5rem)/3)]" : "w-[calc(50%-0.25rem)]",
            disabled && "hidden",
            value === "source"
              ? "translate-x-[200%]"
              : value === "visual"
                ? "translate-x-full"
                : "translate-x-0",
          )}
        />
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          aria-label={TOP_BAR_LABELS.lens}
          value={disabled ? "" : value}
          disabled={disabled}
          onValueChange={choose}
          className={cn(
            "relative grid",
            source ? "grid-cols-3" : "grid-cols-2",
          )}
        >
          <WithTooltip label={TOP_BAR_LABELS.technicalTip}>
            <ToggleGroupItem
              value={"technical" satisfies Lens}
              aria-keyshortcuts="L"
              className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
            >
              <Network aria-hidden="true" />
              <span className="sr-only">{TOP_BAR_LABELS.technical}</span>
            </ToggleGroupItem>
          </WithTooltip>
          <WithTooltip label={TOP_BAR_LABELS.visualTip}>
            <ToggleGroupItem
              value={"visual" satisfies Lens}
              aria-keyshortcuts="L"
              className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
            >
              <LayoutGrid aria-hidden="true" />
              <span className="sr-only">{TOP_BAR_LABELS.visual}</span>
            </ToggleGroupItem>
          </WithTooltip>
          {source ? (
            <WithTooltip label={TOP_BAR_LABELS.sourceTip}>
              <ToggleGroupItem
                value="source"
                data-slot="diagram-source-toggle"
                className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
              >
                <Code2 aria-hidden="true" />
                <span className="sr-only">{TOP_BAR_LABELS.source}</span>
              </ToggleGroupItem>
            </WithTooltip>
          ) : null}
        </ToggleGroup>
      </div>
    </div>
  );
}

/**
 * DG-92 S4a2 — Full | Compact for a sequence diagram: the lens control's own look, group label
 * ("Lens") and key (`L`), wired to `sequence-lens-store.ts`. View-only; nothing here reaches the
 * document. While a story step is selected the picture is Full whichever is pressed
 * (`effectiveSequenceLens`), which the group says through `aria-describedby`.
 */
function SequenceLensToggle() {
  const lens = useEffectiveSequenceLens();
  const walking = useStory((s) => s.index !== null);
  const noteId = useId();
  return (
    <div
      data-slot="lens-control"
      data-kind-lens="sequence"
      title={walking ? "Full during walkthrough" : undefined}
      className="flex items-center gap-1.5"
    >
      <div className="relative">
        <span
          aria-hidden="true"
          data-slot="lens-indicator"
          data-lens={lens}
          className={cn(
            "pointer-events-none absolute inset-y-1 start-1 w-[calc(50%-0.25rem)] rounded-md bg-surface-elevated shadow-sm transition-transform duration-base ease-standard motion-reduce:transition-none",
            lens === "compact" ? "translate-x-full" : "translate-x-0",
          )}
        />
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          aria-label={TOP_BAR_LABELS.lens}
          aria-describedby={noteId}
          value={lens}
          onValueChange={(value) =>
            !walking && value && sequenceLensActions.set(value as SequenceLens)
          }
          disabled={walking}
          className="relative grid grid-cols-2"
        >
          <WithTooltip label={TOP_BAR_LABELS.fullTip}>
            <ToggleGroupItem
              value={"full" satisfies SequenceLens}
              aria-keyshortcuts="L"
              className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
            >
              <Rows3 aria-hidden="true" />
              <span className="sr-only">{TOP_BAR_LABELS.full}</span>
            </ToggleGroupItem>
          </WithTooltip>
          <WithTooltip label={TOP_BAR_LABELS.compactTip}>
            <ToggleGroupItem
              value={"compact" satisfies SequenceLens}
              aria-keyshortcuts="L"
              className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
            >
              <ListCollapse aria-hidden="true" />
              <span className="sr-only">{TOP_BAR_LABELS.compact}</span>
            </ToggleGroupItem>
          </WithTooltip>
        </ToggleGroup>
      </div>
      <span id={noteId} data-slot="sequence-story-mode" className="sr-only">
        {walking ? "Full during walkthrough" : TOP_BAR_LABELS.compactStoryNote}
      </span>
    </div>
  );
}

/** The compact bar's Full | Compact entry for a sequence diagram (see `LensMenuItems`). */
function SequenceLensMenuItems() {
  const lens = useEffectiveSequenceLens();
  const walking = useStory((s) => s.index !== null);
  return (
    <>
      <DropdownMenuLabel>{TOP_BAR_LABELS.lens}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={TOP_BAR_LABELS.lens}
        value={lens}
        onValueChange={(value) =>
          !walking && sequenceLensActions.set(value as SequenceLens)
        }
      >
        <DropdownMenuRadioItem
          disabled={walking}
          value={"full" satisfies SequenceLens}
        >
          {TOP_BAR_LABELS.full}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          disabled={walking}
          value={"compact" satisfies SequenceLens}
        >
          {TOP_BAR_LABELS.compact}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {walking ? (
        <DropdownMenuLabel className="text-caption font-normal">
          Full during walkthrough
        </DropdownMenuLabel>
      ) : null}
    </>
  );
}

/**
 * DG-93 D2b1 — Slide | Canvas for a marketecture: the lens control's own look, group label
 * ("Lens") and key (`L`), wired to `marketecture-lens-store.ts`. View-only; nothing here reaches
 * the document, which the group says through `aria-describedby`.
 */
function MarketectureLensToggle() {
  const lens = useMarketectureLens();
  const noteId = useId();
  return (
    <div
      data-slot="lens-control"
      data-kind-lens="marketecture"
      className="flex items-center gap-1.5"
    >
      <div className="relative">
        <span
          aria-hidden="true"
          data-slot="lens-indicator"
          data-lens={lens}
          className={cn(
            "pointer-events-none absolute inset-y-1 start-1 w-[calc(50%-0.25rem)] rounded-md bg-surface-elevated shadow-sm transition-transform duration-base ease-standard motion-reduce:transition-none",
            lens === "canvas" ? "translate-x-full" : "translate-x-0",
          )}
        />
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          aria-label={TOP_BAR_LABELS.lens}
          aria-describedby={noteId}
          value={lens}
          onValueChange={(value) =>
            value && marketectureLensActions.set(value as MarketectureLens)
          }
          className="relative grid grid-cols-2"
        >
          <WithTooltip label={TOP_BAR_LABELS.slideTip}>
            <ToggleGroupItem
              value={"slide" satisfies MarketectureLens}
              aria-keyshortcuts="L"
              className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
            >
              <MonitorPlay aria-hidden="true" />
              <span className="sr-only">{TOP_BAR_LABELS.slide}</span>
            </ToggleGroupItem>
          </WithTooltip>
          <WithTooltip label={TOP_BAR_LABELS.canvasTip}>
            <ToggleGroupItem
              value={"canvas" satisfies MarketectureLens}
              aria-keyshortcuts="L"
              className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
            >
              <Maximize2 aria-hidden="true" />
              <span className="sr-only">{TOP_BAR_LABELS.canvas}</span>
            </ToggleGroupItem>
          </WithTooltip>
        </ToggleGroup>
      </div>
      <span id={noteId} className="sr-only">
        {TOP_BAR_LABELS.lensViewOnly}
      </span>
    </div>
  );
}

/** The compact bar's Slide | Canvas entry for a marketecture (see `LensMenuItems`). */
function MarketectureLensMenuItems() {
  const lens = useMarketectureLens();
  return (
    <>
      <DropdownMenuLabel>{TOP_BAR_LABELS.lens}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={TOP_BAR_LABELS.lens}
        value={lens}
        onValueChange={(value) =>
          marketectureLensActions.set(value as MarketectureLens)
        }
      >
        <DropdownMenuRadioItem value={"slide" satisfies MarketectureLens}>
          {TOP_BAR_LABELS.slide}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value={"canvas" satisfies MarketectureLens}>
          {TOP_BAR_LABELS.canvas}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

/**
 * The compact bar's lens entry (DG-68-style menu section, always shown — the lens works in
 * both view and edit mode, unlike the direction/node-style section right below it). No
 * trailing separator of its own: the next section, `edit`'s Direction label or (in view mode)
 * `ExportMenuItems`, always owns the leading separator that follows, the same way
 * `LayoutMenuItems`/`ExportMenuItems` do; owning one here too would double up in view mode,
 * where nothing sits between this section and Export's own.
 */
function LensMenuItems() {
  const lens = useLens((s) => s.target);
  return (
    <>
      <DropdownMenuLabel>{TOP_BAR_LABELS.lens}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={TOP_BAR_LABELS.lens}
        value={lens}
        onValueChange={(value) => lensActions.setLens(value as Lens)}
      >
        <DropdownMenuRadioItem value={"technical" satisfies Lens}>
          {TOP_BAR_LABELS.technical}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value={"visual" satisfies Lens}>
          {TOP_BAR_LABELS.visual}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

/**
 * DG-14's inspector switch: a pressed toggle, icon-only with the name as its tooltip. The glyph
 * flips as a second, non-colour cue (wave-3 review F3).
 * P4: library gap — `IconButton` has no pressed look (docs/findings/DG-14-inspector-write-back.md).
 */
function InspectorToggle({ open }: { open: boolean }) {
  return (
    <WithTooltip label={TOP_BAR_LABELS.inspector}>
      {/* DG-454: no border at rest, as every icon in the asset bar. */}
      <Toggle
        size="sm"
        pressed={open}
        onPressedChange={editActions.setInspectorOpen}
      >
        {open ? (
          <PanelRightClose aria-hidden="true" />
        ) : (
          <PanelRightOpen aria-hidden="true" />
        )}
      </Toggle>
    </WithTooltip>
  );
}

/** DG-552: the design draft on screen, drawn on real work. */
function openDraftPreview(): void {
  const shown = managedDocumentStore.get().shown;
  if (shown) openAction({ kind: "design-preview", document: shown.document });
}

function DraftPreviewButton() {
  return (
    <WithTooltip label={TOP_BAR_LABELS.preview}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-haspopup="dialog"
        data-slot="design-draft-preview-open"
        onClick={openDraftPreview}
      >
        <Eye aria-hidden="true" />
      </Button>
    </WithTooltip>
  );
}

function DraftPreviewMenuItem() {
  return (
    <DropdownMenuItem
      data-slot="design-draft-preview-open"
      onSelect={openDraftPreview}
    >
      <Eye aria-hidden="true" />
      {TOP_BAR_LABELS.preview}
    </DropdownMenuItem>
  );
}

/** The compact document menu's trigger: where the export warning and the File items return focus. */
function documentOptionsTrigger(node: HTMLButtonElement | null): void {
  documentExportTrigger(node);
  registerFileMenuTrigger(node);
}

/**
 * The compact bar's menu on a Markdown document: its File entries and (DG-141 step 7) the
 * document's own exports. Nothing else in the diagram menu (lens, layout, view options, the
 * diagram's export, Present) applies to a document.
 */
function DocumentOptionsMenu({
  path,
  edit,
  visualAvailable,
  viewChoices,
  profileEditor,
  phone,
  comments,
  draftPreview = false,
  chart = false,
  chartEditor = false,
  chartReader = false,
  whiteboard = false,
  table,
}: {
  path: string;
  edit: boolean;
  visualAvailable: boolean;
  /** False on a profile page (DG-260): it has no layout, editor or result-view choices. */
  viewChoices: boolean;
  /** DG-311: a Product in Edit, whose Form/Source choice the centre holds when there is room. */
  profileEditor: boolean;
  phone: boolean;
  /** DG-218: an Image asset, whose comments show or hide here. */
  comments: boolean;
  /** DG-552: a design draft, whose preview the bar's icon opens when there is room. */
  draftPreview?: boolean;
  /** DG-560: a chart: its own exports while it is read, none in Edit. */
  chart?: boolean;
  /** DG-555: a chart in Edit: its views, Undo and Redo lead the menu. */
  chartEditor?: boolean;
  /** DG-554: a chart being read: its drawing or its numbers, at the same place. */
  chartReader?: boolean;
  /** DG-542: a whiteboard: its export dialog while it is read, none in Edit. */
  whiteboard?: boolean;
  /** DG-591: a table or workbook: its download window. */
  table?: TableDownloadTarget | undefined;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          // The export warning returns focus here (`closeDocumentExportWarning`); so do the File
          // items' dialogs: on a compact bar this menu is the More menu (DG-284).
          ref={documentOptionsTrigger}
          variant="ghost"
          size="icon-sm"
          aria-label={TOP_BAR_LABELS.documentOptions}
          data-slot="document-file-menu"
        >
          <EllipsisVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
      >
        {chartEditor ? <ChartEditorMenuItems /> : null}
        {chartReader ? <ChartReaderMenuItems /> : null}
        {/* DG-158: the view choices the centre controls hold when there is room. */}
        {viewChoices ? (
          <>
            <DocumentViewMenuItems
              edit={edit}
              visualAvailable={visualAvailable}
              phone={phone}
            />
            <DropdownMenuSeparator />
          </>
        ) : null}
        {comments ? <CommentsMenuItem /> : null}
        {draftPreview ? (
          <>
            <DraftPreviewMenuItem />
            <DropdownMenuSeparator />
          </>
        ) : null}
        {profileEditor ? (
          <>
            <ProfileEditorMenuItems />
            <DropdownMenuSeparator />
          </>
        ) : null}
        <ManagedFileItems path={path} />
        {table ? (
          <ExportMenuItems table={table} />
        ) : whiteboard ? (
          edit ? null : (
            <ExportMenuItems whiteboard={path} />
          )
        ) : chart ? (
          chartReader ? (
            <ExportMenuItems chart={path} />
          ) : null
        ) : (
          <ExportMenuItems document={path} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface DiagramOptionsMenuProps {
  /** A phone switches Editor/Canvas instead of showing Source beside the canvas (DG-284). */
  phone: boolean;
  /** DG-225: a story in Edit; its Source, Split and Slides choice leads the menu. */
  storyViews?: boolean;
  /** Owner 2026-11-12: false on a story, which has no lens, direction, node style or layout. */
  canvasView?: boolean;
  /** Owner 2026-11-12: a story's page; Present opens the story's presenter. */
  presentStoryId?: string | null;
  /**
   * DG-412 (owner ruling 2026-11-22): the story's reader shows a scene. Its More has the
   * follow-up line and no Export (a PDF is the story page's, never the reader's).
   */
  reader?: ReaderBarModel | null;
  direction: DiagramDirection | undefined;
  nodeStyle: NodeStyle | undefined;
  disabled: boolean;
  /** A managed document's path: its own File entries (2026-10-06). */
  managedPath: string | null;
  /** DG-91 D3: the diagram's kind; picks which sections show. */
  kind: DiagramKind;
  /** Edit mode: the editing entries (inspector, layout) show too, and both radio groups write
   * the file. View mode: both groups set this viewer's own choice instead (below). */
  edit: boolean;
  /** The visual lens shows: both view-mode radio groups are disabled, with why. */
  lensDisabled: boolean;
  /** This document has an override on record for direction, node style, or both. */
  hasOverride: boolean;
  viewDirection: DiagramDirection | undefined;
  viewNodeStyle: NodeStyle | undefined;
  onViewDirectionChange: (direction: DiagramDirection) => void;
  onViewNodeStyleChange: (nodeStyle: NodeStyle) => void;
  onReset: () => void;
}

interface OptionsRadioOption<T extends string> {
  value: T;
  label: string;
}

interface OptionsRadioSectionProps<T extends string> {
  label: string;
  value: T | undefined;
  disabled: boolean;
  onValueChange: (value: T) => void;
  options: readonly [OptionsRadioOption<T>, OptionsRadioOption<T>];
  /** view mode overrides (maintainer 2026-09-27): the id of the ONE shared scope note both
   * view-mode sections describe themselves with (`DiagramOptionsMenu` renders the text itself,
   * once, after both groups). Unset in edit mode — there is nothing to qualify, the group just
   * rewrites the file. */
  hintId?: string;
  /** A reason means this section does not apply and is omitted. */
  reason?: string;
}

/** One compact-menu radio section (direction, node style), edit or view-mode flavour. */
function OptionsRadioSection<T extends string>({
  label,
  value,
  disabled,
  onValueChange,
  options,
  hintId,
  reason,
}: OptionsRadioSectionProps<T>) {
  if (reason) return null;
  return (
    <>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={label}
        aria-describedby={hintId}
        value={value ?? ""}
        onValueChange={(next) => next && onValueChange(next as T)}
      >
        {options.map((option) => (
          <DropdownMenuRadioItem
            key={option.value}
            value={option.value}
            disabled={disabled}
            className="data-disabled:pointer-events-none data-disabled:opacity-50"
          >
            {option.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {reason ? (
        <DropdownMenuLabel className="max-w-56 pt-0 text-caption font-normal">
          {reason}
        </DropdownMenuLabel>
      ) : null}
    </>
  );
}

const DIRECTION_LABEL_OPTIONS = [
  { value: "LR", label: TOP_BAR_LABELS.leftToRight },
  { value: "TB", label: TOP_BAR_LABELS.topToBottom },
] as const satisfies readonly [
  OptionsRadioOption<string>,
  OptionsRadioOption<string>,
];

const NODE_STYLE_LABEL_OPTIONS = [
  { value: "icon", label: TOP_BAR_LABELS.icons },
  { value: "card", label: TOP_BAR_LABELS.cards },
] as const satisfies readonly [
  OptionsRadioOption<string>,
  OptionsRadioOption<string>,
];

/**
 * The compact top bar's controls, behind one icon button (wave-2 review m7): the same
 * actions as the wide bar (each wave-3 item adds its own entries in its slot).
 * P4: library gap — ui has no responsive toolbar that folds its overflow into a menu.
 */
export function DiagramOptionsMenu({
  managedPath,
  kind,
  direction,
  nodeStyle,
  disabled,
  edit,
  lensDisabled,
  hasOverride,
  viewDirection,
  viewNodeStyle,
  onViewDirectionChange,
  onViewNodeStyleChange,
  onReset,
  phone,
  storyViews = false,
  canvasView = true,
  presentStoryId = null,
  reader = null,
}: DiagramOptionsMenuProps) {
  const inspectorOpen = useDiagram((s) => s.inspectorOpen); // DG-14
  const sourceOpen = useMode((s) => s.sourceOpen); // DG-284 (owner decision 2026-11-01, Q6)
  // One shared id for both view-mode sections' scope note, rendered once below.
  const viewScopeHintId = useId();
  const viewDisabled = disabled || lensDisabled;
  const lensList = kindLenses(kind);
  const layoutControl = kindOffersManualLayout(kind); // DG-92 S4a2
  const radialTree = useDiagram(
    (s) => s.compiled.ast?.tree?.variant === "radial",
  );
  // The compact menu uses the same capability rules as the wide toolbar; omit irrelevant
  // sections rather than displaying controls that cannot affect the picture.
  const controls = toolbarControls(kind, {
    manualLayout: layoutControl,
    radialTree,
  });
  const layoutDisabled = useDiagram((s) => s.compiled.ast === undefined);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          // DG-284: on a compact bar this menu holds the File items, so it is the More menu.
          ref={registerFileMenuTrigger}
          variant="ghost"
          size="icon-sm"
          aria-label={TOP_BAR_LABELS.options}
          data-slot="document-file-menu"
        >
          <EllipsisVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      {/* Taller than a short window: it scrolls within the room Radix measures. P4: library
          gap — ui's DropdownMenuContent clips (`overflow-hidden`, no max height);
          docs/findings/DG-14-inspector-write-back.md. `collisionPadding` keeps it 8 px off the
          window's edges (wave-3 review m3). */}
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
      >
        {storyViews ? (
          <>
            <StoryViewMenuItems phone={phone} />
            <DropdownMenuSeparator />
          </>
        ) : null}
        {managedPath !== null ? (
          <ManagedDocumentMenuItems path={managedPath} />
        ) : (
          <DocumentMenuItems />
        )}

        {/* Lens switch (maintainer 2026-09-27): works in both view and edit mode, so it
            shows above the mode-gated sections below, mirroring the wide bar's order. */}
        {canvasView ? (
          <>
            {kindHasLensSwitch(kind) ? <LensMenuItems /> : null}
            {kindHasLensSwitch(kind) ? <DetailLevelMenuItems /> : null}
            {kind === "architecture" && !lensDisabled ? (
              <FlowAnimationMenuItem />
            ) : null}
            {kindHasSequenceLens(kind) ? <SequenceLensMenuItems /> : null}
            {kindHasMarketectureLens(kind) ? (
              <MarketectureLensMenuItems />
            ) : null}
            {kindHasErdDetail(kind) ? <ErdDetailMenuItems /> : null}
            {edit && kindHasTreeShape(kind) ? (
              <TreeShapeMenuItems disabled={layoutDisabled} />
            ) : null}

            {/* view mode overrides (maintainer 2026-09-27): both groups show in both modes now —
            edit mode rewrites the file's own default, view mode sets this viewer's own choice,
            and the shared hint under both radios says so, once — never only in a tooltip,
            since the compact menu has no hover tooltip on a touch device. */}
            {edit ? (
              <OptionsRadioSection
                label={TOP_BAR_LABELS.direction}
                value={controls.direction.enabled ? direction : undefined}
                disabled={disabled || !controls.direction.enabled}
                onValueChange={(value: string) => writeDirection(kind, value)}
                options={DIRECTION_LABEL_OPTIONS}
                reason={
                  controls.direction.reason ??
                  (lensDisabled ? TOP_BAR_LABELS.lensDisabledReason : undefined)
                }
              />
            ) : (
              <OptionsRadioSection
                label={TOP_BAR_LABELS.directionViewLabel}
                value={controls.direction.enabled ? viewDirection : undefined}
                disabled={viewDisabled || !controls.direction.enabled}
                onValueChange={onViewDirectionChange}
                options={DIRECTION_LABEL_OPTIONS}
                hintId={viewScopeHintId}
                reason={
                  controls.direction.reason ??
                  (lensDisabled ? TOP_BAR_LABELS.lensDisabledReason : undefined)
                }
              />
            )}
            {controls.direction.enabled && !lensDisabled ? (
              <DropdownMenuSeparator />
            ) : null}

            {edit ? (
              <>
                <OptionsRadioSection
                  label={TOP_BAR_LABELS.nodeStyle}
                  value={controls.nodeStyle.enabled ? nodeStyle : undefined}
                  disabled={disabled || !controls.nodeStyle.enabled}
                  onValueChange={(value: string) =>
                    diagramActions.setTopLevel("nodeStyle", value)
                  }
                  options={NODE_STYLE_LABEL_OPTIONS}
                  reason={
                    controls.nodeStyle.reason ??
                    (lensDisabled
                      ? TOP_BAR_LABELS.lensDisabledReason
                      : undefined)
                  }
                />
                {controls.nodeStyle.enabled && !lensDisabled ? (
                  <DropdownMenuSeparator />
                ) : null}
                {/* DG-284 (owner decision 2026-11-01, Q6): the bar's Source toggle. */}
                {phone ? null : (
                  <DropdownMenuCheckboxItem
                    checked={sourceOpen}
                    onCheckedChange={modeActions.setSourceOpen}
                  >
                    {TOP_BAR_LABELS.source}
                  </DropdownMenuCheckboxItem>
                )}
                {/* DG-14 */}
                <DropdownMenuCheckboxItem
                  checked={inspectorOpen}
                  onCheckedChange={editActions.setInspectorOpen}
                >
                  {TOP_BAR_LABELS.inspector}
                </DropdownMenuCheckboxItem>

                {controls.layout.enabled && !lensDisabled ? (
                  <LayoutMenuItems disabled={disabled} />
                ) : null}
                {lensList.includes("visual") ? (
                  <VisualLayoutMenuItem disabled={disabled || lensDisabled} />
                ) : null}
              </>
            ) : (
              <>
                <OptionsRadioSection
                  label={TOP_BAR_LABELS.nodeStyleViewLabel}
                  value={controls.nodeStyle.enabled ? viewNodeStyle : undefined}
                  disabled={viewDisabled || !controls.nodeStyle.enabled}
                  onValueChange={onViewNodeStyleChange}
                  options={NODE_STYLE_LABEL_OPTIONS}
                  hintId={viewScopeHintId}
                  reason={
                    controls.nodeStyle.reason ??
                    (lensDisabled
                      ? TOP_BAR_LABELS.lensDisabledReason
                      : undefined)
                  }
                />
                {/* `max-w-56`: wraps instead of forcing the menu past the viewport at 390 px.
                Rendered once, after both view-mode groups, not per group. */}
                {!lensDisabled &&
                (controls.direction.enabled || controls.nodeStyle.enabled) ? (
                  <DropdownMenuLabel
                    id={viewScopeHintId}
                    className="max-w-56 pt-0 text-caption font-normal"
                  >
                    {lensDisabled
                      ? TOP_BAR_LABELS.lensDisabledReason
                      : TOP_BAR_LABELS.viewScopeHint}
                  </DropdownMenuLabel>
                ) : null}
                {hasOverride ? (
                  <DropdownMenuItem onSelect={onReset}>
                    <RotateCcw aria-hidden="true" />
                    {TOP_BAR_LABELS.viewOverrideReset}
                  </DropdownMenuItem>
                ) : null}
              </>
            )}

            {/* DG-93 D4b: Promote, in Edit and View alike (it writes a new file only); DG-111
            step 4: for a hosted document too. DG-284 (Q6): the wide bar's More menu holds the
            same item. */}
            {lensList.includes("visual") ? <PromoteLensMenuItem /> : null}
          </>
        ) : null}
        {/* ExportMenuItems/InteractionMenuItems each open with their own separator — no
            separator here in view mode (doubled up, right above Export, otherwise). DG-412: the
            reader has no Export; its follow-up line stands there instead. */}
        {reader ? (
          <ReaderFollowUpItem model={reader} />
        ) : (
          <ExportMenuItems
            {...(presentStoryId ? { story: presentStoryId } : {})}
          />
        )}

        <InteractionMenuItems storyId={presentStoryId} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The story's text, while the text store holds that story. */
function useStoryText(path: string): string {
  return useSyncExternalStore(
    markdownTextStore.subscribe,
    () => {
      const state = markdownTextStore.get();
      return state.path === path ? state.text : "";
    },
    () => "",
  );
}

export const STORY_HISTORY_LABELS = { undo: "Undo", redo: "Redo" } as const;

/**
 * DG-411 (target-06): a story's Undo and Redo, left of Done while it is edited. They step the
 * story's one history (DG-365), the same one Cmd+Z and Shift+Cmd+Z step, whatever view changed
 * the text. The keys stay bound by the story's own host; these buttons bind none.
 * `aria-disabled`, not `disabled`: the last undo would drop the focus to <body>.
 */
function StoryHistoryButtons({ path }: { path: string }) {
  const text = useStoryText(path);
  const history = useStoryHistory(
    path,
    text,
    markdownTextActions.setText,
    false,
  );
  const control = (
    which: "undo" | "redo",
    icon: ReactNode,
    can: boolean,
    keys: string,
    shortcut: string,
  ) => (
    <WithTooltip
      label={STORY_HISTORY_LABELS[which]}
      shortcut={shortcutLabel(shortcut)}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot={`story-${which}`}
        aria-disabled={!can}
        aria-keyshortcuts={keys}
        className="aria-disabled:opacity-50"
        onClick={() => {
          if (can) history[which]();
        }}
      >
        {icon}
      </Button>
    </WithTooltip>
  );
  return (
    <>
      {control(
        "undo",
        <Undo2 aria-hidden="true" />,
        history.canUndo,
        "Control+Z Meta+Z",
        "Mod-Z",
      )}
      {control(
        "redo",
        <Redo2 aria-hidden="true" />,
        history.canRedo,
        "Control+Shift+Z Meta+Shift+Z Control+Y",
        "Shift-Mod-Z",
      )}
    </>
  );
}
