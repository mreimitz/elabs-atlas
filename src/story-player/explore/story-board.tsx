/**
 * DG-411 (RS-32 v2 README, reading rules 1 to 11): the story page in reading. A title block, two
 * tabs (Routes, Scenes) kept in the address, and the find field when a tab holds many. Every route
 * is one row: its Play, its name and who it is for, and its scenes as one line that never wraps
 * and scrolls sideways (pager, arrow keys, trackpad, scrollbar). A frame plays the route from that
 * scene; `P` plays the main route. Scenes shows each scene once, grouped by section. Read only.
 */
import {
  cloneElement,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  Avatar,
  AvatarFallback,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  ImageIcon,
  Layers,
  Sparkles,
  GitBranch,
  Pencil,
  Play,
  Plus,
  Search,
} from "lucide-react";
import type { SceneKey } from "../manifest";
import { publishEditProblems } from "../../shell/edit-problems-store";
import { flushSync } from "react-dom";
import { PAGE_EDIT_LABELS } from "./page-edit-tools";
import { SCENE_PANEL_LABELS } from "./scene-panel";
import {
  BoardInspector,
  type BoardSelection,
  type InspectedScene,
} from "./story-board-inspector";
import type { StorylinePageEdit } from "./storyline-page";
import type { PageCheck } from "./storyline-model";
import { connectionView } from "../../story-studio/route-model";
import type { StudioContext } from "../../story-studio/extensions";
import { followMainLine } from "../../story-studio/map-drop";
import { flowShelf } from "../../story-studio/flow-route";
import {
  FlowChooser,
  FlowLinkInspector,
  FlowRouteInspector,
  FlowShelf,
  type ShelfScene,
} from "./story-board-flow";
import {
  FLOW_LABELS as F,
  WHOLE_STORY,
  chosenFlowRoute,
  flowInspectorMode,
} from "./story-board-flow-model";
import type { OpeningTab } from "./explore-session";
import type { ExploreOpeningProps } from "./opening";
import { ScenePreview, type ScenePicture } from "./scene-preview";
import { boardSelectionEscape } from "./story-escape";
import { passEscapeThrough } from "../../shell/layer-stack";
import {
  BOARD_EDIT_LABELS as E,
  BOARD_LABELS as L,
  FIND_ABOVE,
  dropPlan,
  editSceneLabel,
  needsPrompt,
  nudgePlan,
  type DropPlan,
  boardHead,
  checkSelection,
  pageProblems,
  filterGroups,
  filterRows,
  linePager,
  plural,
  audienceLine,
  routeMeta,
  routeRows,
  sceneGroups,
  sceneTotal,
  type RouteFrame,
  type RouteRow,
  type SceneGroup,
} from "./story-board-model";
import "./story-board.css";

export type StoryBoardProps = Omit<ExploreOpeningProps, "edit" | "layout"> & {
  /** Edit (README, editing rules): the page is the arrange surface; the inspector takes the
   * title block's column. Every write is one of the DG-363 story-editing paths. */
  readonly edit?: StorylinePageEdit;
};

const PICTURE_WIDTH = 320;

type TipSide = "top" | "bottom" | "left" | "right";

/**
 * A board control's tooltip. The board has dozens of them (a 40-scene story: about 35 near the
 * view), and a tooltip root per control was a third of the board's first draw (DG-411 D2, the
 * 55 ms shell budget). So a control only carries its label (`data-board-tip`); one shared
 * tooltip (`BoardTips`) shows it for whichever control the pointer rests on or focus is on.
 */
function Tip({
  label,
  side = "bottom",
  children,
}: {
  label: string;
  side?: TipSide;
  children: ReactElement;
}) {
  return cloneElement(children as ReactElement<Record<string, unknown>>, {
    "data-board-tip": label,
    "data-board-tip-side": side,
  });
}

const TIP_DELAY = 300;

type ShownTip = {
  readonly id: number;
  readonly label: string;
  readonly side: TipSide;
  readonly box: DOMRect;
};

/**
 * The board's one tooltip, shown as the brand tooltip would be: after the pointer rests 300 ms
 * on a control (at once when another just closed), at once on keyboard focus, and closed on
 * leaving, blur, a press, Escape (which still reaches the layer beneath, DG-520) or a resize.
 * It sits on a box laid over the control, which follows the control while its line scrolls.
 */
export function BoardTips() {
  const [shown, setShown] = useState<ShownTip | null>(null);
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => {
    let timer = 0;
    let target: HTMLElement | null = null;
    let pending: HTMLElement | null = null;
    let closedAt = -Infinity;
    let pressed = false;
    let id = 0;
    const tipOf = (node: EventTarget | null) =>
      node instanceof Element
        ? node.closest<HTMLElement>("[data-board-tip]")
        : null;
    const open = (el: HTMLElement) => {
      target = el;
      const label = el.getAttribute("data-board-tip") ?? "";
      const side = (el.getAttribute("data-board-tip-side") ??
        "bottom") as TipSide;
      id += 1;
      setShown({ id, label, side, box: el.getBoundingClientRect() });
    };
    const cancel = () => {
      window.clearTimeout(timer);
      pending = null;
    };
    const close = () => {
      cancel();
      if (target) closedAt = performance.now();
      target = null;
      setShown(null);
    };
    closeRef.current = close;
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const el = tipOf(event.target);
      if (!el || el === target || el === pending) return;
      cancel();
      const soon = target || performance.now() - closedAt < TIP_DELAY;
      pending = el;
      timer = window.setTimeout(
        () => {
          pending = null;
          if (el.isConnected && !pressed) open(el);
        },
        soon ? 0 : TIP_DELAY,
      );
    };
    const out = (event: PointerEvent) => {
      const el = tipOf(event.target);
      if (!el || tipOf(event.relatedTarget) === el) return;
      if (el === pending) cancel();
      if (el === target) close();
    };
    const focusIn = (event: FocusEvent) => {
      const el = tipOf(event.target);
      if (!el || pressed) return;
      cancel();
      open(el);
    };
    const focusOut = (event: FocusEvent) => {
      if (target && tipOf(event.target) === target) close();
    };
    const down = () => {
      pressed = true;
      close();
    };
    const up = () => {
      pressed = false;
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && target) close();
    };
    const follow = () => {
      const el = target;
      if (!el) return;
      if (!el.isConnected) return close();
      setShown((now) =>
        now ? { ...now, box: el.getBoundingClientRect() } : now,
      );
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    document.addEventListener("focusin", focusIn);
    document.addEventListener("focusout", focusOut);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", follow, true);
    window.addEventListener("resize", close);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("focusout", focusOut);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", close);
    };
  }, []);
  if (!shown) return null;
  const { box } = shown;
  return (
    <Tooltip
      key={shown.id}
      open
      onOpenChange={(open) => {
        if (!open) closeRef.current();
      }}
    >
      <TooltipTrigger asChild>
        <span
          aria-hidden
          data-board-tip-anchor=""
          style={{
            position: "fixed",
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
            pointerEvents: "none",
          }}
        />
      </TooltipTrigger>
      {/* DG-520, owner ruling 2026-10-25: the Escape that closes the tip still reaches the
          layer beneath it (a search's marks), as the person card and the trail card do. */}
      <TooltipContent side={shown.side} onEscapeKeyDown={passEscapeThrough}>
        {shown.label}
      </TooltipContent>
    </Tooltip>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(
    el.closest(
      "input, textarea, select, [contenteditable=''], [contenteditable='true']",
    ),
  );
};

