// Tests for lint-edited.mjs.
// Tooling test, NOT part of `pnpm check`. Run with `pnpm hooks:test`.
//
// Fixtures are written at runtime inside the repo (ESLint only lints files under its
// config root) and removed afterwards, so no failing file is ever committed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "..", "lint-edited.mjs");
const REPO = path.resolve(HERE, "..", "..", "..");
const TMP = path.join(HERE, `.tmp-lint-${process.pid}`);

function run(payload, projectDir = REPO) {
  const res = spawnSync(process.execPath, [HOOK], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: res.status ?? -1, stderr: res.stderr ?? "" };
}
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path } });
const write = (name, text) => {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, text);
  return p;
};

describe("lint-edited", () => {
  before(() => fs.mkdirSync(TMP, { recursive: true }));
  after(() => fs.rmSync(TMP, { recursive: true, force: true }));

  it("exits 2 and names the rule and relative path on an ESLint error", () => {
    const p = write("bad.ts", "debugger;\nexport const a = 1;\n");
    const res = run(edit(p));
    assert.equal(res.code, 2, res.stderr);
    assert.match(
      res.stderr,
      /ESLint errors in \.claude\/hooks\/tests\/\.tmp-lint-\d+\/bad\.ts/,
    );
    assert.match(res.stderr, /no-debugger/);
  });

  it("accepts the path key as well as file_path", () => {
    const p = write("bad-path.ts", "debugger;\nexport const a = 1;\n");
    assert.equal(run({ tool_input: { path: p } }).code, 2);
  });

  it("stays silent on a clean file", () => {
    const res = run(edit(write("ok.ts", "export const a = 1;\n")));
    assert.equal(res.code, 0);
    assert.equal(res.stderr, "");
  });

  it("stays silent when the file only has a warning", () => {
    const p = write("warn.ts", "export const a: any = 1;\n");
    const chk = spawnSync(
      path.join(REPO, "node_modules", ".bin", "eslint"),
      ["--format", "json", p],
      { cwd: REPO, encoding: "utf8" },
    );
    const out = JSON.parse(chk.stdout)[0];
    assert.ok(
      out.errorCount === 0 && out.warningCount > 0,
      "fixture must be warning-only",
    );
    const res = run(edit(p));
    assert.equal(res.code, 0);
    assert.equal(res.stderr, "");
  });

  it("ignores non-code files", () => {
    const res = run(edit(write("notes.md", "# debugger;\n")));
    assert.equal(res.code, 0);
    assert.equal(res.stderr, "");
  });

  it("ignores a file outside the project", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lint-edited-"));
    try {
      const p = path.join(dir, "outside.ts");
      fs.writeFileSync(p, "debugger;\n");
      const res = run(edit(p));
      assert.equal(res.code, 0);
      assert.equal(res.stderr, "");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ignores protected and missing paths", () => {
    for (const rel of [
      "planning/x.ts",
      "workspace/x.ts",
      "node_modules/x.ts",
      "nope/missing.ts",
    ]) {
      const res = run(edit(path.join(REPO, rel)));
      assert.equal(res.code, 0, rel);
      assert.equal(res.stderr, "", rel);
    }
  });

  it("ignores malformed stdin and payloads without a file", () => {
    for (const payload of [
      "not json",
      "",
      "{}",
      JSON.stringify({ tool_input: {} }),
    ]) {
      const res = run(payload);
      assert.equal(res.code, 0);
      assert.equal(res.stderr, "");
    }
  });
});
