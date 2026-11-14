// Shared detector for weakened tests, used by warn-test-weakening.mjs (one edit at a time)
// and by the next-wp reviewer's test-audit.mjs (a whole branch diff).
//
// "Test file" here means the unit tests (scripts/tests/, *.test.*), the browser tests
// (tests/), the hosted walk (scripts/tests/managed-e2e-*.mjs) and the tooling tests under
// .claude/. Fixtures are data, not tests, and are left out.

const TEST_PATH =
  /(^|\/)(tests?|__tests__)\/|\.test\.[cm]?[jt]sx?$|(^|\/)scripts\/integration\//;
const FIXTURE_PATH = /(^|\/)fixtures?\//;
const WALK_PATH = /(^|\/)scripts\/tests\/managed-e2e-[^/]*\.mjs$/;

// node:assert, Playwright's expect, the walk's check()/verify() helpers, and t.assert.
const ASSERTION =
  /\bassert(?:\.[A-Za-z]+)*\s*\(|\bexpect(?:\.[A-Za-z]+)?\s*\(|(?<![.\w])(?:check|verify)\s*\(|\bt\.assert\b/g;
// Skipping or focusing a test: it.skip(, describe.only(, test.todo(, { skip: true }, { only: true }.
const SKIP_OR_ONLY =
  /\b(?:it|test|describe|suite)\.(?:skip|only|todo)\s*\(|\{[^}]*\b(?:skip|only|todo)\s*:\s*(?:true|['"`])/g;
const TIMEOUT =
  /\b(?:timeout|waitForTimeout|setTimeout|TIMEOUT_MS|timeoutMs)\b\s*[:=(]?\s*(?:\(|[^\d\n]{0,40}?)(\d[\d_]*)/g;
const TOLERANCE =
  /\b(?:toleran\w*|epsilon|threshold|maxDiff\w*|slack|allowance|retries|maxRetries)\b\s*[:=]\s*(\d[\d_.]*)/gi;

export function isTestFile(file) {
  const rel = String(file).replaceAll("\\", "/");
  return TEST_PATH.test(rel) && !FIXTURE_PATH.test(rel);
}

export function isWalkFile(file) {
  return WALK_PATH.test(String(file).replaceAll("\\", "/"));
}

// Comments do not assert anything; drop them before counting.
function code(text) {
  return String(text ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

export function countAssertions(text) {
  return code(text).match(ASSERTION)?.length ?? 0;
}

export function countSkips(text) {
  return code(text).match(SKIP_OR_ONLY)?.length ?? 0;
}

function numbers(text, pattern) {
  return [...code(text).matchAll(pattern)].map((match) =>
    Number(match[1].replaceAll("_", "")),
  );
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

// Compare the text before and after a change. Returns plain-language findings, empty when
// the change does not weaken anything this detector can see.
export function weakenings(before, after) {
  const findings = [];
  const assertionsBefore = countAssertions(before);
  const assertionsAfter = countAssertions(after);
  if (assertionsAfter < assertionsBefore)
    findings.push(
      `assertions drop from ${assertionsBefore} to ${assertionsAfter}`,
    );
  const skipsBefore = countSkips(before);
  const skipsAfter = countSkips(after);
  if (skipsAfter > skipsBefore)
    findings.push(
      `skip/only/todo markers rise from ${skipsBefore} to ${skipsAfter}`,
    );
  for (const [label, pattern] of [
    ["timeouts", TIMEOUT],
    ["tolerances or retries", TOLERANCE],
  ]) {
    const old = numbers(before, pattern);
    const next = numbers(after, pattern);
    // A brand-new timeout is not a widened one; only compare values that existed before.
    if (!next.length || !old.length) continue;
    if (
      Math.max(...next) > Math.max(...old) ||
      (next.length <= old.length && sum(next) > sum(old))
    )
      findings.push(`${label} widen (${old.join(", ")} -> ${next.join(", ")})`);
  }
  return findings;
}
