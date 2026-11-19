/**
 * DG-360 (owner decision 2026-11-19, "Rename everywhere"): a title edited on the story page also
 * renames the story in the library. The rename waits for the editor's save, tries once more when
 * a save moved the document's ETag in between, and reports a refusal instead of throwing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { renameStoryInLibrary } = await load(
  "src/managed/story-library-title.ts",
);
const { ManagedApiError } = await load("src/managed/client.ts");

function fake({ refusals = [] } = {}) {
  const calls = [];
  let tag = 1;
  const queue = [...refusals];
  return {
    calls,
    deps: {
      client: {
        async getDocument(id) {
          calls.push(`get ${id}`);
          return { value: { id }, etag: `"e${tag}"` };
        },
        async renameDocument(id, etag, title) {
          calls.push(`rename ${id} ${etag} ${title}`);
          const refusal = queue.shift();
          if (refusal) {
            tag += 1;
            throw refusal;
          }
          tag += 1;
          return { value: { id, title }, etag: `"e${tag}"` };
        },
      },
      async settle() {
        calls.push("settle");
      },
      applied(document, etag) {
        calls.push(`applied ${document.title} ${etag}`);
      },
      async refresh() {
        calls.push("refresh");
      },
    },
  };
}

test("the library rename waits for the editor's save, then renames and shows the new name", async () => {
  const { calls, deps } = fake();
  assert.equal(
    await renameStoryInLibrary(deps, "doc-1", "  Renamed on the page "),
    true,
  );
  assert.deepEqual(calls, [
    "settle",
    "get doc-1",
    'rename doc-1 "e1" Renamed on the page',
    'applied Renamed on the page "e2"',
    "refresh",
  ]);
});

test("a save that moved the ETag in between gets one more try with the fresh tag", async () => {
  const { calls, deps } = fake({
    refusals: [new ManagedApiError(412, "precondition-failed", "moved")],
  });
  assert.equal(await renameStoryInLibrary(deps, "doc-1", "New name"), true);
  assert.deepEqual(calls, [
    "settle",
    "get doc-1",
    'rename doc-1 "e1" New name',
    "settle",
    "get doc-1",
    'rename doc-1 "e2" New name',
    'applied New name "e3"',
    "refresh",
  ]);
});

test("a refusal (or a second conflict) reports false and changes nothing on screen", async () => {
  const forbidden = fake({
    refusals: [new ManagedApiError(403, "forbidden", "no")],
  });
  assert.equal(
    await renameStoryInLibrary(forbidden.deps, "doc-1", "Name"),
    false,
  );
  assert.ok(!forbidden.calls.some((call) => call.startsWith("applied")));
  const twice = fake({
    refusals: [
      new ManagedApiError(412, "precondition-failed", "moved"),
      new ManagedApiError(412, "precondition-failed", "moved"),
    ],
  });
  assert.equal(await renameStoryInLibrary(twice.deps, "doc-1", "Name"), false);
  assert.equal(
    twice.calls.filter((call) => call.startsWith("rename")).length,
    2,
  );
  assert.equal(await renameStoryInLibrary(fake().deps, "doc-1", "   "), false);
});
