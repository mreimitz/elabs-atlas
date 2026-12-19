/**
 * DG-343 (2a, 2b): diagram_render with `picture: true`. The saved diagram is drawn by the render
 * service from its own page under a grant that reads only that revision, and answered as a
 * short-lived private link that opens only in the asking person's signed-in browser. A personal
 * API key opens it only when the one switch (diagram-picture-keys.mjs) is on, and the switch is
 * off as shipped. Fake reads, render service and grant store; the real tool, export service,
 * link service, grant scope, handler and server routes.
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
import { createChartRenderImages } from "../../server/managed/chart-render-images.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  DIAGRAM_RENDER_IMAGE_PURPOSE,
  DIAGRAM_RENDER_IMAGE_VERSION,
  createDiagramRenderImages,
} from "../../server/managed/diagram-render-images.mjs";
import { DIAGRAM_PICTURE_KEYS } from "../../server/managed/diagram-picture-keys.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createRateLimiter } from "../../server/managed/mcp/rate-limit.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import {
  RenderJobError,
  renderReadAllowlist,
} from "../../server/managed/render-jobs.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { diagramRenderImageHandler } from "../../server/managed/routes/story-exports.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createStoryExports,
  diagramPicturePageUrl,
} from "../../server/managed/story-exports.mjs";
import {
  createChartRenderImageSeal,
  createDiagramRenderImageSeal,
} from "../../server/managed/token-seal.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const TENANT = "33333333-3333-4333-8333-333333333333";
const ORIGIN = "https://atlas.example.test";
const HOST = "atlas.example.test";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DIAGRAM = ID(1);
const OTHER_DIAGRAM = ID(2);
const CHART = ID(3);
const THEME = ID(4);
const OLD = ID(11);
const HEAD = ID(12);
const START = 1_000_000;
const KEYS = [{ id: "k1", key: randomBytes(32) }];
const NOT_FOUND = { status: 404, code: "not-found", error: "Not found." };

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

/** `readers` read every diagram and the chart; `draw` is the render service's answer. */
async function world(t, { draw } = {}) {
  const state = { clock: START, readers: new Set(), endedKeys: new Set() };
  const jobs = [];
  const minted = [];
  const ended = [];
  const logs = [];
  const clock = () => state.clock;
  const logger = (entry) => logs.push(entry);
  const exports = createStoryExports({
    manifests: {
      manifest: async () => {
        throw new Error("a diagram's picture reads no story");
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
              scene: "diagram",
              kind: "slide",
              png: Buffer.from(`png-${jobs.length}`),
              width: job.width,
              height: 600,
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
      if (!state.readers.has(actor.id)) throw new ManagedReadError("not-found");
      if ([DIAGRAM, OTHER_DIAGRAM].includes(documentId))
        return {
          value: {
            id: documentId,
            kind: "diagram",
            title: "Order flow",
            headRevisionId: HEAD,
          },
          etag: '"d"',
        };
      if (documentId === CHART)
        return {
          value: { id: CHART, kind: "chart", title: "C", headRevisionId: HEAD },
          etag: '"c"',
        };
      if (documentId === THEME)
        return {
          value: { id: THEME, kind: "theme", title: "T", headRevisionId: HEAD },
          etag: '"t"',
        };
      throw new ManagedReadError("not-found");
    },
    getRevision: async ({ actor, revisionId }) => {
      if (!state.readers.has(actor.id) || ![OLD, HEAD].includes(revisionId))
        throw new StoreError("not-found");
      return { id: revisionId, yaml: 'diagram: "1"\n' };
    },
  };
  const bounds = { keys: KEYS, tenantId: TENANT, origin: ORIGIN };
  const images = createDiagramRenderImages({
    ...bounds,
    exports,
    reads,
    logger,
    clock,
  });
  const charts = createChartRenderImages({
    ...bounds,
    exports,
    reads,
    logger,
    clock,
  });
  const guard = new Set();
  const tools = new Map(
    createManagedTools({
      reads,
      writes: {},
      // The layout adapter only composes the tool; a picture never calls it.
      layout: {
        report: async () => assert.fail("no report"),
        sketch: async () => {
          guard.add("sketch");
          return { sketch: { format: "svg" }, diagnostics: [] };
        },
      },
      diagrams: { render: images.render },
    }).map((tool) => [tool.name, tool]),
  );
  const people = {};
  const limiter = createRateLimiter({ clock });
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
  const identity = {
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
  };
  const dependencies = {
    identity,
    storyExports: exports,
    diagramRenderImages: images,
    chartRenderImages: charts,
    renderImageKeys,
  };
  const port = await startServer(t, dependencies);
  return {
    state,
    jobs,
    minted,
    ended,
    logs,
    port,
    charts,
    guard,
    exports,
    dependencies,
    join: (name, reads = true) => {
      const who = person();
      if (reads) state.readers.add(who.key.id);
      people[name] = who;
      return who;
    },
    render: (actor, args = {}, callState = {}) =>
      tools.get("diagram_render").run({
        actor,
        args: { documentId: DIAGRAM, picture: true, ...args },
        requestId: randomUUID(),
        state: callState,
      }),
    tool: tools.get("diagram_render"),
    open: (url, headers) => call(port, target(url), headers),
    refusals: () =>
      logs
        .filter((entry) => entry.event === "diagram-render-image-refused")
        .map((entry) => entry.reason),
  };
}

async function startServer(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-diagram-render-image-"));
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

/** The handler called directly, as the route table would; its refusal comes back public. */
async function direct(handler, dependencies, path, headers = {}) {
  const written = { headers: {}, status: null, body: null };
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const req = {
    method: "GET",
    url: path,
    headers: lower,
    headersDistinct: Object.fromEntries(
      Object.entries(lower).map(([k, v]) => [k, [v]]),
    ),
    socket: null,
  };
  const res = {
    headersSent: false,
    setHeader: (name, value) => {
      written.headers[name.toLowerCase()] = value;
    },
    writeHead: (status, values) => {
      written.status = status;
      for (const [name, value] of Object.entries(values))
        written.headers[name.toLowerCase()] = value;
      res.headersSent = true;
    },
    end: (body) => {
      written.body = body;
    },
  };
  try {
    await handler({
      req,
      res,
      params: { documentId: path.split("/")[4] },
      dependencies,
      requestId: randomUUID(),
    });
    return written;
  } catch (error) {
    const failure = publicError(error);
    return { ...written, status: failure.status, code: failure.code };
  }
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
  `/api/v1/diagrams/${documentId}/render-image?token=${token}`;
const publicPart = (response) => ({
  status: response.status,
  code: response.json?.code,
  error: response.json?.error,
});

test("the switch is off as shipped: only the signed-in browser opens a diagram's picture", () => {
  assert.equal(DIAGRAM_PICTURE_KEYS, false);
});

test("picture draws the head once and links it for the person who asked, in their browser", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  const answer = await w.render(alice.key);
  assert.deepEqual(
    { ...answer, imageUrl: null },
    {
      document: { id: DIAGRAM, kind: "diagram", title: "Order flow" },
      revisionId: HEAD,
      imageUrl: null,
      width: 960,
      height: 600,
    },
  );
  assert.equal(w.guard.size, 0, "a picture draws no sketch");
  const [job] = w.jobs;
  assert.deepEqual(
    [job.kind, job.width, job.pageUrl, job.origin],
    [
      "png",
      960,
      diagramPicturePageUrl(DIAGRAM, {
        revisionId: HEAD,
        width: "full",
        theme: "light",
      }),
      ORIGIN,
    ],
  );
  assert.equal(
    job.pageUrl,
    `/#diagram-picture/${DIAGRAM}&revision=${HEAD}&width=full&theme=light`,
  );
  assert.deepEqual(w.ended, [job.jobId], "the grant ends with the job");
  // The job reads as the person, and its grant opens exactly that revision.
  const [{ manifest, actor }] = w.minted;
  assert.equal(actor.id, alice.key.id);
  const scope = renderReadAllowlist(manifest, { origin: ORIGIN });
  const get = (path) => scope.allows("GET", `${ORIGIN}${path}`);
  assert.equal(get(`/api/v1/documents/${DIAGRAM}/revisions/${HEAD}`), true);
  for (const path of [
    `/api/v1/documents/${DIAGRAM}/revisions/${OLD}`,
    `/api/v1/documents/${OTHER_DIAGRAM}/revisions/${HEAD}`,
    `/api/v1/documents/${DIAGRAM}`,
  ])
    assert.equal(get(path), false, path);

  const response = await w.open(answer.imageUrl, cookie("alice"));
  assert.equal(response.status, 200);
  assert.equal(response.bytes.toString(), "png-1");
  assert.equal(response.headers["content-type"], "image/png");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(
    response.headers["content-security-policy"],
    "default-src 'none'; sandbox",
  );
  assert.equal(
    response.headers["content-disposition"],
    'inline; filename="diagram.png"',
  );
  // The link carries no secret and names nothing it opens.
  const token = tokenOf(answer.imageUrl);
  const decoded = Buffer.from(token, "base64url").toString("latin1");
  for (const secret of [
    DIAGRAM,
    HEAD,
    alice.key.id,
    alice.key.objectId,
    TENANT,
    secretOf("alice"),
  ])
    assert.ok(!token.includes(secret) && !decoded.includes(secret));
  // Asking again draws nothing; another look is another picture.
  await w.render(alice.key);
  assert.equal(w.jobs.length, 1);
  const phone = await w.render(alice.key, {
    revisionId: OLD,
    width: "phone",
    theme: "dark",
  });
  assert.equal(w.jobs.length, 2);
  assert.deepEqual([phone.revisionId, phone.width], [OLD, 390]);
  assert.match(
    w.jobs[1].pageUrl,
    new RegExp(`&revision=${OLD}&width=phone&theme=dark$`),
  );
  assert.deepEqual(w.refusals(), []);
});

test("who may not read the diagram and another kind start no drawing", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  const mallory = w.join("mallory", false);
  await assert.rejects(w.render(mallory.key), { code: "not-found" });
  // A chart is refused as every diagram_render call on one is: use chart.
  await assert.rejects(w.render(alice.key, { documentId: CHART }), {
    name: "DocumentReadOnlyError",
    instead: "chart-file",
  });
  // Any other kind the guard lets through is not a diagram: not found.
  await assert.rejects(w.render(alice.key, { documentId: THEME }), {
    code: "not-found",
  });
  await assert.rejects(w.render(alice.key, { documentId: ID(99) }), {
    code: "not-found",
  });
  assert.equal(w.jobs.length, 0);
  assert.equal(w.minted.length, 0);
});

test("the export job draws a diagram's revision only: no publication, no other width or theme", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  const base = {
    actor: alice.key,
    documentId: DIAGRAM,
    revisionId: HEAD,
    width: "full",
    theme: "light",
  };
  for (const args of [
    { ...base, revisionId: undefined, publicationId: OLD },
    { ...base, publicationId: OLD },
    { ...base, revisionId: undefined },
    { ...base, revisionId: "head" },
    { ...base, documentId: "orders" },
    { ...base, width: "wide" },
    { ...base, theme: "sepia" },
  ])
    await assert.rejects(w.exports.diagram(args), {
      code: "invalid-request",
      status: 400,
    });
  assert.equal(w.jobs.length, 0, "no job for a refused request");
  const drawn = await w.exports.diagram({ ...base, width: "phone" });
  assert.equal(drawn.width, 390);
  assert.equal(
    w.jobs[0].pageUrl,
    `/#diagram-picture/${DIAGRAM}&revision=${HEAD}&width=phone&theme=light`,
  );
});

test("a picture takes a saved diagram only, and width and theme need a picture", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  const issues = async (args) => {
    try {
      await w.tool.run({
        actor: alice.key,
        args,
        requestId: randomUUID(),
        state: {},
      });
    } catch (error) {
      return error.issues ?? error.message;
    }
    return assert.fail("answered");
  };
  assert.deepEqual(await issues({ picture: true }), [
    'arguments: "picture" needs "documentId" (a saved diagram)',
  ]);
  assert.deepEqual(
    await issues({ documentId: DIAGRAM, picture: true, direction: "LR" }),
    ['arguments: "direction" cannot be combined with "picture"'],
  );
  assert.deepEqual(
    await issues({ yaml: "x", schemaVersion: "1", picture: true }),
    [
      'arguments: "picture" needs "documentId" (a saved diagram)',
      'arguments: "yaml" cannot be combined with "picture"',
      'arguments: "schemaVersion" cannot be combined with "picture"',
    ],
  );
  assert.deepEqual(await issues({ documentId: DIAGRAM, width: "phone" }), [
    'arguments: "width" needs "picture": true',
  ]);
  assert.equal(w.jobs.length, 0);
  // Without picture the tool still sketches.
  await w.tool.run({
    actor: alice.key,
    args: { documentId: DIAGRAM },
    requestId: randomUUID(),
    state: {},
  });
  assert.equal(w.guard.has("sketch"), true);
});

