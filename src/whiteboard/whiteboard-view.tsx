/**
 * DG-533: the read-only board view. It draws a whiteboard's stored source as SVG (objects,
 * connectors and frames by their role colours, `scene.ts`) on a dotted canvas, and lets anyone
 * who may read the board move around it: drag or one finger pans, the wheel or two fingers zoom,
 * and the keyboard pans (arrow keys), zooms (+ and -) and fits the board again (0). The camera is
 * the view's own and is never written to the source. Editing arrives with the editor (DG-534);
 * nothing here changes the board.
 *
 * States: loading (three grey frames, no spinner), failed ("could not be loaded" with Try again),
 * empty ("This whiteboard is empty.") and the drawing. A reader without access never reaches this
 * view: the page shows the ordinary not-found panel instead (`OpenFailurePanel`).
 */
import { Button, StatePanel } from "@elabs-ai/components-ui";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { Point, Rect } from "../spec/whiteboard-source.mjs";
import { WHITEBOARD_LABELS } from "./labels";
import { sceneOfText, type Scene, type SceneItem } from "./scene";
import {
  fitTransform,
  IDENTITY,
  panBy,
  pinchTransform,
  transformAttribute,
  wheelFactor,
  zoomAt,
  type ViewTransform,
} from "./view-transform";

export type WhiteboardViewState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly text: string };

export interface WhiteboardViewProps {
  readonly state: WhiteboardViewState;
  /** Reads the board again after a failure. */
  readonly onRetry?: () => void;
}

const GRID = 24;
const KEY_PAN = 48;
const KEY_ZOOM = 1.2;

export function WhiteboardView({ state, onRetry }: WhiteboardViewProps) {
  const text = state.status === "ready" ? state.text : null;
  const result = useMemo(
    () => (text === null ? null : sceneOfText(text)),
    [text],
  );
  if (state.status === "loading") return <WhiteboardSkeleton />;
  if (state.status === "failed" || (result && !result.ok))
    return <WhiteboardFailure onRetry={onRetry} />;
  if (!result?.ok) return <WhiteboardSkeleton />;
  return <WhiteboardCanvas scene={result.scene} />;
}