/** A text shown in place that becomes a field on click (README, editing rule 6). */
function InPlace({
  value,
  shown,
  prompt,
  label,
  slot,
  as: Tag,
  className,
  open: opened = false,
  onOpened,
  onCommit,
}: {
  value: string;
  shown: ReactNode;
  prompt: string;
  label: string;
  slot: string;
  as: "h1" | "p" | "h3" | "span";
  className: string;
  open?: boolean;
  onOpened?: () => void;
  onCommit(next: string): void;
}) {
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (opened) {
      setEditing(true);
      onOpened?.();
    }
  }, [opened, onOpened]);
  if (editing)
    return (
      <Input
        autoFocus
        defaultValue={value}
        aria-label={label}
        placeholder={prompt}
        data-board-field={slot}
        className={`sb-inplace-field ${className}`}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => {
          setEditing(false);
          const next = event.currentTarget.value.trim();
          if (next !== value.trim()) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.value = value;
            event.currentTarget.blur();
          }
        }}
      />
    );
  const empty = needsPrompt(value);
  return (
    <Tag className={className}>
      <button
        type="button"
        className="sb-inplace"
        data-board-edit={slot}
        aria-label={empty ? label : `${label}: ${value}`}
        onClick={() => setEditing(true)}
      >
        {empty ? (
          <span className="sb-prompt" data-board-prompt={slot}>
            {prompt}
          </span>
        ) : (
          shown
        )}
      </button>
    </Tag>
  );
}

