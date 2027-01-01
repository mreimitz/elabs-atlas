/**
 * DG-537: one tile on a board, drawn as SVG inside the board's own drawing order, so a note above
 * a tile stays above it. It is flat: nothing in it takes focus or the pointer; the buttons of a
 * tile are HTML over the board (`tile-overlay.tsx`).
 *
 * - Content stands on the board itself (owner, 2026-12-07): no card, outline or title bar around it.
 *   Only a tile with nothing to show yet or at all (loading, restricted, missing, failed) has a soft
 *   area, also without an outline.
 * - The tile fills exactly the object's box, in every state. A preview arriving moves nothing.
 * - The name beside an icon keeps a readable size on screen: zoomed out, it grows in board units
 *   (`cardLayout`). That is done on the elements, as the camera moves; the tile renders only when it
 *   crosses the size its preview needs (`SMALL_TILE_PX`).
 * - A restricted or missing tile holds no title, kind or picture of its source: its view has none.
 */
import {
  Fragment,
  memo,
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
  type RefObject,
} from "react";
import {
  FileQuestion,
  Image as ImageIcon,
  Lock,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { assetKind } from "../../managed/asset-kinds";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import type { CardPreview } from "../../story-studio/card-preview";
import {
  cutLine,
  LINE_HEIGHT,
  oneLine,
  TEXT_RENDERING,
  textWidth,
  useFontsVersion,
  wrapLines,
} from "../board-text";
import { cropView } from "../picture-crop";
import { SOFT } from "./soft";
import { tilePlace, watchCamera, whenStill } from "./tile-camera";
import {
  MESSAGE,
  messageLayouts,
  tileMessage,
  type TileMessage,
} from "./tile-message";
import {
  TILE_LABELS,
  tileShape,
  tileApproved,
  tileTitle,
  type TilePicture,
  type TileSource,
  type TileView,
} from "./tile-model";
import { BoardTilesContext } from "./tiles-context";

const RADIUS = 8;
const PAD = 12;
/** Between the kind and the approved mark. */
const GAP = 8;
/** Between a tile's edge and text on it: a connector ends at the edge, not in the words. */
const INSET = 8;
/** The typed card's row at zoom 1: the icon, the name and the kind under it. */
const CARD = { icon: 28, gap: 10, size: 14, weight: 600, kind: 12 } as const;
/** The name is never smaller than this on screen. */
const NAME_PX = 12;

const TEXT = { whiteSpace: "pre", textRendering: TEXT_RENDERING } as const;
const MUTED = "var(--muted-foreground)";
const INK = "var(--foreground-1)";

/** How much the card's row is enlarged at zoom `k`, and the room its name has in its own units. */
export function cardLayout(w: number, h: number, k: number) {
  const most = Math.max(
    Math.min(1, h / CARD.icon),
    Math.min(h / (CARD.icon * 1.5), w / (CARD.icon + PAD)),
  );
  const scale = Math.min(most, Math.max(1, NAME_PX / (CARD.size * k)));
  const pad = Math.min(PAD, Math.max(0, (w / scale - CARD.icon) / 2));
  return {
    scale,
    pad,
    room: Math.max(0, w / scale - 2 * pad - CARD.icon - CARD.gap),
  };
}

/**
 * The card's second line in `room`: the kind and the approved mark, the mark alone (the icon
 * already says the kind), the kind alone, or nothing. Never a part of either.
 */
export function cardLine(room: number, kind: number, mark: number) {
  const marked = mark > 0 && mark <= room;
  return {
    mark: marked,
    kind: kind > 0 && kind + (marked ? GAP + mark : 0) <= room,
  };
}

/**
 * A named tile too small for its preview waits for nothing: the loader asks for no more, so it is
 * shown as it stays. A picture still loads at any size.
 */
const settled = (view: TileView, small: boolean, own: boolean) =>
  view.status === "loading" &&
  small &&
  !own &&
  view.title !== null &&
  view.kind !== "image";

/** `text` cut to `room`; nothing where not even a few letters fit. */
const cut = (text: string, room: number, size: number, weight: number) =>
  room < size * 2 ? "" : cutLine(text, room, size, weight);

export function BoardTile({
  id,
  box,
  source,
  alt,
  crop,
}: {
  readonly id: string;
  readonly box: Rect;
  readonly source: TileSource;
  /** A board-owned picture's own words. */
  readonly alt: string;
  /** The part of a board-owned picture that is shown; absent for all of it. */
  readonly crop?: Rect;
}) {
  const { loader } = useContext(BoardTilesContext)!;
  // A drag makes a new item per frame with an equal source.
  const key = JSON.stringify(source);
  const held = useMemo(() => JSON.parse(key) as TileSource, [key]);
  const subscribe = useCallback(
    (listener: () => void) => loader.subscribe(held, listener),
    [loader, held],
  );
  const { x, y, w, h } = box;
  // A chart is laid out for its tile's shape: again when a resize is over, never while it runs.
  const formed = tileShape(w, h);
  const [shape, setShape] = useState(formed);
  const read = useCallback(
    () => loader.view(held, shape),
    [loader, held, shape],
  );
  const view = useSyncExternalStore(subscribe, read, read);
  const root = useRef<SVGGElement | null>(null);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const camera = root.current?.closest('[data-slot="whiteboard-camera"]');
    if (!camera || formed === shape) return;
    return whenStill(camera, () => setShape(formed));
  }, [formed, shape]);
  useEffect(() => {
    const camera = root.current?.closest('[data-slot="whiteboard-camera"]');
    if (!camera) return;
    return watchCamera(camera, {
      settle(at, width, height) {
        const place = tilePlace({ x, y, w, h }, at, width, height);
        loader.near(id, held, place, shape);
        if (place !== "far") setSmall(place === "small");
      },
    });
  }, [loader, id, held, shape, x, y, w, h]);
  // Its own effect: a drag, which watches from a new place per frame, never counts as leaving.
  useEffect(() => () => loader.near(id, held, "far"), [loader, id, held]);
  const open = view.status !== "restricted" && view.status !== "missing";
  return (
    <g
      ref={root}
      data-whiteboard-item="tile"
      data-id={id}
      data-tile-type={held.type}
      data-tile-state={
        settled(view, small, held.type === "image") ? "ready" : view.status
      }
      data-tile-kind={(open && view.kind) || undefined}
      data-tile-size={small ? "small" : undefined}
      transform={`translate(${x} ${y})`}
    >
      <TileFace
        view={view}
        w={w}
        h={h}
        small={small}
        approved={tileApproved(held)}
        own={held.type === "image"}
        alt={alt}
        crop={crop}
      />
    </g>
  );
}

