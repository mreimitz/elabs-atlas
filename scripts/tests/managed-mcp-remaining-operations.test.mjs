import assert from "node:assert/strict";
import test from "node:test";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { mediaFacade } from "../../server/managed/mcp/media-tools.mjs";
import { IMAGE_DATA_MAX_CHARS } from "../../server/managed/mcp/image-tools.mjs";
import { classifyMessage } from "../../server/managed/mcp/protocol.mjs";
import { PUBLIC_GUARDED_VERBS } from "../../server/managed/mcp/public-edit.mjs";
import { storyTools } from "../../server/managed/mcp/story-tools.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { MEDIA_SERVICE_METHODS } from "../../server/managed/routes/media.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { createStoryResolution } from "../../server/managed/story-resolution.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

// The project and product facades are a new module (DG-335 E3): it loads inside each test
// body, so on a tree without it each test fails by itself instead of the whole file.
const projectProductModule = () =>
  import("../../server/managed/mcp/project-product-tools.mjs");

/**
 * DG-335 E3 (contract 4.2.0): the last planned operations as facade verbs.
 * Each verb calls the service its route calls, as the key's person; an
 * unwired service is the route's 503 (service-unavailable).
 */

const DOC = "11111111-1111-4111-8111-111111111111";
const FOLDER = "22222222-2222-4222-8222-222222222222";
const ASSET = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const REVISION = "55555555-5555-4555-8555-555555555555";
const ETAG = '"e-1"';
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const ACTOR = Object.freeze({ id: PERSON, credential: "api-key" });
const run = (tool, args, state = {}) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state });

/** An adapter whose methods record their calls in order. */
function recorder(answers) {
  const calls = [];
  const adapter = Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      async (input) => {
        calls.push([name, input]);
        if (answer instanceof Error) throw answer;
        return typeof answer === "function" ? answer(input) : answer;
      },
    ]),
  );
  return { adapter, calls };
}
const unavailable = (error) => error?.code === "unavailable";
/** The story facade over a story adapter (no reads, writes or flow needed by E3's verbs). */
const storyFacade = ({ stories }) =>
  storyTools({
    tool: (definition) => definition,
    reads: {},
    writes: {},
    // The story facade is offered with the contract, manifest and create.
    stories: { contract() {}, manifest() {}, createStory() {}, ...stories },
    flow: {},
    personalRootId: () => FOLDER,
  }).find((entry) => entry.name === "story");

test("media stage authorizes the upload before any bytes, then uploads under If-Match", async () => {
  const { adapter: assets, calls } = recorder({
    authorizeUpload: undefined,
    upload: { value: { id: ASSET }, etag: '"e-2"' },
  });
  const tool = mediaFacade({ media: {}, assets, maxBodyBytes: 1e7 });
  const value = await run(tool, {
    verb: "stage",
    documentId: DOC,
    expectedRevisionId: REVISION,
    etag: ETAG,
    data: PNG.toString("base64"),
    mediaType: "image/png",
  });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["authorizeUpload", "upload"],
  );
  assert.deepEqual(calls[0][1], { actor: ACTOR, documentId: DOC });
  const upload = calls[1][1];
  assert.equal(upload.actor, ACTOR);
  assert.equal(upload.documentId, DOC);
  assert.equal(upload.expectedRevisionId, REVISION);
  assert.equal(upload.ifMatch, ETAG);
  assert.equal(upload.declaredType, "image/png");
  assert.ok(Buffer.from(upload.bytes).equals(PNG));
  assert.deepEqual(value, {
    verb: "stage",
    asset: { id: ASSET },
    etag: '"e-2"',
  });
});

test("media stage: a refused upload authorization stops before the upload", async () => {
  const { adapter: assets, calls } = recorder({
    authorizeUpload: new StoreError("forbidden"),
    upload: { value: {}, etag: ETAG },
  });
  const tool = mediaFacade({ media: {}, assets, maxBodyBytes: 1e7 });
  await assert.rejects(
    run(tool, {
      verb: "stage",
      documentId: DOC,
      expectedRevisionId: REVISION,
      etag: ETAG,
      data: PNG.toString("base64"),
      mediaType: "image/png",
    }),
    (error) => error?.code === "forbidden",
  );
  assert.deepEqual(
    calls.map(([name]) => name),
    ["authorizeUpload"],
  );
});

test("media stage and promote answer service-unavailable without their adapters", async () => {
  const tool = mediaFacade({ media: {}, maxBodyBytes: 1e7 });
  await assert.rejects(
    run(tool, {
      verb: "stage",
      documentId: DOC,
      expectedRevisionId: REVISION,
      etag: ETAG,
      data: PNG.toString("base64"),
      mediaType: "image/png",
    }),
    unavailable,
  );
  await assert.rejects(
    run(tool, {
      verb: "promote",
      documentId: DOC,
      assetId: ASSET,
      folderId: FOLDER,
      title: "Logo",
    }),
    unavailable,
  );
});

