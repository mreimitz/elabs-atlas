// DG-343 (D4b): idempotency keys on the hosted MCP create and write tools,
// proposal_submit's pins, and refusals that name their rule. New symbols are
// reached through namespace imports so this file loads at the base and fails
// there on behaviour.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import * as storeErrors from "../../server/managed/store-errors.mjs";
import * as domain from "../../server/managed/routes/domain.mjs";
import * as transport from "../../server/managed/routes/transport.mjs";
import * as http from "../../server/managed/http.mjs";
import * as platform from "../../server/managed/repositories/platform.mjs";
import * as review from "../../server/managed/review-services.mjs";
import * as assetKinds from "../../server/managed/asset-kinds.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const actor = { id: randomUUID() };
const folderId = randomUUID();
const documentId = randomUUID();
const revisionId = randomUUID();

async function call(tools, name, args) {
  const response = await createMcpProtocol({ tools }).request(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    {
      actor,
      bodyBytes: 1024,
      requestId: "request",
      logger: { info() {}, error() {} },
    },
  );
  return {
    isError: response.result?.isError === true,
    text: response.result?.content?.[0]?.text,
    value: response.result && JSON.parse(response.result.content[0].text),
  };
}

/** Every optional adapter, as managed-authoring-capabilities.test.mjs builds it. */
const ADAPTERS = Object.fromEntries(
  [
    "history",
    "deletions",
    "moves",
    "folderPublications",
    "admin",
    "sessions",
    "validation",
    "catalog",
    "layout",
    "components",
    "references",
    "views",
    "comments",
    "locks",
    "inbox",
    "historyTimeline",
    "media",
    "design",
    "activity",
    "viewStats",
    "usedIn",
    "readerMarks",
    "projects",
    "products",
    "sharedArrangement",
    "images",
    "copies",
    "tags",
    "blocks",
  ].map((key) => [key, {}]),
);
ADAPTERS.flow = {
  placeholders() {},
  fillPlaceholder() {},
  outline() {},
  blankDocument() {},
};
ADAPTERS.stories = { contract() {}, manifest() {}, createStory() {} };

/** Tools over recording fakes: `calls[method]` lists each call's arguments. */
function recorded({ create, save, submit } = {}) {
  const calls = { createDocument: [], saveRevision: [], submitProposal: [] };
  const document = (id = documentId) => ({
    id,
    kind: "doc",
    title: "T",
    folderId,
    headRevisionId: revisionId,
  });
  const writes = {
    async createDocument(args) {
      calls.createDocument.push(args);
      if (create) return create(args);
      return { value: document(), etag: '"d1"' };
    },
    async saveRevision(args) {
      calls.saveRevision.push(args);
      if (save) return save(args);
      return {
        value: { id: randomUUID(), documentId: args.documentId },
        etag: '"d2"',
      };
    },
  };
  const reads = {
    async getDocument() {
      return { value: document(), etag: '"current"' };
    },
    async getRevision() {
      return { yaml: "# Old {#s-old}\n" };
    },
  };
  const proposals = {
    async submitProposal(args) {
      calls.submitProposal.push(args);
      if (submit) return submit(args);
      return { value: { id: randomUUID(), status: "submitted" } };
    },
  };
  const personal = {
    async personal() {
      return { value: { id: folderId } };
    },
  };
  return {
    calls,
    tools: createManagedTools({
      ...ADAPTERS,
      reads,
      writes,
      proposals,
      personal,
    }),
  };
}

const diagramArgs = () => ({
  folderId,
  title: "Flow",
  yaml: 'diagram: "1"\n',
  schemaVersion: "1",
});

test("diagram_create, document_create, diagram_write, document_write and proposal_submit take an optional idempotencyKey", () => {
  const { tools } = recorded();
  for (const name of [
    "diagram_create",
    "document_create",
    "diagram_write",
    "document_write",
    "proposal_submit",
  ]) {
    const entry = tools.find((tool) => tool.name === name);
    const key = entry.inputSchema.properties.idempotencyKey;
    assert.ok(key, `${name} lists idempotencyKey`);
    assert.equal(key.type, "string", name);
    assert.ok(!entry.inputSchema.required?.includes("idempotencyKey"), name);
  }
});

