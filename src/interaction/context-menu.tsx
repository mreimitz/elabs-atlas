/**
 * DG-206 — Atlas's right-click menu for the diagram canvas (a document's visual editor has its
 * own, `document-context-menu.tsx`). One brand-ui `ContextMenu` around the canvas, the same look as the
 * item and folder menus (DG-187), with the target's label in the header and the registered
 * actions below it in groups (`context-actions.ts`).
 *
 * - Layers: the menu is a Radix layer, which the Escape contract (`shell/layer-stack.ts`) already
 *   lets close alone; the kept marquee is an app layer of its own (`area-marquee.tsx`).
 * - Opening: a right-click; the Menu key or Shift+F10 on a focused node or flow (or the selected
 *   element); and the end of a right-button drag on the empty sheet, which draws the "Area".
 *   macOS sends `contextmenu` when the button goes down, other systems when it comes up: a
 *   right press is therefore held back until its release, then the menu opens at that point.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  toast,
} from "@elabs-ai/components-ui";
import { copyLink } from "../io/document-controls";
import { toHash } from "../routes/use-hash";
import { contextEntry } from "../shell/diagram-tools"; // DG-164 S4
import { diagramStore } from "../state/diagram-store";
import {
  AreaMarquee,
  areaMarqueeActions,
  clientToSheet,
  rectBetween,
} from "./area-marquee";
import {
  contextActionsFor,
  registerContextAction,
  type ContextActionGroup,
} from "./context-actions";
import {
  AREA_LABEL,
  resolveDiagramTarget,
  zoneAtPoint,
  type ContextTarget,
} from "./context-targets";
import { ContextMenuEntries } from "./context-menu-entries";
// DG-286: registers Edit…, Edit diagram… and Delete… (the edit group) and draws their dialogs.
import { ElementEditHost } from "./element-edit-modal";
import { lookupElement } from "./element-lookup";
import { useFocusOnOpen } from "./use-focus-on-open";

/** DG-164 S4: the entries' own names are in the diagram's tool table (`diagram-tools.ts`). */
export const CONTEXT_LABELS = {
  copied: "Link copied",
  copiedDetail: "It opens this diagram with the element selected.",
  copyFailed: "Could not copy the link",
  copyFailedDetail: "Your browser did not allow access to the clipboard.",
} as const;

// The canvas's two actions; a document's are in `document-context-menu.tsx` (a document target
// carries its editor's `surface`). The comment items register theirs the same way.
registerContextAction({
  ...contextEntry("mark-area"),
  group: "comment",
  when: (target) => target.surface === undefined,
  run: () => areaMarqueeActions.arm(),
});
registerContextAction({
  ...contextEntry("copy-link"),
  group: "link",
  when: (target) => target.surface === undefined && target.id !== undefined,
  run: (target) => void copyLinkTo(target),
});

async function copyLinkTo(target: ContextTarget): Promise<void> {
  const { path, drawn } = diagramStore.get();
  if (target.id === undefined || path === null) return;
  const url = `${window.location.origin}${window.location.pathname}${toHash({
    kind: "doc",
    path,
    focus: target.id,
  })}`;
  try {
    await copyLink(url, drawn.spec?.title);
    toast.success(CONTEXT_LABELS.copied, {
      description: CONTEXT_LABELS.copiedDetail,
    });
  } catch {
    toast.error(CONTEXT_LABELS.copyFailed, {
      description: CONTEXT_LABELS.copyFailedDetail,
    });
  }
}

/** The element a right-click is on; the empty sheet inside a (passive) zone is that zone. */
function hitElement(event: ReactMouseEvent<HTMLElement>): Element | null {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest(".react-flow__pane") || target.closest(ELEMENT))
    return target;
  return (
    zoneAtPoint(event.currentTarget, event.clientX, event.clientY) ?? target
  );
}

/** A node or a flow: not the empty sheet, wherever the pane lies. */
const ELEMENT =
  ".react-flow__node[data-id], .react-flow__edge[data-id], [data-edge-id]";

