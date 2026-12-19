import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import YAML from "yaml";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { serveMcp } from "./mcp-keys-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createWhiteboardCombineServices } from "../../server/managed/whiteboard-combine-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";

/**
 * DG-567: combining a stale whiteboard proposal with the board its folder published since, on
 * PostgreSQL through the real managed server and `/mcp` with a real personal API key.
 *
 * The author proposes a private copy of a board; the board is then published again, so the
 * proposal is stale and its approval is refused (DG-533 K10).
 *
 * - Only the proposal's author previews or combines; anyone else gets the not-found of an
 *   unknown ID. MCP keeps refusing the reconcile of a whiteboard, by rule
 *   `whiteboard-combine`, and its hint names the browser combine (owner decision 2026-12-04).
 * - Clean: one "Combine and propose again" withdraws the stale proposal, saves the combination
 *   to the copy (filing the picture the new publication gained) and proposes it on the current
 *   publication; the new proposal names the withdrawn one, and its approval publishes both
 *   sides' changes. A retry with the same key answers the same proposal.
 * - Atomic: when the copy moves while the combine runs, it fails as a conflict and writes
 *   nothing: the stale proposal stays open and the copy keeps the other save.
 * - Conflicts: while one has no choice nothing is written; with every choice the combination is
 *   proposed. An object the copy deleted and the publication changed comes back when the author
 *   keeps the published one (the copy's own chain retired its ID). A proposal with changes
 *   requested stays as it is, and the new proposal names it.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-whiteboard-combine
 */
const COMBINED_COMMENT =
  "Combined with the published board and proposed again.";
const sticky = (id, x, text) =>
  `  - { id: ${id}, type: sticky, box: { x: ${x}, y: 0, w: 160, h: 160 }, text: ${JSON.stringify(text)} }\n`;
const picture = (media) =>
  `  - { id: pic, type: image, media: ${JSON.stringify(media)}, box: { x: 0, y: 400, w: 320, h: 240 }, alt: A picture }\n`;
const board = (...objects) =>
  `title: Plan board\nwhiteboard: 1\nobjects:\n${objects.join("")}`;
