/**
 * DG-566: the drawing of a filled map. chart-map-model.mjs works out every row and text; this
 * loads the border layer the map names (src/geography), matches the rows to its regions and draws
 * them with the chart library's `ChoroplethChart`.
 *
 * - Until the layer is served (Atlas ships no borders yet, `MAP_BORDERS_SHIPPED`), the frame says
 *   so in the chart's language; it never draws an empty map.
 * - A region without data is hatched; what the emphasis sets apart is striped, and on a
 *   walkthrough step the map zooms to it.
 * - The key sits below the map on a phone; there each note becomes a numbered marker listed under
 *   the map (the library's narrow tier).
 */
import { useEffect, useMemo, useState } from "react";
import {
  ChoroplethChart,
  ChoroplethFeatureComponent,
  ChoroplethTooltip,
  useChoropleth,
  useChoroplethZoom,
  type ChartAnnotation,
  type ChoroplethFeature,
} from "@elabs-ai/components-charts";
import {
  loadMapBoundaries,
  type MapBoundaryLayer,
} from "../geography/map-boundaries.mjs";
import { prepareMapRegionData } from "../geography/prepare-map-region-data";
import { findRegionInteriorPoint } from "../geography/map-region-interior-point";
import type { MapDrawing } from "./chart-map-model.mjs";

/** The feature property that marks what the emphasis sets apart. */
const APART_KEY = "apart";
/** The most a walkthrough step zooms in. */
const ZOOM_MAX = 4;

type Loaded =
  | { state: "loading" }
  | { state: "missing" }
  | { state: "ready"; layer: MapBoundaryLayer };

type Geometry = Parameters<typeof findRegionInteriorPoint>[0];

function useBorderLayer(layer: string): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  useEffect(() => {
    const abort = new AbortController();
    setLoaded({ state: "loading" });
    loadMapBoundaries(layer, { signal: abort.signal }).then(
      (found) => {
        if (abort.signal.aborted) return;
        setLoaded(
          found ? { state: "ready", layer: found } : { state: "missing" },
        );
      },
      () => {
        if (!abort.signal.aborted) setLoaded({ state: "missing" });
      },
    );
    return () => abort.abort();
  }, [layer]);
  return loaded;
}

/** Every projected point of a geometry, for its screen bounds. */
function* coordinatesOf(geometry: ChoroplethFeature["geometry"]) {
  if (!geometry) return;
  const rings =
    geometry.type === "Polygon"
      ? geometry.coordinates
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates.flat()
        : [];
  for (const ring of rings)
    for (const point of ring) yield point as [number, number];
}

/** DG-566: a walkthrough step that sets regions apart frames them. */
function ZoomToRegions({ places }: { places: Set<string> }) {
  const { features, projectPoint, width, height } = useChoropleth();
  const { zoom } = useChoroplethZoom();
  useEffect(() => {
    if (!zoom || width <= 0 || height <= 0) return;
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const feature of features) {
      if (!places.has(String(feature.properties?.[APART_KEY] ?? ""))) continue;
      for (const point of coordinatesOf(feature.geometry)) {
        const projected = projectPoint(point);
        if (!projected) continue;
        left = Math.min(left, projected[0]);
        right = Math.max(right, projected[0]);
        top = Math.min(top, projected[1]);
        bottom = Math.max(bottom, projected[1]);
      }
    }
    if (!Number.isFinite(left)) return;
    const scale = Math.max(
      1,
      Math.min(
        ZOOM_MAX,
        0.8 *
          Math.min(
            width / Math.max(1, right - left),
            height / Math.max(1, bottom - top),
          ),
      ),
    );
    zoom.setTransformMatrix({
      scaleX: scale,
      scaleY: scale,
      translateX: width / 2 - scale * ((left + right) / 2),
      translateY: height / 2 - scale * ((top + bottom) / 2),
      skewX: 0,
      skewY: 0,
    });
    return () => zoom.reset();
  }, [features, height, places, projectPoint, width, zoom]);
  return null;
}

