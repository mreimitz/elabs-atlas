export const MAP_BOUNDARY_DIRECTORY = "assets/map-boundaries/v1";

export async function loadMapBoundaries(scope = "world", { signal } = {}) {
  const code = typeof scope === "string" ? scope.trim().toUpperCase() : "";
  const layer = scope === "world" ? scope : code;
  if (layer !== "world" && !/^[A-Z0-9]{3}$/.test(layer)) return null;
  const response = await fetch(`/${MAP_BOUNDARY_DIRECTORY}/${layer}.json`, {
    headers: { Accept: "application/json" },
    redirect: "error",
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `Map boundaries for ${layer} could not be loaded (HTTP ${response.status}).`,
    );
  }
  const data = await response.json();
  if (data?.type !== "FeatureCollection" || !Array.isArray(data.features)) {
    throw new Error(
      `Map boundaries for ${layer} are not a GeoJSON FeatureCollection.`,
    );
  }
  return data;
}