test("diagram_create passes the caller's key and its own arguments as the retry request", async () => {
  const { tools, calls } = recorded({
    create: () => ({
      value: {
        id: documentId,
        kind: "diagram",
        title: "Flow",
        folderId,
        headRevisionId: revisionId,
      },
      etag: '"d1"',
    }),
  });
  const key = randomUUID();
  const first = await call(tools, "diagram_create", {
    ...diagramArgs(),
    idempotencyKey: key,
  });
  assert.equal(first.isError, false, first.text);
  assert.equal(first.value.idempotencyKey, key);
  assert.equal(first.value.etag, '"d1"');
  assert.equal(first.value.revisionId, revisionId);
  const sent = calls.createDocument[0];
  assert.equal(sent.idempotencyKey, key);
  assert.deepEqual(sent.idempotencyRequest, {
    version: 1,
    tool: "diagram_create",
    arguments: diagramArgs(),
  });
  // Another argument set under the same key is another request: its
  // fingerprint differs, so the service answers conflict, never a replay.
  await call(tools, "diagram_create", {
    ...diagramArgs(),
    title: "Other",
    idempotencyKey: key,
  });
  assert.notDeepEqual(
    calls.createDocument[1].idempotencyRequest,
    sent.idempotencyRequest,
  );
  // Omitted, a key is made and answered.
  const made = await call(tools, "diagram_create", diagramArgs());
  assert.match(made.value.idempotencyKey, UUID);
  assert.equal(
    calls.createDocument[2].idempotencyKey,
    made.value.idempotencyKey,
  );
});

test("a dry run takes no key: one given with it is refused before anything runs", async () => {
  const { tools, calls } = recorded();
  const refused = await call(tools, "diagram_create", {
    ...diagramArgs(),
    dryRun: true,
    idempotencyKey: randomUUID(),
  });
  assert.equal(refused.isError, true);
  assert.equal(refused.value.code, "invalid-request");
  assert.match(
    refused.value.issues.join(" "),
    /idempotencyKey: not with dryRun/,
  );
  assert.equal(calls.createDocument.length, 0);
  await call(tools, "diagram_create", { ...diagramArgs(), dryRun: true });
  assert.equal(calls.createDocument[0].idempotencyKey, undefined);
  assert.equal(calls.createDocument[0].idempotencyRequest, undefined);
});

test("a refused keyed create answers the key it used, so a retry can reuse it", async () => {
  const { tools } = recorded({
    create: () => {
      throw new StoreError("unavailable");
    },
  });
  const key = randomUUID();
  const answer = await call(tools, "diagram_create", {
    ...diagramArgs(),
    idempotencyKey: key,
  });
  assert.equal(answer.isError, true);
  assert.equal(answer.value.idempotencyKey, key);
});

