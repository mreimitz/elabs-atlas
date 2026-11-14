import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

/**
 * DG-157 task 5: the Media client methods, the upload transport (fake XMLHttpRequest and the
 * fetch fallback), the strict parsers, the folder tree and the per-document listing store.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/src/managed/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient, ManagedApiError, MANAGED_ERROR_MESSAGES } =
  await load("client.ts");
const media = await load("document-media.ts");
const transport = await load("upload-transport.ts");
const { mediaActions, documentMediaState, configureManaged } = (
  await runnerImport(`${root}/scripts/tests/helpers/media-store-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = uuid(301);
const FOLDER = uuid(302);
const ITEM = uuid(303);
const ASSET = uuid(304);
const ETAG = '"media-etag-1"';
const AT = "2026-10-17T10:00:00.000Z";

const folderBody = (o = {}) => ({
  id: FOLDER,
  parentId: null,
  name: "Figures",
  createdAt: AT,
  etag: ETAG,
  ...o,
});
const itemBody = (o = {}) => ({
  id: ITEM,
  folderId: null,
  name: "Picture 1",
  kind: "picture",
  assetId: ASSET,
  contentType: "image/png",
  byteLength: 12,
  contentHash: "sha256:abc",
  createdAt: AT,
  createdBy: { id: uuid(305), displayName: "Ada Lovelace" },
  linkedInHead: false,
  etag: ETAG,
  ...o,
});
const listingBody = (o = {}) => ({
  documentId: DOC,
  revisionId: uuid(306),
  canWrite: true,
  limits: {
    maxPictureBytes: 5242880,
    maxItems: 1000,
    maxFolders: 100,
    maxDepth: 4,
  },
  folders: [folderBody()],
  items: [itemBody()],
  ...o,
});
const file = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
const input = (o = {}) => ({
  file: file(),
  name: "Picture 1",
  contentType: "image/png",
  ...o,
});

/** A scripted fake XMLHttpRequest; `script(xhr)` drives events once `send` is called. */
function fakeXhr(script) {
  const instances = [];
  class FakeXhr {
    constructor() {
      this.upload = {};
      this.headers = {};
      this.status = 0;
      this.responseText = "";
      instances.push(this);
    }
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(name, value) {
      this.headers[name] = value;
    }
    getAllResponseHeaders() {
      return this.responseHeaders ?? "";
    }
    send(body) {
      this.body = body;
      queueMicrotask(() => script(this));
    }
    abort() {
      this.aborted = true;
      this.onabort?.();
    }
  }
  return { FakeXhr, instances };
}

async function withXhr(script, run) {
  const { FakeXhr, instances } = fakeXhr(script);
  globalThis.XMLHttpRequest = FakeXhr;
  try {
    return await run(instances);
  } finally {
    delete globalThis.XMLHttpRequest;
  }
}

const csrfRoute = { "GET /api/auth/csrf": () => respond(200, { token: CSRF }) };
const uploadPath = `/api/v1/documents/${DOC}/media/items`;

test("progress events arrive in order and the picture is parsed with its ETag", async () => {
  const seen = [];
  const { fetcher } = scriptedFetch(csrfRoute);
  await withXhr(
    (xhr) => {
      xhr.upload.onprogress({ loaded: 1, total: 3, lengthComputable: true });
      xhr.upload.onprogress({ loaded: 3, total: 3, lengthComputable: true });
      xhr.status = 201;
      xhr.responseText = JSON.stringify(itemBody());
      xhr.responseHeaders = `Content-Type: application/json\r\netag: ${ETAG}\r\n`;
      xhr.onload();
    },
    async (instances) => {
      const client = createManagedClient(fetcher);
      const result = await client.uploadMediaPicture(
        DOC,
        input({ folderId: FOLDER }),
        {
          onProgress: (sent, total) => seen.push([sent, total]),
        },
      );
      assert.deepEqual(result, { value: itemBody(), etag: ETAG });
      const xhr = instances[0];
      assert.equal(xhr.method, "POST");
      assert.equal(xhr.url, uploadPath);
      assert.equal(xhr.headers["X-CSRF-Token"], CSRF);
      assert.equal(xhr.headers["If-Match"], undefined);
      assert.deepEqual([...xhr.body.keys()].sort(), [
        "contentType",
        "file",
        "folderId",
        "name",
      ]);
      assert.equal(xhr.body.get("folderId"), FOLDER);
    },
  );
  assert.deepEqual(seen, [
    [1, 3],
    [3, 3],
  ]);
});

