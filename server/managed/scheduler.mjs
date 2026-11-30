import { createHash, timingSafeEqual } from "node:crypto";
import { logSafely } from "./http.mjs";
import { SCHEDULER_ADAPTERS, createDailyJobs } from "./daily-jobs.mjs";

/**
 * DG-403 (contract E2): the scheduler port. One factory, `createScheduler`,
 * picks the adapter from `config.services.scheduler` (config.mjs) and wraps
 * the daily-job core (daily-jobs.mjs):
 *
 * - no setting, or `ATLAS_SCHEDULER=in-process`: today's in-process timer;
 * - `ATLAS_SCHEDULER=external` with `ATLAS_SCHEDULER_TOKEN`: no timer; the
 *   platform calls `POST /internal/jobs/run-due` with that bearer token
 *   (scheduler-trigger.mjs), which runs `runDue`. The server mounts that
 *   route (owner decision 2026-11-30; composition.mjs passes
 *   `triggerMounted: true`). A caller that builds the port without the
 *   route leaves the default `false`, and `start()` then logs
 *   `scheduler-trigger-not-mounted`, because no daily job will run.
 *
 * A setting that is not usable never stops the server: the scheduler is
 * inert (no timer, no trigger accepted), `status` says why, and one log
 * entry `scheduler-unavailable` names the reason, never a value.
 */
export const SCHEDULER_TOKEN = /^[\x21-\x7e]{32,512}$/;

/**
 * The validated scheduler settings as `{ status, adapter, reason? }`:
 * `status` is `default` (nothing set), `configured` or `invalid` (with a
 * `reason`). The token is non-enumerable, so it never reaches a log or a
 * serialized status.
 */
export function schedulerConfigFrom(input) {
  if (input === null || input === undefined)
    return Object.freeze({ status: "default", adapter: "in-process" });
  const adapter =
    typeof input.adapter === "string" && input.adapter !== ""
      ? input.adapter
      : "in-process";
  if (!SCHEDULER_ADAPTERS.includes(adapter))
    return Object.freeze({
      status: "invalid",
      adapter: null,
      reason: "unknown-adapter",
    });
  if (adapter === "in-process")
    return Object.freeze({ status: "configured", adapter });
  if (typeof input.token !== "string" || input.token === "")
    return Object.freeze({ status: "invalid", adapter, reason: "no-token" });
  if (!SCHEDULER_TOKEN.test(input.token))
    return Object.freeze({
      status: "invalid",
      adapter,
      reason: "invalid-token",
    });
  const config = { status: "configured", adapter };
  Object.defineProperty(config, "tokenDigest", {
    value: createHash("sha256").update(input.token).digest(),
  });
  return Object.freeze(config);
}

/**
 * The scheduler port: `register`, `start`, `stop`, `runDue`, `names` (as
 * daily-jobs.mjs), plus `adapter`, `status` and `acceptsToken(presented)`
 * for the external trigger (constant time; false unless the adapter is a
 * configured `external`). `ledger` defaults to one in this process.
 * `triggerMounted`: true when the server mounts the run-due route.
 */
export function createScheduler({
  config,
  logger,
  triggerMounted = false,
  ...core
} = {}) {
  const settings = schedulerConfigFrom(config);
  const usable = settings.status !== "invalid";
  if (!usable)
    logSafely(logger ?? (() => {}), {
      event: "scheduler-unavailable",
      reason: settings.reason,
    });
  // An unusable setting leaves an inert scheduler: registration works (so
  // composition is unchanged), `start` arms no timer and no token matches.
  const jobs = createDailyJobs({
    ...core,
    logger,
    adapter: usable ? settings.adapter : "external",
  });
  const digest = settings.tokenDigest;
  // Without the run-due route (the server mounts it since owner decision
  // 2026-11-30), a usable `external` setting runs no job at all (no timer,
  // no reachable trigger), so its start says so.
  const unreachable =
    usable && settings.adapter === "external" && triggerMounted !== true;
  return Object.freeze({
    ...jobs,
    start() {
      if (unreachable)
        logSafely(logger ?? (() => {}), {
          event: "scheduler-trigger-not-mounted",
        });
      return jobs.start();
    },
    adapter: settings.adapter,
    status: settings.status,
    ...(settings.reason ? { reason: settings.reason } : {}),
    acceptsToken(presented) {
      if (!digest || typeof presented !== "string") return false;
      const candidate = createHash("sha256").update(presented).digest();
      return timingSafeEqual(candidate, digest);
    },
  });
}
