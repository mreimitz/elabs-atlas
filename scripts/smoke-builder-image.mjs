#!/usr/bin/env node
/**
 * atlas-builder smoke (`pnpm smoke:builder [tag]`, after `pnpm image:builder`; DG-390,
 * contract A criterion 3). Never pushes or deploys.
 *
 * Builds a throwaway probe image FROM the builder with the acme reference pack
 * (scripts/tests/fixtures/pack-contract-2/acme/) copied to /app/pack/acme/, then runs, each
 * in its own `docker run --rm --network none` container:
 *   atlas pack check --pack acme
 *   atlas build --pack acme --out /out/runtime --ops --ops-out /out/ops (and the outputs exist)
 *   atlas version (JSON; version and commit set when the image carries a real revision label,
 *     the commit equal to it, the runtime base equal to the Dockerfile's)
 *   pnpm --version (the packageManager pin, offline)
 *   atlas dev --pack acme --port 6290 against a throwaway PostgreSQL: a `postgres:16`
 *     container with a unique name, no volume, no network and a random password, and the
 *     builder in its network namespace (`--network container:<db>`, so 127.0.0.1:5432 is
 *     that database); /health/ready and then GET /api/version answer 200 from inside the
 *     dev container, and `docker stop` ends it with exit 0. The password reaches docker
 *     only through its environment (`--env NAME`), never argv or output; both containers
 *     are removed on every path.
 * and checks the image itself: user node, the A4 labels with pack neutral, and contract A3's
 * exclusions (no .git, planning, docs or core tests; only the neutral pack).
 *
 * Exit 0 every step passed, 1 a step failed, 2 NOT RUN (docker or the builder image absent).
 * The probe image and its build context are removed on every path.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BUILDER_PACK,
  checkImageLabels,
  localImageTags,
} from "./image-labels.mjs";
import { runtimeBase } from "./release/version.mjs";

export const ACME_FIXTURE = fileURLToPath(
  new URL("./tests/fixtures/pack-contract-2/acme/", import.meta.url),
);
const STEP_TIMEOUT_MS = 600_000;

/** `docker <args>`; returns `{status, stdout, stderr}` (status 1 when it could not start or timed out). */
export function dockerRunner(args, { inherit = false, env } = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    // `--env NAME` without a value: docker reads NAME from its own environment.
    env: env ? { ...process.env, ...env } : process.env,
    maxBuffer: 64 * 1024 * 1024,
    timeout: STEP_TIMEOUT_MS,
    killSignal: "SIGKILL",
    stdio: inherit ? ["ignore", "inherit", "inherit"] : "pipe",
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? (result.error ? String(result.error.message) : ""),
  };
}

/** The probe image's Dockerfile: the builder with the reference pack added, nothing else. */
export function probeDockerfile(builderTag, pack = "acme") {
  return `FROM ${builderTag}\nCOPY ${pack}/ /app/pack/${pack}/\n`;
}

/** Contract A3 exclusions, checked inside the plain builder (prints offending paths). */
const CONTENTS_CHECK = [
  "set -e",
  'for p in /app/.git /app/planning /app/docs; do if [ -e "$p" ]; then echo "present: $p"; fi; done',
  "find /app -path /app/node_modules -prune -o \\( -name '*.test.*' -o -name '*.spec.*' -o -name tests -o -name __tests__ -o -name '.env*' -o -name '*.pem' -o -name '*.key' \\) -print",
  "ls -A /app/pack | grep -vx neutral | sed 's/^/extra pack: /' || true",
].join("\n");

/**
 * The container runs of the smoke, in order. `check(result)` returns problems (empty: pass).
 * @param {{builderTag: string, probeTag: string, expect: {revision: string|null, runtimeBase: string, pnpm: string}}} input
 */