test("media promote passes a generated Idempotency-Key and returns it", async () => {
  const { adapter: images, calls } = recorder({
    promoteImage: { value: { id: DOC, kind: "image" }, etag: ETAG },
  });
  const tool = mediaFacade({ media: {}, images, maxBodyBytes: 1e7 });
  const state = {};
  const value = await run(
    tool,
    {
      verb: "promote",
      documentId: DOC,
      assetId: ASSET,
      folderId: FOLDER,
      title: "Logo",
    },
    state,
  );
  const [[name, input]] = calls;
  assert.equal(name, "promoteImage");
  assert.equal(input.actor, ACTOR);
  assert.equal(input.documentId, DOC);
  assert.match(input.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.equal(value.idempotencyKey, input.idempotencyKey);
  assert.equal(state.idempotencyKey, input.idempotencyKey);
  assert.deepEqual(input.input, {
    assetId: ASSET,
    folderId: FOLDER,
    title: "Logo",
  });
});

test("story readiness defaults to the live publication; import-template authorizes before importing as kind mcp", async () => {
  const { adapter: stories, calls } = recorder({
    readiness: { story: DOC, ready: true, routes: [], notChecked: [] },
    authorizeImport: undefined,
    importTemplate: {
      value: { document: { id: DOC }, report: { slides: 1 } },
      etag: ETAG,
    },
  });
  const tool = storyFacade({ stories, maxBodyBytes: 1e8 });
  const ready = await run(tool, { verb: "readiness", documentId: DOC });
  assert.equal(ready.ready, true);
  assert.deepEqual(calls[0], [
    "readiness",
    { actor: ACTOR, documentId: DOC, view: "publication-live" },
  ]);
  const imported = await run(tool, {
    verb: "import-template",
    folderId: FOLDER,
    title: "Deck",
    data: Buffer.from("PK-template").toString("base64"),
  });
  assert.deepEqual(
    calls.slice(1).map(([name]) => name),
    ["authorizeImport", "importTemplate"],
  );
  assert.equal(calls[2][1].folderId, FOLDER);
  assert.ok(Buffer.from(calls[2][1].bytes ?? calls[2][1].data).length > 0);
  assert.deepEqual(imported.document, { id: DOC });
  assert.equal(imported.etag, ETAG);
});

test("story import-template refuses text that is not base64 before any service call", async () => {
  const { adapter: stories, calls } = recorder({
    authorizeImport: undefined,
    importTemplate: { value: {}, etag: ETAG },
  });
  const tool = storyFacade({ stories, maxBodyBytes: 1e8 });
  await assert.rejects(
    run(tool, {
      verb: "import-template",
      folderId: FOLDER,
      title: "Deck",
      data: "not base64!!",
    }),
    // The verb's own check of data, not an unknown verb's refusal.
    (error) =>
      error?.name === "ToolArgumentError" &&
      error.issues.some((issue) => /^data: .*base64/.test(issue)),
  );
  assert.deepEqual(calls, []);
  // The control: the same call with plain base64 reaches the import.
  await run(tool, {
    verb: "import-template",
    folderId: FOLDER,
    title: "Deck",
    data: Buffer.from("PK-template").toString("base64"),
  });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["authorizeImport", "importTemplate"],
  );
});

test("story readiness and import-template answer service-unavailable when unwired", async () => {
  const tool = storyFacade({ stories: {}, maxBodyBytes: 1e8 });
  await assert.rejects(
    run(tool, { verb: "readiness", documentId: DOC }),
    unavailable,
  );
  await assert.rejects(
    run(tool, {
      verb: "import-template",
      folderId: FOLDER,
      title: "Deck",
      data: Buffer.from("PK").toString("base64"),
    }),
    unavailable,
  );
});

test("project people changes send the etag as If-Match and store kind mcp", async () => {
  const { projectFacade } = await projectProductModule();
  const { adapter: projects, calls } = recorder({
    setProjectContributors: {
      value: { id: DOC, etag: '"p-2"' },
      etag: '"p-2"',
    },
    setProjectOwner: { value: { id: DOC, etag: '"p-3"' }, etag: '"p-3"' },
  });
  const tool = projectFacade({ projects, maxBodyBytes: 1e6 });
  const set = await run(tool, {
    verb: "set-contributors",
    documentId: DOC,
    etag: ETAG,
    subjects: [PERSON],
  });
  assert.equal(set.id, DOC);
  await run(tool, {
    verb: "set-owner",
    documentId: DOC,
    etag: ETAG,
    subject: PERSON,
  });
  for (const [, input] of calls) {
    assert.equal(input.actor, ACTOR);
    assert.equal(input.ifMatch, ETAG);
    assert.equal(input.revisionKind, "mcp");
  }
  assert.deepEqual(calls[0][1].input, { subjects: [PERSON] });
  assert.deepEqual(calls[1][1].input, { subject: PERSON });
});

test("project and product verbs answer service-unavailable without their methods", async () => {
  const { productFacade, projectFacade } = await projectProductModule();
  const project = projectFacade({ projects: {}, maxBodyBytes: 1e6 });
  await assert.rejects(
    run(project, { verb: "applications", documentId: DOC }),
    unavailable,
  );
  const product = productFacade({ products: {}, maxBodyBytes: 1e6 });
  await assert.rejects(
    run(product, {
      verb: "from-catalog",
      parentFolderId: FOLDER,
      catalog: "catalog/aws/s3",
    }),
    unavailable,
  );
});

