// Tests for lib/staged-secrets.mjs: the guard judges the files Git would save, not the words in
// the command. Run with `pnpm hooks:test`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { stagedSecret, WHOLE_COMMAND } from "../lib/staged-secrets.mjs";

describe("stagedSecret", () => {
  let repo;
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
  const write = (name) => {
    const file = path.join(repo, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "x\n");
  };

  before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-staged-secrets-"));
    git("init", "-q");
    git("config", "user.email", "hook@test.invalid");
    git("config", "user.name", "hook test");
    fs.writeFileSync(path.join(repo, ".gitignore"), ".env\n.local/\n");
    git("add", ".gitignore");
    git("commit", "-qm", "base");
  });
  beforeEach(() => {
    git("reset", "-q", "--hard");
    git("clean", "-qfdx");
    write("src/a.mjs");
  });
  after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const allowed = (command) =>
    assert.equal(stagedSecret(command, repo), null, command);
  const refused = (command, name) =>
    assert.equal(stagedSecret(command, repo), name, command);

  it("lets safe files through when the command also names a private path", () => {
    allowed("node .local/helper.mjs && git add src/a.mjs && git commit -m x");
    allowed("git add src/a.mjs && git commit -F .local/message.txt");
    allowed("git commit -m 'docs: keep notes in .local/ and keys in .env'");
    allowed("git add src/a.mjs; cat > .local/note.md <<'EOF'\nsee .env\nEOF");
    allowed(
      "git commit -m \"$(cat <<'EOF'\nfix: never stage .env\nEOF\n)\" && ls .local/",
    );
    allowed("F=src/a.mjs; git add $F && ls .local/");
  });

  it("refuses a secret named directly, through a variable, or after cd", () => {
    refused("git add src/a.mjs deploy/server.pem", "deploy/server.pem");
    refused("F=.env; git add -f $F", ".env");
    refused(`git -C ${repo} add -f .env`, ".env");
    refused("cd .local && git add -f note.md", "note.md");
  });

  it("refuses what a folder, -A or --force would pick up", () => {
    write("deploy/server.pem");
    refused("git add -A", "deploy/server.pem");
    refused("git add .", "deploy/server.pem");
    refused("git add deploy", "deploy/server.pem");
    allowed("git add src");
    fs.rmSync(path.join(repo, "deploy"), { recursive: true });
    write(".env");
    allowed("git add .");
    refused("git add -f .", ".env");
  });

  it("refuses a commit while a secret is already staged", () => {
    write(".env");
    git("add", "-f", ".env");
    refused("git commit -m 'feat: harmless words'", ".env");
    refused("git commit -am 'feat: harmless words'", ".env");
  });

  it("falls back to the whole text when the files cannot be read", () => {
    for (const command of [
      "git add -f $UNKNOWN .env",
      "echo .env | xargs git add -f",
      "bash -c 'git add -f .env'",
      "bash <<'EOF'\ngit add -f .env\nEOF",
      'echo "$(git add -f .env)"',
      "echo `git add -f .env`",
      "sudo git add -f .env",
      "git add --pathspec-from-file=.env",
      "cd $SOMEWHERE && git add . && cat .env",
    ])
      refused(command, WHOLE_COMMAND);
    allowed("git add $UNKNOWN");
  });
});
