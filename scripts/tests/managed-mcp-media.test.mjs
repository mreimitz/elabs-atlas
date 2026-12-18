// DG-335: the media facade (server/managed/mcp/media-tools.mjs): its
// convention, schemas, dispatch to the Media adapter, the upload's order and
// limits, error mapping, wiring and contract entry. The permission and
// refusal parity with the HTTP routes is the DB test
// scripts/integration/managed-mcp-media.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createImageAssetServices } from "../../server/managed/image-asset-services.mjs";
import { ImageFetchError } from "../../server/managed/image-fetch.mjs";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { GUIDE_TOPICS } from "../../server/managed/mcp/guide.mjs";
import { IMAGE_DATA_MAX_BYTES } from "../../server/managed/mcp/image-tools.mjs";
import { classifyMessage } from "../../server/managed/mcp/protocol.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import {
  MEDIA_SERVICE_METHODS,
  mediaError,
} from "../../server/managed/routes/media.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

// The facade module loads inside each test body, so on a tree without it each
// test fails by itself instead of the whole file failing to load.
const facadeModule = () => import("../../server/managed/mcp/media-tools.mjs");

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const DOC = "11111111-1111-4111-8111-111111111111";
const FOLDER = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const ETAG = '"m-1"';
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const ACTOR = Object.freeze({
  id: PERSON,
  credential: "api-key",
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 60_000,
});

/** A Media adapter that records its calls in order. */
function recorder(answers = {}) {
  const calls = [];
  const media = Object.fromEntries(
    MEDIA_SERVICE_METHODS.map((name) => [
      name,
      async (input) => {
        calls.push([name, input]);
        if (answers[name] instanceof Error) throw answers[name];
        return name in answers ? answers[name] : { value: { name } };
      },
    ]),
  );
  return { media, calls };
}
const run = (tool, args, state = {}) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state });

test("media follows the facade convention in group documents", async () => {
  const { mediaFacade } = await facadeModule();
  const media = mediaFacade({ media: {}, maxBodyBytes: 1 });
  assert.deepEqual(facadeProblems(media), []);
  assert.equal(media.name, "media");
  assert.equal(media.group, "documents");
  assert.equal(groupOf("media"), "documents");
  assert.deepEqual(Object.keys(media.facade.verbs), [
    "list",
    "upload",
    "update-item",
    "delete-item",
    "create-folder",
    "update-folder",
    "delete-folder",
    // DG-335 E3: uploadAsset and promoteImage.
    "stage",
    "promote",
  ]);
  for (const spec of Object.values(media.facade.verbs))
    for (const code of spec.errors)
      assert.ok(TOOL_ERROR_CODES.includes(code), code);
  assert.equal(media.annotations.readOnlyHint, false);
  assert.equal(media.annotations.destructiveHint, true);
  assert.equal(media.writeFor({ verb: "list", documentId: DOC }), false);
  for (const verb of Object.keys(media.facade.verbs).slice(1))
    assert.equal(media.writeFor({ verb, documentId: DOC }), true, verb);
  assert.equal(media.costFor({ verb: "list", documentId: DOC }), 2);
  assert.equal(media.costFor({ verb: "upload", documentId: DOC }), 4);
  assert.equal(media.cost, 4);
});