test("product from-catalog answers an incomplete create as its route does", async () => {
  const { productFacade } = await projectProductModule();
  const failure = new StoreError("conflict");
  failure.created = { documentId: DOC, folderId: FOLDER };
  const { adapter: products } = recorder({
    createProductFromCatalog: failure,
  });
  const tool = productFacade({ products, maxBodyBytes: 1e6 });
  const value = await run(tool, {
    verb: "from-catalog",
    parentFolderId: FOLDER,
    catalog: "catalog/aws/s3",
  });
  assert.equal(value.documentId, DOC);
  assert.equal(value.icon, "none");
  assert.equal(value.incomplete.code, writeError(failure).code);
});

test("the Public guard covers the new changes as it covers their older twins", () => {
  assert.ok(PUBLIC_GUARDED_VERBS.story.includes("import-template"));
  // DG-452: every verb that changes the Media, not only upload and stage.
  assert.deepEqual([...PUBLIC_GUARDED_VERBS.media].sort(), [
    "create-folder",
    "delete-folder",
    "delete-item",
    "promote",
    "stage",
    "update-folder",
    "update-item",
    "upload",
  ]);
  assert.deepEqual([...PUBLIC_GUARDED_VERBS.project].sort(), [
    "set-contributors",
    "set-owner",
  ]);
  assert.deepEqual(PUBLIC_GUARDED_VERBS.product, ["from-catalog"]);
});

/* -------------------------------------------- through the MCP adapter's tool registry */

/**
 * An adapter whose every method (any name) records `[name, input]` and answers
 * `answers[name]` (an Error is thrown, a function is called with the input;
 * default `{}`), with the pagination and
 * tenant fields mcpAdapter checks on paged adapters.
 */
function anyRecorder(answers = {}, calls = []) {
  const fields = {
    pagination: { begin() {}, page() {} },
    tenantId: "tenant",
  };
  const adapter = new Proxy(fields, {
    get: (target, key) => {
      if (key === "then") return undefined;
      if (key in target) return target[key];
      return async (input) => {
        calls.push([key, input]);
        const answer = answers[key];
        if (answer instanceof Error) throw answer;
        if (typeof answer === "function") return answer(input);
        return answer === undefined ? {} : answer;
      };
    },
  });
  return { adapter, calls };
}

/** mcpAdapter over recording adapters; `extra` adds or replaces adapters. */
function adapterWith(extra = {}) {
  const any = () => anyRecorder().adapter;
  return mcpAdapter({
    authenticateBearer: async () => ({}),
    reads: any(),
    writes: any(),
    history: any(),
    deletions: any(),
    personal: any(),
    proposals: any(),
    moves: any(),
    ...extra,
  });
}

/** The API key's person as the endpoint authenticates it (cursor contexts need the session). */
const KEY_ACTOR = Object.freeze({
  ...ACTOR,
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 600_000,
});

/**
 * One tools/call through the adapter's protocol: `{ok, value, logs}` or
 * `{ok: false, code, logs}`, `logs` the events the call logged.
 */
async function callTool(protocol, name, args, actor = KEY_ACTOR) {
  const logs = [];
  const response = await protocol.request(
    classifyMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
    {
      actor,
      requestId: "req-1",
      logger: (event) => logs.push(event),
      bodyBytes: 512,
      era: "legacy",
      keep: () => {},
    },
  );
  assert.equal(response.error, undefined, JSON.stringify(response.error));
  const body = JSON.parse(response.result.content[0].text);
  return response.result.isError === true
    ? { ok: false, code: body.code, body, logs }
    : { ok: true, value: response.result.structuredContent ?? body, logs };
}

const MEDIA = () =>
  Object.fromEntries(
    MEDIA_SERVICE_METHODS.map((name) => [name, async () => ({ value: {} })]),
  );
const STAGE = Object.freeze({
  verb: "stage",
  documentId: DOC,
  expectedRevisionId: REVISION,
  etag: ETAG,
  data: PNG.toString("base64"),
  mediaType: "image/png",
});

test("registry: media stage asks the upload authorization first, and a refusal uploads nothing", async () => {
  const refused = anyRecorder({ authorizeUpload: new StoreError("not-found") });
  const { protocol } = adapterWith({ media: MEDIA(), assets: refused.adapter });
  const answer = await callTool(protocol, "media", STAGE);
  assert.deepEqual([answer.ok, answer.code], [false, "not-found"]);
  assert.deepEqual(
    refused.calls.map(([name]) => name),
    ["authorizeUpload"],
  );
  const allowed = anyRecorder({
    upload: { value: { id: ASSET }, etag: '"e-2"' },
  });
  const wired = adapterWith({ media: MEDIA(), assets: allowed.adapter });
  const staged = await callTool(wired.protocol, "media", STAGE);
  assert.equal(staged.ok, true, JSON.stringify(staged));
  assert.deepEqual(
    allowed.calls.map(([name]) => name),
    ["authorizeUpload", "upload"],
  );
  assert.equal(allowed.calls[1][1].ifMatch, ETAG);
  assert.ok(Buffer.from(allowed.calls[1][1].bytes).equals(PNG));
});

