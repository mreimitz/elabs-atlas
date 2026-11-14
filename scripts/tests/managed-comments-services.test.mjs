import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  COMMENT_LIMITS,
  createCommentServices,
  sanitizeText,
} from "../../server/managed/comment-services.mjs";
import {
  anchorExists,
  anchorKinds,
  elementIdsFrom,
  readSource,
  useAnchorEngine,
  validateAnchor,
} from "../../server/managed/comment-anchors.mjs";
import {
  commentAccess,
  mentionable,
  requireEntryDeleter,
  requireResolver,
  threadVisible,
} from "../../server/managed/comment-policy.mjs";

/**
 * DG-203 comment logic without a database: text sanitizing and limits,
 * anchor validation and existence, the pure policy rules, input refusals
 * that happen before any transaction, and the picture upload's access check
 * before validation. The database suite (scripts/integration/
 * managed-comments.test.mjs) proves the same rules against PostgreSQL.
 */

const refused = (fn, code = "invalid-input") =>
  assert.throws(
    fn,
    (error) => error instanceof StoreError && error.code === code,
  );
const rejects = (promise, code) =>
  assert.rejects(
    promise,
    (error) => error instanceof StoreError && error.code === code,
  );

test("sanitizeText strips control characters, keeps tab and LF, and bounds length", () => {
  assert.equal(sanitizeText("a\r\nb\rc\td\u0007e\u0085", 100), "a\nb\nc\tde");
  assert.equal(
    sanitizeText("x".repeat(4000), COMMENT_LIMITS.bodyChars).length,
    4000,
  );
  // Characters, not UTF-16 units: 4,000 emoji pass, 4,001 do not.
  assert.equal([...sanitizeText("😀".repeat(4000), 4000)].length, 4000);
  refused(() => sanitizeText("😀".repeat(4001), 4000));
  refused(() => sanitizeText("x".repeat(4001), COMMENT_LIMITS.bodyChars));
  refused(() => sanitizeText("  \n\u0001 ", 100));
  assert.equal(sanitizeText("", 10, { allowEmpty: true }), "");
  refused(() => sanitizeText("\ud800", 10));
  refused(() => sanitizeText(42, 10));
  refused(() => sanitizeText(undefined, 10));
});

test("comment limits are the documented ones", () => {
  assert.deepEqual(
    {
      bodyChars: COMMENT_LIMITS.bodyChars,
      labelChars: COMMENT_LIMITS.labelChars,
      mentions: COMMENT_LIMITS.mentions,
      pictureBytes: COMMENT_LIMITS.pictureBytes,
      unusedPictures: COMMENT_LIMITS.unusedPictures,
      editWindowMs: COMMENT_LIMITS.editWindowMs,
      people: COMMENT_LIMITS.people,
      peopleQueryMin: COMMENT_LIMITS.peopleQueryMin,
    },
    {
      bodyChars: 4000,
      labelChars: 200,
      mentions: 20,
      pictureBytes: 2 * 1024 * 1024,
      unusedPictures: 20,
      editWindowMs: 15 * 60 * 1000,
      people: 20,
      peopleQueryMin: 2,
    },
  );
  assert.ok(Object.isFrozen(COMMENT_LIMITS));
});

test("anchors: exact shapes per kind, everything else refused", () => {
  assert.deepEqual(anchorKinds().slice(0, 3), ["element", "rect", "story"]);
  for (const elementId of [
    "api",
    "a->b",
    "a->b#2",
    "msg:1",
    "link:a->b",
    "@marketecture",
    "orders.customer_id->customers.id",
  ])
    assert.deepEqual(validateAnchor({ kind: "element", elementId }), {
      kind: "element",
      elementId,
    });
  for (const elementId of ["", "-x", "a b", "x".repeat(301), "<script>", 7])
    refused(() => validateAnchor({ kind: "element", elementId }));
  refused(() => validateAnchor({ kind: "element", elementId: "a", extra: 1 }));
  assert.deepEqual(
    validateAnchor({ kind: "rect", x: 0, y: 0.5, w: 1, h: 0.5 }),
    { kind: "rect", x: 0, y: 0.5, w: 1, h: 0.5 },
  );
  for (const rect of [
    { x: 0.5, y: 0, w: 0.6, h: 0.1 },
    { x: 0, y: 0, w: 0, h: 0.1 },
    { x: -0.1, y: 0, w: 0.1, h: 0.1 },
    { x: 0, y: 0, w: Number.NaN, h: 0.1 },
    { x: "0", y: 0, w: 0.1, h: 0.1 },
  ])
    refused(() => validateAnchor({ kind: "rect", ...rect }));
  assert.deepEqual(validateAnchor({ kind: "story", stepIndex: 99 }), {
    kind: "story",
    stepIndex: 99,
  });
  for (const stepIndex of [-1, 100, 1.5, "1"])
    refused(() => validateAnchor({ kind: "story", stepIndex }));
  for (const anchor of [
    null,
    [],
    "element",
    { kind: "unknown" },
    { kind: "text", blockId: "b" },
    { elementId: "a" },
  ])
    refused(() => validateAnchor(anchor));
});

