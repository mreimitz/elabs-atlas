import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-539: a story scene that plays a whiteboard's walkthrough, on PostgreSQL through the real
 * managed server.
 *
 * - The story's save pins the board's head as a `whiteboard` dependency (migration 141 admits it).
 * - The story's manifest shows the scene as a whiteboard whose beats are the board's own steps,
 *   beat n the step n; the story holds no second list.
 * - A person who may read the story but not the board gets the restricted placeholder, with the
 *   scene's fallback and nothing of the board.
 * - A wrong kind and a board the saver cannot read are refused with the fixed messages, and
 *   nothing is stored.
 * - Used in of the board lists the story.
 * - W7: once board and story are approved and the board has a new unapproved revision, the
 *   author's live view plays the new revision and the approved view the approved one; the peer
 *   gets the placeholder on both publication views.
 *
 * The board is wb-small: three walkthrough steps, st-1 to st-3.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-story
 */
const WB_SMALL = await readFile(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const SECRET_TITLE = "Umbrafinch board";

test("DG-539: a story scene plays a whiteboard's walkthrough steps, pins the board, and hides it from a non-reader", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger } = w;
  const peer = await w.employee("Story peer");
  const boards = await w.restricted("Boards", owner, [[author, "contributor"]]);
  const stories = await w.restricted("Shared stories", owner, [
    [author, "contributor"],
    [peer, "contributor"],
  ]);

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

  // The story's design (`w.deck` names it): published, so the story saves.
  const template = await w.createTemplate(
    author,
    "Board story design",
    w.manifest("1.0.0"),
  );
  const designPublished = await w.publish(template.id);
  assert.equal(designPublished.status, 201, designPublished.body);

  const board = await create(
    author,
    boards,
    "whiteboard",
    "Ingest review",
    WB_SMALL,
  );
  const boardHead = (await w.record(board)).headRevisionId;

  /** The fixture deck with one whiteboard scene after its slide, both on the main route. */
  const storyText = (id) => {
    const block = [
      "story:",
      "  scenes:",
      "    - type: whiteboard",
      "      id: sc-board",
      "      title: Ingest tour",
      `      ref: ws/${id}`,
      "      fallback: The ingest board",
      "  routes:",
      "    - title: Main",
      "      id: rt-main",
      "      default: true",
      "      stops: [s-a, sc-board]",
      "",
    ].join("\n");
    const deck = w.deck("Board story");
    assert.ok(deck.includes("customer: Example\n---\n"));
    return deck.replace(
      "customer: Example\n---\n",
      `customer: Example\n${block}---\n`,
    );
  };
  const boardPins = async (revisionId) =>
    (
      await w.db.query(
        "SELECT reference, kind, document_id, dependency_revision_id FROM revision_dependencies WHERE revision_id=$1 AND kind='whiteboard' ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const manifest = async (who, id, view = "revision-live") => {
    const response = await w.get(
      who,
      `/api/v1/stories/${id}/manifest?view=${view}`,
    );
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  const sceneOf = (m) => m.scenes.find((s) => s.id === "sc-board");

  // The save pins the board's head (it has no publication) as a whiteboard pin.
  const story = await w.presentation(
    author,
    stories.id,
    "Board story",
    storyText(board),
  );
  assert.equal(story.kind, "story");
  const pinnedAt = (await w.record(story.id)).headRevisionId;
  assert.deepEqual(await boardPins(pinnedAt), [
    {
      reference: `ws/${board}`,
      kind: "whiteboard",
      document_id: board,
      dependency_revision_id: boardHead,
    },
  ]);

  // The author's manifest: a whiteboard scene whose beats are the board's three steps.
  const forAuthor = sceneOf(await manifest(author, story.id));
  assert.equal(forAuthor.status, "ok", JSON.stringify(forAuthor));
  assert.equal(forAuthor.type, "whiteboard");
  assert.equal(forAuthor.title, "Ingest tour");
  assert.equal(forAuthor.beats, 3);
  assert.deepEqual(forAuthor.beatIds, ["st-1", "st-2", "st-3"]);
  assert.equal(forAuthor.documentId, board);
  assert.equal(forAuthor.revisionId, boardHead);

  // The peer may read the story but not the board: the placeholder, and nothing of the board.
  const peerManifest = await manifest(peer, story.id);
  assert.deepEqual(sceneOf(peerManifest), {
    id: "sc-board",
    status: "restricted",
    fallback: "The ingest board",
  });
  const peerText = JSON.stringify(peerManifest);
  assert.ok(!peerText.includes(board));
  assert.ok(!peerText.includes(boardHead));
  assert.ok(!peerText.includes("Ingest review"));
  assert.ok(!peerText.includes("Where requests enter"));

  // A wrong kind and a board the saver cannot read are refused with the fixed messages, and
  // nothing is stored.
  const refusal = async (text) => {
    let caught;
    await assert.rejects(w.save(author, story.id, text), (error) => {
      caught = error;
      return true;
    });
    assert.equal(caught.code, "invalid-content", String(caught));
    return (caught.diagnostics ?? []).map((d) => d.message).join("\n");
  };
  const notBoard = await create(
    author,
    stories,
    "doc",
    "Not a board",
    "# Not a board\n",
  );
  assert.match(
    await refusal(storyText(notBoard)),
    /A whiteboard scene takes a whiteboard, not this kind of item\./,
  );
  const secret = await create(
    stranger,
    w.hidden,
    "whiteboard",
    SECRET_TITLE,
    WB_SMALL.replace("Ingest review", SECRET_TITLE),
  );
  const unreadable = await refusal(storyText(secret));
  assert.match(unreadable, /names nothing you can read/);
  assert.ok(!unreadable.includes(SECRET_TITLE));
  assert.equal((await w.record(story.id)).headRevisionId, pinnedAt);

  // Used in: the board's author sees the story.
  const usedIn = await w.get(author, `/api/v1/documents/${board}/used-in`);
  assert.equal(usedIn.status, 200, usedIn.body);
  assert.ok(
    JSON.stringify(usedIn.json).includes(story.id),
    `used-in lists the story: ${usedIn.body}`,
  );

  // W7: the approved route and the live one. The board is approved and the story, saved again,
  // pins that publication and is approved too. Then the board gets a fourth step nobody approved.
  // A story never shows a part's unapproved draft once the part has a publication (the follow
  // rule of every pinned kind, document-resolution.mjs `revision-live`): the author still sees
  // three steps. When the fourth step is approved, the live route shows it and the approved route
  // keeps the board the story was approved with. The peer gets the placeholder on both routes.
  const boardPublished = await w.publish(board);
  assert.equal(boardPublished.status, 201, boardPublished.body);
  const approvedBoard = (await w.record(board)).headRevisionId;
  const storyPublished = await w.publish(
    story.id,
    storyText(board).replace("The ingest board", "The ingest board, approved"),
  );
  assert.equal(storyPublished.status, 201, storyPublished.body);
  const fourSteps = `${WB_SMALL}  - id: st-4\n    title: Storage\n    view: { frame: f-store }\n`;
  assert.equal(
    loadWhiteboard(fourSteps).board?.steps.length,
    4,
    "the fixture still ends with its steps",
  );
  await w.save(author, board, fourSteps);
  const liveBoard = (await w.record(board)).headRevisionId;
  assert.notEqual(liveBoard, approvedBoard);

  const unapproved = sceneOf(await manifest(author, story.id, "revision-live"));
  assert.equal(unapproved.status, "ok", JSON.stringify(unapproved));
  assert.equal(unapproved.revisionId, approvedBoard);
  assert.deepEqual(unapproved.beatIds, ["st-1", "st-2", "st-3"]);

  const fourthApproved = await w.publish(board);
  assert.equal(fourthApproved.status, 201, fourthApproved.body);
  assert.equal((await w.record(board)).headRevisionId, liveBoard);
  for (const view of ["revision-live", "publication-live"]) {
    const live = sceneOf(await manifest(author, story.id, view));
    assert.equal(live.status, "ok", `${view}: ${JSON.stringify(live)}`);
    assert.equal(live.revisionId, liveBoard, view);
    assert.deepEqual(live.beatIds, ["st-1", "st-2", "st-3", "st-4"], view);
  }
  const approved = sceneOf(
    await manifest(author, story.id, "publication-approved"),
  );
  assert.equal(approved.status, "ok", JSON.stringify(approved));
  assert.equal(approved.revisionId, approvedBoard);
  assert.deepEqual(approved.beatIds, ["st-1", "st-2", "st-3"]);
  for (const view of ["publication-live", "publication-approved"]) {
    const m = await manifest(peer, story.id, view);
    assert.deepEqual(
      sceneOf(m),
      {
        id: "sc-board",
        status: "restricted",
        fallback: "The ingest board, approved",
      },
      view,
    );
    assert.ok(!JSON.stringify(m).includes(board), view);
  }
});
