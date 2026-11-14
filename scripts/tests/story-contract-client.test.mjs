// DG-225: the hosted client call for a story's template contract
// (src/managed/story-contract-client.ts): the query it sends, the answer it accepts, and the
// contract's errors for a refusal, a lost connection and a body that is not a StoryContract.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { getStoryContract, parseStoryContract } = (
  await runnerImport(`${root}src/managed/story-contract-client.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const ANSWER = {
  template: "corporate",
  version: "1.2.0",
  publicationId: "6f1c1d4e-2b1a-4a8e-9d0e-5a3f2c1b0a99",
  documentId: "0d5b8f3a-7c2e-4f61-8a9b-1c2d3e4f5a6b",
  contract: { layouts: {} },
};

function fetcher(status, body, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return new Response(body === undefined ? "" : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

test("asks for the named template and version, same-origin and uncached", async () => {
  const calls = [];
  const answer = await getStoryContract(
    { template: "corporate", version: "1.2.0" },
    undefined,
    fetcher(200, ANSWER, calls),
  );
  assert.deepEqual(answer, ANSWER);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "/api/v1/story-contract?template=corporate&version=1.2.0",
  );
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.cache, "no-store");
});

test("DG-324: the answer's resolved theme arrives as the story's content theme", async () => {
  const effective = { name: "event", tokens: {}, brand: {} };
  const answer = await getStoryContract(
    { template: "corporate", version: null },
    undefined,
    fetcher(200, { ...ANSWER, theme: { effective } }, []),
  );
  assert.deepEqual(answer.contentTheme, effective);
  const none = await getStoryContract(
    { template: "corporate", version: null },
    undefined,
    fetcher(200, { ...ANSWER, theme: null }, []),
  );
  assert.equal("contentTheme" in none, false);
});

test("leaves the version out when the story names none", async () => {
  const calls = [];
  await getStoryContract(
    { template: "corporate", version: null },
    undefined,
    fetcher(200, ANSWER, calls),
  );
  assert.equal(calls[0].url, "/api/v1/story-contract?template=corporate");
});

test("a refusal is the contract's error with the server's code and words", async () => {
  await assert.rejects(
    getStoryContract(
      { template: "corporate", version: null },
      undefined,
      fetcher(404, {
        error: "Not found.",
        code: "not-found",
        requestId: "req-1",
      }),
    ),
    (error) =>
      error.name === "ManagedApiError" &&
      error.status === 404 &&
      error.code === "not-found" &&
      error.message === "Not found." &&
      error.requestId === "req-1",
  );
});

test("a body that is not a StoryContract is invalid-response", async () => {
  await assert.rejects(
    getStoryContract(
      { template: "corporate", version: null },
      undefined,
      fetcher(200, { ...ANSWER, contract: null }),
    ),
    (error) => error.code === "invalid-response" && error.status === 503,
  );
  assert.equal(parseStoryContract([]), null);
  assert.equal(parseStoryContract({ ...ANSWER, publicationId: "" }), null);
});

test("a lost connection is the network error; an abort stays an abort", async () => {
  await assert.rejects(
    getStoryContract({ template: "corporate", version: null }, undefined, () =>
      Promise.reject(new TypeError("Failed to fetch")),
    ),
    (error) => error.code === "network" && error.status === 0,
  );
  const abort = new DOMException("Aborted", "AbortError");
  await assert.rejects(
    getStoryContract({ template: "corporate", version: null }, undefined, () =>
      Promise.reject(abort),
    ),
    (error) => error === abort,
  );
});
