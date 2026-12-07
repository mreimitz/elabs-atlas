// DG-335 deliverable E1: the comment, proposal and access facades
// (server/managed/mcp/comment-proposal-access-tools.mjs), reached only through
// the composed registry. Per verb: the service call the route makes, the
// route's error mapper (so a refusal is the route's status and code), and the
// argument bounds; plus wiring, the picture cap and the contract entries. The
// parity with the HTTP routes on PostgreSQL is the DB test
// scripts/integration/managed-mcp-comment-proposal-access.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { IMAGE_CONTENT_TYPES } from "../../server/managed/asset-validation.mjs";
import { COMMENT_LIMITS } from "../../server/managed/comment-services.mjs";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { commentError } from "../../server/managed/routes/comments.mjs";
import {
  domainError,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const ID = (n) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const ENTRY = ID(1);
const DOC = ID(2);
const FOLDER = ID(3);
const PROPOSAL = ID(4);
const REVISION = ID(5);
const PUBLICATION = ID(6);
const PERSON = ID(7);
const ACTOR = Object.freeze({
  id: PERSON,
  credential: "api-key",
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 60_000,
});
const USER = { type: "user", tenantId: ID(8), objectId: ID(9) };

/** Fake adapters that record each call and answer like the services. */
function recorder({ fail } = {}) {
  const calls = [];
  const answer = (name, input, value) => {
    calls.push([name, input]);
    if (fail?.[name]) throw fail[name];
    return value;
  };
  const comments = {
    editEntry: async (input) =>
      answer("editEntry", input, { id: ENTRY, body: input.body }),
    deleteEntry: async (input) =>
      answer("deleteEntry", input, { deleted: true }),
    uploadPicture: async (input) =>
      answer("uploadPicture", input, {
        pictureId: ID(8),
        contentType: input.contentType,
        byteLength: input.bytes.length,
      }),
    myThreads: async (input) => answer("myThreads", input, { threads: [] }),
  };
  const proposals = {
    getProposalSnapshot: async (input) =>
      answer("getProposalSnapshot", input, { value: { text: "a: 1" } }),
    getProposalMerge: async (input) =>
      answer("getProposalMerge", input, {
        value: { conflicts: [] },
        etag: '"m-1"',
      }),
    reconcileProposal: async (input) =>
      answer("reconcileProposal", input, { revisionId: ID(9) }),
    getPublication: async (input) =>
      answer("getPublication", input, { id: input.publicationId }),
  };
  const writes = {
    previewFolderGrants: async (input) =>
      answer("previewFolderGrants", input, {
        value: { locksOutDiagramUsers: false },
      }),
    getDocumentOwner: async (input) =>
      answer("getDocumentOwner", input, {
        value: { documentId: input.documentId, ownerId: PERSON },
        etag: '"d-1"',
      }),
    setDocumentOwner: async (input) =>
      answer("setDocumentOwner", input, {
        value: { id: input.documentId },
        etag: '"d-2"',
      }),
  };
  return { comments, proposals, writes, calls };
}
const READS = new Proxy(
  {},
  { get: (target, key) => (key === "then" ? undefined : () => ({})) },
);
function tools(adapters) {
  const registry = createManagedTools({ reads: READS, ...adapters });
  const byName = (name) => registry.find((tool) => tool.name === name);
  return {
    comment: byName("comment"),
    proposal: byName("proposal"),
    access: byName("access"),
  };
}
const run = (tool, args) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state: {} });
const valid = (tool, args) => compileInput(tool.inputSchema).validate(args);

test("the three facades follow the convention in their groups", () => {
  const all = tools(recorder());
  const expected = {
    comment: ["comments", ["edit", "delete", "upload-picture", "mine"]],
    proposal: ["documents", ["snapshot", "merge", "reconcile", "publication"]],
    access: ["documents", ["preview", "owner", "set-owner"]],
  };
  for (const [name, [group, verbs]] of Object.entries(expected)) {
    const tool = all[name];
    assert.ok(tool, name);
    assert.deepEqual(facadeProblems(tool), [], name);
    assert.equal(tool.group, group);
    assert.equal(groupOf(name), group);
    assert.deepEqual(Object.keys(tool.facade.verbs), verbs);
    for (const spec of Object.values(tool.facade.verbs))
      for (const code of spec.errors)
        assert.ok(TOOL_ERROR_CODES.includes(code), `${name} ${code}`);
    assert.equal(tool.annotations.readOnlyHint, false, name);
  }
  assert.equal(all.comment.writeFor({ verb: "mine" }), false);
  assert.equal(all.comment.writeFor({ verb: "delete" }), true);
  assert.equal(all.proposal.writeFor({ verb: "merge" }), false);
  assert.equal(all.proposal.writeFor({ verb: "reconcile" }), true);
  assert.equal(all.access.writeFor({ verb: "preview" }), false);
  assert.equal(all.access.writeFor({ verb: "set-owner" }), true);
});