test("folderId is left out for the top level and malformed ids never leave the client", async () => {
  const { fetcher, calls } = scriptedFetch(csrfRoute);
  await withXhr(
    (xhr) => {
      xhr.status = 201;
      xhr.responseText = JSON.stringify(itemBody());
      xhr.responseHeaders = `ETag: ${ETAG}`;
      xhr.onload();
    },
    async (instances) => {
      const client = createManagedClient(fetcher);
      await client.uploadMediaPicture(DOC, input({ folderId: null }));
      assert.equal(instances[0].body.has("folderId"), false);
      await assert.rejects(
        client.uploadMediaPicture(DOC, input({ folderId: "nope" })),
        (e) => e.code === "invalid-request",
      );
      await assert.rejects(
        client.uploadMediaPicture("nope", input()),
        (e) => e.code === "invalid-request",
      );
      assert.equal(instances.length, 1);
    },
  );
  assert.equal(calls.length, 1);
});

test("an abort rejects as AbortError and stops progress", async () => {
  const { fetcher } = scriptedFetch(csrfRoute);
  const controller = new AbortController();
  const seen = [];
  await withXhr(
    (xhr) => {
      xhr.upload.onprogress({ loaded: 1, total: 3, lengthComputable: true });
      controller.abort();
      xhr.upload.onprogress?.({ loaded: 2, total: 3, lengthComputable: true });
    },
    async (instances) => {
      const client = createManagedClient(fetcher);
      await assert.rejects(
        client.uploadMediaPicture(DOC, input(), {
          signal: controller.signal,
          onProgress: (s) => seen.push(s),
        }),
        (e) => e instanceof DOMException && e.name === "AbortError",
      );
      assert.equal(instances[0].aborted, true);
    },
  );
  assert.deepEqual(seen, [1]);
  // A signal already aborted never opens a request.
  await withXhr(
    () => assert.fail("must not send"),
    async (instances) => {
      await assert.rejects(
        transport.defaultUploadTransport()({
          url: "/x",
          method: "POST",
          headers: {},
          body: new FormData(),
          signal: AbortSignal.abort(),
        }),
        (e) => e.name === "AbortError",
      );
      assert.equal(instances.length, 0);
    },
  );
});

test("a network error or dropped connection is the network code with the upload sentence", async () => {
  const { fetcher } = scriptedFetch(csrfRoute);
  for (const event of ["onerror", "ontimeout"]) {
    await withXhr(
      (xhr) => xhr[event](),
      async () => {
        const client = createManagedClient(fetcher);
        await assert.rejects(
          client.uploadMediaPicture(DOC, input()),
          (e) =>
            e instanceof ManagedApiError &&
            e.code === "network" &&
            e.status === 0 &&
            e.retryable &&
            e.message === "The upload took too long or the connection dropped.",
        );
      },
    );
  }
});

test("without XMLHttpRequest the fetcher carries the upload, without progress", async () => {
  assert.equal(typeof XMLHttpRequest, "undefined");
  const { fetcher, calls } = scriptedFetch({
    ...csrfRoute,
    [`POST ${uploadPath}`]: () => respond(201, itemBody(), { ETag: ETAG }),
  });
  let progress = 0;
  const client = createManagedClient(fetcher);
  const result = await client.uploadMediaPicture(DOC, input(), {
    onProgress: () => progress++,
  });
  assert.deepEqual(result, { value: itemBody(), etag: ETAG });
  assert.equal(progress, 0);
  const post = calls.find((c) => c.key === `POST ${uploadPath}`);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.equal(post.headers.get("Content-Type"), null);
  assert.ok(post.body instanceof FormData);
});