test("registry: project people changes and the template import store revision kind mcp", async () => {
  const projects = anyRecorder({
    setProjectContributors: { value: { id: DOC, etag: '"p-2"' } },
    setProjectOwner: { value: { id: DOC, etag: '"p-3"' } },
  });
  const templateImports = anyRecorder({
    importTemplate: {
      value: { document: { id: DOC }, report: {} },
      etag: ETAG,
    },
  });
  const { protocol } = adapterWith({
    projects: projects.adapter,
    stories: anyRecorder().adapter,
    templateImports: templateImports.adapter,
  });
  for (const args of [
    {
      verb: "set-contributors",
      documentId: DOC,
      etag: ETAG,
      subjects: [PERSON],
    },
    { verb: "set-owner", documentId: DOC, etag: ETAG, subject: PERSON },
  ]) {
    const answer = await callTool(protocol, "project", args);
    assert.equal(answer.ok, true, JSON.stringify(answer));
  }
  const people = projects.calls.filter(([name]) =>
    ["setProjectContributors", "setProjectOwner"].includes(name),
  );
  assert.equal(people.length, 2);
  for (const [name, input] of people)
    assert.equal(input.revisionKind, "mcp", name);
  const imported = await callTool(protocol, "story", {
    verb: "import-template",
    folderId: FOLDER,
    title: "Deck",
    data: Buffer.from("PK-template").toString("base64"),
  });
  assert.equal(imported.ok, true, JSON.stringify(imported));
  const [importCall] = templateImports.calls.filter(
    ([name]) => name === "importTemplate",
  );
  assert.equal(importCall[1].revisionKind, "mcp");
  assert.equal(importCall[1].folderId, FOLDER);
});

test("registry: every E3 verb answers service-unavailable when its service is not wired", async () => {
  // Media, projects, products and stories are offered; the asset services, the image
  // asset adapter, the MCP readiness and the template imports are not, and the
  // project and product adapters lack the E3 methods.
  const bare = (names) =>
    Object.fromEntries(names.map((name) => [name, async () => ({})]));
  const { protocol } = adapterWith({
    media: MEDIA(),
    stories: anyRecorder().adapter,
  });
  const cases = [
    ["media", STAGE],
    [
      "media",
      {
        verb: "promote",
        documentId: DOC,
        assetId: ASSET,
        folderId: FOLDER,
        title: "Logo",
      },
    ],
    ["story", { verb: "readiness", documentId: DOC }],
    [
      "story",
      {
        verb: "import-template",
        folderId: FOLDER,
        title: "Deck",
        data: Buffer.from("PK").toString("base64"),
      },
    ],
  ];
  for (const [name, args] of cases) {
    const answer = await callTool(protocol, name, args);
    assert.deepEqual(
      [answer.ok, answer.code],
      [false, "service-unavailable"],
      `${name} ${args.verb}`,
    );
    // The known state "not wired" (StoreError unavailable, as the route's 503), never a
    // TypeError from calling a missing method, which would log as a fault.
    const causes = answer.logs.flatMap((event) => event.cause ?? []);
    assert.ok(causes.length > 0, `${name} ${args.verb}: the failure is logged`);
    for (const cause of causes)
      assert.deepEqual(
        [cause.name, cause.code],
        ["StoreError", "unavailable"],
        `${name} ${args.verb}`,
      );
  }
  const { projectFacade, productFacade } = await projectProductModule();
  const project = projectFacade({ projects: bare([]), maxBodyBytes: 1e6 });
  const product = productFacade({ products: bare([]), maxBodyBytes: 1e6 });
  for (const [tool, args] of [
    [project, { verb: "uses", documentId: DOC }],
    [project, { verb: "applications", documentId: DOC }],
    [
      project,
      { verb: "set-contributors", documentId: DOC, etag: ETAG, subjects: [] },
    ],
    [
      project,
      { verb: "set-owner", documentId: DOC, etag: ETAG, subject: PERSON },
    ],
    [
      product,
      {
        verb: "from-catalog",
        parentFolderId: FOLDER,
        catalog: "catalog/aws/s3",
      },
    ],
  ]) {
    const error = await run(tool, args).then(
      () => null,
      (failure) => failure,
    );
    assert.equal(error?.code, "unavailable", args.verb);
    assert.equal(
      (tool.mapErrorFor?.(args) ?? tool.mapError)(error).code,
      "service-unavailable",
      args.verb,
    );
  }
});

