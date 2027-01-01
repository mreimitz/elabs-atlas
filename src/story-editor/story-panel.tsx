/**
 * DG-225 D1: the story panel beside the slides, in Edit. The published `InspectorPanel` docked
 * at the row's right edge through the Block panel's dock (`block-panel-dock.tsx`), over the
 * slides on a phone (`panel-chrome.ts`), as the Block panel is. Three tabs:
 * - Slide: the layout picker, then the slide's sections (`SlideTabSections`, D2);
 * - Validation: the problems the editor passes in (`ValidationTab`, D4), counted on the tab;
 * - Notes: the presented slide's speaker notes in a plain text area. A burst of typing is one
 *   source change, written when the typing pauses or the field loses focus (`setNotes` rewrites
 *   the notes block alone); a refused value changes nothing and the refusal is shown.
 * It is an app layer (`useLayer`): Escape closes it when nothing is open above it, and focus
 * returns to the slides' panel toggle. The tab chosen and whether it is open are the story's
 * (`store.ts`), so they survive a view switch.
 *
 * DG-381: docked, the panel has a resize edge on its left (`story-panel-edge.tsx`, the sidebar
 * sash's behaviour), from today's width to half the window; the width is this person's, kept in
 * the browser across scenes and reloads. The Notes field fills the panel's height, so its size is
 * the panel's and does not change from scene to scene.
 */
