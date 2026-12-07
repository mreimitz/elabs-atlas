/**
 * DG-560 chart (verb render): a chart's picture as a short-lived private link. The picture shows
 * exactly the version `read` answers, under a grant that reads only that version, and the link
 * opens for the person who asked, with their browser session or personal API key, for at most
 * five minutes. Fake reads, render service and grant store; the real tool, export service, link service, grant
 * scope and server routes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { SHEET_WIDTHS } from "../../src/chart/chart-sheet-model.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  CHART_RENDER_IMAGE_PURPOSE,
  CHART_RENDER_IMAGE_TTL_MS,
  CHART_RENDER_IMAGE_VERSION,
  createChartRenderImages,
} from "../../server/managed/chart-render-images.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createRateLimiter } from "../../server/managed/mcp/rate-limit.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import {
  RenderJobError,
  renderReadAllowlist,
} from "../../server/managed/render-jobs.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  CHART_PICTURE_WIDTHS,
  LINKED_RENDERS_PER_PERSON,
  chartPicturePageUrl,
  createStoryExports,
} from "../../server/managed/story-exports.mjs";
import {
  createChartRenderImageSeal,
  createRenderGrantSeal,
  createStoryRenderImageSeal,
} from "../../server/managed/token-seal.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const TENANT = "33333333-3333-4333-8333-333333333333";
const ORIGIN = "https://atlas.example.test";
const HOST = "atlas.example.test";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CHART = ID(1);
const OTHER_CHART = ID(2);
const DIAGRAM = ID(3);
const OLD = ID(11);
const HEAD = ID(12);
const PUBLISHED = ID(21);
const START = 1_000_000;
const KEYS = [{ id: "k1", key: randomBytes(32) }];
const TEXT = CHART_STARTERS["chart-only"];
const NOT_FOUND = { status: 404, code: "not-found", error: "Not found." };

/** One person: the API key actor an MCP call carries and a browser session actor. */
function person() {
  const base = {
    id: randomUUID(),
    tenantId: TENANT,
    objectId: randomUUID(),
    identityVersion: "1",
    verifiedAt: START - 1,
    expiresAt: START + 3_600_000,
    writableUntil: START + 3_600_000,
    eligible: true,
    complete: true,
    groupIds: [],
    sessionVersion: "1",
  };
  return {
    key: { ...base, sessionId: randomUUID(), credential: "api-key" },
    session: { ...base, sessionId: randomUUID() },
  };
}

/**
 * `authors` read the document and every revision; `readers` only its publication. `draw` is the
 * render service's answer to a job.
 */