test("registry: import-template refuses data that is not plain base64 before any service call", async () => {
  const templateImports = anyRecorder({
    importTemplate: {
      value: { document: { id: DOC }, report: {} },
      etag: ETAG,
    },
  });
  const { protocol } = adapterWith({
    stories: anyRecorder().adapter,
    templateImports: templateImports.adapter,
  });
  for (const data of [
    "not base64!!",
    "UEsDBA=",
    "UEsD\nBA==",
    "data:UEsDBA==",
  ]) {
    const answer = await callTool(protocol, "story", {
      verb: "import-template",
      folderId: FOLDER,
      title: "Deck",
      data,
    });
    assert.deepEqual(
      [answer.ok, answer.code],
      [false, "invalid-request"],
      JSON.stringify(data),
    );
    // The verb's own check of data, not an unknown verb's refusal.
    assert.ok(
      (answer.body.issues ?? []).some((issue) => /^data: .*base64/.test(issue)),
      JSON.stringify(answer.body),
    );
  }
  assert.deepEqual(templateImports.calls, []);
  // The control: plain base64 reaches the import's authorization and the import.
  const answer = await callTool(protocol, "story", {
    verb: "import-template",
    folderId: FOLDER,
    title: "Deck",
    data: "UEsDBA==",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(
    templateImports.calls.map(([name]) => name),
    ["authorize", "importTemplate"],
  );
});

test("registry: import-template takes data up to 3 MiB decoded and refuses 4 characters more", async () => {
  const templateImports = anyRecorder({
    importTemplate: {
      value: { document: { id: DOC }, report: {} },
      etag: ETAG,
    },
  });
  const { protocol } = adapterWith({
    stories: anyRecorder().adapter,
    templateImports: templateImports.adapter,
  });
  const args = (data) => ({
    verb: "import-template",
    folderId: FOLDER,
    title: "Deck",
    data,
  });
  const over = await callTool(
    protocol,
    "story",
    args("A".repeat(IMAGE_DATA_MAX_CHARS + 4)),
  );
  assert.deepEqual([over.ok, over.code], [false, "invalid-request"]);
  assert.deepEqual(templateImports.calls, [], "refused before any service");
  const largest = await callTool(
    protocol,
    "story",
    args("A".repeat(IMAGE_DATA_MAX_CHARS)),
  );
  assert.equal(largest.ok, true, JSON.stringify(largest.body));
  const imports = callsOf(templateImports, "importTemplate");
  assert.equal(imports.length, 1);
  // Exactly 3 MiB decoded reaches the import.
  assert.equal(imports[0][1].bytes.length, 3 * 1024 * 1024);
});

/** A story with one demo scene on its default route, as the resolver inspects it. */
function demoInspection() {
  const story = compileStory(
    `---
title: Demo
story:
  scenes:
    - { type: demo, id: sc-demo, title: Demo, ref: "https://frames.example/app", fallback: Demo picture }
  routes:
    - { id: rt-main, title: Main, default: true, stops: [sc-demo] }
---
`,
    [],
  ).story;
  const scene = story.scenes.find((entry) => entry.id === "sc-demo");
  return {
    manifest: {
      story: DOC,
      title: "Demo",
      revisionId: REVISION,
      scenes: [
        {
          id: "sc-demo",
          status: "ok",
          type: "demo",
          title: "Demo",
          documentId: DOC,
          revisionId: REVISION,
        },
      ],
      sections: [],
      routes: [],
      connections: [],
      diagnostics: [],
    },
    envelope: story,
    entries: new Map([["sc-demo", { type: "demo", entry: scene.entry }]]),
    settled: new Map(),
    changed: new Set(),
  };
}

test("composition: MCP story readiness reports demo framing notChecked and never asks link-info", async () => {
  // Owner decision 2026-11-23: Atlas makes no outside fetch on an assistant's behalf, so
  // composition gives MCP readiness its own instance without link-info, while the route's
  // readiness asks link-info for each demo address.
  const lookups = [];
  const store = {
    ready: async () => true,
    read: async () => {
      throw new StoreError("not-found");
    },
    transaction: async () => {
      throw new StoreError("not-found");
    },
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: {
      store,
      // The real resolution (manifests use it too) with this story's inspection.
      createStoryResolution: (config) => ({
        ...createStoryResolution(config),
        inspect: async () => demoInspection(),
      }),
      createLinkInfo: () => ({
        lookup: async ({ url }) => {
          lookups.push(url);
          return { url, frameable: true };
        },
      }),
    },
  });
  // The control: the route's readiness reaches link-info, which answers frameable.
  const route = await composed.dependencies.storyReadiness.check({
    actor: KEY_ACTOR,
    documentId: DOC,
  });
  assert.deepEqual(lookups, ["https://frames.example/app"]);
  assert.ok(!route.notChecked.includes("demo-framing"), route.notChecked);
  lookups.length = 0;
  const answer = await callTool(composed.dependencies.mcp.protocol, "story", {
    verb: "readiness",
    documentId: DOC,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.body));
  assert.equal(answer.value.verb, "readiness");
  assert.ok(
    answer.value.notChecked.includes("demo-framing"),
    JSON.stringify(answer.value.notChecked),
  );
  assert.deepEqual(lookups, [], "no outside fetch from MCP");
});

test("composition wires every E3 verb to its route's service", async () => {
  // A store every read and write of which is not-found: a verb whose service is
  // wired reaches it (not-found); an unwired one answers service-unavailable first.
  const store = {
    ready: async () => true,
    read: async () => {
      throw new StoreError("not-found");
    },
    transaction: async () => {
      throw new StoreError("not-found");
    },
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: { store },
  });
  const { protocol } = composed.dependencies.mcp;
  for (const name of ["media", "story", "project", "product"])
    assert.ok(protocol.toolNames().includes(name), name);
  // product from-catalog is left out: its service loads the private content engine
  // first, which a unit tree has not built, so it answers 503 here wired or not; the
  // DB suite runs it against the route.
  for (const [name, args] of [
    ["media", STAGE],
    [
      "media",
      {
        verb: "promote",
        documentId: DOC,
        assetId: ASSET,
        folderId: FOLDER,
        title: "Logo",
      },
    ],
    ["story", { verb: "readiness", documentId: DOC }],
    [
      "story",
      {
        verb: "import-template",
        folderId: FOLDER,
        title: "Deck",
        data: Buffer.from("PK").toString("base64"),
      },
    ],
    ["project", { verb: "uses", documentId: DOC }],
    ["project", { verb: "applications", documentId: DOC }],
    [
      "project",
      { verb: "set-contributors", documentId: DOC, etag: ETAG, subjects: [] },
    ],
    [
      "project",
      { verb: "set-owner", documentId: DOC, etag: ETAG, subject: PERSON },
    ],
  ]) {
    const answer = await callTool(protocol, name, args);
    assert.equal(answer.ok, false, `${name} ${args.verb}`);
    assert.notEqual(
      answer.code,
      "service-unavailable",
      `${name} ${args.verb}: wired to its route's service`,
    );
  }
});

