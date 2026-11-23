import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { sampleInput } from "../../src/illustration/authoring/samples.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = join(root, "scripts/illustration-author.mjs");
const run = (args, entry = cli) =>
  spawnSync(process.execPath, [entry, ...args], {
    encoding: "utf8",
    timeout: 10000,
  });

test("CLI audits before writing, refuses overwrite, and handles malformed/oversized input", () => {
  const temp = mkdtempSync(join(tmpdir(), "atlas-authoring-cli-"));
  try {
    const out = join(temp, "asset"),
      result = run(["--sample", "analytical-engine", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    const before = readFileSync(join(out, "illustration.svg"), "utf8");
    const input = join(out, "illustration.input.json");
    assert.equal(
      run(["--input", input, "--out", join(temp, "again")]).status,
      0,
    );
    assert.equal(
      readFileSync(join(temp, "again", "illustration.svg"), "utf8"),
      before,
    );
    assert.equal(run(["--sample", "storage", "--out", out]).status, 2);
    assert.equal(readFileSync(join(out, "illustration.svg"), "utf8"), before);
    const bad = join(temp, "bad.json");
    writeFileSync(bad, "{");
    assert.equal(run(["--input", bad, "--out", join(temp, "bad")]).status, 2);
    assert.equal(existsSync(join(temp, "bad")), false);
    writeFileSync(bad, " ".repeat(32769));
    assert.equal(run(["--input", bad, "--out", join(temp, "big")]).status, 2);
    const invalid = sampleInput("dashboard");
    invalid.themeProfile = "chart/1";
    writeFileSync(bad, JSON.stringify(invalid));
    assert.equal(
      run(["--input", bad, "--out", join(temp, "invalid")]).status,
      1,
    );
    assert.equal(existsSync(join(temp, "invalid")), false);
    assert.equal(
      run([
        "--sample",
        "dashboard",
        "--sample",
        "storage",
        "--out",
        join(temp, "duplicate"),
      ]).status,
      2,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("DG-358: --palette writes the given backup colours and refuses a malformed or oversized file", () => {
  const temp = mkdtempSync(join(tmpdir(), "atlas-authoring-palette-"));
  try {
    const marked = {
      ink: "#010101",
      "ink-faint": "#020202",
      paper: "#030303",
      wash: "#040404",
      shade: "#050505",
      accent: "#060606",
      "accent-2": "#070707",
    };
    const palette = join(temp, "palette.json");
    writeFileSync(palette, JSON.stringify(marked));
    const out = join(temp, "asset");
    const result = run([
      "--sample",
      "analytical-engine",
      "--out",
      out,
      "--palette",
      palette,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      readFileSync(join(out, "illustration.svg"), "utf8").includes(
        "var(--ink, #010101)",
      ),
    );
    assert.deepEqual(
      JSON.parse(readFileSync(join(out, "illustration.meta.json"), "utf8"))
        .authoring.palette,
      marked,
    );
    writeFileSync(palette, JSON.stringify({ ...marked, accent: "red" }));
    assert.equal(
      run([
        "--sample",
        "storage",
        "--out",
        join(temp, "bad"),
        "--palette",
        palette,
      ]).status,
      1,
    );
    assert.equal(existsSync(join(temp, "bad")), false);
    writeFileSync(palette, " ".repeat(1025));
    assert.equal(
      run([
        "--sample",
        "storage",
        "--out",
        join(temp, "big"),
        "--palette",
        palette,
      ]).status,
      2,
    );
    assert.equal(existsSync(join(temp, "big")), false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("standalone module closure imports with no repository, Node imports in core, or node_modules", () => {
  const temp = mkdtempSync(join(tmpdir(), "atlas-authoring-standalone-"));
  const visited = new Set();
  const copy = (path) => {
    if (visited.has(path)) return;
    visited.add(path);
    const source = readFileSync(path, "utf8");
    const destination = join(temp, relative(root, path));
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(path, destination);
    if (
      path.includes(`${join("src", "illustration", "authoring")}`) ||
      path.includes(`${join("src", "illustration", "kit")}`)
    )
      assert.doesNotMatch(
        source,
        /(?:from|import\s*\()\s*["'](?:node:|react|.*server\/managed|.*\.claude\/)/,
      );
    for (const match of source.matchAll(
      /(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g,
    )) {
      const specifier = match[1];
      if (specifier.startsWith("node:")) continue;
      assert.ok(
        specifier.startsWith("."),
        `Unexpected runtime dependency ${specifier}`,
      );
      copy(resolve(dirname(path), specifier));
    }
  };
  try {
    copy(cli);
    const result = run(
      ["--sample", "storage", "--out", join(temp, "output")],
      join(temp, "scripts/illustration-author.mjs"),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(temp, "output/illustration.meta.json")));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
