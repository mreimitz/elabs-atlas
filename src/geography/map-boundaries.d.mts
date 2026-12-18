import type { ChartSpecGeo } from "@elabs-ai/components-charts";

export const MAP_BOUNDARY_DIRECTORY: string;

export type MapBoundaryLayer = Exclude<ChartSpecGeo, string> & {
  source?: {
    name: string;
    tag: string;
    viewpoint: string;
    credit: string;
    license: string;
    subdivisionReference?: { name: string; commit: string; license: string };
  };
  coverage?: {
    omittedFeatures?: { id: string; name: string; reason: string }[];
    missingSubdivisions?: { id: string; name: string; reason: string }[];
  };
};

/** DG-566: serve `collection` for `layer` from now on, without a request (an offline page). */
export function provideMapBoundaries(
  layer: string,
  collection: MapBoundaryLayer | null,
): void;

/** Load the world layer or a country layer by Natural Earth country code. */
export function loadMapBoundaries(
  scope?: string,
  options?: { signal?: AbortSignal },
): Promise<MapBoundaryLayer | null>;
