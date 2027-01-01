import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-335 deliverable E1: the MCP comment, proposal and access facades
 * (server/managed/mcp/comment-proposal-access-tools.mjs) against their HTTP routes on
 * PostgreSQL, through the composed adapters. Owner owns the Brand folder, Author contributes
 * to it, Stranger holds nothing. Each allowed verb gives what the route gives the same person
 * (the tool result without its `verb`, which is asserted separately); each refusal is the
 * route's status code and sentence, and nothing is written. Only grants the policy accepts are
 * used (the fixture's restricted folder with an owner and a contributor).
 *
 * Covered: comment mine, edit, delete, upload-picture (and the picture attached through
 * comment_create's and comment_reply's pictureId); proposal snapshot, merge, reconcile and
 * publication (a diagram Owner publishes in Brand, Author's private copy proposed against it,
 * made stale by Owner's next publication); access owner, set-owner and preview.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-comment-proposal-access
 */
async function world(t) {
  const w = await templateWorld(t);
  const deps = w.dependencies;
  assert.equal(typeof deps.comments?.myThreads, "function");
  assert.equal(typeof deps.writes?.getDocumentOwner, "function");
  assert.equal(typeof deps.writes?.previewFolderGrants, "function");
  assert.equal(typeof deps.writes?.setDocumentOwner, "function");
  for (const name of ["editEntry", "deleteEntry", "uploadPicture"])
    assert.equal(typeof deps.comments?.[name], "function", name);
  for (const name of [
    "getProposalSnapshot",
    "getProposalMerge",
    "getProposalCharts",
    "reconcileProposal",
    "getPublication",
  ])
    assert.equal(typeof deps.proposals?.[name], "function", name);
  // The registry as routes/mcp.mjs builds it from the composed adapters.
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      comments: deps.comments,
      proposals: deps.proposals,
    }),
  });
  const tool = async (who, name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: Buffer.byteLength(JSON.stringify(args)) + 256,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const audited = async () =>
    (await w.db.query("SELECT count(*)::int AS n FROM audit")).rows[0].n;
  return { w, tool, audited };
}

/** The tool's value without the facade's `verb`, after asserting it. */
function withoutVerb(mcp, verb) {
  assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
  const { verb: answered, ...rest } = mcp.value;
  assert.equal(answered, verb);
  return rest;
}

/**
 * `value` with every `snapshotId` (snapshot-assembly.mjs draws a fresh random token for each
 * read, the route's as the tool's) replaced by null, after checking its form.
 */
function withoutSnapshotIds(value) {
  if (Array.isArray(value)) return value.map(withoutSnapshotIds);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => {
      if (key !== "snapshotId") return [key, withoutSnapshotIds(inner)];
      assert.match(inner, /^snapshot:[A-Za-z0-9_-]{32}$/);
      return [key, null];
    }),
  );
}

/** The route's refusal and the verb's are the same status code and sentence. */
function sameRefusal(route, mcp, status, code, label) {
  assert.equal(route.status, status, `${label}: route ${route.body}`);
  assert.equal(route.json.code, code, label);
  assert.equal(mcp.ok, false, `${label}: ${JSON.stringify(mcp.value)}`);
  assert.equal(mcp.value.code, code, label);
  assert.equal(mcp.value.error, route.json.error, label);
}

