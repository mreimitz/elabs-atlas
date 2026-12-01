import test from "node:test";
import assert from "node:assert/strict";
import {
  BLOCK_LIMITS,
  isBlockTitle,
} from "../../server/managed/block-kinds.mjs";
import { BLOCK_AUDIT_ACTIONS } from "../../server/managed/block-services.mjs";

// DG-414: read as a namespace, so this file loads on code without them.
const repository =
  await import("../../server/managed/repositories/document-blocks.mjs");
const { documentBlockRepositories } = repository;

/**
 * DG-414: a block filed into a document's Blocks by a publication or copy
 * (repositories/document-blocks.mjs `adopt`) keeps a title of up to
 * BLOCK_LIMITS.titleCharacters characters counted as code points, holds the
 * document to the given `maxBlocks` and writes one `block.adopt` audit row
 * per block it writes; a diagram view rewritten in the same document
 * (`rewriteViews`) never leaves a revision numbered above the block's head.
 * The transaction here is a fake that answers the repository's queries by
 * their text; the DB suites managed-document-blocks and
 * managed-document-block-publication run the same paths on PostgreSQL.
 */
const DOC = "aaaaaaaa-0000-4000-8000-000000000001";
const SOURCE_DOC = "aaaaaaaa-0000-4000-8000-000000000002";
const ACTOR = "aaaaaaaa-0000-4000-8000-0000000000ac";
const APPROVER = "aaaaaaaa-0000-4000-8000-0000000000ad";
const AUDIT = { actorId: APPROVER, requestId: "req-approve" };
const block = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const revision = (n) =>
  `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A source block revision of SOURCE_DOC. */
const source = (n, { title = `Block ${n}`, kind = "chart" } = {}) => ({
  id: revision(n),
  document_id: SOURCE_DOC,
  block_id: block(n),
  definition_yaml: `type: bar\n# ${n}\n`,
  content_hash: `sha256:source-${n}`,
  actor_id: ACTOR,
  kind,
  title,
});

function fakeTx({ from = [], held = [], live = [], views = [] } = {}) {
  const queries = [];
  const audits = [];
  let version = 1;
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    audit: {
      async append(row) {
        audits.push(row);
      },
    },
    async query(sql, params) {
      queries.push([sql, params]);
      if (sql.startsWith("SELECT r.id,r.document_id")) return { rows: from };
      if (sql.startsWith("SELECT b.id,b.kind")) return { rows: held };
      if (sql.startsWith("SELECT id,lower(title)")) return { rows: live };
      if (sql.startsWith("SELECT r.id,r.block_id")) return { rows: views };
      if (sql.includes("RETURNING version"))
        return { rows: [{ version: String((version += 1)) }] };
      if (sql.includes("RETURNING number")) return { rows: [{ number: 7 }] };
      return { rows: [] };
    },
  };
  return { tx, queries, audits };
}
const adoptWith = (fake, sources, options = {}) =>
  documentBlockRepositories(fake.tx).documentBlocks.adopt(DOC, sources, {
    actorId: ACTOR,
    audit: AUDIT,
    ...options,
  });
const pinOf = (s) => ({ blockId: s.block_id, blockRevisionId: s.id });
const createdTitle = (queries) =>
  queries.find(([sql]) => sql.startsWith("INSERT INTO document_blocks("))[1][3];
const refusal = (code) => (error) => {
  assert.equal(error?.code, code, error?.stack);
  return true;
};

test("a filed block's title keeps 200 characters outside the Basic Multilingual Plane", () => {
  const emoji = "\u{1F4CA}".repeat(BLOCK_LIMITS.titleCharacters);
  assert.equal(repository.suffixedBlockTitle(emoji, 1), emoji);
  const second = repository.suffixedBlockTitle(emoji, 2);
  assert.equal(
    second,
    `${"\u{1F4CA}".repeat(BLOCK_LIMITS.titleCharacters - 4)} (2)`,
  );
  assert.equal(isBlockTitle(second), true);
  assert.equal([...second].length, BLOCK_LIMITS.titleCharacters);
  // A cut never splits a surrogate pair.
  const odd = `a${"\u{1F4CA}".repeat(BLOCK_LIMITS.titleCharacters - 1)}`;
  for (const n of [2, 9, 10, 99, 100])
    assert.equal(isBlockTitle(repository.suffixedBlockTitle(odd, n)), true);
});

test("adopt files a block under its whole title when it counts 200 code points", async () => {
  const title = `a${"\u{1F4CA}".repeat(BLOCK_LIMITS.titleCharacters - 1)}`;
  const s = source(1, { title });
  const fake = fakeTx({ from: [s] });
  await adoptWith(fake, [pinOf(s)]);
  assert.equal(createdTitle(fake.queries), title);
});