test("fetch fallback: a thrown fetch is the network error, an abort stays an abort", async () => {
  const failing = createManagedClient(async (url) => {
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    throw new TypeError("fetch failed");
  });
  await assert.rejects(
    failing.uploadMediaPicture(DOC, input()),
    (e) => e.code === "network" && /connection dropped/.test(e.message),
  );
  const aborting = createManagedClient(async (url) => {
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    throw new DOMException("x", "AbortError");
  });
  await assert.rejects(
    aborting.uploadMediaPicture(DOC, input()),
    (e) => e.name === "AbortError",
  );
});

test("one retry on csrf-invalid with a fresh token, then the refusal stands", async () => {
  let tokens = 0;
  let posts = 0;
  const fetcher = async (url) => {
    if (url === "/api/auth/csrf") {
      tokens++;
      return respond(200, { token: CSRF });
    }
    posts++;
    return posts === 1
      ? respond(403, errorBody("csrf-invalid"))
      : respond(201, itemBody(), { ETag: ETAG });
  };
  const client = createManagedClient(fetcher);
  assert.equal((await client.uploadMediaPicture(DOC, input())).etag, ETAG);
  assert.deepEqual([tokens, posts], [2, 2]);

  posts = -10;
  const stubborn = createManagedClient(async (url) =>
    url === "/api/auth/csrf"
      ? respond(200, { token: CSRF })
      : respond(403, errorBody("csrf-invalid")),
  );
  await assert.rejects(
    stubborn.uploadMediaPicture(DOC, input()),
    (e) => e.code === "csrf-invalid",
  );
});

test("each new refusal code parses to its plain sentence", async () => {
  const cases = [
    [
      "media-in-use",
      409,
      "This picture is used in the document. Remove it from the text first.",
    ],
    [
      "media-name-taken",
      409,
      "Another item in this folder already has that name.",
    ],
    ["media-full", 409, "This document's Media folder is full."],
    [
      "media-move-invalid",
      409,
      "A folder can't be moved into itself or nested more than four levels deep.",
    ],
  ];
  for (const [code, status, sentence] of cases) {
    assert.equal(MANAGED_ERROR_MESSAGES[code], sentence);
    const { fetcher } = scriptedFetch({
      ...csrfRoute,
      [`POST ${uploadPath}`]: () =>
        respond(status, errorBody(code, "server words")),
    });
    await assert.rejects(
      withXhr(
        (xhr) => {
          xhr.status = status;
          xhr.responseText = JSON.stringify(errorBody(code, "server words"));
          xhr.onload();
        },
        () => createManagedClient(fetcher).uploadMediaPicture(DOC, input()),
      ),
      (e) =>
        e instanceof ManagedApiError &&
        e.code === code &&
        e.status === status &&
        e.message === "server words" &&
        e.requestId === "req-1",
    );
  }
  // A non-JSON failure keeps its status and reads as a service problem.
  await assert.rejects(
    withXhr(
      (xhr) => {
        xhr.status = 413;
        xhr.responseText = "<html>";
        xhr.onload();
      },
      () =>
        createManagedClient(
          scriptedFetch(csrfRoute).fetcher,
        ).uploadMediaPicture(DOC, input()),
    ),
    (e) => e.status === 413,
  );
});

