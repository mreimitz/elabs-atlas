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
 * DG-541: comments on a whiteboard, on PostgreSQL through the real managed server and `/mcp` with
 * real personal API keys.
 *
 * - R5: a thread follows its object by ID; a save that moves the object moves the thread's box
 *   with it, and one that deletes the frame marks the thread orphaned at its last box. A save that
 *   brings the frame back brings the thread back. An area stays. A reader's copy keeps the place
 *   the publication shows.
 * - R6: a Reader reads and posts, resolves their own thread and not another person's; a person
 *   without access gets the answer of an unknown ID; the Reader's key answers the same.
 * - R14: the same through an author's key: create, reply, reattach, resolve.
 * - R3: the routes a board's link asks for tell a person without access nothing of the board.
 * - R16: access withdrawn before the comment arrives: refused, and no thread is stored.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-comments
 */
const WB_SMALL = await readFile(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** wb-small after `s-api` moved, with the frame Storage or without it. */
const API_BOX = "box: { x: 80, y: 40, w: 200, h: 120 }";
const FRAME = / {2}- id: f-store\n(?: {4}.*\n)+/;
assert.ok(WB_SMALL.includes(API_BOX) && FRAME.test(WB_SMALL));
const MOVED = WB_SMALL.replace(
  API_BOX,
  "box: { x: 180, y: 90, w: 200, h: 120 }",
);
const MOVED_WITHOUT_FRAME = MOVED.replace(FRAME, "");
const TITLE = "Umbrafinch review";
/** Words of the board a person without access must never meet. */
const SECRETS = [TITLE, "Ingest path", "Who owns retries?", "Hot path"];

const onObject = (object, box) => ({
  kind: "whiteboard",
  object,
  ...(box && { box }),
});
const onFrame = (frame, box) => ({
  kind: "whiteboard",
  frame,
  ...(box && { box }),
});
const AREA = { kind: "whiteboard", rect: { x: 10, y: 20, w: 300, h: 120 } };
const API_AT = { x: 80, y: 40, w: 200, h: 120 };
const API_AFTER = { x: 180, y: 90, w: 200, h: 120 };
const STORE_AT = { x: 640, y: -100, w: 520, h: 520 };
const N1_AT = { x: -160, y: -40, w: 160, h: 160 };
const N3_AT = { x: 920, y: 20, w: 160, h: 160 };

test("DG-541: comments on a whiteboard follow their objects, and say nothing to who may not read the board", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");
  const boards = await w.restricted("Boards", owner, [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const logged = [];
  const tool = await serveMcp(t, w, logged, "whiteboards,comments");

  const created = await w.post(author, "/api/v1/documents", {
    folderId: boards.id,
    title: TITLE,
    kind: "whiteboard",
    yaml: WB_SMALL,
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(created.status, 201, created.body);
  const board = created.json.id;
  const published = await w.publish(board);
  assert.equal(published.status, 201, published.body);

  const list = `/api/v1/documents/${board}/comments`;
  const post = (who, anchor, body) => w.post(who, list, { anchor, body });
  const start = async (who, anchor, body) => {
    const response = await post(who, anchor, body);
    assert.equal(response.status, 201, response.body);
    return response.json.thread;
  };
  const change = (who, threadId, json) =>
    call(w.port, `/api/v1/comments/${threadId}`, {
      method: "PATCH",
      headers: w.headers(who, { "Content-Type": "application/json" }),
      body: JSON.stringify(json),
    });
  const threads = async (who, status = "all") => {
    const response = await w.get(who, `${list}?status=${status}`);
    assert.equal(response.status, 200, response.body);
    return response.json.threads;
  };
  const threadOf = async (who, id) =>
    (await threads(who)).find((thread) => thread.id === id);
  const stored = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM comment_threads WHERE document_id=$1",
        [board],
      )
    ).rows[0].n;

  // A comment says where it is; the server measures the place itself.
  const api = await start(
    author,
    onObject("s-api", { x: 1, y: 2, w: 3, h: 4 }),
    "Is this the only way in?",
  );
  const store = await start(author, onFrame("f-store"), "Who owns this?");
  const area = await start(author, AREA, "Crowded here.");
  const own = await start(reader, onObject("n1"), "200 ms end to end?");
  assert.deepEqual(api.anchor, onObject("s-api", API_AT));
  assert.deepEqual(store.anchor, onFrame("f-store", STORE_AT));
  assert.deepEqual(area.anchor, AREA);
  assert.deepEqual(own.anchor, onObject("n1", N1_AT));
  // The author comments on the draft; a thread a reader sees is on the publication.
  const shared = own.id;

  await t.test(
    "a comment on something the board does not have is refused and stores nothing",
    async () => {
      const count = await stored();
      for (const anchor of [
        onObject("gone"),
        onFrame("s-api"),
        { kind: "whiteboard" },
        { kind: "whiteboard", object: "n1", frame: "f-store" },
        { kind: "whiteboard", rect: { x: 0, y: 0, w: 0, h: 10 } },
        { kind: "element", elementId: "n1" },
      ])
        assertError(
          await post(author, anchor, "Here."),
          400,
          "invalid-request",
        );
      assert.equal(await stored(), count);
    },
  );

  await t.test(
    "R6: a Reader reads the publication's threads and answers, resolves their own and not another's",
    async () => {
      const forReader = await threads(reader);
      assert.deepEqual(
        forReader.map((thread) => thread.id),
        [shared],
        "a draft's threads are not a reader's",
      );
      const second = await w.employee("Second reader");
      await w.grant(boards, second, "reader");
      const answer = await w.post(
        second,
        `/api/v1/comments/${shared}/entries`,
        { body: "I think so." },
      );
      assert.equal(answer.status, 201, answer.body);
      // Another reader's thread.
      const theirs = await start(second, AREA, "Mine.");
      assertError(
        await change(reader, theirs.id, { status: "resolved" }),
        403,
        "forbidden",
      );
      assert.equal((await threadOf(reader, theirs.id)).status, "open");
      const resolved = await change(second, theirs.id, { status: "resolved" });
      assert.equal(resolved.status, 200, resolved.body);
      // A draft thread is not there for a reader at all.
      assertError(
        await change(reader, api.id, { status: "resolved" }),
        404,
        "not-found",
      );

      // With the Reader's key: the same threads, and the same refusals.
      const open = await threads(reader, "open");
      const withKey = await tool(reader, "comment_list", { assetId: board });
      assert.equal(withKey.ok, true, withKey.body);
      assert.deepEqual(withKey.value.threads, open);
      const made = await tool(second, "comment_create", {
        assetId: board,
        anchor: onObject("n3"),
        body: "From a key.",
      });
      assert.equal(made.ok, true, made.body);
      assert.deepEqual(made.value.thread.anchor, onObject("n3", N3_AT));
      const refused = await tool(reader, "comment_resolve", {
        threadId: made.value.thread.id,
      });
      assert.equal(refused.ok, false, refused.body);
      assert.equal(refused.value.code, "forbidden", refused.body);
    },
  );

  await t.test(
    "R3 and R6: a person without access gets the answer of an unknown ID everywhere; signed out, the sign-in refusal",
    async () => {
      const { headRevisionId } = await w.record(board);
      const same = ({ status, json }) => ({ status, ...json, requestId: null });
      const unknown = randomUUID();
      const paths = (id, revisionId) => [
        `/api/v1/documents/${id}`,
        `/api/v1/documents/${id}/published`,
        `/api/v1/documents/${id}/revisions`,
        `/api/v1/documents/${id}/revisions/${revisionId}`,
        `/api/v1/documents/${id}/placements`,
        `/api/v1/documents/${id}/comments`,
        `/api/v1/documents/${id}/used-in?part=frame:f-ingest`,
      ];
      const real = paths(board, headRevisionId);
      const invented = paths(unknown, unknown);
      const bodies = [];
      for (const [index, path] of real.entries()) {
        const refused = await w.get(stranger, path);
        assertError(refused, 404, "not-found");
        assert.deepEqual(
          same(refused),
          same(await w.get(stranger, invented[index])),
          path,
        );
        const signedOut = await call(w.port, path);
        assertError(signedOut, 401, "authentication-required");
        bodies.push(refused.body, signedOut.body);
        // The control: the path is a real one, which the author reads.
        const forAuthor = await w.get(author, path);
        assert.equal(forAuthor.status, 200, `${path}: ${forAuthor.body}`);
      }
      const count = await stored();
      for (const refused of [
        await post(stranger, onObject("n1"), "Let me in."),
        await change(stranger, shared, { status: "resolved" }),
        await w.get(stranger, `/api/v1/comments/${shared}`),
        await w.post(stranger, `/api/v1/comments/${shared}/entries`, {
          body: "Let me in.",
        }),
      ]) {
        assertError(refused, 404, "not-found");
        bodies.push(refused.body);
      }
      for (const [name, args] of [
        ["comment_list", { assetId: board }],
        ["comment_read", { threadId: shared }],
        [
          "comment_create",
          { assetId: board, anchor: onObject("n1"), body: "Let me in." },
        ],
        ["comment_resolve", { threadId: shared }],
        [
          "whiteboard",
          {
            verb: "link",
            documentId: board,
            scope: { type: "frame", id: "f-ingest" },
          },
        ],
      ]) {
        const refused = await tool(stranger, name, args);
        assert.equal(refused.ok, false, `${name}: ${refused.body}`);
        assert.equal(refused.value.code, "not-found", refused.body);
        bodies.push(refused.body);
      }
      assert.equal(await stored(), count);
      for (const body of bodies)
        for (const hidden of SECRETS) assert.ok(!body.includes(hidden), hidden);
    },
  );

  await t.test(
    "R5: a save that moves the object and deletes the frame moves one thread and orphans the other; a reader still sees the publication's places",
    async () => {
      const onStore = await start(reader, onFrame("f-store"), "Which store?");
      const onApi = await start(reader, onObject("s-api"), "Which API?");
      const { headRevisionId: withFrame } = await w.record(board);
      await w.save(author, board, MOVED_WITHOUT_FRAME);
      const { headRevisionId: without } = await w.record(board);
      // Asked again, as after a reload.
      for (let round = 0; round < 2; round++) {
        const places = async (who, id) => {
          const { anchor, status, orphaned } = await threadOf(who, id);
          return { anchor, status, orphaned };
        };
        const at = (anchor, orphaned = false) => ({
          anchor,
          status: "open",
          orphaned,
        });
        const gone = at(onFrame("f-store", STORE_AT), true);
        const moved = at(onObject("s-api", API_AFTER));
        assert.deepEqual(await places(author, api.id), moved);
        assert.deepEqual(await places(author, store.id), gone);
        assert.deepEqual(await places(author, area.id), at(AREA));
        // The reader's own threads: the author sees them on the draft, the reader where they were.
        assert.deepEqual(await places(author, onApi.id), moved);
        assert.deepEqual(await places(author, onStore.id), gone);
        assert.deepEqual(
          await places(reader, onApi.id),
          at(onObject("s-api", API_AT)),
        );
        assert.deepEqual(
          await places(reader, onStore.id),
          at(onFrame("f-store", STORE_AT)),
        );
      }
      assert.equal(
        (await threadOf(author, store.id)).orphanedRevisionId,
        without,
      );
      assert.equal(
        (await threadOf(reader, onStore.id)).orphanedRevisionId,
        null,
      );
      // The frame comes back, as an undo or a restore brings it: under its old ID, which a save
      // takes only from a revision that declared it (DG-533 reused-id).
      await w.save(author, board, MOVED, {
        returnedFromRevisionIds: [withFrame],
      });
      const back = await threadOf(author, store.id);
      assert.deepEqual(
        [back.anchor, back.orphaned, back.orphanedRevisionId],
        [onFrame("f-store", STORE_AT), false, null],
      );
    },
  );

  await t.test(
    "R14: an author's key creates, answers, moves and resolves a thread on a board",
    async () => {
      const idempotencyKey = randomUUID();
      const request = {
        assetId: board,
        anchor: onFrame("f-store"),
        body: "Rename this frame?",
        idempotencyKey,
      };
      const count = await stored();
      const made = await tool(author, "comment_create", request);
      assert.equal(made.ok, true, made.body);
      const threadId = made.value.thread.id;
      const again = await tool(author, "comment_create", request);
      assert.equal(again.value.thread.id, threadId, again.body);
      assert.equal(await stored(), count + 1);
      const reply = await tool(author, "comment_reply", {
        threadId,
        body: "Or drop it.",
      });
      assert.equal(reply.ok, true, reply.body);
      await w.save(author, board, MOVED_WITHOUT_FRAME);
      const lost = await tool(author, "comment_read", { threadId });
      assert.equal(lost.value.thread.orphaned, true, lost.body);
      // A place the board does not have is refused; the thread stays as it is.
      const nowhere = await tool(author, "comment_reattach", {
        threadId,
        anchor: onObject("gone"),
      });
      assert.equal(nowhere.ok, false, nowhere.body);
      const moved = await tool(author, "comment_reattach", {
        threadId,
        anchor: onObject("n3"),
      });
      assert.equal(moved.ok, true, moved.body);
      const now = await threadOf(author, threadId);
      assert.deepEqual(
        [now.anchor, now.orphaned],
        [onObject("n3", N3_AT), false],
      );
      const done = await tool(author, "comment_resolve", { threadId });
      assert.equal(done.ok, true, done.body);
      assert.equal((await threadOf(author, threadId)).status, "resolved");
    },
  );

  await t.test(
    "R16: once access is withdrawn the comment is refused and no thread is stored",
    async () => {
      // The control: the same person, the same comment, while they may still read the board.
      await start(reader, onObject("n1"), "Before.");
      const count = await stored();
      await w.db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [boards.id, reader.actor.objectId],
      );
      const refused = await post(reader, onObject("n1"), "After.");
      assertError(refused, 404, "not-found");
      assertError(await w.get(reader, list), 404, "not-found");
      const withKey = await tool(reader, "comment_create", {
        assetId: board,
        anchor: onObject("n1"),
        body: "After.",
      });
      assert.equal(withKey.ok, false, withKey.body);
      assert.equal(withKey.value.code, "not-found", withKey.body);
      assert.equal(await stored(), count);
      assert.equal(
        (
          await w.db.query(
            "SELECT count(*)::int AS n FROM comment_entries WHERE body='After.'",
          )
        ).rows[0].n,
        0,
      );
    },
  );

  await t.test("no log line holds a word of the board or a comment", () => {
    for (const line of logged)
      for (const hidden of [...SECRETS, "Let me in.", "From a key."])
        assert.ok(!line.includes(hidden), hidden);
  });
});
