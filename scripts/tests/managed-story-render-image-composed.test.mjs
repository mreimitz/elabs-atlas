/**
 * DG-227 story verb render image links through the composed services (owner decisions 2026-11-07,
 * "short-lived link" and "a link also opens with the person's API key"). Everything between the
 * fakes is what `composeManagedServices` wires: the MCP story verb render tool, the story export
 * service and its kept route renders, the render grants, the render service client (against a
 * stub service over HTTP), the link service and the render-image route with its key admission.
 * The fakes are the store-backed read, history, story resolution and contract services, the
 * browser session and the API-key lookup. This file imports only modules that predate the link,
 * so without it every assertion below fails on an answer, not on a missing import.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import { classifyMessage } from "../../server/managed/mcp/protocol.mjs";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const fixture = JSON.parse(
  await readFile(
    new URL(
      "../../tests/fixtures/story-player/print-plan-parity.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const STORY = fixture.manifest.story;
const HEAD = fixture.manifest.revisionId;
const NEW_HEAD = "44444444-4444-4444-8444-444444444444";
const TENANT = configInput.tenantId;
const OTHER_TENANT = "55555555-5555-4555-8555-555555555555";
const HOST = "atlas.example.test";
const SLIDES = ["s-open", "lib/s-a", "s-end"];
const CURSOR_KEYS = `k1:${"A".repeat(43)}`;
const PEPPER = Buffer.alloc(32, 7).toString("base64url");
const RENDER_TOKEN = "t".repeat(24) + "-render-token-0123456789";
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NOT_FOUND = { status: 404, code: "not-found", error: "Not found." };
const secretOf = (name) => `atlas_${name.padEnd(64, "x").slice(0, 64)}`;

/** One person: the actor of their personal API key and of their browser session. */
function person(name, now) {
  const base = {
    id: randomUUID(),
    tenantId: TENANT,
    objectId: randomUUID(),
    displayName: name,
    identityVersion: "1",
    verifiedAt: now - 1,
    expiresAt: now + 3_600_000,
    writableUntil: now + 3_600_000,
    eligible: true,
    complete: true,
    groupIds: [],
  };
  return {
    name,
    secret: secretOf(name),
    key: {
      ...base,
      sessionId: randomUUID(),
      sessionVersion: "1",
      credential: "api-key",
    },
    session: { ...base, sessionId: randomUUID(), sessionVersion: "1" },
  };
}

/** A render service speaking protocol v1: one measure or one png job per call. */
async function renderStub(t) {
  const jobs = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const job = JSON.parse(body || "{}");
      jobs.push(job);
      const base = {
        contractVersion: 1,
        jobId: job.jobId,
        kind: job.kind,
        rendererVersion: "stub-1",
        timings: { totalMs: 1 },
      };
      const answer =
        job.kind === "measure"
          ? { ...base, diagnostics: [] }
          : {
              ...base,
              pages: fixture.pages.map((page, index) => ({
                index,
                scene: page.key,
                kind: page.kind,
                pngBase64: pngOf(jobs.length, index).toString("base64"),
                width: job.width,
                height: Math.round((job.width * 9) / 16),
              })),
            };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  return { url: `http://127.0.0.1:${server.address().port}`, jobs };
}
const pngOf = (job, index) =>
  Buffer.concat([PNG_MAGIC, Buffer.from(`job-${job}-page-${index}`)]);

const service = (methods, overrides = {}) => ({
  ...Object.fromEntries(
    methods.map((name) => [
      name,
      async () => {
        throw new Error(`${name} is not used`);
      },
    ]),
  ),
  ...overrides,
});

