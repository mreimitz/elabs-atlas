// Tests for warn-test-weakening.mjs and lib/test-weakening.mjs.
// Tooling test, NOT part of `pnpm check`. Run with `pnpm hooks:test`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  countAssertions,
  isTestFile,
  weakenings,
} from "../lib/test-weakening.mjs";

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = path.join(HOOKS, "warn-test-weakening.mjs");

function run(payload, projectDir) {
  const res = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return {
    code: res.status ?? -1,
    out: res.stdout ? JSON.parse(res.stdout) : null,
  };
}

describe("test-weakening detector", () => {
  it("knows test, walk and fixture paths", () => {
    for (const file of [
      "tests/acts.mjs",
      "scripts/tests/tree-layout.test.mjs",
      "scripts/tests/managed-e2e-browser.mjs",
      "scripts/integration/hosted.mjs",
      "src/spec/parse.test.ts",
      ".claude/hooks/tests/guards.test.mjs",
    ])
      assert.ok(isTestFile(file), file);
    for (const file of [
      "src/spec/parse.ts",
      "scripts/gate.mjs",
      "scripts/tests/fixtures/tree-scenes.mjs",
    ])
      assert.ok(!isTestFile(file), file);
  });

  it("counts node:assert, expect and the walk's check/verify, not comments", () => {
    const text = [
      "assert.equal(a, 1);",
      "assert.deepStrictEqual(b, []);",
      "assert(ok);",
      "await expect(page).toBeVisible();",
      "await check(page, 'step');",
      "verify(result);",
      "// assert.equal(commented, 1);",
      "page.check(selector);",
    ].join("\n");
    assert.equal(countAssertions(text), 6);
  });

  it("flags removed assertions, new skips and wider timeouts or tolerances", () => {
    assert.match(
      weakenings(
        "assert.equal(a, 1);\nassert.ok(b);",
        "assert.equal(a, 1);",
      )[0],
      /assertions drop from 2 to 1/,
    );
    assert.match(
      weakenings("it('x', () => {})", "it.skip('x', () => {})")[0],
      /skip\/only\/todo/,
    );
    assert.match(
      weakenings(
        "test('x', { only: false }, f)",
        "test('x', { only: true }, f)",
      )[0],
      /skip\/only\/todo/,
    );
    assert.match(
      weakenings("{ timeout: 30000 }", "{ timeout: 90000 }")[0],
      /timeouts widen \(30000 -> 90000\)/,
    );
    assert.match(
      weakenings(
        "await page.waitForTimeout(400);",
        "await page.waitForTimeout(4000);",
      )[0],
      /timeouts widen/,
    );
    assert.match(
      weakenings("const tolerance = 2;", "const tolerance = 8;")[0],
      /tolerances or retries widen/,
    );
  });

  it("accepts strengthening, renames and brand-new timeouts", () => {
    assert.deepEqual(
      weakenings("assert.ok(a);", "assert.ok(a);\nassert.ok(b);"),
      [],
    );
    assert.deepEqual(weakenings("assert.ok(a);", "assert.ok(renamed);"), []);
    assert.deepEqual(weakenings("{ timeout: 9000 }", "{ timeout: 3000 }"), []);
    assert.deepEqual(weakenings("", "it('new', { timeout: 5000 }, f)"), []);
    assert.deepEqual(weakenings("it.skip('x', f)", "it('x', f)"), []);
  });
});

describe("warn-test-weakening hook", () => {
  let project;
  before(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "weakening-"));
    fs.mkdirSync(path.join(project, "scripts/tests"), { recursive: true });
    fs.writeFileSync(
      path.join(project, "scripts/tests/a.test.mjs"),
      "assert.equal(a, 1);\nassert.ok(b);\n",
    );
  });
  after(() => fs.rmSync(project, { recursive: true, force: true }));

  const weaken = {
    tool_name: "Edit",
    tool_input: {
      file_path: "scripts/tests/a.test.mjs",
      old_string: "assert.equal(a, 1);\nassert.ok(b);",
      new_string: "assert.equal(a, 1);",
    },
  };

  it("warns a subagent without blocking or granting permission", () => {
    const { code, out } = run(
      { ...weaken, agent_id: "agent-1", cwd: project },
      project,
    );
    assert.equal(code, 0);
    assert.match(out.systemMessage, /assertions drop from 2 to 1/);
    assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.match(out.hookSpecificOutput.additionalContext, /a\.test\.mjs/);
    assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
  });

  it("treats an edit inside an agent worktree as a subagent edit", () => {
    const { out } = run(
      {
        ...weaken,
        cwd: project,
        tool_input: {
          ...weaken.tool_input,
          file_path: path.join(
            project,
            ".claude/worktrees/DG-1-x/scripts/tests/a.test.mjs",
          ),
        },
      },
      project,
    );
    assert.match(out.systemMessage, /scripts\/tests\/a\.test\.mjs/);
  });

  it("compares a Write against the file on disk", () => {
    const { out } = run(
      {
        tool_name: "Write",
        agent_id: "agent-1",
        cwd: project,
        tool_input: {
          file_path: "scripts/tests/a.test.mjs",
          content: "it.only('x', () => { assert.ok(b); });\n",
        },
      },
      project,
    );
    assert.match(out.systemMessage, /assertions drop from 2 to 1/);
    assert.match(out.systemMessage, /skip\/only\/todo/);
  });

  it("stays silent for the lead, non-test files and harmless edits", () => {
    assert.equal(run({ ...weaken, cwd: project }, project).out, null);
    assert.equal(
      run(
        {
          ...weaken,
          agent_id: "agent-1",
          cwd: project,
          tool_input: { ...weaken.tool_input, file_path: "src/a.ts" },
        },
        project,
      ).out,
      null,
    );
    assert.equal(
      run(
        {
          tool_name: "Edit",
          agent_id: "agent-1",
          cwd: project,
          tool_input: {
            file_path: "scripts/tests/a.test.mjs",
            old_string: "assert.ok(b);",
            new_string: "assert.ok(b);\nassert.ok(c);",
          },
        },
        project,
      ).out,
      null,
    );
  });
});
