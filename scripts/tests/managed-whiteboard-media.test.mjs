/**
 * DG-536: pictures a whiteboard owns, without a database. Which kinds own pictures (the server
 * registry and its client mirror); what a board's source names; how a save admits or refuses
 * each name (one answer for an unknown and a foreign picture); and the browser's one upload
 * function with its typed failures, its retry and its natural size.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  ASSET_KINDS,
  ASSET_KIND_IDS,
  assetKind,
} from "../../server/managed/asset-kinds.mjs";
import {
  MAX_DOCUMENT_IMAGES,
  WHITEBOARD_IMAGE_MESSAGES,
  createDocumentImages,
  repeatedPicture,
} from "../../server/managed/asset-services.mjs";
import { FACTS_LIMITS } from "../../server/managed/facts.mjs";
import { whiteboardImageReferences } from "../../server/managed/whiteboard-media.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const clientKinds = await load("src/managed/asset-kinds.ts");
const images = await load("src/managed/authoring/images.ts");

const BOARD = uuid(701);
const A = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const B = "1b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31";
const C = "2b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b32";
const D = "3b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b33";
const board = (...media) =>
  `title: Board\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: ${A} }\n${media
    .map(
      (name, i) =>
        `  - { id: im${i + 1}, type: image, media: ${name}, box: { x: ${i * 10}, y: 0, w: 100, h: 80 } }\n`,
    )
    .join("")}`;

test("only documents and whiteboards own pictures, in both registries", () => {
  assert.deepEqual(
    ASSET_KINDS.filter((k) => k.ownedMedia).map((k) => k.id),
    ["doc", "whiteboard"],
  );
  for (const { id, ownedMedia } of ASSET_KINDS) {
    assert.equal(typeof ownedMedia, "boolean", id);
    assert.equal(clientKinds.ownsMedia(id), ownedMedia, id);
  }
  assert.equal(clientKinds.ASSET_KIND_IDS.length, ASSET_KIND_IDS.length);
});

test("a board names the media of its image objects, in order, and nothing else", () => {
  assert.deepEqual(whiteboardImageReferences(board(A, "media-2", A)), [
    { id: A, label: 'The image "im1"' },
    { id: "media-2", label: 'The image "im2"' },
    { id: A, label: 'The image "im3"' },
  ]);
  // An escaped spelling of the type is the same object to every reader.
  assert.deepEqual(
    whiteboardImageReferences(
      `title: B\nwhiteboard: 1\nobjects:\n  - { type: "\\x69mage", media: ${A} }\n`,
    ),
    [{ id: A, label: "The image at objects[0]" }],
  );
  for (const text of ["", "objects: [", "objects: 3", "objects:\n  - null\n"])
    assert.deepEqual(whiteboardImageReferences(text), [], text);
});

/** The lookups `derive` makes, over fixed sets; records every id asked for. */
function lookups({ staged = [], earlier = [], filed = [], lengths = {} }) {
  const asked = [];
  const among = (set) => async (input) => {
    asked.push(...input.assetIds);
    return input.assetIds.filter((id) => set.includes(id));
  };
  return {
    asked,
    tx: {
      assetUploads: {
        listUsable: among(staged),
        linkedInDocument: among(earlier),
        filedInMedia: among(filed),
        byteLengths: async (ids) =>
          Object.fromEntries(ids.map((id) => [id, lengths[id] ?? 10])),
      },
    },
  };
}
const derive = (tx, input, limits) =>
  createDocumentImages({ settings: { limits } }).derive(
    tx,
    { id: uuid(1) },
    { now: 0 },
    {
      documentId: BOARD,
      format: "whiteboard",
      sourceBytes: 10,
      current: { assetIds: [] },
      inherited: { assetIds: [] },
      lineage: null,
      linkedEarlier: async () => [BOARD],
      ...input,
    },
  );

test("a save links what the board owns: staged, on the head, restored, earlier or in its Media", async () => {
  const { tx } = lookups({ staged: [A], earlier: [C], filed: [D] });
  const result = await derive(tx, {
    text: board(A, B, C, D, A),
    current: { assetIds: [B] },
  });
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.assetIds, [A, B, C, D], "two objects, one link");
  assert.deepEqual(result.images, { staged: [A], earlier: [C], media: [D] });
});