test("each verb's arguments are its own and validated before any call", async () => {
  const { mediaFacade } = await facadeModule();
  const { validate } = compileInput(
    mediaFacade({ media: {}, maxBodyBytes: 1 }).inputSchema,
  );
  assert.equal(validate({ verb: "list", documentId: DOC }), true);
  assert.equal(validate({ verb: "list" }), false);
  assert.equal(validate({ verb: "list", documentId: "nope" }), false);
  assert.equal(
    validate({ verb: "list", documentId: DOC, itemId: ITEM }),
    false,
    "list takes no item",
  );
  assert.equal(
    validate({
      verb: "upload",
      documentId: DOC,
      name: "a",
      url: "https://example.com/a.png",
    }),
    true,
  );
  assert.equal(
    validate({ verb: "upload", documentId: DOC, url: "https://e.com/a.png" }),
    false,
    "upload needs a name",
  );
  assert.equal(
    validate({
      verb: "update-item",
      documentId: DOC,
      itemId: ITEM,
      etag: ETAG,
      parentId: null,
    }),
    true,
  );
  assert.equal(
    validate({
      verb: "update-item",
      documentId: DOC,
      itemId: ITEM,
      etag: 'W/"weak"',
      name: "b",
    }),
    false,
  );
  assert.equal(
    validate({ verb: "delete-item", documentId: DOC, itemId: ITEM }),
    false,
    "delete needs the etag",
  );
  assert.equal(
    validate({
      verb: "delete-folder",
      documentId: DOC,
      folderId: FOLDER,
      etag: ETAG,
    }),
    true,
  );
  assert.equal(
    validate({ verb: "create-folder", documentId: DOC, name: "" }),
    false,
    "MediaName needs a character",
  );
});

test("upload authorizes before any decode reaches the service or any download", async () => {
  const { mediaFacade } = await facadeModule();
  const refused = new StoreError("not-found");
  const { media, calls } = recorder({ authorizeUpload: refused });
  const fetched = [];
  const tool = mediaFacade({
    media,
    fetchImage: async (input) => {
      fetched.push(input);
      return { bytes: PNG, contentType: "image/png" };
    },
    maxBodyBytes: 1,
  });
  await assert.rejects(
    run(tool, {
      verb: "upload",
      documentId: DOC,
      name: "a",
      url: "https://example.com/a.png",
    }),
    refused,
  );
  assert.deepEqual(fetched, [], "no download for a refused person");
  assert.deepEqual(
    calls.map(([name]) => name),
    ["authorizeUpload"],
  );
  assert.equal(tool.mapErrorFor({ verb: "upload" })(refused).code, "not-found");
});

test("upload by url downloads with the shared fetcher, then stores as the route does", async () => {
  const { mediaFacade } = await facadeModule();
  const { media, calls } = recorder({ upload: { value: { id: ITEM } } });
  const fetched = [];
  const tool = mediaFacade({
    media,
    fetchImage: async (input) => {
      fetched.push(input);
      return { bytes: PNG, contentType: "image/png" };
    },
    maxBodyBytes: 1,
  });
  const value = await run(tool, {
    verb: "upload",
    documentId: DOC,
    parentId: FOLDER,
    name: "Flow",
    url: "https://example.com/a.png",
  });
  assert.deepEqual(value, { verb: "upload", id: ITEM });
  assert.deepEqual(fetched, [
    { actor: ACTOR, url: "https://example.com/a.png" },
  ]);
  assert.deepEqual(
    calls.map(([name]) => name),
    ["authorizeUpload", "upload"],
  );
  const upload = calls[1][1];
  assert.equal(upload.actor, ACTOR);
  assert.equal(upload.documentId, DOC);
  assert.equal(upload.folderId, FOLDER);
  assert.equal(upload.name, "Flow");
  assert.equal(upload.contentType, "image/png");
  assert.equal(upload.requestId, "req-1");
  assert.ok(Buffer.isBuffer(upload.bytes));
  assert.deepEqual(upload.bytes, PNG);
});