async function world(t, { draw, mcp = true, rateLimit, ...bounds } = {}) {
  const state = {
    clock: START,
    authors: new Set(),
    readers: new Set(),
    endedKeys: new Set(),
    publication: PUBLISHED,
    texts: new Map([
      [OLD, TEXT],
      [HEAD, TEXT],
    ]),
  };
  const jobs = [];
  const minted = [];
  const ended = [];
  const logs = [];
  const clock = () => state.clock;
  const logger = (entry) => logs.push(entry);
  const exports = createStoryExports({
    manifests: {
      manifest: async () => {
        throw new Error("a chart's picture reads no story");
      },
    },
    renderGrants: {
      origin: ORIGIN,
      mint: (input) => {
        minted.push(input);
        return { grant: `grant-${input.jobId}`, expiresAt: 0 };
      },
      end: (jobId) => ended.push(jobId),
    },
    renderService: {
      run: async (job) => {
        jobs.push(job);
        if (draw) return draw(job, jobs.length);
        return {
          pages: [
            {
              index: 0,
              scene: "chart",
              kind: "slide",
              png: Buffer.from(`png-${jobs.length}`),
              width: job.width,
              height: 540,
            },
          ],
        };
      },
    },
    logger,
    clock,
  });
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      if (!state.authors.has(actor.id)) throw new ManagedReadError("not-found");
      if (documentId === DIAGRAM)
        return {
          value: { id: DIAGRAM, kind: "diagram", headRevisionId: HEAD },
          etag: '"d"',
        };
      if (![CHART, OTHER_CHART].includes(documentId))
        throw new ManagedReadError("not-found");
      return {
        value: {
          id: documentId,
          kind: "chart",
          title: "On-time delivery",
          headRevisionId: HEAD,
        },
        etag: '"c"',
      };
    },
    getRevision: async ({ actor, revisionId }) => {
      if (!state.authors.has(actor.id) || !state.texts.has(revisionId))
        throw new StoreError("not-found");
      return { id: revisionId, yaml: state.texts.get(revisionId) };
    },
  };
  const proposals = {
    getPublishedDocument: async ({ actor, documentId }) => {
      if (!state.readers.has(actor.id) || documentId !== CHART)
        throw new StoreError("not-found");
      return {
        document: { id: CHART, kind: "chart", title: "On-time delivery" },
        publication: { id: state.publication, revisionId: OLD },
        snapshot: { root: { yaml: TEXT } },
      };
    },
  };
  const images = createChartRenderImages({
    keys: KEYS,
    tenantId: TENANT,
    origin: ORIGIN,
    exports,
    reads,
    proposals,
    logger,
    clock,
    ...bounds,
  });
  const tools = new Map(
    createManagedTools({
      reads,
      writes: {},
      proposals,
      charts: { render: images.render },
    }).map((tool) => [tool.name, tool]),
  );
  const people = {};
  // What the composition takes from /mcp; the limiter is the real one.
  const limiter = createRateLimiter({ ...rateLimit, clock });
  const renderImageKeys = {
    authenticate: async (secret) => {
      const name = Object.keys(people).find((who) => secretOf(who) === secret);
      if (!name || state.endedKeys.has(name))
        throw new IdentityError("authentication-required");
      return people[name].key;
    },
    actorShaped: (actor) => actor?.credential === "api-key",
    originAllowed: (req) => req.headers.origin === undefined,
    limiter,
  };
  const port = await startServer(t, {
    identity: {
      origin: ORIGIN,
      authenticate: async ({ sessionToken }) => {
        const who = people[String(sessionToken).replace(/^s-/, "")];
        if (!who) throw new IdentityError("authentication-required");
        return who.session;
      },
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe: async () => {},
      csrf: async () => ({ token: "c".repeat(43) }),
    },
    storyExports: exports,
    chartRenderImages: images,
    ...(mcp ? { renderImageKeys } : {}),
  });
  const run = (actor, args, callState = {}) =>
    tools.get("chart").run({
      actor,
      args: { documentId: CHART, ...args },
      requestId: randomUUID(),
      state: callState,
    });
  return {
    state,
    jobs,
    minted,
    ended,
    logs,
    port,
    exports,
    images,
    limiter,
    /** A signed-in person who reads the document (`author`) or only its publication (`reader`). */
    join: (name, role) => {
      const who = person();
      if (role === "author") state.authors.add(who.key.id);
      if (role === "reader") state.readers.add(who.key.id);
      people[name] = who;
      return who;
    },
    run,
    render: (actor, args = {}, callState) =>
      run(actor, { verb: "render", ...args }, callState),
    open: (url, name) => call(port, target(url), cookie(name)),
    refusals: () =>
      logs
        .filter((entry) => entry.event === "chart-render-image-refused")
        .map((entry) => entry.reason),
  };
}