test("a picture is a long call that costs a render job; a sketch keeps its cost", async (t) => {
  const w = await world(t);
  assert.equal(w.tool.longCallFor({ picture: true }), true);
  assert.equal(w.tool.longCallFor({ documentId: DIAGRAM }), false);
  assert.equal(w.tool.costFor({ picture: true }), 6);
  assert.equal(w.tool.costFor({}), w.tool.cost);
});

test("a render service refusal keeps its reason and says whether a retry helps", async (t) => {
  const w = await world(t, {
    draw: () => {
      throw new RenderJobError("render-unavailable", 503, {
        reason: "unreachable",
        retryable: true,
      });
    },
  });
  const alice = w.join("alice");
  const callState = {};
  await assert.rejects(w.render(alice.key, {}, callState));
  const extra = w.tool.errorExtra(callState);
  assert.equal(extra.reason, "unreachable");
  assert.equal(extra.retryable, true);
  assert.match(extra.hint, /call diagram_render with picture true again/);
});

test("keys off (as shipped): the link refuses a personal API key, alone or with a session", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  const { imageUrl } = await w.render(alice.key);
  const key = await w.open(imageUrl, bearer("alice"));
  assert.equal(key.status, 401);
  assert.equal(key.headers["www-authenticate"], 'Bearer realm="atlas"');
  const both = await w.open(imageUrl, {
    ...bearer("alice"),
    ...cookie("alice"),
  });
  assert.equal(both.status, 401);
  assert.equal((await w.open(imageUrl)).status, 401, "no credential");
  assert.equal((await w.open(imageUrl, cookie("alice"))).status, 200);
  assert.deepEqual(w.refusals(), [], "a refused key reaches no read");
});

