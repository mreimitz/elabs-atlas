// DG-285 (RS-24 A17): a diagram that cannot be shown says which of three things happened.
// Unknown and unreadable share one sanitized 404 (concealment policy), so "missing" never
// claims which; a 403 means access was taken away; anything else may pass and alone offers
// Try again. It would fail if every error collapsed into the one "could not be opened" panel
// (the state before this change) or if missing/denied offered a retry that cannot help.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const m = (
  await runnerImport(`${root}scripts/tests/helpers/open-failure-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const err = (status, code) => new m.ManagedApiError(status, code, "x");

test("A17: errors map to missing, denied or failed", () => {
  assert.equal(m.openFailureOf(err(404, "not-found")), "missing");
  assert.equal(m.openFailureOf(err(404, "gone")), "missing", "any 404");
  assert.equal(m.openFailureOf(err(403, "forbidden")), "denied");
  for (const code of [
    "directory-sign-in-required",
    "consent-required",
    "csrf-invalid",
  ])
    assert.equal(
      m.openFailureOf(err(403, code)),
      "failed",
      `${code} is recoverable, not a revoked access`,
    );
  assert.equal(m.openFailureOf(err(500, "internal")), "failed");
  assert.equal(m.openFailureOf(err(503, "service-unavailable")), "failed");
  assert.equal(m.openFailureOf(new Error("boom")), "failed");
  assert.equal(m.openFailureOf(undefined), "failed");
});

const render = (failure, kind) =>
  m.renderToStaticMarkup(
    m.createElement(m.OpenFailurePanel, {
      failure,
      labels: kind ? m.documentLabels(kind) : m.DOCUMENT_LABELS,
      message: "The server did not answer.",
      onRetry() {},
      onHome() {},
    }),
  );

test("A17: each state has its own title, sentence and actions", () => {
  const missing = render("missing");
  const denied = render("denied");
  const failed = render("failed");
  assert.match(missing, /data-open-failure="missing"/);
  assert.match(missing, /This diagram is not available/);
  assert.match(missing, /you may not have access to it/);
  assert.doesNotMatch(missing, /Try again/, "a retry cannot bring it back");
  assert.match(missing, /Open Home/);
  assert.doesNotMatch(missing, /could not be opened/);

  assert.match(denied, /data-open-failure="denied"/);
  assert.match(denied, /You no longer have access to this diagram/);
  assert.match(denied, /Ask its owner or a folder owner/);
  assert.doesNotMatch(denied, /Try again/);
  assert.match(denied, /Open Home/);

  assert.match(failed, /data-open-failure="failed"/);
  assert.match(failed, /This diagram could not be opened/);
  assert.match(failed, /The server did not answer\./, "the failure's sentence");
  assert.match(failed, /Try again/);
  assert.match(failed, /Open Home/);

  const titles = [missing, denied, failed].map(
    (html) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1],
  );
  assert.equal(new Set(titles).size, 3, "three distinct headings");
});

test("A17: the other kinds name themselves", () => {
  assert.match(render("missing", "doc"), /This document is not available/);
  assert.match(
    render("denied", "doc"),
    /You no longer have access to this document/,
  );
});
