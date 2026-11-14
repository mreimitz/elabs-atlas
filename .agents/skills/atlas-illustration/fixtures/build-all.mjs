#!/usr/bin/env node
/**
 * Rebuild every fixture (`<name>.svg` and `<name>.meta.json` beside its
 * builder) and audit each. Exits 1 when any fixture has findings.
 *
 *   node fixtures/build-all.mjs
 */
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
]);

export const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));

/** Import a fixture's builder and return its `{ svg, meta }`. */
export async function buildFixture(name) {
  const mod = await import(pathToFileURL(`${FIXTURE_DIR}/${name}.mjs`).href);
  return mod.build();
}

async function main() {
  let total = 0;
  for (const name of FIXTURES) {
    const result = await writeIllustration(
      FIXTURE_DIR,
      name,
      await buildFixture(name),
    );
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
