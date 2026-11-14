// DG-61 — the CI workflow keeps every required gate, a read-only default token, and
// SHA-pinned third-party actions. Parses .github/workflows/ci.yml; nothing is executed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const path = fileURLToPath(
  new URL("../../.github/workflows/ci.yml", import.meta.url),
);
const workflow = parse(await readFile(path, "utf8"));
const jobs = workflow.jobs ?? {};

const runs = (job) =>
  (jobs[job]?.steps ?? []).map((step) => step.run).filter(Boolean);

const verifyGates = [
  "pnpm format:check",
  "pnpm lint:claude",
  "pnpm planning:check",
  "pnpm hooks:test",
  "pnpm check",
];

test("verify job runs every standalone gate", () => {
  assert.ok(jobs.verify, "job verify is missing");
  for (const gate of verifyGates) {
    assert.ok(
      runs("verify").some((run) => run.trim() === gate),
      `verify no longer runs ${gate}`,
    );
  }
});

test("compat corpus job runs", () => {
  assert.ok(
    runs("compat-corpus").some((run) => run.trim() === "pnpm compat:corpus"),
    "compat-corpus no longer runs pnpm compat:corpus",
  );
});

test("a job runs the PostgreSQL integration suites", () => {
  const hit = Object.entries(jobs).filter(([, job]) =>
    (job.steps ?? []).some((step) =>
      /node scripts\/test-managed-db\.mjs(\s|$)/.test(step.run ?? ""),
    ),
  );
  assert.ok(hit.length > 0, "no job runs scripts/test-managed-db.mjs");
  for (const [name, job] of hit) {
    assert.ok(
      !(job.steps ?? []).some((step) => step["continue-on-error"] === true) &&
        job["continue-on-error"] !== true,
      `${name} must not continue on error`,
    );
  }
});

test("managed-e2e job runs the hosted browser proof", () => {
  assert.ok(
    runs("managed-e2e").some((run) =>
      run.includes("scripts/tests/managed-e2e-browser.mjs"),
    ),
    "managed-e2e no longer runs managed-e2e-browser.mjs",
  );
});

test("the workflow token is read-only by default", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" });
});

test("every action is pinned by full commit SHA", async () => {
  const text = await readFile(path, "utf8");
  const uses = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)];
  assert.ok(uses.length > 0, "no uses: lines found");
  for (const [, ref, rest] of uses) {
    if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
    assert.match(
      ref,
      /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/,
      `${ref} is not pinned by a 40-character commit SHA`,
    );
    assert.match(rest, /#\s*v\d+\.\d+\.\d+/, `${ref} lacks a # vX.Y.Z comment`);
  }
});