const DRAG_THRESHOLD = 4;
/** A `contextmenu` this soon after a drag ended is the browser's own: the Area menu is open. */
const AFTER_DRAG_MS = 250;

interface Press {
  button: number;
  x: number;
  y: number;
  /** Where a rectangle can be drawn from (the empty sheet), and in which viewport. */
  draw: { viewport: HTMLElement; from: { x: number; y: number } } | null;
  moved: boolean;
  /** The browser's `contextmenu` came during the press and was held back. */
  held: boolean;
}

/** The empty sheet's pane under a pointer event, and the viewport beside it. */
function sheetPane(target: EventTarget | null): HTMLElement | null {
  const element = target instanceof Element ? target : null;
  if (element?.closest(ELEMENT)) return null;
  const pane = element?.closest<HTMLElement>(".react-flow__pane") ?? null;
  const root = pane?.closest<HTMLElement>(".react-flow") ?? null;
  return root?.querySelector<HTMLElement>(".react-flow__viewport") ?? null;
}

function insideMarquee(x: number, y: number): boolean {
  const box = document
    .querySelector('[data-slot="area-marquee"]')
    ?.getBoundingClientRect();
  return (
    box !== undefined &&
    x >= box.left &&
    x <= box.right &&
    y >= box.top &&
    y <= box.bottom
  );
}

/**
 * A flow's label shows a hover card; with the menu open it would be a second layer, and the first
 * Escape would close the card instead of the menu. A right press on the label ends the hover, so
 * the card closes (or never opens) and the menu is the only layer.
 */
function dismissHoverCard(target: EventTarget | null): void {
  const label =
    target instanceof Element
      ? target.closest('[data-slot="edge-label-cluster-text"]')
      : null;
  label?.dispatchEvent(
    new PointerEvent("pointerout", {
      bubbles: true,
      relatedTarget: document.body,
    }),
  );
}