test("comment edit and delete call the entry services as the routes do", async () => {
  const adapters = recorder();
  const { comment } = tools(adapters);
  assert.deepEqual(
    await run(comment, {
      verb: "edit",
      entryId: ENTRY,
      body: "Fixed",
      mentions: [PERSON],
      mentionGroups: ["owners"],
    }),
    { verb: "edit", id: ENTRY, body: "Fixed" },
  );
  assert.deepEqual(await run(comment, { verb: "delete", entryId: ENTRY }), {
    verb: "delete",
    entryId: ENTRY,
    deleted: true,
  });
  assert.deepEqual(adapters.calls, [
    [
      "editEntry",
      {
        actor: ACTOR,
        entryId: ENTRY,
        body: "Fixed",
        mentions: [PERSON],
        mentionGroups: ["owners"],
        requestId: "req-1",
      },
    ],
    ["deleteEntry", { actor: ACTOR, entryId: ENTRY, requestId: "req-1" }],
  ]);
  for (const verb of ["edit", "delete", "upload-picture", "mine"])
    assert.equal(comment.mapErrorFor({ verb }), commentError, verb);
  for (const code of ["not-found", "forbidden", "conflict"]) {
    const mapped = comment.mapErrorFor({ verb: "edit" })(new StoreError(code));
    assert.equal(mapped.status, commentError(new StoreError(code)).status);
  }
});

test("comment edit and delete refuse bad arguments before any call", () => {
  const { comment } = tools(recorder());
  assert.equal(
    valid(comment, { verb: "edit", entryId: ENTRY, body: "x" }),
    true,
  );
  assert.equal(
    valid(comment, { verb: "edit", entryId: "e-1", body: "x" }),
    false,
  );
  assert.equal(valid(comment, { verb: "edit", entryId: ENTRY }), false);
  assert.equal(
    valid(comment, {
      verb: "edit",
      entryId: ENTRY,
      body: "x",
      mentionGroups: ["everyone"],
    }),
    false,
  );
  assert.equal(
    valid(comment, { verb: "delete", entryId: ENTRY, body: "x" }),
    false,
  );
});

test("upload-picture decodes base64 under the route's picture cap", async () => {
  const adapters = recorder();
  const { comment } = tools(adapters);
  const data = Buffer.from("png-bytes").toString("base64");
  const result = await run(comment, {
    verb: "upload-picture",
    documentId: DOC,
    data,
    mediaType: "image/png",
  });
  assert.deepEqual(result, {
    verb: "upload-picture",
    pictureId: ID(8),
    contentType: "image/png",
    byteLength: 9,
  });
  const [[name, input]] = adapters.calls;
  assert.equal(name, "uploadPicture");
  assert.deepEqual(
    { ...input, bytes: input.bytes.toString() },
    {
      actor: ACTOR,
      documentId: DOC,
      requestId: "req-1",
      contentType: "image/png",
      bytes: "png-bytes",
    },
  );
  const cap = 4 * Math.ceil(COMMENT_LIMITS.pictureBytes / 3);
  const schema = comment.inputSchema.properties.data;
  assert.equal(schema.maxLength, cap, "the cap is the route's, reused");
  const base = {
    verb: "upload-picture",
    documentId: DOC,
    mediaType: "image/png",
  };
  assert.equal(valid(comment, { ...base, data: "A".repeat(cap) }), true);
  assert.equal(valid(comment, { ...base, data: "A".repeat(cap + 4) }), false);
  assert.equal(valid(comment, { ...base, data: "not base64!" }), false);
  assert.equal(
    valid(comment, { ...base, data, mediaType: "image/gif" }),
    false,
  );
  for (const type of IMAGE_CONTENT_TYPES)
    assert.equal(
      valid(comment, { ...base, data, mediaType: type }),
      true,
      type,
    );
  const tooLarge = comment.mapErrorFor({ verb: "upload-picture" })(
    new StoreError("too-large"),
  );
  assert.equal(
    tooLarge.status,
    commentError(new StoreError("too-large")).status,
  );
});

