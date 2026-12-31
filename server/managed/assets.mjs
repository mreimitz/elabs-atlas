import { constants } from "node:fs";
import { lstat, readdir, realpath, open } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { requireManagedBuild } from "./build-marker.mjs";

const mimeTypes = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
  }),
);
const privateSegments = new Set([
  "workspace",
  "catalog",
  "src",
  "source",
  "server",
  "schema",
  "node_modules",
  "docs",
  "scripts",
]);

export function isPrivatePath(path) {
  return path
    .split("/")
    .some(
      (part) => part.startsWith(".") || privateSegments.has(part.toLowerCase()),
    );
}

const MAP_BOUNDARY_PREFIX = "/assets/map-boundaries/";

function permitted(path) {
  if (isPrivatePath(path)) return false;
  if (path.startsWith(MAP_BOUNDARY_PREFIX)) {
    return /^\/assets\/map-boundaries\/v[1-9][0-9]*\/(?:world|[A-Z0-9]{3})\.json$/.test(
      path,
    );
  }
  if (
    [
      "/index.html",
      // The organization pack's favicon (docs/organization-pack.md, "Brand").
      "/favicon.svg",
      "/favicon.png",
      "/favicon.ico",
      "/viewer.template.json",
      // DG-474: the live figure code, fetched only by a publish of a page with a figure.
      "/viewer.live.json",
      // DG-560: the offline page of a chart, fetched only by its export.
      "/viewer.chart.json",
      // DG-591: the offline page of a table, fetched only by its download.
      "/viewer.table.json",
      "/icons/index.json",
    ].includes(path)
  )
    return true;
  return (
    (path.startsWith("/assets/") || path.startsWith("/icons/")) &&
    mimeTypes.has(extname(path)) &&
    ![".html", ".json"].includes(extname(path))
  );
}

/** Snapshot only public build assets, never arbitrary files dropped into dist. */
export async function loadAssets(distDir) {
  const configuredRoot = resolve(distDir);
  if ((await lstat(configuredRoot)).isSymbolicLink())
    throw new Error("Asset root must not be a symlink.");
  // Canonicalize OS directory aliases (e.g. macOS /var -> /private/var) once.
  const root = await realpath(configuredRoot);
  await requireManagedBuild(root);
  const assets = new Map();
  async function visit(relative = "") {
    for (const entry of await readdir(join(root, relative), {
      withFileTypes: true,
    })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink() || isPrivatePath(`/${child}`)) continue;
      if (
        entry.isDirectory() &&
        (child === "assets" ||
          child === "icons" ||
          child.startsWith("assets/") ||
          child.startsWith("icons/"))
      )
        await visit(child);
      else if (entry.isFile() && permitted(`/${child}`)) {
        const stat = await lstat(join(root, child));
        const assetUrl = `/${child}`;
        assets.set(assetUrl, {
          path: join(root, child),
          ...(assetUrl.startsWith(MAP_BOUNDARY_PREFIX)
            ? { exactUrl: assetUrl }
            : {}),
          dev: stat.dev,
          ino: stat.ino,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          mime: mimeTypes.get(extname(child)),
        });
      }
    }
  }
  await visit();
  if (!assets.has("/index.html"))
    throw new Error("Built frontend entry is unavailable.");
  return assets;
}

/**
 * Recheck every path component and open without following a replaced final symlink.
 * `transform`, when given, rewrites the file's text before it is sent (the entry page's
 * organization names, organization-meta.mjs).
 */
export async function serveAsset(req, res, asset, transform = null) {
  if (asset.exactUrl && req.url?.split("?")[0] !== asset.exactUrl) return false;
  if ((await realpath(asset.path)) !== asset.path) return false;
  const file = await open(
    asset.path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.dev !== asset.dev ||
      stat.ino !== asset.ino ||
      stat.size !== asset.size ||
      stat.mtimeMs !== asset.mtimeMs
    )
      return false;
    if (transform) {
      const body = Buffer.from(
        transform(await file.readFile({ encoding: "utf8" })),
        "utf8",
      );
      res.writeHead(200, {
        "Content-Type": asset.mime,
        "Content-Length": body.length,
      });
      res.end(req.method === "HEAD" ? undefined : body);
      return true;
    }
    res.writeHead(200, {
      "Content-Type": asset.mime,
      "Content-Length": stat.size,
    });
    if (req.method === "HEAD") res.end();
    else {
      const stream = file.createReadStream({ autoClose: false });
      await new Promise((resolve, reject) => {
        stream.on("error", reject);
        res.on("close", () => {
          stream.destroy();
          resolve();
        });
        res.on("finish", resolve);
        stream.pipe(res);
      });
    }
    return true;
  } finally {
    await file.close();
  }
}
