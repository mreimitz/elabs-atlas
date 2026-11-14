/**
 * DG-251 (supervisor decision 2026-10-27): the lightbox's zoom, as a photo viewer's. A figure
 * opens fitted to the view (zoom 1); pinch, the wheel, + and − zoom it about a point, a double
 * tap or double click toggles between fit and the figure's natural size (at least twice the fit
 * when the fit is already larger), and a zoomed figure is dragged to pan. The picture is laid
 * out at its zoomed size (never scaled as a bitmap), so a diagram stays sharp. Pure: the
 * dialog (`figure-lightbox-dialog.tsx`) keeps the state and the pointers.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The zoom relative to the fit (1: fitted) and the picture's top-left corner in the view. */
export interface ZoomState {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

export const FIT: ZoomState = { zoom: 1, x: 0, y: 0 };

/** The furthest zoom: four times the natural size, and never less than eight times the fit. */
export function maxZoom(view: Size, natural: Size | null): number {
  return Math.max(8, 4 * naturalZoom(view, natural));
}

/** The picture's size at zoom 1: as large as the view allows, its proportions kept. */
export function fittedSize(view: Size, natural: Size | null): Size {
  if (!natural || natural.width <= 0 || natural.height <= 0) return view;
  const scale = Math.min(
    view.width / natural.width,
    view.height / natural.height,
  );
  return { width: natural.width * scale, height: natural.height * scale };
}

/** The zoom at which the picture is drawn at its natural size. */
export function naturalZoom(view: Size, natural: Size | null): number {
  if (!natural) return 1;
  const fitted = fittedSize(view, natural);
  return fitted.width > 0 ? natural.width / fitted.width : 1;
}

/** Where a double tap goes: back to the fit when zoomed, else the natural size (at least 2×). */
export function toggledZoom(
  state: ZoomState,
  view: Size,
  natural: Size | null,
): number {
  if (state.zoom > 1.01) return 1;
  const full = naturalZoom(view, natural);
  return full > 1.25 ? full : 2;
}

/**
 * Keeps the picture where it can be seen: centred on an axis where it is smaller than the view,
 * else never leaving a gap at an edge.
 */
export function clampPlacement(
  state: ZoomState,
  view: Size,
  natural: Size | null,
): ZoomState {
  const fitted = fittedSize(view, natural);
  const width = fitted.width * state.zoom;
  const height = fitted.height * state.zoom;
  const axis = (at: number, size: number, room: number) =>
    size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));
  return {
    zoom: state.zoom,
    x: axis(state.x, width, view.width),
    y: axis(state.y, height, view.height),
  };
}

/** The state at `next` zoom with the view point (`px`, `py`) kept over the same spot. */
export function zoomAbout(
  state: ZoomState,
  next: number,
  px: number,
  py: number,
  view: Size,
  natural: Size | null,
): ZoomState {
  return pinched(
    state,
    next / state.zoom,
    { x: px, y: py },
    { x: px, y: py },
    view,
    natural,
  );
}

/**
 * A pinch: `origin` scaled by `scale` about the fingers' first midpoint `from`, the spot under it
 * carried to their midpoint now, `to` (so two fingers zoom and pan at once).
 */
export function pinched(
  origin: ZoomState,
  scale: number,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  view: Size,
  natural: Size | null,
): ZoomState {
  const zoom = Math.min(
    maxZoom(view, natural),
    Math.max(1, origin.zoom * scale),
  );
  const ratio = zoom / origin.zoom;
  return clampPlacement(
    {
      zoom,
      x: to.x - (from.x - origin.x) * ratio,
      y: to.y - (from.y - origin.y) * ratio,
    },
    view,
    natural,
  );
}

/** One + or − step, as the canvas's zoom buttons step (×1.2). */
export const ZOOM_STEP = 1.2;

/** The zoom after one wheel event, as the canvas reads it: ×2^(−ΔY·0.002), ten times with Ctrl. */
export function wheelFactor(
  event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">,
): number {
  const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
  return 2 ** (-event.deltaY * unit * (event.ctrlKey ? 10 : 1));
}
