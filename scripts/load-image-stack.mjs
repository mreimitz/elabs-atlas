/**
 * DG-62: a throwaway Atlas on the release-derived local image, for the measurements that must
 * run on an image rather than a source checkout (`load-managed.mjs --image`,
 * `browser-timing.mjs --image`).
 *
 * The local image (infra/local/Dockerfile) is built FROM the release web image (the `runtime`
 * target of the main Dockerfile) and adds only the local sign-in layer: one person, the local
 * owner, signed in automatically. The release image itself stages no development sign-in and
 * signs in only through a real OIDC or SAML provider, so it cannot be driven from this machine;
 * the full three-person run on the release image is a pilot step (DG-456). The local image runs
 * with NODE_ENV=development (its sign-in layer refuses production), which the summary records.
 *
 * The stack is compose.yaml's own (secrets, PostgreSQL over TLS, the role, migration and grant
 * jobs, the app), started without the operations service (the app does not need it to serve,
 * and it would mount the Docker socket). Everything it creates is its own:
 * - a unique project and image prefix per run (`atlasload-<8 hex>`), so no name is shared with
 *   `pnpm local`, the dev database containers or another run;
 * - a random free loopback port for the app (never the owner's dev port);
 * - in `stop`, only the containers, networks and volumes labelled with this run's project whose
 *   names carry its prefix are removed, by id, and the image tags it built are untagged. Nothing
 *   else is listed, stopped or removed.
 *
 * Timings (all wall time on this machine, Docker Desktop):
 * - `buildMs`: building the four images (layer cache allowed: a warm build is the common case);
 * - `coldStartMs`: from `up` on empty volumes (secrets, database initialization, roles,
 *   migrations, grants, app start) to the first 200 from `/health/ready`;
 * - `restart()`: from `docker restart` of the app container to `/health/ready` answering 200
 *   again, the database kept.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** The services `up` starts: compose.yaml without `operations` (and its image). */
export const IMAGE_STACK_SERVICES = Object.freeze(["atlas"]);
/** The images built, in the order compose.yaml's header gives for a one-at-a-time build. */
export const IMAGE_STACK_BUILDS = Object.freeze([
  "runtime-image",
  "ops-image",
  "secrets",
  "atlas",
]);

/** Proposed budgets for the start timings (DG-62; proposals until the owner names them). */
export const START_BUDGETS = Object.freeze({
  coldStartMs: 180_000,
  restartMs: 30_000,
  status:
    "proposed (DG-62): cold start of an empty installation within 3 minutes, a restart with its database kept within 30 seconds, on this machine",
});

/**
 * The start timings as the summary records them, with the median restart, and the failures
 * against `budgets`: a cold start or any restart over its budget, or no restart timed when some
 * were asked for (`restartsAsked`).
 */
export function startReport(
  { buildMs, coldStartMs, restartsMs = [], restartError = null },
  restartsAsked,
  budgets = START_BUDGETS,
) {
  const sorted = [...restartsMs].sort((a, b) => a - b);
  const median = sorted.length
    ? sorted[Math.floor((sorted.length - 1) / 2)]
    : null;
  const failures = [];
  if (coldStartMs > budgets.coldStartMs)
    failures.push(
      `cold start took ${coldStartMs} ms, over ${budgets.coldStartMs} ms`,
    );
  const slowest = sorted.at(-1);
  if (slowest > budgets.restartMs)
    failures.push(
      `the slowest restart took ${slowest} ms, over ${budgets.restartMs} ms`,
    );
  if (restartError) failures.push(`a restart failed: ${restartError}`);
  else if (restartsAsked > 0 && restartsMs.length < restartsAsked)
    failures.push(
      `${restartsMs.length} of ${restartsAsked} restarts were timed`,
    );
  return {
    record: {
      buildMs,
      coldStartMs,
      restartsMs,
      restartMedianMs: median,
      budgets: {
        coldStartMs: budgets.coldStartMs,
        restartMs: budgets.restartMs,
        status: budgets.status,
      },
    },
    failures,
  };
}

