import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_RENDER_PAGES,
  RenderJobError,
  createMemoryRenderCache,
  createRequesterReader,
  parseRenderJobRequest,
  planRenderPages,
  renderCacheKey,
  renderReadAllowlist,
  renderReadScope,
  runRenderJob,
  stepBeats,
} from "../../server/managed/render-jobs.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { readFileSync } from "node:fs";

// DG-226 milestones 1 and 2: the render job contract, the requester-bound reader, the page read
// allowlist and the runner that calls the measured lint stage (L-201..L-203) through a renderer.
// The renderer here is a stub with the browser page's contract; the real page runs
// slide-measure.ts (DG-223c) and is not part of this unit test.

const STORY = "11111111-1111-4111-8111-111111111111";
const STORY_REV = "22222222-2222-4222-8222-222222222222";
const SECRET_DOC = "33333333-3333-4333-8333-333333333333";
const SECRET_REV = "44444444-4444-4444-8444-444444444444";
const LINKED_DOC = "55555555-5555-4555-8555-555555555555";
const LINKED_REV = "66666666-6666-4666-8666-666666666666";
const ALICE = { objectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "A" };
const BOB = { objectId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "B" };
const SECRET_TITLE = "Acquisition plan, do not share";

const slide = (id, extra = {}) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  capabilities: ["show"],
  documentId: STORY,
  revisionId: STORY_REV,
  ...extra,
});

/**
 * A stand-in for the DG-288 manifest service with the policy applied per actor: Bob may read
 * the shared section from SECRET_DOC, Alice may not and gets the resolver's three-key
 * placeholder. Nobody but Alice and Bob may read the story at all.
 */
function manifestService() {
  const calls = [];
  return {
    calls,
    async manifest({ actor, documentId, view }) {
      calls.push({ actor, documentId, view });
      if (documentId !== STORY || (actor !== ALICE && actor !== BOB))
        throw new StoreError("not-found");
      const bobReads = actor === BOB;
      return {
        story: STORY,
        title: "Pilot",
        revisionId: STORY_REV,
        resolvedAt: "2026-11-06T12:00:00.000Z",
        scenes: [
          slide("s-open", { beats: 3 }),
          slide("s-hidden"),
          {
            id: "s-map",
            status: "ok",
            type: "diagram",
            title: "Map",
            capabilities: ["show", "open-in-atlas"],
            documentId: LINKED_DOC,
            revisionId: LINKED_REV,
          },
          bobReads
            ? slide("in-sec/s-plan", {
                title: SECRET_TITLE,
                documentId: SECRET_DOC,
                revisionId: SECRET_REV,
              })
            : null,
          slide("s-end"),
        ].filter(Boolean),
        sections: [
          bobReads
            ? {
                id: "in-sec",
                status: "ok",
                title: SECRET_TITLE,
                parent: null,
                scenes: ["in-sec/s-plan"],
                details: [],
                complete: null,
                documentId: SECRET_DOC,
                revisionId: SECRET_REV,
              }
            : {
                id: "in-sec",
                status: "restricted",
                fallback: "Ask the owner.",
              },
        ],
        routes: [
          {
            id: "main",
            title: "",
            default: true,
            stops: ["s-open", "s-map", "in-sec", "s-end"],
          },
          { id: "short", title: "", default: false, stops: ["s-end"] },
        ],
        connections: [],
        diagnostics: [],
      };
    },
  };
}

/** The browser page's contract, recording what it was asked to draw. */
function stubRenderer({ measured = {}, fail = null } = {}) {
  const drawn = [];
  const prepared = [];
  return {
    drawn,
    prepared,
    async prepare({ manifest, allowlist }) {
      prepared.push({ manifest, allowlist });
      return { templateVersion: "1.2.0", rendererVersion: "r1" };
    },
    async drawSlide({ scene, beats, kind, width, signal }) {
      drawn.push({ scene, beats, kind, width });
      if (fail) return fail({ scene, signal });
      return {
        beats:
          kind === "png"
            ? beats.map((beat) => ({
                beat,
                imageKey: `${scene.id}-${beat}`,
                width,
                height: Math.round((width * 9) / 16),
              }))
            : undefined,
        diagnostics: measured[scene.id] ?? [],
      };
    },
  };
}

const overflow = {
  code: "L-201",
  severity: "error",
  stage: "measured",
  slide: "s-open",
  region: "left",
  element: null,
  range: null,
  message: "Content overflows the region by 11 px",
};

