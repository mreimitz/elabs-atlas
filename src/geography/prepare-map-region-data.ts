import {
  matchMapRegions,
  type RegionFeature,
  type RegionLayer,
} from "./match-map-regions";

interface MapRegionObservation {
  readonly region: unknown;
  readonly value: unknown;
  readonly symbolSize?: unknown;
}

function finiteMeasure(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** Prepare a drawing layer and retain the original features in matching diagnostics. */
export function prepareMapRegionData<Layer extends RegionLayer<RegionFeature>>(
  layer: Layer,
  observations: readonly MapRegionObservation[],
) {
  const source: RegionLayer<Layer["features"][number]> = layer;
  const matching = matchMapRegions(
    source,
    observations.map(({ region }) => region),
  );
  const duplicates = new Set(
    matching.duplicateRegions.map(({ feature }) => feature),
  );
  const byFeature = new Map<Layer["features"][number], MapRegionObservation>();
  for (const [rowIndex, observation] of observations.entries()) {
    const feature = matching.matches[rowIndex];
    if (feature && !duplicates.has(feature))
      byFeature.set(feature, observation);
  }

  const features = source.features.map((feature) => {
    const observation = byFeature.get(feature);
    return {
      ...feature,
      properties: {
        ...feature.properties,
        value: finiteMeasure(observation?.value),
        symbolSize: finiteMeasure(observation?.symbolSize),
      },
    };
  });
  return { layer: { ...layer, features }, matching };
}
