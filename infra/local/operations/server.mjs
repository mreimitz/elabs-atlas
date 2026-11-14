import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFile, writeFile, rename, access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  openConfiguration,
  problem,
  fields,
  repository,
  token,
  branch,
} from "./config.mjs";
import { checkRelease } from "./github.mjs";
import {
  runningVersion,
  installRelease,
  runCommand,
  verifyApplication,
} from "./update.mjs";
import { recoverInstallation, recoveryPath } from "./recovery.mjs";
import { checkBackupRepository, runGitHubBackup } from "./backup.mjs";

const DAY = 24 * 60 * 60 * 1000;
const routes = new Set([
  "GET /v1/status",
  "PUT /v1/updates",
  "POST /v1/updates/check",
  "POST /v1/updates/install",
  "PUT /v1/backup",
  "POST /v1/backup/check",
  "POST /v1/backup/run",
]);
function authorized(value, secret) {
  const actual = Buffer.from(value ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
async function jsonBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? ""))
    throw problem("json-required", 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw problem("request-too-large", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw problem("invalid-json");
  }
}
function answer(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}
export async function createOperationsService({
  env = process.env,
  deps = {},
  clock = Date.now,
} = {}) {
  if (!/^[A-Za-z0-9_-]{32,}$/.test(env.ATLAS_OPERATIONS_TOKEN ?? ""))
    throw problem("operations-token-invalid", 503);
  const directory = env.ATLAS_OPERATIONS_STATE_DIR;
  if (!directory) throw problem("operations-state-required", 503);
  const config = await openConfiguration({
    directory,
    key: env.ATLAS_OPERATIONS_KEY,
  });
  const statePath = join(directory, "status.json");
  let state = {
    updates: {
      currentVersion: "local",
      availableVersion: null,
      releaseUrl: null,
      checkedAt: null,
      state: "idle",
      stage: null,
      error: null,
    },
    backup: { lastRunAt: null, lastCommit: null, state: "idle", error: null },
  };
  try {
    state = JSON.parse(await readFile(statePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw problem("status-unreadable", 503);
  }
  for (const part of Object.values(state))
    if (["checking", "installing", "running"].includes(part.state)) {
      part.state = "failed";
      part.error = "operation-interrupted";
    }
  try {
    state.updates.currentVersion =
      (await (deps.runningVersion ?? runningVersion)()) ?? "local";
  } catch {
    /* The app can start after this service. */
  }
  let recoveryBlocked = false;
  try {
    const recovered = await recoverInstallation({
      env,
      run: deps.run ?? runCommand,
      verify:
        deps.verify ??
        ((version, commit, attempts) =>
          verifyApplication(version, commit, { attempts })),
    });
    if (recovered)
      Object.assign(state.updates, recovered, {
        stage: null,
        availableVersion: null,
      });
  } catch (error) {
    recoveryBlocked = true;
    state.updates.state = "failed";
    state.updates.stage = "restoring-previous-app";
    state.updates.error = error.code ?? "update-rollback-failed";
  }
  let writeTail = Promise.resolve();
  function persist() {
    const snapshot = JSON.stringify(state);
    const next = writeTail.then(async () => {
      await writeFile(`${statePath}.tmp`, snapshot, { mode: 0o600 });
      await rename(`${statePath}.tmp`, statePath);
    });
    writeTail = next.catch(() => {});
    return next;
  }
  await persist();
  function status() {
    const current = config.get();
    return {
      updates: {
        ...state.updates,
        repository: current.updates.repository,
        tokenConfigured: !!current.updates.token,
        automaticChecks: true,
      },
      backup: {
        ...state.backup,
        repository: current.backup.repository,
        branch: current.backup.branch,
        enabled: current.backup.enabled,
        tokenConfigured: !!current.backup.token,
      },
    };
  }
  let active = null;
  let closed = false;
  async function job(kind, action, input = {}) {
    if (recoveryBlocked) throw problem("update-recovery-required", 409);
    if (active) throw problem("operation-in-progress", 409);
    const current = config.get()[kind];
    const part = state[kind];
    part.state =
      action === "install"
        ? "installing"
        : kind === "backup"
          ? "running"
          : "checking";
    part.error = null;
    if (kind === "updates") part.stage = action;
    const time = new Date(clock()).toISOString();
    if (kind === "updates" && action === "check") part.checkedAt = time;
    if (kind === "backup" && action === "run") part.lastRunAt = time;
    const pending = Promise.resolve().then(async () => {
      try {
        await persist();
        if (kind === "updates") {
          if (action === "check") {
            part.currentVersion =
              (await (deps.runningVersion ?? runningVersion)()) ?? "local";
            Object.assign(
              part,
              await (deps.checkRelease ?? checkRelease)(
                current,
                part.currentVersion,
              ),
            );
          } else {
            const result = await (deps.installRelease ?? installRelease)({
              config: current,
              version: input.version,
              env,
              onStage: async (stage) => {
                part.stage = stage;
                await persist();
              },
            });
            part.currentVersion = result.currentVersion;
            part.availableVersion = null;
          }
          part.stage = null;
        } else if (action === "check")
          await (deps.checkBackupRepository ?? checkBackupRepository)({
            ...current,
            env,
          });
        else {
          const result = await (deps.runGitHubBackup ?? runGitHubBackup)({
            ...current,
            env,
          });
          part.lastCommit = result.lastCommit ?? result.commit;
        }
        part.state = "succeeded";
      } catch (error) {
        part.state = "failed";
        if (error.code === "update-rollback-failed") recoveryBlocked = true;
        if (kind === "updates" && action === "install") {
          try {
            await access(recoveryPath(env));
            recoveryBlocked = true;
          } catch {
            /* No pending replacement. */
          }
        }
        part.error = /^[a-z][a-z0-9-]{0,80}$/.test(error.code ?? "")
          ? error.code
          : "operation-failed";
      } finally {
        await persist().catch(() => {
          part.state = "failed";
          part.error = "status-write-failed";
        });
        active = null;
      }
    });
    active = pending;
    return status();
  }
  async function handler(req, res) {
    try {
      if (!authorized(req.headers.authorization, env.ATLAS_OPERATIONS_TOKEN))
        throw problem("authentication-required", 401);
      const route = `${req.method} ${req.url}`;
      if (!routes.has(route)) throw problem("not-found", 404);
      if (req.method === "GET") return answer(res, 200, status());
      const body = await jsonBody(req);
      const kind = req.url.startsWith("/v1/updates") ? "updates" : "backup";
      if (req.method === "PUT") {
        if (active) throw problem("operation-in-progress", 409);
        if (kind === "updates") {
          fields(body, ["repository", "token"], ["repository"]);
          repository(body.repository);
        } else {
          fields(
            body,
            ["repository", "branch", "token", "enabled"],
            ["repository", "branch", "enabled"],
          );
          repository(body.repository, !body.enabled);
          branch(body.branch);
          if (typeof body.enabled !== "boolean")
            throw problem("invalid-request");
        }
        if ("token" in body) token(body.token);
        const previous = config.get()[kind];
        active = config.update(kind, body).then(async () => {
          if (!recoveryBlocked) {
            state[kind].state = "idle";
            state[kind].error = null;
            if (kind === "updates") state.updates.stage = null;
          }
          if (kind === "updates") {
            state.updates.checkedAt = null;
            state.updates.availableVersion = null;
            state.updates.releaseUrl = null;
          } else if (
            previous.repository !== body.repository ||
            previous.branch !== body.branch
          ) {
            state.backup.lastRunAt = null;
            state.backup.lastCommit = null;
            state.backup.state = "idle";
            state.backup.error = null;
          }
          await persist();
        });
        try {
          await active;
        } finally {
          active = null;
        }
        return answer(res, 200, status());
      }
      const action = req.url.split("/").at(-1);
      fields(
        body,
        action === "install" ? ["version"] : [],
        action === "install" ? ["version"] : [],
      );
      if (
        action === "install" &&
        (typeof body.version !== "string" ||
          body.version !== state.updates.availableVersion)
      )
        throw problem("release-not-checked", 409);
      if (kind === "backup" && !config.get().backup.repository)
        throw problem("backup-not-configured", 409);
      answer(res, 202, await job(kind, action, body));
    } catch (error) {
      const code = /^[a-z][a-z0-9-]{0,80}$/.test(error.code ?? "")
        ? error.code
        : "operation-failed";
      answer(res, error.status ?? 500, { error: code, code });
    }
  }
  async function tick() {
    if (closed || active || recoveryBlocked) return;
    const now = clock();
    if (
      !state.updates.checkedAt ||
      now - Date.parse(state.updates.checkedAt) >= DAY
    ) {
      await job("updates", "check");
      return;
    }
    const latestBackup = new Date(now);
    latestBackup.setUTCHours(2, 0, 0, 0);
    if (latestBackup.getTime() > now)
      latestBackup.setUTCDate(latestBackup.getUTCDate() - 1);
    if (
      config.get().backup.enabled &&
      (!state.backup.lastRunAt ||
        Date.parse(state.backup.lastRunAt) < latestBackup.getTime())
    )
      await job("backup", "run");
  }
  const timer = setInterval(() => {
    void tick().catch(() => {});
  }, 60000);
  timer.unref();
  return {
    handler,
    status,
    tick,
    settled: () => active ?? Promise.resolve(),
    close: async () => {
      closed = true;
      clearInterval(timer);
      await active;
      await writeTail;
    },
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const service = await createOperationsService();
    const server = createServer(service.handler);
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    server.listen(8091, "0.0.0.0");
    for (const signal of ["SIGTERM", "SIGINT"])
      process.on(signal, () => {
        server.close();
        void service.close();
      });
    console.log(JSON.stringify({ event: "local-operations-started" }));
  } catch {
    console.error(JSON.stringify({ event: "local-operations-startup-failed" }));
    process.exitCode = 1;
  }
}