export function smokeSteps({ builderTag, probeTag, expect }) {
  const run = (tag, ...command) => [
    "run",
    "--rm",
    "--network",
    "none",
    tag,
    ...command,
  ];
  const exitZero = (r) => (r.status === 0 ? [] : [`exit ${r.status}`]);
  return [
    {
      name: "whoami",
      args: run(builderTag, "whoami"),
      check: (r) => [
        ...exitZero(r),
        ...(r.stdout.trim() === "node"
          ? []
          : [`runs as ${JSON.stringify(r.stdout.trim())}, not node`]),
      ],
    },
    {
      name: "contract A3 contents",
      args: run(builderTag, "sh", "-c", CONTENTS_CHECK),
      check: (r) => [
        ...exitZero(r),
        ...r.stdout
          .split("\n")
          .filter(Boolean)
          .map((line) => `unexpected in the image: ${line}`),
      ],
    },
    {
      name: "atlas pack check --pack acme",
      args: run(probeTag, "atlas", "pack", "check", "--pack", "acme"),
      inherit: true,
      check: exitZero,
    },
    {
      name: "atlas build --pack acme --ops",
      args: run(
        probeTag,
        "sh",
        "-c",
        "atlas build --pack acme --out /out/runtime --ops --ops-out /out/ops" +
          " && test -s /out/runtime/dist/.atlas-managed-build.json" +
          " && test -s /out/runtime/server/managed/start.mjs" +
          " && test -s /out/ops/scripts/migrate-managed.mjs",
      ),
      inherit: true,
      check: exitZero,
    },
    {
      name: "atlas version",
      args: run(probeTag, "atlas", "version"),
      check: (r) => [...exitZero(r), ...versionProblems(r.stdout, expect)],
    },
    {
      name: "pnpm --version (offline)",
      args: [
        "run",
        "--rm",
        "--network",
        "none",
        "--workdir",
        "/app",
        builderTag,
        "pnpm",
        "--version",
      ],
      check: (r) => [
        ...exitZero(r),
        ...(r.stdout.trim() === expect.pnpm
          ? []
          : [
              `pnpm ${JSON.stringify(r.stdout.trim())}, expected ${expect.pnpm}`,
            ]),
      ],
    },
  ];
}

export const DEV_SMOKE_PORT = 6290;
const DEV_DATABASE = "atlas_smoke";
const DEV_READY_DEADLINE_MS = 480_000;

/** Runs inside the dev container: waits for /health/ready, then reads /api/version. */
function devProbeScript(port) {
  return [
    `const base = "http://localhost:${port}";`,
    `const deadline = Date.now() + ${DEV_READY_DEADLINE_MS};`,
    "let ready = 0;",
    "while (Date.now() < deadline) {",
    "  try { ready = (await fetch(base + '/health/ready', { signal: AbortSignal.timeout(5000) })).status; } catch {}",
    "  if (ready === 200) break;",
    "  await new Promise((r) => setTimeout(r, 2000));",
    "}",
    "let version = 0;",
    "let body = '';",
    "if (ready === 200) {",
    "  const response = await fetch(base + '/api/version', { signal: AbortSignal.timeout(10000) });",
    "  version = response.status;",
    "  body = (await response.text()).slice(0, 400);",
    "}",
    "console.log(JSON.stringify({ ready, version, body }));",
    "process.exit(ready === 200 && version === 200 ? 0 : 1);",
  ].join("\n");
}

/**
 * The docker argument lists of the `atlas dev` step. Secrets are absent by construction:
 * the database password and the URL are passed as `--env NAME` and set in docker's own
 * environment (devSmokeEnvironment).
 * @param {{probeTag: string, suffix: string, port?: number}} input
 */
export function devSmokePlan({ probeTag, suffix, port = DEV_SMOKE_PORT }) {
  const database = `atlas-builder-smoke-pg-${suffix}`;
  const app = `atlas-builder-smoke-dev-${suffix}`;
  return {
    database,
    app,
    startDatabase: [
      "run",
      "--detach",
      "--name",
      database,
      "--network",
      "none",
      "--env",
      "POSTGRES_PASSWORD",
      "--env",
      `POSTGRES_USER=${DEV_DATABASE}`,
      "--env",
      `POSTGRES_DB=${DEV_DATABASE}`,
      "postgres:16",
    ],
    // The entrypoint's first, initializing server listens on no TCP port; 127.0.0.1
    // answers only once the real one is up.
    databaseReady: [
      "exec",
      database,
      "sh",
      "-c",
      `for i in $(seq 1 90); do pg_isready -q -h 127.0.0.1 -U ${DEV_DATABASE} -d ${DEV_DATABASE} && exit 0; sleep 1; done; exit 1`,
    ],
    startDev: [
      "run",
      "--detach",
      "--name",
      app,
      "--network",
      `container:${database}`,
      "--env",
      "ATLAS_DATABASE_URL",
      probeTag,
      "atlas",
      "dev",
      "--pack",
      "acme",
      "--port",
      String(port),
    ],
    probe: [
      "exec",
      app,
      "node",
      "--input-type=module",
      "-e",
      devProbeScript(port),
    ],
    stop: ["stop", "--time", "30", app],
    exitCode: ["inspect", "--format", "{{.State.ExitCode}}", app],
    logs: ["logs", "--tail", "40", app],
    remove: [
      ["rm", "--force", app],
      ["rm", "--force", database],
    ],
  };
}

