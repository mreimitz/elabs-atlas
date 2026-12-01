import assert from "node:assert/strict";
import test from "node:test";
import {
  formatPurgeReport,
  parsePurgeArgs,
  PURGE_USAGE,
  runPurgeCli,
} from "../purge-managed.mjs";
import {
  parsePurgePeriod,
  PURGE_OFF_NOTICE,
  PURGE_PERIOD_ENV,
} from "../../server/managed/trash-purge.mjs";

// DG-125: built and switched off (owner decision 2026-12-01). Without a
// retention period the CLI refuses before it opens a database connection.
const actor = "00000000-0000-4000-8000-000000000001";
const digest = `sha256:${"a".repeat(64)}`;
const never = () => assert.fail("no connection without a period");

test("the purge refuses before it connects while no period is set", async () => {
  for (const env of [{}, { [PURGE_PERIOD_ENV]: "" }])
    await assert.rejects(
      runPurgeCli({ argv: ["--actor", actor], env, connect: never }),
      (error) => error.code === "purge-period-unset",
    );
  await assert.rejects(
    runPurgeCli({
      argv: ["--actor", actor, "--apply", "--expect-plan", digest],
      env: {},
      connect: never,
    }),
    (error) => error.code === "purge-period-unset",
  );
});

test("a malformed period refuses before it connects", async () => {
  for (const value of ["0", "-1", "1.5", "30d", "36501", " 30"])
    await assert.rejects(
      runPurgeCli({
        argv: ["--actor", actor],
        env: { [PURGE_PERIOD_ENV]: value },
        connect: never,
      }),
      (error) => error.code === "purge-period-invalid",
      value,
    );
  assert.equal(parsePurgePeriod("30"), 30);
});

test("arguments: preview by default; apply only with a reviewed plan", () => {
  assert.deepEqual(parsePurgeArgs(["--actor", actor]), {
    actorId: actor,
    expectPlan: null,
    apply: false,
    json: false,
    help: false,
  });
  for (const argv of [
    [],
    ["--actor", "nope"],
    ["--actor", actor, "--apply"],
    ["--actor", actor, "--expect-plan", digest],
    ["--actor", actor, "--apply", "--expect-plan", "sha256:x"],
    ["--actor", actor, "--force"],
  ])
    assert.throws(
      () => parsePurgeArgs(argv),
      { code: "usage" },
      argv.join(" "),
    );
});

test("the help states the switched-off contract and the backups", async () => {
  const { help } = await runPurgeCli({
    argv: ["--help"],
    env: {},
    connect: never,
  });
  assert.equal(help, PURGE_USAGE);
  assert.ok(help.includes(PURGE_OFF_NOTICE));
  assert.match(help, /G-RETENTION/);
  assert.match(help, /stays in the backups until backup retention ends/);
});

test("the report prints codes and identifiers only, and the apply line", () => {
  const text = formatPurgeReport({
    purge: "preview",
    runId: "r",
    purgeAfterDays: 30,
    cutoff: "2024-01-01 00:00:00+00",
    planDigest: digest,
    counts: { due: 1, purge: 1, skip: 0 },
    entries: [
      {
        kind: "document",
        id: actor,
        deletedAt: "2023-12-01 00:00:00+00",
        result: "purge",
      },
    ],
  });
  assert.match(text, /Purge preview \(nothing removed\)/);
  assert.ok(text.includes(`--apply --expect-plan ${digest}`));
});