test("mine lists the person's threads with the route's status filter", async () => {
  const adapters = recorder();
  const { comment } = tools(adapters);
  assert.deepEqual(await run(comment, { verb: "mine" }), {
    verb: "mine",
    threads: [],
  });
  await run(comment, { verb: "mine", status: "resolved" });
  assert.deepEqual(adapters.calls, [
    ["myThreads", { actor: ACTOR }],
    ["myThreads", { actor: ACTOR, status: "resolved" }],
  ]);
  assert.equal(valid(comment, { verb: "mine", status: "closed" }), false);
});

test("proposal reads and reconcile call the review services with the route's mappers", async () => {
  const adapters = recorder();
  const { proposal } = tools(adapters);
  assert.deepEqual(
    await run(proposal, { verb: "snapshot", proposalId: PROPOSAL }),
    { verb: "snapshot", proposalId: PROPOSAL, snapshot: { text: "a: 1" } },
  );
  assert.deepEqual(
    await run(proposal, { verb: "merge", proposalId: PROPOSAL }),
    {
      verb: "merge",
      proposalId: PROPOSAL,
      merge: { conflicts: [] },
      etag: '"m-1"',
    },
  );
  assert.deepEqual(
    await run(proposal, {
      verb: "reconcile",
      proposalId: PROPOSAL,
      etag: '"m-1"',
      expectedRevisionId: REVISION,
    }),
    {
      verb: "reconcile",
      proposalId: PROPOSAL,
      reconciliation: { revisionId: ID(9) },
    },
  );
  assert.deepEqual(
    await run(proposal, { verb: "publication", publicationId: PUBLICATION }),
    { verb: "publication", publication: { id: PUBLICATION } },
  );
  assert.deepEqual(adapters.calls[2], [
    "reconcileProposal",
    {
      actor: ACTOR,
      proposalId: PROPOSAL,
      input: { expectedRevisionId: REVISION },
      ifMatch: '"m-1"',
      requestId: "req-1",
    },
  ]);
  for (const verb of ["snapshot", "merge", "publication"])
    assert.equal(proposal.mapErrorFor({ verb }), domainError, verb);
  assert.equal(proposal.mapErrorFor({ verb: "reconcile" }), writeError);
  assert.equal(
    valid(proposal, { verb: "reconcile", proposalId: PROPOSAL, etag: '"m-1"' }),
    false,
    "expectedRevisionId is required",
  );
  assert.equal(valid(proposal, { verb: "snapshot", proposalId: "p" }), false);
});

test("a missing review or write method answers unavailable, as the route's 503", async () => {
  const adapters = recorder();
  delete adapters.proposals.getProposalMerge;
  delete adapters.writes.previewFolderGrants;
  const { proposal, access } = tools(adapters);
  await assert.rejects(
    run(proposal, { verb: "merge", proposalId: PROPOSAL }),
    (error) => error.code === "unavailable",
  );
  await assert.rejects(
    run(access, {
      verb: "preview",
      folderId: FOLDER,
      accessMode: "restricted",
      grants: [],
    }),
    (error) => error.code === "unavailable",
  );
  assert.equal(
    proposal.mapErrorFor({ verb: "merge" })(new StoreError("unavailable"))
      .status,
    domainError(new StoreError("unavailable")).status,
  );
  assert.deepEqual(adapters.calls, []);
});

test("access preview, owner and set-owner call the write services as the routes do", async () => {
  const adapters = recorder();
  const { access } = tools(adapters);
  const grant = { principal: USER, role: "reader" };
  assert.ok(
    valid(access, {
      verb: "preview",
      folderId: FOLDER,
      accessMode: "restricted",
      grants: [grant],
    }),
    JSON.stringify(compileInput(access.inputSchema).validate.errors),
  );
  assert.deepEqual(
    await run(access, {
      verb: "preview",
      folderId: FOLDER,
      accessMode: "restricted",
      grants: [grant],
      owners: [USER],
    }),
    { verb: "preview", locksOutDiagramUsers: false },
  );
  assert.deepEqual(await run(access, { verb: "owner", documentId: DOC }), {
    verb: "owner",
    documentId: DOC,
    ownerId: PERSON,
    etag: '"d-1"',
  });
  assert.deepEqual(
    await run(access, {
      verb: "set-owner",
      documentId: DOC,
      etag: '"d-1"',
      owner: USER,
    }),
    { verb: "set-owner", document: { id: DOC }, etag: '"d-2"' },
  );
  const [preview, owner, setOwner] = adapters.calls;
  assert.equal(preview[0], "previewFolderGrants");
  assert.equal(preview[1].folderId, FOLDER);
  assert.equal(preview[1].input.accessMode, "restricted");
  assert.deepEqual(preview[1].input.owners, [USER]);
  assert.equal(preview[1].input.grants.length, 1);
  assert.ok(!Object.hasOwn(preview[1].input, "acknowledgeLockout"));
  assert.deepEqual(owner, [
    "getDocumentOwner",
    { actor: ACTOR, documentId: DOC },
  ]);
  assert.deepEqual(setOwner, [
    "setDocumentOwner",
    {
      actor: ACTOR,
      documentId: DOC,
      input: { owner: USER },
      ifMatch: '"d-1"',
      requestId: "req-1",
    },
  ]);
  for (const verb of ["preview", "owner", "set-owner"])
    assert.equal(access.mapErrorFor({ verb }), writeError, verb);
  assert.equal(
    valid(access, { verb: "set-owner", documentId: DOC, owner: USER }),
    false,
  );
  assert.equal(
    valid(access, { verb: "owner", documentId: DOC, etag: '"x"' }),
    false,
  );
});

