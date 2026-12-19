/**
 * DG-532: the machine's load over the measured part of a timing run only. The production build
 * and the throwaway server start before it, so their own load does not count; what counts is the
 * one-minute load average from the first measurement to the last, sampled every `intervalMs`.
 * With a `limit`, a run whose peak goes over it is `discarded`: its numbers are not a baseline.
 */
import { loadavg } from "node:os";

const round = (n) => Math.round(n * 100) / 100;

/**
 * @param {{ limit?: number | null, intervalMs?: number, read?: () => number,
 *   setTimer?: typeof setInterval, clearTimer?: typeof clearInterval }} [options]
 */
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
    /** Stops sampling (once) and returns the summary; before `start`, `null`. */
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
        discarded: limit !== null && peak > limit,
      };
    },
  };
}
