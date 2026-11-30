/**
 * DG-474: a page without a figure loads neither the live figure engine nor three. Run on the
 * production build it inspects, right after `vite build` (`pnpm build`), or on a named folder:
 * `node scripts/check-live-build.mjs [dist]`. Exits 1 on a violation.
 *
 * - The app: no chunk in the static import closure of the page's entry scripts and module
 *   preloads carries three or the reference engine; both are in chunks outside it, loaded only
 *   when a figure node mounts (`src/illustration/live/host-load.mjs`).
 * - The published viewer: its template (`viewer.template.json`, fetched by every publish) is the
 *   viewer's code and stylesheet only and carries neither; the live figure code
 *   (`viewer.live.json`, fetched only by a publish of a page with a figure) carries both.
 *
 * Chunks are recognised by text the minifier keeps: three's own warning prefix and the stage's
 * plate stylesheet. The sizes measured (raw and gzip) are printed.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/** Text only three's build carries. */
export const THREE = "THREE.WebGLRenderer";
/** Text only the reference engine's stage carries (its plate stylesheet). */
export const ENGINE = ".kl-view {";
const MARKERS = [
  ["three", THREE],
  ["the reference engine", ENGINE],
];

export const sizeOf = (text) =>
  `${Buffer.byteLength(text)} B raw, ${gzipSync(text).length} B gzip`;

/** The chunk files a module statically imports or re-exports (never `import(...)`). */
export function staticImports(file, text) {
  const out = [];
  for (const match of text.matchAll(
    /\b(?:import|export)\s*(?:[\w$*{},\s]*?from\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g,
  ))
    out.push(resolve(dirname(file), match[1]));
  return out;
}

/** The page's entry scripts and module preloads, as paths below `dist`. */
export function entryScripts(html, dist) {
  return [
    ...html.matchAll(/<script\b[^>]*\bsrc="([^"]+\.js)"/g),
    ...html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g),
  ]
    .map((match) => match[1])
    .filter((url) => url.startsWith("/"))
    .map((url) => join(dist, url.slice(1)));
}

/** Checks the build in `dist`; returns the violations and the sizes it measured. */
export function checkLiveBuild(dist) {
  const errors = [];
  const sizes = [];
  const read = (file) => readFileSync(file, "utf8");
  const index = join(dist, "index.html");
  if (!existsSync(index))
    return { errors: [`${index} is missing: no production build`], sizes };

  // The app: the closure every page loads.
  const roots = entryScripts(read(index), dist);
  if (!roots.length) errors.push("index.html has no entry scripts");
  const closure = new Set();
  const queue = [...roots];
  let entryText = "";
  while (queue.length) {
    const file = queue.pop();
    if (closure.has(file)) continue;
    closure.add(file);
    if (!existsSync(file)) {
      errors.push(
        `${relative(dist, file)} is loaded by every page but missing`,
      );
      continue;
    }
    const text = read(file);
    entryText += text;
    for (const [what, marker] of MARKERS)
      if (text.includes(marker))
        errors.push(
          `${relative(dist, file)} is loaded by every page and carries ${what}`,
        );
    queue.push(...staticImports(file, text));
  }
  sizes.push(`app entry closure: ${closure.size} chunks, ${sizeOf(entryText)}`);
  const assets = join(dist, "assets");
  const chunks = existsSync(assets)
    ? readdirSync(assets)
        .filter((name) => name.endsWith(".js"))
        .map((name) => join(assets, name))
    : [];
  for (const [what, marker] of MARKERS) {
    const holders = chunks.filter(
      (file) => !closure.has(file) && read(file).includes(marker),
    );
    if (!holders.length)
      errors.push(`the app carries ${what} in no chunk of its own`);
    for (const file of holders)
      sizes.push(`app ${what}: ${relative(dist, file)}, ${sizeOf(read(file))}`);
  }

  // The published viewer.
  const templateFile = join(dist, "viewer.template.json");
  const liveFile = join(dist, "viewer.live.json");
  if (!existsSync(templateFile)) errors.push("viewer.template.json is missing");
  else {
    const template = JSON.parse(read(templateFile));
    const keys = Object.keys(template).sort().join(",");
    if (keys !== "code,css")
      errors.push(`viewer.template.json has ${keys}, not just code,css`);
    for (const [what, marker] of MARKERS)
      if (String(template.code).includes(marker))
        errors.push(`the viewer's own code carries ${what}`);
    sizes.push(`viewer template file: ${sizeOf(read(templateFile))}`);
  }
  if (!existsSync(liveFile)) errors.push("viewer.live.json is missing");
  else {
    const { code } = JSON.parse(read(liveFile));
    if (typeof code !== "string")
      errors.push("viewer.live.json has no live figure code");
    else {
      for (const [what, marker] of MARKERS)
        if (!code.includes(marker))
          errors.push(`the viewer's live figure code lacks ${what}`);
      sizes.push(`viewer live figure code: ${sizeOf(code)}`);
    }
  }
  return { errors, sizes };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const dist = resolve(
    process.argv[2] ?? fileURLToPath(new URL("../dist", import.meta.url)),
  );
  const { errors, sizes } = checkLiveBuild(dist);
  for (const line of sizes) console.log(`live figure build: ${line}`);
  if (errors.length) {
    for (const line of errors) console.error(`live figure build: ${line}`);
    process.exit(1);
  }
  console.log(
    "live figure build: a page without a figure loads neither three nor the reference engine",
  );
}