test("keys on (as built): the key opens the link as its person, read again with that person's rights now", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  w.join("bob");
  const { imageUrl } = await w.render(alice.key);
  const on = diagramRenderImageHandler({ keys: true });
  const path = target(imageUrl);
  const opened = await direct(on, w.dependencies, path, bearer("alice"));
  assert.equal(opened.status, 200);
  assert.equal(opened.body.toString(), "png-1");
  // Another person's key is the same 404 as any refusal.
  assert.equal(
    (await direct(on, w.dependencies, path, bearer("bob"))).status,
    404,
  );
  // The key's person loses the read: the link stops opening at once.
  w.state.readers.delete(alice.key.id);
  assert.equal(
    (await direct(on, w.dependencies, path, bearer("alice"))).status,
    404,
  );
  // A revoked key is the /mcp challenge.
  w.state.endedKeys.add("alice");
  const revoked = await direct(on, w.dependencies, path, bearer("alice"));
  assert.equal(revoked.status, 401);
  assert.equal(revoked.headers["www-authenticate"], 'Bearer realm="atlas"');
  // The seal is bound to its person: another key's person cannot open it.
  assert.deepEqual(w.refusals(), ["unopened", "read-refused"]);
  // Off, the same handler refuses the key before any read.
  const off = diagramRenderImageHandler({ keys: false });
  w.state.readers.add(alice.key.id);
  w.state.endedKeys.delete("alice");
  const refused = await direct(off, w.dependencies, path, bearer("alice"));
  assert.equal(refused.status, 401);
  assert.equal(refused.headers["www-authenticate"], 'Bearer realm="atlas"');
  assert.equal(
    (await direct(off, w.dependencies, path, cookie("alice"))).status,
    200,
  );
});

