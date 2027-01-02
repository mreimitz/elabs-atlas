// Tests for .claude/hooks/guard-repo-scope.mjs. Tooling test, NOT part of
// `pnpm check`: it touches no product code. Run it when changing a hook:
//   pnpm hooks:test
//
// The payloads live in this file rather than on a command line ON PURPOSE: the hook
// scans Bash command text, so a shell one-liner that merely quotes a blocked shape
// is itself blocked. That self-reference is expected behaviour, not a bug.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "..", "guard-repo-scope.mjs");
const REPO = path.resolve(HERE, "..", "..", "..");
// The sibling sits next to the MAIN checkout: from a worktree nested inside the repo,
// `REPO/..` would still be inside it, and the Bash arm would rightly allow it.
const MAIN = path.dirname(
  execFileSync(
    "git",
    ["-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8" },
  ).trim(),
);
// The hook allows the temp folders outright (scratchpads). A checkout that itself lives under
// one, such as the neutral export (scripts/export-neutral-snapshot.mjs), has no out-of-scope
// neighbour there, so its out-of-scope places sit in the home folder instead (never written:
// the hook only reads the paths).
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const TEMP_ROOTS = [os.tmpdir(), "/tmp", "/private/tmp", "/var/folders"].map(
  real,
);
const IN_TEMP = TEMP_ROOTS.some(
  (root) => real(MAIN) === root || real(MAIN).startsWith(root + path.sep),
);
const OUTSIDE = IN_TEMP ? os.homedir() : path.resolve(MAIN, "..");
const SIBLING = path.join(OUTSIDE, "sibling-components"); // a real out-of-scope checkout
// A relative path that climbs out of the repository.
const TRAVERSAL = IN_TEMP
  ? path.relative(REPO, path.join(OUTSIDE, "sibling-workbench/src/x.ts"))
  : "../sibling-workbench/src/x.ts";

/** @returns {{code: number, stderr: string}} */
function runHook(payload, projectDir = REPO) {
  const res = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: res.status ?? -1, stderr: res.stderr ?? "" };
}

const write = (file_path) => ({
  tool_name: "Write",
  tool_input: { file_path },
});
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const BLOCKED = 2;
const ALLOWED = 0;

describe("guard-repo-scope — output to a device", () => {
  it("allows a redirect to /dev/null and still blocks one to an outside file", () => {
    for (const command of [
      "pnpm exec prettier --write .claude > /dev/null",
      "git add README.md && node scripts/gate.mjs --status 2> /dev/null",
    ])
      assert.equal(runHook(bash(command)).code, ALLOWED, command);
    const outside = `echo x > ${path.join(SIBLING, "x.txt")}`;
    assert.equal(runHook(bash(outside)).code, BLOCKED, outside);
  });
});

describe("guard-repo-scope — Edit/Write arm (the exact fence)", () => {
  it("blocks a write into a sibling checkout", () => {
    const { code, stderr } = runHook(write(path.join(SIBLING, "src/x.ts")));
    assert.equal(code, BLOCKED);
    assert.match(stderr, /outside this repository/);
  });

  it("blocks a write reached by traversal out of the repo", () => {
    assert.equal(runHook(write(TRAVERSAL)).code, BLOCKED);
  });

  it("allows a write inside the repo, relative or absolute", () => {
    assert.equal(runHook(write("src/x.ts")).code, ALLOWED);
    assert.equal(runHook(write(path.join(REPO, "src/x.ts"))).code, ALLOWED);
  });

  it("allows the session scratchpad and ~/.claude (memory, settings, skills)", () => {
    assert.equal(
      runHook(write(path.join(os.tmpdir(), "scratchpad/a.txt"))).code,
      ALLOWED,
    );
    assert.equal(
      runHook(write("/private/tmp/claude-502/x/scratchpad/a.txt")).code,
      ALLOWED,
    );
    assert.equal(
      runHook(write(path.join(os.homedir(), ".claude/projects/x/memory/a.md")))
        .code,
      ALLOWED,
    );
  });

  it("allows NotebookEdit's differently-named path field", () => {
    assert.equal(
      runHook({
        tool_name: "NotebookEdit",
        tool_input: { notebook_path: "notes/a.ipynb" },
      }).code,
      ALLOWED,
    );
  });

  it("ignores a payload with no path at all", () => {
    assert.equal(runHook({ tool_name: "Edit", tool_input: {} }).code, ALLOWED);
  });
});