export function MapView({ drawing }: { drawing: MapDrawing }) {
  const loaded = useBorderLayer(drawing.layer);
  const layer = loaded.state === "ready" ? loaded.layer : null;

  const prepared = useMemo(() => {
    if (!layer) return null;
    // One observation per data row, so a finding names the row the author sees.
    const count = Math.max(0, ...drawing.rows.map((row) => row.row + 1));
    const observations = Array.from({ length: count }, () => ({
      region: null as unknown,
      value: null as unknown,
      symbolSize: null as unknown,
    }));
    for (const row of drawing.rows)
      observations[row.row] = {
        region: row.place,
        value: row.value,
        symbolSize: row.symbol,
      };
    const { layer: data, matching } = prepareMapRegionData(layer, observations);
    const apart = new Map<unknown, string>();
    for (const row of drawing.rows) {
      const feature = matching.matches[row.row];
      if (row.setApart && feature) apart.set(feature, drawing.apartLabel);
    }
    const drawn = data.features as readonly ChoroplethFeature[];
    const features = drawn.map((feature: ChoroplethFeature, index: number) => {
      const label = apart.get(layer.features[index]);
      return label
        ? {
            ...feature,
            properties: { ...feature.properties, [APART_KEY]: label },
          }
        : feature;
    });
    return {
      data: { type: "FeatureCollection" as const, features },
      matching,
    };
  }, [drawing, layer]);

  const annotations = useMemo<ChartAnnotation[]>(() => {
    if (!prepared) return [];
    const notes: ChartAnnotation[] = [];
    for (const note of drawing.notes) {
      const row = drawing.rows.find((item) => item.place === note.place);
      const feature = row ? prepared.matching.matches[row.row] : null;
      const point = feature
        ? findRegionInteriorPoint(
            (feature as { geometry?: Geometry }).geometry ?? null,
          )
        : null;
      if (point)
        notes.push({ kind: "text", x: point[0], y: point[1], text: note.text });
    }
    return notes;
  }, [drawing.notes, drawing.rows, prepared]);

  const zoomPlaces = useMemo(
    () => (drawing.zoomTo ? new Set([drawing.apartLabel]) : null),
    [drawing.zoomTo, drawing.apartLabel],
  );

  if (loaded.state !== "ready" || !prepared)
    return (
      <div
        data-part="chart-map-unavailable"
        role={loaded.state === "loading" ? "status" : "note"}
        aria-busy={loaded.state === "loading"}
        className="flex min-h-40 items-center justify-center rounded-sm border border-dashed px-6 py-8 text-center text-sm text-muted-foreground"
      >
        {loaded.state === "loading" ? "" : drawing.unavailable}
      </div>
    );

  const valueOf = (feature: ChoroplethFeature) => {
    const value = feature.properties?.value;
    return typeof value === "number" && Number.isFinite(value)
      ? value
      : undefined;
  };
  const anyApart = drawing.rows.some((row) => row.setApart);
  return (
    <div data-part="chart-map" data-layer={drawing.layer}>
      <ChoroplethChart
        data={prepared.data}
        scale={{ ...drawing.scale, key: "value" }}
        legend={{
          title: drawing.legend.title,
          position: drawing.legend.position,
        }}
        fitToData={drawing.fit === "data"}
        labels={drawing.labels ? { key: "name" } : undefined}
        inset={drawing.inset ? { kind: "main" } : undefined}
        symbols={drawing.symbols ? { sizeKey: "symbolSize" } : undefined}
        overlayBy={
          anyApart ? { key: APART_KEY, pattern: "stripes" } : undefined
        }
        annotations={annotations}
        zoom={zoomPlaces !== null}
        accessibleDescription={drawing.description}
        keyboardNav={{
          getFeatureValue: valueOf,
          valueLabel: drawing.valueLabel,
        }}
      >
        <ChoroplethFeatureComponent noDataFill="hatch" />
        <ChoroplethTooltip
          getFeatureValue={valueOf}
          valueLabel={drawing.valueLabel}
        />
        {zoomPlaces ? <ZoomToRegions places={zoomPlaces} /> : null}
      </ChoroplethChart>
    </div>
  );
}
