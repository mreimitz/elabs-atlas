import test from "node:test";
import assert from "node:assert/strict";
import YAML from "yaml";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { serveMcp } from "./mcp-keys-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-543: merging one whiteboard into another, on PostgreSQL through the real managed server
 * and `/mcp` with a real personal API key.
 *
 * - J12: who may not edit both boards (or delete the source) cannot preview or start a merge.
 * - J2, J3: the preview names the readable consumers, counts the one the author cannot open, and
 *   writes nothing; nothing of the hidden consumer is in it.
 * - J8, J11: a consumer with an approval request waiting holds the merge after the transfer and
 *   the other rewrites; two starts at once are one merge; after the decision, resume retires the
 *   source. Every stage ran once.
 * - J4, J5: the target keeps every own ID and position, the source stands in one new frame with
 *   new IDs; the consumers name the target (the whole board and the frame they named); the
 *   pinned consumer keeps its publication and its readers still read the source's publication.
 *   The comment moved to the target, on the object it was on.
 * - J7, J15: a read of the retired board answers the target to a reader of the target and
 *   not-found to anyone else (the owner of the source's folder among them); so does the MCP
 *   `read`, with `mergedFrom`.
 * - J9: the author loses the right to delete the source while the merge waits: resume leaves it
 *   waiting with `permission-changed`, nothing undone.
 * - J10: a document that starts naming the source after the references stage holds the
 *   retirement as `late-reference`.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-merge
 */
const SOURCE = `title: Source board
whiteboard: 1
objects:
  - { id: f-a, type: frame, title: Alpha, box: { x: 0, y: 0, w: 400, h: 300 }, members: [n1, s1] }
  - { id: n1, type: sticky, box: { x: 20, y: 20, w: 160, h: 160 }, text: Source note }
  - { id: s1, type: shape, shape: rect, box: { x: 200, y: 40, w: 160, h: 100 }, label: Source API }
  - { id: c1, type: connector, from: { object: n1, anchor: right }, to: { object: s1, anchor: left } }
`;
const TARGET = `title: Target board
whiteboard: 1
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: Target note }
  - { id: s1, type: shape, shape: rect, box: { x: 200, y: 0, w: 160, h: 100 }, label: Target API }
`;
const HIDDEN_TITLE = "Umbrafinch ledger";
const TARGET_TITLE = "Quillmere target";

async function world(t) {
  const w = await templateWorld(t);
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");
  const boards = await w.restricted("Boards", owner, [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  // The target's folder is the author's own: neither the reader of the source nor the owner of
  // Boards has access there.
  const targets = await w.restricted("Targets", author, []);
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
  const publish = async (id, yaml) => {
    const response = await w.publish(id, yaml);
    assert.equal(response.status, 201, response.body);
  };
  const headText = async (id) =>
    (
      await w.db.query(
        `SELECT convert_from(r.source_bytes,'UTF8') AS text
           FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1`,
        [id],
      )
    ).rows[0].text;
  const deletedAt = async (id) =>
    (await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [id]))
      .rows[0].deleted_at;
  const embed = (board, scope) =>
    `::whiteboard{ref="ws/${board}"${scope ? ` scope="${scope}"` : ""}}`;
  const preview = (who, source, target) =>
    w.get(
      who,
      `/api/v1/documents/${source}/whiteboard-merge-preview?targetDocumentId=${target}`,
    );
  const start = (who, sourceDocumentId, targetDocumentId) =>
    w.post(who, "/api/v1/whiteboard-merges", {
      sourceDocumentId,
      targetDocumentId,
    });
  const audits = async (mergeId) =>
    (
      await w.db.query(
        "SELECT action FROM audit WHERE resource_id=$1 ORDER BY action",
        [mergeId],
      )
    ).rows.map((r) => r.action);
  return {
    w,
    owner,
    author,
    stranger,
    reader,
    boards,
    targets,
    create,
    publish,
    headText,
    deletedAt,
    embed,
    preview,
    start,
    audits,
  };
}

test("DG-543: a whiteboard merges into another, its consumers follow, and it retires", async (t) => {
  const x = await world(t);
  const { w, owner, author, stranger, reader, boards, targets } = x;
  const tool = await serveMcp(t, w, [], "whiteboards");

  const source = await x.create(
    author,
    boards,
    "whiteboard",
    "Source board",
    SOURCE,
  );
  const target = await x.create(
    author,
    targets,
    "whiteboard",
    TARGET_TITLE,
    TARGET,
  );
  await x.publish(source);
  const sourcePublication = (await w.record(source)).publicationId;
  assert.ok(sourcePublication);

  const whole = await x.create(
    author,
    boards,
    "doc",
    "Whole notes",
    `# Whole\n\n${x.embed(source)}\n`,
  );
  const framed = await x.create(
    author,
    boards,
    "doc",
    "Frame notes",
    `# Frame\n\n${x.embed(source, "frame:f-a")}\n`,
  );
  // Pinned: its publication shows the source, its head no longer does.
  const pinned = await x.create(
    author,
    boards,
    "doc",
    "Pinned notes",
    `# Pinned\n\n${x.embed(source)}\n`,
  );
  await x.publish(pinned);
  const pinnedPublication = (await w.record(pinned)).publicationId;
  await w.save(author, pinned, "# Pinned\n\nNo board here now.\n");
  // Held: an approval request is waiting on it.
  const held = await x.create(
    author,
    boards,
    "doc",
    "Held notes",
    `# Held\n\n${x.embed(source)}\n`,
  );
  const proposal = await w.propose(author, held);
  // Hidden: names the source, in a folder the author cannot open.
  const hidden = await x.create(
    stranger,
    w.hidden,
    "doc",
    HIDDEN_TITLE,
    "# Hidden\n",
  );
  const hiddenHead = (await w.record(hidden)).headRevisionId;
  await w.db.query(
    `INSERT INTO reference_edges(source_document_id, role, target_document_id, kind, revision_id, publication_id, source_object_id, target_scope, target_scope_ref)
     VALUES($1,'head',$2,'whiteboard',$3,NULL,'embed-1',NULL,NULL)`,
    [hidden, source, hiddenHead],
  );

  const comment = await w.post(author, `/api/v1/documents/${source}/comments`, {
    anchor: { kind: "whiteboard", object: "s1" },
    body: "Is this the only way in?",
  });
  assert.equal(comment.status, 201, comment.body);
  const threadId = comment.json.thread.id;
  const targetBefore = await x.headText(target);
  const merges = async () =>
    (await w.db.query("SELECT count(*)::int AS n FROM whiteboard_merges"))
      .rows[0].n;

  await t.test(
    "J12: who may not edit both boards cannot preview or start a merge",
    async () => {
      // The reader reads the source only; the owner of Boards has no access to Targets.
      for (const who of [reader, owner, stranger]) {
        assertError(await x.preview(who, source, target), 404, "not-found");
        assertError(await x.start(who, source, target), 404, "not-found");
      }
      // A target the author may only read.
      const readOnly = await w.restricted("Read only", owner, [
        [author, "reader"],
      ]);
      const closed = await x.create(
        owner,
        readOnly,
        "whiteboard",
        "Closed board",
        TARGET,
      );
      assertError(await x.preview(author, source, closed), 404, "not-found");
      assertError(await x.start(author, source, closed), 404, "not-found");
      assertError(await x.start(author, source, source), 409, "conflict");
      const signedOut = await call(
        w.port,
        `/api/v1/documents/${source}/whiteboard-merge-preview?targetDocumentId=${target}`,
      );
      assertError(signedOut, 401, "authentication-required");
      assert.equal(await merges(), 0);
    },
  );

  await t.test(
    "J2, J3: the preview names what it can, counts the rest, writes nothing",
    async () => {
      const response = await x.preview(author, source, target);
      assert.equal(response.status, 200, response.body);
      const p = response.json;
      assert.equal(p.placeable, true);
      assert.equal(p.comments, 1);
      // The held consumer is a blocker, not an update, while its approval request waits.
      assert.deepEqual(p.updates.map((u) => u.title).sort(), [
        "Frame notes",
        "Whole notes",
      ]);
      assert.deepEqual(
        p.stays.map((s) => s.documentId),
        [pinned],
      );
      const types = p.blockers.map((b) => b.type).sort();
      assert.deepEqual(types, ["approval-pending", "unreadable"]);
      assert.equal(
        p.blockers.find((b) => b.type === "approval-pending").documentId,
        held,
      );
      assert.equal(p.blockers.find((b) => b.type === "unreadable").count, 1);
      assert.equal(p.retireable, false);
      for (const secret of [hidden, HIDDEN_TITLE, "Umbrafinch", w.hidden.id])
        assert.ok(!response.body.includes(secret), secret);
      assert.equal(await x.headText(target), targetBefore);
      assert.equal(await merges(), 0);
    },
  );

  // J4 onwards run without the hidden consumer.
  await w.db.query("DELETE FROM reference_edges WHERE source_document_id=$1", [
    hidden,
  ]);

  let mergeId, frameId;
  await t.test(
    "J8, J11: a held consumer holds the merge; two starts are one merge",
    async () => {
      const [a, b] = await Promise.all([
        x.start(author, source, target),
        x.start(author, source, target),
      ]);
      for (const r of [a, b]) assert.equal(r.status, 200, r.body);
      assert.equal(a.json.id, b.json.id);
      mergeId = a.json.id;
      const m = (await w.get(author, `/api/v1/whiteboard-merges/${mergeId}`))
        .json;
      frameId = m.frameId;
      assert.ok(frameId);
      assert.equal(m.status, "waiting");
      assert.deepEqual(
        m.stages.map((s) => [s.stage, s.state]),
        [
          ["transfer", "done"],
          ["references", "done"],
          ["check", "waiting"],
          ["retire", "waiting"],
        ],
      );
      assert.deepEqual(
        m.blockers.map((b) => [b.type, b.documentId]),
        [["approval-pending", held]],
      );
      assert.deepEqual(
        m.updated.map((u) => u.documentId).sort(),
        [framed, whole].sort(),
      );
      // The source is alive and still opens for whoever authors it, and is listed as merging.
      assert.equal(await x.deletedAt(source), null);
      const open = await w.get(owner, `/api/v1/documents/${source}`);
      assert.equal(open.status, 200, open.body);
      assert.equal(open.json.id, source);
      const unfinished = await w.get(
        author,
        `/api/v1/documents/${source}/whiteboard-merges`,
      );
      assert.deepEqual(
        unfinished.json.items.map((i) => i.id),
        [mergeId],
      );
      // Another target is refused while this one runs.
      const other = await x.create(
        author,
        targets,
        "whiteboard",
        "Other board",
        TARGET,
      );
      assertError(await x.start(author, source, other), 409, "conflict");
      assertError(await x.start(author, target, other), 409, "conflict");
    },
  );

  await t.test(
    "J10: a document that names the source late holds the retirement",
    async () => {
      const late = await x.create(
        author,
        boards,
        "doc",
        "Late notes",
        `# Late\n\n${x.embed(source)}\n`,
      );
      // The approval is decided; resume rewrites both and retires the source.
      const approved = await w.approve(owner, proposal);
      assert.equal(approved.status, 201, approved.body);
      const resumed = await w.post(
        author,
        `/api/v1/whiteboard-merges/${mergeId}/resume`,
        {},
      );
      assert.equal(resumed.status, 200, resumed.body);
      assert.equal(resumed.json.status, "done", resumed.body);
      for (const id of [held, late]) {
        const text = await x.headText(id);
        assert.ok(text.includes(`ws/${target}`), text);
        assert.ok(!text.includes(source), text);
      }
    },
  );

  await t.test(
    "J4: the target keeps its own; the source stands in one new frame",
    async () => {
      const board = YAML.parse(await x.headText(target));
      const byId = new Map(board.objects.map((o) => [o.id, o]));
      assert.equal(byId.get("n1").text, "Target note");
      assert.deepEqual(byId.get("n1").box, { x: 0, y: 0, w: 160, h: 160 });
      assert.equal(byId.get("s1").label, "Target API");
      assert.deepEqual(byId.get("s1").box, { x: 200, y: 0, w: 160, h: 100 });
      const frame = byId.get(frameId);
      assert.equal(frame.type, "frame");
      assert.equal(frame.title, "Source board");
      const note = board.objects.find((o) => o.text === "Source note");
      const api = board.objects.find((o) => o.label === "Source API");
      const link = board.objects.find((o) => o.type === "connector");
      assert.ok(note && api && link);
      assert.ok(
        !["n1", "s1"].includes(note.id) && !["n1", "s1"].includes(api.id),
      );
      assert.deepEqual([link.from.object, link.to.object], [note.id, api.id]);
      // One import only, whatever was started twice.
      assert.equal(
        board.objects.filter((o) => o.text === "Source note").length,
        1,
      );
      assert.deepEqual(await x.audits(mergeId), [
        // Every stage once: the second start and the resume added no transfer.
        ...Array(4).fill("whiteboard.merge.reference"),
        "whiteboard.merge.references",
        "whiteboard.merge.references",
        "whiteboard.merge.resume",
        "whiteboard.merge.retire",
        "whiteboard.merge.start",
        "whiteboard.merge.transfer",
        "whiteboard.merge.waiting",
      ]);
    },
  );

  await t.test(
    "J5: consumers name the target; the pinned one keeps its version; the comment moved",
    async () => {
      assert.ok((await x.headText(whole)).includes(`ws/${target}`));
      // The frame the consumer named went with the source: its new ID on the target.
      const frameText = await x.headText(framed);
      assert.ok(frameText.includes(`ws/${target}`), frameText);
      const named = /scope="frame:([^"]+)"/.exec(frameText)?.[1];
      const targetBoard = YAML.parse(await x.headText(target));
      const namedFrame = targetBoard.objects.find((o) => o.id === named);
      assert.equal(namedFrame?.type, "frame", frameText);
      assert.equal(namedFrame.title, "Alpha");
      assert.notEqual(named, frameId);
      assert.ok((await x.headText(pinned)).includes("No board here now."));
      assert.equal((await w.record(pinned)).publicationId, pinnedPublication);
      // The source retired, yet its publication stays readable for the pinned readers.
      assert.notEqual(await x.deletedAt(source), null);
      const pub = await w.get(
        reader,
        `/api/v1/publications/${sourcePublication}`,
      );
      assert.equal(pub.status, 200, pub.body);
      const threads = await w.get(
        author,
        `/api/v1/documents/${target}/comments?status=all`,
      );
      assert.equal(threads.status, 200, threads.body);
      const moved = threads.json.threads.find((th) => th.id === threadId);
      assert.ok(moved, threads.body);
      const board = YAML.parse(await x.headText(target));
      assert.equal(
        board.objects.find((o) => o.id === moved.anchor.object)?.label,
        "Source API",
      );
    },
  );

  await t.test(
    "J7, J15: the retired board answers the target to its readers only",
    async () => {
      const read = await w.get(author, `/api/v1/documents/${source}`);
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.id, target);
      const into = await w.get(
        author,
        `/api/v1/documents/${source}/whiteboard-merged-into`,
      );
      assert.equal(into.status, 200, into.body);
      assert.equal(into.json.documentId, target, into.body);
      // The owner of Boards opened the source but may not read the target.
      for (const path of [
        `/api/v1/documents/${source}`,
        `/api/v1/documents/${source}/whiteboard-merged-into`,
      ]) {
        const refused = await w.get(owner, path);
        assertError(refused, 404, "not-found");
        assert.ok(
          !refused.body.includes(TARGET_TITLE) &&
            !refused.body.includes(target),
        );
      }
      const viaKey = await tool(author, "whiteboard", {
        verb: "read",
        documentId: source,
      });
      assert.equal(viaKey.ok, true, viaKey.body);
      assert.equal(viaKey.value.mergedFrom, source);
      const outsiderKey = await tool(owner, "whiteboard", {
        verb: "read",
        documentId: source,
      });
      assert.equal(outsiderKey.ok, false, outsiderKey.body);
      assert.ok(
        !outsiderKey.body.includes(TARGET_TITLE) &&
          !outsiderKey.body.includes(target),
      );
      // A write to the retired board stays refused, and a second start finds nothing to merge.
      assertError(await x.start(author, source, target), 404, "not-found");
    },
  );
});