function WhiteboardSkeleton() {
  return (
    <div
      data-slot="whiteboard-view"
      data-state="loading"
      aria-busy="true"
      className="relative size-full overflow-hidden bg-canvas"
      style={canvasBackground(IDENTITY)}
    >
      <div
        data-slot="whiteboard-skeleton"
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center gap-6 p-8"
      >
        {[0, 1, 2].map((n) => (
          <div
            key={n}
            className="h-40 w-1/4 max-w-56 rounded-lg bg-surface-muted motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

function WhiteboardFailure({ onRetry }: { onRetry?: () => void }) {
  return (
    <div
      data-slot="whiteboard-view"
      data-state="failed"
      className="flex size-full items-center justify-center bg-canvas p-6"
    >
      <div data-slot="whiteboard-error" role="alert">
        <StatePanel
          kind="error"
          title={WHITEBOARD_LABELS.loadFailed}
          actions={
            onRetry ? (
              <Button onClick={onRetry}>{WHITEBOARD_LABELS.retry}</Button>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

/** The dotted canvas behind the board; its dots move and scale with the camera. */
function canvasBackground(t: ViewTransform) {
  const size = Math.max(GRID * t.k, 6);
  return {
    backgroundImage:
      "radial-gradient(circle, var(--canvas-grid) 1px, transparent 1.5px)",
    backgroundSize: `${size}px ${size}px`,
    backgroundPosition: `${t.x}px ${t.y}px`,
    touchAction: "none" as const,
  };
}

function WhiteboardCanvas({ scene }: { scene: Scene }) {
  const host = useRef<HTMLDivElement | null>(null);
  const [transform, setTransform] = useState<ViewTransform>(IDENTITY);
  const fitted = useRef(false);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    start: ViewTransform;
    a: Point;
    b: Point;
  } | null>(null);

  const fit = useCallback(() => {
    const element = host.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    fitted.current = true;
    setTransform(fitTransform(scene.home, width, height));
  }, [scene]);

  // Fit the board once its place has a size (and again when the board text changes).
  useEffect(() => {
    fitted.current = false;
    fit();
    const element = host.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!fitted.current) fit();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);

  // The wheel zooms at the pointer. A native listener: React's wheel listener is passive.
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = local(element, event.clientX, event.clientY);
      setTransform((t) => zoomAt(t, at, wheelFactor(event.deltaY)));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const twoFingers = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? { a, b } : null;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const element = host.current;
    if (!element) return;
    element.setPointerCapture?.(event.pointerId);
    pointers.current.set(
      event.pointerId,
      local(element, event.clientX, event.clientY),
    );
    const pair = twoFingers();
    gesture.current = pair ? { start: transform, ...pair } : null;
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const element = host.current;
    const previous = pointers.current.get(event.pointerId);
    if (!element || !previous) return;
    const now = local(element, event.clientX, event.clientY);
    pointers.current.set(event.pointerId, now);
    const pair = twoFingers();
    if (pair && gesture.current) {
      const { start, a, b } = gesture.current;
      setTransform(pinchTransform(start, a, b, pair.a, pair.b));
    } else if (pointers.current.size === 1) {
      setTransform((t) => panBy(t, now.x - previous.x, now.y - previous.y));
    }
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const pair = twoFingers();
    gesture.current = pair ? { start: transform, ...pair } : null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = host.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const centre = { x: width / 2, y: height / 2 };
    const step: Record<string, () => ViewTransform> = {
      ArrowLeft: () => panBy(transform, KEY_PAN, 0),
      ArrowRight: () => panBy(transform, -KEY_PAN, 0),
      ArrowUp: () => panBy(transform, 0, KEY_PAN),
      ArrowDown: () => panBy(transform, 0, -KEY_PAN),
      "+": () => zoomAt(transform, centre, KEY_ZOOM),
      "=": () => zoomAt(transform, centre, KEY_ZOOM),
      "-": () => zoomAt(transform, centre, 1 / KEY_ZOOM),
      "0": () => fitTransform(scene.home, width, height),
    };
    const next = step[event.key];
    if (!next || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    setTransform(next());
  };

  const empty = scene.items.length === 0;
  return (
    <div
      ref={host}
      data-slot="whiteboard-view"
      data-state={empty ? "empty" : "ready"}
      role="group"
      aria-roledescription="whiteboard"
      aria-label={scene.title || WHITEBOARD_LABELS.canvas}
      tabIndex={0}
      className="relative size-full touch-none select-none overflow-hidden bg-canvas outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      style={canvasBackground(transform)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      {empty ? (
        <p
          data-slot="whiteboard-empty"
          className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground"
        >
          {WHITEBOARD_LABELS.empty}
        </p>
      ) : null}
      <svg
        data-slot="whiteboard-canvas"
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        <g
          data-slot="whiteboard-camera"
          data-transform={transformAttribute(transform)}
          transform={transformAttribute(transform)}
        >
          {scene.items.map((item) => (
            <SceneShape key={item.id} item={item} />
          ))}
        </g>
      </svg>
    </div>
  );
}

function local(element: HTMLElement, clientX: number, clientY: number): Point {
  const rect = element.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

const FONT = 16;

/**
 * `text` broken into lines that fit `width` board units at `size` (an estimate by character
 * count: the view draws plain SVG text), at most `max` lines, the last cut with an ellipsis.
 */
export function wrapLines(
  text: string,
  width: number,
  size = FONT,
  max = 8,
): string[] {
  const perLine = Math.max(Math.floor(width / (size * 0.55)), 1);
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (next.length <= perLine || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  kept[max - 1] = `${kept[max - 1]}…`;
  return kept;
}

function Lines({
  box,
  text,
  color,
  centred,
  size = FONT,
}: {
  box: Rect;
  text: string;
  color: string;
  centred: boolean;
  size?: number;
}) {
  if (!text) return null;
  const pad = 12;
  const lines = wrapLines(text, box.w - pad * 2, size);
  const height = lines.length * size * 1.3;
  const top = centred ? box.y + (box.h - height) / 2 : box.y + pad;
  return (
    <text
      style={{ fill: color, fontSize: size }}
      textAnchor={centred ? "middle" : "start"}
    >
      {lines.map((line, i) => (
        <tspan
          key={i}
          x={centred ? box.x + box.w / 2 : box.x + pad}
          y={top + size + i * size * 1.3}
        >
          {line}
        </tspan>
      ))}
    </text>
  );
}

function arrowHead(tip: Point, from: Point, size = 12): string {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const left = angle + Math.PI * 0.85;
  const right = angle - Math.PI * 0.85;
  const at = (a: number) =>
    `${tip.x + Math.cos(a) * size},${tip.y + Math.sin(a) * size}`;
  return `${tip.x},${tip.y} ${at(left)} ${at(right)}`;
}

function SceneShape({ item }: { item: SceneItem }) {
  switch (item.kind) {
    case "frame":
      return (
        <g data-whiteboard-item="frame" data-id={item.id}>
          <rect
            x={item.box.x}
            y={item.box.y}
            width={item.box.w}
            height={item.box.h}
            rx={12}
            style={{ fill: item.fill, stroke: item.stroke, strokeWidth: 1.5 }}
          />
          {item.title ? (
            <text
              x={item.box.x + 4}
              y={item.box.y - 10}
              style={{
                fill: "var(--muted-foreground)",
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              {item.title}
            </text>
          ) : null}
        </g>
      );
    case "layout":
      return (
        <g data-whiteboard-item="layout" data-id={item.id}>
          <rect
            x={item.box.x}
            y={item.box.y}
            width={item.box.w}
            height={item.box.h}
            rx={12}
            style={{ fill: "none", stroke: "var(--border)", strokeWidth: 1.5 }}
          />
          {item.cells.map((cell, i) => (
            <rect
              key={i}
              x={cell.x}
              y={cell.y}
              width={cell.w}
              height={cell.h}
              rx={8}
              style={{
                fill: "var(--surface-muted)",
                stroke: "var(--border)",
                strokeWidth: 1,
              }}
            />
          ))}
        </g>
      );
    case "sticky":
      return (
        <g data-whiteboard-item="sticky" data-id={item.id}>
          <rect
            x={item.box.x}
            y={item.box.y}
            width={item.box.w}
            height={item.box.h}
            rx={6}
            style={{ fill: item.fill, stroke: item.stroke, strokeWidth: 1 }}
          />
          <Lines
            box={item.box}
            text={item.text}
            color="var(--foreground-1)"
            centred={false}
          />
        </g>
      );
    case "text":
      return (
        <g data-whiteboard-item="text" data-id={item.id}>
          <Lines
            box={item.box}
            text={item.text}
            color={item.color}
            centred={false}
          />
        </g>
      );
    case "shape": {
      const { x, y, w, h } = item.box;
      const style = {
        fill: item.fill,
        stroke: item.stroke,
        strokeWidth: 2,
        strokeDasharray: item.dash ?? undefined,
      };
      return (
        <g data-whiteboard-item="shape" data-id={item.id}>
          {item.shape === "ellipse" ? (
            <ellipse
              cx={x + w / 2}
              cy={y + h / 2}
              rx={w / 2}
              ry={h / 2}
              style={style}
            />
          ) : item.shape === "diamond" ? (
            <polygon
              points={`${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`}
              style={style}
            />
          ) : (
            <rect x={x} y={y} width={w} height={h} rx={8} style={style} />
          )}
          <Lines
            box={item.box}
            text={item.label}
            color="var(--foreground-1)"
            centred
          />
        </g>
      );
    }
    case "connector": {
      const mid = {
        x: (item.from.x + item.to.x) / 2,
        y: (item.from.y + item.to.y) / 2,
      };
      return (
        <g data-whiteboard-item="connector" data-id={item.id}>
          <line
            x1={item.from.x}
            y1={item.from.y}
            x2={item.to.x}
            y2={item.to.y}
            style={{
              stroke: item.stroke,
              strokeWidth: 2,
              strokeDasharray: item.dash ?? undefined,
            }}
          />
          {item.arrowEnd ? (
            <polygon
              points={arrowHead(item.to, item.from)}
              style={{ fill: item.stroke }}
            />
          ) : null}
          {item.arrowStart ? (
            <polygon
              points={arrowHead(item.from, item.to)}
              style={{ fill: item.stroke }}
            />
          ) : null}
          {item.label ? (
            <text
              x={mid.x}
              y={mid.y - 8}
              textAnchor="middle"
              style={{
                fill: "var(--foreground-2)",
                fontSize: 14,
                paintOrder: "stroke",
                stroke: "var(--canvas)",
                strokeWidth: 4,
              }}
            >
              {item.label}
            </text>
          ) : null}
        </g>
      );
    }
    case "ink":
      return (
        <polyline
          data-whiteboard-item="ink"
          data-id={item.id}
          points={item.points.map((p) => `${p.x},${p.y}`).join(" ")}
          style={{
            fill: "none",
            stroke: item.stroke,
            strokeWidth: item.width,
            strokeLinecap: "round",
            strokeLinejoin: "round",
            opacity: item.opacity,
          }}
        />
      );
    case "placeholder":
      return (
        <g data-whiteboard-item="placeholder" data-id={item.id}>
          <rect
            x={item.box.x}
            y={item.box.y}
            width={item.box.w}
            height={item.box.h}
            rx={8}
            style={{
              fill: "var(--surface-muted)",
              stroke: "var(--border)",
              strokeWidth: 1,
              strokeDasharray: "6 4",
            }}
          />
          <Lines
            box={item.box}
            text={item.label}
            color="var(--muted-foreground)"
            centred
            size={14}
          />
        </g>
      );
  }
}