test("document_create with one key prepares the same text twice (same heading ids)", async () => {
  const { tools, calls } = recorded();
  const key = randomUUID();
  const args = {
    folderId,
    title: "Notes",
    from: { kind: "text", text: "# Notes\n\n## Part\n" },
    idempotencyKey: key,
  };
  const first = await call(tools, "document_create", args);
  const second = await call(tools, "document_create", args);
  assert.equal(first.isError, false, first.text);
  assert.equal(first.value.idempotencyKey, key);
  const [a, b] = calls.createDocument;
  assert.match(a.input.yaml, /\{#s-[a-z0-9]{3,8}\}/);
  assert.equal(a.input.yaml, b.input.yaml);
  assert.deepEqual(first.value.headingIdsAdded, second.value.headingIdsAdded);
  assert.equal(a.idempotencyKey, key);
  assert.deepEqual(a.idempotencyRequest, {
    version: 1,
    tool: "document_create",
    arguments: {
      folderId,
      title: "Notes",
      from: { kind: "text", text: "# Notes\n\n## Part\n" },
    },
  });
  // Another key, other ids.
  await call(tools, "document_create", {
    ...args,
    idempotencyKey: randomUUID(),
  });
  assert.notEqual(calls.createDocument[2].input.yaml, a.input.yaml);
});

test("diagram_write and document_write pass their key to the save", async () => {
  const { tools, calls } = recorded();
  const key = randomUUID();
  const written = await call(tools, "document_write", {
    documentId,
    etag: '"d1"',
    expectedRevisionId: revisionId,
    text: "# Old {#s-old}\n\nMore.\n",
    idempotencyKey: key,
  });
  assert.equal(written.isError, false, written.text);
  assert.equal(written.value.idempotencyKey, key);
  assert.equal(calls.saveRevision[0].idempotencyKey, key);
  assert.equal(calls.saveRevision[0].idempotencyRequest.tool, "document_write");
});

test("proposal_submit takes a key and answers the submitted document's etag and revision", async () => {
  const { tools, calls } = recorded();
  const key = randomUUID();
  const answer = await call(tools, "proposal_submit", {
    targetDocumentId: documentId,
    submittedRevisionId: revisionId,
    expectedPublicationId: null,
    idempotencyKey: key,
  });
  assert.equal(answer.isError, false, answer.text);
  assert.equal(calls.submitProposal[0].idempotencyKey, key);
  assert.equal(answer.value.idempotencyKey, key);
  assert.equal(answer.value.documentId, documentId);
  assert.equal(answer.value.etag, '"current"');
  assert.equal(answer.value.revisionId, revisionId);
  assert.equal(answer.value.proposal.status, "submitted");
  const made = await call(tools, "proposal_submit", {
    targetDocumentId: documentId,
    submittedRevisionId: revisionId,
    expectedPublicationId: null,
  });
  assert.match(calls.submitProposal[1].idempotencyKey, UUID);
  assert.equal(
    made.value.idempotencyKey,
    calls.submitProposal[1].idempotencyKey,
  );
});

const refusal = (code, rule) => Object.assign(new StoreError(code), { rule });

test("a create into the top of Public/Projects names the rule in the MCP answer", async () => {
  // The D0 refusal itself: a non-project placed at the top of Projects.
  assert.equal(
    assetKinds.OWN_SLOT_RULES["public-projects"],
    "public-projects-only",
  );
  const { tools } = recorded({
    create: () => {
      throw refusal("invalid-input", "public-projects-only");
    },
  });
  const answer = await call(tools, "diagram_create", diagramArgs());
  assert.equal(answer.isError, true);
  assert.equal(answer.value.code, "invalid-request");
  assert.equal(answer.value.rule, "public-projects-only");
  assert.match(answer.value.hint, /public-projects-only/);
  assert.match(answer.text, /public-projects-only/);
  const doc = await call(tools, "document_create", {
    folderId,
    title: "N",
    from: { kind: "text", text: "# N\n" },
  });
  assert.equal(doc.value.rule, "public-projects-only");
});

test("a second proposal of one revision names the rule in the MCP answer", async () => {
  assert.equal(review.REVISION_PROPOSED_RULE, "revision-already-proposed");
  const { tools } = recorded({
    submit: () => {
      throw refusal("conflict", "revision-already-proposed");
    },
  });
  const answer = await call(tools, "proposal_submit", {
    targetDocumentId: documentId,
    submittedRevisionId: revisionId,
    expectedPublicationId: null,
  });
  assert.equal(answer.isError, true);
  assert.equal(answer.value.code, "conflict");
  assert.equal(answer.value.rule, "revision-already-proposed");
  assert.match(answer.value.hint, /revision-already-proposed/);
  assert.match(answer.value.idempotencyKey, UUID);
});

test("a proposal under a legacy over-long title names the rule and says to rename (DG-525)", async () => {
  const { tools } = recorded({
    submit: () => {
      throw refusal("invalid-input", "title-too-long");
    },
  });
  const answer = await call(tools, "proposal_submit", {
    targetDocumentId: documentId,
    submittedRevisionId: revisionId,
    expectedPublicationId: null,
  });
  assert.equal(answer.isError, true);
  assert.equal(answer.value.code, "invalid-request");
  assert.equal(answer.value.rule, "title-too-long");
  assert.match(answer.value.hint, /title-too-long/);
  assert.match(answer.value.hint, /diagram_rename/);
  const invalid = domain.domainError(
    refusal("invalid-input", "title-too-long"),
  );
  assert.equal(transport.publicError(invalid).status, 400);
  assert.equal(transport.publicError(invalid).rule, "title-too-long");
});

test("only a listed rule on its own status rides along", async () => {
  const { tools } = recorded({
    create: () => {
      throw refusal("invalid-input", "made-up-rule <script>");
    },
  });
  const answer = await call(tools, "diagram_create", diagramArgs());
  assert.equal(answer.value.code, "invalid-request");
  assert.equal(answer.value.rule, undefined);
  // A listed rule on another status is not answered either.
  const wrong = recorded({
    create: () => {
      throw refusal("conflict", "public-projects-only");
    },
  });
  const other = await call(wrong.tools, "diagram_create", diagramArgs());
  assert.equal(other.value.code, "conflict");
  assert.equal(other.value.rule, undefined);
  assert.deepEqual(storeErrors.REFUSAL_RULES, {
    "public-projects-only": 400,
    "revision-already-proposed": 409,
    "title-too-long": 400,
    "design-package-member": 409,
    // DG-567: reconciling a whiteboard proposal (combined in the browser instead).
    "whiteboard-combine": 400,
    // DG-611: a design system started in a Public folder (DG-610 decides about Public).
    "folder-design-system-public": 400,
    // DG-610: an off-brand asset going to Public while the brand settings refuse it.
    "off-brand-public": 400,
    // DG-610: back on brand while a diagram still holds custom colours.
    "brand-colours-left": 400,
    // DG-610: a brand line that says neither on nor off, in a new document or a shared place.
    "brand-line-invalid": 400,
    // DG-610: a move into Public of something the mover may not read and the rules refuse.
    "public-move-refused": 400,
    // DG-610: the same for something in the Trash that the mover sees there.
    "public-move-trashed": 400,
    // DG-611: a private draft of a design system in a folder (changed in place instead).
    "folder-design-system-in-place": 400,
    // DG-609: proposed or published with an imported value still marked "check this".
    "import-unconfirmed": 409,
    // DG-609: a text save that changes the "check this" marks (only the confirm does).
    "import-checks-confirm-only": 400,
    // DG-609: an import of a format this server cannot read yet.
    "import-format-unavailable": 422,
  });
  assert.deepEqual(
    Object.values(assetKinds.OWN_SLOT_RULES).filter(
      (rule) => !Object.hasOwn(storeErrors.REFUSAL_RULES, rule),
    ),
    [],
  );
});

test("the HTTP routes answer the rule in the error body", () => {
  const invalid = domain.domainError(
    refusal("invalid-input", "public-projects-only"),
  );
  assert.deepEqual(transport.publicError(invalid), {
    status: 400,
    code: "invalid-request",
    message: "Invalid request.",
    rule: "public-projects-only",
  });
  const conflict = domain.writeError(
    refusal("conflict", "revision-already-proposed"),
  );
  assert.equal(
    transport.publicError(conflict).rule,
    "revision-already-proposed",
  );
  assert.equal(transport.publicError(conflict).status, 409);
  // An unnamed refusal is unchanged.
  assert.equal(
    transport.publicError(domain.writeError(new StoreError("conflict"))).rule,
    undefined,
  );
  let body;
  const res = {
    writeHead() {},
    end(text) {
      body = JSON.parse(text);
    },
  };
  http.failure(
    { method: "POST" },
    res,
    409,
    "conflict",
    "Request conflicts with current state.",
    "req",
    undefined,
    "revision-already-proposed",
  );
  assert.equal(body.rule, "revision-already-proposed");
});

test("the store's bounded idempotency calls accept the content and submit operations", async () => {
  const queries = [];
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    async query(sql, values) {
      queries.push(sql);
      if (sql.startsWith("SELECT octet_length"))
        return { rows: [{ result_bytes: "60", bytes: "200" }] };
      if (sql.startsWith("SELECT fingerprint,result"))
        return {
          rows: [
            {
              fingerprint: `sha256:${"a".repeat(64)}`,
              result:
                values[2] === "content.save"
                  ? { version: 1, documentId, revisionId }
                  : values[2] === "proposal.submit"
                    ? { version: 1, proposalId: documentId }
                    : { version: 1, documentId },
            },
          ],
        };
      return { rows: [] };
    },
  };
  const { idempotency } = platform.platformRepositories(tx);
  for (const operation of [
    "content.create",
    "content.save",
    "proposal.submit",
  ]) {
    const identity = {
      tenantId: randomUUID(),
      actorId: randomUUID(),
      operation,
      key: randomUUID(),
    };
    const stored = await idempotency.getBounded({
      ...identity,
      maxBytes: "1000",
    });
    assert.equal(stored.metadataBytes, "200", operation);
    await idempotency.lockOnly(identity);
  }
  // A malformed stored save result is unavailable.
  const bad = {
    ...tx,
    async query(sql) {
      if (sql.startsWith("SELECT octet_length"))
        return { rows: [{ result_bytes: "60", bytes: "200" }] };
      return {
        rows: [
          {
            fingerprint: `sha256:${"a".repeat(64)}`,
            result: { version: 1, documentId },
          },
        ],
      };
    },
  };
  await assert.rejects(
    platform.platformRepositories(bad).idempotency.getBounded({
      tenantId: randomUUID(),
      actorId: randomUUID(),
      operation: "content.save",
      key: randomUUID(),
      maxBytes: "1000",
    }),
    { code: "unavailable" },
  );
});