export interface TileFaceProps {
  readonly view: TileView;
  readonly w: number;
  readonly h: number;
  /** Too small on screen for a preview: the icon and the name only. */
  readonly small?: boolean;
  readonly approved?: boolean;
  /** A picture the board owns: it has no name of an asset. */
  readonly own?: boolean;
  readonly alt?: string;
  readonly crop?: Rect;
}

/** The strip of a tile's note, under its picture. */
const NOTE_H = 24;

/** What a tile of `w` by `h` board units shows, from its own origin. */
export const TileFace = memo(function TileFace({
  view,
  w,
  h,
  small = false,
  approved = false,
  own = false,
  alt = "",
  crop,
}: TileFaceProps) {
  // Only the first preview fades in: an update swaps, and a tile coming back is just there.
  const [hadBody] = useState("body" in view);
  const fade = !hadBody;
  if (
    view.status === "restricted" ||
    view.status === "missing" ||
    view.status === "error"
  )
    return (
      <Message
        w={w}
        h={h}
        small={small}
        icon={MESSAGE_ICON[view.status]}
        message={tileMessage(view, own)}
        hatched={view.status === "restricted"}
      />
    );
  const icon = own || !view.kind ? ImageIcon : assetKind(view.kind).icon;
  const kind = view.kind ? assetKind(view.kind).label : "";
  const title = own ? oneLine(alt) : oneLine(tileTitle(view) ?? "");
  if (view.status === "loading")
    return (
      <>
        <Surface w={w} h={h} soft={!settled(view, small, own)} />
        {/* The latest title is not the approved version's: that one comes with its content. */}
        {title && (!approved || settled(view, small, own)) ? (
          <Card
            w={w}
            h={h}
            icon={icon}
            title={title}
            kind=""
            approved={approved && settled(view, small, own)}
          />
        ) : null}
        {settled(view, small, own) ? null : (
          <svg width={w} height={3} data-tile-progress="">
            <rect
              className="wb-tile-progress"
              width={w * 0.4}
              height={2}
              style={{ fill: "var(--primary)" }}
            />
          </svg>
        )}
      </>
    );
  const { body } = view;
  if (
    body.kind === "card" ||
    (small && !own && !(view.kind === "image" && body.kind === "picture"))
  )
    return (
      <>
        <Surface w={w} h={h} />
        <Card
          w={w}
          h={h}
          icon={icon}
          title={title}
          kind={small ? "" : kind}
          approved={approved}
        />
      </>
    );
  return (
    <>
      <Surface w={w} h={h} />
      {body.kind === "picture" ? (
        <Picture
          picture={body.picture}
          w={w}
          // A note stands under the picture, never over its source line.
          h={"note" in view && view.note ? h - NOTE_H : h}
          fade={fade}
          crop={crop}
        />
      ) : (
        <svg width={w} height={h} className={fade ? "wb-tile-in" : undefined}>
          {body.kind === "excerpt" ? (
            <Excerpt
              title={title}
              text={body.text}
              headings={body.headings}
              picture={body.picture}
              w={w}
              h={h}
            />
          ) : (
            <SceneSketch
              title={body.title}
              preview={body.preview}
              w={w}
              h={h}
            />
          )}
        </svg>
      )}
      {"note" in view && view.note ? (
        // DG-593: "Published version", or that the rows may be old. Its own box clips it.
        <svg width={w} height={h} data-tile-note="">
          <text
            x={8}
            y={h - 8}
            fontSize={12}
            style={{ fill: "var(--muted-foreground)" }}
          >
            {view.note}
          </text>
        </svg>
      ) : null}
    </>
  );
});