import {
  Alert,
  AlertDescription,
  Badge,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@elabs-ai/components-ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { closeCoveringPanels } from "../comments/phone-panels";
import { InspectorPanel } from "../compat/flow";
import { PanelTitle } from "../panes/panel-title";
import { useBlockPanelDock } from "../document-editor/block-panel-dock";
import {
  PANEL_OVERLAY_CLASS,
  PANEL_OVERLAY_WIDTH,
} from "../panes/panel-chrome";
import { useLayer } from "../shell/layer-stack";
import {
  readNotes,
  setNotes,
  type SlideLayoutContract,
} from "../story/slide-source-edit";
import { LayoutPicker } from "./layout-picker";
import { SlideTabSections } from "./slide-tab-sections";
import { storyEditorActions, useStoryState } from "./store";
import type { EditorDiagnostic, PanelTab, SlideEditingProps } from "./types";
import { ValidationTab } from "./validation-tab";
import { StoryPanelEdge, useStoryPanelWidth } from "./story-panel-edge";

export const STORY_PANEL_LABELS = {
  title: "Slide",
  tabList: "Slide settings",
  tabs: { slide: "Slide", validation: "Validation", notes: "Notes" },
  problems: (count: number) =>
    count === 1 ? "1 problem" : `${count} problems`,
  notes: "Speaker notes",
} as const;

/** The slides' button that opens the panel; Escape returns focus to it. */
export const STORY_PANEL_TOGGLE_SLOT = "story-panel-toggle";

const TABS: PanelTab[] = ["slide", "validation", "notes"];

export interface StoryPanelProps extends SlideEditingProps {
  /** The story's page path (its state in `store.ts`). */
  path: string;
  /** The panel's heading: the presented slide's place ("Slide 3 of 9"). */
  title: string;
  /** The presented slide's layout as compiled. */
  layout: string;
  contract: SlideLayoutContract;
  diagnostics: readonly EditorDiagnostic[];
  /** The Validation tab's entry chosen: reveals its 1-based line in the source editor. */
  onRevealLine?: (line: number) => void;
  /** A phone: over the slides while open, as the Block panel is. */
  overlay: boolean;
  hideNotes?: boolean;
}

export function StoryPanel({
  path,
  title,
  layout,
  contract,
  diagnostics,
  onRevealLine,
  overlay,
  hideNotes = false,
  ...editing
}: StoryPanelProps) {
  const { panelOpen, panelTab } = useStoryState(path);
  const open = panelOpen ?? !overlay;
  const dock = useBlockPanelDock();
  const close = () => {
    storyEditorActions.setPanelOpen(path, false);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-slot="${STORY_PANEL_TOGGLE_SLOT}"]`)
        ?.focus(),
    );
  };
  useLayer(open, "story-panel", close);
  const body = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  const panelWidth = useStoryPanelWidth();
  // Opened from the toggle: focus goes to the active tab (not on the first draw, which would
  // take it from the source editor). On a phone, what covers the slides closes.
  const wasOpen = useRef(open);
  useEffect(() => {
    const opened = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opened) return;
    if (overlay) closeCoveringPanels();
    const frame = requestAnimationFrame(() =>
      body.current
        ?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
        ?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [open, overlay]);
  const list = diagnostics as EditorDiagnostic[];
  const panel = (
    <aside
      ref={frame}
      data-slot="story-panel"
      data-state={open ? "open" : "closed"}
      aria-label={STORY_PANEL_LABELS.title}
      aria-hidden={open ? undefined : true}
      className={
        overlay
          ? `absolute inset-0 flex h-full min-h-0 ${open ? "z-50" : "pointer-events-none z-10"}`
          : // While the edge is dragged, the panel follows the pointer without its easing.
            "relative flex h-full min-h-0 shrink-0 [&[data-resizing]_*]:transition-none"
      }
    >
      {!overlay && open ? (
        <StoryPanelEdge
          frame={frame}
          width={panelWidth.width}
          max={panelWidth.max}
          onKeep={panelWidth.keep}
        />
      ) : null}
      <InspectorPanel
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        onClose={close}
        title={<PanelTitle title={title} />}
        selectionKey={editing.slideId}
        width={overlay ? PANEL_OVERLAY_WIDTH : `${panelWidth.width}px`}
        className={overlay ? PANEL_OVERLAY_CLASS : undefined}
      >
        {open ? (
          <div
            ref={body}
            data-slot="story-panel-body"
            className="flex h-full min-h-0 flex-col"
          >
            <Tabs
              value={hideNotes && panelTab === "notes" ? "slide" : panelTab}
              onValueChange={(next) =>
                storyEditorActions.setPanelTab(path, next as PanelTab)
              }
              className="flex min-h-0 flex-1 flex-col gap-3 p-3"
            >
              <TabsList aria-label={STORY_PANEL_LABELS.tabList}>
                {TABS.filter((tab) => !hideNotes || tab !== "notes").map(
                  (tab) => (
                    // Tighter than the strip's default padding, so the three tabs and the
                    // Validation count fit the docked panel without scrolling the strip.
                    <TabsTrigger
                      key={tab}
                      value={tab}
                      data-story-panel-tab={tab}
                      className="px-2 tabs-underline:px-2"
                    >
                      {STORY_PANEL_LABELS.tabs[tab]}
                      {tab === "validation" && list.length ? (
                        <Badge
                          variant="secondary"
                          data-slot="story-validation-count"
                          aria-label={STORY_PANEL_LABELS.problems(list.length)}
                        >
                          {list.length}
                        </Badge>
                      ) : null}
                    </TabsTrigger>
                  ),
                )}
              </TabsList>
              <TabsContent value="slide" className="flex flex-col gap-4">
                <LayoutPicker
                  source={editing.source}
                  onSourceEdit={editing.onSourceEdit}
                  slideId={editing.slideId}
                  current={layout}
                  contract={contract}
                  manifest={editing.manifest}
                  editable={editing.editable}
                />
                <SlideTabSections
                  {...editing}
                  diagnostics={list}
                  onRevealLine={onRevealLine}
                />
              </TabsContent>
              <TabsContent value="validation">
                <ValidationTab
                  {...editing}
                  diagnostics={list}
                  onRevealLine={onRevealLine}
                />
              </TabsContent>
              <TabsContent
                value="notes"
                className="flex min-h-0 flex-1 flex-col"
              >
                <NotesField
                  key={editing.slideId}
                  source={editing.source}
                  onSourceEdit={editing.onSourceEdit}
                  slideId={editing.slideId}
                  editable={editing.editable}
                />
              </TabsContent>
            </Tabs>
          </div>
        ) : (
          // The chrome stays mounted (it collapses); nothing of the tabs is while closed.
          <span />
        )}
      </InspectorPanel>
    </aside>
  );
  return overlay || !dock ? panel : createPortal(panel, dock);
}

/** The Notes field writes this long after the last keystroke (and at once when it loses focus). */
export const NOTES_IDLE_MS = 400;

/**
 * The speaker notes of slide `slideId` as a plain text area. A burst of typing is one source
 * change: the field shows what is typed at once and writes it (`setNotes`, the notes block alone)
 * once the typing pauses (`NOTES_IDLE_MS`), when the field loses focus, or when it goes away (a
 * slide change, the panel closing), so no keystroke is lost. While the source holds what this
 * field last wrote, the field shows what was typed (the stored block trims its edges); a source
 * changed elsewhere (the source editor, an undo) shows the stored notes again.
 */
function NotesField({
  source,
  onSourceEdit,
  slideId,
  editable,
}: {
  source: string;
  onSourceEdit: (next: string) => void;
  slideId: string;
  editable: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<{ typed: string; wrote: string } | null>(
    null,
  );
  /** Typed and not yet written. */
  const [pending, setPending] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const latest = useRef({ source, slideId, onSourceEdit, pending });
  latest.current = { source, slideId, onSourceEdit, pending };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const { source, slideId, onSourceEdit, pending: typed } = latest.current;
    if (typed === null) return;
    latest.current.pending = null;
    setPending(null);
    const result = setNotes(source, slideId, typed);
    if (!result.ok) {
      setRefusal(result.message);
      setDraft({ typed, wrote: source });
      return;
    }
    setRefusal(null);
    setDraft({ typed, wrote: result.text });
    if (result.text !== source) onSourceEdit(result.text);
  }, []);
  // Going away writes what is still pending.
  useEffect(() => flush, [flush]);
  const stored = readNotes(source, slideId);
  const value =
    pending !== null
      ? pending
      : draft && draft.wrote === source
        ? draft.typed
        : stored.ok
          ? stored.value
          : "";
  return (
    <div data-slot="story-notes" className="flex min-h-0 flex-1 flex-col gap-2">
      <Label htmlFor={`${id}-notes`}>{STORY_PANEL_LABELS.notes}</Label>
      <Textarea
        id={`${id}-notes`}
        data-slot="story-notes-field"
        data-pending={pending !== null || undefined}
        rows={10}
        // The field is the panel's height (less its label), never one dragged per scene.
        className="min-h-40 flex-1 resize-none"
        value={value}
        readOnly={!editable || !stored.ok}
        onChange={(event) => {
          const typed = event.target.value;
          latest.current.pending = typed;
          setPending(typed);
          if (timer.current !== null) clearTimeout(timer.current);
          timer.current = setTimeout(flush, NOTES_IDLE_MS);
        }}
        onBlur={flush}
      />
      {refusal || !stored.ok ? (
        <Alert variant="destructive" data-slot="story-notes-refusal">
          <AlertDescription>
            {refusal ?? (stored.ok ? "" : stored.message)}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
