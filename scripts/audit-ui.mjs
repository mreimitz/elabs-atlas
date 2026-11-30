#!/usr/bin/env node
// The UI audit (`brand-ui audit src --strict`) with one exclusion: third-party code kept
// byte-exact under its own licence. The audit has no ignore list, so this runs it with `--json`
// and leaves out only findings in the folders named below; every rule still applies to all of
// Atlas's own code, and the exit code follows the audit's own `--strict` rule (any blocking style
// finding or any content-slop finding fails).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Folders whose files are third-party code that Atlas may not edit, each with its reason.
 * Add a folder only for vendored code under its own licence, never for Atlas code.
 */
export const THIRD_PARTY = Object.freeze([
  {
    dir: "src/illustration/live/vendor/",
    reason:
      "DG-474: the reference engine, vendored byte-exact with its LICENSE (NOTICE); its own stylesheet carries its own colours",
  },
]);

/** Repository-relative path of an audit finding's `file` (absolute or relative). */
function relative(file, cwd) {
  return path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join("/");
}

/**
 * Split an audit `--json` report into what counts and what is third-party code.
 * @param {{ findings: Array<{ file: string, advisory?: boolean, category?: string }> }} report
 * @param {{ cwd?: string, thirdParty?: ReadonlyArray<{ dir: string }> }} [options]
 */
export function judgeAudit(
  report,
  { cwd = process.cwd(), thirdParty = THIRD_PARTY } = {},
) {
  const excluded = [];
  const kept = [];
  for (const finding of report.findings) {
    const file = relative(finding.file, cwd);
    if (thirdParty.some(({ dir }) => file.startsWith(dir)))
      excluded.push(finding);
    else kept.push(finding);
  }
  const contentSlop = kept.filter((f) => f.category === "content-slop");
  const blocking = kept.filter(
    (f) => !f.advisory && f.category !== "content-slop",
  );
  return {
    failed: blocking.length > 0 || contentSlop.length > 0,
    blocking,
    contentSlop,
    excluded,
  };
}

function main() {
  const bin = path.join(process.cwd(), "node_modules", ".bin", "brand-ui");
  const run = spawnSync(bin, ["audit", "src", "--strict", "--json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let report;
  try {
    report = JSON.parse(run.stdout);
  } catch {
    process.stderr.write(
      run.stderr || run.stdout || "UI audit gave no report\n",
    );
    process.exit(run.status || 1);
  }
  const { failed, blocking, contentSlop, excluded } = judgeAudit(report);
  console.log(
    `UI audit: ${report.files} file(s), ${blocking.length} blocking style, ${contentSlop.length} content-slop; ` +
      `${excluded.length} finding(s) in third-party code left out (${THIRD_PARTY.map((t) => t.dir).join(", ")}).`,
  );
  for (const f of [...blocking, ...contentSlop])
    console.log(
      `  ${relative(f.file, process.cwd())}:${f.line}  [${f.rule}] ${f.msg}`,
    );
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
