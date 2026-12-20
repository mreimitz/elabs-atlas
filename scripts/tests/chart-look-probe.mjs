/**
 * DG-557: takes pictures of charts, for a person to look at (run by hand; not part of
 * `pnpm check`). Each case of a JSON file is drawn as the older chart block of a document
 * (`before`: its attributes and body), as a chart of its own (`after`: the chart's source), or both
 * next to each other, in the light and the dark theme.
 *
 *   node scripts/tests/chart-look-probe.mjs cases.json output-folder
 *
 * A case: `{ name, width?: "full" | "column" | "phone", before?, after? }`. Writes
 * `<name>.<light|dark>.png`; exits 1 when the page reports an error or a chart was refused. The
 * drawing is `../chart-look-draw.mjs`.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { drawChartLooks, lookCacheDir } from "../chart-look-draw.mjs";

const [file, out] = process.argv.slice(2);
if (!file || !out) {
  console.error("Usage: chart-look-probe.mjs <cases.json> <output folder>");
  process.exit(2);
}
const cases = JSON.parse(await readFile(file, "utf8"));
await mkdir(out, { recursive: true });
const { pictures, problems } = await drawChartLooks(cases, {
  cacheDir: lookCacheDir(out),
});
for (const [name, byScheme] of pictures)
  for (const [scheme, png] of Object.entries(byScheme))
    await writeFile(join(out, `${name}.${scheme}.png`), png);
for (const problem of new Set(
  problems.map(({ name, problem }) => (name ? `${name}: ${problem}` : problem)),
))
  console.error(problem);
console.log(`${cases.length} cases drawn in ${out}`);
process.exitCode = problems.length ? 1 : 0;