test("an unknown, a foreign and a made-up name get one sentence; only picture ids are looked up", async () => {
  const { tx, asked } = lookups({ staged: [A] });
  const { assetIds, diagnostics } = await derive(tx, {
    text: board(A, B, "media-3", A.toUpperCase()),
  });
  assert.deepEqual(assetIds, [A]);
  assert.deepEqual(
    diagnostics,
    ["im2", "im3", "im4"].map((id) => ({
      severity: "error",
      stage: "dependency",
      code: "ref-missing",
      message: `The image "${id}": ${WHITEBOARD_IMAGE_MESSAGES.missing}`,
    })),
  );
  assert.deepEqual([...new Set(asked)].sort(), [A, B]);
});

test("a picture in the Media is admitted there, before any earlier revision is searched", async () => {
  // More revisions link the picture than one request may read: the search itself is refused.
  const searched = [];
  const linkedEarlier = async (ids) => {
    searched.push(...ids);
    throw new StoreError("read-budget-exceeded");
  };
  for (const [format, text] of [
    ["whiteboard", board(A)],
    ["markdown", `![x](asset:${A})`],
  ]) {
    const { tx } = lookups({ earlier: [A], filed: [A] });
    const result = await derive(tx, { format, text, linkedEarlier });
    assert.deepEqual(result.diagnostics, [], format);
    assert.deepEqual(result.assetIds, [A], format);
    assert.deepEqual(
      result.images,
      { staged: [], earlier: [], media: [A] },
      format,
    );
  }
  assert.deepEqual(searched, []);
  // Without the Media the search still runs, and its failure is never "missing".
  await assert.rejects(
    derive(lookups({ earlier: [A] }).tx, { text: board(A), linkedEarlier }),
    { code: "read-budget-exceeded" },
  );
  assert.deepEqual(searched, [A]);
});

/**
 * A private copy of a board, over the policy fixture (its `copy` of `shared`), whose original's
 * current publication shows picture A. `prepare` runs the save's whole prepare, with the real
 * policy, for the copy's author. That publication also holds a part from another folder; after
 * `hide` she cannot read that folder, so the publication is refused to her while her copy and its
 * source stay hers to save. `commit` runs the prepared save's transaction with the same policy:
 * every write it makes is recorded in `writes`, and the new revision ends it with `appended`.
 */
function updatedOriginal() {
  const names = {
    T: uuid(800),
    shared: uuid(801),
    copy: uuid(802),
    p8: uuid(803),
    r8: uuid(804),
    r4: uuid(805),
    asset: A,
  };
  const { facts, actors } = JSON.parse(
    JSON.stringify(fixture()).replace(
      /"(T|shared|copy|p8|r8|r4|asset)"/g,
      (_, name) => `"${names[name]}"`,
    ),
  );
  for (const d of Object.values(facts.documents)) d.visibility = "shared";
  const copy = facts.documents[names.copy];
  const original = facts.documents[names.shared];
  Object.assign(copy, { kind: "whiteboard", visibility: "private" });
  original.kind = "whiteboard";
  facts.revisions.r7.dependencies = [];
  facts.revisions[names.r8].assetIds = [A];
  facts.assets[A].owners.push({
    documentId: names.shared,
    revisionId: names.r8,
  });
  Object.assign(facts.revisions[names.r4], {
    yaml: board(),
    schemaVersion: "1",
    reviewTargetId: names.shared,
    manifest: { version: 2, registrationSnapshot: null, catalogSnapshots: [] },
  });
  const alice = { ...actors.alice, sessionId: uuid(806) };
  const reads = {
    policyEpoch: 9,
    canWrite: () => false,
    write() {
      throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: async ({ id }) => ({ id, subjectId: alice.id }) },
    revisions: { whiteboardIds: async () => ["n1"] },
    assetUploads: lookups({}).tx.assetUploads,
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: names.T,
            objectId: alice.objectId,
          }),
        },
        documents: {
          getProjectionRecord: async ({ id }) => facts.documents[id],
        },
      }),
    },
  };
  const writes = [];
  const writing = {
    ...reads,
    canWrite: () => true,
    write() {
      throw new Error("a write this test does not record");
    },
    documents: {
      lockIds: async () => {},
      append: async ({ documentId, revision }) => {
        writes.push(["revision", documentId, revision.assetIds]);
        throw new Error("appended");
      },
    },
    documentMedia: {
      items: async () => [],
      file: async ({ documentId, assetId, name }) => {
        writes.push(["picture", documentId, assetId]);
        return { id: uuid(807), assetId, name };
      },
    },
  };
  const { preparedCommands } = createContentServices({
    store: { read: (step) => step(reads) },
    tenantId: names.T,
    clock: () => NOW,
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
  });
  return {
    copyId: names.copy,
    publicationId: names.p8,
    hide() {
      facts.documents.component.folderId = "restricted";
    },
    writes,
    commit: (prepared) =>
      preparedCommands.execute(writing, { actor: alice, prepared }),
    prepare: (yaml, base) =>
      preparedCommands.prepareSave({
        actor: alice,
        documentId: names.copy,
        ifMatch: aggregateEtag({
          tenantId: names.T,
          kind: "document",
          id: names.copy,
          version: copy.version,
        }),
        requestId: "req",
        input: {
          yaml,
          schemaVersion: "1",
          summary: "Started from the updated original",
          expectedRevisionId: names.r4,
          ...base,
        },
      }),
  };
}

