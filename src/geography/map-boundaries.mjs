export const MAP_BOUNDARY_DIRECTORY = "assets/map-boundaries/v1";

/**
 * DG-566: layers a page carries itself. An offline page holds the one layer its map draws and
 * hands it over before it draws, so the map never asks a server.
 */
const provided = new Map();

/** Serve `collection` for `layer` from now on, without a request; null: the page has none. */
export function provideMapBoundaries(layer, collection) {
  provided.set(layer, collection);
}

export async function loadMapBoundaries(scope = "world", { signal } = {}) {
  const code = typeof scope === "string" ? scope.trim().toUpperCase() : "";
  const layer = scope === "world" ? scope : code;
  if (layer !== "world" && !/^[A-Z0-9]{3}$/.test(layer)) return null;
  if (provided.has(layer)) return provided.get(layer);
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