describe("guard-repo-scope — worktree isolation must keep working", () => {
  // Subagents may run in their own worktree, which the harness can place anywhere.
  // Scope is decided by a shared --git-common-dir, not path shape. The worktree goes
  // under the temp dir so the test creates nothing beside other checkouts; the hook
  // then runs FROM the worktree and must still accept the main checkout via git.
  const wt = path.join(
    fs.realpathSync(os.tmpdir()),
    `atlas-hookscope-wt-${process.pid}`,
  );
  after(() => {
    try {
      execFileSync("git", ["-C", REPO, "worktree", "remove", "--force", wt], {
        stdio: "ignore",
      });
    } catch {
      fs.rmSync(wt, { recursive: true, force: true });
    }
  });

  it("treats the main checkout as in scope from a worktree elsewhere", () => {
    execFileSync(
      "git",
      ["-C", REPO, "worktree", "add", "--detach", wt, "HEAD"],
      { stdio: "ignore" },
    );
    assert.equal(runHook(write(path.join(REPO, "src/x.ts")), wt).code, ALLOWED);
    // ...and still blocks the sibling when the hook itself runs FROM that worktree.
    assert.equal(
      runHook(write(path.join(SIBLING, "src/x.ts")), wt).code,
      BLOCKED,
    );
  });
});

describe("guard-repo-scope — Bash arm (best-effort, three shapes)", () => {
  it("blocks a mutating git -C at another checkout, allows a reading one", () => {
    assert.equal(
      runHook(bash(`git -C ${SIBLING} commit -am wip`)).code,
      BLOCKED,
    );
    assert.equal(
      runHook(bash(`git -C ${SIBLING} log --oneline -5`)).code,
      ALLOWED,
    );
  });

  it("blocks cd-into-another-repo when the command also mutates", () => {
    assert.equal(
      runHook(bash(`cd ${SIBLING} && git commit -am wip`)).code,
      BLOCKED,
    );
    assert.equal(
      runHook(bash(`cd ${SIBLING} && git log --oneline`)).code,
      ALLOWED,
    );
  });

  it("blocks destructive fs commands aimed outside the repo", () => {
    assert.equal(runHook(bash(`rm -rf ${SIBLING}/src`)).code, BLOCKED);
    assert.equal(runHook(bash(`echo hi > ${SIBLING}/x`)).code, BLOCKED);
    assert.equal(runHook(bash(`echo hi | tee ${SIBLING}/x`)).code, BLOCKED);
    assert.equal(runHook(bash(`sed -i '' s/a/b/ ${SIBLING}/x`)).code, BLOCKED);
  });

  it("allows reads of another checkout and ordinary in-repo work", () => {
    assert.equal(runHook(bash(`grep -rn foo ${SIBLING}/src`)).code, ALLOWED);
    assert.equal(runHook(bash(`cat ${SIBLING}/package.json`)).code, ALLOWED);
    assert.equal(runHook(bash("pnpm check")).code, ALLOWED);
    assert.equal(
      runHook(bash("git add -A && git commit -m 'feat: x'")).code,
      ALLOWED,
    );
    assert.equal(runHook(bash("rm -rf dist .viewer")).code, ALLOWED);
  });

  it("allows copying INTO the repo from outside (a read of the source)", () => {
    assert.equal(
      runHook(bash(`cp ${SIBLING}/logo.png public/logo.png`)).code,
      ALLOWED,
    );
    // ...but not copying OUT of it.
    assert.equal(
      runHook(bash(`cp public/logo.png ${SIBLING}/logo.png`)).code,
      BLOCKED,
    );
  });

  it("does not choke on a malformed or empty payload", () => {
    const res = spawnSync(process.execPath, [HOOK], {
      input: "not json",
      encoding: "utf8",
    });
    assert.equal(res.status, ALLOWED);
    assert.equal(runHook(bash("")).code, ALLOWED);
  });
});