/** Wraps the canvas: right-click, Menu key / Shift+F10 and the marquee drag open the menu. */
export function CanvasContextMenu({ children }: { children: ReactNode }) {
  useFocusOnOpen();
  const frame = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<ContextTarget | null>(null);
  const [groups, setGroups] = useState<ContextActionGroup[]>([]);
  const press = useRef<Press | null>(null);
  const lastDrag = useRef(0);
  /** A `contextmenu` this component sent itself: let Radix take it. */
  const own = useRef<ContextTarget | "resolve" | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  /** Opens the menu at a client point as if the browser had sent `contextmenu` there. */
  const openAt = useCallback(
    (
      on: Element | null,
      x: number,
      y: number,
      forced: ContextTarget | "resolve",
    ) => {
      const element = on ?? frame.current;
      if (!element) return;
      own.current = forced;
      element.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: x,
          clientY: y,
        }),
      );
      own.current = null;
    },
    [],
  );

  useEffect(() => {
    const root = frame.current;
    if (!root) return;
    const down = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const armedDraw = event.button === 0 && areaMarqueeActions.isArmed();
      if (event.button !== 2 && !armedDraw) return;
      if (event.button === 2) dismissHoverCard(event.target);
      const viewport = sheetPane(event.target);
      const draw =
        viewport && !insideMarquee(event.clientX, event.clientY)
          ? {
              viewport,
              from: clientToSheet(viewport, event.clientX, event.clientY),
            }
          : null;
      if (armedDraw) {
        if (!draw) return;
        // Drawing takes the drag from the canvas's own pan.
        event.stopPropagation();
        event.preventDefault();
      }
      press.current = {
        button: event.button,
        x: event.clientX,
        y: event.clientY,
        draw,
        moved: false,
        held: false,
      };
    };
    const move = (event: PointerEvent) => {
      const current = press.current;
      if (!current?.draw) return;
      if (
        !current.moved &&
        Math.hypot(event.clientX - current.x, event.clientY - current.y) <
          DRAG_THRESHOLD
      )
        return;
      current.moved = true;
      areaMarqueeActions.preview(
        rectBetween(
          current.draw.from,
          clientToSheet(current.draw.viewport, event.clientX, event.clientY),
        ),
        current.draw.viewport,
      );
    };
    const up = (event: PointerEvent) => {
      const current = press.current;
      if (!current || event.button !== current.button) return;
      press.current = null;
      if (current.moved && current.draw) {
        const area = rectBetween(
          current.draw.from,
          clientToSheet(current.draw.viewport, event.clientX, event.clientY),
        );
        areaMarqueeActions.set(area, current.draw.viewport);
        lastDrag.current = performance.now();
        openAt(
          document.elementFromPoint(event.clientX, event.clientY),
          event.clientX,
          event.clientY,
          { kind: "area", label: AREA_LABEL, area },
        );
      } else if (current.held) {
        openAt(
          document.elementFromPoint(event.clientX, event.clientY),
          event.clientX,
          event.clientY,
          "resolve",
        );
      } else if (current.button === 0) areaMarqueeActions.disarm();
    };
    // A right press is still down (macOS) or a drag just ended: the menu opens on release. The
    // event is stopped here, before React and Radix hear it, or Radix would open at the press.
    const hold = (event: MouseEvent) => {
      if (own.current !== null) return;
      const current = press.current;
      if (
        (current && current.button === 2) ||
        performance.now() - lastDrag.current < AFTER_DRAG_MS
      ) {
        if (current) current.held = true;
        event.preventDefault();
        event.stopPropagation();
      }
    };
    root.addEventListener("contextmenu", hold, true);
    root.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      root.removeEventListener("contextmenu", hold, true);
      root.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [openAt]);

  const onContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    const forced = own.current;
    const next =
      forced !== null && forced !== "resolve"
        ? forced
        : insideMarquee(event.clientX, event.clientY) &&
            areaMarqueeActions.current().area
          ? ({
              kind: "area",
              label: AREA_LABEL,
              area: areaMarqueeActions.current().area!,
            } satisfies ContextTarget)
          : resolveDiagramTarget(hitElement(event), lookupElement);
    const available = contextActionsFor(next);
    if (available.length === 0) {
      event.preventDefault();
      return;
    }
    // DG-286: Add node here… places the node where the menu opened.
    setTarget({ ...next, at: { x: event.clientX, y: event.clientY } });
    setGroups(available);
  };

  /** Menu key and Shift+F10: the menu of the focused node or flow, else the selected one. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    if (!(
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey)
    ))
      return;
    const source = event.target instanceof HTMLElement ? event.target : null;
    if (source?.closest("input, textarea, select, [contenteditable]")) return;
    const selected = diagramStore.get().selectedId;
    const element =
      source?.closest<HTMLElement>(
        ".react-flow__node[data-id], .react-flow__edge[data-id]",
      ) ??
      (selected
        ? frame.current?.querySelector<HTMLElement>(
            `.react-flow__node[data-id="${CSS.escape(selected)}"], .react-flow__edge[data-id="${CSS.escape(selected)}"]`,
          )
        : null) ??
      source;
    if (!element) return;
    event.preventDefault();
    opener.current = source;
    const box = element.getBoundingClientRect();
    openAt(
      element,
      box.left + Math.min(box.width / 2, 24),
      box.bottom,
      "resolve",
    );
  };

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={frame}
            data-slot="canvas-context-trigger"
            className="h-full w-full"
            onContextMenu={onContextMenu}
            onKeyDown={onKeyDown}
          >
            {children}
            <AreaMarquee />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          data-slot="canvas-context-menu"
          data-target-kind={target?.kind}
          onCloseAutoFocus={(event) => {
            const back = opener.current;
            opener.current = null;
            // An action that moved focus on (Add comment focuses its field) keeps it: pulling it
            // back to the opener would blur a field the person is already typing in.
            const active = document.activeElement;
            if (
              active instanceof HTMLElement &&
              active !== document.body &&
              !(event.target instanceof Node && event.target.contains(active))
            ) {
              event.preventDefault();
              return;
            }
            if (back?.isConnected) {
              event.preventDefault();
              back.focus();
            }
          }}
        >
          {target ? (
            <ContextMenuEntries
              target={target}
              groups={groups}
              headerSlot="canvas-context-header"
            />
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
      <ElementEditHost />
    </>
  );
}