async function startServer(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-chart-render-image-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"), { recursive: true });
  await writeFile(
    join(dir, "dist", "index.html"),
    "<!doctype html><title>Atlas</title>",
  );
  await writeFile(
    join(dir, "dist", ".atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, headers: { host: HOST, ...headers } },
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

const cookie = (name) => ({ cookie: `__Host-atlas_session=s-${name}` });
const secretOf = (name) =>
  `atlas_${createHash("sha256").update(name).digest("hex")}`;
const bearer = (name) => ({ authorization: `Bearer ${secretOf(name)}` });
const target = (url) => {
  const parsed = new URL(url);
  assert.equal(parsed.origin, ORIGIN);
  return `${parsed.pathname}${parsed.search}`;
};
const tokenOf = (url) => new URL(url).searchParams.get("token");
const linkPath = (documentId, token) =>
  `/api/v1/charts/${documentId}/render-image?token=${token}`;
const publicPart = (response) => ({
  status: response.status,
  code: response.json?.code,
  error: response.json?.error,
});

test("the picture is drawn at the chart sheet's own widths", () => {
  assert.deepEqual({ ...CHART_PICTURE_WIDTHS }, { ...SHEET_WIDTHS });
  assert.ok(CHART_RENDER_IMAGE_TTL_MS <= 5 * 60_000);
});

test("render draws the head once and links its picture for the person who asked", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const answer = await w.render(alice.key);
  assert.deepEqual(
    { ...answer, imageUrl: null },
    {
      verb: "render",
      document: { id: CHART, kind: "chart", title: "On-time delivery" },
      source: "head",
      revisionId: HEAD,
      imageUrl: null,
      width: 960,
      height: 540,
    },
  );
  const [job] = w.jobs;
  assert.deepEqual(
    [job.kind, job.width, job.pageUrl, job.origin],
    [
      "png",
      960,
      chartPicturePageUrl(CHART, {
        revisionId: HEAD,
        width: "full",
        theme: "light",
      }),
      ORIGIN,
    ],
  );
  assert.deepEqual(w.ended, [job.jobId], "the grant ends with the job");
  const response = await w.open(answer.imageUrl, "alice");
  assert.equal(response.status, 200);
  assert.equal(response.bytes.toString(), "png-1");
  assert.equal(response.headers["content-type"], "image/png");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(
    response.headers["content-disposition"],
    'inline; filename="chart.png"',
  );
  // The link names nothing of what it opens.
  const token = tokenOf(answer.imageUrl);
  const decoded = Buffer.from(token, "base64url").toString("latin1");
  for (const secret of [CHART, HEAD, alice.key.id, alice.key.objectId, TENANT])
    assert.ok(!token.includes(secret) && !decoded.includes(secret));
  // Asking again draws nothing; another look is another picture.
  await w.render(alice.key);
  assert.equal(w.jobs.length, 1);
  const phone = await w.render(alice.key, { width: "phone", theme: "dark" });
  assert.equal(w.jobs.length, 2);
  assert.equal(phone.width, 390);
  assert.match(w.jobs[1].pageUrl, /&width=phone&theme=dark$/);
  assert.equal(
    (await w.open(phone.imageUrl, "alice")).bytes.toString(),
    "png-2",
  );
  assert.deepEqual(w.refusals(), []);
});

test("an earlier revision is drawn as asked, and the job's grant reads exactly that version", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const answer = await w.render(alice.key, { revisionId: OLD });
  assert.equal(answer.revisionId, OLD);
  assert.match(w.jobs[0].pageUrl, new RegExp(`&revision=${OLD}&`));
  const [{ manifest, actor }] = w.minted;
  assert.equal(actor.id, alice.key.id, "the job reads as the person");
  const scope = renderReadAllowlist(manifest, { origin: ORIGIN });
  const get = (path) => scope.allows("GET", `${ORIGIN}${path}`);
  assert.equal(get(`/api/v1/documents/${CHART}/revisions/${OLD}`), true);
  for (const path of [
    `/api/v1/documents/${CHART}/revisions/${HEAD}`,
    `/api/v1/documents/${OTHER_CHART}/revisions/${OLD}`,
    `/api/v1/documents/${CHART}`,
    `/api/v1/publications/${PUBLISHED}/snapshot`,
  ])
    assert.equal(get(path), false, path);
});

test("a person who reads only the publication gets the published version, never the newer draft", async (t) => {
  const w = await world(t);
  const rita = w.join("rita", "reader");
  const answer = await w.render(rita.key);
  assert.deepEqual([answer.source, answer.revisionId], ["publication", OLD]);
  assert.match(w.jobs[0].pageUrl, new RegExp(`&publication=${PUBLISHED}&`));
  const scope = renderReadAllowlist(w.minted[0].manifest, { origin: ORIGIN });
  const get = (path) => scope.allows("GET", `${ORIGIN}${path}`);
  assert.equal(get(`/api/v1/publications/${PUBLISHED}/snapshot`), true);
  for (const revision of [OLD, HEAD])
    assert.equal(
      get(`/api/v1/documents/${CHART}/revisions/${revision}`),
      false,
    );
  assert.equal((await w.open(answer.imageUrl, "rita")).status, 200);
  // Asking for the draft by its revision is refused as `read` refuses it, and nothing is drawn.
  const refusal = async (verb) => {
    try {
      await w.run(rita.key, { verb, revisionId: HEAD });
    } catch (error) {
      return [error.name, error.code, error.status];
    }
    return assert.fail(`${verb} answered`);
  };
  assert.deepEqual(await refusal("render"), await refusal("read"));
  assert.equal(w.jobs.length, 1);
  // A newer publication: the old link shows a version that is no longer the published one.
  w.state.publication = ID(22);
  assert.deepEqual(
    publicPart(await w.open(answer.imageUrl, "rita")),
    NOT_FOUND,
  );
  assert.deepEqual(w.refusals(), ["other-publication"]);
});

test("who may not read the chart, another kind and a broken chart start no drawing", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const mallory = w.join("mallory");
  await assert.rejects(w.render(mallory.key), { code: "not-found" });
  await assert.rejects(w.render(alice.key, { documentId: DIAGRAM }));
  w.state.texts.set(HEAD, "chart: 1\nform: nothing\n");
  const callState = {};
  await assert.rejects(w.render(alice.key, {}, callState));
  assert.equal(callState.diagnosis.valid, false);
  assert.equal(w.jobs.length, 0);
  assert.equal(w.minted.length, 0);
});