test("DG-335 comment and access facades match their routes", async (t) => {
  const { w, tool, audited } = await world(t);
  const doc = await w.createTemplate(
    w.owner,
    "Owner check",
    w.manifest("1.0.0"),
  );

  await t.test(
    "comment mine: GET /api/v1/me/comments for each person",
    async () => {
      for (const who of [w.owner, w.author, w.stranger])
        for (const status of [undefined, "all"]) {
          const route = await w.get(
            who,
            `/api/v1/me/comments${status ? `?status=${status}` : ""}`,
          );
          assert.equal(route.status, 200, route.body);
          const mcp = await tool(who, "comment", {
            verb: "mine",
            ...(status ? { status } : {}),
          });
          assert.deepEqual(withoutVerb(mcp, "mine"), route.json);
        }
    },
  );

  await t.test("access owner: GET /api/v1/documents/{id}/owner", async () => {
    const route = await w.get(w.owner, `/api/v1/documents/${doc.id}/owner`);
    assert.equal(route.status, 200, route.body);
    const mcp = await tool(w.owner, "access", {
      verb: "owner",
      documentId: doc.id,
    });
    assert.deepEqual(withoutVerb(mcp, "owner"), {
      ...route.json,
      etag: route.headers.etag,
    });
    const before = await audited();
    for (const who of [w.stranger]) {
      const refused = await w.get(who, `/api/v1/documents/${doc.id}/owner`);
      const mcpRefused = await tool(who, "access", {
        verb: "owner",
        documentId: doc.id,
      });
      sameRefusal(refused, mcpRefused, 404, "not-found", "stranger owner");
    }
    assert.equal(await audited(), before);
  });

  await t.test(
    "access preview: POST /api/v1/folders/{id}/grants/preview",
    async () => {
      const grants = [w.owner, w.author].map((who, index) => ({
        principal: { type: "user", tenantId, objectId: who.actor.objectId },
        role: index === 0 ? "folder-owner" : "contributor",
      }));
      const body = { accessMode: "restricted", grants };
      const preview = (who) =>
        call(w.port, `/api/v1/folders/${w.brand.id}/grants/preview`, {
          method: "POST",
          headers: w.headers(who, { "Content-Type": "application/json" }),
          body: JSON.stringify({
            ...body,
            owners: [grants[0].principal],
          }),
        });
      const before = await audited();
      const route = await preview(w.owner);
      assert.equal(route.status, 200, route.body);
      const mcp = await tool(w.owner, "access", {
        verb: "preview",
        folderId: w.brand.id,
        ...body,
      });
      assert.deepEqual(withoutVerb(mcp, "preview"), route.json);
      const refused = await preview(w.stranger);
      const mcpRefused = await tool(w.stranger, "access", {
        verb: "preview",
        folderId: w.brand.id,
        ...body,
      });
      // A stranger can see the Brand area but not manage it; which of the two authorization
      // refusals the policy answers is the route's to decide, but it must be one of them, so a
      // refusal for any other reason (an invalid body, say) on both sides fails here.
      const expected = { 403: "forbidden", 404: "not-found" }[refused.status];
      assert.ok(
        expected,
        `stranger preview: route ${refused.status} ${refused.body}`,
      );
      sameRefusal(
        refused,
        mcpRefused,
        refused.status,
        expected,
        "stranger preview",
      );
      assert.equal(await audited(), before, "a preview writes nothing");
    },
  );

  /* ------------------------------------------------ fixtures for the rest */

  const DIAGRAM =
    'diagram: "1"\nnodes:\n  - id: api\n    label: API\n  - id: db\n    label: Database\nedges: []\n';
  const docEtag = (d) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id: d.id,
      version: String(d.version),
    });
  const saveAs = async (who, documentId, yaml, extra = {}) => {
    const d = await w.record(documentId);
    return (
      await w.content.save({
        actor: who.actor,
        documentId,
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "Edit",
          ...extra,
        },
        ifMatch: docEtag(d),
        requestId: randomUUID(),
      })
    ).value;
  };
  const submit = async (who, target, from, expectedPublicationId) =>
    w.review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: target,
        submittedDocumentId: from,
        submittedRevisionId: (await w.record(from)).headRevisionId,
        expectedPublicationId,
        summary: "Change",
      },
      requestId: randomUUID(),
    });
  /** Owner publishes the document's head through the approve route. */
  const publishHead = async (documentId, expectedPublicationId) => {
    const approved = await w.approve(
      w.owner,
      await submit(w.owner, documentId, documentId, expectedPublicationId),
    );
    assert.equal(approved.status, 201, approved.body);
    return approved.json;
  };
  const proposalEtag = async (who, proposalId) => {
    const response = await w.get(who, `/api/v1/proposals/${proposalId}`);
    assert.equal(response.status, 200, response.body);
    return response.headers.etag;
  };
  const send = (who, method, path, json, extra = {}) =>
    call(w.port, path, {
      method,
      headers: w.headers(who, {
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
        ...extra,
      }),
      body: json === undefined ? undefined : JSON.stringify(json),
    });

  // Owner's shared diagram in Brand, published (p1); Author copies p1 privately, changes the
  // copy and proposes it against p1, which is current until Owner publishes again (p2).
  const diagram = (
    await w.content.create({
      actor: w.owner.actor,
      input: {
        folderId: w.brand.id,
        title: "Payments",
        kind: "diagram",
        yaml: DIAGRAM,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const p1 = await publishHead(diagram.id, null);
  const copyId = (
    await w.content.copy({
      actor: w.author.actor,
      input: { sourcePublicationId: p1.id },
      requestId: randomUUID(),
    })
  ).value.documentId;
  await saveAs(
    w.author,
    copyId,
    DIAGRAM.replace("label: API", "label: Public API"),
  );
  const suggestion = await submit(w.author, diagram.id, copyId, p1.id);

  /**
   * Snapshot, merge and publication: each reader gets the route's body; Stranger its 404.
   * `expectedMerge` "current" or "stale" (any merge status but current).
   */
  const proposalReads = async (expectedMerge) => {
    const before = await audited();
    for (const who of [w.owner, w.author]) {
      const snapshot = await w.get(
        who,
        `/api/v1/proposals/${suggestion.id}/snapshot`,
      );
      assert.equal(snapshot.status, 200, snapshot.body);
      assert.deepEqual(
        withoutSnapshotIds(
          withoutVerb(
            await tool(who, "proposal", {
              verb: "snapshot",
              proposalId: suggestion.id,
            }),
            "snapshot",
          ),
        ),
        {
          proposalId: suggestion.id,
          snapshot: withoutSnapshotIds(snapshot.json),
        },
      );
      const merge = await w.get(
        who,
        `/api/v1/proposals/${suggestion.id}/merge`,
      );
      assert.equal(merge.status, 200, merge.body);
      if (expectedMerge === "current")
        assert.equal(merge.json.status, "current", merge.body);
      else assert.notEqual(merge.json.status, "current", merge.body);
      assert.ok(merge.headers.etag);
      assert.deepEqual(
        withoutVerb(
          await tool(who, "proposal", {
            verb: "merge",
            proposalId: suggestion.id,
          }),
          "merge",
        ),
        {
          proposalId: suggestion.id,
          merge: merge.json,
          etag: merge.headers.etag,
        },
      );
      const publication = await w.get(who, `/api/v1/publications/${p1.id}`);
      assert.equal(publication.status, 200, publication.body);
      assert.deepEqual(
        withoutVerb(
          await tool(who, "proposal", {
            verb: "publication",
            publicationId: p1.id,
          }),
          "publication",
        ),
        { publication: publication.json },
      );
    }
    for (const [verb, path, args] of [
      [
        "snapshot",
        `/api/v1/proposals/${suggestion.id}/snapshot`,
        { proposalId: suggestion.id },
      ],
      [
        "merge",
        `/api/v1/proposals/${suggestion.id}/merge`,
        { proposalId: suggestion.id },
      ],
      [
        "publication",
        `/api/v1/publications/${p1.id}`,
        { publicationId: p1.id },
      ],
    ])
      sameRefusal(
        await w.get(w.stranger, path),
        await tool(w.stranger, "proposal", { verb, ...args }),
        404,
        "not-found",
        `stranger ${verb}`,
      );
    assert.equal(await audited(), before, "proposal reads write nothing");
  };

  await t.test(
    "proposal snapshot, merge, publication: GET /proposals/{id}/snapshot, /merge, /publications/{id}",
    () => proposalReads("current"),
  );

  await t.test(
    "proposal reconcile: POST /api/v1/proposals/{id}/reconcile, by the stale proposal's author only",
    async () => {
      // Owner publishes again: the suggestion is stale, and its merge preview says so alike
      // for both readers (its target is no Public document, so no merge is offered).
      await saveAs(
        w.owner,
        diagram.id,
        DIAGRAM.replace("label: Database", "label: Ledger"),
        { reviewBasePublicationId: p1.id },
      );
      const p2 = await publishHead(diagram.id, p1.id);
      await proposalReads("stale");

      const copied = await w.record(copyId);
      const authorEtag = await proposalEtag(w.author, suggestion.id);
      const ownerEtag = await proposalEtag(w.owner, suggestion.id);
      const path = `/api/v1/proposals/${suggestion.id}/reconcile`;
      const reconcile = (who, ifMatch, expectedRevisionId) =>
        send(
          who,
          "POST",
          path,
          { expectedRevisionId },
          { "If-Match": ifMatch },
        );
      const viaTool = (who, etag, expectedRevisionId) =>
        tool(who, "proposal", {
          verb: "reconcile",
          proposalId: suggestion.id,
          etag,
          expectedRevisionId,
        });
      const before = await audited();
      const head = copied.headRevisionId;
      // Owner reads the proposal but did not write it; Stranger cannot read it.
      for (const [label, who, etag] of [
        ["owner", w.owner, ownerEtag],
        ["stranger", w.stranger, authorEtag],
      ])
        sameRefusal(
          await reconcile(who, etag, head),
          await viaTool(who, etag, head),
          404,
          "not-found",
          `${label} reconcile`,
        );
      const stale = aggregateEtag({
        tenantId,
        kind: "proposal",
        id: suggestion.id,
        version: "99",
      });
      sameRefusal(
        await reconcile(w.author, stale, head),
        await viaTool(w.author, stale, head),
        412,
        "precondition-failed",
        "stale proposal etag",
      );
      const elsewhere = randomUUID();
      sameRefusal(
        await reconcile(w.author, authorEtag, elsewhere),
        await viaTool(w.author, authorEtag, elsewhere),
        409,
        "conflict",
        "moved copy head",
      );
      assert.deepEqual(
        await w.record(copyId),
        copied,
        "refusals write nothing",
      );
      assert.equal(await audited(), before);

      // The tool reconciles; the route's retry then finds the same revision.
      const done = withoutVerb(
        await viaTool(w.author, authorEtag, head),
        "reconcile",
      );
      assert.equal(done.proposalId, suggestion.id);
      assert.deepEqual(
        { ...done.reconciliation, revisionId: null },
        {
          proposalId: suggestion.id,
          outcome: "reconciled",
          documentId: copyId,
          revisionId: null,
          ancestorPublicationId: p1.id,
          currentPublicationId: p2.id,
          conflicts: [],
          conflictsTruncated: false,
          requiresSubmission: true,
        },
      );
      assert.equal(
        (await w.record(copyId)).headRevisionId,
        done.reconciliation.revisionId,
      );
      const retried = await reconcile(w.author, authorEtag, head);
      assert.equal(retried.status, 200, retried.body);
      assert.deepEqual(retried.json, {
        ...done.reconciliation,
        outcome: "already-reconciled",
      });
      assert.deepEqual(
        withoutVerb(await viaTool(w.author, authorEtag, head), "reconcile"),
        { proposalId: suggestion.id, reconciliation: retried.json },
      );
    },
  );

  /* -------------------------------------------------------- comments */

  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const threadOf = async (who, threadId) => {
    const response = await w.get(who, `/api/v1/comments/${threadId}`);
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  const opened = await tool(w.owner, "comment_create", {
    assetId: diagram.id,
    anchor: { kind: "element", elementId: "api" },
    body: "Opening comment",
  });
  assert.equal(opened.ok, true, JSON.stringify(opened.value));
  const threadId = opened.value.thread.id;
  const first = opened.value.entries[0].id;

  await t.test(
    "comment edit: PATCH /api/v1/comment-entries/{id}, the author's own entry only",
    async () => {
      const before = await audited();
      for (const [label, who, status, code] of [
        ["author on owner's entry", w.author, 403, "forbidden"],
        ["stranger", w.stranger, 404, "not-found"],
      ])
        sameRefusal(
          await send(who, "PATCH", `/api/v1/comment-entries/${first}`, {
            body: "Not mine",
          }),
          await tool(who, "comment", {
            verb: "edit",
            entryId: first,
            body: "Not mine",
          }),
          status,
          code,
          `edit: ${label}`,
        );
      const edited = withoutVerb(
        await tool(w.owner, "comment", {
          verb: "edit",
          entryId: first,
          body: "Edited opening",
        }),
        "edit",
      );
      assert.equal(edited.body, "Edited opening");
      assert.equal(typeof edited.editedAt, "string");
      const route = await send(
        w.owner,
        "PATCH",
        `/api/v1/comment-entries/${first}`,
        { body: "Edited opening" },
      );
      assert.equal(route.status, 200, route.body);
      assert.equal(typeof route.json.editedAt, "string");
      assert.deepEqual(
        { ...edited, editedAt: null },
        { ...route.json, editedAt: null },
      );
      const stored = (await threadOf(w.owner, threadId)).entries.find(
        (entry) => entry.id === first,
      );
      assert.deepEqual(stored, route.json);
      assert.equal(await audited(), before, "an edit is not audited");
    },
  );

  await t.test(
    "comment delete: DELETE /api/v1/comment-entries/{id}, the author or a moderator",
    async () => {
      const replyByRoute = await send(
        w.owner,
        "POST",
        `/api/v1/comments/${threadId}/entries`,
        { body: "Second" },
      );
      assert.equal(replyByRoute.status, 201, replyByRoute.body);
      const replyByTool = await tool(w.owner, "comment_reply", {
        threadId,
        body: "Third",
      });
      assert.equal(replyByTool.ok, true, JSON.stringify(replyByTool.value));
      const [second, third] = [
        replyByRoute.json.id,
        replyByTool.value.entry.id,
      ];
      const before = await audited();
      for (const [label, who, status, code] of [
        ["author on owner's entry", w.author, 403, "forbidden"],
        ["stranger", w.stranger, 404, "not-found"],
      ])
        sameRefusal(
          await send(who, "DELETE", `/api/v1/comment-entries/${second}`),
          await tool(who, "comment", { verb: "delete", entryId: second }),
          status,
          code,
          `delete: ${label}`,
        );
      assert.equal(await audited(), before, "a refusal writes nothing");
      assert.deepEqual(
        withoutVerb(
          await tool(w.owner, "comment", { verb: "delete", entryId: second }),
          "delete",
        ),
        { entryId: second, deleted: true },
      );
      const route = await send(
        w.owner,
        "DELETE",
        `/api/v1/comment-entries/${third}`,
      );
      assert.equal(route.status, 204, route.body);
      assert.equal(await audited(), before + 2, "each deletion is audited");
      const entries = (await threadOf(w.owner, threadId)).entries;
      for (const id of [second, third])
        assert.equal(
          typeof entries.find((entry) => entry.id === id)?.deletedAt,
          "string",
          id,
        );
      // Deleting an entry already deleted changes nothing, through either.
      assert.deepEqual(
        withoutVerb(
          await tool(w.owner, "comment", { verb: "delete", entryId: third }),
          "delete",
        ),
        { entryId: third, deleted: true },
      );
      const again = await send(
        w.owner,
        "DELETE",
        `/api/v1/comment-entries/${second}`,
      );
      assert.equal(again.status, 204, again.body);
      assert.equal(await audited(), before + 2);
    },
  );

  await t.test(
    "comment upload-picture: POST /api/v1/documents/{id}/comment-pictures, attached by pictureId",
    async () => {
      const path = `/api/v1/documents/${diagram.id}/comment-pictures`;
      const upload = (who, bytes = PNG) =>
        call(w.port, path, {
          method: "POST",
          headers: w.headers(who, { "Content-Type": "image/png" }),
          body: bytes,
        });
      const viaTool = (who, bytes = PNG) =>
        tool(who, "comment", {
          verb: "upload-picture",
          documentId: diagram.id,
          data: bytes.toString("base64"),
          mediaType: "image/png",
        });
      const before = await audited();
      sameRefusal(
        await upload(w.stranger),
        await viaTool(w.stranger),
        404,
        "not-found",
        "stranger upload",
      );
      // Bytes that are no PNG: the route's refusal, whatever its status and code.
      const notPng = Buffer.alloc(64, 7);
      const badRoute = await upload(w.owner, notPng);
      assert.ok(badRoute.status >= 400 && badRoute.status < 500, badRoute.body);
      sameRefusal(
        badRoute,
        await viaTool(w.owner, notPng),
        badRoute.status,
        badRoute.json.code,
        "not a picture",
      );
      assert.equal(await audited(), before, "refusals write nothing");

      const route = await upload(w.owner);
      assert.equal(route.status, 201, route.body);
      const stored = withoutVerb(await viaTool(w.owner), "upload-picture");
      assert.deepEqual(
        { ...stored, pictureId: null },
        { ...route.json, pictureId: null },
      );
      assert.deepEqual(
        {
          contentType: route.json.contentType,
          byteLength: route.json.byteLength,
        },
        { contentType: "image/png", byteLength: PNG.length },
      );
      assert.notEqual(stored.pictureId, route.json.pictureId);
      assert.equal(await audited(), before + 2, "each upload is audited");

      // comment_create and comment_reply attach a picture the tool stored, as the routes
      // attach one the route stored.
      const another = withoutVerb(await viaTool(w.owner), "upload-picture");
      const created = await tool(w.owner, "comment_create", {
        assetId: diagram.id,
        anchor: { kind: "element", elementId: "db" },
        body: "With a picture",
        pictureId: another.pictureId,
      });
      assert.equal(created.ok, true, JSON.stringify(created.value));
      assert.equal(created.value.entries[0].pictureId, another.pictureId);
      const replied = await tool(w.owner, "comment_reply", {
        threadId,
        body: "Picture reply",
        pictureId: stored.pictureId,
      });
      assert.equal(replied.ok, true, JSON.stringify(replied.value));
      assert.equal(replied.value.entry.pictureId, stored.pictureId);
      const routeReply = await send(
        w.owner,
        "POST",
        `/api/v1/comments/${threadId}/entries`,
        { body: "Route picture reply", pictureId: route.json.pictureId },
      );
      assert.equal(routeReply.status, 201, routeReply.body);
      assert.equal(routeReply.json.pictureId, route.json.pictureId);
      for (const entryId of [replied.value.entry.id, routeReply.json.id]) {
        const picture = await w.get(
          w.owner,
          `/api/v1/comment-entries/${entryId}/picture`,
        );
        assert.equal(picture.status, 200, picture.body);
        assert.equal(picture.headers["content-type"], "image/png");
      }
      // A picture already attached is refused alike.
      const reusedRoute = await send(
        w.owner,
        "POST",
        `/api/v1/comments/${threadId}/entries`,
        { body: "Again", pictureId: route.json.pictureId },
      );
      const reusedTool = await tool(w.owner, "comment_reply", {
        threadId,
        body: "Again",
        pictureId: stored.pictureId,
      });
      sameRefusal(
        reusedRoute,
        reusedTool,
        400,
        "invalid-request",
        "picture already attached",
      );
    },
  );

  await t.test(
    "comment mine with threads: GET /api/v1/me/comments",
    async () => {
      for (const who of [w.owner, w.author, w.stranger])
        for (const status of ["open", "all"]) {
          const route = await w.get(
            who,
            `/api/v1/me/comments?status=${status}`,
          );
          assert.equal(route.status, 200, route.body);
          assert.deepEqual(
            withoutVerb(
              await tool(who, "comment", { verb: "mine", status }),
              "mine",
            ),
            route.json,
          );
        }
      const owned = await w.get(w.owner, "/api/v1/me/comments");
      assert.ok(owned.json.threads.length >= 2, owned.body);
    },
  );

  /* ---------------------------------------------------------- set-owner */

  await t.test(
    "access set-owner: PUT /api/v1/documents/{id}/owner, by an owner of the folder",
    async () => {
      const path = `/api/v1/documents/${doc.id}/owner`;
      const current = await w.get(w.owner, path);
      assert.equal(current.status, 200, current.body);
      assert.equal(current.json.ownerId, w.owner.actor.id);
      const selection = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      const put = (who, ifMatch, owner) =>
        send(
          who,
          "PUT",
          path,
          { owner: selection(owner) },
          { "If-Match": ifMatch },
        );
      const viaTool = (who, etag, owner) =>
        tool(who, "access", {
          verb: "set-owner",
          documentId: doc.id,
          etag,
          owner: selection(owner),
        });
      const before = await audited();
      for (const [label, who] of [
        ["contributor", w.author],
        ["stranger", w.stranger],
      ])
        sameRefusal(
          await put(who, current.headers.etag, w.author),
          await viaTool(who, current.headers.etag, w.author),
          404,
          "not-found",
          `set-owner: ${label}`,
        );
      // An assignee who cannot read the folder: ownership never widens access.
      sameRefusal(
        await put(w.owner, current.headers.etag, w.stranger),
        await viaTool(w.owner, current.headers.etag, w.stranger),
        404,
        "not-found",
        "set-owner: assignee without access",
      );
      const stale = aggregateEtag({
        tenantId,
        kind: "document",
        id: doc.id,
        version: "99",
      });
      sameRefusal(
        await put(w.owner, stale, w.author),
        await viaTool(w.owner, stale, w.author),
        412,
        "precondition-failed",
        "set-owner: stale etag",
      );
      assert.equal(await audited(), before, "refusals write nothing");

      // The tool hands the document to Author; the route hands it back.
      const handed = withoutVerb(
        await viaTool(w.owner, current.headers.etag, w.author),
        "set-owner",
      );
      assert.equal(handed.document.ownerId, w.author.actor.id);
      const read = await w.get(w.owner, path);
      assert.equal(read.status, 200, read.body);
      assert.deepEqual(read.json, {
        documentId: doc.id,
        ownerId: w.author.actor.id,
      });
      assert.equal(read.headers.etag, handed.etag);
      const back = await put(w.owner, handed.etag, w.owner);
      assert.equal(back.status, 200, back.body);
      assert.equal(back.json.ownerId, w.owner.actor.id);
      assert.notEqual(back.headers.etag, handed.etag);
      // The same Document either way, apart from what the change itself changes.
      const changing = new Set(["ownerId", "owner", "version", "updatedAt"]);
      const steady = (document) =>
        Object.fromEntries(
          Object.entries(document).filter(([key]) => !changing.has(key)),
        );
      assert.deepEqual(
        Object.keys(handed.document).sort(),
        Object.keys(back.json).sort(),
      );
      assert.deepEqual(steady(handed.document), steady(back.json));
      assert.equal(
        Number(back.json.version),
        Number(handed.document.version) + 1,
      );
      assert.deepEqual(
        withoutVerb(
          await tool(w.owner, "access", { verb: "owner", documentId: doc.id }),
          "owner",
        ),
        {
          documentId: doc.id,
          ownerId: w.owner.actor.id,
          etag: back.headers.etag,
        },
      );
      assert.equal(await audited(), before + 2, "each change is audited");
    },
  );
});
