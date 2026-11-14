import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  lstat,
} from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import { problem } from "./config.mjs";
import { githubJson, newer } from "./github.mjs";
import { recoveryPath, saveRecovery } from "./recovery.mjs";

export async function readReleaseSchema(source) {
  const text = await readFile(
    join(source, "server/managed/schema-version.mjs"),
    "utf8",
  );
  // This import-free contract module contains one literal; do not execute release code.
  const declaration = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .trim();
  const match = /^export const SUPPORTED_SCHEMA_VERSION = ([1-9][0-9]*);$/.exec(
    declaration,
  );
  if (!match || !Number.isSafeInteger(Number(match[1])))
    throw problem("release-schema-invalid", 409);
  return Number(match[1]);
}

const execute = promisify(execFile);
export async function runCommand(command, args, options = {}) {
  try {
    return (
      await execute(command, args, {
        timeout: 45 * 60 * 1000,
        maxBuffer: 8 * 1024 * 1024,
        ...options,
      })
    ).stdout.trim();
  } catch {
    throw problem("update-command-failed", 502);
  }
}
export async function runningVersion(fetcher = fetch) {
  try {
    const response = await fetcher("http://atlas:8080/api/version", {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) throw new Error();
    const body = await response.json();
    if (typeof body.releaseVersion !== "string" && body.releaseVersion !== null)
      throw new Error();
    return body.releaseVersion;
  } catch {
    throw problem("running-version-unavailable", 503);
  }
}
export async function verifyApplication(
  version,
  commit,
  {
    fetcher = fetch,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    attempts = 60,
  } = {},
) {
  for (let i = 0; i < attempts; i++) {
    try {
      const ready = await fetcher("http://atlas:8080/health/ready", {
        signal: AbortSignal.timeout(3000),
        redirect: "error",
      });
      const response = await fetcher("http://atlas:8080/api/version", {
        signal: AbortSignal.timeout(3000),
        redirect: "error",
      });
      const actual = await response.json();
      if (
        ready.ok &&
        response.ok &&
        actual.releaseVersion === version &&
        (!commit || actual.releaseCommit === commit)
      )
        return;
    } catch {
      /* App startup/replacement is asynchronous. */
    }
    await sleep(2000);
  }
  throw problem("updated-app-not-healthy", 502);
}

/** Only administrator-chosen GitHub release code is built; no downloaded Compose file executes. */
export async function installRelease({
  config,
  version,
  env = process.env,
  onStage = async () => {},
  deps = {},
}) {
  const run =
    deps.run ??
    ((command, args, options = {}) =>
      runCommand(command, args, {
        env: {
          ...process.env,
          DOCKER_CONFIG: join(env.ATLAS_OPERATIONS_STATE_DIR, "docker-config"),
        },
        ...options,
      }));
  const fetcher = deps.fetcher ?? fetch;
  const getVersion = deps.runningVersion ?? (() => runningVersion(fetcher));
  const verify =
    deps.verify ?? ((v, c) => verifyApplication(v, c, { fetcher }));
  const project = env.ATLAS_COMPOSE_PROJECT ?? "atlas-local";
  const port = env.ATLAS_LOCAL_PORT ?? "8080";
  if (
    !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project) ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) < 1 ||
    Number(port) > 65535
  )
    throw problem("deployment-config-invalid", 503);
  const current = (await getVersion()) ?? "local";
  if (!newer(version, current)) throw problem("release-not-newer", 409);
  const release = await githubJson(
    `/repos/${config.repository}/releases/tags/${encodeURIComponent(version)}`,
    config.token,
    fetcher,
  );
  if (release.tag_name !== version || release.draft || release.prerelease)
    throw problem("stable-release-invalid", 409);
  const commit = (
    await githubJson(
      `/repos/${config.repository}/commits/${encodeURIComponent(version)}`,
      config.token,
      fetcher,
    )
  ).sha;
  if (!/^[a-f0-9]{40}$/.test(commit ?? ""))
    throw problem("release-commit-invalid", 502);
  const directory = env.ATLAS_OPERATIONS_STATE_DIR;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await mkdir(join(directory, "docker-config"), {
    recursive: true,
    mode: 0o700,
  });
  const work = await mkdtemp(join(directory, "update-"));
  const source = join(work, "source");
  let replaced = false;
  let setupStarted = false;
  let previousImage;
  let previousCommit;
  let previousEnvironment;
  let compose;
  let definition;
  let previousDefinition;
  try {
    await onStage("downloading");
    await mkdir(source);
    await run("git", ["init", source]);
    const gitEnv = {
      PATH: process.env.PATH,
      HOME: work,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: config.token
        ? `Authorization: Basic ${Buffer.from(`x-access-token:${config.token}`).toString("base64")}`
        : "",
    };
    await run(
      "git",
      [
        "-C",
        source,
        "fetch",
        "--depth=1",
        "--no-tags",
        `https://github.com/${config.repository}.git`,
        commit,
      ],
      { env: gitEnv },
    );
    await run("git", ["-C", source, "checkout", "--detach", commit]);
    const resolved = await run("git", ["-C", source, "rev-parse", "HEAD"]);
    if (resolved !== commit) throw problem("release-commit-mismatch", 502);
    // Repository metadata and its credentials never enter the build context.
    await rm(join(source, ".git"), { recursive: true, force: true });
    await (
      deps.verifySource ??
      (async () => {
        for (const path of [
          "Dockerfile",
          "infra/local/Dockerfile",
          "infra/local/start-local.mjs",
          "infra/local/operations-gateway.mjs",
        ]) {
          if (!(await lstat(join(source, path))).isFile())
            throw problem("release-layout-incompatible", 409);
        }
      })
    )();
    const container = await run("docker", [
      "ps",
      "--filter",
      `label=com.docker.compose.project=${project}`,
      "--filter",
      "label=com.docker.compose.service=atlas",
      "--format",
      "{{.ID}}",
    ]);
    if (!/^[a-f0-9]{12,64}$/.test(container))
      throw problem("running-container-unavailable", 503);
    await onStage("checking-schema");
    const currentSchema = await run("docker", [
      "exec",
      container,
      "node",
      "--input-type=module",
      "-e",
      "import { SUPPORTED_SCHEMA_VERSION } from '/app/server/managed/schema-version.mjs'; process.stdout.write(String(SUPPORTED_SCHEMA_VERSION));",
    ]);
    const releaseSchema = await (deps.readReleaseSchema ?? readReleaseSchema)(
      source,
    );
    if (
      !/^[1-9][0-9]*$/.test(currentSchema) ||
      !Number.isSafeInteger(Number(currentSchema))
    )
      throw problem("running-schema-unavailable", 503);
    if (Number(currentSchema) !== releaseSchema)
      throw problem("schema-change-needs-manual-update", 409);
    const label = `${project}-release-${commit.slice(0, 12)}`;
    for (const target of ["runtime", "ops"]) {
      await onStage(`building-${target}`);
      await run("docker", [
        "build",
        "--target",
        target,
        "--tag",
        `${label}-${target}:local`,
        source,
      ]);
    }
    await onStage("building-app");
    await run("docker", [
      "build",
      "--file",
      join(source, "infra/local/Dockerfile"),
      "--build-context",
      `runtime=docker-image://${label}-runtime:local`,
      "--tag",
      `${label}-app:local`,
      source,
    ]);
    const prior = JSON.parse(await run("docker", ["inspect", container]))[0];
    previousImage = prior.Image;
    previousEnvironment = prior.Config?.Env?.length
      ? Object.fromEntries(
          prior.Config.Env.map((value) => {
            const separator = value.indexOf("=");
            return [value.slice(0, separator), value.slice(separator + 1)];
          }),
        )
      : null;
    previousCommit = (prior.Config?.Env ?? [])
      .find((value) => value.startsWith("ATLAS_RELEASE_COMMIT="))
      ?.slice("ATLAS_RELEASE_COMMIT=".length);
    if (!/^sha256:[a-f0-9]{64}$/.test(previousImage))
      throw problem("running-image-invalid", 503);
    await run("docker", ["tag", previousImage, `${project}-previous:local`]);
    // The stopped bootstrap job may predate a successful automatic update.
    // Prefer the last installed definition only when its app image is still running.
    let previousOpsImage = null;
    let installed = null;
    try {
      installed = JSON.parse(
        await readFile(join(directory, "installed-compose.json"), "utf8"),
      );
    } catch (error) {
      if (error.code !== "ENOENT")
        throw problem("previous-setup-unavailable", 503);
    }
    if (installed) {
      const appImage = installed.services?.atlas?.image;
      const opsImage = installed.services?.["db-grants"]?.image;
      const allowedImage = (value) =>
        typeof value === "string" &&
        (/^sha256:[a-f0-9]{64}$/.test(value) ||
          new RegExp(`^${project}-release-[a-f0-9]{12}-(app|ops):local$`).test(
            value,
          ));
      if (!allowedImage(appImage) || !allowedImage(opsImage))
        throw problem("previous-setup-unavailable", 503);
      if (
        (await run("docker", [
          "image",
          "inspect",
          appImage,
          "--format",
          "{{.Id}}",
        ])) === previousImage
      )
        previousOpsImage = await run("docker", [
          "image",
          "inspect",
          opsImage,
          "--format",
          "{{.Id}}",
        ]);
    }
    if (!previousOpsImage) {
      const jobContainer = await run("docker", [
        "ps",
        "--all",
        "--filter",
        `label=com.docker.compose.project=${project}`,
        "--filter",
        "label=com.docker.compose.service=db-grants",
        "--filter",
        "label=com.docker.compose.oneoff=False",
        "--format",
        "{{.ID}}",
      ]);
      if (!/^[a-f0-9]{12,64}$/.test(jobContainer))
        throw problem("previous-setup-unavailable", 503);
      previousOpsImage = JSON.parse(
        await run("docker", ["inspect", jobContainer]),
      )[0]?.Image;
    }
    if (!/^sha256:[a-f0-9]{64}$/.test(previousOpsImage ?? ""))
      throw problem("previous-setup-unavailable", 503);
    await run("docker", [
      "tag",
      previousOpsImage,
      `${project}-previous-ops:local`,
    ]);
    const template = YAML.parse(
      await readFile(deps.template ?? "/app/compose.yaml", "utf8"),
      { merge: true },
    );
    definition = {
      name: project,
      services: {},
      volumes: {},
      networks: { default: { external: true, name: `${project}_default` } },
    };
    for (const name of ["db-roles-init", "migrate", "db-grants", "atlas"]) {
      const service = structuredClone(template.services[name]);
      delete service.build;
      delete service.depends_on;
      service.image = `${label}-${name === "atlas" ? "app" : "ops"}:local`;
      service.pull_policy = "never";
      definition.services[name] = service;
    }
    definition.services.atlas.environment = {
      ...definition.services.atlas.environment,
      ATLAS_LOCAL_ORIGIN: `http://localhost:${port}`,
      ATLAS_RELEASE_VERSION: version,
      ATLAS_RELEASE_COMMIT: commit,
    };
    definition.services.atlas.ports = [`127.0.0.1:${port}:8080`];
    for (const name of ["secrets", "state"])
      definition.volumes[name] = { external: true, name: `${project}_${name}` };
    const file = join(work, "compose.json");
    compose = ["compose", "--project-name", project, "--file", file];
    await writeFile(file, JSON.stringify(definition), { mode: 0o600 });
    previousDefinition = structuredClone(definition);
    for (const name of ["db-roles-init", "migrate", "db-grants"])
      previousDefinition.services[name].image = previousOpsImage;
    previousDefinition.services.atlas.image = previousImage;
    if (previousEnvironment)
      previousDefinition.services.atlas.environment = previousEnvironment;
    previousDefinition.services.atlas.environment.ATLAS_RELEASE_VERSION =
      current ?? "local";
    if (previousCommit)
      previousDefinition.services.atlas.environment.ATLAS_RELEASE_COMMIT =
        previousCommit;
    else
      delete previousDefinition.services.atlas.environment.ATLAS_RELEASE_COMMIT;
    await saveRecovery(env, {
      project,
      version,
      commit,
      previousVersion: current ?? "local",
      previousCommit: previousCommit ?? null,
      previous: previousDefinition,
      candidate: definition,
    });
    setupStarted = true;
    await onStage("setup");
    for (const job of ["db-roles-init", "migrate", "db-grants"])
      await run("docker", [...compose, "run", "--rm", "--no-deps", job]);
    await onStage("restarting");
    replaced = true;
    await run("docker", [
      ...compose,
      "up",
      "--detach",
      "--no-deps",
      "--no-build",
      "atlas",
    ]);
    await onStage("verifying");
    await verify(version, commit);
    // Preserve the exact successful compose definition for operator inspection/restarts.
    await writeFile(
      join(directory, "installed-compose.json"),
      JSON.stringify(definition),
      { mode: 0o600 },
    );
    await rm(recoveryPath(env));
    return { currentVersion: version, commit };
  } catch (error) {
    if (setupStarted && previousImage) {
      await onStage("restoring-previous-app");
      await writeFile(compose[4], JSON.stringify(previousDefinition), {
        mode: 0o600,
      });
      try {
        await run("docker", [
          ...compose,
          "run",
          "--rm",
          "--no-deps",
          "db-grants",
        ]);
        if (replaced)
          await run("docker", [
            ...compose,
            "up",
            "--detach",
            "--no-deps",
            "--no-build",
            "atlas",
          ]);
        await verify(current, previousCommit ?? null);
        await writeFile(
          join(directory, "installed-compose.json"),
          JSON.stringify(previousDefinition),
          { mode: 0o600 },
        );
        await rm(recoveryPath(env));
      } catch {
        throw problem("update-rollback-failed", 502);
      }
    }
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