test("upload by data keeps image_create's limits and leaves type checks to the service", async () => {
  const { mediaFacade } = await facadeModule();
  const { media, calls } = recorder();
  const tool = mediaFacade({ media, maxBodyBytes: 1 });
  await run(tool, {
    verb: "upload",
    documentId: DOC,
    name: "a",
    data: PNG.toString("base64"),
    mediaType: "image/png",
  });
  assert.equal(calls[1][1].folderId, null, "the top level by default");
  assert.equal(calls[1][1].contentType, "image/png");
  // Over the DG-313 bound: refused as an argument, before any service call.
  const big = Buffer.alloc(IMAGE_DATA_MAX_BYTES + 3).toString("base64");
  for (const args of [
    { data: big, mediaType: "image/png" },
    { data: PNG.toString("base64") },
    { data: "data:image/png;base64,AAAA", mediaType: "image/png" },
    {
      data: PNG.toString("base64"),
      mediaType: "image/png",
      url: "https://e.com/a.png",
    },
  ]) {
    const before = calls.length;
    await assert.rejects(
      run(tool, { verb: "upload", documentId: DOC, name: "a", ...args }),
      { name: "ToolArgumentError" },
    );
    assert.equal(calls.length, before);
  }
  // A forbidden type is the service's refusal, with the route's code.
  const refusal = new StoreError("invalid-upload");
  refusal.upload = {
    ok: false,
    status: 422,
    code: "validation-failed",
    message: "The file is not a PNG, JPEG, WebP or SVG image.",
  };
  const refusing = mediaFacade({
    media: recorder({ upload: refusal }).media,
    maxBodyBytes: 1,
  });
  const state = {};
  await assert.rejects(
    run(
      refusing,
      {
        verb: "upload",
        documentId: DOC,
        name: "a",
        data: "AAAA",
        mediaType: "image/gif",
      },
      state,
    ),
    refusal,
  );
  const mapped = refusing.mapErrorFor({ verb: "upload" })(refusal);
  assert.deepEqual(
    [mapped.status, mapped.code, mapped.message],
    [422, "validation-failed", refusal.upload.message],
  );
  assert.ok(state.hint);
});

test("a refused download answers as image_create, a private address as an argument", async () => {
  const { mediaFacade } = await facadeModule();
  const { media, calls } = recorder();
  const fails = (error) =>
    mediaFacade({
      media,
      fetchImage: async () => {
        throw error;
      },
      maxBodyBytes: 1,
    });
  const args = {
    verb: "upload",
    documentId: DOC,
    name: "a",
    url: "https://10.0.0.1/a.png",
  };
  await assert.rejects(run(fails(new ImageFetchError("disallowed")), args), {
    name: "ToolArgumentError",
  });
  const limited = new ImageFetchError("rate-limited", {
    retryAfterSeconds: 30,
  });
  const tool = fails(limited);
  const state = {};
  await assert.rejects(run(tool, args, state), limited);
  assert.equal(state.retryAfterSeconds, 30);
  const mapped = tool.mapErrorFor({ verb: "upload" })(limited);
  assert.equal(mapped.code, "image-download-limited");
  assert.deepEqual(tool.errorExtra(state).retryAfterSeconds, 30);
  // DG-536: the browser's words for a picture over the limit.
  const large = {};
  await assert.rejects(
    run(fails(new ImageFetchError("too-large")), args, large),
  );
  assert.match(large.hint, /^The image is larger than 12 MB\./);
  assert.ok(!calls.some(([name]) => name === "upload"));
  // Without a downloader a url is refused, never fetched some other way.
  await assert.rejects(run(mediaFacade({ media, maxBodyBytes: 1 }), args), {
    name: "ToolArgumentError",
  });
});