test("a link opens for nobody else and as nothing else: every refusal is one 404", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const bob = w.join("bob", "author");
  const { imageUrl } = await w.render(alice.key);
  const token = tokenOf(imageUrl);
  const refused = [];
  const expectRefused = async (path, who, reason) => {
    const response = await call(w.port, path, cookie(who));
    assert.deepEqual(publicPart(response), NOT_FOUND, reason);
    refused.push(reason);
    assert.deepEqual(w.refusals(), refused);
  };
  await expectRefused(target(imageUrl), "bob", "unopened");
  const middle = Math.floor(token.length / 2);
  await expectRefused(
    linkPath(
      CHART,
      `${token.slice(0, middle)}${token[middle] === "A" ? "B" : "A"}${token.slice(middle + 1)}`,
    ),
    "alice",
    "unopened",
  );
  const claims = {
    v: CHART_RENDER_IMAGE_VERSION,
    p: CHART_RENDER_IMAGE_PURPOSE,
    sub: alice.key.id,
    d: CHART,
    r: HEAD,
    pub: null,
    k: "0".repeat(64),
    exp: START + 60_000,
  };
  const own = { tenantId: TENANT, objectId: alice.key.objectId };
  // The same claims under a story link's seal, and a render grant.
  await expectRefused(
    linkPath(
      CHART,
      createStoryRenderImageSeal(KEYS).seal({
        ...own,
        claims: JSON.stringify(claims),
      }),
    ),
    "alice",
    "unopened",
  );
  await expectRefused(
    linkPath(
      CHART,
      createRenderGrantSeal(KEYS).seal({
        tenantId: TENANT,
        origin: ORIGIN,
        claims: JSON.stringify(claims),
      }),
    ),
    "alice",
    "unopened",
  );
  // Changed claims under the right seal.
  const seal = createChartRenderImageSeal(KEYS);
  const sealed = (change) =>
    linkPath(
      CHART,
      seal.seal({ ...own, claims: JSON.stringify({ ...claims, ...change }) }),
    );
  for (const [change, reason] of [
    [{ p: "story-render-image" }, "purpose"],
    [{ v: 2 }, "version"],
    [{ sub: bob.key.id }, "other-person"],
    [{ pub: PUBLISHED }, "invalid-claims"],
    [{ r: null }, "invalid-claims"],
    [{ extra: 1 }, "invalid-claims"],
    [{ exp: START }, "expired"],
    [{}, "not-kept"],
  ])
    await expectRefused(sealed(change), "alice", reason);
  // Alice's own link under another chart's path, and text that is no link.
  await expectRefused(linkPath(OTHER_CHART, token), "alice", "other-chart");
  await expectRefused(linkPath(CHART, "A".repeat(4000)), "alice", "malformed");
  assert.equal((await w.open(imageUrl, "alice")).status, 200);
  assert.equal(w.jobs.length, 1, "opening a link never draws");
});

