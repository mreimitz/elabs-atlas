// Tests for guard-secrets.mjs, format-edited.mjs and validate-claude-edit.mjs.
// Tooling test, NOT part of `pnpm check`. Run with `pnpm hooks:test`.
//
// Payloads live in this file rather than on a command line on purpose: where the
// secrets guard cannot read a command's file list, it judges the command text, so a
// shell one-liner that merely quotes a blocked shape can itself be blocked.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = path.join(HERE, "..");
const REPO = path.resolve(HOOKS, "..", "..");
const BLOCKED = 2;
const ALLOWED = 0;

function run(hook, payload, projectDir = REPO) {
  const res = spawnSync(process.execPath, [path.join(HOOKS, hook)], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: res.status ?? -1, stderr: res.stderr ?? "" };
}
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path } });

describe("guard-secrets", () => {
  const hook = "guard-secrets.mjs";

  it("blocks staging env files, keys and private output", () => {
    for (const command of [
      "git add .env",
      "git add .env.local",
      "git add -f .env.production",
      "git add certs/server.pem",
      "git add deploy/signing.key",
      "git add ~/.ssh/id_ed25519",
      "git add -f .managed/content-engine.mjs",
      "git add -f .local/evidence/run.png",
      "git add workspace/_trash/old.yaml",
      "git add .claude/settings.local.json",
      "git commit -am wip .env",
    ]) {
      assert.equal(run(hook, bash(command)).code, BLOCKED, command);
    }
  });

  it("allows templates, ordinary staging and non-git commands", () => {
    for (const command of [
      "git add .env.example",
      "node .local/helper.mjs && git add src/spec/parse.ts",
      "git add -A",
      "git add src/spec/parse.ts docs/managed-server.md",
      "git commit -m 'feat: keyboard help'",
      "cat .env.example",
      "ATLAS_PROOF=1 pnpm check",
      "git status",
    ]) {
      assert.equal(run(hook, bash(command)).code, ALLOWED, command);
    }
  });

  it("tolerates malformed payloads", () => {
    assert.equal(run(hook, "not json").code, ALLOWED);
    assert.equal(run(hook, bash("")).code, ALLOWED);
  });

  it("blocks proof runs without the test supervisor's mark", () => {
    for (const command of [
      "pnpm gate --full",
      "pnpm -C /w/tree gate --full",
      'node scripts/gate.mjs "--full"',
      "pnpm gate --db all",
      "pnpm gate --walk",
      "pnpm gate --walk -- --from starterWalk",
      "node scripts/test-managed-db.mjs",
      "pnpm -C /w/tree exec node scripts/test-managed-db.mjs --keep-going",
      "node scripts/tests/managed-e2e-browser.mjs --origin http://localhost:6181",
      "pnpm check",
      "pnpm -C /w/tree test",
      "pnpm -C /w/tree build:managed && pnpm -C /w/tree gate --full; echo done",
      "pnpm gate --walk -- --only a && pnpm gate --walk",
      "pnpm gate --walk -- --shards 2 --only a,b",
      "node scripts/tests/managed-e2e-browser.mjs --shards=3 --only a,b",
      "cat > notes.md <<EOF\ntext\nEOF\npnpm gate --full",
    ]) {
      const result = run(hook, bash(command));
      assert.equal(result.code, BLOCKED, command);
      assert.match(result.stderr, /proof run: only the test supervisor/);
    }
  });

  it("allows focused runs, the marked proof, and text that only names a proof run", () => {
    for (const command of [
      "pnpm gate",
      "pnpm gate --status",
      "pnpm gate --plan",
      "pnpm gate --db",
      "pnpm gate --walk -- --only instantTabSwitchWalk",
      "pnpm -C /w/tree exec node scripts/test-managed-db.mjs --suite managed-feedback",
      "node scripts/test-managed-db.mjs --list",
      "node scripts/test-managed-db.mjs --seals-only",
      "node scripts/tests/managed-e2e-browser.mjs --only a,b",
      "node scripts/tests/managed-e2e-browser.mjs --shard 1/2 --only a,b",
      "pnpm gate --walk -- --shards 1 --only a",
      "node --test scripts/tests/gate.test.mjs",
      "pnpm typecheck",
      "pnpm format:check",
      "ATLAS_PROOF=1 pnpm gate --full",
      "ATLAS_PROOF=1 pnpm gate --db all",
      'git commit -m "test: pnpm gate --full green"',
      "grep -n 'gate --full' docs/testing.md",
      "python3 - <<'EOF'\nnotes = '''\npnpm check\npnpm gate --full\n'''\nEOF\necho ok",
      "cat > notes.md <<EOF\npnpm gate --walk\nEOF",
      "pnpm exec prettier --check scripts/tests/managed-e2e-browser.mjs",
      "pnpm exec eslint scripts/test-managed-db.mjs scripts/gate.mjs",
      "git add scripts/tests/managed-e2e-browser.mjs && git commit -m x",
      "node --test scripts/tests/gate.test.mjs",
    ]) {
      assert.equal(run(hook, bash(command)).code, ALLOWED, command);
    }
  });
});

