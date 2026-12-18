/**
 * DG-534 (D2c-2): the board's Outline panel, "for finding and focusing objects" (E3: the outline
 * lists every object and focuses the one chosen). The editor and the read-only view (phones and
 * readers) draw this one component; only what a pick does differs (the editor selects the unit
 * and glides its camera, the view selects to read).
 *
 * - The panel is the shell's right-panel chrome (`DocumentReaderPanel`, as the document's
 *   Contents panel), docked right of the canvas; where the board is narrower than `NARROW` (a
 *   phone) it covers the canvas while open, and a pick or Escape closes it so the object shows.
 * - A `complementary` landmark named "Outline" holding a list, one item per object in outline
 *   order (`outline-tree.ts`, the order Tab walks); members nest beneath their frame or group.
 *   Each item is a button named by the object's words, else its kind and ID; an object the board
 *   draws as a placeholder is a neutral (muted) entry with its ID, never dropped.
 * - In the editor, Shift+Enter and Shift+click on an entry add the object's unit to the selection
 *   or take it out (`onToggle`); focus stays on the entry and the panel stays open.
 * - DG-539: in the editor the panel has a second tab, Walkthrough, whose content the editor passes.
 * - Escape inside the panel hands focus back to the canvas with the selection intact.
 * - The toggle ("Outline", pressed while open) sits in the board's bar (`AssetBarSlot`), where a
 *   diagram's panel toggle sits. It replaces no control: the board had no outline.
 * - Whether the panel is open is the session's, so Edit and Done keep it. It and the Details
 *   panel are exclusive, as the Inspector and the Details panel are (`exclusive-panels.ts`).
 *
 * The canvas's camera reads `visibleCanvas`, so a fit or a pick aims at the part of the canvas the
 * open panel leaves, also while the panel still slides.
 *
 * Colours are tokens only (the surface is the reading chrome's, `document-reader-panel.css`); the
 * focus ring is the board ink (`--wb-selection`). The panel slides
 * with the chrome's own `--t-base` collapse.
 */
import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ListTree } from "lucide-react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toggle,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import type { WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { DocumentReaderPanel } from "../managed/document-reader-panel";
import {
  detailsPanelActions,
  detailsPanelStore,
} from "../managed/details-store";
import { PANEL_OVERLAY_WIDTH } from "../panes/panel-chrome";
import { managedDocumentId } from "../state/managed-path";
import { useAssetBarSlot } from "../shell/asset-bar-slot";
import { WithTooltip } from "../shell/with-tooltip";
import { BOARD_INK } from "./board-style";
import { EDITOR_LABELS } from "./editor/editor-labels";
import {
  outlineTree,
  type OutlineEntry,
  type OutlineTileNames,
} from "./outline-tree";
import {
  BoardTilesContext,
  tileSourceOf,
  useBoardTiles,
  useTilesVersion,
} from "./tiles/tiles-context";
import { WALKTHROUGH_LABELS } from "./walkthrough";

// ── Open or closed, for the session ───────────────────────────────────────────────────

let shown = false;
const listeners = new Set<() => void>();