/** The composed world; `state` moves the clock, the story's head and who may read it. */
async function world(t, { mcpEnabled = true, mcpRateLimit } = {}) {
  const now = Date.now();
  const state = {
    offset: 0,
    head: HEAD,
    revoked: new Set(),
    keys: new Map(),
    sessions: new Map(),
    // The error the next manifest reads throw (a 422 or 429 cause), and
    // whether the person's credential ended between admission and the read.
    manifestError: null,
    credentialEnded: false,
  };
  const clock = () => now + state.offset;
  const logs = [];
  const readable = (actor) => !state.revoked.has(actor.objectId);
  const render = await renderStub(t);
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: CURSOR_KEYS,
      apiKeyPepper: PEPPER,
      mcpEnabled,
      renderService: { url: render.url, token: RENDER_TOKEN },
    },
    clock,
    logger: (entry) => logs.push(entry),
    seams: {
      ...(mcpRateLimit ? { mcpRateLimit } : {}),
      store: {
        ready: async () => true,
        read: async () => {
          throw new Error("not used");
        },
        transaction: async () => {
          throw new Error("not used");
        },
        close: async () => {},
      },
      createReadServices: () =>
        service(
          [
            "session",
            "scan",
            "folder",
            "authoringDocument",
            "revisionSnapshot",
            "revisionAuthors",
            "personal",
            "shared",
            "public",
            "review",
            "publication",
            "publishedDocument",
            "publicationSnapshot",
            "search",
          ],
          {
            authoringDocument: async ({ actor, documentId }) => {
              if (state.credentialEnded)
                throw new StoreError("authentication-required");
              // As read-services.mjs refuses: its own StoreError subclass.
              if (documentId !== STORY || !readable(actor))
                throw new ManagedReadError("not-found");
              return {
                id: STORY,
                kind: "story",
                title: "Pitch",
                version: "1",
                headRevisionId: state.head,
              };
            },
            revisionAuthors: async ({ revisionIds }) =>
              revisionIds.map(() => ({ kind: "user", displayName: "Alice" })),
          },
        ),
      createHistoryServices: () =>
        service(["scan", "revision", "revisionWithAuthor", "compare"], {
          // DG-337: the revision route reads the revision with its author.
          revisionWithAuthor: async ({ actor, documentId, revisionId }) => {
            if (documentId !== STORY || !readable(actor))
              throw new StoreError("not-found");
            if (revisionId !== HEAD && revisionId !== state.head)
              throw new StoreError("not-found");
            return {
              id: revisionId,
              yaml: "---\nkind: story\n---\n",
              author: { kind: "user", displayName: "Alice" },
            };
          },
        }),
      createStoryResolution: () => ({
        manifest: async ({ actor, documentId }) => {
          if (state.manifestError) throw state.manifestError;
          if (documentId !== STORY || !readable(actor))
            throw new StoreError("not-found");
          return {
            ...structuredClone(fixture.manifest),
            revisionId: state.head,
          };
        },
      }),
      // DG-575: a render asks what the story's slides place. Nothing here, for who may read it.
      createDocumentResolution: () =>
        service(
          ["revisionReferences", "publicationReferences", "proposalStalePins"],
          {
            slideReferences: async ({ actor }) => {
              if (!readable(actor)) throw new StoreError("not-found");
              return [];
            },
          },
        ),
      createPresentationContractServices: () => ({
        contract: async () => {
          throw new StoreError("not-found");
        },
      }),
      createApiKeyAuthentication: () => ({
        authenticateApiKey: async () => {
          throw new IdentityError("authentication-required");
        },
      }),
    },
  });
  const composedKeys = composed.dependencies.renderImageKeys;
  const people = {};
  const dir = await mkdtemp(join(tmpdir(), "atlas-story-render-composed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"), { recursive: true });
  await writeFile(join(dir, "dist", "index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist", ".atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      ...composed.dependencies,
      // The browser session: a cookie names a signed-in person.
      identity: {
        origin: configInput.origin,
        authenticate: async ({ sessionToken }) => {
          const who = people[sessionToken];
          if (!who) throw new IdentityError("authentication-required");
          return who.session;
        },
        authenticateUnsafe(input) {
          return unsafeThenAuthenticate(this, input);
        },
        assertUnsafe: async () => {},
        csrf: async () => ({ token: "c".repeat(43) }),
      },
      // The key lookup /mcp would do in the store (its policy gate needs a database); the
      // composed adapter's limiter, Origin rule and actor check stay as composed.
      ...(composedKeys
        ? {
            renderImageKeys: {
              ...composedKeys,
              authenticate: async (secret) => {
                const who = Object.values(people).find(
                  (entry) => entry.secret === secret,
                );
                if (!who || state.keys.get(secret) === "revoked")
                  throw new IdentityError("authentication-required");
                return who.key;
              },
            },
          }
        : {}),
    },
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;
  return {
    now,
    composed,
    state,
    logs,
    jobs: render.jobs,
    port,
    signIn(who) {
      people[who.name] = who;
    },
    async storyRender(actor, args = {}) {
      const response = await composed.dependencies.mcp.protocol.request(
        classifyMessage({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "story",
            arguments: { verb: "render", documentId: STORY, ...args },
          },
        }),
        {
          actor,
          requestId: randomUUID(),
          logger: () => {},
          bodyBytes: 256,
          era: "legacy",
          keep: () => {},
        },
      );
      assert.equal(response.error, undefined, JSON.stringify(response.error));
      assert.notEqual(response.result.isError, true, JSON.stringify(response));
      return (
        response.result.structuredContent ??
        JSON.parse(response.result.content[0].text)
      );
    },
    get: (path, headers = {}) => call(port, path, headers),
    refusals: () =>
      logs
        .filter((entry) => entry.event === "story-render-image-refused")
        .map((entry) => entry.reason),
  };
}