/** A block that stands for a part of the content: clearly seen on the board and on any frame. */
const BLOCK = "color-mix(in oklab, var(--muted-foreground) 16%, transparent)";

/** The tile's whole box: what is pointed at and tapped, also between the lines of its content. */
function Surface({
  w,
  h,
  soft = false,
}: {
  w: number;
  h: number;
  /** A visible area, for a tile that has no content of its own to show. */
  soft?: boolean;
}) {
  return (
    <rect
      data-tile-surface=""
      width={w}
      height={h}
      rx={RADIUS}
      style={{ fill: soft ? SOFT : "transparent" }}
    />
  );
}

function Picture({
  picture,
  x = 0,
  y = 0,
  w,
  h,
  fade,
  crop,
}: {
  picture: TilePicture;
  x?: number;
  y?: number;
  w: number;
  h: number;
  fade: boolean;
  crop?: Rect;
}) {
  if (crop) {
    const { whole, window } = cropView({ x, y, w, h }, crop, picture);
    // Its own small drawing, so that nothing of the picture shows outside the window.
    return (
      <svg
        data-tile-crop=""
        x={window.x}
        y={window.y}
        width={window.w}
        height={window.h}
        overflow="hidden"
      >
        <image
          data-tile-preview=""
          className={fade ? "wb-tile-in" : undefined}
          href={picture.url}
          x={whole.x - window.x}
          y={whole.y - window.y}
          width={whole.w}
          height={whole.h}
          preserveAspectRatio="none"
        />
      </svg>
    );
  }
  return (
    <image
      data-tile-preview=""
      className={fade ? "wb-tile-in" : undefined}
      href={picture.url}
      x={x}
      y={y}
      width={w}
      height={h}
      preserveAspectRatio="xMidYMid meet"
    />
  );
}

/** Runs `fit` with the camera's zoom: after every render, and whenever the zoom changes. */
function useZoom(
  root: RefObject<SVGGElement | null>,
  fit: (element: SVGGElement, k: number) => void,
) {
  const latest = useRef(fit);
  latest.current = fit;
  const zoom = useRef(1);
  useLayoutEffect(() => {
    if (root.current && zoom.current !== 1)
      latest.current(root.current, zoom.current);
  });
  useLayoutEffect(() => {
    const camera = root.current?.closest('[data-slot="whiteboard-camera"]');
    if (!camera) return;
    return watchCamera(camera, {
      move({ k }) {
        if (k === zoom.current || !root.current) return;
        zoom.current = k;
        latest.current(root.current, k);
      },
    });
  }, [root]);
}

