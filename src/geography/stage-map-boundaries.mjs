import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { MAP_BOUNDARY_DIRECTORY } from "./map-boundaries.mjs";

/** Copy only the packaged geometry layers into the release's public assets. */
export async function stageMapBoundaries(from, outDir) {
  const source = join(from, "public", MAP_BOUNDARY_DIRECTORY);
  const destination = join(outDir, MAP_BOUNDARY_DIRECTORY);
  const entries = await readdir(source, { withFileTypes: true }).catch(
    (error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    },
  );
  if (!entries) return;
  const layers = entries.filter(
    (entry) =>
      entry.isFile() && /^(?:world|[A-Z0-9]{3})\.json$/.test(entry.name),
  );
  if (!layers.some((entry) => entry.name === "world.json")) {
    throw new Error("The packaged world boundary layer is missing.");
  }
  await mkdir(destination, { recursive: true });
  await Promise.all(
    layers.map(({ name }) =>
      copyFile(join(source, name), join(destination, name)),
    ),
  );
}