test("a malformed upload answer is an invalid-response", async () => {
  const { fetcher } = scriptedFetch(csrfRoute);
  const run = (text, headers) =>
    withXhr(
      (xhr) => {
        xhr.status = 201;
        xhr.responseText = text;
        xhr.responseHeaders = headers;
        xhr.onload();
      },
      () => createManagedClient(fetcher).uploadMediaPicture(DOC, input()),
    );
  await assert.rejects(
    run(JSON.stringify({ id: ITEM }), `ETag: ${ETAG}`),
    (e) => e.code === "invalid-response",
  );
  await assert.rejects(
    run(JSON.stringify(itemBody()), ""),
    (e) => e.code === "invalid-response",
  );
  await assert.rejects(
    run("not json", `ETag: ${ETAG}`),
    (e) => e.code === "invalid-response",
  );
});

test("listDocumentMedia, folder and item commands use the documented routes, bodies and If-Match", async () => {
  const base = `/api/v1/documents/${DOC}/media`;
  const { fetcher, calls } = scriptedFetch({
    ...csrfRoute,
    [`GET ${base}`]: () => respond(200, listingBody()),
    [`POST ${base}/folders`]: () => respond(201, folderBody(), { ETag: ETAG }),
    [`PATCH ${base}/folders/${FOLDER}`]: () =>
      respond(200, folderBody({ name: "New" }), { ETag: '"media-etag-2"' }),
    [`DELETE ${base}/folders/${FOLDER}`]: () => respond(204),
    [`PATCH ${base}/items/${ITEM}`]: () =>
      respond(200, itemBody({ folderId: FOLDER }), { ETag: '"media-etag-3"' }),
    [`DELETE ${base}/items/${ITEM}`]: () => respond(204),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.listDocumentMedia(DOC), listingBody());
  assert.equal(
    calls.find((c) => c.key === `GET ${base}`).init.cache,
    "no-store",
  );

  const made = await client.createMediaFolder(DOC, {
    name: "Figures",
    parentId: null,
  });
  assert.equal(made.etag, ETAG);
  const post = calls.find((c) => c.key === `POST ${base}/folders`);
  assert.deepEqual(JSON.parse(post.body), { name: "Figures", parentId: null });
  assert.equal(post.headers.get("If-Match"), null);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);

  const renamed = await client.updateMediaFolder(
    DOC,
    FOLDER,
    { name: "New" },
    ETAG,
  );
  assert.equal(renamed.etag, '"media-etag-2"');
  const patch = calls.find((c) => c.key === `PATCH ${base}/folders/${FOLDER}`);
  assert.deepEqual(JSON.parse(patch.body), { name: "New" });
  assert.equal(patch.headers.get("If-Match"), ETAG);

  await client.deleteMediaFolder(DOC, FOLDER, ETAG);
  assert.equal(
    calls
      .find((c) => c.key === `DELETE ${base}/folders/${FOLDER}`)
      .headers.get("If-Match"),
    ETAG,
  );

  const moved = await client.updateMediaItem(
    DOC,
    ITEM,
    { folderId: FOLDER },
    ETAG,
  );
  assert.equal(moved.value.folderId, FOLDER);
  assert.deepEqual(
    JSON.parse(calls.find((c) => c.key === `PATCH ${base}/items/${ITEM}`).body),
    { folderId: FOLDER },
  );
  await client.deleteMediaItem(DOC, ITEM, ETAG);
  assert.equal(
    calls
      .find((c) => c.key === `DELETE ${base}/items/${ITEM}`)
      .headers.get("If-Match"),
    ETAG,
  );

  await assert.rejects(
    client.deleteMediaItem(DOC, ITEM, "bad"),
    (e) => e.code === "precondition-required",
  );
  await assert.rejects(
    client.updateMediaFolder(DOC, "x", {}, ETAG),
    (e) => e.code === "invalid-request",
  );
});

test("a Media command refusal carries the new code", async () => {
  const { fetcher } = scriptedFetch({
    ...csrfRoute,
    [`DELETE /api/v1/documents/${DOC}/media/items/${ITEM}`]: () =>
      respond(409, errorBody("media-in-use")),
  });
  await assert.rejects(
    createManagedClient(fetcher).deleteMediaItem(DOC, ITEM, ETAG),
    (e) => e.code === "media-in-use" && e.status === 409,
  );
});

