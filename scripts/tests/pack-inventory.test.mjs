// DG-345 — the pack inventory script classifies every file that mentions an organization word,
// exits non-zero on an unclassified file, matches on path names too, and --check notices a
// stale checked-in list. Each test builds a throwaway git repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { run } from "../pack-inventory.mjs";

const WORD = "acme";

function makeRepo(files, rules) {
  const dir = mkdtempSync(join(tmpdir(), "pack-inventory-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  const all = {
    ...files,
    "pack/x/split/inventory-rules.json": JSON.stringify({
      words: [WORD],
      rules,
    }),
  };
  for (const [p, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  git("add", "-A");
  git(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "-m",
    "init",
  );
  return dir;
}

function exec(dir, ...args) {
  const out = [];
  const code = run(args, dir, (line) => out.push(line));
  return { code, out: out.join("\n") };
}

const tsv = (dir) =>
  readFileSync(join(dir, "pack/x/split/inventory.tsv"), "utf8");
const rule = (match, cls, note = "n") => ({ match, class: cls, note });

test("the first matching rule wins, history is one row per rule, the list is sorted", () => {
  const dir = makeRepo(
    {
      "src/a.txt": "Acme",
      "src/b.txt": "ACME",
      "docs/c.md": "acme",
      "docs/d.md": "acme again",
      "z.txt": "nothing",
    },
    [
      rule("src/a.txt", "move-to-pack", "specific"),
      rule("src/**", "neutralize", "general"),
      rule("docs/**", "history"),
    ],
  );
  try {
    const { code } = exec(dir, "pack/x");
    assert.equal(code, 0);
    const lines = tsv(dir).trim().split("\n");
    assert.deepEqual(lines, [
      "path\tclass\tnote",
      "docs/**\thistory\tn",
      "pack/x/split/inventory-rules.json\tpack\torganization pack itself",
      "src/a.txt\tmove-to-pack\tspecific",
      "src/b.txt\tneutralize\tgeneral",
    ]);
    const readme = readFileSync(join(dir, "pack/x/split/README.md"), "utf8");
    assert.match(readme, /<!-- inventory-summary:start -->/);
    assert.match(readme, /\| neutralize +\| +1 \|/);
    assert.match(readme, /\| move-to-pack +\| +1 \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unclassified file fails with exit 1 and is printed; nothing is written", () => {
  const dir = makeRepo({ "src/a.txt": "acme", "new-area/b.txt": "acme" }, [
    rule("src/**", "neutralize"),
  ]);
  try {
    const { code, out } = exec(dir, "pack/x");
    assert.equal(code, 1);
    assert.match(out, /new-area\/b\.txt/);
    assert.doesNotMatch(out, /src\/a\.txt/);
    assert.throws(() => tsv(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a path name that mentions the word counts even when the content does not", () => {
  const dir = makeRepo(
    { "assets/acme-logo.svg": "<svg/>", "assets/other.svg": "<svg/>" },
    [rule("assets/**", "move-to-pack")],
  );
  try {
    assert.equal(exec(dir, "pack/x").code, 0);
    assert.match(tsv(dir), /assets\/acme-logo\.svg\tmove-to-pack/);
    assert.doesNotMatch(tsv(dir), /other\.svg/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check passes on a fresh list and fails with the changed paths when it is stale", () => {
  const dir = makeRepo({ "src/a.txt": "acme" }, [rule("src/**", "neutralize")]);
  try {
    assert.equal(exec(dir, "pack/x").code, 0);
    assert.equal(exec(dir, "pack/x", "--check").code, 0);
    writeFileSync(join(dir, "src/b.txt"), "acme again");
    execFileSync("git", ["add", "src/b.txt"], { cwd: dir });
    const stale = exec(dir, "pack/x", "--check");
    assert.equal(stale.code, 1);
    assert.match(stale.out, /missing from list: src\/b\.txt/);
    const before = tsv(dir);
    assert.ok(!before.includes("src/b.txt"), "--check must not write");
    assert.equal(exec(dir, "pack/x").code, 0);
    assert.equal(exec(dir, "pack/x", "--check").code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check also fails on an unclassified file", () => {
  const dir = makeRepo({ "src/a.txt": "acme" }, [rule("src/**", "neutralize")]);
  try {
    assert.equal(exec(dir, "pack/x").code, 0);
    writeFileSync(join(dir, "other.txt"), "acme");
    execFileSync("git", ["add", "other.txt"], { cwd: dir });
    const { code, out } = exec(dir, "pack/x", "--check");
    assert.equal(code, 1);
    assert.match(out, /other\.txt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
