/**
 * DG-227 story verb render images (owner decision 2026-11-07, "short-lived link"): each render's
 * imageUrl is a sealed link to GET /api/v1/stories/{documentId}/render-image that serves that
 * slide's PNG from the kept route render, for the person who asked only, for at most five
 * minutes. Fake manifest service, read adapter, grants and render service; the real tool, export
 * service, link service and server routes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  THUMBNAIL_CACHE_ENTRIES,
  THUMBNAIL_CACHE_TTL_MS,
  createStoryExports,
  storyPrintPageUrl,
} from "../../server/managed/story-exports.mjs";
import {
  STORY_RENDER_IMAGE_PURPOSE,
  STORY_RENDER_IMAGE_TTL_MS,
  createStoryRenderImages,
} from "../../server/managed/story-render-images.mjs";
import {
  createRenderGrantSeal,
  createStoryRenderImageSeal,
} from "../../server/managed/token-seal.mjs";
import {
  createCursorCodec,
  cursorContextFromActor,
} from "../../server/managed/cursors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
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
const OTHER_STORY = "00000000-0000-4000-8000-000000000077";
const TENANT = "33333333-3333-4333-8333-333333333333";
const ORIGIN = "https://atlas.example.test";
const HOST = "atlas.example.test";
const ETAG = `"${"a".repeat(43)}"`;
/** The default route's slide pages of the fixture, in route order. */
const SLIDES = ["s-open", "lib/s-a", "s-end"];
const KEYS = [{ id: "k1", key: randomBytes(32) }];
const START = 1_000_000;

/** One person: the API key actor an MCP call carries and a browser session actor. */
function person() {
  const id = randomUUID();
  const objectId = randomUUID();
  const base = {
    id,
    tenantId: TENANT,
    objectId,
    identityVersion: "1",
    verifiedAt: START - 1,
    expiresAt: START + 3_600_000,
    writableUntil: START + 3_600_000,
    eligible: true,
    complete: true,
    groupIds: [],
  };
  return {
    key: {
      ...base,
      sessionId: randomUUID(),
      sessionVersion: "1",
      credential: "api-key",
    },
    session: { ...base, sessionId: randomUUID(), sessionVersion: "1" },
  };
}

/**
 * The whole path: export service, link service, story tools and the server. `revoked` holds
 * principal IDs that may no longer read the story; `manifest` is what the manifest service
 * answers (mutable, the story's head moves with it).
 */