test("folder and item verbs call the route's methods with its inputs", async () => {
  const { mediaFacade } = await facadeModule();
  const { media, calls } = recorder({
    deleteItem: undefined,
    deleteFolder: undefined,
  });
  const tool = mediaFacade({ media, maxBodyBytes: 1 });
  await run(tool, { verb: "list", documentId: DOC });
  await run(tool, {
    verb: "update-item",
    documentId: DOC,
    itemId: ITEM,
    etag: ETAG,
    parentId: FOLDER,
  });
  assert.deepEqual(
    await run(tool, {
      verb: "delete-item",
      documentId: DOC,
      itemId: ITEM,
      etag: ETAG,
    }),
    { verb: "delete-item", documentId: DOC, itemId: ITEM, deleted: true },
  );
  await run(tool, { verb: "create-folder", documentId: DOC, name: "F" });
  await run(tool, {
    verb: "update-folder",
    documentId: DOC,
    folderId: FOLDER,
    etag: ETAG,
    name: "G",
    parentId: null,
  });
  assert.deepEqual(
    await run(tool, {
      verb: "delete-folder",
      documentId: DOC,
      folderId: FOLDER,
      etag: ETAG,
    }),
    { verb: "delete-folder", documentId: DOC, folderId: FOLDER, deleted: true },
  );
  const strip = ([name, { actor, ...rest }]) => {
    assert.equal(actor, ACTOR);
    return [name, rest];
  };
  assert.deepEqual(calls.map(strip), [
    ["list", { documentId: DOC }],
    [
      "updateItem",
      {
        documentId: DOC,
        itemId: ITEM,
        input: { folderId: FOLDER },
        ifMatch: ETAG,
        requestId: "req-1",
      },
    ],
    [
      "deleteItem",
      { documentId: DOC, itemId: ITEM, ifMatch: ETAG, requestId: "req-1" },
    ],
    [
      "createFolder",
      {
        documentId: DOC,
        input: { name: "F", parentId: null },
        requestId: "req-1",
      },
    ],
    [
      "updateFolder",
      {
        documentId: DOC,
        folderId: FOLDER,
        input: { name: "G", parentId: null },
        ifMatch: ETAG,
        requestId: "req-1",
      },
    ],
    [
      "deleteFolder",
      {
        documentId: DOC,
        folderId: FOLDER,
        ifMatch: ETAG,
        requestId: "req-1",
      },
    ],
  ]);
  // An update that changes nothing is refused before any call.
  const before = calls.length;
  await assert.rejects(
    run(tool, {
      verb: "update-item",
      documentId: DOC,
      itemId: ITEM,
      etag: ETAG,
    }),
    { name: "ToolArgumentError" },
  );
  assert.equal(calls.length, before);
});

test("failures map through the routes' own mappers", async () => {
  const { mediaFacade } = await facadeModule();
  const tool = mediaFacade({ media: {}, maxBodyBytes: 1 });
  assert.equal(tool.mapErrorFor({ verb: "list" }), domainError);
  for (const verb of ["update-item", "delete-item", "create-folder"])
    assert.equal(tool.mapErrorFor({ verb }), mediaError, verb);
  const busy = mediaError(new StoreError("folder-not-empty"));
  assert.deepEqual([busy.status, busy.code], [409, "conflict"]);
  // A reader's write and an unreadable document: not-found on every verb.
  for (const verb of Object.keys(tool.facade.verbs)) {
    const missing = tool.mapErrorFor({ verb })(new StoreError("not-found"));
    assert.deepEqual([missing.status, missing.code], [404, "not-found"], verb);
  }
});

test("composition offers the facade only with its adapter; mcpAdapter fails closed", async () => {
  const { mediaTools } = await facadeModule();
  const envelope = (bytes) => bytes + 16 * 1024;
  assert.deepEqual(mediaTools({ envelope }), []);
  assert.deepEqual(
    mediaTools({ envelope, media: recorder().media }).map((tool) => tool.name),
    ["media"],
  );
  const stub = new Proxy(
    {},
    { get: (target, key) => (key === "then" ? undefined : () => ({})) },
  );
  assert.equal(
    createManagedTools({ reads: stub, writes: stub }).some(
      (tool) => tool.name === "media",
    ),
    false,
  );
  assert.equal(
    createManagedTools({
      reads: stub,
      writes: stub,
      media: recorder().media,
    }).some((tool) => tool.name === "media"),
    true,
  );
  const base = {
    reads: stub,
    writes: stub,
    authenticateBearer: async () => ({}),
  };
  for (const name of MEDIA_SERVICE_METHODS) {
    const partial = recorder().media;
    delete partial[name];
    assert.throws(
      () => mcpAdapter({ ...base, media: partial }),
      /Invalid managed MCP/,
      name,
    );
  }
  assert.throws(
    () => mcpAdapter({ ...base, media: recorder().media, imageFetch: "x" }),
    /Invalid managed MCP/,
  );
});