test("a copy starts from its updated original with the pictures that publication shows", async () => {
  const { prepare, publicationId } = updatedOriginal();
  const base = { reviewBasePublicationId: publicationId };
  assert.ok(await prepare(board(A), base));
  // Any other picture, and this one without naming the publication: the one answer.
  const refusal = (yaml, named) =>
    prepare(yaml, named).then(
      () => assert.fail("the save must be refused"),
      (error) => [error.code, error.diagnostics.map((d) => d.message)],
    );
  const missing = (object) => [
    "invalid-content",
    [`The image "${object}": ${WHITEBOARD_IMAGE_MESSAGES.missing}`],
  ];
  assert.deepEqual(await refusal(board(A, B), base), missing("im2"));
  assert.deepEqual(await refusal(board(A), {}), missing("im1"));
  // A document links them by the same rule (its private save is kept either way, unlinked).
  const text = `![x](asset:${A})\n\n![y](asset:${B})`;
  const linked = await derive(lookups({}).tx, {
    format: "markdown",
    text,
    baseAssetIds: [A],
  });
  assert.deepEqual(linked.assetIds, [A]);
  assert.deepEqual(
    linked.diagnostics.map((d) => [d.code, text.slice(...d.range)]),
    [["ref-missing", `asset:${B}`]],
  );
  // A publication she cannot read lends nothing, though her copy still saves.
  const hidden = updatedOriginal();
  hidden.hide();
  assert.ok(await hidden.prepare(board(), {}));
  // The shown picture, another one and none at all: refused before any picture is examined.
  for (const yaml of [board(A), board(B), board()])
    await assert.rejects(hidden.prepare(yaml, base), (error) => {
      assert.deepEqual(
        [error.name, error.code, error.diagnostics],
        ["StoreError", "not-found", undefined],
      );
      return true;
    });
});

test("a copy's save is refused when its author loses the publication after the prepare", async () => {
  const started = async () => {
    const save = updatedOriginal();
    const prepared = await save.prepare(board(A), {
      reviewBasePublicationId: save.publicationId,
    });
    return { ...save, prepared };
  };
  // Still readable at the commit: the picture is filed and linked.
  const kept = await started();
  await assert.rejects(kept.commit(kept.prepared), { message: "appended" });
  assert.deepEqual(kept.writes, [
    ["picture", kept.copyId, A],
    ["revision", kept.copyId, [A]],
  ]);
  // Lost in between: the answer an unreadable publication always gets, and nothing is written.
  const lost = await started();
  lost.hide();
  await assert.rejects(lost.commit(lost.prepared), (error) => {
    assert.deepEqual([error.name, error.code], ["StoreError", "not-found"]);
    return true;
  });
  assert.deepEqual(lost.writes, []);
  // The copy itself is still hers: the same commit without that publication goes through.
  const plain = updatedOriginal();
  const prepared = await plain.prepare(board(), {});
  plain.hide();
  await assert.rejects(plain.commit(prepared), { message: "appended" });
  assert.deepEqual(plain.writes, [["revision", plain.copyId, []]]);
});