/** The objects of a board text, by ID: their text, or their media for a picture. */
const objectsOf = (text) =>
  Object.fromEntries(
    YAML.parse(text).objects.map((o) => [o.id, o.text ?? o.media ?? o.type]),
  );

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A PNG of two by two random pixels. */
function png() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = [0, 1].map(() =>
    Buffer.concat([Buffer.from([0]), randomBytes(8)]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND"),
  ]);
}
function multipart(parts) {
  const boundary = `atlas-${randomUUID()}`;
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename === undefined ? "" : `; filename="${part.filename}"`}`,
      ...(part.type ? [`Content-Type: ${part.type}`] : []),
    ];
    chunks.push(
      Buffer.from(`--${boundary}\r\n${headers.join("\r\n")}\r\n\r\n`),
      Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function world(t) {
  const w = await templateWorld(t);
  const { owner, author } = w;
  const reader = await w.employee("Reader");
  const boards = await w.restricted("Boards", owner, [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const create = async (yaml) => {
    const response = await w.post(author, "/api/v1/documents", {
      folderId: boards.id,
      title: "Plan board",
      kind: "whiteboard",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  /** The board saved by the author and published by the owner: its new publication. */
  const publish = async (id, yaml) => {
    if (yaml) await w.save(author, id, yaml);
    const response = await w.approve(owner, await w.propose(author, id));
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  const copyOf = async (publicationId) => {
    const response = await w.post(author, "/api/v1/copies", {
      sourcePublicationId: publicationId,
      title: "My plan",
    });
    assert.equal(response.status, 201, response.body);
    return response.json.documentId;
  };
  const saveCopy = async (copy, yaml, base) => {
    await w.save(author, copy, yaml, { reviewBasePublicationId: base });
    return (await w.record(copy)).headRevisionId;
  };
  /** A later save in the editor: it names no review base, so the head keeps the copy's. */
  const editCopy = async (copy, yaml) => {
    const d = await w.record(copy);
    await w.content.save({
      actor: author.actor,
      documentId: copy,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Next version",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: copy,
        version: d.version,
      }),
      requestId: randomUUID(),
    });
    return (await w.record(copy)).headRevisionId;
  };
  const suggest = async (target, copy, expectedPublicationId) =>
    w.review.submit({
      actor: author.actor,
      input: {
        targetDocumentId: target,
        submittedDocumentId: copy,
        submittedRevisionId: (await w.record(copy)).headRevisionId,
        expectedPublicationId,
        summary: "Latency plan",
      },
      requestId: randomUUID(),
    });
  const upload = async (documentId) => {
    const form = multipart([
      { name: "contentType", value: "image/png" },
      { name: "name", value: "Picture" },
      {
        name: "file",
        filename: "picture.png",
        type: "application/octet-stream",
        value: png(),
      },
    ]);
    const response = await call(
      w.port,
      `/api/v1/documents/${documentId}/media/items`,
      {
        method: "POST",
        headers: w.headers(author, {
          "Content-Type": form.contentType,
          "Content-Length": String(form.body.length),
        }),
        body: form.body,
      },
    );
    assert.equal(response.status, 201, response.body);
    return response.json.assetId;
  };
  const etagOf = async (who, proposalId) => {
    const response = await w.get(who, `/api/v1/proposals/${proposalId}`);
    assert.equal(response.status, 200, response.body);
    return response.headers.etag;
  };
  const preview = (who, proposalId) =>
    w.get(who, `/api/v1/proposals/${proposalId}/whiteboard-combine`);
  const combine = async (
    who,
    proposalId,
    copy,
    resolutions,
    { key, ifMatch, head } = {},
  ) =>
    call(w.port, `/api/v1/proposals/${proposalId}/whiteboard-combine`, {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "If-Match": ifMatch ?? (await etagOf(author, proposalId)),
        ...(key ? { "Idempotency-Key": key } : {}),
      }),
      body: JSON.stringify({
        expectedRevisionId: head ?? (await w.record(copy)).headRevisionId,
        resolutions,
      }),
    });
  const decide = async (who, proposalId, decision) => {
    const response = await call(
      w.port,
      `/api/v1/proposals/${proposalId}/decision`,
      {
        method: "POST",
        headers: w.headers(who, {
          "Content-Type": "application/json",
          "If-Match": await etagOf(who, proposalId),
        }),
        body: JSON.stringify({ decision, comment: "Please add owners." }),
      },
    );
    assert.equal(response.status, 200, response.body);
  };
  const proposalRow = async (id) =>
    (
      await w.db.query(
        "SELECT status,decision_comment,version FROM proposals WHERE id=$1",
        [id],
      )
    ).rows[0];
  const proposalsOf = async (copy) =>
    (
      await w.db.query(
        "SELECT id,status,expected_publication_id FROM proposals WHERE submitted_document_id=$1 ORDER BY created_at,id",
        [copy],
      )
    ).rows;
  const headText = async (id) =>
    (
      await w.db.query(
        `SELECT convert_from(r.source_bytes,'UTF8') AS text
           FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1`,
        [id],
      )
    ).rows[0].text;
  const publishedText = async (id) =>
    (
      await w.db.query(
        `SELECT convert_from(r.source_bytes,'UTF8') AS text
           FROM documents d JOIN publications p ON p.id=d.publication_id
           JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1`,
        [id],
      )
    ).rows[0].text;
  return {
    w,
    owner,
    author,
    reader,
    boards,
    create,
    publish,
    copyOf,
    saveCopy,
    editCopy,
    suggest,
    upload,
    etagOf,
    preview,
    combine,
    decide,
    proposalRow,
    proposalsOf,
    headText,
    publishedText,
  };
}

test("DG-567: a stale whiteboard proposal is combined with the published board and proposed again", async (t) => {
  const x = await world(t);
  const { w, owner, author, reader } = x;
  const tool = await serveMcp(t, w, [], "documents");

  const START = board(
    sticky("n1", 0, "Latency budget"),
    sticky("n2", 200, "Error budget"),
    sticky("n3", 400, "Owners"),
  );
  const target = await x.create(START);
  const first = await x.publish(target);
  assert.ok(first);

  // The author's copy of the first publication changes n1 and adds n4, and is proposed.
  const copy = await x.copyOf(first);
  await x.saveCopy(
    copy,
    board(
      sticky("n1", 0, "Latency budget 200 ms"),
      sticky("n2", 200, "Error budget"),
      sticky("n3", 400, "Owners"),
      sticky("n4", 600, "Retries"),
    ),
    first,
  );
  const stale = await x.suggest(target, copy, first);
  assert.equal(stale.status, "submitted");

  // The board is published again with a changed n2 and a newly uploaded picture.
  const assetId = await x.upload(target);
  const second = await x.publish(
    target,
    board(
      sticky("n1", 0, "Latency budget"),
      sticky("n2", 200, "Error budget 0.1%"),
      sticky("n3", 400, "Owners"),
      picture(assetId),
    ),
  );
  assert.notEqual(second, first);

  await t.test("the stale proposal's approval stays refused", async () => {
    assertError(await w.approve(owner, stale), 409, "conflict");
  });

  await t.test(
    "MCP refuses the reconcile by rule whiteboard-combine and names the browser combine",
    async () => {
      const answer = await tool(author, "proposal", {
        verb: "reconcile",
        proposalId: stale.id,
        etag: await x.etagOf(author, stale.id),
        expectedRevisionId: (await w.record(copy)).headRevisionId,
      });
      assert.equal(answer.ok, false, answer.body);
      assert.equal(answer.value.code, "invalid-request", answer.body);
      assert.equal(answer.value.rule, "whiteboard-combine");
      assert.match(answer.value.hint, /Combine with the published board/);
      assert.equal((await x.proposalRow(stale.id)).status, "submitted");
    },
  );

  await t.test(
    "only the author previews or combines; the preview combines cleanly and writes nothing",
    async () => {
      for (const who of [owner, reader, w.stranger])
        assertError(await x.preview(who, stale.id), 404, "not-found");
      assertError(
        await x.combine(
          owner,
          stale.id,
          copy,
          {},
          {
            ifMatch: await x.etagOf(owner, stale.id),
          },
        ),
        404,
        "not-found",
      );
      const head = (await w.record(copy)).headRevisionId;
      const response = await x.preview(author, stale.id);
      assert.equal(response.status, 200, response.body);
      const p = response.json;
      assert.equal(p.outcome, "clean");
      assert.deepEqual(p.conflicts, []);
      assert.equal(p.basePublicationId, first);
      assert.equal(p.currentPublicationId, second);
      assert.equal(p.headRevisionId, head);
      assert.equal(objectsOf(p.published).pic, assetId);
      assert.equal((await w.record(copy)).headRevisionId, head);
      assert.equal((await x.proposalRow(stale.id)).status, "submitted");
    },
  );

  await t.test(
    "a copy that moves while the combine runs fails it as a conflict and nothing is written",
    async () => {
      const before = await x.proposalRow(stale.id);
      const moved = board(
        sticky("n1", 0, "Latency budget 200 ms"),
        sticky("n2", 200, "Error budget"),
        sticky("n3", 400, "Owners"),
        sticky("n4", 600, "Retries"),
        sticky("n5", 800, "Timeouts"),
      );
      const contentServices = w.content;
      let interloper;
      const raced = {
        preparedCommands: {
          ...contentServices.preparedCommands,
          // The author's other tab saves the copy after the combine prepared its save.
          async prepareSave(...args) {
            const prepared = await contentServices.preparedCommands.prepareSave(
              ...args,
            );
            interloper = await x.editCopy(copy, moved);
            return prepared;
          },
        },
      };
      const combineServices = createWhiteboardCombineServices({
        reviewServices: createReviewServices({
          store: w.store,
          tenantId,
          clock: Date.now,
          administratorEvidence: w.administratorEvidence,
          contentCompatibility: createContentCompatibility(),
          catalogCompatibility: createCatalogCompatibility(),
          contentServices,
        }),
        contentServices: raced,
        tenantId,
      });
      await assert.rejects(
        combineServices.combine({
          actor: author.actor,
          proposalId: stale.id,
          input: {
            expectedRevisionId: (await w.record(copy)).headRevisionId,
            resolutions: {},
          },
          ifMatch: await x.etagOf(author, stale.id),
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
        (e) => e.code === "conflict",
      );
      assert.ok(interloper);
      // The withdrawal was undone with the rest: the stale proposal is open, as it was.
      assert.deepEqual(await x.proposalRow(stale.id), before);
      assert.deepEqual(
        (await x.proposalsOf(copy)).map((p) => p.id),
        [stale.id],
      );
      assert.equal((await w.record(copy)).headRevisionId, interloper);
      assert.equal(await x.headText(copy), moved);
    },
  );

  let combined;
  await t.test(
    "Combine and propose again withdraws the stale proposal, files the new picture for the copy and proposes the combination; a retry answers the same proposal",
    async () => {
      const key = randomUUID();
      const staleTag = await x.etagOf(author, stale.id);
      const head = (await w.record(copy)).headRevisionId;
      const response = await x.combine(
        author,
        stale.id,
        copy,
        {},
        { key, head },
      );
      assert.equal(response.status, 200, response.body);
      combined = response.json;
      assert.equal(combined.outcome, "combined");
      assert.equal(combined.previousProposalId, stale.id);
      assert.notEqual(combined.proposal.id, stale.id);
      assert.equal(combined.proposal.status, "submitted");
      assert.equal(combined.proposal.expectedPublicationId, second);
      const withdrawn = await x.proposalRow(stale.id);
      assert.equal(withdrawn.status, "withdrawn");
      assert.equal(withdrawn.decision_comment, COMBINED_COMMENT);
      // Both sides' changes, the other tab's save among them, and the new picture.
      const text = await x.headText(copy);
      assert.deepEqual(objectsOf(text), {
        n1: "Latency budget 200 ms",
        n2: "Error budget 0.1%",
        n3: "Owners",
        n4: "Retries",
        n5: "Timeouts",
        pic: assetId,
      });
      assert.equal(
        combined.proposal.submittedRevisionId,
        (await w.record(copy)).headRevisionId,
      );
      // The copy files the picture the current publication gained.
      assert.deepEqual(
        (
          await w.db.query(
            "SELECT asset_id FROM document_media_items WHERE document_id=$1",
            [copy],
          )
        ).rows.map((r) => r.asset_id),
        [assetId],
      );
      // A retry of the same key, under the stale proposal's old tag, answers the same.
      const again = await x.combine(
        author,
        stale.id,
        copy,
        {},
        {
          key,
          ifMatch: staleTag,
          head,
        },
      );
      assert.equal(again.status, 200, again.body);
      assert.equal(again.json.proposal.id, combined.proposal.id);
      assert.equal(again.json.previousProposalId, stale.id);
      assert.deepEqual(
        (await x.proposalsOf(copy)).map((p) => [p.id, p.status]),
        [
          [stale.id, "withdrawn"],
          [combined.proposal.id, "submitted"],
        ],
      );
    },
  );

  await t.test(
    "the new proposal names the one it replaced, and its approval publishes both sides' changes",
    async () => {
      for (const who of [author, owner]) {
        const read = await w.get(
          who,
          `/api/v1/proposals/${combined.proposal.id}`,
        );
        assert.equal(read.status, 200, read.body);
        assert.deepEqual(read.json.earlierProposalIds, [stale.id]);
        // The review the browser's entry reads names it too.
        const review = await w.get(
          who,
          `/api/v1/proposals/${combined.proposal.id}/review`,
        );
        assert.equal(review.status, 200, review.body);
        assert.deepEqual(review.json.proposal.earlierProposalIds, [stale.id]);
      }
      // The withdrawn proposal names none.
      const old = await w.get(author, `/api/v1/proposals/${stale.id}`);
      assert.equal(old.json.earlierProposalIds, undefined);
      const approved = await w.approve(owner, combined.proposal);
      assert.equal(approved.status, 201, approved.body);
      assert.deepEqual(objectsOf(await x.publishedText(target)), {
        n1: "Latency budget 200 ms",
        n2: "Error budget 0.1%",
        n3: "Owners",
        n4: "Retries",
        n5: "Timeouts",
        pic: assetId,
      });
    },
  );
});

test("DG-567: conflicts need every choice; an object the copy deleted comes back when the published one is kept", async (t) => {
  const x = await world(t);
  const { w, owner, author } = x;
  const target = await x.create(
    board(
      sticky("n1", 0, "Latency budget"),
      sticky("n2", 200, "Error budget"),
      sticky("n3", 400, "Owners"),
    ),
  );
  const first = await x.publish(target);
  // The copy deletes n2 (its own chain retires the ID) and changes n3.
  const copy = await x.copyOf(first);
  await x.saveCopy(
    copy,
    board(sticky("n1", 0, "Latency budget"), sticky("n3", 400, "Owners: me")),
    first,
  );
  const stale = await x.suggest(target, copy, first);
  await x.decide(owner, stale.id, "request-changes");
  // The board changes both n2 and n3.
  const second = await x.publish(
    target,
    board(
      sticky("n1", 0, "Latency budget"),
      sticky("n2", 200, "Error budget 0.1%"),
      sticky("n3", 400, "Owners: platform"),
    ),
  );

  const response = await x.preview(author, stale.id);
  assert.equal(response.status, 200, response.body);
  assert.equal(response.json.outcome, "conflicts");
  assert.deepEqual(
    response.json.conflicts
      .map((c) => [c.id, c.kind, c.choice])
      .sort((a, b) => a[0].localeCompare(b[0])),
    [
      ["n2", "deleted-in-yours", null],
      ["n3", "both-changed", null],
    ],
  );

  const head = (await w.record(copy)).headRevisionId;
  const before = await x.proposalRow(stale.id);
  // One choice open: nothing is written.
  const partial = await x.combine(author, stale.id, copy, { n3: "yours" });
  assert.equal(partial.status, 200, partial.body);
  assert.equal(partial.json.outcome, "conflicts");
  assert.deepEqual(
    partial.json.conflicts
      .map((c) => [c.id, c.choice])
      .sort((a, b) => a[0].localeCompare(b[0])),
    [
      ["n2", null],
      ["n3", "yours"],
    ],
  );
  assert.equal((await w.record(copy)).headRevisionId, head);
  assert.deepEqual(await x.proposalRow(stale.id), before);
  // A tag that is not the proposal's is refused before anything.
  assertError(
    await x.combine(
      author,
      stale.id,
      copy,
      { n2: "published", n3: "yours" },
      {
        ifMatch: `"${"A".repeat(43)}"`,
      },
    ),
    412,
    "precondition-failed",
  );

  // Every choice: n2 comes back as published, n3 stays the author's.
  const done = await x.combine(author, stale.id, copy, {
    n2: "published",
    n3: "yours",
  });
  assert.equal(done.status, 200, done.body);
  assert.equal(done.json.outcome, "combined");
  assert.deepEqual(objectsOf(await x.headText(copy)), {
    n1: "Latency budget",
    n2: "Error budget 0.1%",
    n3: "Owners: me",
  });
  assert.equal(done.json.proposal.expectedPublicationId, second);
  // The proposal with changes requested stays as it was; the new one names it.
  assert.deepEqual(await x.proposalRow(stale.id), before);
  const read = await w.get(
    author,
    `/api/v1/proposals/${done.json.proposal.id}`,
  );
  assert.deepEqual(read.json.earlierProposalIds, [stale.id]);
  const approved = await w.approve(owner, done.json.proposal);
  assert.equal(approved.status, 201, approved.body);
  assert.deepEqual(objectsOf(await x.publishedText(target)), {
    n1: "Latency budget",
    n2: "Error budget 0.1%",
    n3: "Owners: me",
  });
});
