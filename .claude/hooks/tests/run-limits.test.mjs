// Tests for the limits on long roadmap runs: agent-call-budget.mjs and the next-wp batch script.
// Run with `pnpm hooks:test`.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  describeBatch,
  openBatch,
  openBatches,
} from "../../skills/next-wp/scripts/batch.mjs";

const HOOK = fileURLToPath(
  new URL("../agent-call-budget.mjs", import.meta.url),
);

describe("agent-call-budget", () => {
  let tmp;
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-call-budget-"));
  });
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const call = (payload) => {
    const res = spawnSync(process.execPath, [HOOK], {
      input: typeof payload === "string" ? payload : JSON.stringify(payload),
      encoding: "utf8",
      env: { ...process.env, TMPDIR: tmp },
    });
    assert.equal(res.status, 0);
    return res.stdout
      ? JSON.parse(res.stdout).hookSpecificOutput.additionalContext
      : "";
  };
  const agent = { session_id: "s", agent_id: "a1" };
  const used = (calls) =>
    fs.writeFileSync(
      path.join(tmp, "atlas-agent-calls", "s-a1"),
      ".".repeat(calls),
    );

  it("stays silent below the budget, for the main session and for bad input", () => {
    assert.equal(call(agent), "");
    assert.equal(call({ session_id: "s" }), "");
    assert.equal(call("not json"), "");
    assert.deepEqual(fs.readdirSync(path.join(tmp, "atlas-agent-calls")), [
      "s-a1",
    ]);
  });

  it("warns at 120, asks for the handover at 150 and again every 25 calls", () => {
    used(119);
    assert.match(call(agent), /120 of 150/);
    assert.equal(call(agent), "");
    used(149);
    assert.match(call(agent), /budget reached: 150/);
    assert.equal(call(agent), "");
    used(174);
    assert.match(call(agent), /budget reached: 175/);
  });

  it("counts each agent on its own", () => {
    used(149);
    assert.equal(call({ session_id: "s", agent_id: "a2" }), "");
  });
});

describe("next-wp batch script", () => {
  let repo;
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const commitIn = (dir, name) => {
    fs.writeFileSync(path.join(dir, name), name);
    execFileSync("git", ["-C", dir, "add", name]);
    execFileSync("git", ["-C", dir, "commit", "-qm", name]);
  };

  before(() => {
    repo = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "atlas-batch-")),
    );
    git("init", "-q", "-b", "main");
    git("config", "user.email", "hook@test.invalid");
    git("config", "user.name", "hook test");
    commitIn(repo, "base.txt");
  });
  after(() => fs.rmSync(repo, { recursive: true, force: true }));

  it("refuses a second batch until the first has landed or was dropped", () => {
    const first = openBatch(repo, "2027-01-02-1");
    assert.deepEqual(openBatches(repo), []);
    commitIn(first, "one.txt");
    assert.equal(openBatches(repo)[0].branch, "wp/batch-2027-01-02-1");
    assert.throws(() => openBatch(repo, "2027-01-02-2"), /has not landed/);
    assert.equal(git("branch", "--list", "wp/batch-2027-01-02-2"), "");

    git("merge", "-q", "--ff-only", "wp/batch-2027-01-02-1");
    const second = openBatch(repo, "2027-01-02-2");
    assert.equal(
      git("-C", second, "rev-parse", "HEAD"),
      git("rev-parse", "main"),
    );

    commitIn(second, "two.txt");
    assert.throws(() => openBatch(repo, "2027-01-02-3"), /has not landed/);
    git("worktree", "remove", second);
    assert.doesNotThrow(() => openBatch(repo, "2027-01-02-3"));
  });

  it("calls a batch late after three hours", () => {
    const batch = { branch: "wp/batch-x", commits: 2 };
    assert.doesNotMatch(describeBatch({ ...batch, hours: 2.9 }), /late/);
    assert.match(describeBatch({ ...batch, hours: 3.1 }), /late/);
  });
});