test("without a credential a link is 401, and without a token 400", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const { imageUrl } = await w.render(alice.key);
  assert.equal((await call(w.port, target(imageUrl))).status, 401);
  for (const credential of [cookie, bearer])
    assert.equal(
      (
        await call(
          w.port,
          `/api/v1/charts/${CHART}/render-image`,
          credential("alice"),
        )
      ).status,
      400,
    );
});

test("the asking person's API key opens the link like their session, under the same reads", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  w.join("bob", "author");
  const { imageUrl } = await w.render(alice.key);
  const open = (headers) => call(w.port, target(imageUrl), headers);
  const viaSession = await open(cookie("alice"));
  const viaKey = await open(bearer("alice"));
  assert.equal(viaKey.status, 200, JSON.stringify(viaKey.json));
  assert.deepEqual(viaKey.bytes, viaSession.bytes);
  for (const name of [
    "content-type",
    "content-disposition",
    "cache-control",
    "content-security-policy",
    "x-content-type-options",
    "referrer-policy",
    "cross-origin-resource-policy",
  ])
    assert.equal(viaKey.headers[name], viaSession.headers[name], name);
  assert.equal(viaKey.headers["www-authenticate"], undefined);
  // The key of another person who reads the same chart.
  assert.deepEqual(publicPart(await open(bearer("bob"))), NOT_FOUND);
  // The person's own key once they may no longer read the chart.
  w.state.authors.delete(alice.key.id);
  assert.deepEqual(publicPart(await open(bearer("alice"))), NOT_FOUND);
  w.state.authors.add(alice.key.id);
  w.state.clock += CHART_RENDER_IMAGE_TTL_MS;
  assert.deepEqual(publicPart(await open(bearer("alice"))), NOT_FOUND);
  assert.equal(w.jobs.length, 1, "opening a link never draws");
});

test("a key opens only the picture its link names, and no other address of the chart", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const light = await w.render(alice.key);
  const dark = await w.render(alice.key, { theme: "dark" });
  const open = (path) => call(w.port, path, bearer("alice"));
  const first = await open(target(light.imageUrl));
  const second = await open(target(dark.imageUrl));
  assert.deepEqual(
    [first, second].map((answer) => answer.bytes.toString()),
    ["png-1", "png-2"],
  );
  // The same token at another chart the person may read.
  assert.deepEqual(
    publicPart(await open(linkPath(OTHER_CHART, tokenOf(light.imageUrl)))),
    NOT_FOUND,
  );
  // The chart itself stays behind the session.
  assert.equal((await open(`/api/v1/documents/${CHART}`)).status, 401);
});