test("the job request is a closed union with defaults", () => {
  assert.deepEqual(parseRenderJobRequest({ kind: "measure", storyId: STORY }), {
    kind: "measure",
    storyId: STORY,
    view: "publication-live",
    route: "default",
    scenes: null,
    step: "all",
  });
  assert.deepEqual(
    parseRenderJobRequest({ kind: "png", storyId: STORY, scenes: ["s-end"] }),
    {
      kind: "png",
      storyId: STORY,
      view: "publication-live",
      route: "default",
      scenes: ["s-end"],
      step: "last",
      width: 960,
    },
  );
  for (const bad of [
    null,
    { kind: "pdf", storyId: STORY },
    { kind: "thumbnail", storyId: STORY },
    { kind: "measure", storyId: "not-a-uuid" },
    { kind: "measure", storyId: STORY, route: "short" },
    { kind: "measure", storyId: STORY, view: "revision-head" },
    { kind: "measure", storyId: STORY, width: 960 },
    { kind: "measure", storyId: STORY, actor: ALICE },
    { kind: "png", storyId: STORY, width: 4000 },
    { kind: "png", storyId: STORY, width: 960.5 },
    { kind: "measure", storyId: STORY, scenes: [] },
    { kind: "measure", storyId: STORY, scenes: ["s-a", "s-a"] },
    { kind: "measure", storyId: STORY, scenes: ["../etc"] },
    {
      kind: "measure",
      storyId: STORY,
      scenes: Array.from({ length: MAX_RENDER_PAGES + 1 }, (_, i) => `s-${i}`),
    },
    { kind: "measure", storyId: STORY, step: "middle" },
  ])
    assert.throws(
      () => parseRenderJobRequest(bad),
      (error) =>
        error instanceof RenderJobError &&
        error.code === "invalid-request" &&
        error.status === 400,
      JSON.stringify(bad),
    );
});

test("the reader is bound to an authenticated person and nobody else", async () => {
  const service = manifestService();
  for (const requester of [null, {}, { objectId: "service" }, "alice"])
    assert.throws(
      () => createRequesterReader({ requester, manifests: service }),
      TypeError,
    );
  const reader = createRequesterReader({
    requester: ALICE,
    manifests: service,
  });
  await reader.manifest({ storyId: STORY, view: "revision-live", actor: BOB });
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].actor, ALICE);
  assert.deepEqual(Object.keys(reader), ["manifest", "placedAssets"]);
  // DG-575: what the slides place is resolved as the same person, whoever the caller names.
  const asked = [];
  const placing = createRequesterReader({
    requester: ALICE,
    manifests: service,
    references: {
      slideReferences: async (input) => (asked.push(input), []),
    },
  });
  await placing.placedAssets(
    Object.assign(
      [{ key: "s-open", page: "slide", entry: slide("s-open"), actor: BOB }],
      { actor: BOB },
    ),
  );
  assert.equal(asked.length, 1);
  assert.equal(asked[0].actor, ALICE);
  assert.deepEqual(
    [asked[0].documentId, asked[0].revisionId],
    [STORY, STORY_REV],
  );
});

test("DG-575: the shared cache never crosses a person who may read a placed chart and one who may not", async () => {
  const chart = { documentId: LINKED_DOC, revisionId: SECRET_REV };
  const chartRead = `/api/v1/documents/${LINKED_DOC}/revisions/${SECRET_REV}/snapshot`;
  // Bob may read the chart on s-open, Alice may not.
  const references = {
    slideReferences: async ({ actor }) => [
      {
        slide: "s-open",
        embed: {
          directive: 0,
          name: "chart-asset",
          reference: `ws/${LINKED_DOC}`,
          ...(actor === BOB
            ? {
                status: "draft",
                target: { ...chart, publicationId: null, kind: "chart" },
              }
            : { status: "restricted" }),
        },
      },
    ],
  };
  const request = parseRenderJobRequest({
    kind: "png",
    storyId: STORY,
    scenes: ["s-open", "s-end"],
  });
  for (const order of [
    [BOB, ALICE],
    [ALICE, BOB],
  ]) {
    const cache = createMemoryRenderCache();
    const service = manifestService();
    for (const [turn, requester] of order.entries()) {
      const renderer = stubRenderer();
      await runRenderJob({
        request,
        reader: createRequesterReader({
          requester,
          manifests: service,
          references,
        }),
        renderer,
        cache,
      });
      // The slide with the chart is drawn for each of them; the slide without one is shared.
      assert.deepEqual(
        renderer.drawn.map((d) => d.scene.id),
        turn === 0 ? ["s-open", "s-end"] : ["s-open"],
      );
      assert.equal(
        renderer.prepared[0].allowlist.allows("GET", chartRead),
        requester === BOB,
      );
    }
  }
});