test("composition hands the MCP adapter the one downloader image_create's service uses", async () => {
  // A store that holds no document: composition only builds services, and the
  // Public guard's reads of the upload's document (DG-335 E3) find nothing.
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
  const downloads = [];
  const downloaders = [];
  const imageServiceConfigs = [];
  const kept = [];
  const { media, calls } = recorder({ upload: { value: { id: ITEM } } });
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      mcpEnabled: true,
    },
    seams: {
      store,
      createMediaServices: () => media,
      createImageFetch: () => {
        const fetchImage = async (input) => {
          downloads.push(input);
          return { bytes: PNG, contentType: "image/png" };
        };
        downloaders.push(fetchImage);
        return { fetchImage };
      },
      createImageAssetServices: (config) => {
        imageServiceConfigs.push(config);
        return createImageAssetServices(config);
      },
      // DG-343 (D4c): the generic retry key's store (this store holds
      // nothing): every key is new and its answer is kept here.
      createMcpRetries: () => ({
        find: async () => null,
        record: async (args) => {
          kept.push(args);
        },
      }),
    },
  });
  // One downloader, and image_create's service holds it.
  assert.equal(downloaders.length, 1);
  const withDownloader = imageServiceConfigs.filter(
    (config) => config.fetchImage !== undefined,
  );
  assert.equal(withDownloader.length, 1);
  assert.equal(withDownloader[0].fetchImage, downloaders[0]);
  const names = composed.dependencies.mcp.protocol.toolNames();
  assert.ok(names.includes("image_create"));
  assert.ok(names.includes("media"));
  // The media facade's upload by url downloads through that same function.
  const url = "https://example.com/checkout.png";
  const response = await composed.dependencies.mcp.protocol.request(
    classifyMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "media",
        arguments: { verb: "upload", documentId: DOC, name: "Checkout", url },
      },
    }),
    {
      actor: ACTOR,
      requestId: "req-1",
      logger: () => {},
      bodyBytes: 256,
      era: "legacy",
      keep: () => {},
    },
  );
  assert.equal(response.error, undefined, JSON.stringify(response.error));
  assert.notEqual(response.result.isError, true, JSON.stringify(response));
  assert.deepEqual(downloads, [{ actor: ACTOR, url }]);
  assert.deepEqual(
    calls.map(([name]) => name),
    ["authorizeUpload", "upload"],
  );
  assert.equal(calls[1][1].contentType, "image/png");
  assert.deepEqual(calls[1][1].bytes, PNG);
  // The upload ran under the key it answers, kept once.
  const answer = JSON.parse(response.result.content[0].text);
  assert.match(answer.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.deepEqual(
    kept.map(({ key, tool, verb }) => [key, tool, verb]),
    [[answer.idempotencyKey, "media", "upload"]],
  );
});

test("the contract lists the facade with its operations, actions and version", () => {
  const mcp = contract["x-managed-mcp"];
  const byId = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId) byId.set(operation.operationId, operation);
  const entry = mcp.tools.find((tool) => tool.name === "media");
  assert.equal(entry.group, "documents");
  assert.deepEqual(entry.operations, [
    "listMedia",
    "uploadMedia",
    "importMediaFromLink",
    "updateMediaItem",
    "deleteMediaItem",
    "createMediaFolder",
    "updateMediaFolder",
    "deleteMediaFolder",
    // DG-335 E3 (4.2.0): document assets and their promotion.
    "uploadAsset",
    "promoteImage",
  ]);
  assert.deepEqual(entry.actions, [
    "mcp.connect",
    ...new Set(
      entry.operations.map((id) => byId.get(id)["x-authorization-action"]),
    ),
  ]);
  assert.ok(mcp.facades.offered.includes("media"));
  assert.ok(!mcp.exclusions.planned.some((e) => e.family === "media"));
  // Reading picture bytes stays excluded.
  const raw = mcp.exclusions.excluded.find((e) => e.family === "raw-bytes");
  assert.ok(raw);
  assert.equal(mcp.serverInfo.version, "4.68.0"); // DG-335 media to 3.20.0, DG-335 design to 3.21.0, DG-227 story facade to 4.0.0, DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-494 (admin_home_featured) to 4.30.0, DG-486 (find comments) to 4.31.0
  assert.ok(GUIDE_TOPICS.includes("media-and-people"));
});