const part = (root: Element, name: string) =>
  root.querySelector(`[data-tile-${name}]`);

function setText(element: Element | null, text: string) {
  if (!element) return;
  // The text node React made is kept: React writes to it again.
  if (element.firstChild) element.firstChild.nodeValue = text;
  else element.textContent = text;
}

/** The typed card: the icon, the name, and the kind with the approved mark under it. */
function Card({
  w,
  h,
  icon: Icon,
  title,
  kind,
  approved = false,
}: {
  w: number;
  h: number;
  icon: LucideIcon;
  title: string;
  kind: string;
  approved?: boolean;
}) {
  useFontsVersion();
  const root = useRef<SVGGElement | null>(null);
  const left = CARD.icon + CARD.gap;
  const kindWidth = kind ? textWidth(kind, CARD.kind, 400) : 0;
  const markWidth = textWidth(TILE_LABELS.approved, 11, 500) + 12;
  const shown = (k: number) => {
    const { scale, pad, room } = cardLayout(w, h, k);
    const name = cut(title, room, CARD.size, CARD.weight);
    const line = cardLine(room, kindWidth, approved ? markWidth : 0);
    // Without room for the name the icon stands in the middle.
    const x = name ? pad * scale : (w - CARD.icon * scale) / 2;
    return {
      name,
      place: `translate(${x} ${h / 2}) scale(${scale})`,
      nameY: line.kind || line.mark ? -4 : CARD.size * 0.35,
      kind: line.kind ? "inline" : "none",
      mark: line.mark ? "inline" : "none",
      markAt: `translate(${left + (line.kind ? kindWidth + GAP : 0)} 1)`,
    };
  };
  useZoom(root, (element, k) => {
    const now = shown(k);
    part(element, "card")?.setAttribute("transform", now.place);
    part(element, "title")?.setAttribute("y", String(now.nameY));
    part(element, "kind-label")?.setAttribute("display", now.kind);
    part(element, "approved")?.setAttribute("display", now.mark);
    part(element, "approved")?.setAttribute("transform", now.markAt);
    setText(part(element, "title"), now.name);
  });
  const at = shown(1);
  return (
    <g ref={root}>
      <svg width={w} height={h}>
        <g data-tile-card="" transform={at.place}>
          <Icon
            x={0}
            y={-CARD.icon / 2}
            width={CARD.icon}
            height={CARD.icon}
            strokeWidth={1.5}
            color={MUTED}
            aria-hidden="true"
          />
          <text
            data-tile-title=""
            x={left}
            y={at.nameY}
            style={{
              ...TEXT,
              fill: INK,
              fontSize: CARD.size,
              fontWeight: CARD.weight,
            }}
          >
            {at.name}
          </text>
          {kind ? (
            <text
              data-tile-kind-label=""
              display={at.kind}
              x={left}
              y={14}
              style={{ ...TEXT, fill: MUTED, fontSize: CARD.kind }}
            >
              {kind}
            </text>
          ) : null}
          {approved ? (
            <g data-tile-approved="" display={at.mark} transform={at.markAt}>
              <rect
                width={markWidth}
                height={18}
                rx={4}
                style={{ fill: "var(--secondary)" }}
              />
              <text
                x={6}
                y={13}
                style={{
                  ...TEXT,
                  fill: "var(--secondary-foreground)",
                  fontSize: 11,
                  fontWeight: 500,
                }}
              >
                {TILE_LABELS.approved}
              </text>
            </g>
          ) : null}
        </g>
      </svg>
    </g>
  );
}

const MESSAGE_ICON = {
  restricted: Lock,
  missing: FileQuestion,
  error: TriangleAlert,
} as const;