test("the worker cannot read what the requester cannot", async () => {
  const service = manifestService();
  const cache = createMemoryRenderCache();
  const request = parseRenderJobRequest({ kind: "png", storyId: STORY });

  // Bob may read the shared section: his job draws it and fills the shared cache.
  const forBob = stubRenderer();
  const bob = await runRenderJob({
    request,
    reader: createRequesterReader({ requester: BOB, manifests: service }),
    renderer: forBob,
    cache,
  });
  assert.ok(forBob.drawn.some((d) => d.scene.documentId === SECRET_DOC));
  assert.ok(bob.pages.some((p) => p.key === "in-sec/s-plan"));

  // Alice may not: the section is a placeholder page, never drawn, cached, looked up or shown.
  const gets = [];
  const spyCache = {
    get: (key) => (gets.push(key), cache.get(key)),
    set: (key, value) => cache.set(key, value),
  };
  const forAlice = stubRenderer();
  const alice = await runRenderJob({
    request,
    reader: createRequesterReader({ requester: ALICE, manifests: service }),
    renderer: forAlice,
    cache: spyCache,
  });
  assert.ok(
    service.calls
      .filter((c) => c.actor !== BOB)
      .every((c) => c.actor === ALICE),
  );
  assert.deepEqual(
    alice.pages.map((p) => [p.key, p.page]),
    [
      ["s-open", "slide"],
      ["s-map", "static-fallback"],
      ["in-sec", "placeholder"],
      ["s-end", "slide"],
    ],
  );
  assert.deepEqual(alice.pages[2], {
    key: "in-sec",
    page: "placeholder",
    status: "restricted",
    fallback: "Ask the owner.",
  });
  assert.ok(forAlice.drawn.every((d) => d.scene.documentId !== SECRET_DOC));
  const secretKey = renderCacheKey({
    scene: {
      id: "in-sec/s-plan",
      documentId: SECRET_DOC,
      revisionId: SECRET_REV,
    },
    templateVersion: "1.2.0",
    rendererVersion: "r1",
    kind: "png",
    beats: [0],
    width: 960,
  });
  assert.ok(cache.get(secretKey), "Bob's render of the section is cached");
  assert.ok(!gets.includes(secretKey), "Alice's job never looks it up");
  const text = JSON.stringify(alice);
  assert.ok(!text.includes(SECRET_DOC) && !text.includes(SECRET_TITLE));
  assert.ok(!text.includes(SECRET_REV));

  // Nor can her page fetch it: the allowlist from her manifest does not name the section.
  const { allowlist } = forAlice.prepared[0];
  assert.equal(
    allowlist.allows(
      "GET",
      `/api/v1/documents/${SECRET_DOC}/revisions/${SECRET_REV}`,
    ),
    false,
  );
  assert.equal(
    allowlist.allows(
      "GET",
      `/api/v1/documents/${STORY}/revisions/${STORY_REV}`,
    ),
    true,
  );
  assert.equal(
    forBob.prepared[0].allowlist.allows(
      "GET",
      `/api/v1/documents/${SECRET_DOC}/revisions/${SECRET_REV}`,
    ),
    true,
  );

  // A story she may not read at all: 404, nothing prepared, drawn or looked up.
  const stranger = { objectId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
  const forStranger = stubRenderer();
  gets.length = 0;
  await assert.rejects(
    runRenderJob({
      request,
      reader: createRequesterReader({
        requester: stranger,
        manifests: service,
      }),
      renderer: forStranger,
      cache: spyCache,
    }),
    (error) => error.code === "not-found" && error.status === 404,
  );
  assert.equal(forStranger.prepared.length, 0);
  assert.equal(forStranger.drawn.length, 0);
  assert.equal(gets.length, 0);
});

test("measured diagnostics come through the runner per scene, cached by content", async () => {
  const service = manifestService();
  const cache = createMemoryRenderCache();
  const logs = [];
  const renderer = stubRenderer({
    measured: {
      "s-open": [overflow],
      "s-end": [
        {
          ...overflow,
          code: "L-203",
          severity: "warn",
          slide: "s-end",
          region: null,
          element: "b-1",
          message: "Box b-1 is 20 px high",
        },
      ],
    },
  });
  const reader = createRequesterReader({
    requester: ALICE,
    manifests: service,
  });
  const request = parseRenderJobRequest({ kind: "measure", storyId: STORY });
  const first = await runRenderJob({
    request,
    reader,
    renderer,
    cache,
    logger: (e) => logs.push(e),
    jobId: "job-1",
  });
  assert.deepEqual(
    first.diagnostics.map((d) => [d.code, d.severity, d.scene, d.stage]),
    [
      ["L-201", "error", "s-open", "measured"],
      ["L-203", "warn", "s-end", "measured"],
    ],
  );
  assert.equal(first.valid, false);
  assert.deepEqual(renderer.drawn[0].beats, [0, 1, 2], "every beat of s-open");
  assert.equal(first.pages[0].images, undefined, "a measure job draws no PNG");
  assert.deepEqual(first.cache, { hits: 0, misses: 2 });

  const second = await runRenderJob({
    request,
    reader,
    renderer,
    cache,
    logger: (e) => logs.push(e),
  });
  assert.equal(renderer.drawn.length, 2, "the second job is served from cache");
  assert.deepEqual(second.cache, { hits: 2, misses: 0 });
  assert.deepEqual(second.diagnostics, first.diagnostics);
  assert.deepEqual(logs[0], {
    event: "render-job",
    jobId: "job-1",
    kind: "measure",
    outcome: "ok",
    ms: logs[0].ms,
    slides: 2,
    native: 1,
    placeholders: 1,
    cacheHits: 0,
    cacheMisses: 2,
  });
  assert.equal(logs[1].cacheHits, 2);
  assert.ok(!JSON.stringify(logs).includes(STORY));

  const clean = await runRenderJob({
    request,
    reader,
    renderer: stubRenderer(),
  });
  assert.equal(clean.valid, true);
  assert.deepEqual(clean.diagnostics, []);
});

test("a renderer answer outside the measured stage fails the job", async () => {
  const service = manifestService();
  const reader = createRequesterReader({
    requester: ALICE,
    manifests: service,
  });
  const request = parseRenderJobRequest({ kind: "measure", storyId: STORY });
  for (const bad of [
    { ...overflow, code: "L-101" },
    { ...overflow, stage: "brand" },
    { ...overflow, severity: "info" },
    "L-201",
  ])
    await assert.rejects(
      runRenderJob({
        request,
        reader,
        renderer: stubRenderer({ measured: { "s-open": [bad] } }),
      }),
      (error) => error.code === "render-failed" && error.status === 500,
    );
  const logs = [];
  await assert.rejects(
    runRenderJob({
      request,
      reader,
      renderer: stubRenderer({
        fail: () => {
          throw new Error("page crashed");
        },
      }),
      logger: (e) => logs.push(e),
    }),
    (error) => error.code === "render-failed" && error.retryable === true,
  );
  assert.equal(logs[0].outcome, "render-failed");
});

test("a job over its deadline stops with a retryable timeout", async () => {
  const service = manifestService();
  await assert.rejects(
    runRenderJob({
      request: parseRenderJobRequest({ kind: "measure", storyId: STORY }),
      reader: createRequesterReader({ requester: ALICE, manifests: service }),
      renderer: stubRenderer({
        fail: ({ signal }) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () =>
              reject(new Error("aborted")),
            ),
          ),
      }),
      deadlineMs: 20,
    }),
    (error) =>
      error.code === "render-timeout" &&
      error.status === 503 &&
      error.retryable === true,
  );
});