test("a link opens for nobody else and as nothing else: every refusal is one 404", async (t) => {
  const w = await world(t);
  const alice = w.join("alice");
  const bob = w.join("bob");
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
  await expectRefused(linkPath(OTHER_DIAGRAM, token), "alice", "other-diagram");
  // A chart's picture link of the same person never opens as a diagram's, nor the reverse.
  const claims = {
    v: DIAGRAM_RENDER_IMAGE_VERSION,
    p: DIAGRAM_RENDER_IMAGE_PURPOSE,
    sub: alice.key.id,
    d: DIAGRAM,
    r: HEAD,
    pub: null,
    k: "0".repeat(64),
    exp: START + 60_000,
  };
  const own = { tenantId: TENANT, objectId: alice.key.objectId };
  await expectRefused(
    linkPath(
      DIAGRAM,
      createChartRenderImageSeal(KEYS).seal({
        ...own,
        claims: JSON.stringify(claims),
      }),
    ),
    "alice",
    "unopened",
  );
  const chartPath = `/api/v1/charts/${DIAGRAM}/render-image?token=${token}`;
  assert.deepEqual(
    publicPart(await call(w.port, chartPath, cookie("alice"))),
    NOT_FOUND,
  );
  const seal = createDiagramRenderImageSeal(KEYS);
  const sealed = (change) =>
    linkPath(
      DIAGRAM,
      seal.seal({ ...own, claims: JSON.stringify({ ...claims, ...change }) }),
    );
  for (const [change, reason] of [
    [{ p: "chart-render-image" }, "purpose"],
    [{ v: 2 }, "version"],
    [{ sub: bob.key.id }, "other-person"],
    [{ exp: START }, "expired"],
    [{}, "not-kept"],
  ])
    await expectRefused(sealed(change), "alice", reason);
  // The person no longer reads the diagram.
  w.state.readers.delete(alice.key.id);
  await expectRefused(target(imageUrl), "alice", "read-refused");
  w.state.readers.add(alice.key.id);
  // Expired with its picture.
  w.state.clock = START + 10 * 60_000;
  await expectRefused(target(imageUrl), "alice", "expired");
  assert.equal(w.jobs.length, 1, "opening a link never draws");
});
