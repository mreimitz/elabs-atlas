/**
 * Write a rendered illustration as `<dir>/<name>.svg` plus its sidecar
 * `<dir>/<name>.meta.json`, then audit the pair.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { audit } from "./audit.mjs";
import { metaJson } from "./scene.mjs";

export async function writeIllustration(dir, name, { svg, meta }) {
  mkdirSync(dir, { recursive: true });
  const svgPath = join(dir, `${name}.svg`);
  const metaPath = join(dir, `${name}.meta.json`);
  writeFileSync(svgPath, svg);
  writeFileSync(metaPath, metaJson(meta));
  const result = await audit(svg, { meta });
  return { svgPath, metaPath, ...result };
}
