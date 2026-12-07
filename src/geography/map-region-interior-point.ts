type Point = [longitude: number, latitude: number];
type Ring = readonly (readonly number[])[];
type Polygon = readonly Ring[];
type PolygonalGeometry =
  | { readonly type: "Polygon"; readonly coordinates: Polygon }
  | { readonly type: "MultiPolygon"; readonly coordinates: readonly Polygon[] };

function unwrapRing(ring: Ring, reference: number): Point[] | null {
  const points: Point[] = [];
  let previous = reference;
  for (const [longitude, latitude] of ring) {
    if (
      longitude === undefined ||
      latitude === undefined ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      Math.abs(longitude) > 180 ||
      Math.abs(latitude) > 90
    )
      return null;
    const unwrapped =
      longitude + 360 * Math.round((previous - longitude) / 360);
    points.push([unwrapped, latitude]);
    previous = unwrapped;
  }
  const first = points[0];
  if (!first || points.length < 3 || Math.abs(previous - first[0]) > 180)
    return null;

  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]!;
    const [nextX, nextY] = points[(i + 1) % points.length]!;
    twiceArea +=
      (x - first[0]) * (nextY - first[1]) - (y - first[1]) * (nextX - first[0]);
  }
  return twiceArea === 0 ? null : points;
}

function longitudeCrossings(
  rings: readonly Point[][],
  latitude: number,
): number[] {
  const crossings: number[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = ring[i]!;
      const [nextX, nextY] = ring[(i + 1) % ring.length]!;
      if (y > latitude !== nextY > latitude) {
        crossings.push(x + ((nextX - x) * (latitude - y)) / (nextY - y));
      }
    }
  }
  return crossings.sort((a, b) => a - b);
}

/** Choose a point inside a boundary part on a line that avoids ring vertices. */
export function findRegionInteriorPoint(
  geometry: PolygonalGeometry | null,
): Point | null {
  if (!geometry) return null;
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  let best: Point | null = null;
  let bestWidth = 0;
  for (const polygon of polygons) {
    const reference = polygon[0]?.[0]?.[0] ?? 0;
    const rings = polygon.map((ring) => unwrapRing(ring, reference));
    if (!rings.every((ring) => ring !== null)) continue;

    const levels = [
      ...new Set(rings.flatMap((ring) => ring.map(([, latitude]) => latitude))),
    ].sort((a, b) => a - b);
    const south = levels[0];
    const north = levels.at(-1);
    if (south === undefined || north === undefined || south === north) continue;
    const center = (south + north) / 2;
    const upper = levels.findIndex((latitude) => latitude > center);
    const rows = new Set([
      (levels[upper - 1]! + levels[upper]!) / 2,
      (south + levels[1]!) / 2,
      (north + levels.at(-2)!) / 2,
    ]);

    for (const latitude of rows) {
      if (levels.includes(latitude)) continue;
      const crossings = longitudeCrossings(rings, latitude);
      // The crossings alternate between entering and leaving a filled span,
      // including when the scan crosses a hole.
      for (let i = 1; i < crossings.length; i += 2) {
        const west = crossings[i - 1]!;
        const east = crossings[i]!;
        const width = east - west;
        if (width <= bestWidth) continue;
        const longitude = (west + east) / 2;
        if (longitude <= west || longitude >= east) continue;
        bestWidth = width;
        best = [
          longitude < -180 || longitude >= 180
            ? ((((longitude + 180) % 360) + 360) % 360) - 180
            : longitude,
          latitude,
        ];
      }
    }
  }
  return best;
}
