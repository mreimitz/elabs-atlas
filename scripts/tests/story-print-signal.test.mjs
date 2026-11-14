/**
 * DG-226: the print page's render signal (`src/story-player/print/render-signal.ts`). The
 * service reads `renderError` from the page, so it carries a short code, never a server's message.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { renderErrorCode } = (
  await runnerImport(`${root}src/story-player/print/render-signal.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("renderError is a short code, never the server's message", () => {
  const refused = Object.assign(new Error("Story 1234 of Alice is private"), {
    status: 403,
  });
  assert.equal(renderErrorCode(refused), "http-403");
  assert.equal(
    renderErrorCode(Object.assign(new Error("db down"), { status: 503 })),
    "http-503",
  );
  assert.equal(renderErrorCode(new TypeError("Failed to fetch")), "network");
  assert.equal(renderErrorCode(new Error("secret detail")), "failed");
  assert.equal(renderErrorCode("text"), "failed");
  assert.equal(renderErrorCode(null), "failed");
});