test("a board past the image count or the byte limit is told so in a whiteboard's words", async () => {
  const many = Array.from(
    { length: MAX_DOCUMENT_IMAGES + 2 },
    (_, i) => `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`,
  );
  const counted = await derive(lookups({ staged: many }).tx, {
    text: board(...many),
  });
  assert.equal(counted.assetIds.length, MAX_DOCUMENT_IMAGES);
  assert.deepEqual(
    counted.diagnostics.map((d) => [d.code, d.message]),
    [["out-of-range", WHITEBOARD_IMAGE_MESSAGES.tooMany]],
  );
  // Its pictures have a limit of their own, 60 MB together: the closure limit, which counts a
  // document's text and pictures, does not touch them, and the text is not counted with them.
  const pair = (second, options) =>
    derive(
      lookups({
        staged: [A, B],
        lengths: { [A]: 50_000_000, [B]: second },
      }).tx,
      { text: board(A, B), ...options },
      { maxClosureBytes: 100 },
    );
  const full = await pair(10_000_000);
  assert.deepEqual([full.assetIds, full.diagnostics], [[A, B], []]);
  const heavy = await pair(10_000_001);
  assert.deepEqual(heavy.assetIds, [A]);
  assert.deepEqual(
    heavy.diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "out-of-range",
        `The image "im2": ${WHITEBOARD_IMAGE_MESSAGES.tooLarge}`,
      ],
    ],
  );
});

test("a copied board's pictures count with its source's, each once, against the same 60 MB", async () => {
  const save = (size) =>
    derive(
      lookups({
        staged: [A, B],
        lengths: { [A]: 10_000_000, [B]: size, [C]: 30_000_000 },
      }).tx,
      {
        text: board(A, B),
        lineage: { byteLength: 2_000_000, assetIds: [A, C] },
      },
    );
  assert.deepEqual((await save(20_000_000)).assetIds, [A, B]);
  assert.deepEqual((await save(20_000_001)).assetIds, [A]);
});

test("a repeat is looked for only on a whiteboard, after its Media lock", async () => {
  const steps = [];
  const tx = {
    documentMedia: {
      lock: async (id) => steps.push(["lock", id]),
      itemByContent: async (...input) => (steps.push(input), { id: "held" }),
    },
  };
  const checked = { contentHash: "sha256:x", contentType: "image/png" };
  const document = { id: BOARD, headRevisionId: uuid(2) };
  assert.equal(
    await repeatedPicture(tx, { ...document, kind: "doc" }, checked),
    null,
  );
  assert.deepEqual(steps, []);
  assert.deepEqual(
    await repeatedPicture(tx, { ...document, kind: "whiteboard" }, checked),
    { id: "held" },
  );
  assert.deepEqual(steps, [
    ["lock", BOARD],
    [BOARD, uuid(2), checked],
  ]);
});

// ── The browser's upload function ────────────────────────────────────────────────────────

const { createManagedClient, ManagedApiError } = await load(
  "src/managed/client.ts",
);
const owner = { id: BOARD, kind: "whiteboard" };
const png = (name = "Shot.png") =>
  new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
const measure = async () => ({ width: 640, height: 480 });
const answering = (assetId, calls = []) => ({
  calls,
  uploadMediaPicture: async (...args) => {
    calls.push(args);
    return { value: { assetId }, etag: '"e"' };
  },
});
const failing = (error) => ({
  uploadMediaPicture: async () => {
    throw error;
  },
});
const reasonOf = (client, file = png(), options = {}) =>
  images.uploadOwnedPicture(client, owner, file, { measure, ...options }).then(
    () => assert.fail("the upload must fail"),
    (error) => {
      assert.equal(error.name, "PictureUploadError", String(error));
      assert.notEqual(error.message, "");
      return [error.reason, error.retryable];
    },
  );

