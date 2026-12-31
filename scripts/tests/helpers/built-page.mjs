/**
 * DG-619: one browser harness page built the way the product is built, served on its own port.
 *
 * The build loads the app's own vite.config.ts, so its plugins, organization pack, CSS steps and
 * minifying are those of `pnpm build`; only the entry page and the folders differ. The hosted
 * image's build (scripts/build-managed.mjs) lists the same plugins itself: a change to that list
 * does not reach this page. The build runs in a child Node process with NODE_ENV=production: a
 * Vite dev server in the caller's process has already set NODE_ENV to "development", which would
 * build React's development code.
 *
 * Output and Vite's cache go to one fresh folder under the system's temporary folder, removed by
 * `close()` and when the build or the server fails. The server sends what the hosted server sends
 * for the app's files that matters to a load time: `Cache-Control: no-store` and no compression
 * (server/managed/http.mjs, assets.mjs). It answers no `/api/` request; `apiRequests` lists any
 * that reached it, so a test that mocks the API can tell that all were intercepted, and `missing`
 * lists every other path it had no file for: a page without its fonts would be ready too early.
 */
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
import { promisify } from "node:util";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
};

/**
 * Builds `entry` (an HTML page, relative to `root`) and serves it on a free 127.0.0.1 port.
 * Returns `{ url, directory, apiRequests, missing, close }`.
 */
export async function serveBuiltPage({ root, entry }) {
  const directory = await mkdtemp(join(tmpdir(), "atlas-built-page-"));
  const remove = () => rm(directory, { recursive: true, force: true });
  try {
    const site = join(directory, "site");
    await promisify(execFile)(
      process.execPath,
      [
        // As the product build (package.json, "build").
        "--max-old-space-size=8192",
        fileURLToPath(import.meta.url),
        resolve(root),
        entry,
        site,
        join(directory, "cache"),
      ],
      {
        env: { ...process.env, NODE_ENV: "production" },
        maxBuffer: 16_000_000,
        // About 80 s on a busy machine; a build that hangs ends the check, not the script.
        timeout: 300_000,
      },
    );
    const apiRequests = [],
      missing = [];
    const server = createServer(async (request, response) => {
      let path;
      try {
        path = decodeURIComponent(
          new URL(request.url, "http://127.0.0.1").pathname,
        );
      } catch {
        missing.push(request.url);
        response.writeHead(400, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
      const file = join(site, path);
      const api = path.startsWith("/api/");
      if (api) apiRequests.push(path);
      const found =
        file.startsWith(site + sep) &&
        (await stat(file).catch(() => null))?.isFile();
      if (!found) {
        if (!api) missing.push(path);
        response.writeHead(404, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
      response.writeHead(200, {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      });
      createReadStream(file)
        .on("error", () => response.destroy())
        .pipe(response);
    });
    await new Promise((done, failed) => {
      server.once("error", failed);
      server.listen(0, "127.0.0.1", done);
    });
    return {
      url: `http://127.0.0.1:${server.address().port}/${entry}`,
      directory,
      apiRequests,
      missing,
      async close() {
        server.closeAllConnections();
        await new Promise((done) => server.close(done));
        await remove();
      },
    };
  } catch (error) {
    await remove();
    throw error;
  }
}

// The child process of `serveBuiltPage`: the product build of one page.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [root, entry, outDir, cacheDir] = process.argv.slice(2);
  const { build } = await import("vite");
  await build({
    root,
    configFile: join(root, "vite.config.ts"),
    mode: "production",
    logLevel: "error",
    // Never the running app's cache (vite.config.ts names one).
    cacheDir,
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: { input: join(root, entry) },
    },
  });
}
