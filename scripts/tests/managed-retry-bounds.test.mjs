import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { NAMESPACE_ATTEMPTS } from "../../server/managed/content-services.mjs";
import { REFRESH_RETRY_MS } from "../../server/managed/directory.mjs";
import { EVENT_STREAM_LIMITS } from "../../server/managed/event-stream.mjs";
import {
  FEEDBACK_RETRY,
  nextAttempt,
} from "../../server/managed/feedback-services.mjs";
import {
  FILE_FETCH_LIMITS,
  FILE_IMPORT_JOB_LIMITS,
} from "../../server/managed/file-import-jobs.mjs";
import { PASSKEY_RATE_LIMIT } from "../../server/managed/identity-port/better-auth.mjs";
import { IMAGE_SOURCE_READS } from "../../server/managed/image-asset-services.mjs";
import { IMAGE_FETCH_LIMITS } from "../../server/managed/image-fetch.mjs";
import { INVITEE_EMAIL_WINDOW_MS } from "../../server/managed/invitation-email.mjs";
import { LINK_INFO_LIMITS } from "../../server/managed/link-info.mjs";
import {
  DEFAULT_RATE_LIMIT,
  SLOT_RETRY_SECONDS,
} from "../../server/managed/mcp/rate-limit.mjs";
import {
  POLICY_CHANGE_ATTEMPTS,
  POLICY_LOCK_ATTEMPTS,
} from "../../server/managed/postgres.mjs";
import { PHOTO_RETRY_MS } from "../../server/managed/profile-services.mjs";
import { APPROVE_ATTEMPTS } from "../../server/managed/project-services.mjs";
import { CONVERT_RETRY_AFTER_SECONDS } from "../../server/managed/routes/file-imports.mjs";
import { RETRY_AFTER_SECONDS as STORY_RETRY_AFTER_SECONDS } from "../../server/managed/routes/story-exports.mjs";
import { TABLE_LIVE_LIMITS } from "../../server/managed/table-live.mjs";
import {
  DEFAULT_CONCURRENCY,
  RELAUNCH_DELAYS_MS,
} from "../../services/render/service.mjs";

/**
 * DG-81 step 4: every automatic retry has a fixed bound and every rate limit is a constant.
 * docs/managed-deployment.md ("Retry and rate-limit bounds") states each one; this file
 * checks the constant's value and the documented row together, so neither changes alone.
 */
const text = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

/** Table rows of the bounds section: first cell to second cell. */
async function documentedBounds() {
  const doc = await text("docs/managed-deployment.md");
  const start = doc.indexOf("### Retry and rate-limit bounds (DG-81)");
  assert.ok(start >= 0, "the bounds section exists");
  const end = doc.indexOf("\n### ", start + 1);
  const rows = new Map();
  for (const line of doc.slice(start, end).split("\n")) {
    if (!line.startsWith("| ") || line.startsWith("| -")) continue;
    const [first, second] = line
      .slice(1, -1)
      .split(" | ")
      .map((cell) => cell.trim());
    rows.set(first, second);
  }
  return rows;
}

const RETRIES = [
  [
    "A transaction waiting for the policy row lock",
    "3 attempts, a random pause of up to 50 ms × attempt between them",
    POLICY_LOCK_ATTEMPTS,
    3,
  ],
  [
    "A policy change waiting for the policy queue (DG-582)",
    "10 attempts of at most 500 ms each, a random pause of up to 50 ms × attempt between them",
    POLICY_CHANGE_ATTEMPTS,
    10,
  ],
  [
    "An approval whose flow changed under it (`precondition-failed`, `conflict`)",
    "3 attempts",
    APPROVE_ATTEMPTS,
    3,
  ],
  [
    "A save whose catalog namespace changed between capture and commit",
    "3 attempts",
    NAMESPACE_ATTEMPTS,
    3,
  ],
  [
    "An image check whose source was saved during the check",
    "2 reads, then 409 `conflict`",
    IMAGE_SOURCE_READS,
    2,
  ],
  [
    "Filing a feedback item on GitHub",
    "12 attempts, 1 minute doubling to at most 6 hours apart",
    FEEDBACK_RETRY,
    { firstMs: 60_000, maxMs: 6 * 3_600_000, attempts: 12 },
  ],
  [
    "Refreshing a person's Graph token after a failure Entra did not refuse",
    "one attempt per 30 s",
    REFRESH_RETRY_MS,
    30_000,
  ],
  [
    "Fetching a profile photo after a failure",
    "one attempt per 5 minutes",
    PHOTO_RETRY_MS,
    300_000,
  ],
  [
    "Relaunching the render service's crashed browser",
    "pauses of 0.5, 1, 2, 5, 10 and 30 s, then every 30 s",
    RELAUNCH_DELAYS_MS,
    [500, 1_000, 2_000, 5_000, 10_000, 30_000],
  ],
  [
    "`Retry-After` of a retryable convert failure (file import)",
    "30 s",
    CONVERT_RETRY_AFTER_SECONDS,
    30,
  ],
  [
    "`Retry-After` of a retryable render failure (story export)",
    "5 s",
    STORY_RETRY_AFTER_SECONDS,
    5,
  ],
  [
    "`Retry-After` of an MCP call that waits for a slot",
    "1 s",
    SLOT_RETRY_SECONDS,
    1,
  ],
  [
    "Reconnect delay the event stream tells the browser",
    "3 s",
    EVENT_STREAM_LIMITS.retryMs,
    3_000,
  ],
];

