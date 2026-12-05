// The pack test kit's pack server (docs/organization-pack.md, "The pack test kit", "Pack
// server"): the Vite test server that loads SERVER_MODULES, and running a module of a pack's
// own checks folder with that pack active.
import { spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SERVER_MODULES, loadPack } from "./core.mjs";
import { PackTestKitError, named } from "./errors.mjs";
import { VITE_SURFACES } from "./surfaces/vite.mjs";
import { isolatedViteServer } from "./vite-server.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
// The pack id rule of server/organization-pack.mjs (PACK_ID there, not exported): a lowercase
// letter or digit, then up to 62 letters, digits or "-". Keep the two equal;
// scripts/tests/pack-test-kit-server.test.mjs checks that they agree.
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * A Vite middleware server over the source tree with its own cache, no socket, and only
 * `plugins` (test-kit/vite-server.mjs's isolatedViteServer, which adds no pack plugin itself).
 */
async function viteServer(plugins) {
  const server = await isolatedViteServer({
    root,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true },
    ...(plugins.length ? { plugins } : {}),
  });
  return {
    load: (path) => server.ssrLoadModule(join(root, path)),
    close: () => server.close(),
  };
}

/** A refusal unless `id` is a pack id; a pack the checkout lacks fails when it is loaded. */
function packId(id, what) {
  if (typeof id !== "string" || !PACK_ID.test(id))
    throw new PackTestKitError(`${what}: "${id}" is not a pack id`);
  return id;
}

/**
 * The build's pack plugin for pack `id` (or the pack `env` chooses, or the active pack), loaded
 * now so a pack that does not load fails here, not at the first module.
 */
async function packPlugin({ id, env = process.env } = {}) {
  const pack = await loadPack({ id, env });
  const { atlasPack } = await import("../server/organization-pack-plugin.mjs");
  return atlasPack({ root, env: { ...env, ATLAS_PACK: pack.id } });
}

/**
 * A Vite test server over the source tree: `load(name)` loads a module of SERVER_MODULES; call
 * `close()` when done (for example in `after`). Each server has its own cache and opens no socket.
 *
 * - `testServer()` keeps its 1.0 behaviour for the 1.0 names: no pack plugin. A façade name
 *   (test-kit/surfaces/vite.mjs) loads through a second server with the build's plugin for the
 *   active pack, started at its first load.
 * - `testServer({ id })` installs the build's pack plugin for pack `id`, `testServer({ env })` for
 *   the pack `env` chooses (as `ATLAS_PACK` does); every name loads with that pack. Servers for
 *   different packs coexist in one process.
 */
export async function testServer(options) {
  const { id, env } = options ?? {};
  if (id !== undefined) packId(id, "testServer({ id })");
  if (env !== undefined && (env === null || typeof env !== "object"))
    throw new PackTestKitError("testServer({ env }): env is not an object");
  const withPack = id !== undefined || env !== undefined;
  const server = await viteServer(
    withPack ? [await packPlugin({ id, env })] : [],
  );
  // 1.0 mode: the façades' server, with the active pack, once a façade is loaded.
  let facades = null;
  let closed = false;
  return {
    load(name) {
      const path = named(SERVER_MODULES, "server module", name);
      // After close() a load would start a façade server nobody closes, or use a closed one.
      if (closed)
        throw new PackTestKitError(
          `testServer: load("${name}") after close(); start a new testServer()`,
        );
      if (withPack || !Object.hasOwn(VITE_SURFACES, name))
        return server.load(path);
      facades ??= packPlugin().then((plugin) => viteServer([plugin]));
      return facades.then((facadeServer) => facadeServer.load(path));
    },
    async close() {
      closed = true;
      const started = facades?.catch(() => null);
      facades = null;
      try {
        await server.close();
      } finally {
        await (await started)?.close();
      }
    },
  };
}

/**
 * The absolute path of `file`: a `file:` URL (a string or a URL) or a path; a relative path is
 * resolved against the calling process's working directory (`process.cwd()`), not the checkout.
 */
function localFile(file) {
  if (!(file instanceof URL) && (typeof file !== "string" || !file))
    throw new PackTestKitError("runCheckModule: the file is not a path or URL");
  if (typeof file === "string" && !file.startsWith("file:"))
    return resolve(file);
  try {
    return fileURLToPath(file);
  } catch (error) {
    throw new PackTestKitError(
      `runCheckModule: ${String(file)} is not a local file: URL (${error.message})`,
    );
  }
}

/** The `{ id, signal, timeout }` of runCheckModule, checked. */
function runOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options))
    throw new PackTestKitError("runCheckModule: the options are not an object");
  for (const key of Object.keys(options))
    if (!["id", "signal", "timeout"].includes(key))
      throw new PackTestKitError(`runCheckModule: unknown option "${key}"`);
  const { signal, timeout } = options;
  if (signal !== undefined && !(signal instanceof AbortSignal))
    throw new PackTestKitError(
      "runCheckModule({ signal }): signal is not an AbortSignal",
    );
  if (
    timeout !== undefined &&
    !(Number.isInteger(timeout) && timeout > 0 && timeout <= 2 ** 31 - 1)
  )
    throw new PackTestKitError(
      "runCheckModule({ timeout }): timeout is not a positive whole number of milliseconds",
    );
  return options;
}