/** Whether the Outline panel is open; the bar's toggle and the panel read it. */
export const outlineOpen = {
  get: (): boolean => shown,
  set(next: boolean): void {
    if (next === shown) return;
    shown = next;
    // Opening the outline closes the Details panel, without moving focus.
    if (next) {
      const details = detailsPanelStore.get().documentId;
      if (details !== null) detailsPanelActions.closeFor(details);
    }
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Whether the Outline panel is open, as a React value. */
export function useOutlineOpen(): boolean {
  return useSyncExternalStore(
    outlineOpen.subscribe,
    outlineOpen.get,
    () => false,
  );
}

/**
 * Opening the Details panel closes the outline (the last one opened wins). Details opened for this
 * board from elsewhere (Home, the Explorer) are open before the board mounts, so the mount looks
 * too; the panel of the page just left, closing a moment later, is another document's.
 */
function useDetailsCloseOutline(boardKey: string | undefined): void {
  useLayoutEffect(() => {
    const shownFor = detailsPanelStore.get().documentId;
    if (shownFor !== null && shownFor === managedDocumentId(boardKey))
      outlineOpen.set(false);
  }, [boardKey]);
  useEffect(() => {
    let last = detailsPanelStore.get().opened;
    return detailsPanelStore.subscribe(() => {
      const { opened, documentId } = detailsPanelStore.get();
      const fresh = opened !== last;
      last = opened;
      if (fresh && documentId !== null) outlineOpen.set(false);
    });
  }, []);
}

// ── The bar's toggle ──────────────────────────────────────────────────────────────────

function OutlineToggle() {
  const pressed = useOutlineOpen();
  return (
    <TooltipProvider>
      <WithTooltip label={EDITOR_LABELS.outline}>
        {/* A bare icon, as every action in the asset bar. */}
        <Toggle
          size="sm"
          data-slot="whiteboard-outline-toggle"
          pressed={pressed}
          onPressedChange={outlineOpen.set}
          className="pointer-coarse:size-11"
        >
          <ListTree aria-hidden="true" />
        </Toggle>
      </WithTooltip>
    </TooltipProvider>
  );
}

/** The Outline toggle, in the board's bar while the bar offers its slot. */
export function OutlineToggleSlot() {
  const target = useAssetBarSlot("actions");
  return target ? createPortal(<OutlineToggle />, target) : null;
}

// ── The panel ─────────────────────────────────────────────────────────────────────────

/**
 * The size of the part of `canvas` a person sees beside the Outline panel, once the panel has
 * settled. The panel takes its place over `--t-base`, so the canvas's own width still counts the
 * panel's place while it slides in; the sliding container has its full width from the start.
 * A panel that covers the whole canvas (a phone) leaves nothing to aim at: the whole canvas counts.
 */
export function visibleCanvas(canvas: HTMLElement): {
  width: number;
  height: number;
} {
  const { width, height } = canvas.getBoundingClientRect();
  const pane = canvas.closest(
    '[data-slot="whiteboard-editor-pane"], [data-slot="whiteboard-view-pane"]',
  );
  const container = pane?.querySelector(
    '[data-slot="whiteboard-outline"] [data-slot="document-panel-container"]',
  );
  if (!pane || !container) return { width, height };
  const whole = pane.getBoundingClientRect().width;
  const taken = shown ? container.getBoundingClientRect().width : 0;
  return { width: whole > taken ? whole - taken : width, height };
}

/** Below this board width the panel covers the canvas instead of docking beside it. */
const NARROW = 640;

/** Whether the board beside the panel is narrow (a phone), measured as the Contents panel does. */
function useNarrow(panel: { current: HTMLElement | null }): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const pane = panel.current?.parentElement;
    if (!pane) return;
    const fit = () => {
      const width = pane.getBoundingClientRect().width;
      if (width > 0) setNarrow(width < NARROW);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [panel]);
  return narrow;
}

/**
 * DG-537: the names of the board's tiles while the outline is open. It asks for the sources that
 * are not near the viewport too; a new answer gives a new function, so the list is built again.
 */
function useTileNames(
  board: WhiteboardBoard | null,
): OutlineTileNames | undefined {
  const loader = useContext(BoardTilesContext)?.loader;
  const tiles = useBoardTiles();
  const version = useTilesVersion(board !== null);
  useEffect(() => {
    if (!loader || !board) return;
    for (const object of board.objects) {
      const source = tileSourceOf(object);
      if (source) loader.identify(object.id, source);
    }
  }, [loader, board]);
  return useMemo(() => {
    if (!tiles || !loader) return undefined;
    return (object) => {
      const name = tiles.nameOf(object);
      const source = tileSourceOf(object);
      if (name === null || source === null) return null;
      const { status } = loader.view(source);
      return { name, drawn: status !== "restricted" && status !== "missing" };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version`: the names it reads
  }, [tiles, loader, version]);
}

export interface WhiteboardOutlineProps {
  /** The board the outline lists; null lists nothing. */
  readonly board: WhiteboardBoard | null;
  /** The IDs selected on the canvas: their entries are current. */
  readonly selection: readonly string[];
  /** The board's document path (its camera key): whose Details panel closes the outline. */
  readonly boardKey?: string;
  /** An entry was chosen: select it, bring it into view and focus the canvas. */
  readonly onPick: (id: string) => void;
  /** Shift+Enter or Shift+click on an entry (the editor only; without it, Shift changes nothing). */
  readonly onToggle?: (id: string) => void;
  /** Escape in the panel, or its Close: focus goes back to the canvas. */
  readonly onLeave: () => void;
  /** The editing outline can dock controls below its object list. */
  readonly properties?: ReactNode;
  /** DG-539: the editor's Walkthrough tab; `body` is drawn while it is open. */
  readonly walkthrough?: {
    readonly open: boolean;
    readonly onOpen: (open: boolean) => void;
    /** `showCanvas` closes the panel where it covers the canvas. */
    readonly body: (showCanvas: () => void) => ReactNode;
  };
}

export const WhiteboardOutline = memo(function WhiteboardOutline({
  board,
  selection,
  boardKey,
  onPick,
  onToggle,
  onLeave,
  properties,
  walkthrough,
}: WhiteboardOutlineProps) {
  const open = useOutlineOpen();
  const panel = useRef<HTMLElement | null>(null);
  const phone = useNarrow(panel);
  useDetailsCloseOutline(boardKey);
  // Built only while open: a closed outline costs an edit nothing.
  const names = useTileNames(open ? board : null);
  const entries = useMemo(
    () => (open && board ? outlineTree(board, names) : []),
    [open, board, names],
  );
  const current = useMemo(() => new Set(selection), [selection]);
  // On a phone the panel covers the canvas.
  const showCanvas = () => {
    if (phone) outlineOpen.set(false);
  };
  const pick = (id: string) => {
    showCanvas();
    onPick(id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    showCanvas();
    onLeave();
  };
  const list = open ? (
    <div
      data-slot="whiteboard-outline-body"
      className="h-full overflow-y-auto px-2 pb-4"
    >
      <OutlineList
        entries={entries}
        current={current}
        onPick={pick}
        onToggle={onToggle}
      />
    </div>
  ) : null;
  const frame = (header: ReactNode, body: ReactNode, footer: ReactNode) => (
    <DocumentReaderPanel
      open={open}
      width={phone ? PANEL_OVERLAY_WIDTH : undefined}
      closeLabel={EDITOR_LABELS.closeOutline}
      onClose={() => {
        outlineOpen.set(false);
        onLeave();
      }}
      header={header}
      footer={open ? footer : null}
    >
      {body}
    </DocumentReaderPanel>
  );
  return (
    <aside
      ref={panel}
      aria-label={EDITOR_LABELS.outline}
      data-slot="whiteboard-outline"
      data-state={open ? "open" : "closed"}
      inert={!open}
      onKeyDown={onKeyDown}
      style={BOARD_INK}
      className={cn(
        // Drawn after the zoom control, which follows the panel in the document (`zoom-control.tsx`).
        "order-2 h-full min-h-0 shrink-0",
        // Not a flex row on a phone: the panel's 100% would be of its own content, so 0 px.
        phone ? "absolute inset-0 z-[6]" : "flex",
        phone && !open && "pointer-events-none",
      )}
    >
      {walkthrough ? (
        <Tabs
          value={walkthrough.open ? "walkthrough" : "outline"}
          onValueChange={(tab) => walkthrough.onOpen(tab === "walkthrough")}
          className={cn("h-full min-h-0 gap-0", phone && "w-full")}
        >
          {frame(
            <TabsList
              variant="underline"
              aria-label={EDITOR_LABELS.panelTabs}
              data-slot="document-panel-tabs"
            >
              <TabsTrigger value="outline" data-slot="whiteboard-outline-tab">
                {EDITOR_LABELS.outline}
              </TabsTrigger>
              <TabsTrigger
                value="walkthrough"
                data-slot="whiteboard-walkthrough-tab"
              >
                {WALKTHROUGH_LABELS.tab}
              </TabsTrigger>
            </TabsList>,
            <>
              <TabsContent value="outline" className="h-full min-h-0">
                {list}
              </TabsContent>
              <TabsContent value="walkthrough" className="h-full min-h-0">
                {open ? walkthrough.body(showCanvas) : null}
              </TabsContent>
            </>,
            walkthrough.open ? null : properties,
          )}
        </Tabs>
      ) : (
        frame(
          <h2 data-slot="document-panel-title">{EDITOR_LABELS.outline}</h2>,
          list,
          properties,
        )
      )}
    </aside>
  );
});

function OutlineList({
  entries,
  current,
  onPick,
  onToggle,
  nested = false,
}: {
  entries: readonly OutlineEntry[];
  current: ReadonlySet<string>;
  onPick: (id: string) => void;
  onToggle?: (id: string) => void;
  nested?: boolean;
}) {
  return (
    // `role="list"`: a list without bullets keeps its role in every browser.
    <ul
      role="list"
      data-slot="whiteboard-outline-list"
      className={cn("flex flex-col gap-px", nested && "ps-4")}
    >
      {entries.map((entry) => (
        <li key={entry.id} data-outline-id={entry.id}>
          <button
            type="button"
            data-slot="whiteboard-outline-entry"
            data-object-type={entry.type}
            data-drawn={entry.drawn ? undefined : "false"}
            aria-current={current.has(entry.id) ? "true" : undefined}
            onClick={(event) => {
              if (!onToggle || !event.shiftKey) return onPick(entry.id);
              // Safari does not focus a clicked button.
              event.currentTarget.focus({ preventScroll: true });
              onToggle(entry.id);
            }}
            onKeyDown={(event) => {
              if (!onToggle || event.key !== "Enter" || !event.shiftKey) return;
              if (event.metaKey || event.ctrlKey || event.altKey) return;
              // The button's own click would follow; a held key toggles once.
              event.preventDefault();
              if (!event.repeat) onToggle(entry.id);
            }}
            className={cn(
              "flex min-h-8 w-full min-w-0 items-center rounded-md px-2 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-(--wb-selection) focus-visible:ring-inset pointer-coarse:min-h-11",
              // Pointed at is fainter than selected: the two were one look.
              current.has(entry.id)
                ? "bg-(--reader-panel-selection) font-medium"
                : "hover:bg-(--reader-panel-selection)/50",
              entry.drawn ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <span className="truncate">{entry.name}</span>
          </button>
          {entry.children.length > 0 ? (
            <OutlineList
              entries={entry.children}
              current={current}
              onPick={onPick}
              onToggle={onToggle}
              nested
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
