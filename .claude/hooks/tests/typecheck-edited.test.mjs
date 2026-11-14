// Tests for typecheck-edited.mjs.
// Tooling test, NOT part of `pnpm check`. Run with `pnpm hooks:test`.
//
// Fixtures and their own tsconfig are written at runtime inside the repo (the hook only checks
// files in the project) and removed afterwards. ATLAS_TYPECHECK_PROJECT points the hook at that
// tsconfig, so the real project is never typechecked with a broken fixture in it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "..", "typecheck-edited.mjs");
const REPO = path.resolve(HERE, "..", "..", "..");
const TMP = path.join(HERE, `.tmp-typecheck-${process.pid}`);
const PROJECT = path.join(TMP, "tsconfig.json");

function run(payload, projectDir = REPO) {
  const res = spawnSync(process.execPath, [HOOK], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: projectDir,
      ATLAS_TYPECHECK_PROJECT: PROJECT,
    },
  });
  return { code: res.status ?? -1, stderr: res.stderr ?? "" };
}
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path } });
const write = (name, text) => {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, text);
  return p;
};

describe("typecheck-edited", () => {
  before(() => {
    fs.mkdirSync(TMP, { recursive: true });
    fs.writeFileSync(
      PROJECT,
      JSON.stringify({
        compilerOptions: { strict: true, skipLibCheck: true, types: [] },
        include: ["*.ts", "*.tsx"],
      }),
    );
  });
  after(() => fs.rmSync(TMP, { recursive: true, force: true }));

  it("exits 2 and names the relative path and error code on a type error", () => {
    const p = write("bad.ts", 'export const a: number = "x";\n');
    const res = run(edit(p));
    assert.equal(res.code, 2, res.stderr);
    assert.match(
      res.stderr,
      /TypeScript errors in \.claude\/hooks\/tests\/\.tmp-typecheck-\d+\/bad\.ts/,
    );
    assert.match(res.stderr, /error TS2322/);
    fs.rmSync(p);
  });

  it("accepts the path key as well as file_path", () => {
    const p = write("bad-path.ts", 'export const b: number = "x";\n');
    assert.equal(run({ tool_input: { path: p } }).code, 2);
    fs.rmSync(p);
  });

  it("stays silent when only another file has errors", () => {
    const other = write("other.ts", 'export const c: number = "x";\n');
    const ok = write("ok.ts", "export const d = 1;\n");
    const res = run(edit(ok));
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stderr, "");
    fs.rmSync(other);
  });

  it("stays silent on a clean project", () => {
    const res = run(edit(write("clean.ts", "export const e = 1;\n")));
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stderr, "");
  });

  it("ignores JavaScript and non-code files", () => {
    for (const name of ["x.mjs", "x.js", "notes.md"]) {
      const res = run(edit(write(name, "const a = ;\n")));
      assert.equal(res.code, 0, name);
      assert.equal(res.stderr, "", name);
    }
  });

  it("ignores a file outside the project", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "typecheck-edited-"));
    try {
      const p = path.join(dir, "outside.ts");
      fs.writeFileSync(p, 'export const a: number = "x";\n');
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