test("entry anchors: one catalog entry by its key, only in a catalog file that has it", async () => {
  // DG-218: plan §2.6, a catalog entry takes the `entry` anchor (panel only).
  assert.ok(anchorKinds().includes("entry"));
  for (const key of ["lambda", "s3", "api-gateway", "x".repeat(100)])
    assert.deepEqual(validateAnchor({ kind: "entry", key }), {
      kind: "entry",
      key,
    });
  for (const key of ["", "-x", "Lambda", "a b", "a/b", "x".repeat(101), 7])
    refused(() => validateAnchor({ kind: "entry", key }));
  refused(() => validateAnchor({ kind: "entry", key: "a", vendor: "aws" }));
  refused(() => validateAnchor({ kind: "entry" }));

  const file = await readSource(
    "catalog-entry",
    Buffer.from(
      "# Atlas parts\nlambda:\n  name: Lambda\n  icon: aws/lambda\nnote: plain\n",
    ),
  );
  assert.ok(anchorExists(file, { kind: "entry", key: "lambda" }));
  assert.ok(!anchorExists(file, { kind: "entry", key: "gone" }));
  assert.ok(
    !anchorExists(file, { kind: "entry", key: "note" }),
    "a key whose value is not an entry's fields",
  );
  assert.ok(
    !anchorExists(file, { kind: "entry", key: "constructor" }),
    "never an inherited key",
  );
  const broken = await readSource("catalog-entry", Buffer.from("a: [\n"));
  assert.ok(!anchorExists(broken, { kind: "entry", key: "a" }));
  const doc = await readSource("doc", Buffer.from("lambda:\n  name: x\n"));
  assert.ok(!anchorExists(doc, { kind: "entry", key: "lambda" }));
});

test("an Image asset takes a marked area of its picture and nothing else", async () => {
  // DG-218: a rect anchor's fractions are of the picture's own pixels (image-anchor.ts). This
  // pins existing server behaviour the picture surface relies on: DG-218 changed nothing on the
  // server for images, so the test passes with or without its client change.
  const image = await readSource(
    "image",
    Buffer.from("title: Rack\nimage: rack.png\n"),
  );
  for (const area of [
    { kind: "rect", x: 0, y: 0, w: 1, h: 1 },
    { kind: "rect", x: 0.25, y: 0.5, w: 0.5, h: 0.25 },
  ])
    assert.ok(anchorExists(image, validateAnchor(area)));
  assert.ok(!anchorExists(image, { kind: "element", elementId: "rack" }));
  assert.ok(!anchorExists(image, { kind: "story", stepIndex: 0 }));
  assert.ok(!anchorExists(image, { kind: "entry", key: "rack" }));
});