/** The environment docker gets for each secret-bearing call of the dev step. */
export function devSmokeEnvironment(password) {
  return {
    database: { POSTGRES_PASSWORD: password },
    dev: {
      ATLAS_DATABASE_URL: `postgresql://${DEV_DATABASE}:${password}@127.0.0.1:5432/${DEV_DATABASE}`,
    },
  };
}

/**
 * The `atlas dev` step; returns its problems (empty: pass). Both containers are removed
 * on every path. Nothing printed here contains the password: docker's stderr of a
 * failed call and the app's own log, which never prints the URL (docs/managed-server.md).
 */
export function runDevSmoke({
  docker,
  probeTag,
  suffix,
  password,
  port = DEV_SMOKE_PORT,
  err = console.error,
}) {
  const plan = devSmokePlan({ probeTag, suffix, port });
  const environment = devSmokeEnvironment(password);
  const scrub = (text) => String(text ?? "").replaceAll(password, "***");
  const problems = [];
  const call = (name, args, options) => {
    const result = docker(args, options);
    if (result.status !== 0) {
      problems.push(`${name}: exit ${result.status}`);
      if (result.stderr) err(scrub(result.stderr).trim());
    }
    return result;
  };
  try {
    if (
      call("start the database", plan.startDatabase, {
        env: environment.database,
      }).status !== 0
    )
      return problems;
    if (call("database ready", plan.databaseReady).status !== 0)
      return problems;
    if (
      call("start atlas dev", plan.startDev, { env: environment.dev })
        .status !== 0
    )
      return problems;
    const probe = call("ready and GET /api/version", plan.probe);
    let facts = null;
    try {
      facts = JSON.parse(probe.stdout.trim().split("\n").at(-1));
    } catch {
      problems.push("the probe printed no JSON");
    }
    if (facts && (facts.ready !== 200 || facts.version !== 200))
      problems.push(
        `/health/ready ${facts.ready}, /api/version ${facts.version}`,
      );
    if (facts?.version === 200)
      err(`atlas dev /api/version: ${scrub(facts.body)}`);
    if (call("docker stop", plan.stop).status === 0) {
      const code = docker(plan.exitCode).stdout.trim();
      if (code !== "0")
        problems.push(`atlas dev exited ${code || "?"} on stop`);
    }
    if (problems.length) {
      const logs = docker(plan.logs);
      err(scrub(`${logs.stdout}${logs.stderr}`).trim());
    }
    return problems;
  } finally {
    for (const args of plan.remove) {
      const removed = docker(args);
      if (removed.status !== 0 && !/no such container/i.test(removed.stderr))
        err(`smoke:builder cleanup: remove container ${args.at(-1)} manually.`);
    }
  }
}

/**
 * Problems with `atlas version` output. With a real revision label (40 hex), version and
 * commit must be set and the commit must equal it.
 */
export function versionProblems(stdout, { revision, runtimeBase: base }) {
  let facts;
  try {
    facts = JSON.parse(stdout);
  } catch {
    return [
      `atlas version printed no JSON: ${JSON.stringify(stdout.slice(0, 200))}`,
    ];
  }
  const problems = [];
  if (/^[0-9a-f]{40}$/.test(revision ?? "")) {
    if (!facts.version)
      problems.push(
        "version is null although the image was built with a revision",
      );
    if (facts.commit !== revision)
      problems.push(
        `commit ${JSON.stringify(facts.commit)} differs from the revision label ${revision}`,
      );
  }
  if (facts.runtimeBase !== base)
    problems.push(
      `runtimeBase ${JSON.stringify(facts.runtimeBase)} differs from the Dockerfile's ${base}`,
    );
  if (!facts.packContract || typeof facts.schema !== "number")
    problems.push("packContract or schema missing");
  return problems;
}