async function world(t, { cacheTtlMs, cacheEntries, cacheBytes } = {}) {
  const state = {
    clock: START,
    revoked: new Set(),
    manifest: structuredClone(fixture.manifest),
  };
  const jobs = [];
  const logs = [];
  const clock = () => state.clock;
  const readable = (actor) => !state.revoked.has(actor.id);
  const exports = createStoryExports({
    manifests: {
      manifest: async ({ actor, documentId }) => {
        if (documentId !== STORY || !readable(actor))
          throw new StoreError("not-found");
        return structuredClone(state.manifest);
      },
    },
    renderGrants: {
      origin: ORIGIN,
      mint: ({ jobId }) => ({ grant: `grant-${jobId}`, expiresAt: 0 }),
      end: () => {},
    },
    renderService: {
      run: async (job) => {
        jobs.push(job);
        if (job.kind === "measure") return { diagnostics: [] };
        return {
          pages: fixture.pages.map((page, index) => ({
            index,
            scene: page.key,
            kind: page.kind,
            png: Buffer.from(`png-${jobs.length}-${index}-${job.width}`),
            width: job.width,
            height: Math.round((job.width * 9) / 16),
          })),
        };
      },
    },
    logger: (entry) => logs.push(entry),
    clock,
    ...(cacheTtlMs ? { cacheTtlMs } : {}),
    ...(cacheEntries ? { cacheEntries } : {}),
    ...(cacheBytes ? { cacheBytes } : {}),
  });
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      if (documentId !== STORY || !readable(actor))
        throw new StoreError("not-found");
      return {
        value: {
          id: STORY,
          kind: "story",
          title: "Pitch",
          headRevisionId: state.manifest.revisionId,
        },
        etag: ETAG,
      };
    },
    getRevision: async ({ actor, documentId, revisionId }) => {
      if (documentId !== STORY || !readable(actor))
        throw new StoreError("not-found");
      if (revisionId !== HEAD && revisionId !== state.manifest.revisionId)
        throw new StoreError("not-found");
      return { id: revisionId, yaml: "---\nkind: story\n---\n" };
    },
  };
  const images = createStoryRenderImages({
    keys: KEYS,
    tenantId: TENANT,
    exports,
    reads,
    origin: ORIGIN,
    logger: (entry) => logs.push(entry),
    clock,
  });
  const tools = new Map(
    createManagedTools({
      reads,
      writes: {},
      stories: {
        contract: async () => {
          throw new StoreError("not-found");
        },
        manifest: async () => ({ scenes: [], sections: [] }),
        createStory: async () => ({}),
        measure: exports.measure,
        renderImages: images.render,
      },
    }).map((tool) => [tool.name, tool]),
  );
  const people = {};
  const port = await startServer(t, {
    identity: {
      origin: ORIGIN,
      authenticate: async ({ sessionToken }) => {
        const who = people[String(sessionToken).replace(/^s-/, "")];
        if (!who) throw new IdentityError("authentication-required");
        return who;
      },
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe: async () => {},
      csrf: async () => ({ token: "c".repeat(43) }),
    },
    storyExports: exports,
    storyRenderImages: images,
  });
  return {
    state,
    jobs,
    logs,
    port,
    exports,
    /** Signs `name` in: its browser session cookie authenticates as `actor`. */
    signIn: (name, actor) => {
      people[name] = actor;
    },
    render: (actor, args = {}) =>
      tools.get("story").run({
        actor,
        args: { verb: "render", documentId: STORY, ...args },
        requestId: randomUUID(),
        state: {},
      }),
    refusals: () =>
      logs
        .filter((entry) => entry.event === "story-render-image-refused")
        .map((entry) => entry.reason),
  };
}

