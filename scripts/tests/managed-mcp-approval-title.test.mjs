/**
 * DG-383 (RS-34 decision D4, contract 4.5.0): a call on one document takes
 * an optional `title`, the document's title shown to the person approving
 * the call, checked by the server before the tool reads or writes anything.
 * Every case goes through the registry (createManagedTools) and the
 * protocol's tools/call, with recorders that list every adapter call.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DOC = ID(1);
const FOLDER = ID(2);
const REVISION = ID(3);
const ETAG = `"${"a".repeat(43)}"`;
const STORED = "Payment Flow";

/**
 * The tools and facade verbs with a documentId that take no approval label:
 * where title already means something new (whiteboard copy: the copy's
 * title, like document_copy), and folder_publication_item,
 * whose document the check cannot see (it offers no title at all).
 */
const UNLABELLED = [
  "diagram_rename",
  "document_block_put",
  "document_copy",
  "folder_publication_item",
  "media promote",
  "story from-document",
  "whiteboard copy",
];

const documentValue = (extra = {}) => ({
  id: DOC,
  title: STORED,
  kind: "diagram",
  folderId: FOLDER,
  visibility: "private",
  headRevisionId: REVISION,
  publicationId: null,
  deletedAt: null,
  ...extra,
});

/**
 * Recording adapters: `calls` lists [method, documentId] of every call; an
 * entry of `behaviour` replaces one method's answer (a function may throw).
 */
function recorders(behaviour = {}) {
  const calls = [];
  const method =
    (name, fallback) =>
    async (input = {}) => {
      calls.push([name, input.documentId]);
      const answer = Object.hasOwn(behaviour, name)
        ? behaviour[name]
        : fallback;
      return typeof answer === "function" ? answer(input) : answer;
    };
  const notFound = () => {
    throw new StoreError("not-found");
  };
  const adapters = {
    reads: {
      getDocument: method("getDocument", () => ({
        value: documentValue(),
        etag: ETAG,
      })),
      getRevision: method("getRevision", {
        id: REVISION,
        yaml: "kind: architecture\n",
      }),
      getFolder: method("getFolder", {
        value: { id: FOLDER, slot: null, parentId: null },
      }),
    },
    proposals: {
      getPublishedDocument: method("getPublishedDocument", notFound),
    },
    deletions: {
      getDeleted: method("getDeleted", notFound),
      restoreDeleted: method("restoreDeleted", () => ({
        value: documentValue(),
        etag: ETAG,
      })),
      softDelete: method("softDelete", { etag: ETAG }),
    },
    writes: {
      renameDocument: method("renameDocument", (input) => ({
        value: documentValue({ title: input.input.title }),
        etag: ETAG,
      })),
    },
    locks: {
      get: method("locks.get", { documentId: DOC, holder: null, mine: false }),
      acquire: method("locks.acquire", {}),
      release: method("locks.release", {}),
      requestTakeover: method("locks.requestTakeover", {}),
      answer: method("locks.answer", {}),
      takeOver: method("locks.takeOver", {}),
    },
    stories: {
      contract: method("stories.contract", {}),
      manifest: method("stories.manifest", {}),
      createStory: method("stories.createStory", {}),
    },
  };
  return { adapters, calls };
}

function protocolOf(adapters) {
  const tools = createManagedTools({
    ...adapters,
    sessions: { read() {} },
    layout: {},
  });
  return { tools, protocol: createMcpProtocol({ tools }) };
}

async function callTool(protocol, name, args) {
  const message = {
    kind: "request",
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  };
  const response = await protocol.request(message, {
    actor: { userId: "u", id: ID(100) },
    requestId: "r",
    logger() {},
    bodyBytes: Buffer.byteLength(JSON.stringify(message)),
  });
  assert.ok(response.result, JSON.stringify(response));
  return {
    result: response.result,
    isError: response.result.isError === true,
    value: JSON.parse(response.result.content[0].text),
  };
}

test("DG-383: an equal title (case and surrounding space ignored) answers exactly as without title", async () => {
  const plain = recorders();
  const without = await callTool(
    protocolOf(plain.adapters).protocol,
    "diagram_read",
    { documentId: DOC },
  );
  assert.equal(without.isError, false, JSON.stringify(without.value));
  for (const title of [STORED, "  payment FLOW  ", "PAYMENT flow"]) {
    const labelled = recorders();
    const withTitle = await callTool(
      protocolOf(labelled.adapters).protocol,
      "diagram_read",
      { documentId: DOC, title },
    );
    assert.deepEqual(withTitle.result, without.result, title);
    // The check is one read of the document as the person; then the tool's
    // own reads, exactly as without title.
    assert.deepEqual(labelled.calls, [["getDocument", DOC], ...plain.calls]);
  }
});

