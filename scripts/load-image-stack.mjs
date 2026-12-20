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

/** Runs `docker <args>`; resolves to stdout, rejects on a non-zero exit or the time limit. */
function docker(args, { env = process.env, timeoutMs = 120_000, echo } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (echo) process.stderr.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
      if (err.length > 20000) err = err.slice(-20000);
      if (echo) process.stderr.write(chunk);
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(
        new Error(`docker ${args[0]} took more than ${timeoutMs / 1000} s`),
      );
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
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
async function readyAfter(origin, since, limitMs) {
  while (performance.now() - since < limitMs) {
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
 * `stop` is safe to call more than once and also after a failed start; it never throws.
 * The caller calls `stop` in `finally` (and on SIGINT/SIGTERM).
 */
export async function startImageStack({
  log = console.error,
  onStop = () => {},
} = {}) {
  const names = imageRunNames();
  const port = await freeLoopbackPort();
  const env = stackEnv({ ...names, port });
  const compose = ["compose", "-f", "compose.yaml", "-p", names.project];
  const origin = `http://localhost:${port}`;
  const tags = [
    `${names.images}:latest`,
    `${names.images}-runtime:latest`,
    `${names.images}-ops:latest`,
    `${names.images}-secrets:latest`,
  ];
  let stopped = false;
  const stop = async () => {
    if (stopped) return [];
    stopped = true;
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
          await docker([
            "ps",
            "-a",
            "--filter",
            label,
            "--format",
            "{{.ID}} {{.Names}}",
          ]),
        ),
      );
      if (mine.length)
        await docker(["rm", "-f", "-v", ...mine.map((c) => c.id)]);
      removed.push(...mine.map((c) => `container ${c.name}`));
    });
    await attempt("networks", async () => {
      const mine = ownedResources(
        names.project,
        parseListing(
          await docker([
            "network",
            "ls",
            "--filter",
            label,
            "--format",
            "{{.ID}} {{.Name}}",
          ]),
        ),
      );
      if (mine.length)
        await docker(["network", "rm", ...mine.map((n) => n.id)]);
      removed.push(...mine.map((n) => `network ${n.name}`));
    });
    await attempt("volumes", async () => {
      // A volume's id is its name.
      const mine = ownedResources(
        names.project,
        parseListing(
          await docker([
            "volume",
            "ls",
            "--filter",
            label,
            "--format",
            "{{.Name}} {{.Name}}",
          ]),
        ),
      );
      if (mine.length) await docker(["volume", "rm", ...mine.map((v) => v.id)]);
      removed.push(...mine.map((v) => `volume ${v.name}`));
    });
    await attempt("image tags", async () => {
      // Untags this run's names only; layers shared with other images stay.
      for (const tag of tags)
        await docker(["image", "rm", "--no-prune", tag]).then(
          () => removed.push(`image tag ${tag}`),
          () => {},
        );
    });
    return removed;
  };
  // Hands the cleanup out before the first container exists, so an interrupt during the
  // build or the start still removes what this run created.
  onStop(stop);

  try {
    log(
      `Building the release-derived local image as ${names.images} (layer cache allowed)...`,
    );
    const buildStart = performance.now();
    await docker([...compose, "build", ...IMAGE_STACK_BUILDS], {
      env,
      timeoutMs: 45 * 60_000,
      echo: true,
    });
    const buildMs = Math.round(performance.now() - buildStart);
    const image = imageRecord(
      JSON.parse(await docker(["image", "inspect", tags[0]])),
    );
    const runtimeImage = imageRecord(
      JSON.parse(await docker(["image", "inspect", tags[1]])),
    );
    log(`Starting ${names.project} on ${origin} (empty volumes)...`);
    const upStart = performance.now();
    await docker(
      [...compose, "up", "-d", "--no-build", ...IMAGE_STACK_SERVICES],
      {
        env,
        timeoutMs: 10 * 60_000,
      },
    );
    const coldStartMs = await readyAfter(origin, upStart, 10 * 60_000);
    const atlasId = (
      await docker([...compose, "ps", "-q", "atlas"], { env })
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
        await docker(["restart", atlasId], { timeoutMs: 180_000 });
        return readyAfter(origin, started, 5 * 60_000);
      },
      /** The app's log lines since `sinceIso` (the server writes one JSON line per request). */
      async serverLog(sinceIso) {
        const out = await docker(["logs", "--since", sinceIso, atlasId], {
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