test("a Media picture is shown through the listing's revision once a revision links it", () => {
  const listing = media.parseMediaListing(listingBody());
  // Linked: through the revision the listing decided `linkedInHead` on, so a
  // reader of the published revision gets it (owner decision 9).
  assert.equal(
    media.mediaPictureUrl(listing, itemBody({ linkedInHead: true })),
    `/api/v1/assets/${ASSET}/content?revisionId=${uuid(306)}`,
  );
  // Not linked yet: without a revision, which serves only a writer.
  assert.equal(
    media.mediaPictureUrl(listing, itemBody({ linkedInHead: false })),
    `/api/v1/assets/${ASSET}/content`,
  );
});

test("parsers accept the documented shapes and reject missing, extra or wrong fields", () => {
  assert.deepEqual(media.parseMediaListing(listingBody()), listingBody());
  // The uploader is the contract's SubjectDisplay, never a bare string or null.
  assert.deepEqual(media.parseMediaItem(itemBody()).createdBy, {
    id: uuid(305),
    displayName: "Ada Lovelace",
  });
  assert.equal(
    media.parseMediaFolder(folderBody({ parentId: uuid(9) })).parentId,
    uuid(9),
  );
  const bad = [
    () => media.parseMediaListing({ ...listingBody(), extra: 1 }),
    () => media.parseMediaListing({ ...listingBody(), canWrite: "yes" }),
    () => media.parseMediaListing({ ...listingBody(), revisionId: undefined }),
    () => media.parseMediaListing({ ...listingBody(), revisionId: "head" }),
    () =>
      media.parseMediaListing({ ...listingBody(), limits: { maxItems: 1 } }),
    () =>
      media.parseMediaListing({
        ...listingBody(),
        items: [itemBody({ kind: "video" })],
      }),
    () =>
      media.parseMediaListing(
        (({ folders: _f, ...rest }) => rest)(listingBody()),
      ),
    () => media.parseMediaItem(itemBody({ byteLength: -1 })),
    () => media.parseMediaItem(itemBody({ byteLength: 1.5 })),
    () => media.parseMediaItem(itemBody({ linkedInHead: 1 })),
    () => media.parseMediaItem(itemBody({ assetId: "nope" })),
    () => media.parseMediaItem(itemBody({ folderId: undefined })),
    () => media.parseMediaItem(itemBody({ name: "" })),
    () => media.parseMediaItem(itemBody({ name: "x".repeat(101) })),
    () => media.parseMediaItem(itemBody({ etag: "weak" })),
    () => media.parseMediaItem(itemBody({ createdBy: null })),
    () => media.parseMediaItem(itemBody({ createdBy: uuid(305) })),
    () =>
      media.parseMediaItem(
        itemBody({ createdBy: { id: uuid(305), displayName: "" } }),
      ),
    () => media.parseMediaFolder(folderBody({ createdAt: "yesterday" })),
    () => media.parseMediaFolder(null),
    () => media.parseMediaFolder([]),
  ];
  for (const attempt of bad)
    assert.throws(attempt, (e) => e.name === "ManagedResponseError");
});

test("name rules: trimmed, 1 to 100 characters", () => {
  assert.equal(media.trimMediaName("  a b "), "a b");
  assert.equal(media.isValidMediaName("a"), true);
  assert.equal(media.isValidMediaName("x".repeat(100)), true);
  assert.equal(media.isValidMediaName("x".repeat(101)), false);
  assert.equal(media.isValidMediaName(""), false);
  assert.equal(media.isValidMediaName(" a"), false);
  assert.equal(media.isValidMediaName("😀".repeat(100)), true);
  assert.equal(media.mediaNameProblem("   "), "Enter a name.");
  assert.match(media.mediaNameProblem("x".repeat(101)), /at most 100/);
  assert.equal(media.mediaNameProblem(" ok "), null);
});