test("adopt writes one block.adopt audit row per block it writes, under the given audit", async () => {
  const created = source(1);
  const revised = source(2);
  const unchanged = source(3);
  const fake = fakeTx({
    from: [created, revised, unchanged],
    held: [
      {
        id: block(2),
        kind: "chart",
        title: "Block 2",
        deleted_at: null,
        head_revision_id: revision(20),
        number: 4,
        content_hash: "sha256:older",
      },
      {
        id: block(3),
        kind: "chart",
        title: "Block 3",
        deleted_at: null,
        head_revision_id: revision(30),
        number: 2,
        content_hash: unchanged.content_hash,
      },
    ],
    live: [
      { id: block(2), title: "block 2" },
      { id: block(3), title: "block 3" },
    ],
  });
  const pins = await adoptWith(fake, [created, revised, unchanged].map(pinOf));
  assert.equal(repository.BLOCK_ADOPT_AUDIT_ACTION, BLOCK_AUDIT_ACTIONS.adopt);
  assert.equal(BLOCK_AUDIT_ACTIONS.adopt, "block.adopt");
  assert.deepEqual(
    fake.audits.map((a) => ({
      ...a,
      resourceVersion: typeof a.resourceVersion,
    })),
    [
      {
        actorId: APPROVER,
        action: "block.adopt",
        requestId: "req-approve",
        resourceId: block(1),
        resourceVersion: "string",
        details: {
          documentId: DOC,
          kind: "chart",
          blockRevisionId: pins[0].blockRevisionId,
          number: 1,
          sourceDocumentId: SOURCE_DOC,
          restored: false,
        },
      },
      {
        actorId: APPROVER,
        action: "block.adopt",
        requestId: "req-approve",
        resourceId: block(2),
        resourceVersion: "string",
        details: {
          documentId: DOC,
          kind: "chart",
          blockRevisionId: pins[1].blockRevisionId,
          number: 7,
          sourceDocumentId: SOURCE_DOC,
          restored: false,
        },
      },
    ],
  );
  assert.equal(pins[2].blockRevisionId, revision(30));
});

test("adopt holds the document to the maxBlocks it is given", async () => {
  const sources = [source(1), source(2)];
  const live = [{ id: block(9), title: "other" }];
  await assert.rejects(
    adoptWith(fakeTx({ from: sources, live }), sources.map(pinOf), {
      maxBlocks: 2,
    }),
    refusal("capacity-exceeded"),
  );
  const fits = await adoptWith(
    fakeTx({ from: sources, live }),
    sources.map(pinOf),
    { maxBlocks: 3 },
  );
  assert.equal(fits.length, 2);
  for (const maxBlocks of [0, 1.5, BLOCK_LIMITS.maxBlocks + 1, "3"])
    await assert.rejects(
      adoptWith(fakeTx({ from: sources }), sources.map(pinOf), { maxBlocks }),
      refusal("invalid-input"),
    );
});

test("adopt refuses without a well-formed audit", async () => {
  const s = source(1);
  for (const audit of [
    undefined,
    { actorId: APPROVER },
    { actorId: "nobody", requestId: "req" },
    { actorId: APPROVER, requestId: "" },
    { actorId: APPROVER, requestId: "x".repeat(129) },
    { actorId: APPROVER, requestId: "line\nbreak" },
  ]) {
    const fake = fakeTx({ from: [s] });
    await assert.rejects(
      adoptWith(fake, [pinOf(s)], { audit }),
      refusal("invalid-input"),
    );
    assert.deepEqual(fake.queries, []);
  }
});

const SKETCH = "dddddddd-0000-4000-8000-000000000001";
const PUBLIC_SKETCH = "dddddddd-0000-4000-8000-000000000002";
const view = ({ headRevisionId, deletedAt = null }) => ({
  id: revision(1),
  block_id: block(1),
  definition_yaml: `ref: ws/${SKETCH}\n`,
  actor_id: ACTOR,
  kind: "diagram-view",
  deleted_at: deletedAt,
  head_revision_id: headRevisionId,
  head_hash: "sha256:head",
});
const rewrite = (fake) =>
  documentBlockRepositories(fake.tx).documentBlocks.rewriteViews(
    DOC,
    [{ blockId: block(1), blockRevisionId: revision(1) }],
    { refIds: { [SKETCH]: PUBLIC_SKETCH } },
  );
const inserts = (queries) =>
  queries.filter(([sql]) =>
    sql.startsWith("INSERT INTO document_block_revisions"),
  );
const headMoves = (queries) =>
  queries.filter(([sql]) => sql.includes("SET head_revision_id="));

// Guards behaviour DG-414 keeps unchanged: it passes with or without the fix.
test("rewriteViews: a view not edited since becomes the head at the rewritten revision (unchanged behaviour)", async () => {
  const fake = fakeTx({ views: [view({ headRevisionId: revision(1) })] });
  const [pinned] = await rewrite(fake);
  assert.equal(inserts(fake.queries).length, 1);
  assert.match(inserts(fake.queries)[0][1][3], new RegExp(PUBLIC_SKETCH));
  assert.deepEqual(
    headMoves(fake.queries).map(([, p]) => p[2]),
    [pinned.blockRevisionId],
  );
});

test("rewriteViews: a view edited since keeps its definition at a head numbered after the rewritten revision", async () => {
  const fake = fakeTx({ views: [view({ headRevisionId: revision(2) })] });
  const [pinned] = await rewrite(fake);
  const written = inserts(fake.queries);
  assert.equal(written.length, 2);
  assert.equal(written[0][1][0], pinned.blockRevisionId);
  // The head's own definition again, after the rewritten one, as the head.
  assert.match(
    written[1][0],
    /FROM document_block_revisions h WHERE h\.id=\$4/,
  );
  assert.equal(written[1][1][3], revision(2));
  assert.deepEqual(
    headMoves(fake.queries).map(([, p]) => p[2]),
    [written[1][1][0]],
  );
});

test("rewriteViews: a deleted view whose head is the source moves its head and stays deleted", async () => {
  const fake = fakeTx({
    views: [view({ headRevisionId: revision(1), deletedAt: new Date() })],
  });
  const [pinned] = await rewrite(fake);
  assert.equal(inserts(fake.queries).length, 1);
  assert.deepEqual(
    headMoves(fake.queries).map(([sql, p]) => [
      sql.includes("deleted_at"),
      p[2],
    ]),
    [[false, pinned.blockRevisionId]],
  );
});
