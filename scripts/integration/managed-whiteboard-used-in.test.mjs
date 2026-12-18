import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { serveMcp } from "./mcp-keys-fixture.mjs";

/**
 * DG-541 R7: Used in of a whiteboard and of one frame of it, on PostgreSQL through the real
 * managed server and `/mcp` with real personal API keys.
 *
 * - Frame F1 has two consumers the caller may read and one they may not: two are named, the third
 *   is a number. The board's own answer names the consumer of the whole board too.
 * - The unreadable consumer's title and ID are in no response and in no log line, whoever asks.
 * - A part nobody uses answers nothing; a use by an older revision of its source is none.
 * - Pages of one entry add up to the same names and the same count; a cursor of one part does not
 *   open another's.
 * - A person who may not open the board, and a visitor who is signed out, learn nothing.
 *
 * The board is wb-small. Its whole-board consumer is a board that really places it, so its edge is
 * the one the database derives; the uses of a frame are seeded, since no document can name a frame
 * of a board yet (DG-539 and DG-540 write those edges).
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-used-in
 */
const WB_SMALL = await readFile(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const SECRET_TITLE = "Umbrafinch runbook";
const F1 = "frame:f-ingest";

test("DG-541 R7: Used in names the readable consumers of a board and of its frame and counts the others", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");
  const boards = await w.restricted("Boards", owner, [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const logged = [];
  const tool = await serveMcp(t, w, logged, "whiteboards,documents");

  const create = async (who, folder, kind, title, yaml) => {
    const response = await w.post(who, "/api/v1/documents", {
      folderId: folder.id,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  const publish = async (id) => {
    const response = await w.publish(id);
    assert.equal(response.status, 201, response.body);
  };
  /** `source` shows `part` of `target`, as its head and (when it has one) its publication. */
  const uses = async (source, target, [scope, ref], { revisionId } = {}) => {
    const { headRevisionId, publicationId } = await w.record(source);
    const add = (role, revision, publication) =>
      w.db.query(
        `INSERT INTO reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id, source_object_id, target_scope, target_scope_ref)
         VALUES($1,$2,$3,'whiteboard',$4,$5,'embed-1',$6,$7)`,
        [source, role, target, revision, publication, scope, ref],
      );
    await add("head", revisionId ?? headRevisionId, null);
    if (publicationId && !revisionId)
      await add("publication", null, publicationId);
  };

  const board = await create(
    author,
    boards,
    "whiteboard",
    "Ingest review",
    WB_SMALL,
  );
  const alpha = await create(author, boards, "doc", "Alpha notes", "# Alpha\n");
  const beta = await create(author, boards, "doc", "Beta notes", "# Beta\n");
  const stale = await create(author, boards, "doc", "Old notes", "# Old\n");
  const secret = await create(
    stranger,
    w.hidden,
    "doc",
    SECRET_TITLE,
    "# Hidden\n",
  );
  const overview = await create(
    author,
    boards,
    "whiteboard",
    "Whole overview",
    `title: Whole overview\nwhiteboard: 1\nobjects:\n  - { id: p-board, type: placement, asset: ${board}, resolution: live, box: { x: 0, y: 0, w: 480, h: 320 } }\n`,
  );
  for (const id of [board, alpha, beta, overview]) await publish(id);
  const older = (await w.record(stale)).headRevisionId;
  await w.save(author, stale, "# Old\n\nNo longer shows the board.\n");

  await uses(alpha, board, ["frame", "f-ingest"]);
  await uses(beta, board, ["frame", "f-ingest"]);
  await uses(secret, board, ["frame", "f-ingest"]);
  await uses(stale, board, ["frame", "f-ingest"], { revisionId: older });

  const path = (query = "") => `/api/v1/documents/${board}/used-in${query}`;
  const entry = (documentId, kind, title, latest) => ({
    documentId,
    kind,
    title,
    latest,
    published: true,
  });
  /** What `who` is to see; a reader sees publications only. */
  const expected = (latest) => {
    const frame = [
      entry(alpha, "doc", "Alpha notes", latest),
      entry(beta, "doc", "Beta notes", latest),
    ];
    return {
      frame,
      whole: [
        ...frame,
        entry(overview, "whiteboard", "Whole overview", latest),
      ],
    };
  };
  const bodies = [];
  const ok = (response) => {
    assert.equal(response.status, 200, response.body);
    bodies.push(response.body);
    return response.json;
  };

  // The control: the seeded use is a real one, which its own owner's document has.
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM reference_edges WHERE target_document_id=$1 AND target_scope='frame'",
        [board],
      )
    ).rows[0].n,
    6,
    "two edges each of the published two, one each of the unreadable and the older",
  );

  for (const [label, who, latest] of [
    ["the author", author, true],
    ["a Reader", reader, false],
  ]) {
    const { frame, whole } = expected(latest);
    await t.test(
      `${label}: the frame names two and counts one, the board names three and counts one`,
      async () => {
        assert.deepEqual(ok(await w.get(who, path(`?part=${F1}`))), {
          items: frame,
          nextCursor: null,
          unreadableCount: 1,
        });
        assert.deepEqual(ok(await w.get(who, path())), {
          items: whole,
          nextCursor: null,
          unreadableCount: 1,
        });
        // A frame nobody shows, and one that is not on the board.
        for (const part of ["frame:f-store", "frame:f-gone"])
          assert.deepEqual(ok(await w.get(who, path(`?part=${part}`))), {
            items: [],
            nextCursor: null,
            unreadableCount: 0,
          });
      },
    );

    await t.test(
      `${label}: pages of one entry add up to the same names and count`,
      async () => {
        for (const [query, all] of [
          [`&part=${F1}`, frame],
          ["", whole],
        ]) {
          const items = [];
          let unreadable = 0,
            cursor = null,
            pages = 0;
          do {
            const page = ok(
              await w.get(
                who,
                path(
                  `?limit=1${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
                ),
              ),
            );
            items.push(...page.items);
            unreadable += page.unreadableCount;
            cursor = page.nextCursor;
            assert.ok(++pages < 10, "the pages end");
          } while (cursor);
          assert.deepEqual(items, all);
          assert.equal(unreadable, 1);
        }
      },
    );

    await t.test(
      `${label}'s key gets the same answers from activity used-in`,
      async () => {
        for (const [args, items] of [
          [{ part: F1 }, frame],
          [{}, whole],
        ]) {
          const answer = await tool(who, "activity", {
            verb: "used-in",
            documentId: board,
            ...args,
          });
          assert.equal(answer.ok, true, answer.body);
          bodies.push(answer.body);
          assert.deepEqual(answer.value.items, items);
          assert.equal(answer.value.unreadableCount, 1);
          assert.equal(answer.value.nextCursor, null);
        }
      },
    );
  }

  await t.test(
    "the unreadable consumer is in no response and no log line",
    async () => {
      assert.ok(bodies.length >= 16, "there were responses to look at");
      for (const text of [...bodies, ...logged])
        for (const hidden of [secret, SECRET_TITLE, "Umbrafinch", stale])
          assert.ok(!text.includes(hidden), hidden);
      // The control: its own owner opens it under that ID and title.
      const own = await w.get(stranger, `/api/v1/documents/${secret}`);
      assert.equal(own.status, 200, own.body);
      assert.ok(own.body.includes(SECRET_TITLE));
    },
  );

  await t.test(
    "a cursor of one part opens no other part, and part is for whiteboards only",
    async () => {
      const first = ok(await w.get(author, path(`?limit=1&part=${F1}`)));
      assert.ok(first.nextCursor);
      const cursor = encodeURIComponent(first.nextCursor);
      for (const query of [
        `?limit=1&cursor=${cursor}`,
        `?limit=1&part=frame:f-store&cursor=${cursor}`,
      ])
        assert.equal((await w.get(author, path(query))).status, 400, query);
      for (const part of ["f-ingest", "area:a-hot", "frame:", "frame:1x"])
        assertError(
          await w.get(author, path(`?part=${encodeURIComponent(part)}`)),
          400,
          "invalid-request",
        );
      const onDoc = await w.get(
        author,
        `/api/v1/documents/${alpha}/used-in?part=${F1}`,
      );
      assert.equal(onDoc.status, 400, onDoc.body);
      // Another kind's answer carries no count at all.
      const plain = await w.get(author, `/api/v1/documents/${alpha}/used-in`);
      assert.deepEqual(plain.json, { items: [], nextCursor: null });
    },
  );

  await t.test(
    "who may not open the board learns nothing of it, signed in, signed out or with a key",
    async () => {
      for (const query of ["", `?part=${F1}`]) {
        const refused = await w.get(stranger, path(query));
        assertError(refused, 404, "not-found");
        const unknown = await w.get(
          stranger,
          `/api/v1/documents/${randomUUID()}/used-in${query}`,
        );
        const same = ({ json }) => ({ ...json, requestId: null });
        assert.deepEqual(same(refused), same(unknown));
        const signedOut = await call(w.port, path(query));
        assertError(signedOut, 401, "authentication-required");
      }
      const withKey = await tool(stranger, "activity", {
        verb: "used-in",
        documentId: board,
        part: F1,
      });
      assert.equal(withKey.ok, false, withKey.body);
      assert.equal(withKey.value.code, "not-found", withKey.body);
    },
  );
});
