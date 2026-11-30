#!/usr/bin/env node
/**
 * Rebuild every fixture (`<name>.svg` and `<name>.meta.json` beside its
 * builder, plus `<name>.yaml` when the builder exports `file`, DG-183) and
 * audit each. Exits 1 when any fixture has findings.
 *
 *   node fixtures/build-all.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { formatFindings, writeIllustration } from "../kit/index.mjs";

export const FIXTURES = Object.freeze([
  "slab",
  "disc-stack",
  "screen-card",
  "cube",
  "hexagon-hub",
  "ring",
  "freehand-prop",
  "layer-pile",
  "data-warehouse",
  "cloud-platform",
  "analytics-dashboard",
  "ai-model",
  "developer-api",
  "edge-device",
  "live-warehouse",
  "fan-out",
  "hub-and-spokes",
  "cycle-ring",
  "stacked-cards",
  "exploded-stack",
  "layered-platform",
  "line-compute-store",
  "line-crate",
  "line-gauge",
]);

export const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));

const load = (name) => import(pathToFileURL(`${FIXTURE_DIR}/${name}.mjs`).href);

/** Import a fixture's builder and return its `{ svg, meta }`. */
export async function buildFixture(name) {
  return (await load(name)).build();
}

async function main() {
  let total = 0;
  for (const name of FIXTURES) {
    const mod = await load(name);
    const built = mod.build();
    const result = await writeIllustration(FIXTURE_DIR, name, built);
    if (mod.file) writeFileSync(`${FIXTURE_DIR}/${name}.yaml`, mod.file(built));
    total += result.findings.length;
    for (const line of formatFindings(`${name}.svg`, result.findings))
      console.log(line);
    console.log(
      `${name}: ${result.findings.length} finding(s); ${result.stats.parts} parts, ${result.stats.elements} elements, ${result.stats.bytes} bytes`,
    );
  }
  return total ? 1 : 0;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  process.exitCode = await main();
}
