/**
 * DG-484 step 4 (RS-38 contract 4 section 6a): a tab added by Open tab keeps its first finding
 * until that tab is first shown, in memory only. Shown once, the finding is applied and gone;
 * closing the tab forgets it. Driven through a fake source of the shown tab and the open tabs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const pending = (
  await runnerImport(`${root}/src/shell/pending-finding.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** The shown tab and the strip, as the shell's route and mode store give them. */
function fakeSource(shown, open) {
  const listeners = new Set();
  const state = { shown, open };
  return {
    state,
    shownPath: () => state.shown,
    openPaths: () => state.open,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change(patch) {
      Object.assign(state, patch);
      for (const listener of listeners) listener();
    },
    listeners,
  };
}

const finding = (id) => ({
  link: `#m/doc/${id}&section=dr&find=disaster+recovery`,
  words: ["disaster", "recovery"],
});

test("a tab's finding is applied the first time it is shown, and only once", () => {
  const findings = pending.createPendingFindings();
  const source = fakeSource("home", ["home", "a", "b"]);
  const applied = [];
  const stop = findings.watch(source, (path, f) =>
    applied.push([path, f.link]),
  );
  findings.set("a", finding("a"));
  findings.set("b", finding("b"));
  source.change({ shown: "a" });
  assert.deepEqual(applied, [["a", finding("a").link]]);
  // Shown again (another tab, then back): nothing is applied a second time.
  source.change({ shown: "home" });
  source.change({ shown: "a" });
  assert.equal(applied.length, 1);
  assert.equal(findings.peek("a"), null);
  assert.deepEqual(findings.peek("b"), finding("b"));
  source.change({ shown: "b" });
  assert.deepEqual(applied.at(-1), ["b", finding("b").link]);
  stop();
  assert.equal(source.listeners.size, 0);
});

test("closing the tab forgets its finding", () => {
  const findings = pending.createPendingFindings();
  const source = fakeSource("home", ["home", "a"]);
  const applied = [];
  findings.watch(source, (path) => applied.push(path));
  findings.set("a", finding("a"));
  source.change({ open: ["home"] });
  assert.equal(findings.peek("a"), null);
  // Opened again later and shown: it opens plainly, no finding.
  source.change({ open: ["home", "a"], shown: "a" });
  assert.deepEqual(applied, []);
});

test("a finding set for the tab already shown waits until it is shown again", () => {
  const findings = pending.createPendingFindings();
  const source = fakeSource("a", ["a", "b"]);
  const applied = [];
  findings.watch(source, (path) => applied.push(path));
  findings.set("a", finding("a"));
  source.change({ open: ["a", "b"] });
  assert.deepEqual(applied, []);
  source.change({ shown: "b" });
  source.change({ shown: "a" });
  assert.deepEqual(applied, ["a"]);
});

test("take reads and removes; a missing path gives null", () => {
  const findings = pending.createPendingFindings();
  findings.set("a", finding("a"));
  assert.deepEqual(findings.take("a"), finding("a"));
  assert.equal(findings.take("a"), null);
  assert.equal(findings.take("zzz"), null);
});
