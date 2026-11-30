import { createRequire } from "node:module";
import { CHROMIUM_ARGS, SERVICE_TOKEN, startRenderServer } from "./service.mjs";

/**
 * Entry point of the render service container (`node services/render/start.mjs`).
 *
 * Environment:
 * - `ATLAS_RENDER_SERVICE_TOKEN` (required, 32 to 512 visible ASCII characters, the web
 *   server's rule): the bearer the Atlas web server presents on `POST /v1/jobs`.
 * - `ATLAS_RENDER_ALLOWED_ORIGINS` (required): comma-separated origins a job may name, each
 *   `https:`, or `http:` only on a host private to the network (service.mjs, `privateNetworkHost`):
 *   the web server's public https origin (`ATLAS_PUBLIC_ORIGIN`), the one it binds grants and
 *   jobs to. Any other origin is refused before the browser is used.
 * - `ATLAS_HOST` (default 127.0.0.1; the image sets 0.0.0.0) and `PORT` (default 8090).
 *
 * The image carries only `playwright-core`; a repository checkout resolves it through
 * `@playwright/test`.
 */
const require = createRequire(import.meta.url);

async function loadChromium() {
  for (const name of ["playwright-core", "@playwright/test"]) {
    try {
      require.resolve(name);
    } catch {
      continue;
    }
    return (await import(name)).chromium;
  }
  throw new Error("Neither playwright-core nor @playwright/test is installed.");
}

function fatal(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

const token = process.env.ATLAS_RENDER_SERVICE_TOKEN;
if (!token || !SERVICE_TOKEN.test(token))
  fatal(
    "ATLAS_RENDER_SERVICE_TOKEN must be set (32 to 512 visible ASCII characters).",
  );
const allowedOrigins = process.env.ATLAS_RENDER_ALLOWED_ORIGINS;
if (!allowedOrigins) fatal("ATLAS_RENDER_ALLOWED_ORIGINS must be set.");
const port = Number(process.env.PORT ?? 8090);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  fatal("PORT must be a TCP port number.");

const chromium = await loadChromium();
let running;
try {
  running = await startRenderServer({
    host: process.env.ATLAS_HOST ?? "127.0.0.1",
    port,
    token,
    allowedOrigins,
    // Containers give Chromium a small /dev/shm; the browser's own sandbox needs privileges
    // the platform does not grant, so the service relies on per-job contexts, the origin
    // allowlist and request interception (see service.mjs).
    launch: () =>
      chromium.launch({
        headless: true,
        args: [...CHROMIUM_ARGS],
      }),
  });
} catch (error) {
  fatal(`Render service did not start: ${error.message}`);
}
process.stdout.write(
  `${JSON.stringify({ event: "listening", service: "atlas-render", port })}\n`,
);

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void running.close().finally(() => process.exit(0));
  });