test("DG-383: a different title is refused with invalid-request before any read or write the tool makes", async () => {
  // A write (trash, destructive), a read and a facade verb.
  for (const [name, args, effect] of [
    ["diagram_trash", { documentId: DOC, etag: ETAG }, "softDelete"],
    ["diagram_read", { documentId: DOC }, "getRevision"],
    ["lock", { verb: "get", documentId: DOC }, "locks.get"],
    ["story", { verb: "read", documentId: DOC }, "getRevision"],
  ]) {
    const { adapters, calls } = recorders();
    const { protocol } = protocolOf(adapters);
    const refused = await callTool(protocol, name, {
      ...args,
      title: "Payment Flows",
    });
    assert.equal(refused.isError, true, name);
    assert.equal(refused.value.code, "invalid-request", name);
    assert.match(refused.value.issues.join(" "), /"title"/, name);
    // Never the stored title: the caller learns only that it differs.
    assert.doesNotMatch(JSON.stringify(refused.result), /Payment Flow[^s]/i);
    // Only the title lookup ran: no Public guard read, no tool read or write.
    assert.deepEqual(calls, [["getDocument", DOC]], name);
    assert.equal(
      calls.some(([method]) => method === effect),
      false,
      name,
    );
  }
});

test("DG-383: a title on a missing or unreadable document answers exactly as the tool without title", async () => {
  const hidden = () => {
    throw new StoreError("not-found");
  };
  for (const behaviour of [
    { getDocument: hidden },
    {
      getDocument: () => {
        throw new StoreError("forbidden");
      },
    },
  ])
    for (const [name, args] of [
      ["diagram_read", { documentId: DOC }],
      ["diagram_trash", { documentId: DOC, etag: ETAG }],
      ["deleted_restore", { documentId: DOC, etag: ETAG }],
    ]) {
      const toolBehaviour = {
        ...behaviour,
        softDelete: hidden,
        restoreDeleted: hidden,
      };
      const without = await callTool(
        protocolOf(recorders(toolBehaviour).adapters).protocol,
        name,
        args,
      );
      assert.equal(without.isError, true, name);
      for (const title of [STORED, "Something else"]) {
        const withTitle = await callTool(
          protocolOf(recorders(toolBehaviour).adapters).protocol,
          name,
          { ...args, title },
        );
        assert.deepEqual(withTitle.result, without.result, `${name} ${title}`);
      }
    }
});

test("DG-383: a reader's title is the publication's, a deleted document's the Trash's", async () => {
  const reader = {
    getDocument: () => {
      throw new StoreError("not-found");
    },
    getPublishedDocument: () => ({
      document: documentValue({ title: "Published name" }),
      publication: { id: ID(9), revisionId: REVISION },
    }),
  };
  const matching = recorders(reader);
  const ok = await callTool(protocolOf(matching.adapters).protocol, "lock", {
    verb: "get",
    documentId: DOC,
    title: "published NAME",
  });
  assert.equal(ok.isError, false, JSON.stringify(ok.value));
  assert.ok(matching.calls.some(([method]) => method === "locks.get"));
  const differing = recorders(reader);
  const refused = await callTool(
    protocolOf(differing.adapters).protocol,
    "lock",
    { verb: "get", documentId: DOC, title: STORED },
  );
  assert.equal(refused.value.code, "invalid-request");
  assert.equal(
    differing.calls.some(([method]) => method === "locks.get"),
    false,
  );

  const trashed = {
    getDocument: () => {
      throw new StoreError("not-found");
    },
    getDeleted: () => ({ value: documentValue({ title: "Old plan" }) }),
  };
  const restore = recorders(trashed);
  const restored = await callTool(
    protocolOf(restore.adapters).protocol,
    "deleted_restore",
    { documentId: DOC, etag: ETAG, title: "Old plan" },
  );
  assert.equal(restored.isError, false, JSON.stringify(restored.value));
  assert.ok(restore.calls.some(([method]) => method === "restoreDeleted"));
  const wrong = recorders(trashed);
  const refusedRestore = await callTool(
    protocolOf(wrong.adapters).protocol,
    "deleted_restore",
    { documentId: DOC, etag: ETAG, title: "New plan" },
  );
  assert.equal(refusedRestore.value.code, "invalid-request");
  assert.equal(
    wrong.calls.some(([method]) => method === "restoreDeleted"),
    false,
  );
});