test("DG-543 J9: losing the right to delete the source leaves the merge waiting, nothing undone", async (t) => {
  const x = await world(t);
  const { w, owner, author, boards, targets } = x;
  const source = await x.create(
    author,
    boards,
    "whiteboard",
    "Source board",
    SOURCE,
  );
  const target = await x.create(
    author,
    targets,
    "whiteboard",
    "Target board",
    TARGET,
  );
  const held = await x.create(
    author,
    boards,
    "doc",
    "Held notes",
    `# Held\n\n${x.embed(source)}\n`,
  );
  await w.propose(author, held);
  const started = await x.start(author, source, target);
  assert.equal(started.status, 200, started.body);
  assert.equal(started.json.status, "waiting");
  const afterTransfer = await x.headText(target);

  // The folder owner makes themselves the source's owner: the author still edits it, but may no
  // longer delete it.
  const current = await w.get(owner, `/api/v1/documents/${source}/owner`);
  assert.equal(current.status, 200, current.body);
  const changed = await call(w.port, `/api/v1/documents/${source}/owner`, {
    method: "PUT",
    headers: w.headers(owner, {
      "Content-Type": "application/json",
      "If-Match": current.headers.etag,
    }),
    body: JSON.stringify({
      owner: {
        type: "user",
        tenantId,
        objectId: owner.actor.objectId,
      },
    }),
  });
  assert.equal(changed.status, 200, changed.body);

  const resumed = await w.post(
    author,
    `/api/v1/whiteboard-merges/${started.json.id}/resume`,
    {},
  );
  assert.equal(resumed.status, 200, resumed.body);
  assert.equal(resumed.json.status, "waiting");
  assert.deepEqual(resumed.json.blockers, [{ type: "permission-changed" }]);
  assert.equal((await w.record(source)).deletedAt ?? null, null);
  assert.equal(
    await x.headText(target),
    afterTransfer,
    "nothing is undone or redone",
  );
  // Someone who did not start it learns nothing.
  assertError(
    await w.post(
      owner,
      `/api/v1/whiteboard-merges/${started.json.id}/resume`,
      {},
    ),
    404,
    "not-found",
  );
  // Abandon stops it; the source stays live.
  const abandoned = await w.post(
    author,
    `/api/v1/whiteboard-merges/${started.json.id}/abandon`,
    {},
  );
  assert.equal(abandoned.status, 200, abandoned.body);
  assert.equal(abandoned.json.status, "abandoned");
  assert.equal((await w.record(source)).deletedAt ?? null, null);
});
