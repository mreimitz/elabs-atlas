/**
 * DG-294 (RS-26 study 3, S22) without a database: the section interface diff an approval
 * checks, the linked instances of a consuming story, the 422 sentence of a refused
 * approval, and the "Used by" route's transport. The policy-checked consumer scan, the approval
 * refusal and the inbox entries are covered by the DB suite managed-story-consumers; the
 * exitAliases grammar and the resolver's alias mapping by story-exit-aliases.test.mjs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  breaks,
  interfaceChanges,
  linkedInstances,
  sectionRefusal,
} from "../../server/managed/story-consumers.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  storyConsumersAdapter,
  storyConsumerRoutes,
} from "../../server/managed/routes/story-consumers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (name) =>
  readFileSync(`${root}tests/fixtures/stories/${name}`, "utf8");
const LIB = read("linked-section-library.md");
const ALIAS = read("compat/linked-section-library-v2-alias.md");
const REMOVED = read("compat/linked-section-library-v2-exit-removed.md");
const RENAMED = read("compat/linked-section-library-v2-renamed.md");
const ADDITIVE = read("compat/linked-section-library-v2-additive.md");
const SOURCE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

const compiled = (text) => compileStory(text, parsePresentation(text).slides);
const errors = (text) =>
  compiled(text).diagnostics.filter((d) => d.severity === "error");

/** A host linking `se-gov` of SOURCE twice, mapping `done` (and optionally `deep`). */
const host = ({ exits = "done: s-close", inputs = "" } = {}) => `---
kind: customer-pitch
template: corporate
title: Host
story:
  sections:
    - link: ws/${SOURCE}#se-gov
      id: in-first
      exits: { ${exits} }${inputs ? `\n      inputs: { ${inputs} }` : ""}
    - link: ws/${SOURCE}#se-gov
      id: in-recap
      exits: {}
    - link: ws/${OTHER}#se-gov
      id: in-other
      exits: { done: s-close }
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-first, s-close, in-recap, in-other]
---

--- {#s-open}
# Open

--- {#s-close}
# Close
`;

test("interface diff: removed exits and sections break, an alias or an addition does not", () => {
  assert.deepEqual(interfaceChanges(LIB, ADDITIVE), []);
  assert.deepEqual(interfaceChanges(LIB, ALIAS), []);
  assert.deepEqual(interfaceChanges(LIB, REMOVED), [
    { code: "exit-removed", section: "se-gov", name: "done" },
  ]);
  assert.deepEqual(interfaceChanges(LIB, RENAMED), [
    { code: "section-removed", section: "se-gov" },
  ]);
  // Dropping the alias later removes the old name again.
  assert.deepEqual(
    interfaceChanges(ALIAS, ALIAS.replace("done: finished", "")),
    [{ code: "exit-removed", section: "se-gov", name: "done" }],
  );
  // Nothing to compare against: a first publication or an unreadable previous text.
  assert.deepEqual(interfaceChanges(null, REMOVED), []);
});

test("interface diff: inputs made required, removed or retyped", () => {
  const withInputs = (inputs) =>
    LIB.replace(
      "      exits: [done, deep]",
      `      exits: [done, deep]\n      inputs:\n${inputs}`,
    );
  const before = withInputs(
    "        - { name: customer, type: text }\n        - { name: logo, type: asset }\n",
  );
  assert.deepEqual(errors(before), []);
  const after = withInputs(
    "        - { name: customer, type: text, required: true }\n        - { name: logo, type: text }\n        - { name: region, type: text, required: true }\n",
  );
  assert.deepEqual(interfaceChanges(before, after), [
    { code: "input-required", section: "se-gov", name: "customer" },
    { code: "input-required", section: "se-gov", name: "region" },
    { code: "input-retyped", section: "se-gov", name: "logo" },
  ]);
  assert.deepEqual(interfaceChanges(before, LIB), [
    { code: "input-removed", section: "se-gov", name: "customer" },
    { code: "input-removed", section: "se-gov", name: "logo" },
  ]);
});