test("an upload files the picture in the board's Media and answers its id and natural size", async () => {
  const client = answering(A);
  const onProgress = () => {};
  const { signal } = new AbortController();
  const file = png("Shot (1).png");
  assert.deepEqual(
    await images.uploadOwnedPicture(client, owner, file, {
      measure,
      onProgress,
      signal,
    }),
    { mediaId: A, size: { width: 640, height: 480 } },
  );
  assert.deepEqual(client.calls, [
    [
      BOARD,
      { file, name: "Shot (1)", contentType: "image/png" },
      { onProgress, signal },
    ],
  ]);
  // A bare Blob has no name; a picture the browser cannot measure still uploads.
  assert.deepEqual(
    await images.uploadOwnedPicture(
      client,
      owner,
      new Blob(["x"], { type: "image/webp" }),
      { measure: async () => Promise.reject(new Error("no size")) },
    ),
    { mediaId: A, size: null },
  );
  assert.equal(client.calls[1][1].name, images.PASTED_PICTURE_NAME);
});

test("each failure has its reason, and says whether trying again can help", async () => {
  const api = (status, code) => new ManagedApiError(status, code, "Refused.");
  for (const [status, code, expected] of [
    [401, "authentication-required", ["not-allowed", true]],
    [403, "forbidden", ["not-allowed", false]],
    [404, "not-found", ["not-allowed", false]],
    [413, "request-too-large", ["too-large", false]],
    [400, "invalid-request", ["wrong-type", false]],
    [422, "validation-failed", ["wrong-type", false]],
    [409, "media-full", ["server", false]],
    [429, "capacity-exceeded", ["server", true]],
    [500, "internal-error", ["server", true]],
    [503, "service-unavailable", ["server", true]],
    [0, "network", ["network", true]],
  ])
    assert.deepEqual(
      await reasonOf(failing(api(status, code))),
      expected,
      `${status} ${code}`,
    );
  assert.deepEqual(await reasonOf(failing(new Error("boom"))), [
    "server",
    true,
  ]);
});

test("a file Atlas never takes is refused before any request", async () => {
  const client = answering(A);
  assert.deepEqual(
    await reasonOf(client, new File(["x"], "a.gif", { type: "image/gif" })),
    ["wrong-type", false],
  );
  const large = png();
  Object.defineProperty(large, "size", { value: images.PICTURE_MAX_BYTES + 1 });
  assert.deepEqual(await reasonOf(client, large), ["too-large", false]);
  await assert.rejects(
    images.uploadOwnedPicture(client, { id: BOARD, kind: "diagram" }, png(), {
      measure,
    }),
    TypeError,
  );
  assert.deepEqual(client.calls, []);
});

test("an abort stays an abort, never a failure", async () => {
  const stopped = new DOMException("stopped", "AbortError");
  await assert.rejects(
    images.uploadOwnedPicture(failing(stopped), owner, png(), { measure }),
    (error) => error === stopped,
  );
  const client = answering(A);
  await assert.rejects(
    images.uploadOwnedPicture(client, owner, png(), {
      measure,
      signal: AbortSignal.abort(),
    }),
    { name: "AbortError" },
  );
  assert.deepEqual(client.calls, [], "nothing is sent after an abort");
});

test("stopped while the picture is measured, nothing is sent", async () => {
  const client = answering(A);
  const stop = new AbortController();
  await assert.rejects(
    images.uploadOwnedPicture(client, owner, png(), {
      measure: async () => {
        stop.abort();
        return { width: 1, height: 1 };
      },
      signal: stop.signal,
    }),
    { name: "AbortError" },
  );
  assert.deepEqual(client.calls, []);
});

test("one picture may have as many bytes as a save may count, and one more is refused in words", async () => {
  assert.equal(images.PICTURE_MAX_BYTES, FACTS_LIMITS.maxClosureBytes);
  // The most all pictures of a board may have together, the server's number too.
  assert.equal(
    images.BOARD_IMAGES_MAX_BYTES,
    assetKind("whiteboard").ownedMediaBytes,
  );
  const sized = (size) =>
    Object.defineProperty(png(), "size", { value: size, configurable: true });
  const client = answering(A);
  await images.uploadOwnedPicture(client, owner, sized(12_000_000), {
    measure,
  });
  assert.equal(client.calls.length, 1);
  const message = "The image is larger than 12 MB.";
  await assert.rejects(
    images.uploadOwnedPicture(client, owner, sized(12_000_001), { measure }),
    { reason: "too-large", message },
  );
  assert.equal(client.calls.length, 1);
  // The server's own refusal reads the same.
  await assert.rejects(
    images.uploadOwnedPicture(
      failing(new ManagedApiError(413, "request-too-large", "Refused.")),
      owner,
      png(),
      { measure },
    ),
    { reason: "too-large", message },
  );
});

