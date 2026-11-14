import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

/**
 * The browser client's `promoteImage` (DG-145 step 2): one POST to
 * /api/v1/documents/{documentId}/image-assets with CSRF, the Idempotency-Key
 * and no If-Match; only the PromoteImage fields, absent optional fields left
 * out; the answer parsed as a Document with its ETag; a refusal surfaces as
 * the API error; malformed ids never leave the client.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const { createManagedClient, ManagedApiError } = (
  await runnerImport(`${root}/src/managed/client.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const SOURCE = uuid(201);
const ASSET = uuid(202);
const FOLDER = uuid(203);
const KEY = uuid(204);
const path = `POST /api/v1/documents/${SOURCE}/image-assets`;

test("promoteImage posts the keyed PromoteImage body and returns the Document with its ETag", async () => {
  const created = documentBody({ kind: "image", folderId: FOLDER });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [path]: () => respond(201, created, { ETag: '"image-etag-1"' }),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(
    await client.promoteImage(
      SOURCE,
      { assetId: ASSET, folderId: FOLDER, title: "Figure", caption: "Cap" },
      KEY,
    ),
    { value: created, etag: '"image-etag-1"' },
  );
  const post = calls.find((c) => c.key === path);
  assert.equal(post.headers.get("Idempotency-Key"), KEY);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.match(post.headers.get("Content-Type"), /^application\/json/);
  assert.deepEqual(JSON.parse(post.body), {
    assetId: ASSET,
    folderId: FOLDER,
    title: "Figure",
    caption: "Cap",
  });
});

test("promoteImage surfaces a refusal and never sends malformed ids", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [path]: () => respond(404, errorBody("not-found")),
  });
  const client = createManagedClient(fetcher);
  await assert.rejects(
    client.promoteImage(
      SOURCE,
      { assetId: ASSET, folderId: FOLDER, title: "Figure" },
      KEY,
    ),
    (error) => error instanceof ManagedApiError && error.code === "not-found",
  );
  const sent = calls.filter((c) => c.key === path).length;
  for (const [documentId, input, key] of [
    ["../x", { assetId: ASSET, folderId: FOLDER, title: "F" }, KEY],
    [SOURCE, { assetId: "../x", folderId: FOLDER, title: "F" }, KEY],
    [SOURCE, { assetId: ASSET, folderId: "x", title: "F" }, KEY],
    [SOURCE, { assetId: ASSET, folderId: FOLDER, title: "F" }, "not-a-key"],
  ])
    await assert.rejects(client.promoteImage(documentId, input, key));
  assert.equal(calls.filter((c) => c.key === path).length, sent);
});