test("PNG jobs return one image per drawn beat", async () => {
  const service = manifestService();
  const result = await runRenderJob({
    request: parseRenderJobRequest({
      kind: "png",
      storyId: STORY,
      scenes: ["s-open", "s-hidden"],
      step: "all",
      width: 1920,
    }),
    reader: createRequesterReader({ requester: ALICE, manifests: service }),
    renderer: stubRenderer(),
  });
  assert.deepEqual(
    result.pages.map((p) => [
      p.key,
      p.images.map((i) => [i.beat, i.width, i.height]),
    ]),
    [
      [
        "s-open",
        [
          [0, 1920, 1080],
          [1, 1920, 1080],
          [2, 1920, 1080],
        ],
      ],
      ["s-hidden", [[0, 1920, 1080]]],
    ],
  );
  await assert.rejects(
    runRenderJob({
      request: parseRenderJobRequest({ kind: "png", storyId: STORY }),
      reader: createRequesterReader({ requester: ALICE, manifests: service }),
      renderer: stubRenderer({ fail: () => ({ beats: [], diagnostics: [] }) }),
    }),
    (error) => error.code === "render-failed",
  );
});

test("the plan follows the default route and refuses what it cannot place", async () => {
  const manifest = await manifestService().manifest({
    actor: BOB,
    documentId: STORY,
  });
  const keys = (request) =>
    planRenderPages(manifest, request).map((p) => `${p.key}:${p.page}`);
  assert.deepEqual(keys({ scenes: null }), [
    "s-open:slide",
    "s-map:native",
    "in-sec/s-plan:slide",
    "s-end:slide",
  ]);
  assert.ok(!keys({ scenes: null }).some((k) => k.startsWith("s-hidden")));
  assert.deepEqual(keys({ scenes: ["s-end", "s-hidden"] }), [
    "s-end:slide",
    "s-hidden:slide",
  ]);
  assert.throws(
    () => planRenderPages(manifest, { scenes: ["s-nope"] }),
    (e) => e.code === "unknown-scene" && e.status === 400,
  );
  assert.throws(
    () =>
      planRenderPages(
        {
          ...manifest,
          routes: manifest.routes.map((r) => ({ ...r, default: false })),
        },
        { scenes: null },
      ),
    (e) => e.code === "no-default-route" && e.status === 422,
  );
  // Owner decision 2026-11-20: `route` plans that route's stops, expanded as the default's.
  assert.deepEqual(keys({ scenes: null, route: "short" }), ["s-end:slide"]);
  assert.deepEqual(keys({ scenes: null, route: "main" }), [
    "s-open:slide",
    "s-map:native",
    "in-sec/s-plan:slide",
    "s-end:slide",
  ]);
  manifest.routes.push({
    id: "back",
    title: "",
    default: false,
    stops: ["s-end", "in-sec", "s-end"],
  });
  assert.deepEqual(keys({ scenes: null, route: "back" }), [
    "s-end:slide",
    "in-sec/s-plan:slide",
  ]);
  for (const route of ["nope", "default"])
    assert.throws(
      () => planRenderPages(manifest, { scenes: null, route }),
      (e) => e.code === "unknown-route" && e.status === 422,
      route,
    );
  // A named route needs no default route.
  assert.deepEqual(
    planRenderPages(
      {
        ...manifest,
        routes: manifest.routes.map((r) => ({ ...r, default: false })),
      },
      { scenes: null, route: "short" },
    ).map((p) => p.key),
    ["s-end"],
  );
  assert.deepEqual(stepBeats(3, "all"), [0, 1, 2]);
  assert.deepEqual(stepBeats(3, "last"), [2]);
  assert.deepEqual(stepBeats(undefined, "last"), [0]);
  assert.deepEqual(stepBeats(3, "first"), [0]);
});