test("anchor existence reads the compiled element ids, story steps and nothing for documents", async () => {
  // A stand-in compilation: the real one (the content engine) is proven per
  // diagram kind in the database suite.
  const engine = {
    ICON_NAMES: [],
    checkText: (text) =>
      text.includes("broken")
        ? { spec: null }
        : {
            spec: {
              nodes: [{ id: "api" }, { id: "db" }],
              edges: [{ id: "api->db" }],
            },
          },
  };
  const ids = elementIdsFrom(
    engine,
    "nodes:\n  - id: api\n  - id: extra\nstory:\n  steps:\n    - id: s1\n",
  );
  assert.deepEqual([...ids].sort(), ["api", "api->db", "db", "extra"]);
  assert.equal(elementIdsFrom(engine, "broken"), null);
  assert.equal(
    elementIdsFrom(
      {
        checkText: () => {
          throw new Error("x");
        },
      },
      "a: 1",
    ),
    null,
  );

  useAnchorEngine(async () => engine);
  try {
    const source = await readSource(
      "diagram",
      Buffer.from("story:\n  steps:\n    - id: s1\n    - id: s2\n"),
    );
    assert.ok(anchorExists(source, { kind: "element", elementId: "api->db" }));
    assert.ok(!anchorExists(source, { kind: "element", elementId: "gone" }));
    assert.ok(anchorExists(source, { kind: "story", stepIndex: 1 }));
    assert.ok(!anchorExists(source, { kind: "story", stepIndex: 2 }));
    assert.ok(anchorExists(source, { kind: "rect", x: 0, y: 0, w: 1, h: 1 }));
    // Unknown ids (no compilation) are never "present".
    const unknown = await readSource("diagram", Buffer.from("broken"));
    assert.equal(unknown.elementIds, null);
    assert.ok(!anchorExists(unknown, { kind: "element", elementId: "api" }));
    const doc = await readSource("doc", Buffer.from("# api"));
    // DG-208: a document's comment targets are its blocks (a heading with an
    // id); this one has none.
    const { blocks, ...rest } = doc;
    assert.deepEqual(rest, { kind: "doc", value: null, elementIds: null });
    assert.deepEqual([...blocks.keys()], []);
    assert.ok(!anchorExists(doc, { kind: "element", elementId: "api" }));
    assert.ok(!anchorExists(source, { kind: "chart", chartId: "c" }));
  } finally {
    useAnchorEngine(() => import("../../.managed/content-engine.mjs"));
  }
});

const me = { id: randomUUID() };
const other = { id: randomUUID() };
const draftAccess = {
  draft: true,
  editor: false,
  moderator: false,
  publication: null,
};
const readerAccess = {
  draft: false,
  editor: false,
  moderator: false,
  publication: { number: 2 },
};

test("policy: publication readers see v1..vN, draft access sees all", () => {
  const thread = (publicationNumber) => ({ publicationNumber });
  assert.ok(threadVisible(draftAccess, thread(null)));
  assert.ok(threadVisible(draftAccess, thread(9)));
  assert.ok(threadVisible(readerAccess, thread(1)));
  assert.ok(threadVisible(readerAccess, thread(2)));
  assert.ok(!threadVisible(readerAccess, thread(3)));
  assert.ok(!threadVisible(readerAccess, thread(null)));
});

test("policy: resolve needs the author or an editor; delete the author or a moderator", () => {
  requireResolver(readerAccess, me, { createdBy: me.id });
  requireResolver({ ...readerAccess, editor: true }, me, {
    createdBy: other.id,
  });
  refused(
    () => requireResolver(readerAccess, me, { createdBy: other.id }),
    "forbidden",
  );
  refused(
    () =>
      requireResolver({ ...readerAccess, moderator: true }, me, {
        createdBy: other.id,
      }),
    "forbidden",
  );
  requireEntryDeleter(readerAccess, me, { authorId: me.id });
  requireEntryDeleter({ ...readerAccess, moderator: true }, me, {
    authorId: other.id,
  });
  refused(
    () =>
      requireEntryDeleter({ ...readerAccess, editor: true }, me, {
        authorId: other.id,
      }),
    "forbidden",
  );
});

test("policy: a private document's people suggestion confirms only its author", () => {
  const access = {
    document: { visibility: "private", authorId: other.id },
    publication: null,
  };
  assert.ok(mentionable(access, me, 0, { id: other.id }, true));
  assert.ok(!mentionable(access, me, 0, { id: randomUUID() }, true));
});

/** Services over a stub store: `load` decides what the policy sources return. */
function stubServices({ load, query = async () => ({ rows: [] }) } = {}) {
  const calls = [];
  const tx = { query, comments: {} };
  const services = createCommentServices({
    context: {
      store: {
        read: async (fn) => (calls.push("read"), fn(tx)),
        transaction: async (fn) => (calls.push("transaction"), fn(tx)),
      },
      authenticate: async () => ({ now: Date.now() }),
    },
    sources: {
      load: async (...args) => {
        calls.push("load");
        return load(...args);
      },
    },
  });
  return { services, calls };
}
const outsider = () =>
  stubServices({
    load: async () => {
      throw new StoreError("not-found");
    },
  });

