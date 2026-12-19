/**
 * DG-294 "Used by": the typed client call and strict guard for
 * `GET /api/v1/stories/{documentId}/consumers` (`getStoryConsumers`). The fixture is first
 * checked against the contract, so the guard and the contract cannot drift apart; then the
 * client reads it through a scripted fetch (no CSRF, no If-Match, never cached), refuses a shape
 * the contract refuses as `invalid-response`, keeps a refusal's code, and refuses a malformed
 * identifier before any request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { parseStoryConsumers } = await load("src/managed/guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");

const STORY = uuid(7101);
const CONSUMER = uuid(7102);
const ANSWER = () => ({
  items: [
    {
      documentId: CONSUMER,
      title: "Pitch A",
      instanceCount: 2,
      exits: ["deep", "done"],
      sections: [
        { sectionId: "sec-brief", instanceCount: 2, exits: ["deep", "done"] },
      ],
    },
  ],
  unreadable: 1,
  capped: false,
});
const json = (body) => () => respond(200, body);
const validate = managedValidator("StoryConsumers");

test("the fixture is the contract's shape and the guard returns it unchanged", () => {
  assert.equal(validate(ANSWER()), true, JSON.stringify(validate.errors));
  assert.deepEqual(parseStoryConsumers(ANSWER()), ANSWER());
  assert.deepEqual(
    parseStoryConsumers({ items: [], unreadable: 0, capped: true }),
    {
      items: [],
      unreadable: 0,
      capped: true,
    },
  );
});

test("the guard refuses what the contract refuses", () => {
  const bad = [
    ["an extra key", { ...ANSWER(), extra: 1 }],
    ["a missing count", { items: [], capped: false }],
    ["a negative unreadable", { ...ANSWER(), unreadable: -1 }],
    [
      "a section used zero times",
      {
        ...ANSWER(),
        items: [
          {
            ...ANSWER().items[0],
            sections: [{ sectionId: "sec-brief", instanceCount: 0, exits: [] }],
          },
        ],
      },
    ],
    [
      "an exit that is not a name",
      { ...ANSWER(), items: [{ ...ANSWER().items[0], exits: ["Deep exit"] }] },
    ],
    [
      "a story id that is not a uuid",
      { ...ANSWER(), items: [{ ...ANSWER().items[0], documentId: "x" }] },
    ],
  ];
  for (const [message, body] of bad) {
    assert.equal(validate(body), false, `contract: ${message}`);
    assert.throws(() => parseStoryConsumers(body), undefined, message);
  }
});

test("the client reads the consumers without CSRF or If-Match, never cached", async () => {
  const { fetcher, calls } = scriptedFetch({
    [`GET /api/v1/stories/${STORY}/consumers`]: json(ANSWER()),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.getStoryConsumers(STORY), ANSWER());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get("X-CSRF-Token"), null);
  assert.equal(calls[0].headers.get("If-Match"), null);
  assert.equal(calls[0].body, null);
  assert.equal(calls[0].init.cache, "no-store");
});

test("a wrong shape is invalid-response, a refusal keeps its code, a bad id asks nothing", async () => {
  const other = uuid(7103);
  const { fetcher, calls } = scriptedFetch({
    [`GET /api/v1/stories/${STORY}/consumers`]: json({
      ...ANSWER(),
      capped: "no",
    }),
    [`GET /api/v1/stories/${other}/consumers`]: () =>
      respond(403, {
        error:
          "Only a person who may edit this story sees which stories use its sections.",
        code: "forbidden",
        requestId: "r",
      }),
  });
  const client = createManagedClient(fetcher);
  await assert.rejects(client.getStoryConsumers(STORY), {
    code: "invalid-response",
  });
  await assert.rejects(client.getStoryConsumers(other), {
    status: 403,
    code: "forbidden",
  });
  const before = calls.length;
  await assert.rejects(client.getStoryConsumers("../admin"), {
    code: "invalid-request",
  });
  assert.equal(calls.length, before);
});