/**
 * Run the smoke. Every dependency is injectable so the exit-code mapping and the cleanup run
 * without docker.
 * @returns {number} 0 pass, 1 a step failed, 2 NOT RUN
 */
export function runSmoke({
  docker = dockerRunner,
  builderTag = localImageTags().builder,
  suffix = `${process.pid}-${randomBytes(4).toString("hex")}`,
  probeTag = `atlas-builder-smoke-${suffix}`,
  password = randomBytes(24).toString("hex"),
  makeContext = (dockerfile) => {
    const dir = mkdtempSync(join(tmpdir(), "atlas-builder-smoke-"));
    writeFileSync(join(dir, "Dockerfile"), dockerfile);
    cpSync(ACME_FIXTURE, join(dir, "acme"), { recursive: true });
    return dir;
  },
  removeContext = (dir) => rmSync(dir, { recursive: true, force: true }),
  expectedRuntimeBase = runtimeBase,
  pnpmVersion = () =>
    JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ).packageManager.split("@")[1],
  out = console.log,
  err = console.error,
} = {}) {
  if (docker(["version", "--format", "{{.Server.Version}}"]).status !== 0) {
    err("smoke:builder NOT RUN: docker is not available.");
    return 2;
  }
  const inspected = docker(["image", "inspect", builderTag]);
  if (inspected.status !== 0) {
    err(
      `smoke:builder NOT RUN: image ${builderTag} is absent (build it with pnpm image:builder).`,
    );
    return 2;
  }
  const failures = [];
  let inspect;
  try {
    inspect = JSON.parse(inspected.stdout);
  } catch {
    err("smoke:builder NOT RUN: docker image inspect gave no JSON.");
    return 2;
  }
  const config = inspect?.[0]?.Config ?? {};
  if (config.User !== "node")
    failures.push(`image user ${JSON.stringify(config.User)}, not node`);
  for (const p of checkImageLabels(inspect, { pack: BUILDER_PACK }))
    failures.push(`label ${p}`);
  if ((config.Labels ?? {})["org.atlas.pack"] !== BUILDER_PACK)
    failures.push(`label org.atlas.pack is not ${BUILDER_PACK}`);
  const revision =
    (config.Labels ?? {})["org.opencontainers.image.revision"] ?? null;
  let context = null;
  let probeBuilt = false;
  try {
    context = makeContext(probeDockerfile(builderTag));
    const build = docker(["build", "--tag", probeTag, context], {
      inherit: true,
    });
    if (build.status !== 0) {
      err(`FAIL probe image build: exit ${build.status}`);
      return 1;
    }
    probeBuilt = true;
    const steps = smokeSteps({
      builderTag,
      probeTag,
      expect: {
        revision,
        runtimeBase: expectedRuntimeBase(),
        pnpm: pnpmVersion(),
      },
    });
    for (const step of steps) {
      const started = Date.now();
      const result = docker(step.args, { inherit: step.inherit });
      const problems = step.check(result);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (problems.length) {
        for (const p of problems) failures.push(`${step.name}: ${p}`);
        if (result.stderr) err(result.stderr.trim());
        err(`FAIL ${step.name} (${seconds} s)`);
      } else {
        out(
          `OK ${step.name} (${seconds} s)${step.name === "atlas version" ? ` ${result.stdout.trim()}` : ""}`,
        );
      }
    }
    const started = Date.now();
    const devProblems = runDevSmoke({
      docker,
      probeTag,
      suffix,
      password,
      err,
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    for (const p of devProblems) failures.push(`atlas dev: ${p}`);
    if (devProblems.length) err(`FAIL atlas dev (${seconds} s)`);
    else
      out(
        `OK atlas dev --pack acme against a throwaway PostgreSQL (${seconds} s)`,
      );
  } finally {
    if (probeBuilt && docker(["image", "rm", "--force", probeTag]).status !== 0)
      err(`smoke:builder cleanup: remove image ${probeTag} manually.`);
    if (context) removeContext(context);
  }
  for (const f of failures) err(`FAIL ${f}`);
  if (failures.length) return 1;
  out(`smoke:builder passed for ${builderTag}.`);
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = runSmoke(
    process.argv[2] ? { builderTag: process.argv[2] } : {},
  );
}