function call(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: { host: HOST, ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(bytes.toString("utf8"));
          } catch {
            /* not JSON */
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            bytes,
            json,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const cookie = (who) => ({ cookie: `__Host-atlas_session=${who.name}` });
const bearer = (who) => ({ authorization: `Bearer ${who.secret}` });
const target = (url) => {
  const parsed = new URL(url);
  assert.equal(parsed.origin, configInput.origin);
  return `${parsed.pathname}${parsed.search}`;
};
const publicPart = (response) => ({
  status: response.status,
  code: response.json?.code,
  error: response.json?.error,
});
/** The PNG the stub drew for `slideId` in its `job`-th job. */
const slidePng = (job, slideId) =>
  pngOf(
    job,
    fixture.pages.findIndex(
      (page) => page.key === slideId && page.kind === "slide",
    ),
  );

/** The genuine link still opens for its person: every refusal test's positive control. */
async function opens(w, url, who, credential = cookie) {
  assert.equal(typeof url, "string", "story verb render gave no imageUrl");
  const response = await w.get(target(url), credential(who));
  assert.equal(response.status, 200, JSON.stringify(response.json));
  assert.equal(response.headers["content-type"], "image/png");
  return response;
}

test("composition wires story verb render links and the render-image key admission", async (t) => {
  const w = await world(t);
  const { storyRenderImages, renderImageKeys, mcp } = w.composed.dependencies;
  assert.equal(typeof storyRenderImages?.render, "function");
  assert.equal(typeof storyRenderImages?.serve, "function");
  // DG-560: the chart's picture is composed over the same render service.
  const { chartRenderImages } = w.composed.dependencies;
  assert.equal(typeof chartRenderImages?.render, "function");
  assert.equal(typeof chartRenderImages?.serve, "function");
  // DG-343: and the diagram's, which diagram_render with picture true asks of it.
  const { diagramRenderImages } = w.composed.dependencies;
  assert.equal(typeof diagramRenderImages?.render, "function");
  assert.equal(typeof diagramRenderImages?.serve, "function");
  assert.ok(renderImageKeys, "no render-image key admission");
  assert.ok(Object.isFrozen(renderImageKeys));
  // The same authentication, actor check, Origin rule and limiter as /mcp.
  assert.equal(renderImageKeys.authenticate, mcp.authenticate);
  assert.equal(renderImageKeys.actorShaped, mcp.actorShaped);
  assert.equal(renderImageKeys.originAllowed, mcp.originAllowed);
  assert.equal(renderImageKeys.limiter, mcp.limiter);
  // Without hosted MCP there is no key admission (and no key is accepted).
  const off = await world(t, { mcpEnabled: false });
  assert.equal(
    typeof off.composed.dependencies.storyRenderImages?.serve,
    "function",
  );
  assert.equal(off.composed.dependencies.renderImageKeys, undefined);
});

test("a composed story verb render link serves the slide's PNG with the person's session or API key", async (t) => {
  const w = await world(t);
  const alice = person("alice", w.now);
  w.signIn(alice);
  const answer = await w.storyRender(alice.key);
  assert.deepEqual(
    answer.renders.map((render) => render.slideId),
    SLIDES,
  );
  // One measure job, then one PNG job of the head's route.
  assert.deepEqual(
    w.jobs.map((job) => job.kind),
    ["measure", "png"],
  );
  for (const render of answer.renders) {
    assert.equal(typeof render.imageUrl, "string");
    const url = new URL(render.imageUrl);
    assert.equal(url.pathname, `/api/v1/stories/${STORY}/render-image`);
    const token = url.searchParams.get("token");
    for (const plain of [
      STORY,
      render.slideId,
      alice.key.id,
      alice.key.objectId,
    ])
      assert.ok(!token.includes(plain), plain);
    const viaSession = await opens(w, render.imageUrl, alice);
    assert.deepEqual(viaSession.bytes, slidePng(2, render.slideId));
    assert.equal(viaSession.headers["cache-control"], "no-store");
    assert.equal(viaSession.headers["x-content-type-options"], "nosniff");
    assert.equal(
      viaSession.headers["content-security-policy"],
      "default-src 'none'; sandbox",
    );
    assert.equal(viaSession.headers["referrer-policy"], "no-referrer");
    assert.equal(
      viaSession.headers["cross-origin-resource-policy"],
      "same-origin",
    );
    assert.equal(
      viaSession.headers["content-disposition"],
      'inline; filename="slide.png"',
    );
    assert.equal(viaSession.headers["access-control-allow-origin"], undefined);
    const viaKey = await opens(w, render.imageUrl, alice, bearer);
    assert.deepEqual(viaKey.bytes, viaSession.bytes);
    assert.equal(viaKey.headers["www-authenticate"], undefined);
  }
  // Key requests count against the per-key /mcp limiter: the key got its bucket.
  assert.equal(w.composed.dependencies.mcp.limiter.size(), 1);
  assert.equal(
    w.composed.dependencies.mcp.limiter.inFlight(
      (await import("node:crypto"))
        .createHash("sha256")
        .update(alice.secret)
        .digest("hex"),
    ),
    0,
  );
  // Serving never renders.
  assert.equal(w.jobs.length, 2);
});

test("credentials: another person's key or session is the uniform 404, a bad key 401, two credentials 400", async (t) => {
  const w = await world(t);
  const alice = person("alice", w.now);
  const bob = person("bob", w.now);
  w.signIn(alice);
  w.signIn(bob);
  const [first] = (await w.storyRender(alice.key)).renders;
  await opens(w, first.imageUrl, alice);
  await opens(w, first.imageUrl, alice, bearer);

  for (const credential of [cookie, bearer]) {
    const other = await w.get(target(first.imageUrl), credential(bob));
    assert.deepEqual(publicPart(other), NOT_FOUND);
  }
  // A revoked, unknown or malformed key: 401 with the /mcp challenge.
  w.state.keys.set(bob.secret, "revoked");
  for (const authorization of [
    `Bearer ${bob.secret}`,
    `Bearer ${secretOf("nobody")}`,
    "Bearer not-a-key",
    "Basic abc",
  ]) {
    const refused = await w.get(target(first.imageUrl), { authorization });
    assert.equal(refused.status, 401, authorization);
    assert.equal(refused.json.code, "authentication-required");
    assert.equal(refused.headers["www-authenticate"], 'Bearer realm="atlas"');
  }
  // A session cookie and a key together.
  const both = await w.get(target(first.imageUrl), {
    ...cookie(alice),
    ...bearer(alice),
  });
  assert.equal(both.status, 400);
  assert.equal(both.json.code, "invalid-request");
  // A key from a web page (any Origin), like /mcp.
  const page = await w.get(target(first.imageUrl), {
    ...bearer(alice),
    origin: configInput.origin,
  });
  assert.equal(page.status, 403);
  assert.equal(page.json.code, "csrf-invalid");
  // No CORS: a web page cannot read the refusal either.
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  // Every other /api route still refuses a key: the thumbnail as one of them.
  const thumbnail = await w.get(
    `/api/v1/stories/${STORY}/thumbnail?scene=s-open&width=480`,
    bearer(alice),
  );
  assert.equal(thumbnail.status, 401);
  assert.equal(
    (
      await w.get(
        `/api/v1/stories/${STORY}/thumbnail?scene=s-open&width=480`,
        cookie(alice),
      )
    ).status,
    200,
  );
  // The genuine link still opens for its person afterwards.
  await opens(w, first.imageUrl, alice);
  await opens(w, first.imageUrl, alice, bearer);
  // Another person's credential cannot even open the seal (bound to the asker's object ID).
  assert.deepEqual(w.refusals(), ["unopened", "unopened"]);
});

test("without hosted MCP a key is refused 401 while the session still opens the link", async (t) => {
  const w = await world(t, { mcpEnabled: false });
  const alice = person("alice", w.now);
  w.signIn(alice);
  const { storyRenderImages } = w.composed.dependencies;
  assert.equal(typeof storyRenderImages?.render, "function");
  const [url] = await storyRenderImages.render({
    actor: alice.key,
    storyId: STORY,
    width: 960,
    slides: ["s-open"],
  });
  await opens(w, url, alice);
  const refused = await w.get(target(url), bearer(alice));
  assert.equal(refused.status, 401);
  assert.equal(refused.headers["www-authenticate"], 'Bearer realm="atlas"');
});

test("a lost read, a moved head and an expired link are the uniform 404", async (t) => {
  const w = await world(t);
  const alice = person("alice", w.now);
  w.signIn(alice);
  const [first] = (await w.storyRender(alice.key)).renders;
  await opens(w, first.imageUrl, alice);
  w.state.revoked.add(alice.key.objectId);
  for (const credential of [cookie, bearer])
    assert.deepEqual(
      publicPart(await w.get(target(first.imageUrl), credential(alice))),
      NOT_FOUND,
    );
  w.state.revoked.delete(alice.key.objectId);
  await opens(w, first.imageUrl, alice, bearer);
  w.state.head = NEW_HEAD;
  assert.deepEqual(
    publicPart(await w.get(target(first.imageUrl), cookie(alice))),
    NOT_FOUND,
  );
  w.state.head = HEAD;
  await opens(w, first.imageUrl, alice);
  w.state.offset = 5 * 60_000;
  assert.deepEqual(
    publicPart(await w.get(target(first.imageUrl), cookie(alice))),
    NOT_FOUND,
  );
  assert.deepEqual(w.refusals(), [
    "read-refused",
    "read-refused",
    "moved-head",
    "expired",
  ]);
  assert.equal(w.jobs.length, 2);
});

test("forged links: another tenant's seal, another claim version or purpose are the uniform 404", async (t) => {
  const w = await world(t);
  const alice = person("alice", w.now);
  w.signIn(alice);
  const [first] = (await w.storyRender(alice.key)).renders;
  await opens(w, first.imageUrl, alice);
  // Built only once the genuine link is shown to work: the seal the composition uses.
  const { createStoryRenderImageSeal } =
    await import("../../server/managed/token-seal.mjs");
  const seal = createStoryRenderImageSeal(parseCursorKeyring(CURSOR_KEYS));
  const token = new URL(first.imageUrl).searchParams.get("token");
  const claims = JSON.parse(
    seal.open({
      tenantId: TENANT,
      objectId: alice.key.objectId,
      sealed: token,
    }),
  );
  assert.equal(claims.sub, alice.key.id);
  const forged = (tenantId, changes) =>
    `/api/v1/stories/${STORY}/render-image?token=${seal.seal({
      tenantId,
      objectId: alice.key.objectId,
      claims: JSON.stringify({ ...claims, ...changes }),
    })}`;
  // Control: the same claims sealed again open.
  assert.equal((await w.get(forged(TENANT, {}), cookie(alice))).status, 200);
  for (const [tenantId, changes] of [
    [OTHER_TENANT, {}],
    [TENANT, { v: 2 }],
    [TENANT, { p: "story-thumbnail" }],
  ])
    assert.deepEqual(
      publicPart(await w.get(forged(tenantId, changes), cookie(alice))),
      NOT_FOUND,
    );
  assert.deepEqual(w.refusals(), ["unopened", "version", "purpose"]);
  await opens(w, first.imageUrl, alice);
});

test("a kept render whose plan cannot be read again (422, then 429) is the uniform 404 not-kept", async (t) => {
  const w = await world(t);
  const alice = person("alice", w.now);
  w.signIn(alice);
  const [first] = (await w.storyRender(alice.key)).renders;
  // Positive control: the link opens with both credentials.
  await opens(w, first.imageUrl, alice);
  await opens(w, first.imageUrl, alice, bearer);
  for (const cause of [
    new StoreError("invalid-content"),
    new StoreError("read-budget-exceeded"),
  ]) {
    w.state.manifestError = cause;
    for (const credential of [cookie, bearer]) {
      const refused = await w.get(target(first.imageUrl), credential(alice));
      assert.deepEqual(publicPart(refused), NOT_FOUND, cause.code);
      assert.equal(refused.headers["retry-after"], undefined, cause.code);
    }
  }
  w.state.manifestError = null;
  await opens(w, first.imageUrl, alice);
  assert.deepEqual(w.refusals(), [
    "not-kept",
    "not-kept",
    "not-kept",
    "not-kept",
  ]);
  assert.equal(w.jobs.length, 2, "a refused link never renders");
});

test("key requests count against the composed /mcp limiter; the session does not", async (t) => {
  const w = await world(t, {
    mcpRateLimit: { capacity: 1, refillPerMinute: 1 },
  });
  const alice = person("alice", w.now);
  w.signIn(alice);
  const [first] = (await w.storyRender(alice.key)).renders;
  // Positive control: the key's one token opens the link.
  await opens(w, first.imageUrl, alice, bearer);
  const limited = await w.get(target(first.imageUrl), bearer(alice));
  assert.equal(limited.status, 429);
  assert.equal(limited.json.code, "capacity-exceeded");
  assert.match(limited.headers["retry-after"] ?? "", /^[1-9][0-9]*$/);
  // The browser session is not a key: it still opens the link.
  await opens(w, first.imageUrl, alice);
});

test("a credential that ends during serve is 401: cookies cleared for a session, the challenge for a key", async (t) => {
  const w = await world(t);
  const alice = person("alice", w.now);
  w.signIn(alice);
  const [first] = (await w.storyRender(alice.key)).renders;
  // Positive control: both credentials open the link, with no challenge and no cookie change.
  const shown = await opens(w, first.imageUrl, alice);
  assert.equal(shown.headers["set-cookie"], undefined);
  const keyed = await opens(w, first.imageUrl, alice, bearer);
  assert.equal(keyed.headers["www-authenticate"], undefined);
  w.state.credentialEnded = true;
  const session = await w.get(target(first.imageUrl), cookie(alice));
  assert.equal(session.status, 401);
  assert.equal(session.json.code, "authentication-required");
  const cleared = session.headers["set-cookie"] ?? [];
  assert.ok(
    cleared.some((value) => value.startsWith("__Host-atlas_session=;")),
    JSON.stringify(cleared),
  );
  assert.equal(session.headers["www-authenticate"], undefined);
  const key = await w.get(target(first.imageUrl), bearer(alice));
  assert.equal(key.status, 401);
  assert.equal(key.json.code, "authentication-required");
  assert.equal(key.headers["www-authenticate"], 'Bearer realm="atlas"');
  assert.equal(key.headers["set-cookie"], undefined);
  w.state.credentialEnded = false;
  await opens(w, first.imageUrl, alice);
});
