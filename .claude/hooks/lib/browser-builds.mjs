// Playwright drives only the browser builds its own version expects. On 2026-12-07 a throwaway
// script pointed `executablePath` at an older cached WebKit build: the launch worked, opening a
// page failed, the script ended without closing the browser, and the owner's Mac ran out of
// memory in the same minutes. This check refuses a command that starts a cached build of another
// revision. It reads the command, the scripts it names and the files those import by relative path.
// It puts no limit on the memory of a browser of the right build.
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const BUILD =
  /\b(webkit|firefox|chromium_headless_shell|chromium)-(\d+)(?=[/\\"'`])/g;
const SCRIPT = /\.(mjs|cjs|js|mts|cts|ts)$/;

/** Browser name to the revisions the project's installed Playwright accepts. */
export function expectedBuilds(projectDir) {
  const expected = new Map();
  try {
    let from = createRequire(path.join(projectDir, "package.json"));
    for (const name of ["@playwright/test", "playwright"])
      from = createRequire(from.resolve(`${name}/package.json`));
    const core = path.dirname(from.resolve("playwright-core/package.json"));
    const { browsers } = JSON.parse(
      fs.readFileSync(path.join(core, "browsers.json"), "utf8"),
    );
    for (const { name, revision, revisionOverrides } of browsers)
      expected.set(
        name.replaceAll("-", "_"),
        new Set([revision, ...Object.values(revisionOverrides ?? {})]),
      );
  } catch {
    // Playwright is not installed here: no cached build is known to match.
  }
  return expected;
}

const IMPORT =
  /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;
const MAX_FILES = 300; // keeps the hook fast on a script that reaches most of the repository

/** The texts of `file` and of what it imports by relative path, nearest files first. */
function scriptTexts(file) {
  const texts = [];
  const queue = [file];
  const seen = new Set(queue);
  for (const next of queue) {
    if (texts.length >= MAX_FILES) break;
    let text;
    try {
      text = fs.readFileSync(next, "utf8");
    } catch {
      continue; // Written by this same command (its text is checked too), or not a file.
    }
    texts.push(text);
    for (const [, specifier] of text.matchAll(IMPORT)) {
      const target = path.resolve(path.dirname(next), specifier);
      if (!SCRIPT.test(target) || seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return texts;
}

/** The cached browser build of another revision that `command` starts, or null. */
export function mismatchedBrowserBuild(command, { cwd, projectDir }) {
  const texts = [];
  let dir = cwd;
  let runsNode = false;
  const variables = { HOME: os.homedir(), PWD: cwd };
  const expand = (word) =>
    word.replace(/\$\{?(\w+)\}?/g, (whole, name) => variables[name] ?? whole);
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const words = segment
      .trim()
      .split(/\s+/)
      .map((word) => expand(word.replace(/["']/g, "")));
    while (/^\w+=/.test(words[0] ?? "") || words[0] === "env") {
      // A path handed over in a variable (ATLAS_PROBE_BROWSER=...) starts that build too.
      const [, name, value] = /^(\w+)=(.*)$/.exec(words.shift()) ?? [];
      if (!name) continue;
      texts.push(`executablePath ${value}"`);
      variables[name] = value;
    }
    if (words[0] === "cd" && words[1]) dir = path.resolve(dir, words[1]);
    if (/(^|\/)pw_run\.sh$/.test(words[0] ?? ""))
      texts.push(`executablePath ${words[0]}`);
    if (!/(^|\/)(node|tsx|npx|pnpm)$/.test(words[0] ?? "")) continue;
    runsNode = true;
    for (const word of words.slice(1).filter((word) => SCRIPT.test(word)))
      texts.push(...scriptTexts(path.resolve(dir, word)));
  }
  if (runsNode) texts.push(command);

  let expected;
  for (const text of texts) {
    if (!text.includes("executablePath")) continue;
    for (const [build, name, revision] of text.matchAll(BUILD)) {
      expected ??= expectedBuilds(projectDir);
      if (!expected.get(name)?.has(revision))
        return { build, expected: [...(expected.get(name) ?? [])] };
    }
  }
  return null;
}

export function browserBuildRefusal({ build, expected }) {
  return (
    `BLOCKED — this starts the cached browser build ${build}, but the installed Playwright ` +
    `expects ${expected.length ? `revision ${expected.join(" or ")}` : "another one"}. A ` +
    "mismatched build was started on 2026-12-07 just before the owner's Mac ran out of memory. " +
    "Remove executablePath and use the browser Playwright picks itself. If that build is not " +
    "installed, leave the check out and report it as not verified; installing a browser is the " +
    "owner's decision. Always close the browser in a finally block.\n"
  );
}