/* ------------------------------------------- the Public guard over the E3 verbs */

const PUBLIC_FOLDER = "66666666-6666-4666-8666-666666666666";
const PERSONAL_TOP = "77777777-7777-4777-8777-777777777777";
const PUBLIC_DOC = "88888888-8888-4888-8888-888888888888";
const PUBLICATION = "99999999-9999-4999-8999-999999999999";
/** A second person, who may read PUBLIC_DOC's publication but not author it. */
const READER_ACTOR = Object.freeze({
  ...KEY_ACTOR,
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  sessionId: "key-2",
});
const PUBLIC_DOCUMENT = Object.freeze({
  id: PUBLIC_DOC,
  folderId: PUBLIC_FOLDER,
  title: "Platform",
  kind: "doc",
  visibility: "shared",
  headRevisionId: REVISION,
  publicationId: PUBLICATION,
  deletedAt: null,
});
const notFoundError = () => {
  throw new StoreError("not-found");
};

/**
 * mcpAdapter whose reads place PUBLIC_DOC in a Public folder (slot public-root): KEY_ACTOR
 * authors it, READER_ACTOR reads only its publication; every other document and folder is
 * not-found. `extra` adds the E3 verbs' adapters.
 */
function publicWorld(extra = {}) {
  const reads = anyRecorder({
    getDocument: ({ actor, documentId }) =>
      documentId === PUBLIC_DOC && actor.id === KEY_ACTOR.id
        ? { value: { ...PUBLIC_DOCUMENT, canEdit: true }, etag: ETAG }
        : notFoundError(),
    getFolder: ({ folderId }) =>
      folderId === PUBLIC_FOLDER
        ? { value: { id: PUBLIC_FOLDER, parentId: null, slot: "public-root" } }
        : notFoundError(),
  });
  const proposals = anyRecorder({
    getPublishedDocument: ({ documentId }) =>
      documentId === PUBLIC_DOC
        ? {
            document: PUBLIC_DOCUMENT,
            publication: { id: PUBLICATION, revisionId: REVISION },
          }
        : notFoundError(),
  });
  const personal = anyRecorder({
    personal: () => ({
      root: { value: { id: PERSONAL_TOP }, etag: '"top"' },
      items: [],
    }),
  });
  // The Personal top's one-entry page (personalRootId), as the cursor service pages it.
  personal.adapter.pagination = {
    begin: ({ limit }) => ({ position: null, limit }),
    page: ({ result }) => result,
  };
  return adapterWith({
    reads: reads.adapter,
    proposals: proposals.adapter,
    personal: personal.adapter,
    ...extra,
  });
}