export function StoryBoard({
  model,
  map,
  picture,
  tab: tabProp,
  onTab,
  selectedRoute,
  onSelectRoute,
  onStart,
  onScene,
  onDetour,
  edit,
  flow,
}: StoryBoardProps) {
  const rows = useMemo(() => (map ? routeRows(model, map) : []), [model, map]);
  const groups = useMemo(
    () => (map ? sceneGroups(model, map) : []),
    [model, map],
  );
  const head = useMemo(() => boardHead(model, rows), [model, rows]);
  const [localTab, setLocalTab] = useState<OpeningTab>("routes");
  const askedTab: OpeningTab = tabProp ?? localTab;
  // DG-413: without a flow canvas (harnesses, the offline viewer) the page has two tabs.
  const tab: OpeningTab = askedTab === "flow" && !flow ? "routes" : askedTab;
  const [selection, setSelection] = useState<BoardSelection | null>(
    () => edit?.initialSelection ?? null,
  );
  // The page carries the selection through Play in the reader and back (owner ruling 2026-11-22).
  const reportSelection = useRef(edit?.onSelectionChange);
  reportSelection.current = edit?.onSelectionChange;
  useEffect(() => {
    reportSelection.current?.(selection);
  }, [selection]);
  const setTab = (next: OpeningTab) => {
    setLocalTab(next);
    setSelection(null);
    onTab?.(next);
  };
  const [findRoutes, setFindRoutes] = useState("");
  const [findScenes, setFindScenes] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [drag, setDrag] = useState<{ route: string; key: SceneKey } | null>(
    null,
  );
  const [drop, setDrop] = useState<{
    route: string;
    before: SceneKey | null;
  } | null>(null);
  // Rule 5, nothing jumps: a line keeps where it was scrolled to across filtering and re-renders.
  const scrolled = useRef(new Map<string, number>());
  const root = useRef<HTMLDivElement>(null);
  const main = rows.find((row) => row.main) ?? null;
  const sceneCount = sceneTotal(groups);
  const shownRows = filterRows(rows, findRoutes);
  const shownGroups = filterGroups(groups, findScenes);
  const showFind =
    tab === "routes"
      ? rows.length > FIND_ABOVE.routes
      : tab === "scenes"
        ? sceneCount > FIND_ABOVE.scenes
        : false;
  const query = tab === "routes" ? findRoutes : findScenes;
  const editing = edit !== undefined;

  // DG-413, Flow tab: one route on the canvas at a time (or the whole story), chosen in the tab
  // row. The host may keep the choice (Edit: its actions open the Flow tab on a route).
  const [localFlowRoute, setLocalFlowRoute] = useState<string | null>(null);
  const onFlow = tab === "flow" && flow !== undefined;
  const flowRoute = chosenFlowRoute(
    rows,
    flow?.route ?? localFlowRoute,
    selectedRoute,
  );
  const flowRow = rows.find((row) => row.id === flowRoute) ?? null;
  const chooseFlowRoute = (next: string) => {
    setLocalFlowRoute(next);
    flow?.onRoute?.(next);
    if (next !== WHOLE_STORY) onSelectRoute?.(next);
  };
  const flowStudio = edit ? (flow?.studio ?? null) : null;
  // The route Play and `P` start on the Flow tab: the chosen one, the main one on the whole story.
  const playRoute = onFlow ? (flowRow ?? main) : main;

  // P plays the main route, unless the reader is typing or holds a modifier. Not in Edit, where
  // Done is the page's accent and every Play is a gray plate.
  useEffect(() => {
    if (!playRoute || !onStart || editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "p" && event.key !== "P") return;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented
      )
        return;
      if (typing(event.target)) return;
      const page = root.current;
      if (!page || !page.isConnected || page.getClientRects().length === 0)
        return;
      event.preventDefault();
      onStart(playRoute.id);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [playRoute, onStart, editing]);

  // Escape lets go of the selected scene (editing rule 4), unless a field or menu used it; the
  // key is used then, so an app layer beneath (a search's marks) waits for the next Escape.
  useEffect(() => {
    if (!editing || !selection) return;
    const onKey = (event: KeyboardEvent) => {
      if (boardSelectionEscape(event, typing(event.target))) setSelection(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editing, selection]);

  const toggle = useCallback((key: string) => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const inspect = (at: BoardSelection | null): InspectedScene | null => {
    if (!at) return null;
    const key = at.key;
    const scene = model.scenes.find((s) => s.key === key);
    const frame = rows.flatMap((r) => r.frames).find((f) => f.key === key);
    const card = groups.flatMap((g) => g.cards).find((c) => c.key === key);
    if (!scene && !frame && !card) return null;
    if (at.route && !frame) return null;
    return {
      key,
      title: scene?.title ?? null,
      type: frame?.type ?? card?.type ?? scene?.type ?? null,
      linked: frame?.linked ?? false,
      detourOf: card?.detourOf ?? null,
    };
  };
  const inspected = useMemo<InspectedScene | null>(
    () => inspect(selection),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inspect reads only these
    [selection, model, rows, groups],
  );

  // DG-413: a route made on the Flow tab (its "+", a route's Duplicate) goes on the canvas.
  const madeRoute = edit?.renameRoute ?? null;
  const madeKnown = madeRoute !== null && rows.some((r) => r.id === madeRoute);
  useEffect(() => {
    if (!onFlow || !madeRoute || !madeKnown) return;
    chooseFlowRoute(madeRoute);
    edit?.onRenameShown?.();
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          '[data-board="inspector"] [data-board-field="route-name"]',
        )
        ?.focus(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per new route
  }, [onFlow, madeRoute, madeKnown]);

  const shelf = useMemo<readonly ShelfScene[]>(() => {
    if (!flowStudio || !flowRow) return [];
    const cards = new Map(
      groups.flatMap((g) => g.cards).map((card) => [card.key, card]),
    );
    return flowShelf(flowStudio.model, flowRow.id).map((id: string) => {
      const card = cards.get(id);
      const scene = model.scenes.find((s) => s.key === id);
      return {
        key: id,
        title: card?.title ?? scene?.title ?? id,
        kind: card?.kind ?? null,
        type: card?.type ?? scene?.type ?? null,
      };
    });
  }, [flowStudio, flowRow, groups, model.scenes]);

  const onDropAt = (route: string, before: SceneKey | null) => {
    const from = drag;
    setDrag(null);
    setDrop(null);
    if (!edit || !from) return;
    run(edit, dropPlan(rows, from, route, before));
  };
  const renameRoute = edit?.renameRoute ?? null;
  const onRenameShown = edit?.onRenameShown;
  const jump = (routeId: string) => {
    if (tab !== "routes") setTab("routes");
    requestAnimationFrame(() => {
      const row = root.current?.querySelector<HTMLElement>(
        `[data-board-route="${CSS.escape(routeId)}"]`,
      );
      row?.scrollIntoView({
        block: "start",
        behavior: reducedMotion() ? "auto" : "smooth",
      });
      row
        ?.querySelector<HTMLElement>("[data-board-frame]")
        ?.focus({ preventScroll: true });
    });
  };

  // Owner ruling 2026-11-22: the page's checks are Done's problems, listed once there (no list on
  // the board); choosing one selects its scene here and brings its frame into view.
  const revealCheck = useRef<(check: PageCheck) => void>(() => {});
  revealCheck.current = (check) => {
    const at = checkSelection(rows, groups, check.sceneId);
    if (!at) return;
    if (tab !== at.tab) setTab(at.tab);
    setSelection({ route: at.route, key: at.key });
    requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLElement>(
        at.route
          ? `[data-board-route="${CSS.escape(at.route)}"] [data-board-frame][data-scene="${CSS.escape(at.key)}"]`
          : `[data-board-card="${CSS.escape(at.key)}"] [data-explore="scene"]`,
      );
      target?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: reducedMotion() ? "auto" : "smooth",
      });
      target?.focus({ preventScroll: true });
    });
  };
  const checks = edit?.checks;
  const problemsPath = edit?.path ?? null;
  useEffect(() => {
    if (!problemsPath || !checks) return;
    const page = pageProblems(checks);
    return publishEditProblems({
      path: problemsPath,
      issues: page.issues,
      reveal: (issue) => {
        const check = page.checkOf(issue);
        if (check) revealCheck.current(check);
      },
      fixOf: (issue) => page.checkOf(issue)?.fix ?? null,
      supersedes: page.supersedes,
    });
  }, [problemsPath, checks]);

  // One ref the rows call back into, refreshed on every render (rows are memoised on their data).
  const apiRef = useRef<BoardApi | null>(null);
  apiRef.current = {
    onPlay: (route) => onStart?.(route),
    onFrame: (route, key) => onScene?.(key, route),
    onDetour: (route, frame, index) => {
      const item = frame.detours[index];
      if (item) onDetour?.(item.detour, route);
    },
    onToggle: toggle,
    edit: edit
      ? {
          actions: edit,
          drag,
          onRenamed: () => onRenameShown?.(),
          onSelect: (route, key) => setSelection({ route, key }),
          onDragStart: (route, key) => setDrag({ route, key }),
          onDragOver: (route, before) =>
            setDrop((now) =>
              now?.route === route && now.before === before
                ? now
                : { route, before },
            ),
          onDrop: (route, before) => onDropAt(route, before),
          onDragEnd: () => {
            setDrag(null);
            setDrop(null);
          },
        }
      : null,
  };
  const api = apiRef as ApiRef;

  const page = (
    <div
      ref={root}
      className="sb"
      data-slot="explore-opening"
      data-layout="storyline"
      data-board="v2"
      data-tab={tab}
      {...(editing ? { "data-edit": "" } : {})}
      onPointerDown={
        editing
          ? (event) => {
              const target = event.target as HTMLElement;
              if (
                !target.closest(
                  "button, input, textarea, a, [role='tab'], [role='menu'], [data-board-cell], [data-board-card]",
                )
              )
                setSelection(null);
            }
          : undefined
      }
    >
      <header className="sb-head">
        <div>
          {edit ? (
            <InPlace
              as="h1"
              className="sb-title"
              value={needsPrompt(model.title) ? "" : (model.title ?? "")}
              shown={head.title}
              prompt={E.titlePromptStory}
              label={E.storyTitle}
              slot="title"
              onCommit={(next) => {
                if (next) edit.onTitle(next);
              }}
            />
          ) : (
            <h1 className="sb-title" tabIndex={-1} data-explore="title">
              {head.title}
            </h1>
          )}
          {edit ? (
            <InPlace
              as="p"
              className="sb-promise"
              value={
                needsPrompt(edit.description) ? "" : (edit.description ?? "")
              }
              shown={head.promise ?? edit.description}
              prompt={E.promisePrompt}
              label={E.storyPromise}
              slot="promise"
              onCommit={(next) => edit.onDescription(next || null)}
            />
          ) : head.promise ? (
            <p className="sb-promise" data-explore="promise">
              {head.promise}
            </p>
          ) : null}
        </div>
        {!editing && (head.owner || head.updated || head.mainRoute) ? (
          <dl className="sb-block" data-board="facts">
            {head.owner ? (
              <div>
                <dt>{L.by}</dt>
                <dd>
                  <Avatar className="size-5">
                    <AvatarFallback className="text-xs">
                      {initials(head.owner)}
                    </AvatarFallback>
                  </Avatar>
                  <span>{head.owner}</span>
                </dd>
              </div>
            ) : null}
            {head.updated ? (
              <div>
                <dt>{L.updated}</dt>
                <dd>
                  <span>{head.updated}</span>
                </dd>
              </div>
            ) : null}
            {head.mainRoute ? (
              <div>
                <dt>{L.mainRoute}</dt>
                <dd>
                  <span>{head.mainRoute}</span>
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </header>

      <Tabs value={tab} onValueChange={(value) => setTab(value as OpeningTab)}>
        <div className="sb-lead">
          <TabsList className="sb-tabs" aria-label={L.views}>
            <TabsTrigger
              value="routes"
              className="sb-tab"
              data-board-tab="routes"
            >
              {L.routes}
              <span className="sb-count">{rows.length}</span>
            </TabsTrigger>
            <TabsTrigger
              value="scenes"
              className="sb-tab"
              data-board-tab="scenes"
            >
              {L.scenes}
              <span className="sb-count">{sceneCount}</span>
            </TabsTrigger>
            {flow ? (
              <TabsTrigger
                value="flow"
                className="sb-tab"
                data-board-tab="flow"
              >
                {F.flow}
              </TabsTrigger>
            ) : null}
          </TabsList>
          <span className="sb-spacer" />
          {edit && tab === "routes" ? (
            <Tip label={E.newRoute}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-8"
                aria-label={E.newRoute}
                data-board-action="tab-new-route"
                disabled={!edit.canAddRoute}
                onClick={() => edit.onNewRoute()}
              >
                <Plus aria-hidden />
              </Button>
            </Tip>
          ) : null}
          {/* DG-411 (target-07): the Scenes tab's "+" adds a slide, as the Scenes group's tile. */}
          {edit && tab === "scenes" && !findScenes.trim() ? (
            <Tip label={E.addScene}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-8"
                aria-label={E.addScene}
                data-board-action="tab-add-scene"
                onClick={() => edit.onAddScene()}
              >
                <Plus aria-hidden />
              </Button>
            </Tip>
          ) : null}
          {/* DG-413 (Flow tab): "+" makes a route and puts it on the canvas. It is the Routes
              tab's "+", which this tab hides with that tab. */}
          {edit && onFlow ? (
            <Tip label={F.newRoute}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-8"
                aria-label={F.newRoute}
                data-board-action="flow-new-route"
                disabled={!edit.canAddRoute}
                onClick={() => edit.onNewRoute()}
              >
                <Plus aria-hidden />
              </Button>
            </Tip>
          ) : null}
          {onFlow ? (
            <FlowChooser
              routes={rows}
              value={flowRoute}
              onChange={chooseFlowRoute}
            />
          ) : null}
          {/* Reading, the screen's one accent: Play the route on the canvas (the main route on
              the whole story). The Routes tab's row Plays are not on this tab. */}
          {onFlow && !editing && playRoute && onStart ? (
            <Tip label={`${L.play(playRoute.title)}  P`}>
              <Button
                type="button"
                size="sm"
                aria-keyshortcuts="P"
                data-board-action="flow-play"
                data-route={playRoute.id}
                onClick={() => onStart(playRoute.id)}
              >
                <Play aria-hidden />
                {F.play}
              </Button>
            </Tip>
          ) : null}
          {showFind ? (
            <label className="sb-find">
              <Search aria-hidden />
              {/* Visual review 2026-11-22: target-04 draws no clear button; Escape clears. */}
              <Input
                type="search"
                className="[&::-webkit-search-cancel-button]:hidden"
                data-board-find={tab}
                aria-label={tab === "routes" ? L.findRoute : L.findScene}
                placeholder={tab === "routes" ? L.findRoute : L.findScene}
                value={query}
                onChange={(event) =>
                  tab === "routes"
                    ? setFindRoutes(event.target.value)
                    : setFindScenes(event.target.value)
                }
              />
            </label>
          ) : null}
        </div>
      </Tabs>

      {onFlow && flow ? (
        <div className="sb-flow" data-board-view="flow">
          <div
            className="sb-flow-canvas"
            data-flow-canvas={flowRoute === WHOLE_STORY ? "whole" : "route"}
          >
            {flow.canvas(flowRoute)}
          </div>
          {flowStudio && flowRow ? (
            <FlowShelf
              routeTitle={flowRow.title}
              scenes={shelf}
              {...(picture ? { picture } : {})}
              onAdd={(key) => {
                const title =
                  shelf.find((scene) => scene.key === key)?.title ?? key;
                if (
                  flowStudio.apply(
                    followMainLine(flowStudio.text, [
                      { op: "addStop", route: flowRow.id, stop: key },
                    ]),
                    F.shelfAdd(title, flowRow.title),
                  )
                )
                  flowStudio.announce(F.added(flowRow.title));
              }}
            />
          ) : null}
        </div>
      ) : tab === "routes" ? (
        <div className="sb-board" data-board-view="routes">
          {shownRows.map((row) => (
            <RouteRowView
              key={row.id}
              row={row}
              picture={picture}
              open={open}
              scrolled={scrolled.current}
              api={api}
              editing={editing}
              selected={
                editing && selection?.route === row.id ? selection.key : null
              }
              renaming={editing && renameRoute === row.id}
              dragKey={drag?.route === row.id ? drag.key : null}
              dropBefore={drop?.route === row.id ? drop.before : undefined}
              canAddRoute={edit?.canAddRoute ?? false}
            />
          ))}
          {edit && !findRoutes.trim() ? (
            <button
              type="button"
              className="sb-newroute"
              data-board-action="new-route"
              disabled={!edit.canAddRoute}
              onClick={() => edit.onNewRoute()}
            >
              <Plus aria-hidden />
              {E.newRoute}
            </button>
          ) : null}
          {!shownRows.length && findRoutes.trim() ? (
            <p className="sb-empty" data-board="no-match">
              {L.noRoute(findRoutes.trim())}{" "}
              <button
                type="button"
                className="sb-link"
                onClick={() => setFindRoutes("")}
              >
                {L.allRoutes}
              </button>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="sb-board" data-board-view="scenes">
          {shownGroups.map((group) => (
            <section
              key={group.id ?? group.title}
              className="sb-row sb-group"
              data-board-group={group.title}
              {...(group.unused ? { "data-unused": "" } : {})}
            >
              <div className="sb-gh">
                <h3 className="sb-rn">{group.title}</h3>
                <span className="sb-meta">
                  {plural(group.cards.length, "scene")}
                  {group.unused
                    ? ` · ${L.neverReached(group.cards.length)}`
                    : ""}
                </span>
              </div>
              <ul className="sb-pool">
                {group.cards.map((card) => {
                  const picked =
                    editing &&
                    selection?.route === null &&
                    selection.key === card.key;
                  return (
                    <li
                      key={card.key}
                      className="sb-card"
                      data-board-card={card.key}
                      {...(picked ? { "data-selected": "" } : {})}
                    >
                      <button
                        type="button"
                        className="sb-frame"
                        data-explore="scene"
                        data-scene={card.key}
                        aria-label={card.title}
                        aria-pressed={editing ? picked : undefined}
                        disabled={card.restricted}
                        onClick={() =>
                          edit
                            ? setSelection({ route: null, key: card.key })
                            : onScene?.(card.key)
                        }
                        onDoubleClick={
                          edit ? () => edit.onEditScene(card.key) : undefined
                        }
                      >
                        <Picture
                          sceneKey={card.key}
                          frame={card}
                          picture={picture}
                        />
                      </button>
                      {/* DG-612: the same More as a route's frame, so its scene actions (Make
                          shared section among them) are reached from the Scenes tab too. */}
                      {editing && !card.restricted ? (
                        <div className="sb-tools">
                          <FrameMore
                            sceneKey={card.key}
                            title={card.title}
                            slide={card.type === "slide"}
                            api={api}
                          />
                        </div>
                      ) : null}
                      <h4 className="sb-cap">{card.title}</h4>
                      {card.kind ? (
                        <p className="sb-kind">{card.kind}</p>
                      ) : null}
                      <p className="sb-use">
                        {card.detourOf !== null ? (
                          <GitBranch aria-hidden />
                        ) : null}
                        <span title={card.use}>{card.use}</span>
                      </p>
                    </li>
                  );
                })}
                {edit && !findScenes.trim() ? (
                  <GroupAddTile edit={edit} group={group} />
                ) : null}
              </ul>
            </section>
          ))}
          {edit && !findScenes.trim() ? (
            <button
              type="button"
              className="sb-newroute"
              data-board-action="new-section"
              onClick={() => edit.onNewSection()}
            >
              <Plus aria-hidden />
              {E.newSection}
            </button>
          ) : null}
          {!shownGroups.length && findScenes.trim() ? (
            <p className="sb-empty" data-board="no-match">
              {L.noScene(findScenes.trim())}{" "}
              <button
                type="button"
                className="sb-link"
                onClick={() => setFindScenes("")}
              >
                {L.allScenes}
              </button>
            </p>
          ) : null}
        </div>
      )}
    </div>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <BoardTips />
      {edit && onFlow && flowRoute === WHOLE_STORY ? (
        // DG-413 (owner decision 2026-11-24): the whole story is the free story map with its own
        // panels; no board inspector beside it.
        <div className="sb-edit" data-board="edit" data-flow-whole="">
          <div className="sb-edit-main" data-story-scroll="board">
            {page}
          </div>
        </div>
      ) : edit ? (
        <div className="sb-edit" data-board="edit">
          <div className="sb-edit-main" data-story-scroll="board">
            {page}
          </div>
          {onFlow && flowStudio && flowRow ? (
            <FlowInspector
              edit={edit}
              rows={rows}
              row={flowRow}
              studio={flowStudio}
              inspect={inspect}
              onJump={jump}
            />
          ) : (
            <BoardInspector
              edit={edit}
              rows={rows}
              tab={tab}
              selection={inspected ? selection : null}
              scene={inspected}
              onClose={() => setSelection(null)}
              onJump={jump}
            />
          )}
        </div>
      ) : (
        // Reading scrolls the same way Edit does: the page's own scroller, which also lets a
        // return from the reader land where the page was (story-launch, data-story-scroll).
        <div className="sb-read" data-story-scroll="board">
          {page}
        </div>
      )}
    </TooltipProvider>
  );
}

/**
 * DG-413, the Flow tab's inspector in Edit: it follows the canvas's selection. Nothing (or a
 * section, or a line that is only the route's order): the route. A scene: the board's scene
 * inspector, with Stop / Optional / Off for this route. A link: its kind, label and ends.
 */
function FlowInspector({
  edit,
  rows,
  row,
  studio,
  inspect,
  onJump,
}: {
  edit: StorylinePageEdit;
  rows: readonly RouteRow[];
  row: RouteRow;
  studio: StudioContext;
  inspect(at: BoardSelection | null): InspectedScene | null;
  onJump(routeId: string): void;
}) {
  const mode = flowInspectorMode(studio.model, studio.selection);
  const close = () => studio.select(null);
  const shared = { edit, rows, tab: "flow" as const, onClose: close, onJump };
  if (mode === "scene" && studio.selection) {
    const key = studio.selection as SceneKey;
    const at: BoardSelection = {
      route: row.frames.some((frame) => frame.key === key) ? row.id : null,
      key,
    };
    const scene = inspect(at);
    if (scene)
      return <BoardInspector {...shared} selection={at} scene={scene} />;
  }
  const view =
    mode === "link" ? connectionView(studio.model, studio.selection) : null;
  return (
    <BoardInspector
      {...shared}
      selection={null}
      scene={null}
      flow={
        view
          ? {
              mode: "link",
              view: (
                <FlowLinkInspector
                  key={view.connection.id}
                  studio={studio}
                  view={view}
                  stops={row.frames.map((frame) => frame.key)}
                  onClose={close}
                />
              ),
            }
          : {
              mode: "route",
              view: <FlowRouteInspector key={row.id} edit={edit} row={row} />,
            }
      }
    />
  );
}

const reducedMotion = () =>
  Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/**
 * DG-411: the dashed tile that ends a Scenes-tab group in Edit (target-07). An owned section's
 * group adds into that section; the unsectioned group adds a scene on no section; the off-route
 * group and a shared section's group take none.
 */
function GroupAddTile({
  edit,
  group,
}: {
  edit: StorylinePageEdit;
  group: SceneGroup;
}) {
  if (group.unused) return null;
  const section = edit.sectionOfGroup(group);
  if (section === null && group.title !== L.ungrouped) return null;
  const label = E.addSceneToGroup(group.title);
  return (
    <li className="sb-card sb-add">
      <Tip label={label}>
        <button
          type="button"
          className="sb-frame sb-addf"
          data-board-action="add-scene-to-group"
          {...(section === null ? {} : { "data-section": section })}
          aria-label={label}
          onClick={() =>
            section === null
              ? edit.onAddScene()
              : edit.onAddSceneToSection(section)
          }
        >
          <Plus aria-hidden />
        </button>
      </Tip>
    </li>
  );
}

/** One write per drop or nudge, through the DG-363 paths. */
function run(edit: StorylinePageEdit, plan: DropPlan | null) {
  if (!plan) return;
  if (plan.kind === "move")
    edit.onMoves([{ route: plan.route, stop: plan.stop, to: plan.to }]);
  else edit.onVisibility(plan.key, plan.route, "stop", plan.at);
}

function Picture({
  sceneKey,
  frame,
  picture,
}: {
  sceneKey: SceneKey;
  frame: { title: string; type: RouteFrame["type"]; restricted: boolean };
  picture: ScenePicture | undefined;
}) {
  return (
    <ScenePreview
      scene={{
        key: sceneKey,
        title: frame.restricted ? null : frame.title,
        type: frame.type,
      }}
      {...(picture ? { picture } : {})}
      width={PICTURE_WIDTH}
    />
  );
}

/**
 * What a row calls back into the page. Held in one ref the page refreshes on every render, so a
 * row and its frames can be memoised on their own data: a selection, a toggle or a tab change
 * re-renders only the rows and frames whose own state changed.
 */
interface BoardApi {
  onPlay(route: string): void;
  onFrame(route: string, key: SceneKey): void;
  onDetour(route: string, frame: RouteFrame, index: number): void;
  onToggle(key: string): void;
  readonly edit: RowEditApi | null;
}

/** Edit: the line as arrange surface, the name and audience in place. */
interface RowEditApi {
  readonly actions: StorylinePageEdit;
  /** A drag is under way (from any row). */
  readonly drag: { route: string; key: SceneKey } | null;
  onRenamed(): void;
  onSelect(route: string, key: SceneKey): void;
  onDragStart(route: string, key: SceneKey): void;
  onDragOver(route: string, before: SceneKey | null): void;
  onDrop(route: string, before: SceneKey | null): void;
  onDragEnd(): void;
}

type ApiRef = { readonly current: BoardApi };

interface RouteRowViewProps {
  readonly row: RouteRow;
  readonly picture: ScenePicture | undefined;
  readonly open: ReadonlySet<string>;
  readonly scrolled: Map<string, number>;
  readonly api: ApiRef;
  readonly editing: boolean;
  /** Edit: the scene selected on this route. */
  readonly selected: SceneKey | null;
  /** A route just made: its name opens for typing. */
  readonly renaming: boolean;
  /** A drag from this route: the scene being dragged. */
  readonly dragKey: SceneKey | null;
  /** A drag over this route: before which scene it drops (null: at the end). */
  readonly dropBefore: SceneKey | null | undefined;
  readonly canAddRoute: boolean;
}

const GAP = 24;

/** README, measured values: frames in view by the line's width (4.2 above 1000, and so on). */
const perView = (width: number) =>
  width > 1000 ? 4.2 : width > 700 ? 3.2 : width > 440 ? 2.2 : 1.25;
/** Pictures drawn on a line before it is measured: the first page and the next. */
const firstReach = () =>
  typeof window === "undefined"
    ? Infinity
    : Math.ceil(perView(window.innerWidth)) + 1;

const sameOpen = (
  row: RouteRow,
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
) =>
  a === b ||
  row.frames.every(
    (frame) =>
      a.has(`${row.id}:${frame.key}`) === b.has(`${row.id}:${frame.key}`),
  );

const RouteRowView = memo(
  function RouteRowView({
    row,
    picture,
    open,
    scrolled,
    api,
    editing,
    selected,
    renaming,
    dragKey,
    dropBefore,
    canAddRoute,
  }: RouteRowViewProps) {
    const strip = useRef<HTMLDivElement>(null);
    // Only the frames in view and the next page draw their picture (README, measured values);
    // the rest keep their frame, so nothing moves when they draw.
    const [reach, setReach] = useState(firstReach);
    const onReach = useCallback(
      (next: number) => setReach((now) => (next > now ? next : now)),
      [],
    );
    const showPager = useRef<((next: Pager) => void) | null>(null);
    const count = row.frames.length;
    // Runs after the pager's own layout effect and after the strip's ref is set.
    useLayoutEffect(() => {
      const el = strip.current;
      if (!el) return;
      const kept = scrolled.get(row.id);
      if (kept) el.scrollLeft = kept;
      let frame = 0;
      const measure = () => {
        frame = 0;
        const cell = el.querySelector<HTMLElement>("[data-board-cell]");
        const pitch = cell ? cell.offsetWidth + GAP : 0;
        const next = linePager({
          scrollLeft: el.scrollLeft,
          clientWidth: el.clientWidth - GAP,
          scrollWidth: el.scrollWidth - GAP,
          pitch,
          count,
        });
        showPager.current?.(next);
        onReach(pitch > 0 ? next.last + 2 : count);
      };
      const onScroll = () => {
        scrolled.set(row.id, el.scrollLeft);
        if (!frame) frame = requestAnimationFrame(measure);
      };
      // The first callback comes after layout and before paint: no forced layout, no flash.
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      el.addEventListener("scroll", onScroll, { passive: true });
      return () => {
        observer.disconnect();
        el.removeEventListener("scroll", onScroll);
        if (frame) cancelAnimationFrame(frame);
      };
    }, [row.id, scrolled, count, onReach]);
    const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(event.key)) return;
      const frames = [
        ...(strip.current?.querySelectorAll<HTMLElement>(
          "[data-board-frame]",
        ) ?? []),
      ];
      const at = frames.indexOf(document.activeElement as HTMLElement);
      if (at < 0) return;
      // Edit: Alt with an arrow moves the focused scene one place along its line.
      const edit = api.current.edit;
      if (edit && event.altKey && event.key.startsWith("Arrow")) {
        const key = row.frames[at]?.key;
        if (!key) return;
        event.preventDefault();
        run(
          edit.actions,
          nudgePlan(row, key, event.key === "ArrowRight" ? 1 : -1),
        );
        return;
      }
      const to =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? frames.length - 1
            : Math.max(
                0,
                Math.min(
                  frames.length - 1,
                  at + (event.key === "ArrowRight" ? 1 : -1),
                ),
              );
      event.preventDefault();
      // A frame past the drawn ones (End) is drawn before it takes the focus, so the focus is
      // not lost when it draws.
      if (to >= reach) flushSync(() => onReach(to + 1));
      const target =
        strip.current?.querySelectorAll<HTMLElement>("[data-board-frame]")[to];
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    // Tab onto a control of a frame further along (a detour toggle, in Edit its tools): the frame
    // draws in full first and the focus moves onto the drawn control, so it is never lost. The
    // drawing waits for a microtask: focus also arrives from React's own effects (coming back to
    // the story page focuses the card of the scene just read, explore.tsx), where a synchronous
    // flush is refused ("flushSync was called from inside a lifecycle method"); a microtask still
    // runs before the browser paints.
    const onFocusFar = (event: React.FocusEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const cell = target.closest<HTMLElement>("[data-board-cell]");
      const cells = [
        ...(strip.current?.querySelectorAll<HTMLElement>(
          ":scope > ol > [data-board-cell]",
        ) ?? []),
      ];
      const at = cell ? cells.indexOf(cell) : -1;
      if (at < reach) return;
      const mark = [...target.attributes].find((a) =>
        a.name.startsWith("data-board-"),
      );
      queueMicrotask(() => {
        flushSync(() => onReach(at + 2));
        if (target.isConnected || !mark) return;
        const selector = mark.value
          ? `[${mark.name}="${CSS.escape(mark.value)}"]`
          : `[${mark.name}]`;
        strip.current
          ?.querySelectorAll<HTMLElement>(":scope > ol > [data-board-cell]")
          [at]?.querySelector<HTMLElement>(selector)
          ?.focus();
      });
    };
    const playLabel = L.play(row.title);
    const more = (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="size-7"
        aria-label={L.moreFor(row.title)}
        data-board-action="more"
        disabled={!editing}
      >
        <Ellipsis aria-hidden />
      </Button>
    );
    const lastFrame = row.frames[row.frames.length - 1] ?? null;
    const actions = editing ? api.current.edit?.actions : undefined;
    return (
      <section
        className="sb-row"
        data-board-route={row.id}
        aria-labelledby={`sb-n-${row.id}`}
        {...(row.main ? { "data-main": "" } : {})}
      >
        <div className="sb-rh">
          <Tip
            label={row.main && !editing ? `${playLabel}  P` : playLabel}
            side="top"
          >
            <Button
              type="button"
              variant={row.main && !editing ? "default" : "secondary"}
              size="icon"
              className="size-8"
              aria-label={playLabel}
              data-board-action="play"
              data-route={row.id}
              {...(row.main
                ? {
                    "data-explore": "start",
                    "data-story-action": "play",
                    ...(editing ? {} : { "aria-keyshortcuts": "P" }),
                  }
                : {})}
              onClick={() => api.current.onPlay(row.id)}
            >
              <Play className="size-3 fill-current" aria-hidden />
            </Button>
          </Tip>
          {editing ? (
            <InPlace
              as="h3"
              className="sb-rn"
              value={row.named ? row.title : ""}
              shown={<span id={`sb-n-${row.id}`}>{row.title}</span>}
              prompt={E.routePrompt}
              label={E.routeName}
              slot={`route-name:${row.id}`}
              open={renaming}
              onOpened={() => api.current.edit?.onRenamed()}
              onCommit={(next) => {
                if (next) api.current.edit?.actions.onRenameRoute(row.id, next);
              }}
            />
          ) : (
            <h3 className="sb-rn" id={`sb-n-${row.id}`}>
              {row.title}
            </h3>
          )}
          {row.main ? <span className="sb-tag">{L.main}</span> : null}
          {editing ? (
            <span className="sb-meta" data-board="meta">
              <InPlace
                as="span"
                className="sb-aud"
                value={row.audience ?? ""}
                shown={row.audience ? audienceLine(row.audience) : null}
                prompt={E.audiencePrompt}
                label={E.audience}
                slot={`route-audience:${row.id}`}
                onCommit={(next) =>
                  api.current.edit?.actions.onRouteAudience(
                    row.id,
                    next || null,
                  )
                }
              />
              {` · ${routeMeta({ ...row, audience: null })}`}
            </span>
          ) : (
            <span className="sb-meta" data-board="meta">
              {routeMeta(row)}
            </span>
          )}
          <span className="sb-spacer" />
          <RowPager strip={strip} title={row.title} show={showPager} />
          {/* Owner ruling 2026-11-22: Present, Rehearse and Download PDF are not on a route row
              (Export and More in the document bar, Presenter inside the player). The route's own
              actions are not designed yet (README, "Not designed here"); in Edit it keeps the
              existing route actions of the DG-363 page so none is lost. */}
          {actions ? (
            <DropdownMenu>
              <Tip label={L.more} side="left">
                <DropdownMenuTrigger asChild>{more}</DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-board-menu="main"
                  disabled={row.main}
                  onSelect={() => api.current.edit?.actions.onMainRoute(row.id)}
                >
                  {PAGE_EDIT_LABELS.makeMain}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-board-menu="copy"
                  disabled={!canAddRoute}
                  onSelect={() => api.current.edit?.actions.onNewRoute(row.id)}
                >
                  {PAGE_EDIT_LABELS.copyOf(row.title)}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-board-menu="delete"
                  disabled={row.main}
                  className="text-destructive focus:text-destructive"
                  onSelect={() =>
                    api.current.edit?.actions.onDeleteRoute(row.id)
                  }
                >
                  {PAGE_EDIT_LABELS.deleteRoute}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            // Reading: the route's own actions are not designed yet, so its More stays disabled
            // and needs no menu behind it.
            <Tip label={L.more} side="left">
              {more}
            </Tip>
          )}
        </div>
        <div className="sb-line">
          <div
            ref={strip}
            className="sb-strip"
            data-board-strip={row.id}
            onKeyDown={onKeyDown}
            onFocusCapture={onFocusFar}
          >
            <ol className="sb-grid" aria-label={row.title}>
              {row.frames.map((frame, index) => {
                const key = `${row.id}:${frame.key}`;
                return (
                  <FrameCell
                    key={`${frame.key}-${index}`}
                    routeId={row.id}
                    routeTitle={row.title}
                    frames={row.frames}
                    index={index}
                    picture={picture}
                    near={index < reach}
                    isOpen={open.has(key)}
                    editing={editing}
                    selected={selected === frame.key}
                    dragged={dragKey === frame.key}
                    dropHere={dropBefore === frame.key}
                    strip={strip}
                    api={api}
                  />
                );
              })}
              {editing ? (
                <li
                  className="sb-cell sb-add"
                  {...(dropBefore === null ? { "data-drop": "" } : {})}
                  onDragOver={(event) => {
                    if (!api.current.edit?.drag) return;
                    event.preventDefault();
                    api.current.edit.onDragOver(row.id, null);
                  }}
                  onDrop={(event) => {
                    if (!api.current.edit?.drag) return;
                    event.preventDefault();
                    api.current.edit.onDrop(row.id, null);
                  }}
                >
                  <button
                    type="button"
                    className="sb-frame sb-addf"
                    data-board-action="add-scene"
                    data-route={row.id}
                    aria-label={E.addSceneTo(row.title)}
                    onClick={() =>
                      api.current.edit?.actions.onInsert(
                        lastFrame ? lastFrame.column + 1 : 0,
                        row.id,
                      )
                    }
                  >
                    <Plus aria-hidden />
                    <span>{E.addScene}</span>
                  </button>
                </li>
              ) : null}
            </ol>
          </div>
        </div>
      </section>
    );
  },
  (a, b) => {
    for (const k of Object.keys(b) as (keyof RouteRowViewProps)[])
      if (k !== "open" && a[k] !== b[k]) return false;
    return sameOpen(b.row, a.open, b.open);
  },
);

type Pager = ReturnType<typeof linePager>;
const samePager = (a: Pager | null, b: Pager) =>
  a !== null &&
  a.fits === b.fits &&
  a.first === b.first &&
  a.last === b.last &&
  a.atStart === b.atStart &&
  a.atEnd === b.atEnd &&
  a.step === b.step;

/**
 * Target-06: a hovered or selected frame's More, beside its pencil. It holds the scene actions
 * the DG-363 page's scene menu had that have no other entry on the page (ui-controls: one entry
 * per action): duplicate with animation (a slide's), cover, earlier and later. Plain Duplicate,
 * Delete and detours are the inspector header's icons.
 */
function FrameMore({
  sceneKey,
  title,
  slide,
  api,
}: {
  sceneKey: SceneKey;
  title: string;
  slide: boolean;
  api: ApiRef;
}) {
  if (!api.current.edit) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label={SCENE_PANEL_LABELS.actions(title)}
          data-board-action="frame-more"
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <FrameMoreItems sceneKey={sceneKey} slide={slide} api={api} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Rendered as the menu opens, so it reads the edit state of that moment (the cell is memoised). */
function FrameMoreItems({
  sceneKey,
  slide,
  api,
}: {
  sceneKey: SceneKey;
  slide: boolean;
  api: ApiRef;
}) {
  const edit = api.current.edit?.actions;
  if (!edit) return null;
  const cover = edit.cover === sceneKey;
  return (
    <>
      {slide ? (
        <DropdownMenuItem
          data-board-menu="duplicate-animate"
          onSelect={() => edit.onDuplicate(sceneKey, true)}
        >
          <Sparkles aria-hidden />
          {SCENE_PANEL_LABELS.duplicateAnimate}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        data-board-menu={cover ? "cover-default" : "cover"}
        onSelect={() => edit.onCover(cover ? null : sceneKey)}
      >
        <ImageIcon aria-hidden />
        {cover ? SCENE_PANEL_LABELS.uncover : SCENE_PANEL_LABELS.cover}
      </DropdownMenuItem>
      {edit.onMakeShared ? (
        <DropdownMenuItem
          data-board-menu="make-shared"
          onSelect={() => edit.onMakeShared?.(sceneKey)}
        >
          <Layers aria-hidden />
          {SCENE_PANEL_LABELS.makeShared}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        data-board-menu="earlier"
        disabled={!edit.canMove(sceneKey, -1)}
        onSelect={() => edit.onMove(sceneKey, -1)}
      >
        <ArrowLeft aria-hidden />
        {PAGE_EDIT_LABELS.earlier}
      </DropdownMenuItem>
      <DropdownMenuItem
        data-board-menu="later"
        disabled={!edit.canMove(sceneKey, 1)}
        onSelect={() => edit.onMove(sceneKey, 1)}
      >
        <ArrowRight aria-hidden />
        {PAGE_EDIT_LABELS.later}
      </DropdownMenuItem>
    </>
  );
}

/**
 * The row's range and earlier/later buttons. It measures its line after layout (a resize or a
 * scroll), never during a render, and re-renders only itself; it also tells the row how far
 * along the line pictures are needed (the frames in view and the next page).
 */
function RowPager({
  strip,
  title,
  show,
}: {
  strip: { readonly current: HTMLDivElement | null };
  title: string;
  show: { current: ((next: Pager) => void) | null };
}) {
  const [pager, setPager] = useState<Pager | null>(null);
  useLayoutEffect(() => {
    // The row measures its strip; the new range paints with the frame that changed it.
    show.current = (next) =>
      flushSync(() => setPager((now) => (samePager(now, next) ? now : next)));
    return () => {
      show.current = null;
    };
  }, [show]);
  const page = (direction: -1 | 1) => {
    const el = strip.current;
    if (!el || !pager) return;
    el.scrollBy({
      left: direction * pager.step,
      behavior: reducedMotion() ? "auto" : "smooth",
    });
  };
  return (
    <div className="sb-pager" data-board-pager hidden={!pager || pager.fits}>
      <span data-board-range>{pager?.label}</span>
      <Tip label={L.earlier}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label={L.earlierOf(title)}
          data-board-page="-1"
          disabled={!pager || pager.atStart}
          onClick={() => page(-1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
      </Tip>
      <Tip label={L.later}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label={L.laterOf(title)}
          data-board-page="1"
          disabled={!pager || pager.atEnd}
          onClick={() => page(1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </Tip>
    </div>
  );
}

interface FrameCellProps {
  readonly routeId: string;
  readonly routeTitle: string;
  readonly frames: readonly RouteFrame[];
  readonly index: number;
  readonly picture: ScenePicture | undefined;
  /**
   * In view or on the next page: draws its picture and its "Play from here" tooltip. A frame
   * further along keeps its size and draws them once the line scrolls near it.
   */
  readonly near: boolean;
  readonly isOpen: boolean;
  readonly editing: boolean;
  readonly selected: boolean;
  readonly dragged: boolean;
  readonly dropHere: boolean;
  readonly strip: { readonly current: HTMLDivElement | null };
  readonly api: ApiRef;
}

/** One scene on a route's line: frame, station, caption and its detours. */
const FrameCell = memo(function FrameCell({
  routeId,
  routeTitle,
  frames,
  index,
  picture,
  near,
  isOpen,
  editing,
  selected,
  dragged,
  dropHere,
  strip,
  api,
}: FrameCellProps) {
  const frame = frames[index]!;
  const key = `${routeId}:${frame.key}`;
  const last = index === frames.length - 1;
  /** Before which scene a drag over this cell drops: its left half before it, else after it. */
  const beforeOf = (event: React.DragEvent<HTMLElement>): SceneKey | null => {
    const box = event.currentTarget.getBoundingClientRect();
    const after = event.clientX > box.left + box.width / 2;
    return after
      ? (frames[index + 1]?.key ?? null)
      : (frames[index]?.key ?? null);
  };
  const tip = (label: string, control: ReactElement) => (
    <Tip label={label}>{control}</Tip>
  );
  // A frame's detours draw their pictures once the list has been opened: closed, they are not seen.
  const [opened, setOpened] = useState(isOpen);
  if (isOpen && !opened) setOpened(true);
  const toggle = (
    <button
      type="button"
      className="sb-dt"
      data-board-detours={key}
      aria-expanded={isOpen}
      aria-label={L.detours(frame.detours.length)}
      onClick={() => api.current.onToggle(key)}
    >
      <GitBranch aria-hidden />
      {frame.detours.length}
      <ChevronDown aria-hidden />
    </button>
  );
  const frameLabel = L.frame(
    routeTitle,
    frame.number,
    frames.length,
    frame.title,
  );
  const button = (
    <button
      type="button"
      className="sb-frame"
      data-board-frame
      data-explore="scene"
      data-scene={frame.key}
      data-route={routeId}
      aria-label={frameLabel}
      {...(editing
        ? {
            "aria-pressed": selected,
            draggable: true,
            onDragStart: (event: React.DragEvent) => {
              event.dataTransfer.setData("text/plain", frame.key);
              event.dataTransfer.effectAllowed = "copyMove";
              api.current.edit?.onDragStart(routeId, frame.key);
            },
            onDragEnd: () => api.current.edit?.onDragEnd(),
            onDoubleClick: () =>
              api.current.edit?.actions.onEditScene(frame.key),
          }
        : {})}
      tabIndex={index === 0 ? 0 : -1}
      onFocus={(event) => {
        // One tab stop per line: arrows move between its frames.
        for (const other of strip.current?.querySelectorAll<HTMLElement>(
          "[data-board-frame]",
        ) ?? [])
          other.tabIndex = other === event.currentTarget ? 0 : -1;
      }}
      onClick={() =>
        editing
          ? api.current.edit?.onSelect(routeId, frame.key)
          : api.current.onFrame(routeId, frame.key)
      }
    >
      {near ? (
        <Picture sceneKey={frame.key} frame={frame} picture={picture} />
      ) : (
        <span
          data-slot="explore-scene-preview"
          aria-hidden="true"
          className="sb-unpictured"
        />
      )}
      {editing ? null : <span className="sb-pill" aria-hidden />}
    </button>
  );
  return (
    <li
      className="sb-cell"
      data-board-cell={frame.key}
      {...(index === 0 ? { "data-first": "" } : {})}
      {...(last ? { "data-last": "" } : {})}
      {...(frame.optional ? { "data-optional": "" } : {})}
      {...(selected ? { "data-selected": "" } : {})}
      {...(dragged ? { "data-dragging": "" } : {})}
      {...(dropHere ? { "data-drop": "" } : {})}
      {...(editing
        ? {
            onDragOver: (event: React.DragEvent<HTMLLIElement>) => {
              const drag = api.current.edit?.drag;
              if (!drag) return;
              event.preventDefault();
              event.dataTransfer.dropEffect =
                drag.route === routeId ? "move" : "copy";
              api.current.edit?.onDragOver(routeId, beforeOf(event));
            },
            onDrop: (event: React.DragEvent<HTMLLIElement>) => {
              if (!api.current.edit?.drag) return;
              event.preventDefault();
              api.current.edit.onDrop(routeId, beforeOf(event));
            },
          }
        : {})}
    >
      <div className="sb-fw">
        {editing ? button : tip(L.playFrom, button)}
        {editing ? (
          <div className="sb-tools">
            {tip(
              editSceneLabel(frame.type, frame.linked),
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7"
                aria-label={editSceneLabel(frame.type, frame.linked)}
                data-board-action="frame-edit"
                onClick={() => api.current.edit?.actions.onEditScene(frame.key)}
              >
                <Pencil aria-hidden />
              </Button>,
            )}
            <FrameMore
              sceneKey={frame.key}
              title={frame.title}
              slide={frame.type === "slide"}
              api={api}
            />
          </div>
        ) : null}
      </div>
      <div className="sb-rail">
        <span className="sb-st" aria-hidden>
          {frame.number}
        </span>
        {last && !editing ? <i className="sb-end" aria-hidden /> : null}
        {editing && !last
          ? tip(
              E.addAfter(frame.title),
              <button
                type="button"
                className="sb-ins"
                aria-label={E.addAfter(frame.title)}
                data-board-action="insert"
                data-after={frame.key}
                onClick={() =>
                  api.current.edit?.actions.onInsert(frame.column + 1, routeId)
                }
              >
                <Plus aria-hidden />
              </button>,
            )
          : null}
      </div>
      <h4 className="sb-cap">{frame.title}</h4>
      {frame.kind ? <p className="sb-kind">{frame.kind}</p> : null}
      {frame.detours.length ? (
        <>
          <i className="sb-drop" aria-hidden />
          <div className="sb-det" data-open={isOpen ? "true" : "false"}>
            <span className="sb-dtw">
              {tip(L.detours(frame.detours.length), toggle)}
            </span>
            <div className="sb-bw">
              <ul className="sb-branch" aria-hidden={!isOpen}>
                {frame.detours.map((item, at) => (
                  <li key={item.detour.connection}>
                    <button
                      type="button"
                      className="sb-frame"
                      data-board-detour={item.key}
                      aria-label={L.detourFrame(item.title)}
                      tabIndex={isOpen ? 0 : -1}
                      disabled={item.restricted}
                      onClick={() => api.current.onDetour(routeId, frame, at)}
                    >
                      {near && opened ? (
                        <Picture
                          sceneKey={item.key}
                          frame={item}
                          picture={picture}
                        />
                      ) : (
                        <span
                          data-slot="explore-scene-preview"
                          aria-hidden="true"
                          className="sb-unpictured"
                        />
                      )}
                    </button>
                    <span>
                      <b>{item.title}</b>
                      {item.kind ? <small>{item.kind}</small> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      ) : null}
    </li>
  );
});
