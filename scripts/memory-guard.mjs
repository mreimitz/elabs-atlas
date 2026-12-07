// Ends the whole unit suite before it takes the machine down. The owner's Mac was overloaded
// twice on 2026-12-07 while heavy runs were going, and open sessions were lost both times.
import { execFileSync } from "node:child_process";

/** A run is ended when less than this share of memory is free, in percent. */
export const MIN_FREE_PERCENT = 20;

/** Free memory in percent as macOS counts it, or null where it cannot be read. */
export function freeMemoryPercent({
  platform = process.platform,
  exec = execFileSync,
} = {}) {
  if (platform !== "darwin") return null;
  try {
    const level = Number(
      exec("sysctl", ["-n", "kern.memorystatus_level"], { encoding: "utf8" }),
    );
    return Number.isFinite(level) && level > 0 ? level : null;
  } catch {
    return null;
  }
}

/** Every process below `pid`, from `ps` rows of `pid ppid`. */
export function descendants(pid, rows) {
  const found = [];
  const parents = [pid];
  while (parents.length > 0) {
    const parent = parents.pop();
    for (const [child, ppid] of rows)
      if (ppid === parent && !found.includes(child)) {
        found.push(child);
        parents.push(child);
      }
  }
  return found;
}

/** Ends `pid` and every process below it, and nothing else. */
export function killTree(pid) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  for (const target of [pid, ...descendants(pid, rows)])
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // Already gone.
    }
}

/**
 * Calls `onLow(percent)` once, when two readings in a row are under the minimum: one low
 * reading can be a short peak. Returns the function that stops watching.
 */
export function watchMemory(
  onLow,
  { read = freeMemoryPercent, min = MIN_FREE_PERCENT, everyMs = 3000 } = {},
) {
  let low = 0;
  const timer = setInterval(() => {
    const free = read();
    low = free !== null && free < min ? low + 1 : 0;
    if (low < 2) return;
    clearInterval(timer);
    onLow(free);
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
