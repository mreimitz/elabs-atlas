// DG-295: the hosted client call for a story's readiness report
// (src/managed/story-readiness-client.ts): the request it sends, the answer it accepts, and the
// contract's errors for a refusal, a lost connection and a body that is not a StoryReadiness.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { getStoryReadiness, parseStoryReadiness } = (
  await runnerImport(`${root}src/managed/story-readiness-client.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const STORY = "7c0d5e3a-1f2b-4c3d-8e9f-0a1b2c3d4e5f";

const ANSWER = {
  story: STORY,
  title: "Readiness",
  revisionId: "5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9",
  view: "revision-live",
  checkedAt: "2026-11-07T10:00:00.000Z",
  scope: "this-device",
  ready: false,
  routes: [
    {
      id: "rt-main",
      title: "Main",
      default: true,
      ready: false,
      problems: [
        {
          class: "restricted",
          cause: "restricted",
          stop: 2,
          position: 2,
          blocking: true,
          fix: "Ask its owner for access, or remove the scene.",
        },
        {
          class: "source-changed",
          cause: "republished",
          stop: 5,
          position: null,
          sceneId: "in-lib",
          source: "2b4d6f80-9a1c-4e3f-8b5d-7c9e1f2a3b4c",
          blocking: false,
          fix: "Open source to see what changed, then Preview my story.",
        },
      ],
    },
  ],
  notChecked: ["network-reach"],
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

test("asks for the story's readiness, same-origin and uncached", async () => {
  const calls = [];
  const answer = await getStoryReadiness(
    STORY,
    null,
    undefined,
    fetcher(200, ANSWER, calls),
  );
  assert.deepEqual(answer, ANSWER);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `/api/v1/stories/${STORY}/readiness`);
  assert.equal(calls[0].init.method ?? "GET", "GET");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.cache, "no-store");
});

test("names the view it checks and escapes the story id", async () => {
  const calls = [];
  await getStoryReadiness(
    "a/b",
    "revision-live",
    undefined,
    fetcher(200, ANSWER, calls),
  );
  assert.equal(
    calls[0].url,
    "/api/v1/stories/a%2Fb/readiness?view=revision-live",
  );
});

test("keeps a class the client does not know yet", () => {
  const later = structuredClone(ANSWER);
  later.routes[0].problems[1].class = "added-later";
  assert.equal(
    parseStoryReadiness(later).routes[0].problems[1].class,
    "added-later",
  );
});

test("a restricted row carrying a scene id is not a StoryReadiness", () => {
  const leaking = structuredClone(ANSWER);
  leaking.routes[0].problems[0].sceneId = "sc-secret";
  assert.equal(parseStoryReadiness(leaking), null);
});

test("a body that is not a StoryReadiness is invalid-response", async () => {
  await assert.rejects(
    getStoryReadiness(
      STORY,
      null,
      undefined,
      fetcher(200, { ...ANSWER, routes: null }),
    ),
    (error) => error.code === "invalid-response" && error.status === 503,
  );
  assert.equal(parseStoryReadiness([]), null);
  const badRow = structuredClone(ANSWER);
  badRow.routes[0].problems[0].stop = "2";
  assert.equal(parseStoryReadiness(badRow), null);
});

test("a refusal is the contract's error with the server's code and words", async () => {
  await assert.rejects(
    getStoryReadiness(
      STORY,
      null,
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

test("a lost connection is the network error; an abort stays an abort", async () => {
  await assert.rejects(
    getStoryReadiness(STORY, null, undefined, () =>
      Promise.reject(new TypeError("Failed to fetch")),
    ),
    (error) => error.code === "network" && error.status === 0,
  );
  const abort = new DOMException("Aborted", "AbortError");
  await assert.rejects(
    getStoryReadiness(STORY, null, undefined, () => Promise.reject(abort)),
    (error) => error === abort,
  );
});