test("the tree nests folders, files pictures by folder and sorts by name ignoring case", () => {
  const f = (n, name, parentId) => folderBody({ id: uuid(n), name, parentId });
  const i = (n, name, folderId) => itemBody({ id: uuid(n), name, folderId });
  const tree = media.buildMediaTree({
    folders: [
      f(11, "beta", null),
      f(12, "Alpha", null),
      f(13, "inner", uuid(12)),
      f(14, "lost", uuid(99)),
    ],
    items: [
      i(21, "zed", null),
      i(22, "Apple", null),
      i(23, "in", uuid(13)),
      i(24, "stray", uuid(98)),
    ],
  });
  assert.deepEqual(
    tree.folders.map((n) => n.folder.name),
    ["Alpha", "beta"],
  );
  assert.deepEqual(
    tree.items.map((m) => m.name),
    ["Apple", "zed"],
  );
  const alpha = tree.folders[0];
  assert.deepEqual(
    alpha.folders.map((n) => n.folder.name),
    ["inner"],
  );
  assert.deepEqual(
    alpha.folders[0].items.map((m) => m.name),
    ["in"],
  );
  assert.deepEqual(tree.folders[1].folders, []);
});

test("the store loads once, shares the listing, and invalidates after a write", async () => {
  let reads = 0;
  let current = listingBody();
  const client = {
    listDocumentMedia: async () => {
      reads++;
      return current;
    },
    deleteMediaItem: async () => {},
  };
  configureManaged({ client });
  mediaActions.reset();
  assert.equal(documentMediaState(DOC).status, "idle");
  await Promise.all([mediaActions.load(DOC), mediaActions.load(DOC)]);
  await mediaActions.load(DOC);
  assert.equal(reads, 1);
  assert.equal(documentMediaState(DOC).status, "ready");
  assert.equal(documentMediaState(DOC).listing.items.length, 1);

  current = listingBody({ items: [] });
  await mediaActions.write(DOC, () => client.deleteMediaItem());
  await mediaActions.load(DOC); // joins the reload the write started
  assert.equal(reads, 2);
  assert.equal(documentMediaState(DOC).listing.items.length, 0);

  // A failed write still invalidates.
  await assert.rejects(
    mediaActions.write(DOC, async () => {
      throw new Error("refused");
    }),
  );
  await mediaActions.load(DOC);
  assert.equal(reads, 3);

  // A document never loaded stays idle after an invalidate.
  const other = uuid(399);
  await mediaActions.invalidate(other);
  assert.equal(documentMediaState(other).status, "idle");
  assert.equal(reads, 3);
});

test("the store reports a failed read in plain words and recovers on the next load", async () => {
  let fail = true;
  configureManaged({
    client: {
      listDocumentMedia: async () => {
        if (fail) throw new ManagedApiError(404, "not-found", "gone");
        return listingBody();
      },
    },
  });
  mediaActions.reset();
  await mediaActions.load(DOC);
  const state = documentMediaState(DOC);
  assert.equal(state.status, "error");
  assert.equal(state.error, MANAGED_ERROR_MESSAGES["not-found"]);
  fail = false;
  await mediaActions.load(DOC);
  assert.equal(documentMediaState(DOC).status, "ready");
});

test("a late answer to an older request does not overwrite a newer one", async () => {
  const resolvers = [];
  configureManaged({
    client: {
      listDocumentMedia: () =>
        new Promise((resolve) => resolvers.push(resolve)),
    },
  });
  mediaActions.reset();
  const first = mediaActions.load(DOC);
  const second = mediaActions.load(DOC, { force: true });
  resolvers[1](listingBody({ canWrite: false }));
  await second;
  resolvers[0](listingBody({ canWrite: true }));
  await first;
  assert.equal(documentMediaState(DOC).listing.canWrite, false);
});