test("DG-383: a trashed document that is still published is compared with its Trash title, not the published one", async () => {
  const trashedAndPublished = {
    getDocument: () => {
      throw new StoreError("not-found");
    },
    getDeleted: () => ({ value: documentValue({ title: "Old name" }) }),
    getPublishedDocument: () => ({
      document: documentValue({ title: "Published name" }),
      publication: { id: ID(9), revisionId: REVISION },
    }),
  };
  const own = recorders(trashedAndPublished);
  const restored = await callTool(
    protocolOf(own.adapters).protocol,
    "deleted_restore",
    { documentId: DOC, etag: ETAG, title: "old name" },
  );
  assert.equal(restored.isError, false, JSON.stringify(restored.value));
  assert.ok(own.calls.some(([method]) => method === "restoreDeleted"));
  const published = recorders(trashedAndPublished);
  const refused = await callTool(
    protocolOf(published.adapters).protocol,
    "deleted_restore",
    { documentId: DOC, etag: ETAG, title: "Published name" },
  );
  assert.equal(refused.value.code, "invalid-request");
  assert.equal(
    published.calls.some(([method]) => method === "restoreDeleted"),
    false,
  );
});

test("DG-383: a lookup that fails otherwise fails the call before the tool runs", async () => {
  const { adapters, calls } = recorders({
    getDocument: () => {
      throw new StoreError("unavailable");
    },
  });
  const failed = await callTool(
    protocolOf(adapters).protocol,
    "diagram_trash",
    {
      documentId: DOC,
      etag: ETAG,
      title: STORED,
    },
  );
  assert.equal(failed.isError, true);
  assert.equal(failed.value.code, "service-unavailable");
  assert.deepEqual(calls, [["getDocument", DOC]]);
});

test("DG-383: an existing title keeps its meaning, and a title needs a documentId", async () => {
  // diagram_rename: title is the new name, never compared.
  const rename = recorders();
  const renamed = await callTool(
    protocolOf(rename.adapters).protocol,
    "diagram_rename",
    { documentId: DOC, etag: ETAG, title: "A new name" },
  );
  assert.equal(renamed.isError, false, JSON.stringify(renamed.value));
  // Only the Public guard's read of the document, then the rename itself.
  assert.deepEqual(
    rename.calls.filter(([method]) => method !== "getFolder"),
    [
      ["getDocument", DOC],
      ["renameDocument", DOC],
    ],
  );
  assert.equal(renamed.value.document.title, "A new name");

  // story from-document: title is the new story's; its run is reached.
  const story = recorders({
    getDocument: () => ({
      value: documentValue({ kind: "doc", title: "Source" }),
      etag: ETAG,
    }),
  });
  const fromDocument = await callTool(
    protocolOf(story.adapters).protocol,
    "story",
    { verb: "from-document", documentId: DOC, title: "My story", dryRun: true },
  );
  assert.ok(
    story.calls.some(([method]) => method === "getRevision"),
    JSON.stringify(fromDocument.value),
  );

  // A title without the document it names is refused, nothing called.
  const { tools, protocol } = protocolOf(recorders().adapters);
  const layout = tools.find((entry) => entry.name === "layout_report");
  assert.ok(layout.inputSchema.properties.title);
  const bare = recorders();
  const refused = await callTool(
    protocolOf(bare.adapters).protocol,
    "layout_report",
    { yaml: "kind: architecture\n", title: STORED },
  );
  assert.equal(refused.value.code, "invalid-request");
  assert.deepEqual(bare.calls, []);
  // A facade verb without documentId refuses title in its schema.
  const create = await callTool(protocol, "lock", {
    verb: "get",
    title: STORED,
  });
  assert.equal(create.value.code, "invalid-request");
});