/** The E3 change verbs of a Public document or folder, each with its adapter's recorder. */
function liveCases() {
  const item = {
    id: "i-1",
    folderId: null,
    name: "Logo",
    assetId: ASSET,
    etag,
  };
  const mediaFolder = { id: "f-1", parentId: null, name: "Diagrams", etag };
  const media = anyRecorder({
    upload: { value: item },
    // DG-452: the other Media changes, guarded as upload is.
    updateItem: { value: item },
    deleteItem: {},
    createFolder: { value: mediaFolder },
    updateFolder: { value: mediaFolder },
    deleteFolder: {},
  });
  const assets = anyRecorder({ upload: { value: { id: ASSET }, etag } });
  const images = anyRecorder({
    promoteImage: ({ actor }) =>
      actor.id === KEY_ACTOR.id
        ? { value: { id: DOC, kind: "image" }, etag }
        : notFoundError(),
  });
  const projects = anyRecorder({
    setProjectContributors: { value: { id: PUBLIC_DOC, etag } },
    setProjectOwner: { value: { id: PUBLIC_DOC, etag } },
  });
  const products = anyRecorder({
    createProductFromCatalog: ({ actor }) =>
      actor.id === KEY_ACTOR.id
        ? {
            documentId: DOC,
            folderId: FOLDER,
            iconDocumentId: null,
            icon: "catalog",
          }
        : notFoundError(),
  });
  const document = [
    [
      "media",
      {
        verb: "upload",
        documentId: PUBLIC_DOC,
        name: "Logo",
        data: PNG.toString("base64"),
        mediaType: "image/png",
      },
      media,
      "upload",
    ],
    ["media", { ...STAGE, documentId: PUBLIC_DOC }, assets, "upload"],
    [
      "media",
      {
        verb: "update-item",
        documentId: PUBLIC_DOC,
        itemId: ASSET,
        etag,
        name: "Logo v2",
      },
      media,
      "updateItem",
    ],
    [
      "media",
      { verb: "delete-item", documentId: PUBLIC_DOC, itemId: ASSET, etag },
      media,
      "deleteItem",
    ],
    [
      "media",
      { verb: "create-folder", documentId: PUBLIC_DOC, name: "Diagrams" },
      media,
      "createFolder",
    ],
    [
      "media",
      {
        verb: "update-folder",
        documentId: PUBLIC_DOC,
        folderId: FOLDER,
        etag,
        parentId: null,
      },
      media,
      "updateFolder",
    ],
    [
      "media",
      { verb: "delete-folder", documentId: PUBLIC_DOC, folderId: FOLDER, etag },
      media,
      "deleteFolder",
    ],
    [
      "project",
      {
        verb: "set-contributors",
        documentId: PUBLIC_DOC,
        etag: ETAG,
        subjects: [PERSON],
      },
      projects,
      "setProjectContributors",
    ],
    [
      "project",
      {
        verb: "set-owner",
        documentId: PUBLIC_DOC,
        etag: ETAG,
        subject: PERSON,
      },
      projects,
      "setProjectOwner",
    ],
  ];
  const folder = [
    [
      "media",
      {
        verb: "promote",
        documentId: DOC,
        assetId: ASSET,
        folderId: PUBLIC_FOLDER,
        title: "Logo",
      },
      images,
      "promoteImage",
    ],
    [
      "product",
      {
        verb: "from-catalog",
        parentFolderId: PUBLIC_FOLDER,
        catalog: "catalog/aws/s3",
      },
      products,
      "createProductFromCatalog",
    ],
  ];
  const { protocol } = publicWorld({
    media: media.adapter,
    assets: assets.adapter,
    images: images.adapter,
    projects: projects.adapter,
    products: products.adapter,
  });
  return { protocol, document, folder };
}
const etag = '"e-live"';
/** The calls of `method` on a recorder so far. */
const callsOf = (recorder, method) =>
  recorder.calls.filter(([name]) => name === method);

test("registry: without editLive every E3 change in Public is refused before its service", async () => {
  const { protocol, document, folder } = liveCases();
  for (const [name, args, recorder, method] of [...document, ...folder]) {
    const answer = await callTool(protocol, name, args);
    assert.deepEqual(
      [answer.ok, answer.code, answer.body?.reason],
      [false, "conflict", "public-live-edit-required"],
      `${name} ${args.verb}`,
    );
    assert.match(answer.body.hint, /editLive: true/, `${name} ${args.verb}`);
    assert.deepEqual(callsOf(recorder, method), [], `${name} ${args.verb}`);
  }
});

test("registry: with editLive a reader's change of a Public document is refused, an author's runs live", async () => {
  const { protocol, document } = liveCases();
  for (const [name, args, recorder, method] of document) {
    const live = { ...args, editLive: true };
    const reader = await callTool(protocol, name, live, READER_ACTOR);
    assert.deepEqual(
      [reader.ok, reader.code, reader.body?.reason],
      [false, "forbidden", "public-live-edit-refused"],
      `${name} ${args.verb}`,
    );
    assert.deepEqual(callsOf(recorder, method), [], `${name} ${args.verb}`);
    const author = await callTool(protocol, name, live);
    assert.equal(author.ok, true, JSON.stringify(author));
    assert.equal(author.value.live, true, `${name} ${args.verb}`);
    assert.equal(callsOf(recorder, method).length, 1, `${name} ${args.verb}`);
  }
});

test("registry: with editLive a change in a Public folder runs live; the service's refusal is the live refusal", async () => {
  const { protocol, folder } = liveCases();
  for (const [name, args, recorder, method] of folder) {
    const live = { ...args, editLive: true };
    const author = await callTool(protocol, name, live);
    assert.equal(author.ok, true, JSON.stringify(author));
    assert.equal(author.value.live, true, `${name} ${args.verb}`);
    // The service decides who may change the folder; its refusal is reported as the guard's.
    const reader = await callTool(protocol, name, live, READER_ACTOR);
    assert.deepEqual(
      [reader.ok, reader.code, reader.body?.reason],
      [false, "forbidden", "public-live-edit-refused"],
      `${name} ${args.verb}`,
    );
    assert.equal(callsOf(recorder, method).length, 2, `${name} ${args.verb}`);
  }
});

test("registry: import-template into a Public folder lands at the Personal top unless editLive", async () => {
  const templateImports = anyRecorder({
    importTemplate: ({ folderId }) => ({
      value: {
        document: { id: DOC, folderId, headRevisionId: REVISION },
        report: {},
      },
      etag: ETAG,
    }),
  });
  const { protocol } = publicWorld({
    stories: anyRecorder().adapter,
    templateImports: templateImports.adapter,
  });
  const args = {
    verb: "import-template",
    folderId: PUBLIC_FOLDER,
    title: "Deck",
    data: Buffer.from("PK-template").toString("base64"),
  };
  const personal = await callTool(protocol, "story", args, READER_ACTOR);
  assert.equal(personal.ok, true, JSON.stringify(personal));
  assert.equal(personal.value.live, false);
  assert.equal(personal.value.createdIn, "personal");
  assert.equal(personal.value.next.tool, "proposal_submit");
  assert.equal(personal.value.next.targetFolderId, PUBLIC_FOLDER);
  const live = await callTool(protocol, "story", { ...args, editLive: true });
  assert.equal(live.ok, true, JSON.stringify(live));
  assert.equal(live.value.live, true);
  assert.deepEqual(
    callsOf(templateImports, "importTemplate").map(
      ([, input]) => input.folderId,
    ),
    [PERSONAL_TOP, PUBLIC_FOLDER],
  );
});