test("no access is the not-found of reading the document", async () => {
  const { services } = outsider();
  const documentId = randomUUID();
  await rejects(services.listThreads({ actor: me, documentId }), "not-found");
  await rejects(
    services.people({ actor: me, documentId, q: "Ana" }),
    "not-found",
  );
  await rejects(
    commentAccess(
      {
        load: async () => {
          throw new StoreError("not-found");
        },
      },
      { query: async () => ({ rows: [] }) },
      me,
      { now: 0 },
      documentId,
    ),
    "not-found",
  );
  // Other failures are not turned into not-found (fail closed, visibly).
  const broken = stubServices({
    load: async () => {
      throw new StoreError("service-unavailable");
    },
  });
  await rejects(
    broken.services.listThreads({ actor: me, documentId }),
    "service-unavailable",
  );
});

test("invalid input is refused before any transaction", async () => {
  const { services, calls } = outsider();
  const documentId = randomUUID();
  const base = {
    actor: me,
    documentId,
    requestId: randomUUID(),
    anchor: { kind: "rect", x: 0, y: 0, w: 1, h: 1 },
    body: "Hello",
  };
  await rejects(
    services.createThread({ ...base, mode: "suggestion" }),
    "invalid-input",
  );
  await rejects(
    services.createThread({ ...base, body: "x".repeat(4001) }),
    "invalid-input",
  );
  await rejects(
    services.createThread({ ...base, body: " \n " }),
    "invalid-input",
  );
  await rejects(
    services.createThread({
      ...base,
      anchor: { kind: "element", elementId: "a b" },
    }),
    "invalid-input",
  );
  await rejects(
    services.createThread({ ...base, via: "browser" }),
    "invalid-input",
  );
  await rejects(
    services.createThread({ ...base, unexpected: true }),
    "invalid-input",
  );
  await rejects(
    services.listThreads({ actor: me, documentId, status: "closed" }),
    "invalid-input",
  );
  await rejects(
    services.listThreads({ actor: me, documentId, proposalId: "nope" }),
    "invalid-input",
  );
  await rejects(
    services.myThreads({ actor: me, status: "mine" }),
    "invalid-input",
  );
  await rejects(
    services.people({ actor: me, documentId, q: "x".repeat(101) }),
    "invalid-input",
  );
  await rejects(
    services.people({ actor: me, documentId, q: "a\u0000" }),
    "invalid-input",
  );
  const thread = { actor: me, threadId: randomUUID(), requestId: randomUUID() };
  await rejects(services.updateThread({ ...thread }), "invalid-input");
  await rejects(
    services.updateThread({
      ...thread,
      status: "resolved",
      anchor: base.anchor,
    }),
    "invalid-input",
  );
  await rejects(
    services.updateThread({ ...thread, status: "open", note: "why" }),
    "invalid-input",
  );
  await rejects(
    services.updateThread({ ...thread, status: "done" }),
    "invalid-input",
  );
  await rejects(
    services.setMute({ actor: me, threadId: thread.threadId, muted: "yes" }),
    "invalid-input",
  );
  const entry = { actor: me, entryId: randomUUID(), body: "Hi" };
  await rejects(
    services.editEntry({
      ...entry,
      mentions: Array.from({ length: 21 }, randomUUID),
    }),
    "invalid-input",
  );
  await rejects(
    services.editEntry({ ...entry, mentions: ["not-a-uuid"] }),
    "invalid-input",
  );
  await rejects(
    services.editEntry({ ...entry, mentionGroups: ["everyone"] }),
    "invalid-input",
  );
  assert.deepEqual(calls, []);
});

test("an outsider's picture upload is not-found before any picture validation", async () => {
  const documentId = randomUUID();
  const oversized = Buffer.alloc(COMMENT_LIMITS.pictureBytes + 1, 0x89);
  for (const [contentType, bytes] of [
    ["image/png", oversized],
    ["text/html", Buffer.from("<script>alert(1)</script>")],
    ["image/png", Buffer.alloc(0)],
  ]) {
    const { services, calls } = outsider();
    await rejects(
      services.uploadPicture({
        actor: me,
        documentId,
        requestId: randomUUID(),
        contentType,
        bytes,
      }),
      "not-found",
    );
    assert.ok(calls.includes("load"), "access was checked");
  }
});
