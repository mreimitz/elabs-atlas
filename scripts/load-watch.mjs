/**
 * The machine's load over the measured part of a timing run: the 1-minute
 * load average when the measured part starts, every `intervalMs` while it
 * runs, and when it ends. A target is judged only when the peak stays at or
 * under `limit`; above it, the run says it was not quiet (DG-601: "a target
 * is judged at load under 3, or the run says it was not").
 */
import { loadavg } from "node:os";

const round = (n) => Math.round(n * 100) / 100;

export function loadWatch({
  limit = null,
  intervalMs = 5000,
  read = () => loadavg()[0],
  setTimer = setInterval,
  clearTimer = clearInterval,
} = {}) {
  const samples = [];
  let timer = null;
  const sample = () => samples.push(round(read()));
  return {
    start() {
      if (timer !== null || samples.length > 0) return;
      sample();
      timer = setTimer(sample, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
        sample();
      }
      return this.summary();
    },
    summary() {
      if (samples.length === 0) return null;
      const peak = Math.max(...samples);
      return {
        limit,
        intervalMs,
        atStart: samples[0],
        atEnd: samples[samples.length - 1],
        peak,
        samples: samples.length,
        quiet: limit === null || peak <= limit,
      };
    },
  };
}

/** One line for a run's log. */
export function loadLine(summary) {
  if (!summary) return "load: not sampled";
  const head = `load (1-minute average over the timed cases): ${summary.atStart} at the start, ${summary.atEnd} at the end, peak ${summary.peak}`;
  if (summary.limit === null) return `${head} (no limit)`;
  return summary.quiet
    ? `${head}: quiet (at or under ${summary.limit}), the targets are judged`
    : `${head}: NOT QUIET (over ${summary.limit}), the targets are not judged by this run`;
}