test("linked instances: only the source's, with mapped exits and set inputs; breaks() per instance", () => {
  const text = host({
    exits: "done: s-close, deep: s-open",
    inputs: "customer: Acme, logo: ''",
  });
  const instances = linkedInstances(text, SOURCE);
  assert.deepEqual(instances, [
    {
      id: "in-first",
      section: "se-gov",
      exits: ["done", "deep"],
      inputs: ["customer"],
    },
    { id: "in-recap", section: "se-gov", exits: [], inputs: [] },
  ]);
  const [first, recap] = instances;
  const exit = { code: "exit-removed", section: "se-gov", name: "done" };
  assert.equal(breaks(exit, first), true);
  assert.equal(breaks(exit, recap), false);
  assert.equal(breaks({ ...exit, section: "se-other" }, first), false);
  assert.equal(
    breaks({ code: "section-removed", section: "se-gov" }, recap),
    true,
  );
  const required = {
    code: "input-required",
    section: "se-gov",
    name: "customer",
  };
  assert.equal(breaks(required, first), false);
  assert.equal(breaks(required, recap), true);
  const removed = {
    code: "input-removed",
    section: "se-gov",
    name: "customer",
  };
  assert.equal(breaks(removed, first), true);
  assert.equal(breaks(removed, recap), false);
  assert.deepEqual(linkedInstances("not a story", SOURCE), []);
});

test("a refused approval is 422 validation-failed naming readable stories only, ids checked, control characters removed", () => {
  const mapped = writeError(
    sectionRefusal({
      problems: [
        { code: "exit-removed", section: "se-gov", name: "done" },
        { code: "exit-removed", section: "se-gov", name: "Bad Id\n" },
        { code: "made-up", section: "se-gov" },
      ],
      consumers: ["Pitch\u0007 A", 42, "x".repeat(300)],
      others: 2,
    }),
  );
  const { status, code, message } = publicError(mapped);
  assert.equal(status, 422);
  assert.equal(code, "validation-failed");
  assert.match(message, /exit done of section se-gov is removed/);
  assert.doesNotMatch(message, /Bad Id|made-up/);
  assert.ok(!message.includes("\u0007"));
  assert.ok(message.includes('"Pitch  A"'));
  assert.match(message, /"x{200}"/);
  assert.doesNotMatch(message, /x{201}/);
  assert.match(message, /2 other stories/);
  assert.match(message, /exitAliases/);
  assert.match(message, /draft is kept/);
  assert.ok([...message].length <= 2000);
  const one = publicError(
    writeError(sectionRefusal({ problems: [], consumers: [], others: 1 })),
  );
  assert.match(one.message, /Used by: 1 other story\./);
});

// --- GET /api/v1/stories/{documentId}/consumers -------------------------------------------

const SESSION = "S".repeat(43);
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const story = randomUUID();

function fakes(fail) {
  const calls = [];
  const identity = {
    authenticate: async ({ sessionToken }) => {
      if (sessionToken !== SESSION)
        throw new IdentityError("authentication-required");
      return actor;
    },
  };
  const storyConsumers = storyConsumersAdapter({
    consumers: {
      consumers: async (input) => {
        calls.push(input);
        if (fail) throw fail;
        return { items: [], unreadable: 1, capped: false };
      },
    },
  });
  return { calls, dependencies: { identity, storyConsumers } };
}

async function running(t, dependencies) {
  const match = compileRoutes([storyConsumerRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route) return fail(418, "unmatched", "No route.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function get(port, path, { session = true } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: session ? { Cookie: `__Host-atlas_session=${SESSION}` } : {},
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}
const url = (id = story, query = "") =>
  `/api/v1/stories/${id}/consumers${query}`;

test("the Used by route: the caller's consumers, no-store; no query keys", async (t) => {
  const { calls, dependencies } = fakes();
  const port = await running(t, dependencies);
  const ok = await get(port, url());
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.deepEqual(ok.json, { items: [], unreadable: 1, capped: false });
  assert.deepEqual(calls, [{ actor, documentId: story }]);
  assert.equal((await get(port, url(story, "?x=1"))).status, 400);
  assert.equal((await get(port, url("not-a-uuid"))).status, 400);
  assert.equal((await get(port, url(), { session: false })).status, 401);
  assert.equal(calls.length, 1);
});

test("the Used by route: forbidden 403, not-found 404, capacity 429, no service 503", async (t) => {
  for (const [error, status, code] of [
    [new StoreError("forbidden"), 403, "forbidden"],
    [new StoreError("not-found"), 404, "not-found"],
    [new StoreError("capacity-exceeded"), 429, "capacity-exceeded"],
    [new Error("boom"), 503, "service-unavailable"],
  ]) {
    const port = await running(t, fakes(error).dependencies);
    const res = await get(port, url());
    assert.equal(res.status, status, String(error.message));
    assert.equal(res.json.code, code);
  }
  const port = await running(t, { identity: fakes().dependencies.identity });
  assert.equal((await get(port, url())).status, 503);
  assert.throws(() => storyConsumersAdapter({}), /require the story consumers/);
});