test("a bad key is 401 with the /mcp challenge, two credentials 400, a key from a web page 403", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  w.join("gone", "author");
  w.state.endedKeys.add("gone");
  const { imageUrl } = await w.render(alice.key);
  const open = (headers) => call(w.port, target(imageUrl), headers);
  for (const authorization of [
    bearer("gone").authorization,
    bearer("nobody").authorization,
    "Bearer not-a-key",
    "Basic abc",
  ]) {
    const refused = await open({ authorization });
    assert.equal(refused.status, 401, authorization);
    assert.equal(refused.json.code, "authentication-required");
    assert.equal(refused.headers["www-authenticate"], 'Bearer realm="atlas"');
    assert.equal(refused.headers["set-cookie"], undefined);
  }
  const both = await open({ ...cookie("alice"), ...bearer("alice") });
  assert.equal(both.status, 400);
  assert.equal(both.json.code, "invalid-request");
  const page = await open({ ...bearer("alice"), origin: ORIGIN });
  assert.equal(page.status, 403);
  assert.equal(page.json.code, "csrf-invalid");
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  assert.equal((await open(bearer("alice"))).status, 200);
});

test("without hosted MCP no key opens a link; the session still does", async (t) => {
  const w = await world(t, { mcp: false });
  const alice = w.join("alice", "author");
  const { imageUrl } = await w.render(alice.key);
  const refused = await call(w.port, target(imageUrl), bearer("alice"));
  assert.equal(refused.status, 401);
  assert.equal(refused.headers["www-authenticate"], 'Bearer realm="atlas"');
  assert.equal((await w.open(imageUrl, "alice")).status, 200);
});

test("opening with a key counts against the /mcp limiter and gives its slot back", async (t) => {
  const w = await world(t, { rateLimit: { capacity: 2, refillPerMinute: 1 } });
  const alice = w.join("alice", "author");
  const { imageUrl } = await w.render(alice.key);
  const open = () => call(w.port, target(imageUrl), bearer("alice"));
  assert.equal((await open()).status, 200);
  assert.equal((await open()).status, 200);
  assert.equal(
    w.limiter.inFlight(
      createHash("sha256").update(secretOf("alice")).digest("hex"),
    ),
    0,
  );
  const limited = await open();
  assert.equal(limited.status, 429);
  assert.equal(limited.json.code, "capacity-exceeded");
  assert.match(limited.headers["retry-after"] ?? "", /^[1-9][0-9]*$/);
  assert.equal((await w.open(imageUrl, "alice")).status, 200);
});

test("a link ends after five minutes, and at once when its person may no longer read the chart", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const { imageUrl } = await w.render(alice.key);
  w.state.authors.delete(alice.key.id);
  assert.deepEqual(publicPart(await w.open(imageUrl, "alice")), NOT_FOUND);
  w.state.authors.add(alice.key.id);
  w.state.clock += CHART_RENDER_IMAGE_TTL_MS - 1;
  assert.equal((await w.open(imageUrl, "alice")).status, 200);
  // Asked again a moment before its end: the new link lives its whole time, from the kept picture.
  const again = await w.render(alice.key);
  assert.equal(w.jobs.length, 1);
  w.state.clock += 1;
  assert.deepEqual(publicPart(await w.open(imageUrl, "alice")), NOT_FOUND);
  w.state.clock += CHART_RENDER_IMAGE_TTL_MS - 2;
  assert.equal((await w.open(again.imageUrl, "alice")).status, 200);
  w.state.clock += 1;
  assert.deepEqual(
    publicPart(await w.open(again.imageUrl, "alice")),
    NOT_FOUND,
  );
  assert.deepEqual(w.refusals(), ["read-refused", "expired", "expired"]);
  await w.render(alice.key);
  assert.equal(w.jobs.length, 2, "an ended picture is drawn anew");
});