/**
 * The environment variable that tells a check's child the process id of the process that started
 * it. The child must not read its parent from `process.ppid` at its own start: a parent that is
 * gone by then has already left the child to another parent (often pid 1), which the guard would
 * then take for its own.
 */
const PARENT_PID = "ATLAS_PACK_KIT_PARENT_PID";

/**
 * Preloaded first in the child: ends it (exit code 1) when the process that started it, named by
 * PARENT_PID, is no longer its parent, so a parent killed without running its exit handlers
 * leaves no check behind. It removes PARENT_PID from the check's environment. The timer is
 * unreferenced, so it never keeps a finished module alive.
 */
const ORPHAN_GUARD = `data:text/javascript,${encodeURIComponent(
  `const parent = Number(process.env.${PARENT_PID}) || process.ppid; delete process.env.${PARENT_PID}; ` +
    "if (process.ppid !== parent) process.exit(1); " +
    "setInterval(() => { if (process.ppid !== parent) process.exit(1); }, 250).unref();",
)}`;

/**
 * The checks' children still running. One `exit` listener of this process, added with the first
 * child, kills them all with SIGKILL at once (an `exit` listener cannot wait for SIGTERM's grace);
 * a child leaves the set when it exits.
 */
const running = new Set();
let exitHook = false;

function killRunning() {
  for (const child of running) child.kill("SIGKILL");
}

/** Tracks `child` until it exits, adding the one exit listener the first time. */
function track(child) {
  if (!exitHook) {
    process.on("exit", killRunning);
    exitHook = true;
  }
  running.add(child);
  const leave = () => running.delete(child);
  child.once("exit", leave);
  child.once("close", leave);
}

/** How long a child has after SIGTERM before it is killed with SIGKILL. */
const KILL_GRACE_MS = 2000;

/**
 * Runs `file`, a module of pack `id`'s own `checks/` folder, in a child process with the kit's
 * loader (scripts/register-css-test-loader.mjs) and pack `id` active (`ATLAS_PACK`), and resolves
 * with its standard output. `file` is a path (a relative one resolves against `process.cwd()`)
 * or a `file:` URL; a file whose real path is outside the real `pack/<id>/checks/` folder (a
 * symbolic link out of it, or a `checks` folder that is itself a link elsewhere) is refused. A
 * module that exits with a failure rejects with its standard error. For core modules Node caches
 * per process, where one process cannot see two packs.
 *
 * The child is ended (SIGTERM, then SIGKILL after KILL_GRACE_MS) when `signal` aborts (the run
 * rejects with `signal.reason`) and when `timeout` milliseconds pass (it rejects naming the
 * timeout); the promise settles only once the child is gone. When this process exits, the child
 * gets SIGKILL at once (one `exit` listener for every running child, so concurrent runs add no
 * listener each); when this process disappears without exiting (SIGKILL), the child's orphan
 * guard (ORPHAN_GUARD) sees its parent gone and the child exits by itself within about 250 ms.
 */
export async function runCheckModule(file, options) {
  const { id, signal, timeout } = runOptions(options);
  packId(id, "runCheckModule({ id })");
  const path = localFile(file);
  const outside = () =>
    new PackTestKitError(
      `runCheckModule: ${path} is not a module of pack/${id}/checks/`,
    );
  const checks = join(root, "pack", id, "checks");
  if (!existsSync(checks) || !existsSync(path)) throw outside();
  // The checks folder itself must be where the checkout keeps it, not a link elsewhere.
  const realRoot = realpathSync(root);
  const realChecks = realpathSync(checks);
  if (realChecks !== join(realRoot, "pack", id, "checks")) throw outside();
  const real = realpathSync(path);
  if (!real.startsWith(realChecks + sep) || !statSync(real).isFile())
    throw outside();
  signal?.throwIfAborted();
  const loader = pathToFileURL(
    join(root, "scripts/register-css-test-loader.mjs"),
  ).href;
  // A module run inside `node --test` would otherwise report to that runner's protocol, not as text.
  const env = {
    ...process.env,
    ATLAS_PACK: id,
    [PARENT_PID]: String(process.pid),
  };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolveRun, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", ORPHAN_GUARD, "--import", loader, real],
      { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    let ended = null;
    let grace = null;
    const end = (reason) => {
      ended ??= reason;
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGTERM");
      grace ??= setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
      grace.unref();
    };
    const onAbort = () => end(signal.reason);
    const timer =
      timeout === undefined
        ? null
        : setTimeout(
            () =>
              end(
                new Error(
                  `runCheckModule: ${relative(realRoot, real)} timed out after ${timeout} ms`,
                ),
              ),
            timeout,
          );
    track(child);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => end(error));
    child.on("close", (code, exitSignal) => {
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      if (ended) return reject(ended);
      if (code === 0) return resolveRun(stdout);
      reject(
        new Error(
          `runCheckModule: ${relative(realRoot, real)} exited with ${exitSignal ?? `code ${code}`}\n${stderr}`,
        ),
      );
    });
  });
}