test("composition offers verb promote over an image asset service without add, and no image_create", async () => {
  const store = {
    ready: async () => true,
    read: async () => {
      throw new StoreError("not-found");
    },
    transaction: async () => {
      throw new StoreError("not-found");
    },
    close: async () => {},
  };
  const promotes = [];
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: {
      store,
      createMediaServices: () => anyRecorder().adapter,
      // The image asset services with promote only: image_create's add is absent.
      createImageAssetServices: () => ({
        promote: async (input) => {
          promotes.push(input);
          return { value: { id: DOC, kind: "image" }, etag: ETAG };
        },
      }),
    },
  });
  const { protocol } = composed.dependencies.mcp;
  assert.ok(protocol.toolNames().includes("media"));
  assert.equal(protocol.toolNames().includes("image_create"), false);
  const answer = await callTool(protocol, "media", {
    verb: "promote",
    documentId: DOC,
    assetId: ASSET,
    folderId: FOLDER,
    title: "Logo",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(promotes.length, 1);
  assert.equal(promotes[0].documentId, DOC);
});

/* ------------------------------------------------- DG-294 S3: story verb used-by */

/** The Used by answer of a source story: one readable consumer, one counted. */
const CONSUMERS = Object.freeze({
  items: [
    {
      documentId: PUBLIC_DOC,
      title: "Quarterly review",
      instanceCount: 2,
      exits: ["done"],
      sections: [{ sectionId: "se-layer", instanceCount: 2, exits: ["done"] }],
    },
  ],
  unreadable: 1,
  capped: false,
});

test("story used-by asks the consumers service as the key's person for the source story", async () => {
  const { adapter: stories, calls } = recorder({ consumers: CONSUMERS });
  const tool = storyFacade({ stories });
  const answer = await run(tool, { verb: "used-by", documentId: DOC });
  assert.deepEqual(calls, [["consumers", { actor: ACTOR, documentId: DOC }]]);
  assert.deepEqual(answer.items, CONSUMERS.items);
  assert.equal(answer.unreadable, 1);
  assert.equal(answer.capped, false);
  // Unwired, it is the route's 503, never a TypeError.
  await assert.rejects(
    run(storyFacade({ stories: {} }), { verb: "used-by", documentId: DOC }),
    unavailable,
  );
});

test("registry: story used-by reaches storyConsumers, maps forbidden as the route, and is unavailable unwired", async () => {
  const consumersCalls = [];
  const storyConsumers = {
    consumers: async (input) => {
      consumersCalls.push(input);
      if (input.documentId === PUBLIC_DOC)
        throw new StoreError("forbidden", "store says no");
      return CONSUMERS;
    },
  };
  const { protocol } = adapterWith({
    stories: anyRecorder().adapter,
    storyConsumers,
  });
  const answer = await callTool(protocol, "story", {
    verb: "used-by",
    documentId: DOC,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.body));
  assert.equal(answer.value.verb, "used-by");
  assert.deepEqual(answer.value.items, CONSUMERS.items);
  assert.equal(answer.value.unreadable, 1);
  assert.equal(consumersCalls[0].actor.id, PERSON);
  assert.equal(consumersCalls[0].documentId, DOC);
  // A reader of the publication only: the route's 403 sentence, not the store's.
  const refused = await callTool(protocol, "story", {
    verb: "used-by",
    documentId: PUBLIC_DOC,
  });
  assert.deepEqual([refused.ok, refused.code], [false, "forbidden"]);
  assert.match(
    JSON.stringify(refused.body),
    /Only a person who may edit this story sees which stories use its sections\./,
  );
  // Without the service: service-unavailable.
  const bare = adapterWith({ stories: anyRecorder().adapter });
  const unwired = await callTool(bare.protocol, "story", {
    verb: "used-by",
    documentId: DOC,
  });
  assert.deepEqual([unwired.ok, unwired.code], [false, "service-unavailable"]);
  // A storyConsumers without consumers is a configuration error.
  assert.throws(
    () => adapterWith({ stories: anyRecorder().adapter, storyConsumers: {} }),
    /Invalid managed MCP adapter configuration/,
  );
});

test("composition wires story used-by to the Used by route's service", async () => {
  const seen = [];
  const store = {
    ready: async () => true,
    read: async () => {
      throw new StoreError("not-found");
    },
    transaction: async () => {
      throw new StoreError("not-found");
    },
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: {
      store,
      createStoryConsumers: () => ({
        consumers: async (input) => {
          seen.push(input);
          return CONSUMERS;
        },
      }),
    },
  });
  const answer = await callTool(composed.dependencies.mcp.protocol, "story", {
    verb: "used-by",
    documentId: DOC,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.body));
  assert.deepEqual(answer.value.items, CONSUMERS.items);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].documentId, DOC);
});