describe("format-edited", () => {
  const hook = "format-edited.mjs";
  let repo;

  before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-format-hook-"));
    const git = (...args) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
    git("init", "-q");
    git("config", "user.email", "hook@test.invalid");
    git("config", "user.name", "hook test");
    // Link the whole folder: the .bin shim resolves prettier relative to itself.
    fs.symlinkSync(
      path.join(REPO, "node_modules"),
      path.join(repo, "node_modules"),
    );
    fs.mkdirSync(path.join(repo, "src"));
    fs.mkdirSync(path.join(repo, "workspace"));
    fs.writeFileSync(path.join(repo, "src/clean.ts"), "export const a = 1;\n");
    fs.writeFileSync(
      path.join(repo, "src/legacy.ts"),
      "export const a  =  1\n",
    );
    git("add", "src");
    git("commit", "-qm", "seed");
  });
  after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const read = (rel) => fs.readFileSync(path.join(repo, rel), "utf8");

  it("formats an edited file whose committed version was clean", () => {
    fs.writeFileSync(path.join(repo, "src/clean.ts"), "export const a  =  2\n");
    assert.equal(run(hook, edit("src/clean.ts"), repo).code, ALLOWED);
    assert.equal(read("src/clean.ts"), "export const a = 2;\n");
  });

  it("leaves a legacy unformatted file alone", () => {
    fs.writeFileSync(
      path.join(repo, "src/legacy.ts"),
      "export const a  =  3\n",
    );
    run(hook, edit("src/legacy.ts"), repo);
    assert.equal(read("src/legacy.ts"), "export const a  =  3\n");
  });

  it("formats a new untracked file", () => {
    fs.writeFileSync(path.join(repo, "src/new.ts"), "export const b  =  1\n");
    run(hook, edit("src/new.ts"), repo);
    assert.equal(read("src/new.ts"), "export const b = 1;\n");
  });

  it("never touches user data or files outside the project", () => {
    fs.writeFileSync(path.join(repo, "workspace/doc.json"), '{"a":1}');
    run(hook, edit("workspace/doc.json"), repo);
    assert.equal(read("workspace/doc.json"), '{"a":1}');
    assert.equal(run(hook, edit("/etc/hosts"), repo).code, ALLOWED);
  });
});

describe("validate-claude-edit", () => {
  const hook = "validate-claude-edit.mjs";

  it("ignores edits outside .claude/", () => {
    assert.equal(run(hook, edit("src/app.tsx")).code, ALLOWED);
  });

  it("passes when the instruction package is valid", () => {
    assert.equal(
      run(hook, edit(".claude/rules/managed-server.md")).code,
      ALLOWED,
    );
  });

  // DG-353: a checkout without a history folder (the neutral export leaves planning/ out)
  // still validates a rule scoped there; anywhere else a scope without an anchor still fails.
  describe("path scopes", () => {
    let repo;
    const lint = () =>
      spawnSync(
        process.execPath,
        [path.join(repo, ".claude/lints/validate.mjs")],
        {
          encoding: "utf8",
        },
      );
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo, rel), text);
    };
    const rule = (...paths) =>
      write(
        ".claude/rules/scoped.md",
        `---\npaths:\n${paths.map((p) => `  - "${p}"\n`).join("")}---\n\n# Scoped\n`,
      );
    before(() => {
      repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-claude-lint-"));
      fs.symlinkSync(
        path.join(REPO, "node_modules"),
        path.join(repo, "node_modules"),
      );
      for (const file of [
        ".claude/lints/validate.mjs",
        ".claude/hooks/validate-claude-edit.mjs",
      ])
        write(file, fs.readFileSync(path.join(REPO, file), "utf8"));
      write(".claude/CLAUDE.md", "# Project\n");
      write(
        ".claude/agents/builder.md",
        "---\nname: builder\ndescription: Builds.\ntools: Read\n---\n",
      );
      write(
        ".claude/skills/craft/SKILL.md",
        "---\nname: craft\ndescription: Crafts.\n---\n",
      );
      write(
        "package.json",
        JSON.stringify({
          scripts: Object.fromEntries(
            [
              "dev",
              "check",
              "format:check",
              "schema:build",
              "lint:claude",
              "hooks:test",
            ].map((name) => [name, "true"]),
          ),
        }),
      );
      write("docs/managed-a.md", "# a\n");
    });
    after(() => fs.rmSync(repo, { recursive: true, force: true }));

    it("notes a scope inside an absent history folder and passes", () => {
      rule("docs/managed-*.md", "planning/**", "planning/Roadmap/DG-5*/**");
      const res = lint();
      assert.equal(res.status, 0, res.stderr);
      assert.match(
        res.stdout,
        /\.claude\/rules\/scoped\.md: planning\/\*\* is inside planning\/, absent in this checkout: not checked/,
      );
      assert.equal(
        run(hook, edit(".claude/rules/scoped.md"), repo).code,
        ALLOWED,
      );
    });

    it("still fails a scope without an anchor once the history folder exists", () => {
      write("planning/Roadmap/DG-50-a/item.md", "# a\n");
      rule("planning/Roadmap/DG-5*/**", "planning/Roadmpa/**");
      const res = lint();
      assert.equal(res.status, 1);
      assert.match(
        res.stderr,
        /path scope has no existing anchor: planning\/Roadmpa\/\*\*/,
      );
      assert.doesNotMatch(res.stderr, /DG-5\*/);
      fs.rmSync(path.join(repo, "planning"), { recursive: true });
    });

    it("still fails a scope without an anchor outside the history folders", () => {
      rule("docs/managed-*.md", "srcc/**", "docs/findingz/**");
      const res = lint();
      assert.equal(res.status, 1);
      assert.match(res.stderr, /no existing anchor: srcc\/\*\*/);
      assert.match(res.stderr, /no existing anchor: docs\/findingz\/\*\*/);
      assert.equal(run(hook, edit(".claude/rules/scoped.md"), repo).code, 2);
    });
  });
});