/** A tile that says one sentence: restricted, missing, or (under its name) a preview that failed. */
function Message({
  w,
  h,
  small,
  icon: Icon,
  message,
  hatched,
}: {
  w: number;
  h: number;
  /** Too small on screen for words: the icon alone. */
  small: boolean;
  icon: LucideIcon;
  message: TileMessage;
  hatched: boolean;
}) {
  const hatch = `hatch-${useId().replace(/[^\w-]/g, "")}`;
  useFontsVersion();
  const root = useRef<SVGGElement | null>(null);
  const at = messageLayouts(w, h, message);
  // The zoom the words are laid out for; it is set only when they change with it.
  const [zoom, setZoom] = useState(1);
  useZoom(root, (_element, k) => {
    if (at(k) !== at(zoom)) setZoom(k);
  });
  const { top, first, line, name, lines } = at(zoom);
  const icon = small ? Math.min(w, h) * 0.5 : MESSAGE.icon;
  return (
    <g ref={root}>
      <Surface w={w} h={h} soft />
      {hatched ? (
        <>
          {/* No hatching under the words, whatever colour the tile stands on. */}
          <mask id={`${hatch}-words`}>
            <rect width={w} height={h} fill="white" />
            {(small ? [] : lines).map((words, i) => {
              const wide = textWidth(words, MESSAGE.size, 400) + 8;
              return (
                <rect
                  key={i}
                  data-tile-unhatched=""
                  x={(w - wide) / 2}
                  y={first - MESSAGE.size + i * line}
                  width={wide}
                  height={line}
                  fill="black"
                />
              );
            })}
          </mask>
          <pattern
            id={hatch}
            width={10}
            height={10}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width={1.5} height={10} style={{ fill: "var(--border)" }} />
          </pattern>
          <rect
            data-tile-hatch=""
            width={w}
            height={h}
            rx={RADIUS}
            fill={`url(#${hatch})`}
            mask={`url(#${hatch}-words)`}
          />
        </>
      ) : null}
      <Icon
        x={(w - icon) / 2}
        y={small ? (h - icon) / 2 : top}
        width={icon}
        height={icon}
        color={MUTED}
        aria-hidden="true"
      />
      {name && !small ? (
        <text
          data-tile-title=""
          textAnchor="middle"
          x={w / 2}
          y={first}
          style={{
            ...TEXT,
            fill: INK,
            fontSize: MESSAGE.size,
            fontWeight: MESSAGE.weight,
          }}
        >
          {name}
        </text>
      ) : null}
      {!small ? (
        <text
          data-tile-message=""
          textAnchor="middle"
          style={{ ...TEXT, fill: INK, fontSize: MESSAGE.size }}
        >
          {lines.map((words, i) => (
            <tspan key={i} x={w / 2} y={first + (name ? i + 1 : i) * line}>
              {words}
            </tspan>
          ))}
        </text>
      ) : null}
    </g>
  );
}

/** Wrapped lines from `y` down; gives the next free `y`. */
function block(
  key: string,
  text: string,
  {
    x,
    y,
    w,
    bottom,
    size,
    weight = 400,
    color = INK,
    most = Infinity,
  }: {
    x: number;
    y: number;
    w: number;
    bottom: number;
    size: number;
    weight?: number;
    color?: string;
    most?: number;
  },
): { node: ReactNode; next: number } {
  const line = size * LINE_HEIGHT;
  const max = Math.min(most, Math.floor((bottom - y) / line));
  if (!text || max < 1 || w < size) return { node: null, next: y };
  // Lines are measured in the regular weight; a heavier one is about a twentieth wider.
  const lines = wrapLines(text, weight > 400 ? w * 0.94 : w, size, max);
  return {
    node: (
      <text
        key={key}
        data-tile-text={key}
        style={{ ...TEXT, fill: color, fontSize: size, fontWeight: weight }}
      >
        {lines.map((words, i) => (
          <tspan key={i} x={x} y={y + size + i * line}>
            {words}
          </tspan>
        ))}
      </text>
    ),
    next: y + lines.length * line,
  };
}

const EXCERPT = { size: 13, heading: 15, title: 18, gap: 6 } as const;

/** A document's title and first lines, its headings larger and heavier, and its first picture in a
 *  place kept from the start. The text never starts with the title again (`markdownExcerptLines`). */