async function startServer(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-story-render-image-"));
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

const cookie = (name) => ({ cookie: `__Host-atlas_session=s-${name}` });
/** The origin-relative target of an absolute link. */
const target = (url) => {
  const parsed = new URL(url);
  assert.equal(parsed.origin, ORIGIN);
  return `${parsed.pathname}${parsed.search}`;
};
const tokenOf = (url) => new URL(url).searchParams.get("token");
const imageTarget = (storyId, token) =>
  `/api/v1/stories/${storyId}/render-image?token=${token}`;
/** The public part of a refusal (the request ID differs per request). */
const publicPart = (response) => ({
  status: response.status,
  code: response.json?.code,
  error: response.json?.error,
});
const NOT_FOUND = { status: 404, code: "not-found", error: "Not found." };

test("a link lives at most as long as the kept render it is answered from (5 minutes)", () => {
  assert.equal(STORY_RENDER_IMAGE_TTL_MS, THUMBNAIL_CACHE_TTL_MS);
  assert.ok(STORY_RENDER_IMAGE_TTL_MS <= 5 * 60_000);
  assert.equal(STORY_RENDER_IMAGE_PURPOSE, "story-render-image");
});

test("story verb render gives each slide a link that serves its PNG to the same person, from one PNG job", async (t) => {
  const w = await world(t);
  const alice = person();
  w.signIn("alice", alice.session);
  const answer = await w.render(alice.key, { revisionId: HEAD });
  assert.deepEqual(
    answer.renders.map((render) => [render.slideId, render.step]),
    SLIDES.map((slideId) => [slideId, "last"]),
  );
  for (const render of answer.renders) {
    assert.equal(typeof render.imageUrl, "string");
    assert.ok(
      render.imageUrl.startsWith(
        `${ORIGIN}/api/v1/stories/${STORY}/render-image?token=`,
      ),
      render.imageUrl,
    );
  }
  // One measure job and one PNG job of the head's draft print page, at the asked width.
  assert.deepEqual(
    w.jobs.map((job) => [job.kind, job.width, job.pageUrl]),
    [
      ["measure", 960, storyPrintPageUrl(STORY, { draft: true })],
      ["png", 960, storyPrintPageUrl(STORY, { draft: true })],
    ],
  );
  // The token names nothing in plain text, and decoding it shows none of it either.
  for (const render of answer.renders) {
    const token = tokenOf(render.imageUrl);
    assert.match(token, /^[A-Za-z0-9_-]+$/);
    const decoded = Buffer.from(token, "base64url").toString("latin1");
    for (const secret of [
      STORY,
      HEAD,
      render.slideId,
      alice.key.id,
      alice.key.objectId,
      TENANT,
      STORY_RENDER_IMAGE_PURPOSE,
    ]) {
      assert.ok(!token.includes(secret), `token names ${secret}`);
      assert.ok(!decoded.includes(secret), `token bytes name ${secret}`);
    }
  }
  // The person, signed in in a browser, gets each slide's own picture.
  for (const render of answer.renders) {
    const response = await call(
      w.port,
      target(render.imageUrl),
      cookie("alice"),
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers["content-type"], "image/png");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    const index = fixture.pages.findIndex(
      (page) => page.key === render.slideId,
    );
    assert.equal(response.bytes.toString(), `png-2-${index}-960`);
  }
  // Serving never renders; a repeated call is answered from the kept render.
  assert.equal(w.jobs.length, 2);
  const again = await w.render(alice.key, { slides: ["s-end"] });
  assert.equal(w.jobs.length, 2, "measure and PNG renders are both kept");
  assert.equal(again.renders.length, 1);
  const end = await call(
    w.port,
    target(again.renders[0].imageUrl),
    cookie("alice"),
  );
  assert.equal(end.bytes.toString(), `png-2-${fixture.pages.length - 1}-960`);
  assert.deepEqual(w.refusals(), []);
});

test("another person, a tampered token, another kind of seal and another purpose get one 404", async (t) => {
  const w = await world(t);
  const alice = person();
  const bob = person();
  w.signIn("alice", alice.session);
  w.signIn("bob", bob.session);
  const { renders } = await w.render(alice.key);
  const url = renders[0].imageUrl;
  const token = tokenOf(url);
  const refused = [];
  const expectRefused = async (path, who, reason) => {
    const response = await call(w.port, path, cookie(who));
    assert.deepEqual(publicPart(response), NOT_FOUND, reason);
    assert.notEqual(response.headers["content-type"], "image/png");
    refused.push(reason);
    assert.deepEqual(w.refusals(), refused);
  };
  // Bob, signed in, with Alice's link.
  await expectRefused(target(url), "bob", "unopened");
  // A token with one character changed in its sealed body.
  const middle = Math.floor(token.length / 2);
  const flipped = `${token.slice(0, middle)}${token[middle] === "A" ? "B" : "A"}${token.slice(middle + 1)}`;
  await expectRefused(imageTarget(STORY, flipped), "alice", "unopened");
  // A public cursor and a render grant under the same keyring.
  const cursor = createCursorCodec({
    keys: KEYS,
    clock: () => w.state.clock,
  }).encode({
    purpose: "documents.list",
    context: cursorContextFromActor(alice.key, {
      tenantId: TENANT,
      policyVersion: "1",
    }),
    filters: {},
    limit: 50,
    position: STORY,
  });
  await expectRefused(imageTarget(STORY, cursor), "alice", "unopened");
  const grant = createRenderGrantSeal(KEYS).seal({
    tenantId: TENANT,
    origin: ORIGIN,
    claims: JSON.stringify({ story: STORY }),
  });
  await expectRefused(imageTarget(STORY, grant), "alice", "unopened");
  // Claims sealed for Alice under this kind of seal, but for another purpose.
  const claims = JSON.parse(
    JSON.stringify({
      v: 1,
      p: "story-thumbnail",
      sub: alice.key.id,
      s: STORY,
      r: HEAD,
      k: "s-open",
      t: "last",
      w: 960,
      exp: START + 60_000,
    }),
  );
  const seal = createStoryRenderImageSeal(KEYS);
  const otherPurpose = seal.seal({
    tenantId: TENANT,
    objectId: alice.key.objectId,
    claims: JSON.stringify(claims),
  });
  await expectRefused(imageTarget(STORY, otherPurpose), "alice", "purpose");
  // Claims naming another principal, sealed for Alice's object ID.
  const otherSubject = seal.seal({
    tenantId: TENANT,
    objectId: alice.key.objectId,
    claims: JSON.stringify({
      ...claims,
      p: STORY_RENDER_IMAGE_PURPOSE,
      sub: bob.key.id,
    }),
  });
  await expectRefused(
    imageTarget(STORY, otherSubject),
    "alice",
    "other-person",
  );
  // Alice's own link under another story's path.
  await expectRefused(imageTarget(OTHER_STORY, token), "alice", "other-story");
  // Garbage and an over-long token.
  await expectRefused(imageTarget(STORY, "not*a*token"), "alice", "unopened");
  await expectRefused(
    imageTarget(STORY, "A".repeat(4000)),
    "alice",
    "malformed",
  );
  // The genuine link still works for Alice, and nothing was drawn for any of this.
  const ok = await call(w.port, target(url), cookie("alice"));
  assert.equal(ok.status, 200);
  assert.equal(w.jobs.length, 2);
  // No session is 401 and no token is 400, as on every /api route.
  assert.equal((await call(w.port, target(url))).status, 401);
  assert.equal(
    (
      await call(
        w.port,
        `/api/v1/stories/${STORY}/render-image`,
        cookie("alice"),
      )
    ).status,
    400,
  );
});

test("an expired link is 404 while its render is still kept; a fresh call links it again", async (t) => {
  // A render kept longer than a link lives, so only the link's own expiry refuses.
  const w = await world(t, { cacheTtlMs: 3 * STORY_RENDER_IMAGE_TTL_MS });
  const alice = person();
  w.signIn("alice", alice.session);
  const first = await w.render(alice.key, { slides: ["s-open"] });
  w.state.clock += STORY_RENDER_IMAGE_TTL_MS - 1;
  assert.equal(
    (await call(w.port, target(first.renders[0].imageUrl), cookie("alice")))
      .status,
    200,
  );
  w.state.clock += 1;
  const late = await call(
    w.port,
    target(first.renders[0].imageUrl),
    cookie("alice"),
  );
  assert.deepEqual(publicPart(late), NOT_FOUND);
  assert.deepEqual(w.refusals(), ["expired"]);
  const fresh = await w.render(alice.key, { slides: ["s-open"] });
  assert.equal(w.jobs.length, 2, "answered from the kept renders");
  assert.equal(
    (await call(w.port, target(fresh.renders[0].imageUrl), cookie("alice")))
      .status,
    200,
  );
});

test("a link never outlives its linked render, and a dropped render is 404 without rendering", async (t) => {
  const w = await world(t, { cacheEntries: 1 });
  const alice = person();
  const bob = person();
  w.signIn("alice", alice.session);
  w.signIn("bob", bob.session);
  const { renders } = await w.render(alice.key, { slides: ["s-open"] });
  // Bob's render takes the only kept place: Alice's render is dropped.
  await w.render(bob.key, { slides: ["s-open"] });
  assert.equal(w.jobs.filter((job) => job.kind === "png").length, 2);
  const response = await call(
    w.port,
    target(renders[0].imageUrl),
    cookie("alice"),
  );
  assert.deepEqual(publicPart(response), NOT_FOUND);
  assert.deepEqual(w.refusals(), ["not-kept"]);
  assert.equal(w.jobs.filter((job) => job.kind === "png").length, 2);

  // DG-465: a link minted later from the kept render (a cache hit) links it again for 5 minutes
  // from that call, past the kept render's own 5 minutes from its draw, and then expires.
  const t2 = await world(t, {});
  t2.signIn("alice", alice.session);
  await t2.render(alice.key, { slides: ["s-open"] });
  t2.state.clock += STORY_RENDER_IMAGE_TTL_MS - 10_000;
  const later = await t2.render(alice.key, { slides: ["s-open"] });
  assert.equal(t2.jobs.length, 2, "the second call hits both kept renders");
  t2.state.clock += 10_000;
  const still = await call(
    t2.port,
    target(later.renders[0].imageUrl),
    cookie("alice"),
  );
  assert.equal(still.status, 200, JSON.stringify(t2.refusals()));
  t2.state.clock += STORY_RENDER_IMAGE_TTL_MS - 10_000;
  const gone = await call(
    t2.port,
    target(later.renders[0].imageUrl),
    cookie("alice"),
  );
  assert.deepEqual(publicPart(gone), NOT_FOUND);
  assert.deepEqual(t2.refusals(), ["expired"]);
  assert.equal(t2.jobs.length, 2, "serving never renders");
});

test("a person who may no longer read the story, or whose head moved on, gets 404 and no kept image", async (t) => {
  const w = await world(t);
  const alice = person();
  w.signIn("alice", alice.session);
  const { renders } = await w.render(alice.key, { slides: ["s-open"] });
  w.state.revoked.add(alice.key.id);
  const revoked = await call(
    w.port,
    target(renders[0].imageUrl),
    cookie("alice"),
  );
  assert.deepEqual(publicPart(revoked), NOT_FOUND);
  assert.deepEqual(w.refusals(), ["read-refused"]);
  w.state.revoked.delete(alice.key.id);
  assert.equal(
    (await call(w.port, target(renders[0].imageUrl), cookie("alice"))).status,
    200,
  );
  // A new head: the sealed revision is no longer what the person's manifest reads.
  w.state.manifest.revisionId = "44444444-4444-4444-8444-444444444444";
  const moved = await call(
    w.port,
    target(renders[0].imageUrl),
    cookie("alice"),
  );
  assert.deepEqual(publicPart(moved), NOT_FOUND);
  // Refused on the document's head, before the new head's plan is read.
  assert.deepEqual(w.refusals(), ["read-refused", "moved-head"]);
  assert.equal(w.jobs.length, 2);
});

test("a render too large to keep gives null image links instead of links that cannot open", async (t) => {
  const w = await world(t, { cacheBytes: 8 });
  const alice = person();
  const answer = await w.render(alice.key);
  assert.deepEqual(
    answer.renders.map((render) => render.imageUrl),
    [null, null, null],
  );
  assert.equal(w.jobs.filter((job) => job.kind === "png").length, 1);
});

/**
 * DG-465 (owner deck report 2026-11-29): links stopped working after a minute or two, and a page
 * loading several of them together got broken images. Each link of `links` serves five loads in
 * a row and all of them at once, at minute 0, minute 2 and just before minute 5 after it was
 * minted, while `fill` (if given) keeps other people's thumbnails filling every kept render place; at
 * minute 5 it is refused as expired, and another person is refused at every point.
 */
async function servesForItsLifetime(w, { links, fill = async () => {} }) {
  const expected = (url) => {
    const slide = links.find((link) => link.url === url).slideId;
    return fixture.pages.findIndex((page) => page.key === slide);
  };
  const pngJobs = () => w.jobs.filter((job) => job.kind === "png").length;
  for (const after of [0, 2 * 60_000, STORY_RENDER_IMAGE_TTL_MS - 1]) {
    w.state.clock = links.mintedAt + after;
    await fill();
    const jobsBefore = pngJobs();
    const one = links[0].url;
    for (let load = 0; load < 5; load++) {
      const response = await call(w.port, target(one), cookie("alice"));
      assert.equal(
        response.status,
        200,
        `load ${load + 1} of one link at +${after} ms: ${JSON.stringify(w.refusals())}`,
      );
      assert.match(response.bytes.toString(), new RegExp(`-${expected(one)}-`));
    }
    const together = await Promise.all(
      links.map((link) => call(w.port, target(link.url), cookie("alice"))),
    );
    assert.deepEqual(
      together.map((response) => response.status),
      links.map(() => 200),
      `${links.length} links at once at +${after} ms: ${JSON.stringify(w.refusals())}`,
    );
    together.forEach((response, index) =>
      assert.match(
        response.bytes.toString(),
        new RegExp(`-${expected(links[index].url)}-`),
      ),
    );
    const other = await call(w.port, target(one), cookie("bob"));
    assert.deepEqual(publicPart(other), NOT_FOUND);
    // Serving never renders: only the fill drew anything.
    assert.equal(pngJobs(), jobsBefore);
  }
  assert.deepEqual(
    [...new Set(w.refusals())],
    ["unopened"],
    "only the other person was refused",
  );
  w.state.clock = links.mintedAt + STORY_RENDER_IMAGE_TTL_MS;
  for (const link of links) {
    const late = await call(w.port, target(link.url), cookie("alice"));
    assert.deepEqual(publicPart(late), NOT_FOUND);
  }
  assert.equal(w.refusals().at(-1), "expired");
}

/** Other people's thumbnails of the story, enough to fill every kept render place. */
function thumbnailFill(w) {
  return async () => {
    for (let i = 0; i <= THUMBNAIL_CACHE_ENTRIES; i++)
      await w.exports.thumbnail({
        actor: person().session,
        storyId: STORY,
        scene: "s-open",
      });
  };
}

/** Six different links of one render: two verb render calls of every slide. */
async function sixLinks(w, actor) {
  const first = await w.render(actor);
  const second = await w.render(actor);
  const links = [...first.renders, ...second.renders].map((render) => ({
    slideId: render.slideId,
    url: render.imageUrl,
  }));
  assert.equal(new Set(links.map((link) => link.url)).size, 6);
  links.mintedAt = w.state.clock;
  return links;
}

test("a link serves repeated and concurrent loads for its whole lifetime while other renders fill the kept places", async (t) => {
  const w = await world(t);
  const alice = person();
  w.signIn("alice", alice.session);
  w.signIn("bob", person().session);
  const links = await sixLinks(w, alice.key);
  assert.equal(w.jobs.filter((job) => job.kind === "png").length, 1);
  await servesForItsLifetime(w, { links, fill: thumbnailFill(w) });
});

test("a link minted on a kept render four minutes old still serves for its own whole lifetime", async (t) => {
  for (const fill of [undefined, thumbnailFill]) {
    const w = await world(t);
    const alice = person();
    w.signIn("alice", alice.session);
    w.signIn("bob", person().session);
    await w.render(alice.key);
    w.state.clock += 4 * 60_000;
    const links = await sixLinks(w, alice.key);
    assert.equal(
      w.jobs.filter((job) => job.kind === "png").length,
      1,
      "the later links are minted on the kept render (a cache hit)",
    );
    await servesForItsLifetime(w, { links, fill: fill?.(w) });
  }
});

test("one person's many renders do not drop another person's links", async (t) => {
  const w = await world(t);
  const alice = person();
  const bob = person();
  w.signIn("alice", alice.session);
  w.signIn("bob", bob.session);
  const mine = await w.render(alice.key, { slides: ["s-open"] });
  // Bob renders at more widths than there are kept and linked places.
  const his = [];
  for (let i = 0; i <= THUMBNAIL_CACHE_ENTRIES; i++)
    his.push(await w.render(bob.key, { slides: ["s-open"], width: 400 + i }));
  const jobs = w.jobs.length;
  assert.equal(
    (await call(w.port, target(mine.renders[0].imageUrl), cookie("alice")))
      .status,
    200,
    JSON.stringify(w.refusals()),
  );
  // Bob's newest links serve; his oldest went first.
  assert.equal(
    (await call(w.port, target(his.at(-1).renders[0].imageUrl), cookie("bob")))
      .status,
    200,
  );
  assert.deepEqual(
    publicPart(
      await call(w.port, target(his[0].renders[0].imageUrl), cookie("bob")),
    ),
    NOT_FOUND,
  );
  assert.deepEqual(w.refusals(), ["not-kept"]);
  assert.equal(w.jobs.length, jobs, "serving never renders");
});