const pick = (object, keys) =>
  Object.fromEntries(keys.map((key) => [key, object[key]]));

const RATE_LIMITS = [
  [
    "MCP, per API key",
    "burst 60, refilled at 120 a minute; 4 calls in flight",
    pick(DEFAULT_RATE_LIMIT, ["capacity", "refillPerMinute", "maxInFlight"]),
    { capacity: 60, refillPerMinute: 120, maxInFlight: 4 },
  ],
  [
    "MCP, per person",
    "burst 120, refilled at 240 a minute; 4 calls in flight",
    pick(DEFAULT_RATE_LIMIT, [
      "personCapacity",
      "personRefillPerMinute",
      "maxInFlightPerPerson",
    ]),
    {
      personCapacity: 120,
      personRefillPerMinute: 240,
      maxInFlightPerPerson: 4,
    },
  ],
  [
    "MCP, per process",
    "32 calls in flight, 4 key checks at a time, 10000 keys tracked",
    pick(DEFAULT_RATE_LIMIT, [
      "maxInFlightTotal",
      "maxAuthenticating",
      "maxKeys",
    ]),
    { maxInFlightTotal: 32, maxAuthenticating: 4, maxKeys: 10_000 },
  ],
  [
    "Passkey sign-in, per client address",
    "3 in 10 s",
    PASSKEY_RATE_LIMIT,
    { window: 10, max: 3 },
  ],
  [
    "Link previews, per person",
    "burst 30, refilled at 30 a minute",
    pick(LINK_INFO_LIMITS, ["rateCapacity", "rateRefillPerMinute"]),
    { rateCapacity: 30, rateRefillPerMinute: 30 },
  ],
  [
    "Image downloads by URL, per person",
    "burst 10, refilled at 10 a minute",
    pick(IMAGE_FETCH_LIMITS, ["rateCapacity", "rateRefillPerMinute"]),
    { rateCapacity: 10, rateRefillPerMinute: 10 },
  ],
  [
    "File downloads for an import, per person",
    "burst 5, refilled at 5 a minute; 2 downloads in flight",
    pick(FILE_FETCH_LIMITS, [
      "rateCapacity",
      "rateRefillPerMinute",
      "maxInFlight",
    ]),
    { rateCapacity: 5, rateRefillPerMinute: 5, maxInFlight: 2 },
  ],
  [
    "File imports running, per person",
    "3",
    FILE_IMPORT_JOB_LIMITS.maxRunning,
    3,
  ],
  [
    "Event streams",
    "8 per person, 500 per process",
    pick(EVENT_STREAM_LIMITS, ["perActor", "perProcess"]),
    { perActor: 8, perProcess: 500 },
  ],
  [
    "Table streams (DG-589, off by default)",
    "8 per person, 500 per process",
    pick(TABLE_LIVE_LIMITS, ["perPerson", "perProcess"]),
    { perPerson: 8, perProcess: 500 },
  ],
  [
    "Invitation emails",
    "one per invited person per 10 minutes",
    INVITEE_EMAIL_WINDOW_MS,
    600_000,
  ],
  [
    "Render jobs, per render service instance",
    "2 at a time, then 429 `busy`",
    DEFAULT_CONCURRENCY,
    2,
  ],
];

test("every retry bound is the documented constant", async () => {
  const rows = await documentedBounds();
  for (const [row, bound, actual, expected] of RETRIES) {
    assert.deepEqual(actual, expected, row);
    assert.equal(rows.get(row), bound, row);
  }
});

test("every rate limit is the documented constant", async () => {
  const rows = await documentedBounds();
  for (const [row, bound, actual, expected] of RATE_LIMITS) {
    assert.deepEqual(actual, expected, row);
    assert.equal(rows.get(row), bound, row);
  }
});

test("the documented tables have no row this file does not check", async () => {
  const rows = await documentedBounds();
  const checked = new Set(
    [...RETRIES, ...RATE_LIMITS]
      .map(([row]) => row)
      .concat([
        "Retry",
        "Rate limit",
        "Conversions, per convert service instance",
      ]),
  );
  assert.deepEqual(
    [...rows.keys()].filter((row) => !checked.has(row)),
    [],
  );
});

test("the convert service's job bound is the documented default and range", async () => {
  const rows = await documentedBounds();
  assert.equal(
    rows.get("Conversions, per convert service instance"),
    "2 at a time by default (`ATLAS_CONVERT_MAX_JOBS`, 1 to 16), then 429 `busy`",
  );
  const source = await text("services/convert/service.py");
  assert.match(
    source,
    /jobs = int\(os\.environ\.get\("ATLAS_CONVERT_MAX_JOBS", "2"\)\)/,
  );
  assert.match(source, /if not 1 <= jobs <= 16/);
});

test("feedback filing stops after its last attempt and never waits past the cap", () => {
  const now = 0;
  const waits = [];
  for (let attempts = 1; ; attempts += 1) {
    const next = nextAttempt(now, attempts);
    if (next === null) break;
    waits.push(next.getTime() - now);
    assert.ok(attempts < 100, "the schedule ends");
  }
  assert.equal(waits.length, FEEDBACK_RETRY.attempts - 1);
  assert.equal(waits[0], 60_000);
  assert.ok(waits.every((wait) => wait <= FEEDBACK_RETRY.maxMs));
  assert.equal(waits.at(-1), FEEDBACK_RETRY.maxMs);
});