test("trying again sends the same picture again and resolves to the stored one", async () => {
  const item = {
    id: uuid(710),
    folderId: null,
    name: "Shot",
    kind: "picture",
    assetId: A,
    contentType: "image/png",
    byteLength: 3,
    contentHash: `sha256:${"a".repeat(64)}`,
    createdAt: "2026-12-07T08:00:00.000Z",
    createdBy: { id: uuid(1), displayName: "Author" },
    linkedInHead: false,
    etag: '"item-1"',
  };
  const answers = [
    () => respond(500, errorBody("internal-error")),
    () => {
      throw new TypeError("Failed to fetch");
    },
    () => respond(201, item, { ETag: '"item-1"' }),
  ];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/documents/${BOARD}/media/items`]: () => answers.shift()(),
  });
  const client = createManagedClient(fetcher);
  const file = png();
  assert.deepEqual(await reasonOf(client, file), ["server", true]);
  assert.deepEqual(await reasonOf(client, file), ["network", true]);
  assert.deepEqual(
    await images.uploadOwnedPicture(client, owner, file, { measure }),
    { mediaId: A, size: { width: 640, height: 480 } },
  );
  const sent = calls.filter(({ key }) => key.startsWith("POST "));
  assert.equal(sent.length, 3);
  for (const { body } of sent) {
    assert.equal(body.get("name"), "Shot");
    assert.deepEqual(
      new Uint8Array(await body.get("file").arrayBuffer()),
      new Uint8Array([1, 2, 3]),
    );
  }
});

// ── A picture from a link ───────────────────────────────────────────────────

const LINK = "https://pics.example/Plans/Over%20view.png?size=2";
const IMPORT = `POST /api/v1/documents/${BOARD}/media/items/from-link`;
const importing = (answer) => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [IMPORT]: answer,
  });
  return { client: createManagedClient(fetcher), calls };
};

test("a link is the server's to fetch: only the import is sent, named after the link's file", async () => {
  const item = {
    id: uuid(710),
    folderId: null,
    name: "Over view",
    kind: "picture",
    assetId: A,
    contentType: "image/png",
    byteLength: 321,
    contentHash: `sha256:${"a".repeat(64)}`,
    createdAt: "2026-12-17T08:00:00.000Z",
    createdBy: { id: uuid(1), displayName: "Author" },
    linkedInHead: false,
    etag: '"item-1"',
  };
  const { client, calls } = importing(() =>
    respond(201, item, { ETag: '"item-1"' }),
  );
  const sizes = [];
  const run = (url) =>
    images.importOwnedPicture(client, owner, url, {
      measure: async (mediaId) => {
        sizes.push(mediaId);
        return { width: 640, height: 480 };
      },
    });
  assert.deepEqual(await run(LINK), {
    mediaId: A,
    size: { width: 640, height: 480 },
    byteLength: 321,
    alt: "Over view",
  });
  assert.deepEqual(sizes, [A], "the stored copy's size");
  // An address without a file name, and one whose name cannot be read.
  assert.equal((await run("https://pics.example/")).alt, "image");
  await run("https://pics.example/%E0%A4%A.png");
  assert.deepEqual(
    calls
      .filter(({ key }) => key !== "GET /api/auth/csrf")
      .map(({ key, body }) => [key, JSON.parse(body).name]),
    [
      [IMPORT, "Over view"],
      [IMPORT, "Picture"],
      [IMPORT, "Picture"],
    ],
  );
  assert.deepEqual(JSON.parse(calls.find(({ key }) => key === IMPORT).body), {
    url: LINK,
    name: "Over view",
  });
});

test("each refused link has the sentence the dialog shows", async () => {
  const refusal = async (url, answer) => {
    const { client, calls } = importing(answer);
    const error = await images
      .importOwnedPicture(client, owner, url, { measure })
      .catch((caught) => caught);
    assert.equal(error.name, "PictureUploadError");
    return [error.message, calls.some(({ key }) => key === IMPORT)];
  };
  for (const [status, code, message] of [
    [400, "link-not-public", "This link is not a public image link."],
    [400, "invalid-request", "This link is not a public image link."],
    [413, "request-too-large", "The image is larger than 12 MB."],
    [
      422,
      "validation-failed",
      "This file type is not supported. Use PNG, JPEG, WebP or SVG.",
    ],
    [422, "link-unreachable", "The image could not be fetched. Try again."],
    [
      429,
      "capacity-exceeded",
      "Too many imports. Wait a minute and try again.",
    ],
  ])
    assert.deepEqual(
      await refusal(LINK, () => respond(status, errorBody(code))),
      [message, true],
      code,
    );
  for (const url of ["", `https://pics.example/${"a".repeat(2048)}`])
    assert.deepEqual(await refusal(url, () => assert.fail("no request")), [
      "This link is not a public image link.",
      false,
    ]);
  const stop = new AbortController();
  const { client } = importing(() => {
    stop.abort();
    throw stop.signal.reason;
  });
  await assert.rejects(
    images.importOwnedPicture(client, owner, LINK, {
      measure,
      signal: stop.signal,
    }),
    { name: "AbortError" },
  );
});

