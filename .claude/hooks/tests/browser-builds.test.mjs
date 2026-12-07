// Tests for the browser-build check in guard-secrets.mjs (lib/browser-builds.mjs).
// Run with `pnpm hooks:test`. No browser is started: the hook only reads text.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "guard-secrets.mjs",
);
const CACHE = "/Users/someone/Library/Caches/ms-playwright";
// Put together at run time: this file must not name a mismatched build itself, or the hook would
// refuse to run it.
const OLD_WEBKIT = ["webkit", 2287].join("-");
const OLD_FIREFOX = ["firefox", 1522].join("-");
const OLD_SHELL = ["chromium_headless_shell", 1200].join("-");
const OTHER_WEBKIT = ["webkit", 2251].join("-");
const launch = (build) =>
  `await webkit.launch({ executablePath: "${CACHE}/${build}/pw_run.sh" });\n`;

describe("browser builds", () => {
  let project;
  let scripts;

  before(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-builds-"));
    project = path.join(root, "project");
    scripts = path.join(root, "scratch");
    fs.mkdirSync(scripts, { recursive: true });
    for (const name of ["@playwright/test", "playwright", "playwright-core"]) {
      const dir = path.join(project, "node_modules", name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ name }),
      );
    }
    fs.writeFileSync(path.join(project, "package.json"), "{}");
    fs.writeFileSync(
      path.join(project, "node_modules/playwright-core/browsers.json"),
      JSON.stringify({
        browsers: [
          {
            name: "webkit",
            revision: "2359",
            revisionOverrides: { "mac14-arm64": "2251" },
          },
          { name: "chromium-headless-shell", revision: "1243" },
        ],
      }),
    );
    fs.writeFileSync(path.join(scripts, "old.mjs"), launch(OLD_WEBKIT));
    fs.writeFileSync(
      path.join(scripts, "through-import.mjs"),
      'import { open } from "./old.mjs";\nawait open("webkit");\n',
    );
    fs.writeFileSync(path.join(scripts, "right.mjs"), launch("webkit-2359"));
    fs.writeFileSync(path.join(scripts, "own.mjs"), "await webkit.launch();\n");
  });
  after(() =>
    fs.rmSync(path.dirname(project), { recursive: true, force: true }),
  );

  const run = (command, projectDir = project) =>
    spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ cwd: scripts, tool_input: { command } }),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    });

  it("blocks starting a cached build the installed Playwright does not expect", () => {
    for (const command of [
      "node old.mjs webkit",
      "node through-import.mjs", // the shape of the 2026-12-07 launch
      `node "${scripts}/old.mjs"`,
      `S=${scripts}; cd / && cd $S && node through-import.mjs 2>&1 | head -40`,
      `S=${scripts}\nnode "$S/old.mjs"`,
      `cd / && cd ${scripts} && ENGINE=webkit node old.mjs`,
      `cat > new.mjs <<'E'\n${launch(OLD_WEBKIT)}E\nnode new.mjs`,
      `node -e '${launch(OLD_FIREFOX)}'`,
      `ATLAS_PROBE_BROWSER=${CACHE}/${OLD_SHELL}/shell node own.mjs`,
      `${CACHE}/${OLD_WEBKIT}/pw_run.sh --headless`,
    ]) {
      const { status, stderr } = run(command);
      assert.equal(status, 2, command);
      assert.match(stderr, /cached browser build/, command);
    }
  });

  it("names the build and the revisions that would be accepted", () => {
    const { stderr } = run("node old.mjs");
    assert.ok(stderr.includes(OLD_WEBKIT), stderr);
    assert.match(stderr, /2359 or 2251/);
  });

  it("allows a matching build, Playwright's own choice, and reading about builds", () => {
    for (const command of [
      "node right.mjs",
      "node own.mjs",
      "node missing.mjs",
      `node -e '${launch(OTHER_WEBKIT)}'`,
      `ATLAS_PROBE_BROWSER=${CACHE}/chromium_headless_shell-1243/shell node own.mjs`,
      `ls ${CACHE}/${OLD_WEBKIT}/`,
      "cat old.mjs",
      "grep -n executablePath old.mjs",
    ])
      assert.equal(run(command).status, 0, command);
  });

  it("does not refuse to run this test file", () => {
    const command = `node --test ${fileURLToPath(import.meta.url)}`;
    assert.equal(run(command).status, 0);
  });

  it("blocks a cached build when no installed Playwright says which one matches", () => {
    assert.equal(run("node right.mjs", scripts).status, 2);
    assert.equal(run("node own.mjs", scripts).status, 0);
  });
});