/** The run's project and image prefix: lowercase, unique, never a name another stack uses. */
export function imageRunNames(suffix = randomBytes(4).toString("hex")) {
  if (!/^[0-9a-f]{8}$/.test(suffix))
    throw new Error("the run suffix is 8 lowercase hex digits");
  const project = `atlasload-${suffix}`;
  return { project, images: project };
}

/** The image tags a run builds: exactly these four, all under the run's own prefix. */
export function runTags({ images }) {
  if (!/^atlasload-[0-9a-f]{8}$/.test(images))
    throw new Error(`not a load-run image prefix: ${images}`);
  return [
    `${images}:latest`,
    `${images}-runtime:latest`,
    `${images}-ops:latest`,
    `${images}-secrets:latest`,
  ];
}

/** The highest 1-minute load average a measurement starts at: above it, the timings mean little. */
export const MAX_START_LOAD = 12;

/**
 * Why a measurement does not start at this load (`os.loadavg()[0]`), or null when it may:
 * up to and including `max` it starts, above it it refuses.
 */
export function loadRefusal(load, max = MAX_START_LOAD) {
  if (!Number.isFinite(load)) return null;
  if (load <= max) return null;
  return `Not started: the 1-minute load average is ${load.toFixed(1)}, above ${max}. Run it on a quiet machine.`;
}

/** The environment compose.yaml reads, for this run only. */
export function stackEnv({ project, images, port }, base = process.env) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("the app port is a number from 1024 to 65535");
  // The owner's own server listens on the dev port; a load run never binds it.
  if (port === 6181) throw new Error("port 6181 belongs to the owner's server");
  return {
    ...base,
    ATLAS_LOCAL_PROJECT: project,
    ATLAS_LOCAL_IMAGES: images,
    ATLAS_LOCAL_PORT: String(port),
  };
}

/**
 * Of listed Docker objects (`{ id, name }`), the ones this run created: the name starts with the
 * project followed by `-` (containers) or `_` (networks, volumes), as compose names them. The
 * label filter of the listing already narrows to the project; this keeps a stray label from ever
 * selecting anything else.
 */
export function ownedResources(project, items) {
  if (!/^atlasload-[0-9a-f]{8}$/.test(project))
    throw new Error(`not a load-run project: ${project}`);
  return items.filter(
    (item) =>
      typeof item?.id === "string" &&
      item.id.length > 0 &&
      typeof item.name === "string" &&
      (item.name.startsWith(`${project}-`) ||
        item.name.startsWith(`${project}_`)),
  );
}

/** Parses `docker ... --format '{{.ID}} {{.Name}}'` lines into `{ id, name }`. */
export function parseListing(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [id, name = ""] = line.split(/\s+/);
      return { id, name: name.replace(/^\//, "") };
    });
}

/** The image facts the summary records (`docker image inspect` output, one image). */
export function imageRecord(inspected) {
  const one = Array.isArray(inspected) ? inspected[0] : inspected;
  if (!one?.Id) return null;
  return {
    id: one.Id,
    created: one.Created ?? null,
    labels: one.Config?.Labels ?? {},
    nodeEnv:
      (one.Config?.Env ?? [])
        .find((e) => e.startsWith("NODE_ENV="))
        ?.slice("NODE_ENV=".length) ?? null,
  };
}

/** A loopback port nobody listens on right now (asked of the system, then released). */
export function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** How long a stopped child gets to exit after SIGTERM before it is killed. */
export const CHILD_GRACE_MS = 30_000;

/**
 * Runs `docker <args>`; resolves to stdout, rejects on a non-zero exit, the time limit or an
 * aborted `signal`. On the time limit or the abort the child gets SIGTERM, then SIGKILL after
 * 30 s, and the promise settles only after the child's exit: a build or `up` that is told to
 * stop has stopped (it creates nothing more) by the time the caller lists what to remove.
 * `spawn` and `graceMs` are for the unit tests (a stand-in child, a short grace).
 */