function Excerpt({
  title,
  text,
  headings = [],
  picture,
  w,
  h,
}: {
  title: string;
  text: string;
  headings?: readonly number[];
  picture?: TilePicture | null;
  w: number;
  h: number;
}) {
  useFontsVersion();
  const beside = picture !== undefined && w >= 240;
  const side = beside ? Math.round(w * 0.34) : 0;
  const bottom = h - INSET / 2;
  const left = w - INSET - side;
  const high = Math.min(bottom - INSET, side * 0.75);
  const at = {
    x: INSET,
    w: w - 2 * INSET - (beside ? side + PAD : 0),
    bottom,
  };
  const lines = text ? text.split("\n") : [];
  const head = block("title", title, {
    ...at,
    y: INSET,
    size: EXCERPT.title,
    weight: 600,
    most: 2,
  });
  const nodes: ReactNode[] = [<Fragment key="title">{head.node}</Fragment>];
  let y = head.node ? head.next + EXCERPT.gap : INSET;
  for (let i = 0; i < lines.length;) {
    const heading = headings.includes(i);
    let end = i + 1;
    while (!heading && end < lines.length && !headings.includes(end)) end += 1;
    const size = heading ? EXCERPT.heading : EXCERPT.size;
    const top = heading && i > 0 ? y + EXCERPT.gap : y;
    // A heading is not left alone at the end.
    const under = heading && end < lines.length ? EXCERPT.size : 0;
    if (top + (size + under) * LINE_HEIGHT > bottom) break;
    const { node, next } = block(
      heading ? "heading" : "excerpt",
      lines.slice(i, end).join("\n"),
      {
        ...at,
        y: top,
        size,
        bottom: bottom - under * LINE_HEIGHT,
        weight: heading ? 600 : 400,
      },
    );
    nodes.push(<Fragment key={i}>{node}</Fragment>);
    y = next;
    i = end;
  }
  return (
    <>
      {nodes}
      {beside && high > 0 ? (
        picture ? (
          <Picture
            picture={picture}
            x={left}
            y={INSET}
            w={side}
            h={high}
            fade
          />
        ) : (
          <rect
            data-tile-picture-block=""
            x={left}
            y={INSET}
            width={side}
            height={high}
            rx={4}
            style={{ fill: BLOCK }}
          />
        )
      ) : null}
    </>
  );
}

/** A scene from the story's own text: its title and what its sketch names. */
function SceneSketch({
  title,
  preview,
  w,
  h,
}: {
  title: string;
  preview: CardPreview;
  w: number;
  h: number;
}) {
  useFontsVersion();
  const bottom = h - INSET / 2;
  const at = { x: INSET, w: w - 2 * INSET, bottom };
  const nodes: ReactNode[] = [];
  let y = INSET;
  const add = (
    key: string,
    text: string | null,
    size: number,
    more: { weight?: number; color?: string; most?: number } = {},
  ) => {
    const { node, next } = block(key, text ?? "", { ...at, y, size, ...more });
    if (!node) return;
    nodes.push(node);
    y = next + 4;
  };
  if (preview.kind === "slide")
    add("kicker", preview.kicker, 11, { color: MUTED, most: 1 });
  add("scene", (preview.kind === "slide" && preview.title) || title, 18, {
    weight: 600,
    most: 3,
  });
  if (preview.kind === "slide") add("lede", preview.lede, 13, { color: MUTED });
  if (preview.kind === "document" && preview.heading !== title)
    add("heading", preview.heading, 13, { color: MUTED });
  if (preview.kind === "demo") add("host", preview.host, 13, { color: MUTED });
  if (preview.kind === "diagram" && bottom - y >= 28) {
    const gap = 10;
    const wide = (at.w - 2 * gap) / 3;
    const high = Math.min(44, bottom - y - 4);
    preview.boxes.forEach((label, i) => {
      const x = at.x + i * (wide + gap);
      nodes.push(
        <g key={`box-${i}`} data-tile-text="box">
          <rect
            x={x}
            y={y + 4}
            width={Math.max(0, wide)}
            height={high}
            rx={4}
            style={{ fill: i === 1 ? "var(--accent)" : BLOCK }}
          />
          <text
            x={x + wide / 2}
            y={y + 4 + high / 2 + 4}
            textAnchor="middle"
            style={{ ...TEXT, fill: INK, fontSize: 11 }}
          >
            {cut(label, wide - 8, 11, 400)}
          </text>
        </g>,
      );
    });
  }
  if (preview.kind === "media" && bottom - y >= 28)
    nodes.push(
      <rect
        key="media"
        data-tile-text="media"
        x={at.x}
        y={y + 2}
        width={Math.max(0, at.w)}
        height={bottom - y - 4}
        rx={4}
        style={{ fill: BLOCK }}
      />,
    );
  return <>{nodes}</>;
}