test("the plan gives the print page's pages on the shared parity fixture", () => {
  // The print page (src/story-player/print/print-plan.ts) plans the same fixture; the service's
  // pages must line up with this plan one to one (story-print-plan-parity.test.mjs).
  const fixture = JSON.parse(
    readFileSync(
      new URL(
        "../../tests/fixtures/story-player/print-plan-parity.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const pages = planRenderPages(fixture.manifest, { scenes: null }).map(
    (page) =>
      page.page === "placeholder"
        ? {
            key: page.key,
            kind: "placeholder",
            status: page.status,
            fallback: page.fallback,
          }
        : {
            key: page.key,
            kind: page.page === "native" ? "static-fallback" : page.page,
          },
  );
  assert.deepEqual(pages, fixture.pages);
  // A placeholder page never carries the scene's entry (nothing of its title or source).
  for (const page of planRenderPages(fixture.manifest, { scenes: null }))
    if (page.page === "placeholder") assert.equal(page.entry, undefined);
});

test("the page read allowlist admits only the requester's reader routes", async () => {
  const manifest = await manifestService().manifest({
    actor: ALICE,
    documentId: STORY,
  });
  const origin = "https://atlas.example";
  const { allows } = renderReadAllowlist(manifest, { origin });
  const asset = "77777777-7777-4777-8777-777777777777";
  for (const ok of [
    `/api/v1/stories/${STORY}/manifest?view=publication-live`,
    `/api/v1/documents/${STORY}/revisions/${STORY_REV}`,
    `/api/v1/documents/${LINKED_DOC}/revisions/${LINKED_REV}`,
    `/api/v1/assets/${asset}/content`,
    `/api/v1/assets/${asset}/content?revisionId=${STORY_REV}`,
    `/api/v1/assets/${asset}/content?revisionId=${LINKED_REV}`,
    `/api/v1/documents/${LINKED_DOC}/revisions/${LINKED_REV}/snapshot`,
    "/api/v1/story-contract?template=corporate&version=1.2.0",
    `${origin}/api/v1/documents/${STORY}/revisions/${STORY_REV}`,
  ])
    assert.equal(allows("GET", ok), true, ok);
  for (const [method, denied] of [
    ["POST", `/api/v1/documents/${STORY}/revisions/${STORY_REV}`],
    ["GET", `/api/v1/documents/${SECRET_DOC}/revisions/${SECRET_REV}`],
    ["GET", `/api/v1/documents/${STORY}/visit`],
    ["GET", `/api/v1/documents/${STORY}/views`],
    ["GET", `/api/v1/stories/${SECRET_DOC}/manifest`],
    ["GET", "/api/session"],
    ["GET", "/mcp"],
    [
      "GET",
      `https://elsewhere.example/api/v1/documents/${STORY}/revisions/${STORY_REV}`,
    ],
    ["GET", `/api/v1/documents/${STORY}/revisions/${STORY_REV}/../../x`],
    ["GET", `/api/v1/assets/${asset}%2fcontent`],
    ["GET", `/api/v1//assets/${asset}/content`],
    ["GET", `/api/v1/assets/${asset}/content?revisionId=${STORY_REV}&x=1`],
    ["GET", "/api/v1/story-contract?template=Corporate"],
    // An asset at a revision outside the story, or a document id as the revision.
    ["GET", `/api/v1/assets/${asset}/content?revisionId=${SECRET_REV}`],
    ["GET", `/api/v1/assets/${asset}/content?revisionId=${STORY}`],
    ["GET", `/api/v1/documents/${SECRET_DOC}/revisions/${SECRET_REV}/snapshot`],
    ["GET", `/api/v1/documents/${STORY}/revisions/${LINKED_REV}/snapshot`],
    ["GET", `/api/v1/publications/${asset}/snapshot`],
  ])
    assert.equal(allows(method, denied), false, `${method} ${denied}`);
  assert.equal(
    renderReadAllowlist(manifest).allows(
      "GET",
      `${origin}/api/v1/documents/${STORY}/revisions/${STORY_REV}`,
    ),
    false,
    "without a configured origin only relative paths pass",
  );
});

test("the grant reads exactly the template publication the story's manifest names", () => {
  // The print page compiles every slide against the story's template and reads that
  // template's publication (its manifest and icons); without it every slide page is a 403
  // and the PDF fails `page-failed`. Only that one template publication is admitted.
  const template = "44444444-4444-4444-8444-444444444444";
  const other = "55555555-5555-4555-8555-555555555555";
  const asset = "77777777-7777-4777-8777-777777777777";
  const manifest = {
    story: STORY,
    revisionId: STORY_REV,
    template: {
      name: "corporate",
      version: "1.2.0",
      publicationId: template,
      pinned: false,
    },
    scenes: [],
    sections: [],
    routes: [],
  };
  assert.deepEqual(renderReadScope(manifest).publications, [template]);
  const { allows } = renderReadAllowlist(manifest);
  for (const ok of [
    `/api/v1/publications/${template}/snapshot`,
    `/api/v1/publications/${template}`,
    `/api/v1/publications/${template}/assets/${asset}/content`,
  ])
    assert.equal(allows("GET", ok), true, ok);
  for (const denied of [
    `/api/v1/publications/${other}/snapshot`,
    `/api/v1/publications/${other}/assets/${asset}/content`,
  ])
    assert.equal(allows("GET", denied), false, denied);
  // A manifest without a template pointer adds nothing.
  const { template: _, ...plain } = manifest;
  assert.deepEqual(renderReadScope(plain).publications, []);
});

test("the memory cache keeps at most its size, least recently used out", () => {
  const cache = createMemoryRenderCache({ maxEntries: 2 });
  cache.set("a", 1);
  cache.set("b", 2);
  cache.get("a");
  cache.set("c", 3);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a"), 1);
  assert.equal(cache.size, 2);
});
