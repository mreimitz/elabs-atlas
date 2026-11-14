#!/usr/bin/env node
// Reproduces the unit-test Vite cache race (DG-264): starts N test-like processes at once, for R
// rounds, each round from an empty node_modules/.vite, and counts the processes that fail.
//
//   node scripts/vite-cache-race.mjs old 8 3   # Vite's createServer with the tests' old options
//   node scripts/vite-cache-race.mjs new 8 3   # ssrTestServer from scripts/tests/helpers/vite-server.mjs
//
// Measured 2026-10-26 on 306d404a plus the helper, two runs: old 23 and 21 of 24 failed
// (ENOTEMPTY renaming .vite/deps_temp_* to deps, "Port 24678 is already in use"), new 0 of 24
// both times, and node_modules/.vite was never created.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [mode = "new", n = "8", rounds = "3", child] = process.argv.slice(2);

if (child === "--child") {
  const server =
    mode === "old"
      ? await (
          await import("vite")
        ).createServer({
          root,
          configFile: false,
          logLevel: "error",
          server: { middlewareMode: true },
          appType: "custom",
        })
      : await (
          await import("./tests/helpers/vite-server.mjs")
        ).ssrTestServer(root);
  await server.ssrLoadModule(`${root}src/layout/node-size-estimate.ts`);
  // As long as a test file keeps its server: long enough for the dependency scan to commit.
  await new Promise((done) => setTimeout(done, 15000));
  await server.close();
} else {
  let failed = 0;
  let runs = 0;
  const seen = new Set();
  for (let round = 0; round < Number(rounds); round++) {
    rmSync(`${root}node_modules/.vite`, { recursive: true, force: true });
    const results = await Promise.all(
      Array.from(
        { length: Number(n) },
        () =>
          new Promise((done) => {
            const process_ = spawn(
              process.execPath,
              [fileURLToPath(import.meta.url), mode, n, rounds, "--child"],
              { cwd: root },
            );
            let output = "";
            process_.stdout.on("data", (data) => (output += data));
            process_.stderr.on("data", (data) => (output += data));
            process_.on("close", (code) => done({ code, output }));
          }),
      ),
    );
    for (const { code, output } of results) {
      runs++;
      // A crash fails a test file; the port clash and a lost cache entry count too.
      const marks =
        output.match(
          /ENOTEMPTY[^\n]*|ENOENT[^\n]*\.vite[^\n]*|Port \d+ is already in use|RunnerError[^\n]*/g,
        ) ?? [];
      if (code !== 0 || marks.length) {
        failed++;
        seen.add(`exit ${code}`);
        for (const mark of marks) seen.add(mark.slice(0, 160));
      }
    }
  }
  console.log(`${mode}: ${failed} of ${runs} processes failed`);
  for (const mark of seen) console.log(`  ${mark}`);
  process.exitCode = failed ? 1 : 0;
}
