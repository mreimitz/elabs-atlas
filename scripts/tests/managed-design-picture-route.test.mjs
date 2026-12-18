/**
 * DG-552 part C: the two addresses that serve a design draft's sample drawn in a proposed
 * design, one PNG page or the whole PDF. As mounted (DESIGN_PICTURE_KEYS on, V4, owner decision
 * 2026-12-18) they take exactly one credential, the session cookie or a personal API key, and
 * decide every open again as the key's person; built with keys off they take the session only. A fake
 * export service stands in for story-exports.mjs `designPicture` (its own tests:
 * managed-design-picture-exports.test.mjs); the server, route table and limiter are real.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createRateLimiter } from "../../server/managed/mcp/rate-limit.mjs";
import { RenderJobError } from "../../server/managed/render-jobs.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  DESIGN_PICTURE_KEYS,
  designPictureHandler,
} from "../../server/managed/routes/story-exports.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";

const HOST = "atlas.example.test";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Letters, so an uppercase spelling differs.
const DRAFT = "dddddddd-0000-4000-8000-00000000000a";
const DESIGN = "eeeeeeee-0000-4000-8000-00000000000b";
const SAMPLE = ID(3);
const START = 1_000_000;
const PNG = (n) => Buffer.from(`png-${n}`);

/** One person, as a browser session and as a personal API key. */
function person() {
  const base = {
    id: randomUUID(),
    tenantId: ID(9),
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

const secretOf = (name) =>
  `atlas_${createHash("sha256").update(name).digest("hex")}`;
const cookie = (name) => ({ cookie: `__Host-atlas_session=s-${name}` });
const bearer = (name) => ({ authorization: `Bearer ${secretOf(name)}` });
const pagePath = (query, draft = DRAFT) =>
  `/api/v1/design-drafts/${draft}/preview/page?${query}`;
const pdfPath = (query, draft = DRAFT) =>
  `/api/v1/design-drafts/${draft}/preview/pdf?${query}`;
const ASK = `design=${DESIGN}&sample=${SAMPLE}&scheme=light`;

/**
 * People, who may change the draft (`writers`), which keys ended, and a fake export service
 * that decides each ask as the actor it is given.
 */
function world({ configured = true } = {}) {
  const people = {};
  const state = { writers: new Set(), endedKeys: new Set() };
  const asks = [];
  const exports = {
    configured,
    pdf: async () => {
      throw new Error("not this route");
    },
    thumbnail: async () => {
      throw new Error("not this route");
    },
    designPicture: async (input) => {
      asks.push(input);
      if (!state.writers.has(input.actor.id))
        throw new RenderJobError("not-found", 404);
      if (input.actor.credential === "api-key" && input.apiKey !== true)
        throw new RenderJobError("not-found", 404);
      if (input.kind === "pdf")
        return {
          pdf: Buffer.from("%PDF-sample"),
          pageCount: 2,
          filename: "a-doc-proposed.pdf",
        };
      return {
        pages: [0, 1, 2].map((index) => ({
          index,
          png: PNG(index),
          width: input.width ?? 960,
          height: 540,
        })),
        hit: false,
      };
    },
  };
  const identity = {
    authenticate: async ({ sessionToken }) => {
      const who = people[String(sessionToken).replace(/^s-/, "")];
      if (!who) throw new IdentityError("authentication-required");
      return who.session;
    },
  };
  const limiter = createRateLimiter({ clock: () => START });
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
  return {
    state,
    asks,
    dependencies: { identity, storyExports: exports, renderImageKeys },
    join(name, { writer = true } = {}) {
      const who = person();
      people[name] = who;
      if (writer) state.writers.add(who.key.id);
      return who;
    },
  };
}

async function startServer(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-picture-route-"));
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

function call(port, path, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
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

/** The handler called directly, as the route table would; its refusal comes back public. */
async function direct(handler, dependencies, path, headers = {}) {
  const written = { headers: {}, status: null, body: null };
  const distinct = {};
  for (const [name, value] of Object.entries(headers))
    distinct[name.toLowerCase()] = [value];
  const req = {
    method: "GET",
    url: path,
    headers: Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
    ),
    headersDistinct: distinct,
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
  const params = { documentId: path.split("/")[4] };
  try {
    await handler({
      req,
      res,
      params,
      dependencies,
      requestId: randomUUID(),
    });
    return written;
  } catch (error) {
    const failure = publicError(error);
    return { ...written, status: failure.status, code: failure.code };
  }
}

test("the switch is on (owner decision 2026-12-18): the mounted addresses take a key", () => {
  assert.equal(DESIGN_PICTURE_KEYS, true);
});

test("a session opens one page or the whole PDF of a sample", async (t) => {
  const w = world();
  w.join("ann");
  const port = await startServer(t, w.dependencies);

  const first = await call(port, pagePath(ASK), cookie("ann"));
  assert.equal(first.status, 200);
  assert.equal(first.headers["content-type"], "image/png");
  assert.equal(first.headers["cache-control"], "no-store");
  assert.equal(first.headers["x-content-type-options"], "nosniff");
  assert.equal(
    first.headers["content-security-policy"],
    "default-src 'none'; sandbox",
  );
  assert.equal(first.headers["cross-origin-resource-policy"], "same-origin");
  assert.deepEqual(first.bytes, PNG(0));
  assert.deepEqual(
    { ...w.asks[0], actor: w.asks[0].actor.id },
    {
      actor: w.asks[0].actor.id,
      draftId: DRAFT,
      designId: DESIGN,
      sampleId: SAMPLE,
      theme: "light",
      kind: "png",
      apiKey: false,
    },
  );

  const third = await call(
    port,
    pagePath(`${ASK.replace("light", "dark")}&page=2&width=1280`),
    cookie("ann"),
  );
  assert.equal(third.status, 200);
  assert.deepEqual(third.bytes, PNG(2));
  assert.equal(w.asks[1].theme, "dark");
  assert.equal(w.asks[1].width, 1280);

  const beyond = await call(port, pagePath(`${ASK}&page=3`), cookie("ann"));
  assert.equal(beyond.status, 404);
  assert.equal(beyond.json.code, "not-found");

  const pdf = await call(port, pdfPath(ASK), cookie("ann"));
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers["content-type"], "application/pdf");
  assert.equal(
    pdf.headers["content-disposition"],
    'attachment; filename="a-doc-proposed.pdf"',
  );
  assert.equal(pdf.headers["cache-control"], "no-store");
  assert.equal(pdf.bytes.toString(), "%PDF-sample");
  assert.equal(w.asks[3].kind, "pdf");
  assert.equal(Object.hasOwn(w.asks[3], "width"), false);
});

test("the mounted addresses open for a personal API key as its person; a key with a session is 400", async (t) => {
  const w = world();
  const ann = w.join("ann");
  const port = await startServer(t, w.dependencies);
  for (const path of [pagePath(ASK), pdfPath(ASK)]) {
    const key = await call(port, path, bearer("ann"));
    assert.equal(key.status, 200);
    const ask = w.asks.at(-1);
    assert.equal(ask.actor.id, ann.key.id);
    assert.equal(ask.apiKey, true);
    const asked = w.asks.length;
    const both = await call(port, path, { ...bearer("ann"), ...cookie("ann") });
    assert.equal(both.status, 400);
    assert.equal(w.asks.length, asked, "both credentials reach no read");
  }
});

test("keys off: the addresses refuse a personal API key, alone or with a session", async () => {
  const w = world();
  w.join("ann");
  for (const kind of ["png", "pdf"]) {
    const handler = designPictureHandler({ kind, keys: false });
    const path = kind === "png" ? pagePath(ASK) : pdfPath(ASK);
    const key = await direct(handler, w.dependencies, path, bearer("ann"));
    assert.equal(key.status, 401, kind);
    assert.equal(key.headers["www-authenticate"], 'Bearer realm="atlas"');
    const both = await direct(handler, w.dependencies, path, {
      ...bearer("ann"),
      ...cookie("ann"),
    });
    assert.equal(both.status, 401, kind);
  }
  assert.equal(w.asks.length, 0, "a refused key reaches no read");
});

test("bad asks are 400, strangers 401, lost access 404, no render service 503", async (t) => {
  const w = world();
  w.join("ann");
  w.join("bob", { writer: false });
  const port = await startServer(t, w.dependencies);

  assert.equal((await call(port, pagePath(ASK))).status, 401);
  assert.equal((await call(port, pagePath(ASK), cookie("eve"))).status, 401);
  for (const query of [
    `design=${DESIGN}&sample=${SAMPLE}`,
    `design=${DESIGN.toUpperCase()}&sample=${SAMPLE}&scheme=light`,
    `design=nope&sample=${SAMPLE}&scheme=light`,
    `${ASK.replace("light", "sepia")}`,
    `${ASK}&page=30`,
    `${ASK}&page=-1`,
    `${ASK}&page=01`,
    `${ASK}&width=319`,
    `${ASK}&width=1921`,
    `${ASK}&width=640.5`,
    `${ASK}&extra=1`,
    `${ASK}&scheme=dark`,
  ])
    assert.equal(
      (await call(port, pagePath(query), cookie("ann"))).status,
      400,
      query,
    );
  for (const query of [`${ASK}&page=1`, `${ASK}&width=1280`])
    assert.equal((await call(port, pdfPath(query), cookie("ann"))).status, 400);
  assert.equal(
    (await call(port, pagePath(ASK, DRAFT.toUpperCase()), cookie("ann")))
      .status,
    400,
  );
  assert.equal(w.asks.length, 0, "bad asks reach no read");

  const stranger = await call(port, pagePath(ASK), cookie("bob"));
  assert.equal(stranger.status, 404);
  assert.equal(stranger.json.code, "not-found");

  const off = world({ configured: false });
  off.join("ann");
  const offPort = await startServer(t, off.dependencies);
  const unavailable = await call(offPort, pagePath(ASK), cookie("ann"));
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.json.code, "render-unavailable");
  assert.equal(unavailable.headers["retry-after"], undefined);
});

test("a picture that changed while drawing is 409, a busy service retries", async (t) => {
  const w = world();
  w.join("ann");
  const changed = new StoreError("export-parts-changed");
  let refusal = changed;
  w.dependencies.storyExports.designPicture = async () => {
    throw refusal;
  };
  const port = await startServer(t, w.dependencies);
  const conflict = await call(port, pagePath(ASK), cookie("ann"));
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.code, "export-parts-changed");
  refusal = new RenderJobError("capacity-exceeded", 429, { retryable: true });
  const busy = await call(port, pdfPath(ASK), cookie("ann"));
  assert.equal(busy.status, 429);
  assert.equal(busy.headers["retry-after"], "5");
});

test("keys on: every open is decided again as the key's person", async () => {
  const w = world();
  const ann = w.join("ann");
  for (const kind of ["png", "pdf"]) {
    const handler = designPictureHandler({ kind, keys: true });
    const path = kind === "png" ? pagePath(ASK) : pdfPath(ASK);
    const before = w.asks.length;
    const first = await direct(handler, w.dependencies, path, bearer("ann"));
    assert.equal(first.status, 200, kind);
    const second = await direct(handler, w.dependencies, path, bearer("ann"));
    assert.equal(second.status, 200, kind);
    const asked = w.asks.slice(before);
    assert.equal(asked.length, 2, "each open asks again");
    for (const ask of asked) {
      assert.equal(ask.actor.id, ann.key.id);
      assert.equal(ask.actor.credential, "api-key");
      assert.equal(ask.apiKey, true);
    }
    // A session still works, as itself, with no key allowance.
    const session = await direct(handler, w.dependencies, path, cookie("ann"));
    assert.equal(session.status, 200);
    assert.equal(w.asks.at(-1).apiKey, false);
  }
});

test("keys on: a revoked or expired key is 401, a lost draft or sample 404", async () => {
  const w = world();
  w.join("ann");
  w.join("cat");
  const handler = designPictureHandler({ kind: "png", keys: true });
  assert.equal(
    (await direct(handler, w.dependencies, pagePath(ASK), bearer("ann")))
      .status,
    200,
  );

  // Revoked or expired: authentication refuses the key, the /mcp challenge answers.
  w.state.endedKeys.add("ann");
  const ended = await direct(
    handler,
    w.dependencies,
    pagePath(ASK),
    bearer("ann"),
  );
  assert.equal(ended.status, 401);
  assert.equal(ended.headers["www-authenticate"], 'Bearer realm="atlas"');

  // The person may no longer change the draft or read the sample: the next open, with the
  // same key that just worked, is the same 404 as a stranger's.
  const cat = await direct(
    handler,
    w.dependencies,
    pagePath(ASK),
    bearer("cat"),
  );
  assert.equal(cat.status, 200);
  w.state.writers.delete(w.asks.at(-1).actor.id);
  for (const kind of ["png", "pdf"]) {
    const gone = await direct(
      designPictureHandler({ kind, keys: true }),
      w.dependencies,
      kind === "png" ? pagePath(ASK) : pdfPath(ASK),
      bearer("cat"),
    );
    assert.equal(gone.status, 404, kind);
    assert.equal(gone.code, "not-found");
  }

  // Both credentials at once, or a key sent from a web page, are refused before any read.
  w.join("dan");
  const asked = w.asks.length;
  const both = await direct(handler, w.dependencies, pagePath(ASK), {
    ...bearer("dan"),
    ...cookie("dan"),
  });
  assert.equal(both.status, 400);
  const fromPage = await direct(handler, w.dependencies, pagePath(ASK), {
    ...bearer("dan"),
    origin: "https://elsewhere.example",
  });
  assert.equal(fromPage.status, 403);
  assert.equal(w.asks.length, asked);
});