export function docker(
  args,
  {
    env = process.env,
    timeoutMs = 120_000,
    echo,
    signal,
    spawn: start = spawn,
    graceMs = CHILD_GRACE_MS,
  } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`docker ${args[0]} not started: the run is stopping`));
      return;
    }
    const child = start("docker", args, {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let ended = null;
    let killTimer = null;
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (echo) process.stderr.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
      if (err.length > 20000) err = err.slice(-20000);
      if (echo) process.stderr.write(chunk);
    });
    const end = (why) => {
      if (ended) return;
      ended = why;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), graceMs);
    };
    const timer = setTimeout(
      () => end(`docker ${args[0]} took more than ${timeoutMs / 1000} s`),
      timeoutMs,
    );
    const onAbort = () => end(`docker ${args[0]} stopped: the run is stopping`);
    signal?.addEventListener("abort", onAbort, { once: true });
    const settle = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", onAbort);
    };
    child.once("error", (error) => {
      settle();
      reject(error);
    });
    child.once("exit", (code) => {
      settle();
      if (ended) reject(new Error(ended));
      else if (code === 0) resolve(out);
      else
        reject(
          new Error(
            `docker ${args.slice(0, 4).join(" ")} exited ${code}: ${err.trim().slice(-1500)}`,
          ),
        );
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `/health/ready` until 200; resolves to the time it took from `since`. */
async function readyAfter(origin, since, limitMs, stopping = () => false) {
  while (performance.now() - since < limitMs) {
    if (stopping()) throw new Error("the run is stopping");
    try {
      const response = await fetch(`${origin}/health/ready`, {
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      if (response.status === 200) return Math.round(performance.now() - since);
    } catch {
      // Not listening yet.
    }
    await sleep(250);
  }
  throw new Error(
    `/health/ready did not answer 200 within ${limitMs / 1000} s`,
  );
}

/**
 * Builds the images, starts the stack and waits until it is ready. Returns
 * `{ origin, names, port, timings, image, runtimeImage, restart, serverLog, stop }`.
 *
 * `stop` is handed to `onStop` before the first Docker command, so an interrupt during the
 * build or the start still cleans up. It is safe to call more than once (every call answers
 * the same list of what was removed) and also after a failed start; it never throws. In order:
 * it marks the run as stopping (no further build, inspect or `up` starts), stops the Docker
 * command in flight and waits for it to exit (SIGTERM, SIGKILL after 30 s), and only then lists
 * and removes what this run created. A build or `up` that kept running after the listing could
 * otherwise tag images and create containers (with `restart: unless-stopped`) that nobody
 * removes.
 *
 * `docker` (a runner with `docker`'s signature), `names` and `freePort` are for the unit tests.
 */
export async function startImageStack({
  log = console.error,
  onStop = () => {},
  docker: run = docker,
  names = imageRunNames(),
  freePort = freeLoopbackPort,
} = {}) {
  const compose = ["compose", "-f", "compose.yaml", "-p", names.project];
  const tags = runTags(names);
  const halt = new AbortController();
  let inFlight = null;
  /** Starts one startup command, unless the run is stopping; `stop` waits for it. */
  const step = (args, options = {}) => {
    if (halt.signal.aborted)
      return Promise.reject(new Error("stopped before the stack started"));
    const running = run(args, { ...options, signal: halt.signal });
    inFlight = running;
    return running;
  };
  const removal = async () => {
    halt.abort();
    // The command in flight (a build or an `up`) has exited before anything is listed.
    await Promise.resolve(inFlight).catch(() => {});
    const removed = [];
    const label = `label=com.docker.compose.project=${names.project}`;
    const attempt = async (what, fn) => {
      try {
        await fn();
      } catch (error) {
        log(`Cleanup of ${what} failed: ${error.message}`);
      }
    };
    await attempt("containers", async () => {
      const mine = ownedResources(
        names.project,
        parseListing(
          await run([
            "ps",
            "-a",
            "--filter",
            label,
            "--format",
            "{{.ID}} {{.Names}}",
          ]),
        ),
      );
      if (mine.length) await run(["rm", "-f", "-v", ...mine.map((c) => c.id)]);
      removed.push(...mine.map((c) => `container ${c.name}`));
    });
    await attempt("networks", async () => {
      const mine = ownedResources(
        names.project,
        parseListing(
          await run([
            "network",
            "ls",
            "--filter",
            label,
            "--format",
            "{{.ID}} {{.Name}}",
          ]),
        ),
      );
      if (mine.length) await run(["network", "rm", ...mine.map((n) => n.id)]);
      removed.push(...mine.map((n) => `network ${n.name}`));
    });
    await attempt("volumes", async () => {
      // A volume's id is its name.
      const mine = ownedResources(
        names.project,
        parseListing(
          await run([
            "volume",
            "ls",
            "--filter",
            label,
            "--format",
            "{{.Name}} {{.Name}}",
          ]),
        ),
      );
      if (mine.length) await run(["volume", "rm", ...mine.map((v) => v.id)]);
      removed.push(...mine.map((v) => `volume ${v.name}`));
    });
    await attempt("image tags", async () => {
      // Untags this run's names only; layers shared with other images stay.
      for (const tag of tags)
        await run(["image", "rm", "--no-prune", tag]).then(
          () => removed.push(`image tag ${tag}`),
          () => {},
        );
    });
    return removed;
  };
  let removing = null;
  // One removal per run: a second call (the caller's `finally` after a failed start, or an
  // interrupt) answers the first call's list instead of "nothing".
  const stop = () => (removing ??= removal());
  // Handed out before the first Docker command, so an interrupt during the build or the start
  // still removes what this run created.
  onStop(stop);

  try {
    const port = await freePort();
    const env = stackEnv({ ...names, port });
    const origin = `http://localhost:${port}`;
    log(
      `Building the release-derived local image as ${names.images} (layer cache allowed)...`,
    );
    const buildStart = performance.now();
    await step([...compose, "build", ...IMAGE_STACK_BUILDS], {
      env,
      timeoutMs: 45 * 60_000,
      echo: true,
    });
    const buildMs = Math.round(performance.now() - buildStart);
    const image = imageRecord(
      JSON.parse(await step(["image", "inspect", tags[0]])),
    );
    const runtimeImage = imageRecord(
      JSON.parse(await step(["image", "inspect", tags[1]])),
    );
    log(`Starting ${names.project} on ${origin} (empty volumes)...`);
    const upStart = performance.now();
    await step(
      [...compose, "up", "-d", "--no-build", ...IMAGE_STACK_SERVICES],
      {
        env,
        timeoutMs: 10 * 60_000,
      },
    );
    const coldStartMs = await readyAfter(
      origin,
      upStart,
      10 * 60_000,
      () => halt.signal.aborted,
    );
    const atlasId = (
      await step([...compose, "ps", "-q", "atlas"], { env })
    ).trim();
    if (!/^[0-9a-f]{12,64}$/.test(atlasId))
      throw new Error("could not find the app container's id");
    log(`Ready after ${coldStartMs} ms (build ${buildMs} ms).`);
    return {
      origin,
      names,
      port,
      timings: { buildMs, coldStartMs },
      image,
      runtimeImage,
      /** Restarts the app container (this run's, by id); resolves to ms until ready again. */
      async restart() {
        const started = performance.now();
        await step(["restart", atlasId], { timeoutMs: 180_000 });
        return readyAfter(
          origin,
          started,
          5 * 60_000,
          () => halt.signal.aborted,
        );
      },
      /** The app's log lines since `sinceIso` (the server writes one JSON line per request). */
      async serverLog(sinceIso) {
        const out = await run(["logs", "--since", sinceIso, atlasId], {
          timeoutMs: 120_000,
        });
        return out.split("\n");
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
