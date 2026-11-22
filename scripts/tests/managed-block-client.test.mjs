/**
 * DG-165 part 3a: the browser client of a document's Blocks ("Document Blocks (DG-165)" in
 * docs/managed-platform-contract.md). Each of the six routes is called with its method, path,
 * CSRF token, If-Match and body; its answer is parsed strictly against the fixtures the contract
 * schema accepts; a refusal keeps its code, its words and (a 422) its problems with their dotted
 * keys; a malformed id is never sent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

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
const blocks = await load("document-blocks.ts");

const DOC = uuid(501);
const BLOCK = uuid(502);
const REVISION = uuid(503);
const PINNED = uuid(504);
const ETAG = '"block-etag-1"';
const NEXT = '"block-etag-2"';
const AT = "2026-11-22T10:00:00.000Z";
const BY = { id: uuid(505), displayName: "Ada Lovelace" };
const HASH = `sha256:${"a".repeat(64)}`;
const DEFINITION = "title: Plans\ncolumns:\n  - name: Basic\nrows: []\n";

const summary = (o = {}) => ({
  id: BLOCK,
  ref: `blk/${BLOCK}`,
  kind: "comparison",
  title: "Plans compared",
  deleted: false,
  createdAt: AT,
  createdBy: BY,
  revision: {
    id: uuid(506),
    number: 2,
    contentHash: HASH,
    createdAt: AT,
    createdBy: BY,
  },
  pinnedInHead: true,
  ...o,
});
const detail = (o = {}) => ({
  ...summary(),
  definition: DEFINITION,
  markdown: null,
  revisionId: REVISION,
  ...o,
});
const saved = (o = {}) => ({
  ...summary({ etag: ETAG }),
  definition: DEFINITION,
  markdown: null,
  warnings: [],
  ...o,
});
const listing = (o = {}) => ({
  documentId: DOC,
  revisionId: REVISION,
  canWrite: true,
  limits: {
    maxBlocks: 200,
    titleCharacters: 200,
    definitionBytes: {
      chart: 262144,
      datatable: 1048576,
      comparison: 131072,
      pricing: 65536,
      "diagram-view": 16384,
      hero: 16384,
    },
  },
  blocks: [summary({ etag: ETAG })],
  ...o,
});

const base = `/api/v1/documents/${DOC}/blocks`;
const csrfRoute = { "GET /api/auth/csrf": () => respond(200, { token: CSRF }) };

test("the fixtures are what the contract schema accepts", () => {
  for (const [name, body] of [
    ["BlockSummary", summary()],
    ["BlockSummary", summary({ etag: ETAG })],
    ["BlockDetail", detail()],
    ["BlockDetail", detail({ etag: ETAG })],
    ["BlockSaved", saved()],
    [
      "BlockSaved",
      saved({ warnings: [{ path: "rows.0.values", message: "Too long." }] }),
    ],
    ["BlockListing", listing()],
  ]) {
    const validate = managedValidator(name);
    assert.equal(
      validate(body),
      true,
      `${name}: ${JSON.stringify(validate.errors)}`,
    );
  }
});

test("listDocumentBlocks reads the listing without an ETag", async () => {
  const { fetcher, calls } = scriptedFetch({
    [`GET ${base}`]: () => respond(200, listing()),
  });
  const result = await createManagedClient(fetcher).listDocumentBlocks(DOC);
  assert.deepEqual(result, listing());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get("If-Match"), null);
});

test("getBlock reads the latest version, or a revision's pin with ?revisionId=", async () => {
  const { fetcher, calls } = scriptedFetch({
    [`GET ${base}/${BLOCK}`]: () =>
      respond(200, detail({ etag: ETAG }), { ETag: ETAG }),
    [`GET ${base}/${BLOCK}?revisionId=${PINNED}`]: () =>
      respond(200, detail({ revisionId: PINNED, deleted: true })),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.getBlock(DOC, BLOCK), {
    value: detail({ etag: ETAG }),
    etag: ETAG,
  });
  // A pinned read of a block deleted since: no ETag, still the block.
  assert.deepEqual(await client.getBlock(DOC, BLOCK, { revisionId: PINNED }), {
    value: detail({ revisionId: PINNED, deleted: true }),
    etag: null,
  });
  assert.deepEqual(
    calls.map((c) => c.key),
    [`GET ${base}/${BLOCK}`, `GET ${base}/${BLOCK}?revisionId=${PINNED}`],
  );
});

test("createBlock posts kind, title and definition with CSRF and no If-Match", async () => {
  const { fetcher, calls } = scriptedFetch({
    ...csrfRoute,
    [`POST ${base}`]: () => respond(201, saved(), { ETag: ETAG }),
  });
  const input = {
    kind: "comparison",
    title: "Plans compared",
    definition: DEFINITION,
  };
  const result = await createManagedClient(fetcher).createBlock(DOC, input);
  assert.deepEqual(result, { value: saved(), etag: ETAG });
  const post = calls.find((c) => c.key === `POST ${base}`);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.deepEqual(JSON.parse(post.body), input);
});

test("updateBlock puts the whole definition under If-Match; renameBlock patches the title", async () => {
  const { fetcher, calls } = scriptedFetch({
    ...csrfRoute,
    [`PUT ${base}/${BLOCK}`]: () =>
      respond(200, saved({ etag: NEXT }), { ETag: NEXT }),
    [`PATCH ${base}/${BLOCK}`]: () =>
      respond(200, summary({ title: "Renamed", etag: NEXT }), { ETag: NEXT }),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.updateBlock(DOC, BLOCK, DEFINITION, ETAG), {
    value: saved({ etag: NEXT }),
    etag: NEXT,
  });
  assert.deepEqual(await client.renameBlock(DOC, BLOCK, "Renamed", ETAG), {
    value: summary({ title: "Renamed", etag: NEXT }),
    etag: NEXT,
  });
  const put = calls.find((c) => c.key === `PUT ${base}/${BLOCK}`);
  const patch = calls.find((c) => c.key === `PATCH ${base}/${BLOCK}`);
  for (const call of [put, patch]) {
    assert.equal(call.headers.get("If-Match"), ETAG);
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
  }
  assert.deepEqual(JSON.parse(put.body), { definition: DEFINITION });
  assert.deepEqual(JSON.parse(patch.body), { title: "Renamed" });
});

test("deleteBlock sends DELETE under If-Match and resolves on 204", async () => {
  const { fetcher, calls } = scriptedFetch({
    ...csrfRoute,
    [`DELETE ${base}/${BLOCK}`]: () => respond(204),
  });
  assert.equal(
    await createManagedClient(fetcher).deleteBlock(DOC, BLOCK, ETAG),
    undefined,
  );
  const call = calls.find((c) => c.key === `DELETE ${base}/${BLOCK}`);
  assert.equal(call.headers.get("If-Match"), ETAG);
  assert.equal(call.body, null);
});

test("a refused definition keeps its problems with their dotted keys", async () => {
  const problems = [
    { path: "rows.0.values", message: "Each row has one value per column." },
    { path: "", message: "The definition is not YAML." },
  ];
  const body = { ...errorBody("validation-failed", "Refused."), problems };
  assert.equal(managedValidator("Error")(body), true);
  const { fetcher } = scriptedFetch({
    ...csrfRoute,
    [`PUT ${base}/${BLOCK}`]: () => respond(422, body),
  });
  await assert.rejects(
    createManagedClient(fetcher).updateBlock(DOC, BLOCK, DEFINITION, ETAG),
    (e) =>
      e instanceof ManagedApiError &&
      e.status === 422 &&
      e.code === "validation-failed" &&
      e.problems.length === 2 &&
      e.problems[0].path === "rows.0.values" &&
      e.problems[0].message === problems[0].message &&
      e.problems[1].path === "" &&
      e.problems[1].message === problems[1].message,
  );
});

test("the block refusals keep their code and status, with the contract's sentences known", async () => {
  for (const [status, code, method, path] of [
    [409, "block-title-taken", "POST", base],
    [409, "blocks-full", "POST", base],
    [409, "block-in-use", "DELETE", `${base}/${BLOCK}`],
    [404, "not-found", "GET", `${base}/${BLOCK}`],
    [412, "precondition-failed", "PUT", `${base}/${BLOCK}`],
    [428, "precondition-required", "PATCH", `${base}/${BLOCK}`],
    [413, "payload-too-large", "PUT", `${base}/${BLOCK}`],
  ]) {
    const { fetcher } = scriptedFetch({
      ...csrfRoute,
      [`${method} ${path}`]: () =>
        respond(status, errorBody(code, "server words")),
    });
    const client = createManagedClient(fetcher);
    const call =
      method === "POST"
        ? client.createBlock(DOC, {
            kind: "hero",
            title: "T",
            definition: "x: 1",
          })
        : method === "DELETE"
          ? client.deleteBlock(DOC, BLOCK, ETAG)
          : method === "GET"
            ? client.getBlock(DOC, BLOCK)
            : method === "PUT"
              ? client.updateBlock(DOC, BLOCK, DEFINITION, ETAG)
              : client.renameBlock(DOC, BLOCK, "T", ETAG);
    await assert.rejects(
      call,
      (e) =>
        e instanceof ManagedApiError &&
        e.status === status &&
        e.code === code &&
        e.message === "server words",
      `${status} ${code}`,
    );
  }
  for (const code of ["block-title-taken", "blocks-full", "block-in-use"])
    assert.equal(typeof MANAGED_ERROR_MESSAGES[code], "string", code);
});

test("a malformed document, block or revision id is never sent", async () => {
  const { fetcher, calls } = scriptedFetch({});
  const client = createManagedClient(fetcher);
  for (const call of [
    () => client.listDocumentBlocks("nope"),
    () => client.getBlock(DOC, "nope"),
    () => client.getBlock(DOC, BLOCK, { revisionId: "nope" }),
    () => client.getBlock(DOC, BLOCK.toUpperCase()),
    () =>
      client.createBlock("nope", { kind: "hero", title: "T", definition: "x" }),
    () => client.updateBlock(DOC, "nope", DEFINITION, ETAG),
    () => client.renameBlock(DOC, "nope", "T", ETAG),
    () => client.deleteBlock(DOC, "nope", ETAG),
  ])
    await assert.rejects(call(), (e) => e.code === "invalid-request");
  assert.equal(calls.length, 0);
});

test("the parsers refuse an answer the contract does not allow", () => {
  const refused = [
    () => blocks.parseBlockSummary({ ...summary(), extra: 1 }),
    () => blocks.parseBlockSummary({ ...summary(), kind: "gallery" }),
    () => blocks.parseBlockSummary({ ...summary(), ref: `blk/${uuid(999)}` }),
    () => blocks.parseBlockSummary({ ...summary(), title: "" }),
    () =>
      blocks.parseBlockSummary({
        ...summary(),
        revision: { ...summary().revision, contentHash: "sha256:abc" },
      }),
    () => blocks.parseBlockDetail({ ...detail(), revisionId: undefined }),
    () => blocks.parseBlockDetail({ ...detail(), definition: "" }),
    () => blocks.parseBlockSaved({ ...saved(), etag: undefined }),
    () =>
      blocks.parseBlockSaved({
        ...saved(),
        warnings: [{ message: "No path." }],
      }),
    () =>
      blocks.parseBlockListing({
        ...listing(),
        limits: {
          ...listing().limits,
          definitionBytes: { chart: 1 },
        },
      }),
    // Each kind's own bound (BlockLimits): a hero definition is at most 16 KiB.
    () =>
      blocks.parseBlockListing({
        ...listing(),
        limits: {
          ...listing().limits,
          definitionBytes: { ...listing().limits.definitionBytes, hero: 65536 },
        },
      }),
  ];
  for (const [i, parse] of refused.entries())
    assert.throws(parse, { name: "ManagedResponseError" }, `case ${i}`);
  // Each refused case is one change from an accepted body.
  assert.deepEqual(blocks.parseBlockDetail(detail()), detail());
});

test("a block's body reference reads only blk/<lower-case uuid>", () => {
  assert.equal(blocks.blockIdOfRef(`blk/${BLOCK}`), BLOCK);
  assert.equal(blocks.blockIdOfRef(`blk/${BLOCK.toUpperCase()}`), null);
  assert.equal(blocks.blockIdOfRef(`ws/${BLOCK}`), null);
  assert.equal(blocks.blockIdOfRef(`blk/${BLOCK}x`), null);
  assert.equal(blocks.blockIdOfRef(42), null);
  assert.equal(blocks.blockDirective(BLOCK), `::block{ref="blk/${BLOCK}"}`);
});