test("DG-383: every tool on one document lists title; the exceptions keep theirs", () => {
  const tools = everyTool();
  // DG-466 adds story_template_schema (no documentId, so no title).
  // DG-499 adds admin_audit_list (the audit record; no documentId, no title).
  // DG-533 adds whiteboard (the whiteboards group's facade).
  // DG-554 adds chart (the charts group's facade).
  assert.equal(tools.length, 156);
  const approval = /shown to the person approving this call/;
  for (const entry of tools) {
    const properties = entry.inputSchema.properties;
    if (!Object.hasOwn(properties, "documentId")) continue;
    if (entry.name === "folder_publication_item") {
      // No label: the check cannot see an item's document.
      assert.equal(properties.title, undefined);
      continue;
    }
    assert.ok(properties.title, `${entry.name} has no title`);
  }
  const description = (name) =>
    tools.find((entry) => entry.name === name).inputSchema.properties.title
      .description;
  for (const name of ["diagram_rename", "document_copy", "document_block_put"])
    assert.doesNotMatch(description(name), approval, name);
  for (const name of ["diagram_read", "document_read", "story", "lock"])
    assert.match(description(name), approval, name);
  // story: the story title for create and from-document, the label for the
  // verbs on an existing story.
  assert.match(description("story"), /Story title/);
  assert.match(description("media"), /Verbs [a-z, -]*stage/);
  assert.doesNotMatch(
    /Verbs ([a-z, -]*):/.exec(description("media"))[1],
    /promote/,
  );
  assert.match(description("story"), /Verbs [a-z, -]*render/);
  assert.doesNotMatch(
    /Verbs ([a-z, -]*):/.exec(description("story"))[1],
    /from-document/,
  );
});

/** Every tool of the contract (the stub registry of managed-mcp-surface). */
function everyTool() {
  const stub = {};
  return createManagedTools({
    ...Object.fromEntries(
      [
        "reads",
        "writes",
        "history",
        "deletions",
        "proposals",
        "moves",
        "folderPublications",
        "admin",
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
      ].map((name) => [name, stub]),
    ),
    personal: { catalogArea() {} },
    sessions: { read() {} },
    stories: { contract() {}, manifest() {}, createStory() {} },
    flow: {
      fromDirection() {},
      placeholders() {},
      fillPlaceholder() {},
      outline() {},
      blankDocument() {},
    },
  });
}

test("DG-383: a tool or verb on one document without the label is exactly a listed exception", () => {
  const tools = everyTool();
  const approval = "shown to the person approving this call";
  const unlabelled = [];
  for (const entry of tools) {
    const { properties, allOf } = entry.inputSchema;
    if (!Object.hasOwn(properties ?? {}, "documentId")) continue;
    const description = properties.title?.description ?? "";
    if (!entry.facade) {
      if (!description.includes(approval)) unlabelled.push(entry.name);
      continue;
    }
    // A facade labels all its documentId verbs, or names them ("Verbs a, b:").
    const named = /Verbs ([a-z, -]*):/.exec(description)?.[1].split(", ");
    for (const branch of allOf ?? []) {
      const verb = branch.if?.properties?.verb?.const;
      if (branch.then?.properties?.documentId === false) continue;
      const labelled = named
        ? named.includes(verb)
        : description.startsWith("The document's title, shown");
      if (!labelled) unlabelled.push(`${entry.name} ${verb}`);
    }
  }
  assert.deepEqual(unlabelled.sort(), UNLABELLED);
});

test("DG-383: the instructions and the guide ask for the title; story stays in the stories group", async () => {
  const tools = everyTool();
  const protocol = createMcpProtocol({ tools });
  const request = async (method, params) => {
    const message = { kind: "request", jsonrpc: "2.0", id: 1, method, params };
    return protocol.request(message, {
      actor: { userId: "u", id: ID(100) },
      requestId: "r",
      logger() {},
      bodyBytes: Buffer.byteLength(JSON.stringify(message)),
      toolGroups: "all",
    });
  };
  const { instructions } = (
    await request("initialize", { protocolVersion: "2025-06-18" })
  ).result;
  assert.ok(instructions.length < 8000, `${instructions.length} characters`);
  assert.match(
    instructions,
    /On a call about one document \(documentId\), also send its title/,
  );
  assert.match(
    instructions,
    /Stories: guide kind story, then the story tool and its verbs \(group stories\)\./,
  );
  assert.doesNotMatch(instructions, /story[^.]*\bin core\b/i);
  const guide = async (args) => {
    const response = await request("tools/call", {
      name: "guide",
      arguments: args,
    });
    assert.notEqual(response.result.isError, true);
    return response.result.content[0].text;
  };
  for (const kind of ["story", "doc", "architecture"]) {
    const read = await guide({ verb: "read", kind });
    assert.match(read, /send its title as well/, kind);
    assert.match(read, /diagram_rename, document_copy, story from-document/);
  }
  const story = `${await guide({ verb: "find", kind: "story" })}${await guide({ verb: "read", kind: "story" })}`;
  assert.match(
    story,
    /stories group: tools_enable or the Atlas-Tool-Groups header adds it/,
  );
  assert.doesNotMatch(story, /core group/);
});
