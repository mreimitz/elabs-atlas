/**
 * DG-62 slice 3: the pure parts of the browser responsiveness timing
 * (scripts/browser-timing.mjs): the seeded diagram, the proposed budgets and the
 * summary of timed rounds. No I/O. Unit-tested by
 * scripts/tests/browser-timing-checks.test.mjs.
 */

/**
 * The screens and interactions timed, each from its trigger to its ready mark:
 * - `home`: a full page load of the home page until "Welcome, <name>" shows;
 * - `diagramOpen`: a full page load of a diagram until all its nodes are drawn;
 * - `documentOpen`: a full page load of a Markdown document until its title heading shows;
 * - `diagramSwitch`: in the loaded app, the address moved to another diagram until all of
 *   that diagram's nodes are drawn (no page load: the warm path).
 * Proposed p95 budgets (proposals until the owner names them), on this machine.
 */
export const BROWSER_BUDGETS = Object.freeze({
  home: 3000,
  diagramOpen: 3500,
  documentOpen: 3000,
  diagramSwitch: 1500,
  status:
    "proposed (DG-62): p95 over the rounds per screen, Chromium on this machine, a 40-node diagram; full page loads include the app's first download from the server (no browser cache between rounds)",
});

/**
 * A diagram of `nodes` nodes in a chain (ids `<prefix>01`, `<prefix>02`, ...), as YAML the
 * dialect accepts. Two diagrams with different prefixes tell apart which one is drawn.
 */
export function diagramOfSize(title, nodes, prefix = "n") {
  if (!Number.isInteger(nodes) || nodes < 2 || nodes > 500)
    throw new RangeError("a timing diagram has 2 to 500 nodes");
  if (!/^[a-z]+$/.test(prefix))
    throw new RangeError("a node id prefix is lowercase letters");
  const id = (i) => `${prefix}${String(i + 1).padStart(2, "0")}`;
  const lines = [`diagram: "1"`, `title: ${JSON.stringify(title)}`, "nodes:"];
  for (let i = 0; i < nodes; i++)
    lines.push(`  - { id: ${id(i)}, title: "Node ${i + 1}" }`);
  lines.push("edges:");
  for (let i = 1; i < nodes; i++)
    lines.push(`  - { from: ${id(i - 1)}, to: ${id(i)} }`);
  return `${lines.join("\n")}\n`;
}

const nearestRank = (sorted, p) =>
  sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];

/**
 * Per screen of `samples` (`{ screen, ms }`, failed rounds as `{ screen, error }`): rounds,
 * failures, p50, p95 and max in whole milliseconds (`null` without a timed round).
 */
export function summarizeRounds(samples) {
  const out = {};
  for (const sample of samples) {
    out[sample.screen] ??= { times: [], errors: [] };
    if (Number.isFinite(sample.ms)) out[sample.screen].times.push(sample.ms);
    else out[sample.screen].errors.push(String(sample.error ?? "no time"));
  }
  return Object.fromEntries(
    Object.entries(out).map(([screen, { times, errors }]) => {
      const sorted = [...times].sort((a, b) => a - b);
      const stat = (p) =>
        sorted.length ? Math.round(nearestRank(sorted, p)) : null;
      return [
        screen,
        {
          rounds: times.length,
          failed: errors.length,
          errors: errors.slice(0, 3),
          p50: stat(50),
          p95: stat(95),
          max: stat(100),
        },
      ];
    }),
  );
}

/** The failures of a summary against `budgets`: a failed round, a missing screen or a slow p95. */
export function browserFindings(summary, budgets = BROWSER_BUDGETS) {
  const failures = [];
  for (const screen of Object.keys(budgets)) {
    if (screen === "status") continue;
    const s = summary[screen];
    if (!s || !s.rounds) {
      failures.push(`${screen}: no round was timed`);
      continue;
    }
    if (s.failed) failures.push(`${screen}: ${s.failed} round(s) failed`);
    if (s.p95 > budgets[screen])
      failures.push(`${screen}: p95 ${s.p95} ms is over ${budgets[screen]} ms`);
  }
  return failures;
}
