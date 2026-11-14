import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronUp, Minus, Plus } from "lucide-react";
import { DocumentationMarkdown } from "../documentation/documentation-markdown";
import {
  Badge,
  Button,
  Heading,
  IconButton,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { Panel, useReactFlow } from "../compat/flow";
import { useStoreApi, useViewport } from "@xyflow/react";
import { storyStore, useStory } from "../story/story-store";
import { chromeFitViewport } from "./fit-padding";
import { motionMs } from "../motion";
import { isZoneNode, ZONE_HEADER_HEIGHT } from "../nodes/zone-data";
import { useDiagram } from "../state/diagram-store"; // DG-22
import { folderOf, useWorkspace } from "../workspace/workspace-store"; // DG-22
import type { DiagramKind } from "../spec/dialect/types"; // DG-91 D3
import { KIND_BADGE_LABELS, kindNotice } from "./kind-chrome";
import { useFigureReturn } from "../interaction/figure-return"; // DG-285 A18

export interface TitleBlockProps {
  /** The diagram's `title:`. Without one only `children` render. */
  title?: string;
  /** Leave room for the presentation controls in the canvas top-right corner. */
  presenting?: boolean;
  /** Prose under the title, capped to a readable measure. */
  description?: string;
  documentation?: string;
  /**
   * The `text-meta` source line — DG-20: "Atlas · N nodes · M flows" on the canvas (the
   * folder and date join it when the workspace service lands), or an example/environment
   * note on a gallery route.
   */
  meta?: string;
  /**
   * Semantic heading level for the title (m10). Default `2`: the app shell's top bar
   * already owns the page `<h1>` (plan §6). A standalone route with no shell (e.g.
   * `#legend`) passes `1` so the page still has exactly one `<h1>`. The visual rung stays
   * pinned to `size="subtitle"` either way, so this never changes how the title looks.
   */
  headingLevel?: 1 | 2;
  /**
   * DG-91 D3: the diagram's kind (`diagramKind(spec)`). Architecture (the default) adds nothing;
   * another kind adds a badge naming it, and, while the kind is not drawn yet, a notice.
   */
  kind?: DiagramKind;
  /**
   * Stacked under the title block, in the same panel — the canvas's status line (wave-2 review
   * m4). Its box is part of the panel, so the chrome-aware fit keeps nodes out from under it.
   */
  children?: ReactNode;
  /**
   * DG-138: draw from the props alone, independent of the page's stores. A document figure is
   * a picture of one part, cached as an image: it shows no Sheet cell from the story store, no
   * folder or date from the workspace, and takes its panel identity from the title. The hooks
   * still run (their values are ignored). Off by default; the diagram page keeps every cell.
   */
  picture?: boolean;
}

/**
 * DG-08 — the diagram's title, as a `Panel` over the canvas (D9: it must be in the exported
 * picture). `Heading level={2}` by default: the app shell's top bar already owns the page
 * `<h1>` (plan §6); `headingLevel={1}` opts a standalone route in instead (m10).
 *
 * DG-20 (defect 1) — an editorial title block, not a floating label card: a heading rung,
 * the description at a prose measure, a `text-meta` source line, and a hairline rule beneath.
 * It sits on a translucent patch of the canvas itself (`bg-canvas/80` + `backdrop-blur-sm`, so
 * lines passing behind it recede) with no shadow or border of its own — it is part of the
 * drawing, not a surface floating over it.
 *
 * Compact typography keeps the title readable without dominating the working canvas.
 */
export function TitleBlock({
  title,
  presenting = false,
  description,
  documentation,
  meta: sourceMeta,
  headingLevel = 2,
  kind = "architecture",
  children,
  picture = false,
}: TitleBlockProps) {
  const badge = kind === "architecture" ? null : KIND_BADGE_LABELS[kind];
  const notice = kindNotice(kind);
  // DG-89: the workspace's folder and date move into the title block's cells; the source line
  // keeps DG-20's brand and counts. Off a workspace file the line is as before.
  const pageWorkspace = useWorkspaceMeta();
  const workspace = picture ? null : pageWorkspace;
  const pageLine = useSourceLine(workspace ? undefined : sourceMeta);
  const meta = (picture ? undefined : pageLine) ?? sourceMeta;
  const { zoom } = useViewport();
  const flow = useReactFlow();
  const flowStore = useStoreApi();
  // Primitive selectors: an object per snapshot would re-render without end.
  const storyIndex = useStory((s) => s.index);
  const storyCount = useStory((s) => s.story.steps.length);
  const storyStep =
    picture || storyIndex === null
      ? null
      : { at: storyIndex + 1, of: storyCount };
  const [panelState, setPanelState] = useState<{
    identity: string;
    mode: "title" | "summary" | "documentation";
  } | null>(null);
  const summaryWidth = useRef<{ identity: string; width: number } | null>(null);
  const [expandedWidth, setExpandedWidth] = useState<number>();
  const [availableHeight, setAvailableHeight] = useState<number>();
  const [collapsedHeight, setCollapsedHeight] = useState<number>();
  const [headerHeight, setHeaderHeight] = useState<number>();
  const panelRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const documentationId = useId();
  const summaryId = useId();
  const detailsId = useId();
  const shownPath = useDiagram((state) => state.path);
  const identity = `${picture ? "" : (shownPath ?? "")}:${title ?? ""}`;
  const hasDocumentation = Boolean(documentation?.trim());
  // Diagram reading is always discoverable; only overview card info depends on content.
  const mode = panelState?.identity === identity ? panelState.mode : "summary";
  // DG-285 (RS-24 "Canvas composition"): the card is the title and its one-sentence purpose;
  // the source line's counts and the sheet cells wait behind Details. A picture (a document
  // figure, cached as an image) has no control to open them, so it always shows them.
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  const detailsOpen = picture || detailsFor === identity;
  const minimized = Boolean(title) && mode === "title";
  // DG-285 (A18): "Back to <document> · Figure <n>" holds the top-right corner as the
  // presentation controls do: on a narrow canvas the card starts below it, on a wide one it
  // leaves the corner free. Read from the shown document, not the address: a figure's picture
  // is drawn without one.
  const returning = Boolean(
    useFigureReturn(picture || presenting ? null : shownPath),
  );
  const expanded = Boolean(title) && mode === "documentation";
  useLayoutEffect(() => {
    if (!title) return;
    const panel = panelRef.current;
    const chrome = panel?.closest<HTMLElement>(".react-flow");
    if (!panel || !chrome) return;
    let legend: HTMLElement | null = null;
    let storyBar: HTMLElement | null = null;
    const measure = () => {
      // One panel holds the legend's header and its open rows, so its top is the stop.
      const nextLegend = chrome.querySelector<HTMLElement>(
        '[data-slot="diagram-legend"]',
      );
      if (nextLegend !== legend) {
        if (legend) resize.unobserve(legend);
        legend = nextLegend;
        if (legend) resize.observe(legend);
      }
      const nextStoryBar =
        chrome.querySelector<HTMLElement>(
          '[data-slot="story-reading-panel"]',
        ) ?? chrome.querySelector<HTMLElement>('[data-slot="story-bar"]');
      if (nextStoryBar !== storyBar) {
        if (storyBar) resize.unobserve(storyBar);
        storyBar = nextStoryBar;
        if (storyBar) resize.observe(storyBar);
      }
      const parent = chrome.getBoundingClientRect();
      const panelBox = panel.getBoundingClientRect();
      // Long titles can create a wide reader even on a desktop-sized pane. Reserve a
      // lower canvas whenever there is not room for a 320px story column beside it.
      const compactReader = parent.right - panelBox.right < 352;
      const top = panelBox.top;
      if (mode === "summary")
        summaryWidth.current = { identity, width: panelBox.width };
      const legendBox = legend?.getBoundingClientRect();
      let stop = legendBox?.height ? legendBox.top : parent.bottom - 15;
      const storyBox = storyBar?.getBoundingClientRect();
      if (
        compactReader &&
        storyBox?.height &&
        storyBox.right > panelBox.left &&
        storyBox.left < panelBox.right
      )
        stop = Math.min(stop, storyBox.top);
      const status = panel.querySelector<HTMLElement>(
        '[data-slot="diagram-title-status"]',
      );
      const titleHeight =
        headerRef.current?.getBoundingClientRect().height ?? 0;
      setHeaderHeight(titleHeight);
      const minimum =
        titleHeight + (status ? status.getBoundingClientRect().height + 8 : 0);
      setCollapsedHeight(minimum);
      // On narrow canvases reserve a lower reading area for the diagram. The prose
      // scrolls inside the panel, while its title and controls remain visible.
      const available = stop - top - 12;
      const narrowLimit = compactReader ? parent.height * 0.45 : available;
      setAvailableHeight(Math.max(minimum, Math.min(available, narrowLimit)));
    };
    const resize = new ResizeObserver(measure);
    resize.observe(chrome);
    if (headerRef.current) resize.observe(headerRef.current);
    const mutation = new MutationObserver(measure);
    // Story playback can lift the legend a row without resizing it.
    mutation.observe(chrome, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-story-legend-lift"],
    });
    measure();
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, [title, presenting, identity, mode]);
  useEffect(() => {
    if (!expanded) return;
    const panel = panelRef.current;
    const chrome = panel?.closest<HTMLElement>(".react-flow");
    if (!panel || !chrome) return;
    const lens = chrome.dataset.lensChrome;
    const pane = lens
      ? chrome
          .closest("[data-lens-root]")
          ?.querySelector<HTMLElement>(`[data-lens-pane="${lens}"] .react-flow`)
      : chrome;
    if (!pane) return;
    // One fit after the reading panel opens, only when it hides drawn content. Resizing or
    // scrolling prose never owns the camera. An active story has its own overlay observer.
    const timer = window.setTimeout(
      () => {
        if (storyStore.get().index !== null || chrome.closest("[inert]"))
          return;
        const reading = panel.getBoundingClientRect();
        const nodes = flow.getNodes();
        const byId = new Map(nodes.map((node) => [node.id, node]));
        const obscures = [
          ...pane.querySelectorAll<HTMLElement>(".react-flow__node"),
        ].some((element) => {
          const node = byId.get(element.dataset.id ?? "");
          if (!node || node.hidden) return false;
          const r = element.getBoundingClientRect();
          const bottom =
            isZoneNode(node) && !node.data.collapsed
              ? r.top + ZONE_HEADER_HEIGHT * flow.getViewport().zoom
              : r.bottom;
          return (
            r.width > 0 &&
            r.height > 0 &&
            r.left < reading.right &&
            r.right > reading.left &&
            r.top < reading.bottom &&
            bottom > reading.top
          );
        });
        if (!obscures) return;
        const { minZoom, maxZoom } = flowStore.getState();
        const viewport = chromeFitViewport(
          pane,
          nodes,
          { minZoom, maxZoom: Math.min(maxZoom, 1.25) },
          flow.getEdges(),
        );
        if (viewport)
          void flow.setViewport(viewport, { duration: motionMs("base") });
      },
      motionMs("base") + 32,
    );
    const cancel = () => window.clearTimeout(timer);
    pane.addEventListener("pointerdown", cancel, { once: true });
    pane.addEventListener("wheel", cancel, { once: true });
    return () => {
      cancel();
      pane.removeEventListener("pointerdown", cancel);
      pane.removeEventListener("wheel", cancel);
    };
  }, [expanded, identity, flow, flowStore]);
  if (!title && !children && !notice) return null;
  return (
    <Panel
      data-slot="diagram-title"
      data-expanded={expanded || undefined}
      data-mode={mode}
      ref={panelRef}
      position="top-left"
      style={
        title
          ? {
              height: expanded ? availableHeight : collapsedHeight,
              width: expanded ? expandedWidth : undefined,
            }
          : undefined
      }
      className={cn(
        // m2: `max-w-sm` (384px, a FIXED rem cap) let the panel's shrink-to-fit width win
        // over the pane at 390px — the `truncate` (nowrap) children made their min-content
        // width the full text, so the box never actually shrunk to the cap. `Panel` is
        // `position: absolute` inside `.react-flow` (which fills the pane, `width: 100%`,
        // `position: relative`), so a `%`-based max-width caps it to the PANE, not a fixed
        // rem — 2rem leaves room for the `top-left` panel's own 15px outer margin on both
        // sides. P4: library gap — the floating-surface shell should cap itself to its pane so no consumer
        // writes this calc(); see docs/findings/DG-08-legend.md.
        // The column's empty corner (beside a short status line) must not catch the canvas's
        // pointer, so only the block takes it.
        // DG-285 (RS-24): the compact card is at most 320 px wide; reading the documentation
        // keeps the wider column it had.
        "pointer-events-none flex min-w-0 flex-col items-start gap-2",
        expanded
          ? "max-w-[calc(100%-2rem)]"
          : "max-w-[min(320px,calc(100%-2rem))]",
        title && "transition-[height] duration-base ease-standard",
        presenting && "@max-3xl:!top-12",
        returning && "@max-3xl:!top-[4.25rem]",
        returning &&
          (expanded
            ? "@3xl:max-w-[calc(100%-18rem)]"
            : "@3xl:max-w-[min(320px,calc(100%-18rem))]"),
        presenting &&
          (expanded
            ? "@3xl:max-w-[calc(100%-18rem)]"
            : "@3xl:max-w-[min(320px,calc(100%-18rem))]"),
      )}
    >
      {title ? (
        <div
          data-slot="diagram-title-card"
          className={cn(
            "hairline-frame pointer-events-auto flex min-w-0 max-w-full flex-col rounded-t-md bg-canvas/80 backdrop-blur-sm",
            // Expanding only grows the block: the same translucent patch and dashed frame, no
            // card fill or ring of its own (owner, 2026-10-04: no double border, no opaque jump).
            expanded && "min-h-0 w-full flex-1 rounded-md",
          )}
        >
          <div
            ref={headerRef}
            data-slot="diagram-title-header"
            className="relative flex min-w-0 max-w-full shrink-0 flex-col gap-1 border-b border-border px-3 pt-2 pb-2.5"
          >
            {badge && !minimized ? (
              <div className="min-w-0 pr-16">
                <Badge
                  variant="secondary"
                  data-slot="diagram-kind-badge"
                  className="border-border"
                >
                  {badge}
                </Badge>
              </div>
            ) : null}
            {/* Wrap to two lines before clipping at the canvas edge. */}
            <Heading
              level={headingLevel}
              size="subtitle"
              className="line-clamp-2 min-w-0 break-words pr-16"
            >
              {title}
            </Heading>
            {!minimized ? (
              <div
                id={summaryId}
                data-slot="diagram-title-summary"
                className="flex min-w-0 flex-col gap-1"
              >
                {description ? (
                  // DG-68 (review F-sizing): `text-pretty` keeps the wrap from stranding one word
                  // on its own last line (the review flagged lakehouse-aws.yaml's old "lakehouse.").
                  <Text
                    variant="meta"
                    tone="muted"
                    className={cn(
                      "min-w-0 max-w-prose text-pretty",
                      !detailsOpen && "line-clamp-2",
                    )}
                    data-slot="diagram-title-purpose"
                  >
                    {description}
                  </Text>
                ) : null}
                {picture ? null : (
                  <Button
                    aria-controls={detailsId}
                    aria-expanded={detailsOpen}
                    className="-ms-1.5 h-8 self-start px-1.5 text-meta font-medium [@media(pointer:coarse)]:h-11"
                    data-diagram-export="exclude"
                    data-slot="diagram-title-details-toggle"
                    size="sm"
                    variant="ghost"
                    onClick={() => setDetailsFor(detailsOpen ? null : identity)}
                  >
                    {TITLE_LABELS.details}
                    {detailsOpen ? (
                      <ChevronUp aria-hidden="true" size={14} />
                    ) : (
                      <ChevronDown aria-hidden="true" size={14} />
                    )}
                  </Button>
                )}
                {/* Kept in the page while closed, so the control names a real region. */}
                <div
                  id={detailsId}
                  data-slot="diagram-title-details"
                  className="flex min-w-0 flex-col gap-1"
                  hidden={!detailsOpen}
                >
                  {meta ? (
                    <Text
                      variant="meta"
                      tone="muted"
                      className="min-w-0 truncate tabular-nums"
                    >
                      {meta}
                    </Text>
                  ) : null}
                  {/* DG-89: a drawing's title block — project, sheet, scale, date as ruled cells. */}
                  <dl
                    data-slot="diagram-title-cells"
                    className="mt-1 flex min-w-0 max-w-full flex-wrap gap-x-3 text-meta tabular-nums"
                  >
                    {workspace ? (
                      <div className="min-w-0 pe-0">
                        <dt className="text-eyebrow uppercase text-muted-foreground">
                          Project
                        </dt>
                        <dd className="truncate">
                          {workspace.folder || "Workspace"}
                        </dd>
                      </div>
                    ) : null}
                    <div className="ps-3">
                      <dt className="text-eyebrow uppercase text-muted-foreground">
                        Sheet
                      </dt>
                      <dd>
                        {storyStep
                          ? `${storyStep.at} / ${storyStep.of}`
                          : "1 / 1"}
                      </dd>
                    </div>
                    <div className="ps-3">
                      <dt className="text-eyebrow uppercase text-muted-foreground">
                        Scale
                      </dt>
                      <dd>{`${Math.round(zoom * 100)} %`}</dd>
                    </div>
                    {workspace ? (
                      <div className="ps-3">
                        <dt className="text-eyebrow uppercase text-muted-foreground">
                          Date
                        </dt>
                        <dd>{workspace.savedOn}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
                {notice ? <KindNotice text={notice} /> : null}
              </div>
            ) : null}
            <div
              className="absolute right-2 top-1.5 flex items-center gap-1"
              data-diagram-export="exclude"
            >
              <IconButton
                label={
                  minimized ? "Show diagram summary" : "Collapse to title only"
                }
                size="icon-sm"
                icon={
                  minimized ? (
                    <Plus aria-hidden="true" />
                  ) : (
                    <Minus aria-hidden="true" />
                  )
                }
                aria-expanded={!minimized}
                aria-controls={summaryId}
                onClick={() =>
                  setPanelState({
                    identity,
                    mode: minimized ? "summary" : "title",
                  })
                }
              />
              <IconButton
                label={
                  expanded ? "Collapse documentation" : "Expand documentation"
                }
                size="icon-sm"
                icon={
                  expanded ? (
                    <ChevronUp aria-hidden="true" />
                  ) : (
                    <ChevronDown aria-hidden="true" />
                  )
                }
                aria-expanded={expanded}
                aria-controls={documentationId}
                onClick={() => {
                  if (!expanded)
                    setExpandedWidth(
                      summaryWidth.current?.identity === identity
                        ? summaryWidth.current.width
                        : panelRef.current?.getBoundingClientRect().width,
                    );
                  setPanelState({
                    identity,
                    mode: expanded ? "summary" : "documentation",
                  });
                }}
              />
            </div>
          </div>
          {expanded ? (
            <div
              id={documentationId}
              role="region"
              aria-label="Diagram documentation"
              data-slot="diagram-title-documentation"
              data-diagram-export="exclude"
              tabIndex={0}
              style={
                children
                  ? {
                      paddingTop:
                        (collapsedHeight ?? 0) - (headerHeight ?? 0) + 16,
                    }
                  : undefined
              }
              className="focus-ring min-h-0 flex-1 overflow-auto overscroll-contain px-3 py-4"
            >
              {hasDocumentation ? (
                <DocumentationMarkdown text={documentation ?? ""} />
              ) : (
                <Text tone="muted">No documentation yet.</Text>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
      {!title && notice ? (
        <div className="pointer-events-auto max-w-full shrink-0 rounded-md bg-canvas/80 px-3 py-2 backdrop-blur-sm">
          <KindNotice text={notice} />
        </div>
      ) : null}
      {children ? (
        <div
          data-slot="diagram-title-status"
          className={cn("max-w-full shrink-0", expanded && "absolute left-3")}
          style={expanded ? { top: (headerHeight ?? 0) + 8 } : undefined}
        >
          {children}
        </div>
      ) : null}
    </Panel>
  );
}

/** DG-285: the title card's own words. */
export const TITLE_LABELS = {
  details: "Details",
} as const;

/** DG-91 D3: the not-drawn-yet sentence; a static note, announced where the title is read. */
function KindNotice({ text }: { text: string }) {
  return (
    <Text
      role="note"
      variant="meta"
      tone="muted"
      data-slot="diagram-kind-notice"
      className="min-w-0 max-w-prose text-pretty"
    >
      {text}
    </Text>
  );
}

// ── DG-22: the workspace joins the source line ──────────────────────────────────────────
// DG-20's canvas line reads "Atlas · 14 nodes · 14 flows"; with the workspace (DG-21) the open
// file's folder and last-saved date follow the brand: "Atlas · examples · 27 Sep 2026 · 14
// nodes · 14 flows". A root file has no folder; a share link (no file) keeps DG-20's line.

const SOURCE_BRAND = "Atlas · ";
// `27 Sep 2026`: built from parts, because en-GB's short month is "Sept" in current ICU data.
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short" });
function savedOn(mtime: number): string {
  const date = new Date(mtime);
  return `${date.getDate()} ${MONTH.format(date)} ${date.getFullYear()}`;
}

export interface WorkspaceMeta {
  /** The file's folder (`examples`), `""` at the workspace root. */
  folder: string;
  /** The file's last write (its mtime), as `27 Sep 2026`. */
  savedOn: string;
}

/** The shown document's folder and last-saved date; `null` when it is no workspace file. */
export function useWorkspaceMeta(): WorkspaceMeta | null {
  const shown = useDiagram((s) => s.path);
  const path = useWorkspace((s) => s.current?.path);
  const mtime = useWorkspace((s) => s.current?.mtime ?? null);
  return useMemo(
    () =>
      path === undefined || path !== shown || mtime === null
        ? null
        : { folder: folderOf(path), savedOn: savedOn(mtime) },
    [path, shown, mtime],
  );
}

/** DG-20's source line with the folder and date after the brand; any other line as it is. */
function useSourceLine(meta: string | undefined): string | undefined {
  const workspace = useWorkspaceMeta();
  if (!workspace || !meta?.startsWith(SOURCE_BRAND)) return meta;
  const place = [workspace.folder, workspace.savedOn]
    .filter(Boolean)
    .join(" · ");
  return `${SOURCE_BRAND}${place} · ${meta.slice(SOURCE_BRAND.length)}`;
}