test("the same picture asked twice at once is one job; each person has their own", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const bob = w.join("bob", "author");
  const [one, two] = await Promise.all([
    w.render(alice.key),
    w.render(alice.key),
  ]);
  assert.equal(w.jobs.length, 1);
  for (const { imageUrl } of [one, two])
    assert.equal((await w.open(imageUrl, "alice")).bytes.toString(), "png-1");
  await w.render(bob.key);
  assert.equal(w.jobs.length, 2, "nobody is answered from another's picture");
});

test("one person's many pictures push out only their own", async (t) => {
  const w = await world(t);
  const alice = w.join("alice", "author");
  const bob = w.join("bob", "author");
  const mine = await w.render(alice.key);
  const his = [];
  for (let n = 0; n <= LINKED_RENDERS_PER_PERSON; n += 1) {
    const revisionId = ID(100 + n);
    w.state.texts.set(revisionId, TEXT);
    his.push(await w.render(bob.key, { revisionId }));
  }
  assert.equal((await w.open(mine.imageUrl, "alice")).status, 200);
  assert.deepEqual(publicPart(await w.open(his[0].imageUrl, "bob")), NOT_FOUND);
  for (const { imageUrl } of his.slice(1))
    assert.equal((await w.open(imageUrl, "bob")).status, 200);
  assert.deepEqual(w.refusals(), ["not-kept"]);
});

test("the kept pictures have a limit in number and in bytes; one too large to keep has no link", async (t) => {
  for (const bounds of [{ keptEntries: 1 }, { keptBytes: 9 }]) {
    const w = await world(t, bounds);
    const alice = w.join("alice", "author");
    const first = await w.render(alice.key);
    const second = await w.render(alice.key, { theme: "dark" });
    assert.equal((await w.open(first.imageUrl, "alice")).status, 404);
    assert.equal((await w.open(second.imageUrl, "alice")).status, 200);
  }
  const w = await world(t, { keptBytes: 4 });
  const alice = w.join("alice", "author");
  const answer = await w.render(alice.key);
  assert.deepEqual(
    [answer.imageUrl, answer.width, answer.height],
    [null, 960, 540],
  );
});

test("a drawing that fails says so of the chart, keeps nothing, and the next call tries again", async (t) => {
  let answer = () => {
    throw new RenderJobError("render-failed", 502);
  };
  const w = await world(t, { draw: (job, n) => answer(job, n) });
  const alice = w.join("alice", "author");
  const refusal = async () => {
    try {
      await w.render(alice.key);
    } catch (error) {
      const chart = createManagedTools({
        reads: { getDocument() {}, getRevision() {} },
        writes: {},
      }).find((tool) => tool.name === "chart");
      return chart.mapErrorFor({ verb: "render" })(error);
    }
    return assert.fail("the call answered");
  };
  const failed = await refusal();
  assert.equal(failed.code, "render-failed");
  assert.equal(failed.message, "The chart could not be rendered.");
  // A service that photographed no page, or another page, is refused too.
  answer = () => ({ pages: [] });
  assert.match((await refusal()).code, /^render-/);
  assert.equal(w.ended.length, w.jobs.length, "every grant ended");
  answer = (job) => ({
    pages: [
      {
        index: 0,
        scene: "chart",
        kind: "slide",
        png: Buffer.from("later"),
        width: job.width,
        height: 300,
      },
    ],
  });
  const { imageUrl } = await w.render(alice.key);
  assert.equal((await w.open(imageUrl, "alice")).bytes.toString(), "later");
});

test("an installation without a render service answers 503 on the link's address", async (t) => {
  const who = person().session;
  const port = await startServer(t, {
    identity: {
      origin: ORIGIN,
      authenticate: async () => who,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe: async () => {},
      csrf: async () => ({ token: "c".repeat(43) }),
    },
  });
  const response = await call(port, linkPath(CHART, "AAAA"), cookie("alice"));
  assert.equal(response.status, 503);
  assert.equal(response.json.code, "render-unavailable");
});
