import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/**
 * Runs `pnpm dev:managed --ephemeral --port 0 --json` for browser proofs, the same way
 * scripts/dev-managed-check.mjs runs it: in its own process group, with a throwaway
 * PostgreSQL container on a random loopback port, a temporary state directory and random
 * app and API ports, all removed when it stops. Nothing persistent (`elabs-dev-postgres`,
 * its volume, `~/.elabs-dev/`) is touched, and nothing leaves the machine.
 */

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));

export class HarnessError extends Error {}

/**
 * Starts the harness; its JSON lifecycle lines collect in `harness.events`. With
 * `logFile`, every stdout line (the server's JSON log entries, such as `request-failed`)
 * and every stderr chunk (prefixed `[stderr] `) is also appended there, so a failed run
 * keeps the server's side of it; the file is closed when the harness exits. `env` adds
 * variables for the harness's process only (the walk's loopback GitHub API, DG-308).
 * `command` replaces `pnpm dev:managed …` with another `[file, args]` (the harness's own
 * test runs a stub process tree through it).
 */
export function startDevManagedHarness(
  extraArgs = [],
  {
    logFile,
    env = {},
    command = [
      "pnpm",
      ["dev:managed", "--ephemeral", "--port", "0", "--json", ...extraArgs],
    ],
  } = {},
) {
  const child = spawn(command[0], command[1], {
    cwd: root,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    // The harness sets the development identity flag for its own process only.
    env: { ...process.env, ...env, ATLAS_DEV_IDENTITY: undefined },
  });
  const harness = {
    child,
    events: [],
    errors: [],
    listeners: new Set(),
    exit: null,
  };
  const notify = () => {
    for (const listener of [...harness.listeners]) listener();
  };
  // A log that cannot be written must not fail the run it documents.
  const log = logFile ? createWriteStream(logFile, { flags: "a" }) : null;
  log?.on("error", () => {});
  // "close" (not "exit") fires after stdout and stderr have ended, so every line is in.
  harness.endLog = () => log?.end();
  harness.logClosed = log
    ? new Promise((done) => log.once("close", done))
    : Promise.resolve();
  child.once("close", harness.endLog);
  harness.exited = new Promise((done) => {
    child.once("exit", (code, signal) => done({ code, signal }));
    child.once("error", (error) =>
      done({ code: null, signal: null, error: error.message }),
    );
  }).then((result) => {
    harness.exit = result;
    notify();
    return result;
  });
  child.stderr.on("data", (chunk) => {
    harness.errors.push(String(chunk));
    log?.write(`[stderr] ${chunk}`);
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    log?.write(`${line}\n`);
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof event?.event !== "string") return;
    harness.events.push(event);
    notify();
  });
  return harness;
}

/** The first matching event; fails on a harness failure, an early exit or a timeout. */
export function waitForHarnessEvent(harness, match, what, timeoutMs = 300000) {
  return new Promise((done, fail) => {
    const settle = (callback, value) => {
      clearTimeout(timer);
      harness.listeners.delete(listener);
      callback(value);
    };
    const listener = () => {
      const found = harness.events.find(match);
      if (found) return settle(done, found);
      const failed = harness.events.find(
        (event) => event.event === "dev-managed-failed",
      );
      if (failed)
        return settle(
          fail,
          new HarnessError(`pnpm dev:managed failed: ${failed.message}`),
        );
      if (harness.exit)
        settle(
          fail,
          new HarnessError(
            `pnpm dev:managed exited before ${what} (${JSON.stringify(harness.exit)}): ${harness.errors.join("").slice(0, 500)}`,
          ),
        );
    };
    const timer = setTimeout(
      () =>
        settle(
          fail,
          new HarnessError(
            `${what} did not happen within ${timeoutMs / 1000} s`,
          ),
        ),
      timeoutMs,
    );
    harness.listeners.add(listener);
    listener();
  });
}

/** The harness's own node process (pnpm runs it as a child). */
const harnessPid = (harness) =>
  harness.events.find((event) => event.event === "dev-managed-starting")?.pid;

function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

/**
 * Stops the harness with one SIGINT to `dev-managed` itself (the pid of its
 * `dev-managed-starting` event), waits up to 30 s, then kills the whole process group.
 * Afterwards removes any throwaway container the harness left (label `atlas.dev=ephemeral`,
 * named after its process). Returns the exit result.
 *
 * Not the whole group: pnpm forwards a SIGINT it receives to its child, so a group SIGINT
 * reaches `dev-managed` twice, and under load the forwarded one can come more than a second
 * after the first, so `dev-managed` no longer counts it as the same key press. It then skips
 * its cleanup and exits 130, failing the walk's teardown check. Before `dev-managed` has said
 * its pid, the group gets the SIGINT.
 */
export async function stopDevManagedHarness(harness) {
  const pid = harnessPid(harness);
  try {
    if (Number.isSafeInteger(pid) && pid > 0) process.kill(pid, "SIGINT");
    else process.kill(-harness.child.pid, "SIGINT");
  } catch {
    // Already gone.
  }
  let result = await Promise.race([
    harness.exited,
    new Promise((done) => setTimeout(() => done(null), 30000).unref()),
  ]);
  if (result === null) {
    try {
      process.kill(-harness.child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
    result = { code: null, signal: "SIGKILL after 30 s" };
  } else if (groupAlive(harness.child.pid)) {
    try {
      process.kill(-harness.child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  if (Number.isSafeInteger(pid))
    try {
      const { stdout } = await exec(
        "docker",
        [
          "ps",
          "--all",
          "--quiet",
          "--filter",
          "label=atlas.dev=ephemeral",
          "--filter",
          `name=atlas-dev-check-${pid}-`,
        ],
        { timeout: 60000 },
      );
      for (const id of stdout.split("\n").filter(Boolean))
        await exec("docker", ["rm", "--force", "--volumes", id], {
          timeout: 60000,
        });
    } catch {
      // Reported by the caller's container check where it matters.
    }
  // The log closes once the child's output has ended; a stray holder of its pipes
  // gets 5 s, then the log is closed with what it has.
  await Promise.race([
    harness.logClosed,
    new Promise((done) => setTimeout(done, 5000).unref()),
  ]);
  harness.endLog?.();
  return result;
}

/** True when the named container no longer exists. */
export async function containerGone(name) {
  try {
    await exec("docker", ["container", "inspect", name], { timeout: 60000 });
    return false;
  } catch {
    return true;
  }
}