test("a refused call is the route's refusal, and nothing more is called", async () => {
  const adapters = recorder({
    fail: {
      getDocumentOwner: new StoreError("not-found"),
      deleteEntry: new StoreError("forbidden"),
    },
  });
  const { comment, access } = tools(adapters);
  for (const [tool, args, code] of [
    [access, { verb: "owner", documentId: DOC }, "not-found"],
    [comment, { verb: "delete", entryId: ENTRY }, "forbidden"],
  ]) {
    const error = await run(tool, args).then(
      () => assert.fail("refused"),
      (thrown) => thrown,
    );
    assert.equal(error.code, code);
    const mapped = tool.mapErrorFor(args)(error);
    const route = (tool === access ? writeError : commentError)(error);
    assert.deepEqual([mapped.status, mapped.code], [route.status, route.code]);
  }
  assert.equal(adapters.calls.length, 2);
});

test("composition offers each facade with its adapter only", () => {
  const { comments, proposals, writes } = recorder();
  const names = (adapters) =>
    createManagedTools({ reads: READS, writes, ...adapters })
      .map((tool) => tool.name)
      .filter((name) => ["comment", "proposal", "access"].includes(name));
  assert.deepEqual(names({}), ["access"]);
  assert.deepEqual(names({ comments }), ["comment", "access"]);
  assert.deepEqual(names({ comments, proposals }), [
    "comment",
    "proposal",
    "access",
  ]);
});

test("comment_create and comment_reply accept the uploaded pictureId", () => {
  const registry = createManagedTools({
    reads: READS,
    writes: recorder().writes,
    comments: recorder().comments,
  });
  for (const name of ["comment_create", "comment_reply"]) {
    const tool = registry.find((entry) => entry.name === name);
    assert.ok(tool.inputSchema.properties.pictureId, name);
    assert.ok(!tool.inputSchema.required.includes("pictureId"), name);
  }
});

test("the contract lists the facades, excludes link previews and pins 4.13.0", () => {
  const mcp = contract["x-managed-mcp"];
  const byId = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId) byId.set(operation.operationId, operation);
  const expected = {
    comment: [
      "editCommentEntry",
      "deleteCommentEntry",
      "uploadCommentPicture",
      "listMyCommentThreads",
    ],
    proposal: [
      "getProposalSnapshot",
      "getProposalMerge",
      "reconcileProposal",
      "getPublication",
    ],
    access: ["previewFolderGrants", "getDocumentOwner", "setDocumentOwner"],
  };
  for (const [name, operations] of Object.entries(expected)) {
    const entry = mcp.tools.find((tool) => tool.name === name);
    assert.deepEqual(entry.operations, operations, name);
    assert.deepEqual(entry.actions, [
      "mcp.connect",
      ...new Set(
        operations.map((id) => byId.get(id)["x-authorization-action"]),
      ),
    ]);
    assert.ok(mcp.facades.offered.includes(name), name);
  }
  for (const family of [
    "comment-authoring",
    "proposal-merge",
    "publications",
    "sharing-preview",
    "document-owner",
    "link-preview",
  ])
    assert.ok(!mcp.exclusions.planned.some((e) => e.family === family), family);
  const linkPreview = mcp.exclusions.excluded.find(
    (entry) => entry.family === "link-preview",
  );
  assert.deepEqual(linkPreview.operations, ["getLinkInfo"]);
  assert.equal(linkPreview.decided, "2026-11-23");
  assert.equal(mcp.serverInfo.version, "4.51.0"); // DG-335 comment, proposal and access to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-494 (admin_home_featured) to 4.30.0, DG-486 (find comments) to 4.31.0
});
