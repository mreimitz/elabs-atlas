/**
 * Waits on a managed server process spawned from server/managed/start.mjs.
 *
 * A cold `node` start that loads the managed modules takes well under a
 * second alone, but several seconds while the whole suite runs its files in
 * parallel, so the bound is generous: 60 seconds. A failure says what
 * happened (no start-up line within the bound, an early exit with its code,
 * or no exit) and ends with what the process printed, so a slow machine and
 * a real start-up failure are told apart in the test output.
 */
export const SPAWN_TIMEOUT_MS = 60000;

function printed(output) {
  const text = String(output() ?? "").trim();
  return text ? ` It printed:\n${text.slice(-2000)}` : " It printed nothing.";
}

/**
 * Whether the child has exited and every stdio stream it was given is
 * closed: then its `close` event has fired. `exit` alone can come before the
 * last stdout chunk was read, so these helpers settle on `close`, after
 * everything the child printed was collected.
 */
function closed(child) {
  return (
    (child.exitCode !== null || child.signalCode !== null) &&
    child.stdio.every((stream) => !stream || stream.closed || stream.destroyed)
  );
}

/**
 * Resolves once `output()` (what the caller collected from the child's
 * stdout) contains `server-started`; rejects when the child closes first
 * (exited, with all its output read) or the bound passes.
 */
export function waitForServerStarted(
  child,
  { output, timeoutMs = SPAWN_TIMEOUT_MS } = {},
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.off("close", onClose);
      settle(value);
    };
    const onData = () => {
      if (String(output()).includes("server-started")) finish(resolve);
    };
    const onClose = (code, signal) => {
      // The caller's own data listener may come after ours: everything is
      // read by now, so look once more before calling it a failure.
      if (String(output()).includes("server-started")) return finish(resolve);
      finish(
        reject,
        new Error(
          `The managed server exited (code ${code}, signal ${signal}) before logging server-started.${printed(output)}`,
        ),
      );
    };
    const timer = setTimeout(
      () =>
        finish(
          reject,
          new Error(
            `The managed server did not log server-started within ${timeoutMs / 1000} s.${printed(output)}`,
          ),
        ),
      timeoutMs,
    );
    child.stdout.on("data", onData);
    child.once("close", onClose);
    if (closed(child)) onClose(child.exitCode, child.signalCode);
    else onData();
  });
}

/**
 * Resolves `[code, signal]` when the child closes: it exited and all of its
 * output was read, so the caller's collected output is complete. After the
 * bound it kills the child and rejects.
 */
export function waitForExit(
  child,
  { output = () => "", timeoutMs = SPAWN_TIMEOUT_MS } = {},
) {
  if (closed(child)) return Promise.resolve([child.exitCode, child.signalCode]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off("close", onClose);
      child.kill("SIGKILL");
      reject(
        new Error(
          `The managed server did not exit within ${timeoutMs / 1000} s.${printed(output)}`,
        ),
      );
    }, timeoutMs);
    const onClose = (code, signal) => {
      clearTimeout(timer);
      resolve([code, signal]);
    };
    child.once("close", onClose);
  });
}
