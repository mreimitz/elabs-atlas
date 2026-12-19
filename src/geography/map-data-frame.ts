/**
 * DG-566: the frame of a filled map that fits its data. The chart library can fit a map to the
 * regions with data, but it fits every part of them, so France's overseas regions or the
 * Netherlands' Caribbean islands stretch a map of Europe across half the world. This works out the
 * same Mercator frame (scale and translate for the library's `projectionScale` and `translate`)
 * from each region's main body only: its largest polygon and the polygons reachable from it
 * across small gaps of sea (Corsica stays with France; French Guiana and Réunion do not). The
 * far parts are still drawn and coloured, only cropped by the plot edge.
 */
type Position = readonly number[];
type Ring = readonly Position[];
type Polygon = readonly Ring[];
type Geometry =
  | { readonly type: "Polygon"; readonly coordinates: Polygon }
  | { readonly type: "MultiPolygon"; readonly coordinates: readonly Polygon[] }
  | { readonly type: string };

export type FrameFeature = { readonly geometry?: Geometry | null };
export type MapFrame = { scale: number; translate: [number, number] };

/** The widest gap of sea, in degrees, that still joins a polygon to its region's main body. */
export const MAIN_BODY_GAP = 2.5;
/** Mercator's latitude limit, as d3 draws it. */
const LATITUDE_LIMIT = 85.0511287798;
/** The centre the chart library draws its maps around (its default `center`). */
const LIBRARY_CENTER_LATITUDE = 20;

type Box = { west: number; east: number; south: number; north: number };
type Part = { polygon: Polygon; ring: Ring; box: Box; area: number };

function polygonsOf(geometry: Geometry | null | undefined): readonly Polygon[] {
  if (!geometry) return [];
  if (geometry.type === "Polygon" && "coordinates" in geometry)
    return [geometry.coordinates as Polygon];
  if (geometry.type === "MultiPolygon" && "coordinates" in geometry)
    return geometry.coordinates as readonly Polygon[];
  return [];
}

function partOf(polygon: Polygon): Part | null {
  const ring = polygon[0];
  if (!ring || ring.length < 3) return null;
  const box: Box = {
    west: Infinity,
    east: -Infinity,
    south: Infinity,
    north: -Infinity,
  };
  for (const [longitude, latitude] of ring) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
    box.west = Math.min(box.west, longitude!);
    box.east = Math.max(box.east, longitude!);
    box.south = Math.min(box.south, latitude!);
    box.north = Math.max(box.north, latitude!);
  }
  const shrink = Math.cos((((box.south + box.north) / 2) * Math.PI) / 180);
  let twice = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const [x1, y1] = ring[index]!;
    const [x2, y2] = ring[(index + 1) % ring.length]!;
    twice += x1! * shrink * y2! - x2! * shrink * y1!;
  }
  return { polygon, ring, box, area: Math.abs(twice) / 2 };
}

/** The gap between two boxes in degrees, longitudes shortened by latitude and wrapped at 180°. */
function gapBetween(a: Box, b: Box): number {
  const latitude = Math.max(0, a.south - b.north, b.south - a.north);
  let longitude = Infinity;
  for (const shift of [-360, 0, 360])
    longitude = Math.min(
      longitude,
      Math.max(0, a.west - (b.east + shift), b.west + shift - a.east),
    );
  const middle = (a.south + a.north + b.south + b.north) / 4;
  return Math.hypot(latitude, longitude * Math.cos((middle * Math.PI) / 180));
}

/**
 * A region's polygons split into its main body (its largest polygon first, then every polygon
 * joined to it by small gaps) and its far parts (largest first).
 */
export function splitMainBody(feature: FrameFeature): {
  main: Polygon[];
  far: Polygon[];
} {
  const parts = polygonsOf(feature.geometry)
    .map(partOf)
    .filter((part): part is Part => part !== null);
  if (parts.length === 0) return { main: [], far: [] };
  parts.sort((a, b) => b.area - a.area);
  const kept = [parts[0]!];
  let rest = parts.slice(1);
  for (let grew = true; grew && rest.length > 0;) {
    grew = false;
    const next: Part[] = [];
    for (const part of rest) {
      if (
        kept.some((body) => gapBetween(body.box, part.box) <= MAIN_BODY_GAP)
      ) {
        kept.push(part);
        grew = true;
      } else next.push(part);
    }
    rest = next;
  }
  return {
    main: kept.map((part) => part.polygon),
    far: rest.map((part) => part.polygon),
  };
}

/** The outer rings of a region's main body. */
export function mainBodyRings(feature: FrameFeature): Ring[] {
  return splitMainBody(feature).main.map((polygon) => polygon[0]!);
}

function mercatorY(latitude: number): number {
  const clamped = Math.max(-LATITUDE_LIMIT, Math.min(LATITUDE_LIMIT, latitude));
  return -Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
}

/** The library's padding around a fitted map: 5% of the shorter side, at least 8 px. */
export function framePadding(width: number, height: number): number {
  const auto = Math.max(8, Math.round(Math.min(width, height) * 0.05));
  return Math.max(0, Math.min(auto, Math.min(width, height) / 3));
}

/**
 * The Mercator scale and translate that fit the main bodies of `features` into a plot of
 * `width` × `height`, drawn around the library's centre. Null when nothing can be framed.
 */
export function frameMainBodies(
  features: readonly FrameFeature[],
  width: number,
  height: number,
): MapFrame | null {
  const pad = framePadding(width, height);
  if (width - 2 * pad <= 0 || height - 2 * pad <= 0) return null;
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const feature of features)
    for (const ring of mainBodyRings(feature))
      for (const [longitude, latitude] of ring) {
        const x = (longitude! * Math.PI) / 180;
        const y = mercatorY(latitude!);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  const scale = Math.min(
    (width - 2 * pad) / Math.max(right - left, 1e-9),
    (height - 2 * pad) / Math.max(bottom - top, 1e-9),
  );
  const translate: [number, number] = [
    width / 2 - (scale * (left + right)) / 2,
    height / 2 -
      scale * ((top + bottom) / 2 - mercatorY(LIBRARY_CENTER_LATITUDE)),
  ];
  return Number.isFinite(scale) && scale > 0 && translate.every(Number.isFinite)
    ? { scale, translate }
    : null;
}