// ── What a save of the board counts (src/whiteboard/editor/managed-board-images.ts) ──────

const { managedBoardImages } = await load(
  "src/whiteboard/editor/managed-board-images.ts",
);

/** A client that knows the board's Media, its head's pictures and, for a copy, its source. */
function sized({ filed = {}, head = {}, source = null } = {}) {
  const calls = [];
  const assets = (of) =>
    Object.entries(of).map(([id, byteLength]) => ({ id, byteLength }));
  return {
    calls,
    listDocumentMedia: async (id) => {
      calls.push("media");
      assert.equal(id, BOARD);
      return {
        revisionId: uuid(31),
        items: assets(filed).map(({ id: assetId, byteLength }) => ({
          assetId,
          byteLength,
        })),
      };
    },
    getDocument: async () => {
      calls.push("document");
      return {
        value: {
          lineage: source && { sourcePublicationId: source.publication },
        },
      };
    },
    getRevisionSnapshot: async (id, revision) => {
      calls.push("head");
      assert.deepEqual([id, revision], [BOARD, uuid(31)]);
      return { assets: assets(head) };
    },
    getPublicationSnapshot: async (publication) => {
      calls.push("source");
      assert.equal(publication, source.publication);
      return {
        snapshot: { assets: assets(source.media) },
      };
    },
  };
}
const { signal: never } = new AbortController();

test("sizes come from the Media listing, and the head is read only for a picture not filed there", async () => {
  const client = sized({ filed: { [A]: 10 }, head: { [B]: 20 } });
  const shelf = managedBoardImages(BOARD, () => client);
  const first = await shelf.stored([A], never);
  assert.equal(first.bytes.get(A), 10);
  assert.deepEqual(first.source, { media: [] });
  assert.deepEqual(client.calls, ["media", "document"]);
  const second = await shelf.stored([A, B], never);
  assert.equal(second.bytes.get(B), 20);
  assert.deepEqual(client.calls.slice(2), ["media", "head"]);
});

test("a copied board's source is counted: its pictures, read once", async () => {
  const source = {
    publication: uuid(41),
    media: { [C]: 30 },
  };
  const client = sized({ filed: { [A]: 10 }, source });
  const shelf = managedBoardImages(BOARD, () => client);
  const { bytes, source: counted } = await shelf.stored([A], never);
  assert.deepEqual(counted, { media: [C] });
  assert.equal(bytes.get(C), 30);
  await shelf.stored([A], never);
  assert.equal(client.calls.filter((call) => call === "source").length, 1);
});

test("a size that cannot be read is an error, never a guess", async () => {
  const client = sized({ filed: { [A]: 10 } });
  client.getDocument = async () => {
    throw new TypeError("no answer");
  };
  const shelf = managedBoardImages(BOARD, () => client);
  await assert.rejects(shelf.stored([A], never), TypeError);
});
